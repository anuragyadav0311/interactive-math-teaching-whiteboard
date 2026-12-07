"""Regression tests for payload ceilings and rate limiting (Batch 2.4)."""

import time

from fastapi.testclient import TestClient
import pytest

from app.core import limits

from api_helpers import join_with_invite, register_account
from ws_helpers import auth_headers, room_socket, receive_json_within

PASSWORD = "StrongPassword123!"


def _representative_elements(count: int = 100) -> list[dict]:
    """Excalidraw-shaped elements, ~300 bytes each, as a real board would carry."""
    return [
        {
            "id": f"el{i:05d}",
            "type": "rectangle",
            "x": i * 10,
            "y": i * 5,
            "width": 120,
            "height": 60,
            "angle": 0,
            "strokeColor": "#1e1e1e",
            "backgroundColor": "transparent",
            "fillStyle": "solid",
            "strokeWidth": 2,
            "strokeStyle": "solid",
            "roughness": 1,
            "opacity": 100,
            "groupIds": [],
            "frameId": None,
            "roundness": {"type": 3},
            "seed": 1000 + i,
            "version": 5,
            "versionNonce": 2000 + i,
            "isDeleted": False,
            "boundElements": [],
            "updated": 1700000000000,
            "link": None,
            "locked": False,
        }
        for i in range(count)
    ]


def _register(client: TestClient, *, name: str, email: str, role: str = "EDUCATOR") -> dict:
    # Registration always yields a STUDENT; teachers go through provisioning.
    return register_account(client, name=name, email=email, role=role, password=PASSWORD)


def _create_room(client: TestClient, token: str, name: str = "Limits Room") -> str:
    res = client.post(
        "/rooms", json={"name": name, "subject": "Mathematics"}, headers=auth_headers(token)
    )
    assert res.status_code == 201, res.text
    return res.json()["room_code"]


def _receive_until(ws, target: str, tries: int = 15) -> dict:
    for _ in range(tries):
        message = receive_json_within(ws)
        if message.get("type") == target:
            return message
    raise AssertionError(f"did not receive {target}")


# ---------------------------------------------------------------------------
# WebSocket frame limits
# ---------------------------------------------------------------------------


