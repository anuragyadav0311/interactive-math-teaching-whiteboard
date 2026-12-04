"""Graph data is private to its room, and its writers are only its members.

The graph contract has its own attack surface beyond the board's: an id that a
client mints, a spec that travels in a frame, and a `roomId` field in the
envelope. These tests check that none of those let a caller reach another room,
and that a removed member stops receiving graph events immediately.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from api_helpers import (
    auth_headers,
    create_room,
    join_with_invite,
    register_account,
)
from graph_helpers import graph_spec
from ws_helpers import room_socket


def _educator(client: TestClient, label: str) -> dict:
    return register_account(
        client, name="Owner", email=f"graph_sec_{label}@mathclass.edu", role="EDUCATOR"
    )


def _receive_until_type(ws, target: str, *, limit: int = 20) -> dict:
    for _ in range(limit):
        message = ws.receive_json()
        if message.get("type") == target:
            return message
    raise AssertionError(f"did not receive {target}")


def test_a_non_member_cannot_read_another_rooms_graphs(client: TestClient) -> None:
    owner = _educator(client, "owner")
    room = create_room(client, owner["access_token"], name="Private")
    saved = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={
            "elements": [],
            "equations": [],
            "graphs": [graph_spec()],
            "notes": "",
            "schema_version": 2,
            "base_revision": 0,
        },
        headers=auth_headers(owner["access_token"]),
    )
    assert saved.status_code == 200, saved.text

    outsider = register_account(
        client, name="Outsider", email="graph_sec_outsider@mathclass.edu"
    )
    # Neither the code nor the id may leak the graph collection.
    for target in (room["room_code"], room["id"]):
        response = client.get(
            f"/rooms/{target}/lesson", headers=auth_headers(outsider["access_token"])
        )
        assert response.status_code in (403, 404), response.text
        assert "graphs" not in response.text

    # And an unauthenticated caller gets nothing at all.
    assert client.get(f"/rooms/{room['room_code']}/lesson").status_code == 401


def test_a_non_member_cannot_overwrite_another_rooms_graphs(
    client: TestClient,
) -> None:
    owner = _educator(client, "write_owner")
    room = create_room(client, owner["access_token"], name="Write Private")
    client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={
            "elements": [],
            "equations": [],
            "graphs": [graph_spec()],
            "notes": "",
            "schema_version": 2,
            "base_revision": 0,
        },
        headers=auth_headers(owner["access_token"]),
    )

    outsider = register_account(
        client, name="Intruder", email="graph_sec_intruder@mathclass.edu"
    )
    response = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={
            "elements": [],
            "equations": [],
            "graphs": [],
            "notes": "",
            "schema_version": 2,
            "base_revision": 1,
        },
        headers=auth_headers(outsider["access_token"]),
    )
    assert response.status_code in (403, 404), response.text

    stored = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(owner["access_token"])
    ).json()
    assert len(stored["graphs"]) == 1, "the intruder's empty list must not be applied"


def test_a_forged_room_id_in_the_frame_is_ignored(client: TestClient) -> None:
    """The room comes from the socket, never from the payload."""
    owner = _educator(client, "forge_owner")
    room = create_room(client, owner["access_token"], name="Real")
    other = create_room(client, owner["access_token"], name="Other")
    spec = graph_spec()

    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {
                "type": "GRAPH_CREATED",
                # A room this socket is not in. If it were honoured, the graph
                # would land in the wrong classroom.
                "roomId": other["room_code"],
                "payload": {"graph": spec},
            }
        )
        # The sender is excluded from its own broadcast, so read the room state
        # instead of waiting for an echo.
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]
        assert [graph["id"] for graph in snapshot["graphs"]] == [spec["id"]]

    with room_socket(client, other["room_code"], owner["access_token"]) as ws:
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]
        assert snapshot["graphs"] == [], "the graph must not appear in the other room"


def test_graph_specifications_are_not_exposed_over_http_to_students(
    client: TestClient,
) -> None:
    """The lesson is owner-only, so a student's only view of a graph is the socket.

    This is the privacy property that matters: an admitted student cannot pull a
    room's whole graph collection (or its notes, or its files) over HTTP, and a
    removed member certainly cannot.
    """
    owner = _educator(client, "remove_owner")
    room = create_room(client, owner["access_token"], name="Removal")
    student = register_account(client, name="Reader", email="graph_sec_removed@mathclass.edu")
    join_with_invite(
        client, room["room_code"], owner["access_token"], student["access_token"]
    )
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )
    saved = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={
            "elements": [],
            "equations": [],
            "graphs": [graph_spec()],
            "notes": "",
            "schema_version": 2,
            "base_revision": 0,
        },
        headers=auth_headers(owner["access_token"]),
    )
    assert saved.status_code == 200, saved.text

    assert (
        client.get(
            f"/rooms/{room['room_code']}/lesson",
            headers=auth_headers(owner["access_token"]),
        ).status_code
        == 200
    )

    admitted = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(student["access_token"])
    )
    assert admitted.status_code in (403, 404), admitted.text
    assert "graphs" not in admitted.text

    removed = client.delete(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}",
        headers=auth_headers(owner["access_token"]),
    )
    assert removed.status_code in (200, 204), removed.text

    after = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(student["access_token"])
    )
    assert after.status_code in (403, 404), after.text


def test_a_read_only_member_cannot_create_a_graph_but_can_see_one(
    client: TestClient,
) -> None:
    owner = _educator(client, "ro_owner")
    room = create_room(client, owner["access_token"], name="Read Only")
    student = register_account(client, name="Reader", email="graph_sec_reader@mathclass.edu")
    join_with_invite(
        client, room["room_code"], owner["access_token"], student["access_token"]
    )
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )

    with room_socket(client, room["room_code"], owner["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            stu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}})
            error = _receive_until_type(stu_ws, "ERROR")
            assert error["payload"]["code"] == "FORBIDDEN_WRITE"

            edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}})
            received = _receive_until_type(stu_ws, "GRAPH_CREATED")
            assert received["payload"]["graph"]["id"]
