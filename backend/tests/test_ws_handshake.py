"""Regression tests for the ticket-based WebSocket handshake and receive-loop
hardening (Batch 2.3)."""

from fastapi.testclient import TestClient
import pytest
from starlette.websockets import WebSocketDisconnect

from app.auth import ws_tickets

from api_helpers import join_with_invite, register_account
from ws_helpers import auth_headers, issue_ticket, room_socket, receive_json_within

PASSWORD = "StrongPassword123!"


def _register(client: TestClient, *, name: str, email: str, role: str = "EDUCATOR") -> dict:
    # Registration always yields a STUDENT; teachers go through provisioning.
    return register_account(client, name=name, email=email, role=role, password=PASSWORD)


def _create_room(client: TestClient, token: str) -> str:
    res = client.post(
        "/rooms",
        json={"name": "Handshake Room", "subject": "Mathematics"},
        headers=auth_headers(token),
    )
    assert res.status_code == 201, res.text
    return res.json()["room_code"]


def _receive_until(ws, target: str) -> dict:
    for _ in range(12):
        message = receive_json_within(ws)
        if message.get("type") == target:
            return message
    raise AssertionError(f"did not receive {target}")


# ---------------------------------------------------------------------------
# Ticket issuance
# ---------------------------------------------------------------------------


def test_ticket_endpoint_requires_authentication(client: TestClient) -> None:
    assert client.post("/auth/ws-ticket").status_code == 401
    assert (
        client.post("/auth/ws-ticket", headers=auth_headers("not.a.token")).status_code
        == 401
    )


def test_ticket_is_opaque_and_expires_quickly(client: TestClient) -> None:
    owner = _register(client, name="Ticket Owner", email="ticket@mathclass.edu")
    res = client.post("/auth/ws-ticket", headers=auth_headers(owner["access_token"]))
    assert res.status_code == 200
    body = res.json()

    assert isinstance(body["ticket"], str) and len(body["ticket"]) >= 32
    assert body["expires_in"] == ws_tickets.TICKET_TTL_SECONDS
    # The ticket must not embed the JWT or the user id.
    assert owner["access_token"] not in body["ticket"]
    assert owner["user"]["id"] not in body["ticket"]


# ---------------------------------------------------------------------------
# Handshake rejection paths
# ---------------------------------------------------------------------------


def test_jwt_in_query_string_no_longer_authenticates(client: TestClient) -> None:
    """The old credential location must not work any more."""
    owner = _register(client, name="Query Owner", email="query@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}?token={token}") as ws:
            # No AUTH frame follows, so the server refuses the connection.
            ws.send_json({"type": "PING"})
            receive_json_within(ws)


def test_missing_ticket_is_rejected(client: TestClient) -> None:
    owner = _register(client, name="Missing Ticket", email="missing@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH"})
            receive_json_within(ws)

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": ""})
            receive_json_within(ws)


def test_unknown_ticket_is_rejected(client: TestClient) -> None:
    owner = _register(client, name="Unknown Ticket", email="unknown@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": "definitely-not-a-ticket"})
            receive_json_within(ws)


