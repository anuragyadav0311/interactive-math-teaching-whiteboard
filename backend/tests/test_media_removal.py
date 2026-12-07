"""Milestone 3 media removal: the server no longer speaks audio/WebRTC.

These tests pin the removal boundary. They assert that the six media event
types are rejected as unsupported while the whiteboard protocol - snapshots,
board updates, presence, leave cleanup, waiting-room isolation, and owner-only
controls - still behaves exactly as before.
"""

from fastapi.testclient import TestClient
import pytest

from app.websocket.router import SUPPORTED_CLIENT_EVENTS

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import room_socket, receive_json_within

REMOVED_MEDIA_EVENTS = [
    ("AUDIO_STATE", {"micEnabled": True}),
    ("HOST_MUTE_USER", {"targetUserId": "someone"}),
    ("HOST_MUTE_ALL", {}),
    ("RTC_OFFER", {"targetUserId": "someone", "sdp": {"type": "offer", "sdp": "v=0"}}),
    ("RTC_ANSWER", {"targetUserId": "someone", "sdp": {"type": "answer", "sdp": "v=0"}}),
    (
        "RTC_ICE_CANDIDATE",
        {"targetUserId": "someone", "candidate": {"candidate": "candidate:1"}},
    ),
]


def _teacher(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email, role="EDUCATOR")


def _student(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email)


def _receive_until(ws, target: str, tries: int = 12) -> dict:
    for _ in range(tries):
        message = receive_json_within(ws)
        if message.get("type") == target:
            return message
    raise AssertionError(f"did not receive {target}")


def _admitted_pair(client: TestClient) -> tuple[dict, dict, dict]:
    teacher = _teacher(client, "Media Owner", "media_owner@mathclass.edu")
    student = _student(client, "Media Student", "media_student@mathclass.edu")
    room = create_room(client, teacher["access_token"], "Media Removal Room")
    join_with_invite(client, room["room_code"], teacher["access_token"], student["access_token"])
    admit = client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(teacher["access_token"]),
    )
    assert admit.status_code == 200, admit.text
    return teacher, student, room


def test_removed_events_are_not_in_the_allowlist() -> None:
    for event, _payload in REMOVED_MEDIA_EVENTS:
        assert event not in SUPPORTED_CLIENT_EVENTS

    # The whiteboard surface must still be advertised.
    for event in (
        "PING",
        "BOARD_REQUEST",
        "BOARD_UPDATE",
        "HIGHLIGHT_UPDATE",
        "HIGHLIGHT_CLEAR_ALL",
        "EQUATION_CREATED",
        "OBJECT_MOVED",
        "OBJECT_DELETED",
    ):
        assert event in SUPPORTED_CLIENT_EVENTS


@pytest.mark.parametrize("event,payload", REMOVED_MEDIA_EVENTS)
def test_removed_media_event_is_rejected_and_the_socket_survives(
    client: TestClient, event: str, payload: dict
) -> None:
    teacher = _teacher(client, "Reject Owner", "reject_owner@mathclass.edu")
    room = create_room(client, teacher["access_token"], "Reject Room")

    with room_socket(client, room["room_code"], teacher["access_token"]) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": event, "payload": payload})

        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "UNSUPPORTED_EVENT"

        # Non-fatal by policy: the connection keeps working.
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"


def test_snapshot_no_longer_carries_audio_state(client: TestClient) -> None:
    teacher = _teacher(client, "Snapshot Owner", "snapshot_owner@mathclass.edu")
    room = create_room(client, teacher["access_token"], "Snapshot Room")

    with room_socket(client, room["room_code"], teacher["access_token"]) as ws:
        payload = _receive_until(ws, "BOARD_SNAPSHOT")["payload"]

    assert "audioStates" not in payload
    # The rest of the snapshot contract is untouched.
    for key in ("elements", "highlights", "equations", "version", "onlineUserIds"):
        assert key in payload
    assert payload["authority"] == "server"
    assert "epoch" in payload


