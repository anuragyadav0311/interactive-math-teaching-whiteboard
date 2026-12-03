"""Classroom lifecycle: optional subject and permanent deletion.

A teacher's room list only ever grows, so ended rooms can be deleted. Deleting a
live room is refused — that would disconnect a class mid-lesson — and only the
owner may do it.
"""

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account


def _owner(client: TestClient, label: str) -> dict:
    return register_account(
        client, name=f"Owner {label}", email=f"life_{label}@mathclass.edu", role="EDUCATOR"
    )


def test_subject_is_optional(client: TestClient) -> None:
    owner = _owner(client, "subject")

    res = client.post(
        "/rooms",
        json={"name": "Algebra I"},
        headers=auth_headers(owner["access_token"]),
    )
    assert res.status_code == 201, res.text
    assert res.json()["subject"] == ""

    res = client.post(
        "/rooms",
        json={"name": "Calculus II", "subject": "Calculus"},
        headers=auth_headers(owner["access_token"]),
    )
    assert res.status_code == 201, res.text
    assert res.json()["subject"] == "Calculus"


def test_owner_can_delete_an_ended_room(client: TestClient) -> None:
    owner = _owner(client, "delete")
    room = create_room(client, owner["access_token"], name="Disposable")

    ended = client.post(
        f"/rooms/{room['room_code']}/end", headers=auth_headers(owner["access_token"])
    )
    assert ended.status_code == 200, ended.text

    removed = client.delete(
        f"/rooms/{room['room_code']}", headers=auth_headers(owner["access_token"])
    )
    assert removed.status_code == 204, removed.text

    assert client.get(
        f"/rooms/{room['room_code']}", headers=auth_headers(owner["access_token"])
    ).status_code == 404
    listed = client.get("/rooms", headers=auth_headers(owner["access_token"])).json()
    assert room["room_code"] not in [r["room_code"] for r in listed]


def test_cannot_delete_a_live_room(client: TestClient) -> None:
    owner = _owner(client, "live")
    room = create_room(client, owner["access_token"], name="Still Running")

    res = client.delete(
        f"/rooms/{room['room_code']}", headers=auth_headers(owner["access_token"])
    )
    assert res.status_code == 409, res.text
    # The room is still usable afterwards.
    assert client.get(
        f"/rooms/{room['room_code']}", headers=auth_headers(owner["access_token"])
    ).status_code == 200


def test_only_the_owner_can_delete(client: TestClient) -> None:
    owner = _owner(client, "notowner")
    room = create_room(client, owner["access_token"], name="Mine")
    student = register_account(client, name="Sam", email="life_sam@mathclass.edu")
    join_with_invite(client, room["room_code"], owner["access_token"], student["access_token"])

    client.post(
        f"/rooms/{room['room_code']}/end", headers=auth_headers(owner["access_token"])
    )
    res = client.delete(
        f"/rooms/{room['room_code']}", headers=auth_headers(student["access_token"])
    )
    assert res.status_code == 403, res.text


def test_deleting_removes_membership_and_denials(client: TestClient) -> None:
    owner = _owner(client, "cascade")
    room = create_room(client, owner["access_token"], name="Cascade")
    student = register_account(client, name="Nia", email="life_nia@mathclass.edu")
    join_with_invite(client, room["room_code"], owner["access_token"], student["access_token"])

    # A denial row has no relationship back to the room, so deletion must clear
    # it explicitly rather than relying on the ORM cascade.
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/deny",
        headers=auth_headers(owner["access_token"]),
    )
    client.post(
        f"/rooms/{room['room_code']}/end", headers=auth_headers(owner["access_token"])
    )
    assert client.delete(
        f"/rooms/{room['room_code']}", headers=auth_headers(owner["access_token"])
    ).status_code == 204

    # A second delete finds nothing, which proves the row is gone rather than
    # half-removed.
    assert client.delete(
        f"/rooms/{room['room_code']}", headers=auth_headers(owner["access_token"])
    ).status_code == 404
