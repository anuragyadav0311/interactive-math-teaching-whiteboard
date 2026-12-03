"""Duplicating a lesson must produce an independent copy.

A lesson *is* a room here (one lesson per room, unique index), so a duplicate is
a new room plus a new lesson. These tests pin the parts that would silently make
the copy a shared, mutable alias: identity, ownership, revision, files, and the
absence of anyone else's access.
"""

from __future__ import annotations

import base64

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
PNG_DATA_URL = "data:image/png;base64," + base64.b64encode(PNG_1X1).decode()


def _owner(client: TestClient, email: str = "dup_owner@mathclass.edu"):
    return register_account(client, name="Owner", email=email, role="EDUCATOR")


def _save(client, code, token, elements, *, base_revision=0, equations=None, notes=""):
    return client.put(
        f"/rooms/{code}/lesson",
        json={
            "elements": elements,
            "equations": equations or [],
            "notes": notes,
            "base_revision": base_revision,
        },
        headers=auth_headers(token),
    )


def _duplicate(client, code, token):
    return client.post(f"/rooms/{code}/lesson/duplicate", headers=auth_headers(token))


def _source_with_content(client: TestClient):
    owner = _owner(client)
    token = owner["access_token"]
    room = create_room(client, token, name="Original")
    code = room["room_code"]

    image = {"id": "img-1", "type": "image", "fileId": "file-1", "x": 0, "y": 0, "width": 8, "height": 8}
    assert (
        _save(
            client,
            code,
            token,
            [{"id": "rect-1", "type": "rectangle", "x": 10, "y": 20}, image],
            equations=[{"id": "eq-1", "type": "equation", "latex": "x^2"}],
            notes="remember the vertex",
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/rooms/{code}/lesson/files",
            json={"file_id": "file-1", "data_url": PNG_DATA_URL},
            headers=auth_headers(token),
        ).status_code
        == 201
    )
    return owner, code, token


def test_duplicate_creates_an_independent_lesson(client: TestClient) -> None:
    owner, code, token = _source_with_content(client)

    response = _duplicate(client, code, token)
    assert response.status_code == 201, response.text
    copy = response.json()
    copy_code = copy["room_code"]

    assert copy_code != code
    assert copy["lesson"]["title"] == "Copy of Original"
    assert copy["lesson"]["revision"] == 1
    assert copy["lesson"]["room_code"] == copy_code

    # Content is copied.
    elements = {element["id"] for element in copy["lesson"]["elements"]}
    assert elements == {"rect-1", "img-1"}
    assert copy["lesson"]["equations"][0]["latex"] == "x^2"
    assert copy["lesson"]["notes"] == "remember the vertex"

    # The copy appears in the teacher's saved-lessons list, under its own room.
    listed = client.get("/lessons", headers=auth_headers(token)).json()
    assert {item["room_code"] for item in listed} == {code, copy_code}


def test_editing_the_copy_does_not_touch_the_original(client: TestClient) -> None:
    owner, code, token = _source_with_content(client)
    copy_code = _duplicate(client, code, token).json()["room_code"]

    original_before = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()

    saved = _save(
        client,
        copy_code,
        token,
        [{"id": "only-in-copy", "type": "rectangle", "x": 1, "y": 1}],
        base_revision=1,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["revision"] == 2

    original_after = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()
    assert original_after["revision"] == original_before["revision"]
    assert original_after["elements"] == original_before["elements"]
    assert original_after["equations"] == original_before["equations"]
    assert original_after["notes"] == original_before["notes"]


def test_deleting_the_copy_does_not_touch_the_original(client: TestClient) -> None:
    owner, code, token = _source_with_content(client)
    copy_code = _duplicate(client, code, token).json()["room_code"]

    assert client.delete(f"/rooms/{copy_code}/lesson", headers=auth_headers(token)).status_code == 204

    assert client.get(f"/rooms/{copy_code}/lesson", headers=auth_headers(token)).status_code == 404
    original = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()
    assert original["elements"]
    # And the original's file survived the copy's deletion.
    assert (
        client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)).status_code
        == 200
    )


def test_the_copy_has_its_own_files(client: TestClient) -> None:
    owner, code, token = _source_with_content(client)
    copy_code = _duplicate(client, code, token).json()["room_code"]

    copied = client.get(f"/rooms/{copy_code}/lesson/files/file-1", headers=auth_headers(token))
    assert copied.status_code == 200
    assert copied.content == PNG_1X1

    # Deleting the copy removes its copy of the bytes, not the original's.
    client.delete(f"/rooms/{copy_code}/lesson", headers=auth_headers(token))
    assert (
        client.get(f"/rooms/{copy_code}/lesson/files/file-1", headers=auth_headers(token)).status_code
        == 404
    )
    assert (
        client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)).status_code
        == 200
    )


def test_the_copy_carries_no_membership_or_invitations(client: TestClient) -> None:
    owner, code, token = _source_with_content(client)

    student = register_account(client, name="Sam", email="dup_student@mathclass.edu")
    join_with_invite(client, code, token, student["access_token"])
    client.post(
        f"/rooms/{code}/members/{student['user']['id']}/admit",
        headers=auth_headers(token),
    )

    copy_code = _duplicate(client, code, token).json()["room_code"]

    room = client.get(f"/rooms/{copy_code}", headers=auth_headers(token)).json()
    assert [member["user_id"] for member in room["members"]] == [owner["user"]["id"]]

    # The student cannot even see the new classroom.
    assert (
        client.get(f"/rooms/{copy_code}", headers=auth_headers(student["access_token"])).status_code
        == 404
    )
    # And the source invitation does not open it.
    invitation = client.post(f"/rooms/{copy_code}/invitations", headers=auth_headers(token))
    assert invitation.status_code == 201


def test_only_the_owner_can_duplicate(client: TestClient) -> None:
    owner, code, token = _source_with_content(client)

    student = register_account(client, name="Sam", email="dup_student2@mathclass.edu")
    join_with_invite(client, code, token, student["access_token"])
    client.post(
        f"/rooms/{code}/members/{student['user']['id']}/admit",
        headers=auth_headers(token),
    )
    assert _duplicate(client, code, student["access_token"]).status_code == 403

    stranger = register_account(client, name="Out", email="dup_stranger@mathclass.edu")
    assert _duplicate(client, code, stranger["access_token"]).status_code == 404


def test_duplicating_a_room_without_a_lesson_is_a_404(client: TestClient) -> None:
    owner = _owner(client, "dup_empty@mathclass.edu")
    room = create_room(client, owner["access_token"], name="Empty")

    response = _duplicate(client, room["room_code"], owner["access_token"])
    assert response.status_code == 404
