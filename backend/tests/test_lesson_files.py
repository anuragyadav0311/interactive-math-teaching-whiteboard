"""Image binaries: stored with the lesson, bounded, owner-only, cleaned up.

The board carries a ``fileId``; the bytes live in ``lesson_files``. These tests
cover the whole path — upload, reference, reload, quota, validation, access,
pruning and deletion — because a half-working version silently drops images.
"""

from __future__ import annotations

import base64

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from app.lessons import files


def _padded_png(size: int) -> bytes:
    """A PNG with a readable IHDR (1x1) padded to ``size`` bytes.

    The quota tests only need a valid PNG header with declared dimensions; the
    dimension check (M8.Q3) reads width/height from the IHDR chunk, so a bare
    magic-prefix blob is no longer a well-formed upload.
    """
    header = (
        b"\x89PNG\r\n\x1a\n"
        + b"\x00\x00\x00\x0dIHDR"
        + b"\x00\x00\x00\x01"
        + b"\x00\x00\x00\x01"
        + b"\x08\x06\x00\x00\x00\x00\x00\x00\x00"
    )
    return header + b"y" * (size - len(header))


# A real 1x1 transparent PNG.
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
PNG_DATA_URL = "data:image/png;base64," + base64.b64encode(PNG_1X1).decode()


def _room(client: TestClient):
    owner = register_account(
        client, name="Owner", email="files_owner@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Files")
    return owner, room


def _save(client, code, token, elements, *, base_revision=0):
    return client.put(
        f"/rooms/{code}/lesson",
        json={"elements": elements, "equations": [], "notes": "", "base_revision": base_revision},
        headers=auth_headers(token),
    )


def _upload(client, code, token, file_id="file-1", data_url=PNG_DATA_URL):
    return client.post(
        f"/rooms/{code}/lesson/files",
        json={"file_id": file_id, "data_url": data_url},
        headers=auth_headers(token),
    )


def _image_element(file_id: str, element_id: str = "img-1") -> dict:
    return {
        "id": element_id,
        "type": "image",
        "fileId": file_id,
        "x": 0,
        "y": 0,
        "width": 10,
        "height": 10,
    }


def test_a_stored_file_round_trips_with_its_lesson(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]

    assert _save(client, code, token, [_image_element("file-1")]).status_code == 200

    stored = _upload(client, code, token)
    assert stored.status_code == 201, stored.text
    assert stored.json() == {"file_id": "file-1", "mime_type": "image/png", "byte_size": len(PNG_1X1)}

    download = client.get(
        f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)
    )
    assert download.status_code == 200
    assert download.content == PNG_1X1
    assert download.headers["content-type"] == "image/png"
    assert download.headers["cache-control"] == "private, no-store"

    # The element still references it after a reload.
    lesson = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()
    assert lesson["elements"][0]["fileId"] == "file-1"


def test_unsupported_types_and_bad_signatures_are_refused(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]
    _save(client, code, token, [])

    text = "data:text/plain;base64," + base64.b64encode(b"hello").decode()
    assert _upload(client, code, token, "t1", text).status_code == 422

    # PNG bytes declared as a JPEG.
    lying = "data:image/jpeg;base64," + base64.b64encode(PNG_1X1).decode()
    assert _upload(client, code, token, "t2", lying).status_code == 422

    svg = "data:image/svg+xml;base64," + base64.b64encode(b"<svg/>").decode()
    assert _upload(client, code, token, "t3", svg).status_code == 422


def test_a_file_id_can_never_be_a_path(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]
    _save(client, code, token, [])

    for file_id in ("../escape", "a/b", "..", "x" * 65, ""):
        response = _upload(client, code, token, file_id)
        assert response.status_code == 422, (file_id, response.status_code)


def test_the_per_file_ceiling_is_enforced(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]
    _save(client, code, token, [])

    oversized = b"\x89PNG\r\n\x1a\n" + b"x" * (files.MAX_FILE_BYTES + 1)
    data_url = "data:image/png;base64," + base64.b64encode(oversized).decode()
    response = _upload(client, code, token, "big", data_url)
    assert response.status_code in (413, 422), response.status_code


