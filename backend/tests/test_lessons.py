"""Durable lessons: round-trip, versioning, validation, authorization, deletion."""

import json

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account


def _rectangle(element_id: str, **extra) -> dict:
    return {
        "id": element_id,
        "type": "rectangle",
        "x": 10,
        "y": 20,
        "width": 120,
        "height": 80,
        "angle": 0,
        **extra,
    }


def _owner(client: TestClient, label: str = "owner") -> dict:
    return register_account(
        client, name="Owner", email=f"lesson_{label}@mathclass.edu", role="EDUCATOR"
    )


def _save(client, room_code, token, *, elements, base_revision=0, **overrides):
    body = {
        "elements": elements,
        "equations": [],
        "notes": "",
        "base_revision": base_revision,
        **overrides,
    }
    return client.put(
        f"/rooms/{room_code}/lesson", json=body, headers=auth_headers(token)
    )


def test_save_then_load_round_trips_the_board(client: TestClient) -> None:
    owner = _owner(client, "roundtrip")
    room = create_room(client, owner["access_token"], name="Round Trip")

    elements = [_rectangle("a"), _rectangle("b", x=200, strokeColor="#ff0000")]
    saved = _save(client, room["room_code"], owner["access_token"], elements=elements)
    assert saved.status_code == 200, saved.text
    assert saved.json()["revision"] == 1
    assert saved.json()["schema_version"] == 1

    loaded = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(owner["access_token"])
    )
    assert loaded.status_code == 200, loaded.text
    body = loaded.json()
    # Fidelity: the stored element array is exactly what was sent, extra keys and
    # all. Anything lossy here would corrupt a restored board.
    assert body["elements"] == elements
    assert body["room_code"] == room["room_code"]


def test_update_requires_the_current_revision(client: TestClient) -> None:
    owner = _owner(client, "version")
    room = create_room(client, owner["access_token"], name="Versioned")

    assert _save(client, room["room_code"], owner["access_token"], elements=[_rectangle("a")]).status_code == 200

    second = _save(
        client, room["room_code"], owner["access_token"], elements=[_rectangle("a"), _rectangle("b")], base_revision=1
    )
    assert second.status_code == 200, second.text
    assert second.json()["revision"] == 2

    # A client that still thinks it is on revision 1 must not overwrite revision 2.
    stale = _save(
        client, room["room_code"], owner["access_token"], elements=[_rectangle("stale")], base_revision=1
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["detail"]["code"] == "STALE_LESSON"
    assert stale.json()["detail"]["current_revision"] == 2

    # ...and the newer board is untouched.
    current = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(owner["access_token"])
    ).json()
    assert [e["id"] for e in current["elements"]] == ["a", "b"]


def test_malformed_payloads_are_rejected(client: TestClient) -> None:
    owner = _owner(client, "malformed")
    room = create_room(client, owner["access_token"], name="Malformed")
    token = owner["access_token"]

    # Missing id
    assert _save(client, room["room_code"], token, elements=[{"type": "rectangle"}]).status_code == 422
    # Blank id
    assert _save(client, room["room_code"], token, elements=[{"id": "   "}]).status_code == 422
    # Not a list
    bad = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={"elements": "nope", "base_revision": 0},
        headers=auth_headers(token),
    )
    assert bad.status_code == 422
    # Unknown schema version
    assert _save(client, room["room_code"], token, elements=[], schema_version=99).status_code == 422
    # Negative revision
    assert _save(client, room["room_code"], token, elements=[], base_revision=-1).status_code == 422

    # Non-finite numbers survive JSON parsing in Python, so they must be rejected
    # explicitly rather than being stored.
    raw = json.dumps(
        {
            "elements": [{"id": "nan", "type": "rectangle", "x": float("nan")}],
            "base_revision": 0,
        }
    ).replace("NaN", "NaN")
    nan_res = client.put(
        f"/rooms/{room['room_code']}/lesson",
        content=raw,
        headers={**auth_headers(token), "Content-Type": "application/json"},
    )
    assert nan_res.status_code == 422, nan_res.text


