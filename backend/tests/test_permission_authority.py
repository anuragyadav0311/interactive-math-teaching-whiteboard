"""Who may change board permissions, and what the server does with them.

The row menu is a convenience in React; these tests prove the *server* is what
actually decides. They follow one teacher, one selected student and one other
student through grant → write → revoke → read-only.
"""

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import issue_ticket, receive_json_within, receive_until_type, room_socket


def _room_with_two_students(client: TestClient):
    owner = register_account(
        client, name="Owner", email="auth_owner@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Authority")
    students = []
    for index in range(2):
        student = register_account(
            client, name=f"Student {index}", email=f"auth_student{index}@mathclass.edu"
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


def _patch(client, room_code, user_id, token, payload):
    return client.patch(
        f"/rooms/{room_code}/members/{user_id}/permissions",
        json=payload,
        headers=auth_headers(token),
    )


def _receive(ws, target, limit=25):
    # Bounded: an authorization regression makes the expected event never arrive,
    # and an unbounded read turns that into a hung job instead of a red test.
    return receive_until_type(ws, target, limit=limit)


def _receive_hand_for(ws, user_id, limit=25):
    """The queue is republished on connect too, so skip the empty broadcast."""
    for _ in range(limit):
        msg = receive_json_within(ws)
        if msg.get("type") != "HAND_STATE":
            continue
        if any(item["userId"] == user_id for item in msg["payload"]["requests"]):
            return msg
    raise AssertionError(f"no hand request for {user_id}")


def test_only_the_owner_may_change_permissions(client: TestClient) -> None:
    owner, room, students = _room_with_two_students(client)
    first, second = students

    # A student cannot grant themselves write access...
    assert _patch(
        client, room["room_code"], first["user"]["id"], first["access_token"], {"can_write": True}
    ).status_code == 403

    # ...nor grant it to a peer, even though both are admitted members.
    assert _patch(
        client, room["room_code"], second["user"]["id"], first["access_token"], {"can_write": True}
    ).status_code == 403

    # The laser/highlighting permission is equally teacher-only, in both
    # directions: a student can neither take their own away nor take a peer's.
    assert _patch(
        client,
        room["room_code"],
        first["user"]["id"],
        first["access_token"],
        {"can_highlight": False},
    ).status_code == 403
    assert _patch(
        client,
        room["room_code"],
        second["user"]["id"],
        first["access_token"],
        {"can_highlight": False},
    ).status_code == 403


def test_grant_affects_one_student_and_revoke_restores_read_only(
    client: TestClient,
) -> None:
    owner, room, students = _room_with_two_students(client)
    first, second = students

    # Both start unable to write.
    for student in students:
        with room_socket(client, room["room_code"], student["access_token"]) as ws:
            _receive(ws, "BOARD_SNAPSHOT")
            ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room["room_code"],
                    "payload": {"elements": [{"id": "x", "type": "rectangle"}]},
                }
            )
            assert _receive(ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

    # The teacher grants writing to the first student only.
    granted = _patch(
        client, room["room_code"], first["user"]["id"], owner["access_token"], {"can_write": True}
    )
    assert granted.status_code == 200, granted.text
    assert granted.json()["can_write"] is True

    # The selected student can now edit the board.
    with room_socket(client, room["room_code"], first["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [{"id": "drawn", "type": "rectangle"}]},
            }
        )
        ws.send_json({"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}})
        snapshot = _receive(ws, "BOARD_SNAPSHOT")
        assert [e["id"] for e in snapshot["payload"]["elements"]] == ["drawn"]

    # The other student is still read-only.
    with room_socket(client, room["room_code"], second["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [{"id": "nope", "type": "rectangle"}]},
            }
        )
        assert _receive(ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

    # Revoking returns the first student to read-only.
    revoked = _patch(
        client, room["room_code"], first["user"]["id"], owner["access_token"], {"can_write": False}
    )
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["can_write"] is False

    with room_socket(client, room["room_code"], first["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [{"id": "after-revoke", "type": "rectangle"}]},
            }
        )
        assert _receive(ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"


def test_highlight_only_grant_does_not_grant_writing(client: TestClient) -> None:
    owner, room, students = _room_with_two_students(client)
    student = students[0]

    res = _patch(
        client,
        room["room_code"],
        student["user"]["id"],
        owner["access_token"],
        {"can_write": False, "can_highlight": True},
    )
    assert res.status_code == 200, res.text
    assert res.json()["can_write"] is False
    assert res.json()["can_highlight"] is True

    with room_socket(client, room["room_code"], student["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [{"id": "blocked", "type": "rectangle"}]},
            }
        )
        assert _receive(ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"


def test_the_host_cannot_revoke_their_own_authority(client: TestClient) -> None:
    """A host who takes their own permission away cannot give it back.

    Nothing short-circuits on a role any more: ownership decides authority, and a
    stored ``can_write = False`` on the owner's own row would contradict it at
    read time. So the endpoint refuses the revocation with 400 instead of quietly
    ignoring it, and the row is left exactly as it was.

    This guard is the difference between "the host clicked the wrong row" and "the
    owner of this room can no longer edit or point at it", which is why it is
    asserted rather than assumed to be unreachable from the UI.
    """
    owner = register_account(client, name="Owner", email="self_owner@mathclass.edu")
    room = create_room(client, owner["access_token"], name="Self revoke")
    code = room["room_code"]
    user_id = owner["user"]["id"]

    before = _member(client, code, owner["access_token"], user_id)
    assert before["can_write"] is True
    assert before["can_highlight"] is True

    for payload in (
        {"can_write": False},
        {"can_highlight": False},
        {"can_write": False, "can_highlight": False},
    ):
        response = _patch(client, code, user_id, owner["access_token"], payload)
        assert response.status_code == 400, response.text
        assert "host" in response.json()["detail"].lower()

    after = _member(client, code, owner["access_token"], user_id)
    assert after["can_write"] is True
    assert after["can_highlight"] is True

    # Only revocation is refused. An explicit re-grant is still a valid request,
    # so a client that sends the full permission set on every toggle keeps working.
    still = _patch(client, code, user_id, owner["access_token"], {"can_write": True})
    assert still.status_code == 200, still.text
    assert still.json()["can_write"] is True
    assert still.json()["can_highlight"] is True


def _member(client: TestClient, room_code: str, token: str, user_id: str) -> dict:
    room = client.get(f"/rooms/{room_code}", headers=auth_headers(token)).json()
    return next(member for member in room["members"] if member["user_id"] == user_id)


def test_admission_is_view_only_without_laser_or_writing(client: TestClient) -> None:
    """The admission default is the product contract, not a frontend habit.

    A student who has just been let in may navigate but may not highlight or edit
    it. Both values come from the server row, so a client cannot change them by
    rendering a different toolbar.
    """
    owner, room, students = _room_with_two_students(client)
    member = _member(
        client, room["room_code"], owner["access_token"], students[0]["user"]["id"]
    )

    assert member["admission_status"] == "ADMITTED"
    assert member["can_write"] is False
    assert member["can_highlight"] is False


def test_disabling_the_laser_survives_re_admission_and_write_changes(
    client: TestClient,
) -> None:
    owner, room, students = _room_with_two_students(client)
    student = students[0]
    code = room["room_code"]

    disabled = _patch(
        client, code, student["user"]["id"], owner["access_token"], {"can_highlight": False}
    )
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["can_highlight"] is False

    # Admitting an already-admitted member is a no-op and must not restore the
    # default behind the teacher's back.
    again = client.post(
        f"/rooms/{code}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )
    assert again.status_code == 200, again.text
    assert again.json()["can_highlight"] is False

    # Granting writing is a separate permission and leaves the laser alone.
    granted = _patch(
        client, code, student["user"]["id"], owner["access_token"], {"can_write": True}
    )
    assert granted.json()["can_write"] is True
    assert granted.json()["can_highlight"] is False

    # Revoking writing must not quietly re-enable a laser the teacher turned off.
    revoked = _patch(
        client, code, student["user"]["id"], owner["access_token"], {"can_write": False}
    )
    assert revoked.json()["can_write"] is False
    assert revoked.json()["can_highlight"] is False


def test_revoking_writing_preserves_an_explicit_laser_grant(client: TestClient) -> None:
    owner, room, students = _room_with_two_students(client)
    student = students[0]
    code = room["room_code"]

    assert _patch(client, code, student["user"]["id"], owner["access_token"], {"can_highlight": True}).status_code == 200
    _patch(client, code, student["user"]["id"], owner["access_token"], {"can_write": True})
    revoked = _patch(
        client, code, student["user"]["id"], owner["access_token"], {"can_write": False}
    )

    assert revoked.json()["can_write"] is False
    # Untouched by the write changes: the explicit laser grant stays on.
    assert revoked.json()["can_highlight"] is True


def test_highlight_updates_are_refused_once_the_laser_is_disabled(
    client: TestClient,
) -> None:
    owner, room, students = _room_with_two_students(client)
    student = students[0]
    code = room["room_code"]

    assert _patch(
        client, code, student["user"]["id"], owner["access_token"], {"can_highlight": False}
    ).status_code == 200

    with room_socket(client, code, student["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "HIGHLIGHT_UPDATE",
                "roomId": code,
                "payload": {"strokes": [{"points": [[0, 0], [10, 10]]}]},
            }
        )
        error = _receive(ws, "ERROR")
        assert error["payload"]["code"] == "FORBIDDEN_HIGHLIGHT"


def test_raising_a_hand_grants_nothing(client: TestClient) -> None:
    owner, room, students = _room_with_two_students(client)
    student = students[0]
    code = room["room_code"]

    with room_socket(client, code, student["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "RAISE_HAND", "roomId": code, "payload": {}})
        state = _receive_hand_for(ws, student["user"]["id"])
        assert [request["userId"] for request in state["payload"]["requests"]] == [
            student["user"]["id"]
        ]

    # The request is a request: neither permission moved.
    member = _member(client, code, owner["access_token"], student["user"]["id"])
    assert member["can_write"] is False
    assert member["can_highlight"] is False

    # And the board still refuses a write from that student.
    with room_socket(client, code, student["access_token"]) as ws:
        _receive(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": code,
                "payload": {"elements": [{"id": "after-raise", "type": "rectangle"}]},
            }
        )
        assert _receive(ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"


def test_a_waiting_student_cannot_read_the_board_or_signal(client: TestClient) -> None:
    """Before admission there is no board and no request queue to reach."""
    owner = register_account(
        client, name="Owner", email="auth_owner_wait@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Waiting")
    waiting = register_account(
        client, name="Waiting", email="auth_waiting@mathclass.edu"
    )
    join_with_invite(
        client, room["room_code"], owner["access_token"], waiting["access_token"]
    )

    member = _member(
        client, room["room_code"], owner["access_token"], waiting["user"]["id"]
    )
    assert member["admission_status"] == "WAITING"
    # The permission row is already seeded, so admission does not have to invent
    # it later; nothing is granted before the teacher acts.
    assert member["can_write"] is False
    assert member["can_highlight"] is False

    with client.websocket_connect(f"/ws/rooms/{room['room_code']}") as websocket:
        ticket = issue_ticket(client, waiting["access_token"])
        websocket.send_json({"type": "AUTH", "ticket": ticket})
        message = receive_json_within(websocket)
        assert message["type"] == "WAITING_STATUS"