def test_the_per_lesson_ceiling_is_enforced(client: TestClient, monkeypatch) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]
    _save(client, code, token, [])

    monkeypatch.setattr(files, "MAX_LESSON_FILE_BYTES", 200_000)
    payload = _padded_png(120_000)
    data_url = "data:image/png;base64," + base64.b64encode(payload).decode()

    assert _upload(client, code, token, "one", data_url).status_code == 201
    second = _upload(client, code, token, "two", data_url)
    assert second.status_code == 413, second.text


def test_a_student_cannot_read_or_write_lesson_files(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]
    _save(client, code, token, [_image_element("file-1")])
    _upload(client, code, token)

    student = register_account(client, name="Sam", email="files_student@mathclass.edu")
    join_with_invite(client, code, token, student["access_token"])
    client.post(
        f"/rooms/{code}/members/{student['user']['id']}/admit",
        headers=auth_headers(token),
    )

    # M8.Q3 / B-08: delivery is room-scoped, so an admitted member with view
    # permission receives the referenced bytes; uploading still needs write
    # permission (checked below) and managing the durable lesson stays owner-only.
    download = client.get(
        f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(student["access_token"])
    )
    assert download.status_code == 200
    assert download.content == PNG_1X1
    assert _upload(client, code, student["access_token"], "x").status_code == 403

    stranger = register_account(client, name="Out", email="files_stranger@mathclass.edu")
    assert (
        client.get(
            f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(stranger["access_token"])
        ).status_code
        == 404
    )


def test_unreferenced_files_are_pruned_on_save(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]

    _save(client, code, token, [_image_element("file-1")])
    _upload(client, code, token)
    assert client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)).status_code == 200

    # The image is deleted from the board: the bytes go with it.
    assert _save(client, code, token, [], base_revision=1).status_code == 200
    assert client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)).status_code == 404


def test_deleting_a_lesson_deletes_its_files(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]

    _save(client, code, token, [_image_element("file-1")])
    _upload(client, code, token)

    assert client.delete(f"/rooms/{code}/lesson", headers=auth_headers(token)).status_code == 204
    assert client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).status_code == 404
    assert client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)).status_code == 404


def test_replacing_a_file_does_not_double_count_the_quota(client: TestClient, monkeypatch) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]
    _save(client, code, token, [_image_element("file-1")])

    monkeypatch.setattr(files, "MAX_LESSON_FILE_BYTES", len(PNG_1X1) + 10)
    assert _upload(client, code, token, "file-1").status_code == 201
    # Same id again: replaced, not added.
    assert _upload(client, code, token, "file-1").status_code == 201


def test_deleting_a_room_removes_lesson_files_and_preserves_other_data(client: TestClient) -> None:
    owner = register_account(client, name="Owner", email="room_delete_owner@mathclass.edu")
    other = register_account(client, name="Other", email="room_delete_other@mathclass.edu")
    owner_token = owner["access_token"]
    other_token = other["access_token"]

    room_a = create_room(client, owner_token, name="Room A")
    room_b = create_room(client, owner_token, name="Room B")
    room_o = create_room(client, other_token, name="Other room")
    code_a, code_b, code_o = room_a["room_code"], room_b["room_code"], room_o["room_code"]
    for code, token in ((code_a, owner_token), (code_b, owner_token), (code_o, other_token)):
        assert _save(client, code, token, [_image_element("file-1")]).status_code == 200
        assert _upload(client, code, token).status_code == 201

    # Active and ending rooms refuse deletion: the Q3 staged end is the only way out.
    assert client.delete(f"/rooms/{code_a}", headers=auth_headers(owner_token)).status_code == 409
    assert client.post(f"/rooms/{code_a}/end/prepare", headers=auth_headers(owner_token)).status_code == 200
    assert client.delete(f"/rooms/{code_a}", headers=auth_headers(owner_token)).status_code == 409
    assert client.post(f"/rooms/{code_a}/end/cancel", headers=auth_headers(owner_token)).status_code == 200

    # Only the owner can delete.
    assert client.delete(f"/rooms/{code_a}", headers=auth_headers(other_token)).status_code in (403, 404)
    assert client.get(f"/rooms/{code_a}/lesson/files/file-1", headers=auth_headers(owner_token)).status_code == 200

    # Ending a session keeps the saved board and its files.
    ended = client.post(f"/rooms/{code_a}/end/confirm", json={
        "final_lesson": {"elements": [_image_element("file-1")], "equations": [], "notes": "", "base_revision": 1},
    }, headers=auth_headers(owner_token))
    assert ended.status_code == 200, ended.text
    assert client.get(f"/rooms/{code_a}/lesson/files/file-1", headers=auth_headers(owner_token)).status_code == 200

    # Permanent deletion removes the room, its lesson and its stored image bytes.
    assert client.delete(f"/rooms/{code_a}", headers=auth_headers(owner_token)).status_code == 204
    assert client.get(f"/rooms/{code_a}/lesson", headers=auth_headers(owner_token)).status_code == 404
    assert client.get(f"/rooms/{code_a}/lesson/files/file-1", headers=auth_headers(owner_token)).status_code == 404
    repeated = client.delete(f"/rooms/{code_a}", headers=auth_headers(owner_token))
    assert repeated.status_code == 404

    # Unrelated rooms and other accounts' data are untouched.
    for code, token in ((code_b, owner_token), (code_o, other_token)):
        lesson = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token))
        assert lesson.status_code == 200
        assert lesson.json()["elements"][0]["fileId"] == "file-1"
        assert client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(token)).status_code == 200