def test_oversized_payloads_are_rejected(client: TestClient) -> None:
    owner = _owner(client, "oversized")
    room = create_room(client, owner["access_token"], name="Oversized")
    token = owner["access_token"]

    too_many = [_rectangle(f"e{i}") for i in range(5_001)]
    res = _save(client, room["room_code"], token, elements=too_many)
    assert res.status_code == 413, res.text

    # One huge element rather than many small ones.
    huge = [_rectangle("big", customData="x" * 4_100_000)]
    res = _save(client, room["room_code"], token, elements=huge)
    assert res.status_code == 413, res.text

    # Nothing was written by the rejected attempts.
    assert client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(token)
    ).status_code == 404


def test_only_the_owner_can_touch_a_lesson(client: TestClient) -> None:
    owner = _owner(client, "authz")
    room = create_room(client, owner["access_token"], name="Guarded")
    assert _save(client, room["room_code"], owner["access_token"], elements=[_rectangle("a")]).status_code == 200

    student = register_account(client, name="Sam", email="lesson_sam@mathclass.edu")
    join_with_invite(client, room["room_code"], owner["access_token"], student["access_token"])
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )

    # An admitted member still cannot read the durable copy.
    assert client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(student["access_token"])
    ).status_code == 403

    # A stranger cannot even confirm the room exists.
    outsider = register_account(client, name="Out", email="lesson_out@mathclass.edu")
    assert client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(outsider["access_token"])
    ).status_code == 404
    assert client.get(f"/rooms/{room['room_code']}/lesson").status_code == 401


def test_rename_archive_and_delete(client: TestClient) -> None:
    owner = _owner(client, "lifecycle")
    room = create_room(client, owner["access_token"], name="Lifecycle")
    token = owner["access_token"]
    assert _save(client, room["room_code"], token, elements=[_rectangle("a")]).status_code == 200

    renamed = client.patch(
        f"/rooms/{room['room_code']}/lesson",
        json={"title": "Partial derivatives"},
        headers=auth_headers(token),
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["title"] == "Partial derivatives"

    archived = client.post(
        f"/rooms/{room['room_code']}/lesson/archive",
        json={"archived": True},
        headers=auth_headers(token),
    )
    assert archived.status_code == 200, archived.text
    assert archived.json()["archived"] is True

    # Archived lessons drop out of the default listing but can be requested.
    assert client.get("/lessons", headers=auth_headers(token)).json() == []
    listed = client.get("/lessons?include_archived=true", headers=auth_headers(token)).json()
    assert [item["room_code"] for item in listed] == [room["room_code"]]

    deleted = client.delete(f"/rooms/{room['room_code']}/lesson", headers=auth_headers(token))
    assert deleted.status_code == 204, deleted.text
    assert client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(token)
    ).status_code == 404
    # Deleting twice is a 404, not a 500.
    assert client.delete(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(token)
    ).status_code == 404


def test_listing_shows_only_owned_lessons(client: TestClient) -> None:
    first = _owner(client, "list1")
    second = _owner(client, "list2")
    room_a = create_room(client, first["access_token"], name="Room A")
    room_b = create_room(client, second["access_token"], name="Room B")
    assert _save(client, room_a["room_code"], first["access_token"], elements=[_rectangle("a")]).status_code == 200
    assert _save(client, room_b["room_code"], second["access_token"], elements=[_rectangle("b")]).status_code == 200

    listed = client.get("/lessons", headers=auth_headers(first["access_token"])).json()
    assert [item["room_code"] for item in listed] == [room_a["room_code"]]
    assert listed[0]["element_count"] == 1


def test_deleting_the_room_removes_its_lesson(client: TestClient) -> None:
    owner = _owner(client, "cascade")
    room = create_room(client, owner["access_token"], name="Cascade")
    token = owner["access_token"]
    assert _save(client, room["room_code"], token, elements=[_rectangle("a")]).status_code == 200

    client.post(f"/rooms/{room['room_code']}/end", headers=auth_headers(token))
    assert client.delete(f"/rooms/{room['room_code']}", headers=auth_headers(token)).status_code == 204
    assert client.get("/lessons", headers=auth_headers(token)).json() == []


