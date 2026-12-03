"""Multi-client collaboration: convergence, reconnect, version ordering.

These cover the parts of M5 that only appear with more than one participant:

* every admitted client converges on the same board for a given update;
* a reconnecting client is handed the *current* snapshot, not a stale one;
* the server's board version never regresses, so a late request cannot resurrect
  an older board;
* write permission stays authoritative for board mutations across clients.
"""

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import room_socket


def _receive_until_type(ws, target_type: str, limit: int = 30) -> dict:
    for _ in range(limit):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


def _setup(client: TestClient, *, label: str, student_count: int = 2):
    owner = register_account(
        client, name=f"Owner {label}", email=f"multi_owner_{label}@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name=f"Multi {label}")
    students = []
    for index in range(student_count):
        student = register_account(
            client,
            name=f"Student {index} {label}",
            email=f"multi_student_{index}_{label}@mathclass.edu",
        )
        join_with_invite(
            client, room["room_code"], owner["access_token"], student["access_token"]
        )
        client.post(
            f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
            headers=auth_headers(owner["access_token"]),
        )
        students.append(student)
    return owner, room, students


def _rectangle(element_id: str) -> dict:
    return {"id": element_id, "type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10}


def test_three_clients_converge_on_the_same_board(client: TestClient) -> None:
    owner, room, students = _setup(client, label="converge")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], students[0]["access_token"]) as s0:
            _receive_until_type(s0, "BOARD_SNAPSHOT")
            with room_socket(client, room["room_code"], students[1]["access_token"]) as s1:
                _receive_until_type(s1, "BOARD_SNAPSHOT")

                owner_ws.send_json(
                    {
                        "type": "BOARD_UPDATE",
                        "roomId": room["room_code"],
                        "payload": {"elements": [_rectangle("a"), _rectangle("b")]},
                    }
                )

                for ws in (s0, s1):
                    update = _receive_until_type(ws, "BOARD_UPDATE")
                    ids = [element["id"] for element in update["payload"]["elements"]]
                    assert ids == ["a", "b"]
                    # Both clients are told the same server version.
                    assert update["payload"]["version"] == 1


def test_reconnect_receives_the_latest_snapshot(client: TestClient) -> None:
    owner, room, students = _setup(client, label="reconnect", student_count=1)

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], students[0]["access_token"]) as s0:
            _receive_until_type(s0, "BOARD_SNAPSHOT")

            owner_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room["room_code"],
                    "payload": {"elements": [_rectangle("kept")]},
                }
            )
            _receive_until_type(s0, "BOARD_UPDATE")

        # The student's socket closed. Reconnecting must recover what was drawn,
        # not an empty board.
        with room_socket(client, room["room_code"], students[0]["access_token"]) as rejoined:
            snapshot = _receive_until_type(rejoined, "BOARD_SNAPSHOT")
            ids = [element["id"] for element in snapshot["payload"]["elements"]]
            assert ids == ["kept"]
            assert snapshot["payload"]["version"] == 1
            assert snapshot["payload"]["stateLost"] is False


def test_version_never_regresses_across_requests(client: TestClient) -> None:
    owner, room, _students = _setup(client, label="monotonic", student_count=0)

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        first = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        assert first["payload"]["version"] == 0

        for expected in (1, 2):
            owner_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room["room_code"],
                    "payload": {"elements": [_rectangle(f"v{expected}")]},
                }
            )
            owner_ws.send_json(
                {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
            )
            snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
            assert snapshot["payload"]["version"] == expected
            assert snapshot["payload"]["elements"][0]["id"] == f"v{expected}"


def test_write_permission_is_enforced_per_client(client: TestClient) -> None:
    owner, room, students = _setup(client, label="perms", student_count=1)
    student = students[0]

    with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
        _receive_until_type(student_ws, "BOARD_SNAPSHOT")

        # View-only by default: the board mutation is refused server-side.
        student_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [_rectangle("nope")]},
            }
        )
        error = _receive_until_type(student_ws, "ERROR")
        assert error["payload"]["code"] == "FORBIDDEN_WRITE"

        client.patch(
            f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
            json={"can_write": True},
            headers=auth_headers(owner["access_token"]),
        )
        _receive_until_type(student_ws, "PERMISSION_CHANGED")

        student_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [_rectangle("allowed")]},
            }
        )
        # The sender is not echoed its own update; the server accepted it, which
        # is observable through the next snapshot.
        student_ws.send_json(
            {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
        )
        snapshot = _receive_until_type(student_ws, "BOARD_SNAPSHOT")
        assert [e["id"] for e in snapshot["payload"]["elements"]] == ["allowed"]