def test_oversized_frame_is_rejected_and_socket_survives(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WS_MAX_MESSAGE_BYTES", 256)
    owner = _register(client, name="Big Frame", email="bigframe@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")

        ws.send_json({"type": "PING", "payload": {"blob": "x" * 2000}})
        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "MESSAGE_TOO_LARGE"

        # The socket must remain usable.
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"


def test_sustained_message_flood_is_rate_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WS_MESSAGE_BURST", 3)
    monkeypatch.setattr(limits, "WS_MESSAGE_RATE_PER_SECOND", 0.0)

    owner = _register(client, name="Flood", email="flood@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        sent = 6
        for _ in range(sent):
            ws.send_json({"type": "PING"})

        codes: list[str] = []
        for _ in range(sent):
            message = receive_json_within(ws)
            if message["type"] == "ERROR":
                codes.append(message["payload"]["code"])
            if message["type"] == "PONG":
                codes.append("PONG")

        assert "RATE_LIMITED" in codes
        # Some frames got through before the bucket emptied.
        assert "PONG" in codes


def test_waiting_room_frames_are_also_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WS_MESSAGE_BURST", 2)
    monkeypatch.setattr(limits, "WS_MESSAGE_RATE_PER_SECOND", 0.0)

    owner = _register(client, name="Wait Limit Owner", email="waitlimit@mathclass.edu")
    owner_token = owner["access_token"]
    room_code = _create_room(client, owner_token)

    student = _register(
        client, name="Wait Limit Student", email="waitlimitstu@mathclass.edu", role="STUDENT"
    )
    student_token = student["access_token"]
    join_with_invite(client, room_code, owner_token, student_token)

    with room_socket(client, room_code, student_token) as ws:
        _receive_until(ws, "WAITING_STATUS")
        sent = 5
        for _ in range(sent):
            ws.send_json({"type": "PING"})

        seen: list[str] = []
        for _ in range(sent):
            message = receive_json_within(ws)
            if message["type"] == "ERROR":
                seen.append(message["payload"]["code"])
            elif message["type"] == "PONG":
                seen.append("PONG")
        assert "RATE_LIMITED" in seen


# ---------------------------------------------------------------------------
# HTTP limits
# ---------------------------------------------------------------------------


def test_login_attempts_are_rate_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "LOGIN_ATTEMPTS", 3)
    monkeypatch.setattr(limits, "LOGIN_WINDOW_SECONDS", 60.0)

    email = "bruteforce@mathclass.edu"
    _register(client, name="Brute Target", email=email)

    for _ in range(3):
        res = client.post("/auth/login", json={"email": email, "password": "WrongPassword1!"})
        assert res.status_code == 401

    blocked = client.post("/auth/login", json={"email": email, "password": "WrongPassword1!"})
    assert blocked.status_code == 429
    assert "Too many sign-in attempts" in blocked.json()["detail"]


def test_rate_limit_does_not_block_a_valid_login_first(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "LOGIN_ATTEMPTS", 3)
    email = "validlogin@mathclass.edu"
    _register(client, name="Valid Login", email=email)

    res = client.post("/auth/login", json={"email": email, "password": PASSWORD})
    assert res.status_code == 200


def test_login_email_rotation_is_capped_per_address(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Rotating emails must not bypass the login ceiling.

    Each attempt costs a scrypt derivation, so an unbounded stream of distinct
    addresses would be a CPU-exhaustion vector even without guessing correctly.
    """
    monkeypatch.setattr(limits, "LOGIN_IP_ATTEMPTS", 3)
    monkeypatch.setattr(limits, "LOGIN_IP_WINDOW_SECONDS", 60.0)

    for index in range(3):
        res = client.post(
            "/auth/login",
            json={"email": f"rotating{index}@mathclass.edu", "password": "WrongPassword1!"},
        )
        assert res.status_code == 401

    blocked = client.post(
        "/auth/login",
        json={"email": "rotating-final@mathclass.edu", "password": "WrongPassword1!"},
    )
    assert blocked.status_code == 429


def test_ticket_issuance_is_rate_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WS_TICKET_ATTEMPTS", 2)
    monkeypatch.setattr(limits, "WS_TICKET_WINDOW_SECONDS", 60.0)

    owner = _register(client, name="Ticket Flood", email="ticketflood@mathclass.edu")
    headers = auth_headers(owner["access_token"])

    assert client.post("/auth/ws-ticket", headers=headers).status_code == 200
    assert client.post("/auth/ws-ticket", headers=headers).status_code == 200
    assert client.post("/auth/ws-ticket", headers=headers).status_code == 429


def test_join_attempts_are_rate_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "JOIN_ATTEMPTS", 2)
    monkeypatch.setattr(limits, "JOIN_WINDOW_SECONDS", 60.0)

    owner = _register(client, name="Join Owner", email="joinlimitowner@mathclass.edu")
    room_code = _create_room(client, owner["access_token"])
    student = _register(
        client, name="Join Student", email="joinlimitstudent@mathclass.edu", role="STUDENT"
    )
    headers = auth_headers(student["access_token"])

    assert join_with_invite(client, room_code, owner["access_token"], headers).status_code == 200
    assert join_with_invite(client, room_code, owner["access_token"], headers).status_code == 200
    assert join_with_invite(client, room_code, owner["access_token"], headers).status_code == 429


def test_normal_classroom_usage_is_not_throttled(client: TestClient) -> None:
    """Defaults must sit comfortably above ordinary use."""
    owner = _register(client, name="Normal Owner", email="normalowner@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        for _ in range(20):
            ws.send_json({"type": "PING"})
        for _ in range(20):
            assert _receive_until(ws, "PONG")["type"] == "PONG"


# ---------------------------------------------------------------------------
# Board payload budgets
# ---------------------------------------------------------------------------


def test_representative_board_payload_is_accepted(client: TestClient) -> None:
    """A realistic 100-element board (~30 KB) must pass the default budgets."""
    owner = _register(client, name="Real Board", email="realboard@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)
    elements = _representative_elements(100)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "BOARD_UPDATE", "payload": {"elements": elements}})

        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until(ws, "BOARD_SNAPSHOT")
        assert len(snapshot["payload"]["elements"]) == 100


def test_board_update_over_payload_budget_is_rejected_without_mutation(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "BOARD_UPDATE_MAX_BYTES", 5_000)
    owner = _register(client, name="Fat Board", email="fatboard@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")

        ws.send_json(
            {"type": "BOARD_UPDATE", "payload": {"elements": _representative_elements(50)}}
        )
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "BOARD_LIMIT_EXCEEDED"

        # Rejected update must not have been applied, not even partially.
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until(ws, "BOARD_SNAPSHOT")
        assert snapshot["payload"]["elements"] == []


def test_board_element_count_is_capped(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "BOARD_MAX_ELEMENTS", 5)
    owner = _register(client, name="Many Elements", email="manyelements@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {"type": "BOARD_UPDATE", "payload": {"elements": _representative_elements(6)}}
        )
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "BOARD_LIMIT_EXCEEDED"


def test_structurally_invalid_elements_are_rejected(
    client: TestClient,
) -> None:
    owner = _register(client, name="Bad Elements", email="badelements@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "BOARD_UPDATE", "payload": {"elements": ["not-an-object"]}})
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "INVALID_PAYLOAD"

        ws.send_json(
            {"type": "BOARD_UPDATE", "payload": {"elements": [{"type": "rectangle"}]}}
        )
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "INVALID_PAYLOAD"

        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        assert _receive_until(ws, "BOARD_SNAPSHOT")["payload"]["elements"] == []


def test_room_state_cannot_grow_past_its_budget(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Repeated small valid messages must hit the aggregate ceiling."""
    monkeypatch.setattr(limits, "ROOM_SNAPSHOT_MAX_BYTES", 1_200)

    owner = _register(client, name="Aggregate Owner", email="aggregate@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")

        # Accepted equations produce no reply to the sender, so fire them all and
        # then inspect the resulting state in one pass.
        for index in range(20):
            ws.send_json(
                {
                    "type": "EQUATION_CREATED",
                    "payload": {
                        "equation": {
                            "id": f"eq-{index}",
                            "latex": "x^2 + y^2 = r^2",
                            "x": 10,
                            "y": 10,
                            "scale": 1.1,
                            "rotation": 0,
                        }
                    },
                }
            )

        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})

        rejections = 0
        equations: list[dict] = []
        while True:
            message = receive_json_within(ws)
            if message["type"] == "ERROR":
                assert message["payload"]["code"] == "ROOM_STATE_LIMIT_EXCEEDED"
                rejections += 1
            elif message["type"] == "BOARD_SNAPSHOT":
                equations = message["payload"]["equations"]
                break

        assert rejections > 0, "aggregate budget never triggered"
        assert len(equations) < 20, "room grew past its budget"
        assert len(equations) > 0, "earlier equations should survive"