def test_a_student_cannot_overwrite_the_teacher_lesson(client: TestClient) -> None:
    """Board write access is live-only; the durable copy stays owner-only.

    A student may be allowed to draw on the shared board, but that must never
    become permission to replace the saved lesson over HTTP.
    """
    owner = _owner(client, "student_write")
    room = create_room(client, owner["access_token"], name="Owner Only")
    token = owner["access_token"]
    assert _save(client, room["room_code"], token, elements=[_rectangle("a")]).status_code == 200

    student = register_account(client, name="Sam", email="lesson_writer@mathclass.edu")
    join_with_invite(client, room["room_code"], token, student["access_token"])
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(token),
    )
    # The student really can write on the live board.
    client.patch(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
        json={"can_write": True},
        headers=auth_headers(token),
    )

    student_headers = auth_headers(student["access_token"])
    overwrite = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={"elements": [_rectangle("student")], "base_revision": 1},
        headers=student_headers,
    )
    assert overwrite.status_code == 403, overwrite.text

    assert client.patch(
        f"/rooms/{room['room_code']}/lesson",
        json={"title": "Hijacked"},
        headers=student_headers,
    ).status_code == 403
    assert client.post(
        f"/rooms/{room['room_code']}/lesson/archive",
        json={"archived": True},
        headers=student_headers,
    ).status_code == 403
    assert client.delete(
        f"/rooms/{room['room_code']}/lesson", headers=student_headers
    ).status_code == 403

    # Nothing the student sent reached the stored copy.
    current = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(token)
    ).json()
    assert [e["id"] for e in current["elements"]] == ["a"]
    assert current["revision"] == 1
    assert current["title"] == "Owner Only"


def test_a_stranger_cannot_probe_a_lesson_by_writing(client: TestClient) -> None:
    owner = _owner(client, "stranger_write")
    room = create_room(client, owner["access_token"], name="Private")
    assert _save(client, room["room_code"], owner["access_token"], elements=[_rectangle("a")]).status_code == 200

    outsider = register_account(client, name="Out", email="lesson_outsider2@mathclass.edu")
    # 404, not 403: a write must not confirm that the room exists.
    res = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={"elements": [], "base_revision": 1},
        headers=auth_headers(outsider["access_token"]),
    )
    assert res.status_code == 404, res.text


def test_a_student_cannot_overwrite_the_teacher_lesson(client: TestClient) -> None:
    """Board write access is live-only; the durable copy stays owner-only.

    A student may be allowed to draw on the shared board, but that must never
    become permission to replace the saved lesson over HTTP.
    """
    owner = _owner(client, "student_write")
    room = create_room(client, owner["access_token"], name="Owner Only")
    token = owner["access_token"]
    assert _save(client, room["room_code"], token, elements=[_rectangle("a")]).status_code == 200

    student = register_account(client, name="Sam", email="lesson_writer@mathclass.edu")
    join_with_invite(client, room["room_code"], token, student["access_token"])
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(token),
    )
    # The student really can write on the live board.
    client.patch(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
        json={"can_write": True},
        headers=auth_headers(token),
    )

    student_headers = auth_headers(student["access_token"])
    overwrite = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={"elements": [_rectangle("student")], "base_revision": 1},
        headers=student_headers,
    )
    assert overwrite.status_code == 403, overwrite.text

    assert client.patch(
        f"/rooms/{room['room_code']}/lesson",
        json={"title": "Hijacked"},
        headers=student_headers,
    ).status_code == 403
    assert client.post(
        f"/rooms/{room['room_code']}/lesson/archive",
        json={"archived": True},
        headers=student_headers,
    ).status_code == 403
    assert client.delete(
        f"/rooms/{room['room_code']}/lesson", headers=student_headers
    ).status_code == 403

    # Nothing the student sent reached the stored copy.
    current = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(token)
    ).json()
    assert [e["id"] for e in current["elements"]] == ["a"]
    assert current["revision"] == 1
    assert current["title"] == "Owner Only"


def test_a_stranger_cannot_probe_a_lesson_by_writing(client: TestClient) -> None:
    owner = _owner(client, "stranger_write")
    room = create_room(client, owner["access_token"], name="Private")
    assert _save(client, room["room_code"], owner["access_token"], elements=[_rectangle("a")]).status_code == 200

    outsider = register_account(client, name="Out", email="lesson_outsider2@mathclass.edu")
    # 404, not 403: a write must not confirm that the room exists.
    res = client.put(
        f"/rooms/{room['room_code']}/lesson",
        json={"elements": [], "base_revision": 1},
        headers=auth_headers(outsider["access_token"]),
    )
    assert res.status_code == 404, res.text