def test_waiting_socket_still_refuses_anything_but_ping(client: TestClient) -> None:
    teacher = _teacher(client, "Waiting Owner", "media_wait_owner@mathclass.edu")
    student = _student(client, "Waiting Student", "media_wait_student@mathclass.edu")
    room = create_room(client, teacher["access_token"], "Waiting Room")
    join_with_invite(client, room["room_code"], teacher["access_token"], student["access_token"])

    with room_socket(client, room["room_code"], student["access_token"]) as ws:
        assert _receive_until(ws, "WAITING_STATUS")["payload"]["status"] == "WAITING"

        # A removed media event is refused by the waiting-room gate, not treated
        # as a supported event.
        ws.send_json({"type": "AUDIO_STATE", "payload": {"micEnabled": True}})
        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "WAITING_ADMISSION"

        # And the waiting socket is still alive.
        ws.send_json({"type": "PING"})
        assert _receive_until(ws, "PONG")["type"] == "PONG"


def test_board_update_presence_and_leave_cleanup_survive_removal(
    client: TestClient,
) -> None:
    teacher, student, room = _admitted_pair(client)
    room_code = room["room_code"]
    student_id = student["user"]["id"]

    with room_socket(client, room_code, teacher["access_token"]) as owner_ws:
        _receive_until(owner_ws, "BOARD_SNAPSHOT")
        _receive_until(owner_ws, "USER_PRESENCE")

        with room_socket(client, room_code, student["access_token"]) as student_ws:
            _receive_until(student_ws, "BOARD_SNAPSHOT")
            _receive_until(student_ws, "USER_PRESENCE")

            # Board updates still reach other participants.
            owner_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "payload": {"elements": [{"id": "el-1", "type": "rectangle"}]},
                }
            )
            update = _receive_until(student_ws, "BOARD_UPDATE")
            assert [e["id"] for e in update["payload"]["elements"]] == ["el-1"]
            assert update["payload"]["version"] >= 1

        # Leaving still announces departure and refreshes presence exactly once.
        leave = _receive_until(owner_ws, "LEAVE_ROOM")
        assert leave["payload"]["userId"] == student_id
        presence = _receive_until(owner_ws, "USER_PRESENCE")
        assert student_id not in presence["payload"]["onlineUserIds"]

        # And the room is not left holding a phantom participant.
        owner_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until(owner_ws, "BOARD_SNAPSHOT")
        assert snapshot["payload"]["onlineUserIds"] == [teacher["user"]["id"]]


def test_host_only_controls_still_enforced_after_removal(client: TestClient) -> None:
    teacher, student, room = _admitted_pair(client)
    room_code = room["room_code"]

    with room_socket(client, room_code, teacher["access_token"]) as owner_ws:
        _receive_until(owner_ws, "BOARD_SNAPSHOT")
        _receive_until(owner_ws, "USER_PRESENCE")

        with room_socket(client, room_code, student["access_token"]) as student_ws:
            _receive_until(student_ws, "BOARD_SNAPSHOT")
            _receive_until(student_ws, "USER_PRESENCE")

            # A student cannot exercise the surviving host-only control.
            student_ws.send_json({"type": "HIGHLIGHT_CLEAR_ALL", "payload": {}})
            error = _receive_until(student_ws, "ERROR")
            assert error["payload"]["code"] == "FORBIDDEN_ACTION"

            # The owner can, and the broadcast still goes out.
            owner_ws.send_json({"type": "HIGHLIGHT_CLEAR_ALL", "payload": {}})
            cleared = _receive_until(owner_ws, "HIGHLIGHT_CLEAR_ALL")
            assert cleared["senderId"] == teacher["user"]["id"]


def test_student_still_cannot_write_without_permission(client: TestClient) -> None:
    """Removing media must not have loosened board authorization."""
    _teacher_user, student, room = _admitted_pair(client)

    with room_socket(client, room["room_code"], student["access_token"]) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {"elements": [{"id": "sneaky", "type": "rectangle"}]},
            }
        )
        error = _receive_until(ws, "ERROR")
        assert error["payload"]["code"] == "FORBIDDEN_WRITE"