# ---------------------------------------------------------------------------
# Rate-limit recovery and headers
# ---------------------------------------------------------------------------


def test_rate_limit_recovers_after_the_bucket_refills(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WS_MESSAGE_BURST", 1)
    monkeypatch.setattr(limits, "WS_MESSAGE_RATE_PER_SECOND", 20.0)

    owner = _register(client, name="Recover", email="recover@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)

    with room_socket(client, room_code, token) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"

        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "ERROR")["payload"]["code"] == "RATE_LIMITED"

        time.sleep(0.15)  # 20 tokens/second => refilled
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"


def test_throttled_response_advertises_retry_after(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "LOGIN_ATTEMPTS", 1)
    monkeypatch.setattr(limits, "LOGIN_WINDOW_SECONDS", 60.0)

    _register(client, name="Retry After", email="retryafter@mathclass.edu")
    client.post("/auth/login", json={"email": "retryafter@mathclass.edu", "password": "Wrong1!"})
    blocked = client.post(
        "/auth/login", json={"email": "retryafter@mathclass.edu", "password": "Wrong1!"}
    )

    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) >= 1


def test_room_lookup_is_throttled(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "ROOM_LOOKUP_ATTEMPTS", 2)
    monkeypatch.setattr(limits, "ROOM_LOOKUP_WINDOW_SECONDS", 60.0)

    owner = _register(client, name="Lookup Owner", email="lookupowner@mathclass.edu")
    token = owner["access_token"]
    room_code = _create_room(client, token)
    headers = auth_headers(token)

    assert client.get(f"/rooms/{room_code}", headers=headers).status_code == 200
    assert client.get(f"/rooms/{room_code}", headers=headers).status_code == 200
    assert client.get(f"/rooms/{room_code}", headers=headers).status_code == 429
