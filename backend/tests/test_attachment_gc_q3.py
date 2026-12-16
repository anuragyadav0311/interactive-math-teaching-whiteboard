"""M8.Q3 section 4 — orphan GC, revision barriers and decoded-dimension limits."""

from datetime import datetime, timedelta, timezone
import base64

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, register_account

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
PNG_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()


def _png_header(width: int, height: int) -> bytes:
    return (
        b"\x89PNG\r\n\x1a\n"
        + b"\x00\x00\x00\x0dIHDR"
        + width.to_bytes(4, "big")
        + height.to_bytes(4, "big")
        + b"\x08\x06\x00\x00\x00\x00\x00\x00\x00"
    )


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


def _upload(client, code, token, file_id="file-1", *, data_url=None, raw=None):
    if raw is not None:
        data_url = "data:image/png;base64," + base64.b64encode(raw).decode()
    return client.post(
        f"/rooms/{code}/lesson/files",
        json={"file_id": file_id, "data_url": data_url or PNG_URL},
        headers=auth_headers(token),
    )


def _download(client, code, token, file_id):
    return client.get(f"/rooms/{code}/lesson/files/{file_id}", headers=auth_headers(token))


def _setup(client: TestClient, label: str):
    owner = register_account(
        client, name=f"Owner {label}", email=f"gc_owner_{label}@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name=f"GC {label}")
    return owner, room


def test_decoded_dimension_limits_reject_pixel_bombs_in_every_format(
    client: TestClient,
) -> None:
    owner, room = _setup(client, "dims")
    code = room["room_code"]
    token = owner["access_token"]
    assert _save(client, code, token, []).status_code == 200

    # One side above the limit, and area above the megapixel limit.
    assert _upload(client, code, token, "wide", raw=_png_header(9000, 1)).status_code == 422
    assert _upload(client, code, token, "huge", raw=_png_header(5000, 5000)).status_code == 422
    # A compressed file with a truncated/missing header is not accepted blindly.
    assert _upload(client, code, token, "headless", raw=b"\x89PNG\r\n\x1a\n" + b"y" * 100).status_code == 422

    # JPEG SOF0 with 1000x12000.
    jpeg = (
        b"\xff\xd8\xff\xc0\x00\x11\x08"
        + (12000).to_bytes(2, "big")
        + (1000).to_bytes(2, "big")
        + b"\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01\xff\xd9"
    )
    response = client.post(
        f"/rooms/{code}/lesson/files",
        json={
            "file_id": "big-jpeg",
            "data_url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode(),
        },
        headers=auth_headers(token),
    )
    assert response.status_code == 422, response.text

    # GIF header declaring 10000x2.
    gif = b"GIF89a" + (10000).to_bytes(2, "little") + (2).to_bytes(2, "little") + b"\x00" * 4
    response = client.post(
        f"/rooms/{code}/lesson/files",
        json={
            "file_id": "big-gif",
            "data_url": "data:image/gif;base64," + base64.b64encode(gif).decode(),
        },
        headers=auth_headers(token),
    )
    assert response.status_code == 422, response.text

    # WEBP VP8X canvas 9000x9000.
    webp = (
        b"RIFF"
        + (22).to_bytes(4, "little")
        + b"WEBP"
        + b"VP8X"
        + (10).to_bytes(4, "little")
        + b"\x00\x00\x00\x00"
        + (8999).to_bytes(3, "little")
        + (8999).to_bytes(3, "little")
    )
    response = client.post(
        f"/rooms/{code}/lesson/files",
        json={
            "file_id": "big-webp",
            "data_url": "data:image/webp;base64," + base64.b64encode(webp).decode(),
        },
        headers=auth_headers(token),
    )
    assert response.status_code == 422, response.text

    # A legal boundary-sized header still passes the dimension gate.
    assert _upload(client, code, token, "ok", raw=_png_header(4096, 4096)).status_code == 201


def test_manifest_prune_is_atomic_with_the_new_revision_and_stale_prune_is_a_noop(
    client: TestClient, db_engine
) -> None:
    from app.database import session as db_session
    from app.database.models import Lesson
    from app.lessons import files as lesson_files

    owner, room = _setup(client, "prune")
    code = room["room_code"]
    token = owner["access_token"]

    # Revision 1 commits img-a, then revision 2 replaces it with img-b.
    assert _save(client, code, token, [_image_element("a", "img-a")]).status_code == 200
    assert _upload(client, code, token, "img-a").status_code == 201
    assert _save(client, code, token, [_image_element("a", "img-a")], base_revision=1).status_code == 200

    # Stage img-b while the committed manifest still references only img-a.
    assert _upload(client, code, token, "img-b").status_code == 201
    second = _save(client, code, token, [_image_element("b", "img-b")], base_revision=2)
    assert second.status_code == 200, second.text
    assert second.json()["missing_file_ids"] == []

    # The manifest switch and the file cleanup happened together.
    assert _download(client, code, token, "img-a").status_code == 404
    assert _download(client, code, token, "img-b").status_code == 200

    # An old save path trying to prune against a stale revision removes nothing:
    # the newer accepted lesson's file survives.
    with db_session.SessionLocal() as db:
        lesson = db.query(Lesson).filter(Lesson.room_id == room["id"]).one()
        removed = lesson_files.prune_orphans(db, lesson, set(), lesson_revision=1)
    assert removed == 0
    assert _download(client, code, token, "img-b").status_code == 200

    # A stale writer (base_revision 1) is refused outright and prunes nothing.
    stale = _save(client, code, token, [_image_element("c", "img-c")], base_revision=1)
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "STALE_LESSON"
    assert _download(client, code, token, "img-b").status_code == 200


def test_fresh_staged_upload_survives_other_saves_but_stale_staged_is_reclaimed(
    client: TestClient,
) -> None:
    from app.database import session as db_session
    from app.database.models import Lesson, LessonFile

    owner, room = _setup(client, "staged")
    code = room["room_code"]
    token = owner["access_token"]
    assert _save(client, code, token, []).status_code == 200

    # Uploaded after the save: staged (not referenced by any accepted manifest).
    assert _upload(client, code, token, "fresh").status_code == 201
    # Another save that still does not reference it must not delete it: its
    # save may be in flight (B-09).
    assert _save(client, code, token, [], base_revision=1).status_code == 200
    assert _download(client, code, token, "fresh").status_code == 200

    # An interrupted upload left staged past the TTL is reclaimable storage.
    with db_session.SessionLocal() as db:
        lesson = db.query(Lesson).filter(Lesson.room_id == room["id"]).one()
        row = (
            db.query(LessonFile)
            .filter(LessonFile.lesson_id == lesson.id, LessonFile.file_id == "fresh")
            .one()
        )
        row.created_at = datetime.now(timezone.utc) - timedelta(hours=2)
        db.commit()
    assert _save(client, code, token, [], base_revision=2).status_code == 200
    assert _download(client, code, token, "fresh").status_code == 404


def test_legacy_row_without_hash_still_verifies_against_actual_bytes(
    client: TestClient,
) -> None:
    from app.database import session as db_session
    from app.database.models import Lesson, LessonFile

    owner, room = _setup(client, "legacy")
    code = room["room_code"]
    token = owner["access_token"]
    assert _save(client, code, token, [_image_element("a", "img-1")]).status_code == 200
    assert _upload(client, code, token, "img-1").status_code == 201

    # Simulate a pre-M8.Q3 committed row: no stored content hash.
    with db_session.SessionLocal() as db:
        lesson = db.query(Lesson).filter(Lesson.room_id == room["id"]).one()
        row = (
            db.query(LessonFile)
            .filter(LessonFile.lesson_id == lesson.id, LessonFile.file_id == "img-1")
            .one()
        )
        row.content_hash = ""
        row.committed = True
        db.commit()

    # Same bytes: idempotent, hash backfilled; different bytes: conflict.
    assert _upload(client, code, token, "img-1").status_code == 201
    assert _upload(client, code, token, "img-1", data_url="data:image/png;base64," + base64.b64encode(
        _png_header(1, 1)
    ).decode()).status_code == 409
    assert _download(client, code, token, "img-1").content == PNG
