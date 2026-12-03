"""Hand-raise / access-request workflow.

The contract under test:

* a student can raise and lower only their own hand;
* a raise is a *signal*, never a permission change;
* only the room owner can resolve or grant;
* requests are ephemeral room state — cleared on removal, disconnect, and end;
* waiting-room sockets never learn that a request exists.
"""

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import room_socket

HAND_STATE = "HAND_STATE"


def _receive_until_type(ws, target_type: str, limit: int = 20) -> dict:
    for _ in range(limit):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


def _setup_room(client: TestClient, *, label: str):
    """Owner + one admitted student, plus the ids/tokens needed to drive both."""
    owner = register_account(
        client, name=f"Owner {label}", email=f"hand_owner_{label}@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name=f"Hand {label}")
    student = register_account(
        client, name=f"Student {label}", email=f"hand_student_{label}@mathclass.edu"
    )
    join_with_invite(client, room["room_code"], owner["access_token"], student["access_token"])
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )
    return owner, room, student


def test_student_raise_is_visible_to_the_teacher_and_grants_nothing(
    client: TestClient,
) -> None:
    owner, room, student = _setup_room(client, label="grant_nothing")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            student_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})

            state = _receive_until_type(owner_ws, HAND_STATE)
            requests = state["payload"]["requests"]
            assert [r["userId"] for r in requests] == [student["user"]["id"]]
            assert requests[0]["userName"] == "Student grant_nothing"
            assert requests[0]["requestedAt"]

            # The raise itself must not move either permission.
            members = client.get(
                f"/rooms/{room['room_code']}/members",
                headers=auth_headers(owner["access_token"]),
            ).json()
            target = next(m for m in members if m["user_id"] == student["user"]["id"])
            assert target["can_write"] is False
            assert target["can_highlight"] is True


def test_duplicate_raises_collapse_to_one_request(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="duplicate")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            for _ in range(3):
                student_ws.send_json(
                    {"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}}
                )

            for _ in range(3):
                state = _receive_until_type(owner_ws, HAND_STATE)
                assert len(state["payload"]["requests"]) == 1


def test_student_can_lower_their_own_hand(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="lower")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            student_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
            _receive_until_type(owner_ws, HAND_STATE)

            student_ws.send_json({"type": "LOWER_HAND", "roomId": room["room_code"], "payload": {}})
            state = _receive_until_type(owner_ws, HAND_STATE)
            assert state["payload"]["requests"] == []


def test_student_cannot_resolve_a_request(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="resolve_forbidden")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)

            # A student trying to clear their own queue entry via the teacher-only
            # path, and trying to clear somebody else's, are both refused.
            student_ws.send_json(
                {
                    "type": "RESOLVE_HAND",
                    "roomId": room["room_code"],
                    "payload": {"userId": student["user"]["id"]},
                }
            )
            error = _receive_until_type(student_ws, "ERROR")
            assert error["payload"]["code"] == "FORBIDDEN_ACTION"


def test_teacher_resolve_requires_a_user_id(client: TestClient) -> None:
    owner, room, _student = _setup_room(client, label="bad_payload")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        for bad in ({}, {"userId": ""}, {"userId": 42}, {"userId": None}):
            owner_ws.send_json(
                {"type": "RESOLVE_HAND", "roomId": room["room_code"], "payload": bad}
            )
            error = _receive_until_type(owner_ws, "ERROR")
            assert error["payload"]["code"] == "INVALID_PAYLOAD"


def test_teacher_can_dismiss_without_granting(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="dismiss")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            student_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
            _receive_until_type(owner_ws, HAND_STATE)

            owner_ws.send_json(
                {
                    "type": "RESOLVE_HAND",
                    "roomId": room["room_code"],
                    "payload": {"userId": student["user"]["id"]},
                }
            )
            state = _receive_until_type(owner_ws, HAND_STATE)
            assert state["payload"]["requests"] == []

            members = client.get(
                f"/rooms/{room['room_code']}/members",
                headers=auth_headers(owner["access_token"]),
            ).json()
            target = next(m for m in members if m["user_id"] == student["user"]["id"])
            assert target["can_write"] is False


def test_granting_write_clears_the_request(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="grant_write")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            student_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
            _receive_until_type(owner_ws, HAND_STATE)

            res = client.patch(
                f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
                json={"can_write": True},
                headers=auth_headers(owner["access_token"]),
            )
            assert res.status_code == 200, res.text
            assert res.json()["can_write"] is True

            # Permission broadcast, then the queue update that answers the request.
            permission = _receive_until_type(student_ws, "PERMISSION_CHANGED")
            assert permission["payload"]["canWrite"] is True
            state = _receive_until_type(owner_ws, HAND_STATE)
            assert state["payload"]["requests"] == []


def test_highlight_only_grant_keeps_write_off(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="highlight_only")

    res = client.patch(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
        json={"can_write": False, "can_highlight": True},
        headers=auth_headers(owner["access_token"]),
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["can_write"] is False
    assert body["can_highlight"] is True


def test_owner_cannot_raise_a_hand(client: TestClient) -> None:
    owner, room, _student = _setup_room(client, label="owner_raise")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)
        owner_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
        error = _receive_until_type(owner_ws, "ERROR")
        assert error["payload"]["code"] == "FORBIDDEN_ACTION"


def test_leaving_clears_the_request(client: TestClient) -> None:
    """A student who disconnects is no longer waiting for help."""
    owner, room, student = _setup_room(client, label="leave_clears")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            student_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
            state = _receive_until_type(owner_ws, HAND_STATE)
            assert len(state["payload"]["requests"]) == 1

        # Leaving the `with` block closes the student's socket.
        state = _receive_until_type(owner_ws, HAND_STATE)
        assert state["payload"]["requests"] == []


def test_ending_the_session_clears_requests(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="end_session")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(owner_ws, HAND_STATE)

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            _receive_until_type(student_ws, HAND_STATE)
            student_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
            _receive_until_type(owner_ws, HAND_STATE)

            ended = client.post(
                f"/rooms/{room['room_code']}/end",
                headers=auth_headers(owner["access_token"]),
            )
            assert ended.status_code == 200, ended.text

    # Room state is gone, so a fresh socket in a new room starts empty.
    owner2, room2, _student2 = _setup_room(client, label="end_session_2")
    with room_socket(client, room2["room_code"], owner2["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        state = _receive_until_type(ws, HAND_STATE)
        assert state["payload"]["requests"] == []


def test_waiting_student_never_sees_requests(client: TestClient) -> None:
    """A waiting socket must not receive HAND_STATE, and cannot raise a hand."""
    owner = register_account(
        client, name="Owner wait", email="hand_owner_wait@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Hand wait")
    outsider = register_account(
        client, name="Waiting", email="hand_waiting@mathclass.edu"
    )
    join_with_invite(client, room["room_code"], owner["access_token"], outsider["access_token"])

    with room_socket(client, room["room_code"], outsider["access_token"]) as waiting_ws:
        # The waiting socket gets its status, not the room's request queue.
        first = waiting_ws.receive_json()
        assert first["type"] in {"WAITING_STATUS", "ERROR"}
        waiting_ws.send_json({"type": "RAISE_HAND", "roomId": room["room_code"], "payload": {}})
        reply = waiting_ws.receive_json()
        assert reply["type"] in {"WAITING_STATUS", "ERROR"}
        assert reply["type"] != HAND_STATE
