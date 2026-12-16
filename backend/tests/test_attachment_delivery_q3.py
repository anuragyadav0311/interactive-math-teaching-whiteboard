"""M8.Q3 section 2/3 — attachment commit contract and collaborative delivery.

Images are staged before the manifest references them, the save response
reports referenced-but-missing bytes (the client must not call that Saved),
writers may upload with write permission, admitted viewers may download, and
removed or unauthorized users lose access.
"""

import base64

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account

PNG_A = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
# A different valid 1x1 PNG (different bytes) for replacement-conflict tests.
PNG_B = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg=="
)


def _data_url(data: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(data).decode()


def _image_element(element_id: str, file_id: str) -> dict:
    return {
        "id": element_id,
        "type": "image",
        "x": 0,
        "y": 0,
        "width": 10,
        "height": 10,
        "fileId": file_id,
    }


def _save(client, code, token, elements, *, base_revision=0):
    return client.put(
        f"/rooms/{code}/lesson",
        json={"elements": elements, "equations": [], "notes": "", "base_revision": base_revision},
        headers=auth_headers(token),
    )


def _upload(client, code, token, file_id="file-1", data=PNG_A):
    return client.post(
        f"/rooms/{code}/lesson/files",
        json={"file_id": file_id, "data_url": _data_url(data)},
        headers=auth_headers(token),
    )


def _download(client, code, token, file_id="file-1"):
    return client.get(f"/rooms/{code}/lesson/files/{file_id}", headers=auth_headers(token))


def _setup(client: TestClient, label: str):
    owner = register_account(
        client, name=f"Owner {label}", email=f"att_owner_{label}@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name=f"Att {label}")
    code = room["room_code"]

    def member(name: str, *, admit: bool = True, write: bool = False, view: bool = True):
        user = register_account(
            client, name=name, email=f"att_{label}_{name.lower()}@mathclass.edu"
        )
        join_with_invite(client, code, owner["access_token"], user["access_token"])
        member_id = user["user"]["id"]
        if admit:
            client.post(
                f"/rooms/{code}/members/{member_id}/admit",
                headers=auth_headers(owner["access_token"]),
            )
        if admit and (write or not view):
            body = {}
            if write:
                body["can_write"] = True
            if not view:
                body["can_view"] = False
            patch = client.patch(
                f"/rooms/{code}/members/{member_id}/permissions",
                json=body,
                headers=auth_headers(owner["access_token"]),
            )
            assert patch.status_code == 200, patch.text
        return user

    return owner, room, member


def test_save_reports_missing_bytes_then_staged_upload_completes_commit(
    client: TestClient,
) -> None:
    owner, room, _member = _setup(client, "commit")
    code = room["room_code"]
    token = owner["access_token"]

    first = _save(client, code, token, [_image_element("pic", "file-1")])
    assert first.status_code == 200, first.text
    assert first.json()["missing_file_ids"] == ["file-1"]

    # Upload before the manifest references it: staged bytes exist, the saved
    # lesson still reports the previous revision until re-saved.
    stored = _upload(client, code, token, "file-1", PNG_A)
    assert stored.status_code == 201, stored.text

    second = _save(client, code, token, [_image_element("pic", "file-1")], base_revision=1)
    assert second.status_code == 200, second.text
    assert second.json()["revision"] == 2
    assert second.json()["missing_file_ids"] == []
    assert _download(client, code, token, "file-1").content == PNG_A


def test_duplicate_upload_is_idempotent_and_different_committed_bytes_conflict(
    client: TestClient,
) -> None:
    owner, room, _member = _setup(client, "immutable")
    code = room["room_code"]
    token = owner["access_token"]
    assert _save(client, code, token, [_image_element("pic", "file-1")]).status_code == 200
    assert _upload(client, code, token, "file-1", PNG_A).status_code == 201

    # Same bytes, same id: idempotent retry after a dropped response.
    retry = _upload(client, code, token, "file-1", PNG_A)
    assert retry.status_code == 201, retry.text

    # Different bytes under a committed id are refused, not silently replaced.
    conflict = _upload(client, code, token, "file-1", PNG_B)
    assert conflict.status_code == 409, conflict.text
    assert _download(client, code, token, "file-1").content == PNG_A


def test_staged_upload_can_be_replaced_until_committed(client: TestClient) -> None:
    owner, room, _member = _setup(client, "staged-replace")
    code = room["room_code"]
    token = owner["access_token"]
    # No saved lesson references file-2 yet, so the upload is staged.
    assert _save(client, code, token, []).status_code == 200
    assert _upload(client, code, token, "file-2", PNG_A).status_code == 201
    replaced = _upload(client, code, token, "file-2", PNG_B)
    assert replaced.status_code == 201, replaced.text

    saved = _save(client, code, token, [_image_element("pic", "file-2")], base_revision=1)
    assert saved.status_code == 200
    assert saved.json()["missing_file_ids"] == []
    assert _download(client, code, token, "file-2").content == PNG_B


def test_admitted_viewer_receives_bytes_writer_uploads_and_unauthorized_cannot(
    client: TestClient,
) -> None:
    owner, room, member = _setup(client, "delivery")
    code = room["room_code"]
    writer = member("writer", write=True)
    viewer = member("viewer")
    waiting = member("waiting", admit=False)
    outsider = register_account(
        client, name="Outsider", email="att_delivery_outsider@mathclass.edu"
    )

    assert _save(client, code, owner["access_token"], []).status_code == 200

    # A writer with room write permission may upload against the room's lesson
    # (host owns the durable lesson; management stays owner-only).
    uploaded = _upload(client, code, writer["access_token"], "img-w", PNG_B)
    assert uploaded.status_code == 201, uploaded.text

    saved = _save(
        client,
        code,
        owner["access_token"],
        [_image_element("pic", "img-w")],
        base_revision=1,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["missing_file_ids"] == []

    # Admitted viewer receives the referenced bytes.
    viewer_download = _download(client, code, viewer["access_token"], "img-w")
    assert viewer_download.status_code == 200
    assert viewer_download.content == PNG_B

    # Viewer cannot upload; waiting member and outsider get nothing.
    assert _upload(client, code, viewer["access_token"], "img-v").status_code == 403
    assert _download(client, code, waiting["access_token"], "img-w").status_code == 403
    assert _upload(client, code, waiting["access_token"], "img-wait").status_code == 403
    assert _download(client, code, outsider["access_token"], "img-w").status_code == 404
    assert _upload(client, code, outsider["access_token"], "img-o").status_code == 404

    # Owner-only management is retained: a writer cannot read/rename/delete/duplicate.
    assert client.get(f"/rooms/{code}/lesson", headers=auth_headers(writer["access_token"])).status_code == 403


def test_removed_participant_loses_access_and_late_joiner_gains_it(client: TestClient) -> None:
    owner, room, member = _setup(client, "revocation")
    code = room["room_code"]
    early = member("early")
    assert _save(client, code, owner["access_token"], []).status_code == 200
    assert _upload(client, code, owner["access_token"], "img-1", PNG_A).status_code == 201
    assert _save(
        client,
        code,
        owner["access_token"],
        [_image_element("pic", "img-1")],
        base_revision=1,
    ).status_code == 200

    assert _download(client, code, early["access_token"], "img-1").content == PNG_A

    removed = client.delete(
        f"/rooms/{code}/members/{early['user']['id']}",
        headers=auth_headers(owner["access_token"]),
    )
    assert removed.status_code == 204, removed.text
    assert _download(client, code, early["access_token"], "img-1").status_code == 404
    assert _upload(client, code, early["access_token"], "img-x").status_code == 404

    # A participant admitted after the lesson was saved can still fetch the files
    # its restored board references (late joiner / reconnect / reopened lesson).
    late = member("late")
    restored = _download(client, code, late["access_token"], "img-1")
    assert restored.status_code == 200
    assert restored.content == PNG_A


def test_room_file_quota_is_shared_across_uploaders(client: TestClient, monkeypatch) -> None:
    from app.lessons import files as lesson_files

    owner, room, member = _setup(client, "quota")
    code = room["room_code"]
    writer = member("writer2", write=True)
    assert _save(client, code, owner["access_token"], []).status_code == 200

    # Only room for a little more than one small image.
    monkeypatch.setattr(lesson_files, "MAX_LESSON_FILE_BYTES", len(PNG_A) + len(PNG_B) - 1)
    assert _upload(client, code, owner["access_token"], "img-host", PNG_A).status_code == 201
    # The writer's upload counts against the same per-room ceiling; it cannot
    # bypass quota by uploading under their own session.
    assert _upload(client, code, writer["access_token"], "img-writer", PNG_B).status_code == 413


def test_concurrent_uploads_cannot_exceed_the_shared_quota(
    client: TestClient, monkeypatch
) -> None:
    from concurrent.futures import ThreadPoolExecutor

    from app.lessons import files as lesson_files

    owner, room, member = _setup(client, "quota-race")
    code = room["room_code"]
    writer = member("writer3", write=True)
    assert _save(client, code, owner["access_token"], []).status_code == 200

    # Each padded PNG is ~60% of the ceiling: at most one of the two concurrent
    # uploads can fit, whichever engine is running.
    padded = (
        b"\x89PNG\r\n\x1a\n"
        + b"\x00\x00\x00\x0dIHDR"
        + b"\x00\x00\x00\x01"
        + b"\x00\x00\x00\x01"
        + b"\x08\x06\x00\x00\x00\x00\x00\x00\x00"
        + b"z" * 590
    )
    monkeypatch.setattr(lesson_files, "MAX_LESSON_FILE_BYTES", 1000)

    def upload(file_id: str, token: str):
        return _upload(client, code, token, file_id, padded)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(
                lambda args: upload(*args),
                [
                    ("race-host", owner["access_token"]),
                    ("race-writer", writer["access_token"]),
                ],
            )
        )
    statuses = sorted(response.status_code for response in results)
    assert statuses == [201, 413], [r.text for r in results]


def test_saved_image_bytes_and_board_survive_a_restart_and_reopen(
    client: TestClient,
) -> None:
    """After the in-memory room is gone (a process restart), the stored lesson
    still references its image and the bytes are still downloadable — for the
    host and for an admitted viewer reopening the room."""
    from app.websocket.manager import room_manager

    owner, room, member = _setup(client, "restart")
    code = room["room_code"]
    token = owner["access_token"]
    viewer = member("restartviewer")

    assert _upload(client, code, token, "pic-ref", PNG_A).status_code == 201
    saved = _save(client, code, token, [_image_element("pic", "pic-ref")], base_revision=0)
    assert saved.status_code == 200, saved.text
    assert saved.json()["missing_file_ids"] == []
    assert saved.json()["revision"] == 1

    # A restart wipes every in-memory room structure; only the database stays.
    room_manager.clear_room(room["id"])
    assert room_manager.get_snapshot(room["id"])[0] == []
    assert room_manager.room_closed_state(room["id"]) is None

    reloaded = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token))
    assert reloaded.status_code == 200, reloaded.text
    lesson = reloaded.json()
    assert lesson["revision"] == 1
    assert lesson["missing_file_ids"] == []
    assert lesson["elements"][0]["fileId"] == "pic-ref"
    assert _download(client, code, viewer["access_token"], "pic-ref").content == PNG_A
    assert _download(client, code, token, "pic-ref").content == PNG_A