def test_expired_ticket_is_rejected(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner = _register(client, name="Expired Ticket", email="expired@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    # Issue with a zero TTL so the ticket is already stale when presented.
    monkeypatch.setattr(ws_tickets, "TICKET_TTL_SECONDS", 0)
    ticket = issue_ticket(client, token)
    monkeypatch.undo()

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": ticket})
            receive_json_within(ws)


def test_ticket_is_single_use(client: TestClient) -> None:
    owner = _register(client, name="Single Use", email="singleuse@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    ticket = issue_ticket(client, token)
    with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
        ws.send_json({"type": "AUTH", "ticket": ticket})
        assert _receive_until(ws, "BOARD_SNAPSHOT")["type"] == "BOARD_SNAPSHOT"

    # Replaying the same ticket must fail.
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": ticket})
            receive_json_within(ws)


def test_consumed_ticket_cannot_open_a_second_room(client: TestClient) -> None:
    owner = _register(client, name="Room Binder", email="binder@mathclass.edu")
    token = owner["access_token"]
    room_a = _create_room(client, token)
    room_b = _create_room(client, token)

    ticket = issue_ticket(client, token)
    with client.websocket_connect(f"/ws/rooms/{room_a}") as ws:
        ws.send_json({"type": "AUTH", "ticket": ticket})
        assert _receive_until(ws, "BOARD_SNAPSHOT")["type"] == "BOARD_SNAPSHOT"

    # Consumed by the first socket, so the second room cannot use it.
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_b}") as ws:
            ws.send_json({"type": "AUTH", "ticket": ticket})
            receive_json_within(ws)


# ---------------------------------------------------------------------------
# Receive-loop hardening
# ---------------------------------------------------------------------------


def test_malformed_json_returns_protocol_error_and_keeps_socket(
    client: TestClient,
) -> None:
    owner = _register(client, name="Malformed", email="malformed@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_text("{not valid json")
        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "INVALID_MESSAGE"

        # The socket must still be usable afterwards.
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"


def test_non_object_json_is_rejected_without_closing(client: TestClient) -> None:
    owner = _register(client, name="NonObject", email="nonobject@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        for payload in ("[1, 2, 3]", '"a string"', "42", "null"):
            ws.send_text(payload)
            error = _receive_until(ws, "ERROR")
            assert error["payload"]["code"] == "INVALID_MESSAGE"

        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"


def test_unknown_event_type_is_rejected(client: TestClient) -> None:
    owner = _register(client, name="Unknown Event", email="unknownevent@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "DELETE_EVERYTHING", "payload": {}})
        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "UNSUPPORTED_EVENT"


def test_malformed_frames_do_not_leave_ghost_presence(client: TestClient) -> None:
    """The original defect: a bad frame skipped cleanup and left a ghost user."""
    owner = _register(client, name="Ghost Owner", email="ghostowner@mathclass.edu")
    owner_token = owner["access_token"]
    room_code = _create_room(client, owner_token)

    student = _register(
        client, name="Ghost Student", email="ghoststudent@mathclass.edu", role="STUDENT"
    )
    student_token = student["access_token"]
    assert (
        join_with_invite(client, room_code, owner_token, student_token).status_code == 200
    )
    admit = client.post(
        f"/rooms/{room_code}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner_token),
    )
    assert admit.status_code == 200, admit.text

    with room_socket(client, room_code, owner_token) as owner_ws:
        _receive_until(owner_ws, "BOARD_SNAPSHOT")
        # Drain the owner's own join presence so later reads are unambiguous.
        _receive_until(owner_ws, "USER_PRESENCE")

        with room_socket(client, room_code, student_token) as student_ws:
            _receive_until(student_ws, "BOARD_SNAPSHOT")
            _receive_until(student_ws, "USER_PRESENCE")

            joined = _receive_until(owner_ws, "JOIN_ROOM")
            assert joined["payload"]["userId"] == student["user"]["id"]

            student_ws.send_text("this-is-not-json")
            error = _receive_until(student_ws, "ERROR")
            assert error["payload"]["code"] == "INVALID_MESSAGE"

        # After the student's socket closes, the owner must be told they left.
        leave = _receive_until(owner_ws, "LEAVE_ROOM")
        assert leave["payload"]["userId"] == student["user"]["id"]

        owner_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until(owner_ws, "BOARD_SNAPSHOT")
        online = snapshot["payload"]["onlineUserIds"]
        assert student["user"]["id"] not in online
        assert online == [owner["user"]["id"]]


def test_waiting_room_socket_rejects_malformed_frames(client: TestClient) -> None:
    owner = _register(client, name="Wait Owner", email="waitowner@mathclass.edu")
    owner_token = owner["access_token"]
    room_code = _create_room(client, owner_token)

    student = _register(
        client, name="Wait Student", email="waitstudent@mathclass.edu", role="STUDENT"
    )
    student_token = student["access_token"]
    join_with_invite(client, room_code, owner_token, student_token)

    with room_socket(client, room_code, student_token) as ws:
        waiting = _receive_until(ws, "WAITING_STATUS")
        assert waiting["payload"]["status"] == "WAITING"

        ws.send_text("{broken")
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "INVALID_MESSAGE"

        # Still isolated: board access remains refused.
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "WAITING_ADMISSION"


# ---------------------------------------------------------------------------
# Payload validation must not kill the connection
# ---------------------------------------------------------------------------


def test_malformed_equation_coordinates_return_an_error_and_keep_the_socket(
    client: TestClient,
) -> None:
    """A non-numeric coordinate used to raise out of the receive loop.

    The sender's socket was torn down with no ERROR frame and no log line, which
    contradicts the documented policy that a malformed frame produces an ERROR
    and leaves the connection open.
    """
    owner = _register(client, name="Equation Owner", email="eqowner@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "EQUATION_CREATED",
                "payload": {
                    "equation": {"id": "eq-1", "latex": "x^2", "x": "not-a-number"}
                },
            }
        )
        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "INVALID_PAYLOAD"

        # The connection must still be usable.
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"
