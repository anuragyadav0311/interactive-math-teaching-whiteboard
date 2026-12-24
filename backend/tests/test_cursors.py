"""Named cursors.

Contract under test:

* a cursor identifies the *authenticated* participant — client-supplied identity
  is ignored, never trusted;
* cursors are relayed to admitted participants only and are never persisted into
  a snapshot;
* a waiting-room socket cannot emit one;
* malformed or absurd coordinates are rejected instead of reaching the room;
* frames arriving faster than the pacing floor are dropped.
"""

from fastapi.testclient import TestClient
from pytest import MonkeyPatch

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import room_socket, receive_until_type as _receive_until_type, receive_json_within

CURSOR_UPDATE = "CURSOR_UPDATE"


def _setup_room(client: TestClient, *, label: str):
    owner = register_account(
        client,
        name=f"Owner {label}",
        email=f"cursor_owner_{label}@mathclass.edu",
        role="EDUCATOR",
    )
    room = create_room(client, owner["access_token"], name=f"Cursor {label}")
    student = register_account(
        client, name=f"Student {label}", email=f"cursor_student_{label}@mathclass.edu"
    )
    join_with_invite(client, room["room_code"], owner["access_token"], student["access_token"])
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )
    return owner, room, student


def test_cursor_identity_comes_from_the_socket_not_the_payload(
    client: TestClient,
) -> None:
    owner, room, student = _setup_room(client, label="identity")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            student_ws.send_json(
                {
                    "type": "CURSOR_MOVE",
                    "roomId": room["room_code"],
                    # A hostile client tries to impersonate someone else.
                    "payload": {"x": 5, "y": 7, "userId": "usr_someone_else", "userName": "Fake"},
                }
            )

            update = _receive_until_type(owner_ws, CURSOR_UPDATE)
            payload = update["payload"]
            assert payload["userId"] == student["user"]["id"]
            assert payload["userName"] == "Student identity"
            assert payload["x"] == 5
            assert payload["y"] == 7


def test_cursor_is_not_persisted_into_the_snapshot(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="not_persisted")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")
            student_ws.send_json(
                {"type": "CURSOR_MOVE", "roomId": room["room_code"], "payload": {"x": 1, "y": 2}}
            )
            _receive_until_type(owner_ws, CURSOR_UPDATE)

    # A fresh socket must not see any cursor state in its snapshot.
    with room_socket(client, room["room_code"], owner["access_token"]) as fresh_ws:
        snapshot = _receive_until_type(fresh_ws, "BOARD_SNAPSHOT")
        assert "cursors" not in snapshot["payload"]


def test_invalid_coordinates_are_rejected(client: TestClient) -> None:
    owner, room, student = _setup_room(client, label="invalid")

    with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
        _receive_until_type(student_ws, "BOARD_SNAPSHOT")

        for bad in (
            {},
            {"x": 1},
            {"x": "1", "y": 2},
            {"x": None, "y": 2},
            {"x": float("nan"), "y": 2},
            {"x": 1e12, "y": 2},
        ):
            student_ws.send_json(
                {"type": "CURSOR_MOVE", "roomId": room["room_code"], "payload": bad}
            )
            error = _receive_until_type(student_ws, "ERROR")
            assert error["payload"]["code"] == "INVALID_PAYLOAD"


def test_frames_faster_than_the_pacing_floor_are_dropped(client: TestClient, monkeypatch: MonkeyPatch) -> None:
    owner, room, student = _setup_room(client, label="throttle")
    # Exercise the real pacing comparison without assuming the database and
    # TestClient can process two frames inside a 40 ms wall-clock window.
    samples = iter([100.0, 100.01, 100.06])
    monkeypatch.setattr("app.websocket.router._cursor_monotonic", lambda: next(samples))

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")

        with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
            _receive_until_type(student_ws, "BOARD_SNAPSHOT")

            # Two frames back-to-back: the second is inside the pacing floor.
            student_ws.send_json(
                {"type": "CURSOR_MOVE", "roomId": room["room_code"], "payload": {"x": 1, "y": 1}}
            )
            student_ws.send_json(
                {"type": "CURSOR_MOVE", "roomId": room["room_code"], "payload": {"x": 2, "y": 2}}
            )
            student_ws.send_json(
                {"type": "CURSOR_MOVE", "roomId": room["room_code"], "payload": {"x": 3, "y": 3}}
            )

            first = _receive_until_type(owner_ws, CURSOR_UPDATE)
            second = _receive_until_type(owner_ws, CURSOR_UPDATE)
            assert first["payload"]["x"] == 1
            # If the dropped frame had been relayed this would be 2.
            assert second["payload"]["x"] == 3


def test_waiting_student_cannot_emit_a_cursor(client: TestClient) -> None:
    owner = register_account(
        client, name="Owner waitcur", email="cursor_owner_wait@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Cursor wait")
    outsider = register_account(
        client, name="Waiting", email="cursor_waiting@mathclass.edu"
    )
    join_with_invite(client, room["room_code"], owner["access_token"], outsider["access_token"])

    with room_socket(client, room["room_code"], outsider["access_token"]) as waiting_ws:
        first = receive_json_within(waiting_ws)
        assert first["type"] == "WAITING_STATUS"
        waiting_ws.send_json(
            {"type": "CURSOR_MOVE", "roomId": room["room_code"], "payload": {"x": 1, "y": 1}}
        )
        reply = receive_json_within(waiting_ws)
        assert reply["type"] == "ERROR"
        assert reply["payload"]["code"] == "WAITING_ADMISSION"


def test_eraser_signal_requires_live_permission_and_never_replaces_named_cursor(client: TestClient, monkeypatch: MonkeyPatch) -> None:
    owner, room, student = _setup_room(client,label="eraser")
    code = room["room_code"]
    token = owner["access_token"]
    ticks = iter(range(100,200))
    monkeypatch.setattr("app.websocket.router._cursor_monotonic",lambda: next(ticks))
    with room_socket(client,code,token) as ow:
        _receive_until_type(ow,"BOARD_SNAPSHOT")
        with room_socket(client,code,student["access_token"]) as sw:
            _receive_until_type(sw,"BOARD_SNAPSHOT")
            def cursor(value):
                sw.send_json({"type":"CURSOR_MOVE","roomId":code,"payload":{"x":1,"y":2,"erasing":value}})
                return _receive_until_type(ow,CURSOR_UPDATE)["payload"]
            assert cursor(True).get("erasing") is None
            permission = f"/rooms/{code}/members/{student['user']['id']}/permissions"
            assert client.patch(permission,json={"can_highlight":True},headers=auth_headers(token)).status_code==200
            assert cursor(True)["erasing"] is True
            assert cursor("true").get("erasing") is None
            assert cursor(False).get("erasing") is None
            assert client.patch(permission,json={"can_highlight":False,"can_write":False},headers=auth_headers(token)).status_code==200
            denied=cursor(True)
            assert denied.get("erasing") is None and denied["userId"]==student["user"]["id"]