def test_committed_live_image_ready_is_room_scoped_and_has_no_binary(client: TestClient) -> None:
    from ws_helpers import room_socket, receive_until_type, receive_json_within
    owner, room = _room(client)
    code, token = room["room_code"], owner["access_token"]
    peer = register_account(client, name="Reader", email="files_reader_ready@mathclass.edu")
    join_with_invite(client, code, token, peer["access_token"])
    assert client.post(f"/rooms/{code}/members/{peer['user']['id']}/admit", headers=auth_headers(token)).status_code < 300
    with room_socket(client, code, token) as ow:
        snapshot = receive_until_type(ow, "BOARD_SNAPSHOT")
        with room_socket(client, code, peer["access_token"]) as pw:
            receive_until_type(pw, "BOARD_SNAPSHOT")
            ow.send_json({"type":"BOARD_UPDATE", "roomId":code,"payload":{"elements":[_image_element("file-1")],
                "baseRevision":snapshot["payload"]["version"], "operationId":"ready-image-1"}})
            receive_until_type(pw, "BOARD_UPDATE")
            # Before storage, the placed file is absent for admitted readers.
            assert client.get(f"/rooms/{code}/lesson/files/file-1", headers=auth_headers(peer["access_token"])).status_code == 404
            assert _upload(client,code,peer["access_token"]).status_code == 403
            assert _upload(client,code,token,"unreferenced-file").status_code == 201
            assert _upload(client,code,token).status_code == 201
            ready = receive_until_type(pw,"LESSON_FILE_READY")
            assert ready == {"type":"LESSON_FILE_READY","roomId":code,"senderId":"server","payload":{"fileId":"file-1"}}
            assert receive_until_type(ow,"LESSON_FILE_READY") == ready
            get = client.get(f"/rooms/{code}/lesson/files/file-1",headers=auth_headers(peer["access_token"]))
            assert get.status_code == 200 and get.content == PNG_1X1
            # A duplicate immutable upload can re-announce only the live file.
            assert _upload(client,code,token).status_code == 201
            assert receive_until_type(pw,"LESSON_FILE_READY") == ready
            receive_until_type(ow,"LESSON_FILE_READY")
            # The deleted image no longer produces a readiness frame. A real
            # subsequent board request is the ordering barrier, not a sleep.
            element = _image_element("file-1");element["isDeleted"] = True;element["version"] = 2
            ow.send_json({"type":"BOARD_UPDATE","roomId":code,"payload":{"elements":[element],"baseRevision":1,"operationId":"ready-image-delete"}})
            receive_until_type(pw,"BOARD_UPDATE")
            assert _upload(client,code,token).status_code == 201
            pw.send_json({"type":"BOARD_REQUEST","roomId":code,"payload":{}})
            for _ in range(10):
                event = receive_json_within(pw)
                assert event["type"] != "LESSON_FILE_READY"
                if event["type"] == "BOARD_SNAPSHOT":
                    break
            else:
                raise AssertionError("missing post-delete snapshot barrier")
