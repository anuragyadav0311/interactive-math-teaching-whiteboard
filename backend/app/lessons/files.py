"""Bounded storage for the binaries a lesson's board references.

Excalidraw image elements carry a ``fileId`` and the renderer keeps the bytes in
memory. Persisting them means a lesson survives a refresh, a reopen and a backend
restart with its images intact — without putting megabytes of base64 into every
autosave payload, which is why they live in their own table keyed by
``(lesson, file_id)``.

Everything here is deliberately strict: an allowlist of raster image types, a
magic-byte check so a renamed executable is not stored as ``image/png``, a
per-file and per-lesson ceiling, and a file id that can never be a path.
"""

from __future__ import annotations

import base64
import binascii
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.models import Lesson, LessonFile

# Raster formats only. SVG is excluded on purpose: it is a document that can
# carry script, and nothing in the product needs it.
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_LESSON_FILE_BYTES = 10 * 1024 * 1024
# Decoded-image limits (M8.Q3): compressed bytes and a valid signature are not
# enough. A 10 KB PNG header can claim 60000x60000 pixels and blow up every
# client that renders it, so the dimensions read from the header are bounded too.
MAX_IMAGE_DIMENSION = 8192
MAX_IMAGE_PIXELS = 16 * 1024 * 1024
# A staged upload that no accepted save references within this window is an
# interrupted upload and becomes reclaimable storage.
STAGED_FILE_TTL_SECONDS = 3600

# Excalidraw file ids are base62-ish. Restricting the alphabet also means the id
# can never be used to traverse a path, now or in a later storage backend.
FILE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

_MAGIC = {
    "image/png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
    "image/jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
    "image/gif": lambda data: data.startswith((b"GIF87a", b"GIF89a")),
    "image/webp": lambda data: data[:4] == b"RIFF" and data[8:12] == b"WEBP",
}

SUPPORTED_MIME_TYPES = frozenset(_MAGIC)


@dataclass(frozen=True)
class ParsedUpload:
    mime_type: str
    data: bytes


def _bad_request(message: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=message)


def parse_data_url(file_id: str, data_url: str) -> ParsedUpload:
    """Decode and validate ``data:<mime>;base64,<payload>``.

    Raises 422 for anything that is not a supported, well-formed image under the
    size ceiling. The message names the rule that failed, never the content.
    """
    if not FILE_ID_PATTERN.match(file_id):
        raise _bad_request("file_id must be 1-64 characters of [A-Za-z0-9_-].")

    if not data_url.startswith("data:"):
        raise _bad_request("File must be sent as a data URL.")

    header, _, payload = data_url.partition(",")
    if ";base64" not in header or not payload:
        raise _bad_request("File must be base64 encoded.")

    mime_type = header[len("data:") :].split(";")[0].strip().lower()
    if mime_type not in SUPPORTED_MIME_TYPES:
        raise _bad_request(
            "Unsupported image type. Allowed: " + ", ".join(sorted(SUPPORTED_MIME_TYPES))
        )

    # A rough pre-check before decoding, so an enormous payload is rejected
    # without allocating it.
    if len(payload) > (MAX_FILE_BYTES // 3 + 1) * 4:
        raise _bad_request(f"File exceeds the {MAX_FILE_BYTES // (1024 * 1024)} MB limit.")

    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as error:
        raise _bad_request("File is not valid base64.") from error

    if not data:
        raise _bad_request("File is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise _bad_request(f"File exceeds the {MAX_FILE_BYTES // (1024 * 1024)} MB limit.")
    if not _MAGIC[mime_type](data):
        raise _bad_request("File content does not match the declared image type.")
    dimensions = image_dimensions(mime_type, data)
    if dimensions is None:
        raise _bad_request("Image dimensions could not be read from the file header.")
    width, height = dimensions
    if (
        width <= 0
        or height <= 0
        or width > MAX_IMAGE_DIMENSION
        or height > MAX_IMAGE_DIMENSION
        or width * height > MAX_IMAGE_PIXELS
    ):
        raise _bad_request(
            "Image dimensions exceed the limit of "
            f"{MAX_IMAGE_PIXELS // (1024 * 1024)} megapixels and "
            f"{MAX_IMAGE_DIMENSION} pixels per side."
        )

    return ParsedUpload(mime_type=mime_type, data=data)


def _jpeg_dimensions(data: bytes) -> tuple[int, int] | None:
    pos = 2
    length = len(data)
    while pos + 4 <= length:
        if data[pos] != 0xFF:
            pos += 1
            continue
        marker = data[pos + 1]
        if marker == 0xFF:
            pos += 1
            continue
        if marker in (0xD8, 0xD9, 0x01) or 0xD0 <= marker <= 0xD7:
            pos += 2
            continue
        if marker == 0xDA:
            return None
        segment_length = int.from_bytes(data[pos + 2 : pos + 4], "big")
        if segment_length < 2:
            return None
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            if pos + 9 > length:
                return None
            height = int.from_bytes(data[pos + 5 : pos + 7], "big")
            width = int.from_bytes(data[pos + 7 : pos + 9], "big")
            return width, height
        pos += 2 + segment_length
    return None


def _webp_dimensions(data: bytes) -> tuple[int, int] | None:
    chunk = data[12:16]
    if chunk == b"VP8X":
        if len(data) < 30:
            return None
        width = 1 + int.from_bytes(data[24:27], "little")
        height = 1 + int.from_bytes(data[27:30], "little")
        return width, height
    if chunk == b"VP8L":
        if len(data) < 25 or data[20] != 0x2F:
            return None
        bits = int.from_bytes(data[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if chunk == b"VP8 ":
        if len(data) < 30 or data[23:26] != b"\x9d\x01\x2a":
            return None
        width = int.from_bytes(data[26:28], "little") & 0x3FFF
        height = int.from_bytes(data[28:30], "little") & 0x3FFF
        return width, height
    return None


def image_dimensions(mime_type: str, data: bytes) -> tuple[int, int] | None:
    """Read declared width/height from the image header without decoding pixels."""
    if mime_type == "image/png":
        if len(data) < 24 or data[12:16] != b"IHDR":
            return None
        return (
            int.from_bytes(data[16:20], "big"),
            int.from_bytes(data[20:24], "big"),
        )
    if mime_type == "image/gif":
        if len(data) < 10:
            return None
        return (
            int.from_bytes(data[6:8], "little"),
            int.from_bytes(data[8:10], "little"),
        )
    if mime_type == "image/jpeg":
        return _jpeg_dimensions(data)
    if mime_type == "image/webp":
        return _webp_dimensions(data)
    return None


def lesson_referenced_file_ids(lesson: Lesson) -> set[str]:
    """File ids the lesson's currently committed board scene references."""
    try:
        items = json.loads(lesson.board_state_json or "[]")
    except (TypeError, ValueError):
        return set()
    if not isinstance(items, list):
        return set()
    return referenced_file_ids([item for item in items if isinstance(item, dict)])


def content_hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def lesson_bytes(db: Session, lesson_id: str, *, exclude_file_id: str | None = None) -> int:
    statement = select(func.coalesce(func.sum(LessonFile.byte_size), 0)).where(
        LessonFile.lesson_id == lesson_id
    )
    if exclude_file_id is not None:
        statement = statement.where(LessonFile.file_id != exclude_file_id)
    return int(db.scalar(statement) or 0)


def put_file(
    db: Session,
    lesson: Lesson,
    file_id: str,
    upload: ParsedUpload,
) -> tuple[LessonFile, bool]:
    """Stage or confirm one file, enforcing the per-lesson ceiling.

    Returns ``(row, created)``. Idempotent (M8.Q3 / B-09): an upload whose
    SHA-256 matches the stored row is answered with the stored row and
    ``created=False`` — a retried upload after a dropped response does not
    double-count quota. A *different* payload under a committed file id is
    refused (409) instead of silently replacing bytes history already labels
    durable; re-uploading the same id with different bytes to a staged row is
    accepted, because nothing durable references it yet. The quota check and
    the insert run inside one transaction (``flush`` inside the caller's
    transaction) so two concurrent uploads cannot both pass the byte check
    before either commits.
    """
    digest = content_hash(upload.data)
    # A file id already referenced by the current committed manifest is part of
    # that accepted revision as soon as its bytes are stored (it is a
    # replacement after the save, or the follow-up upload after an incomplete
    # save). Anything else is staged until a save references it (B-07).
    referenced_now = lesson_referenced_file_ids(lesson)
    should_commit = file_id in referenced_now
    # Serialize uploads per lesson on both engines with one write statement
    # before the byte sum is read: Postgres takes the lesson row lock (the
    # second upload waits, then re-reads the sum including the first row);
    # SQLite takes its database write lock at the same point. The check and the
    # insert below therefore run in one serialized transaction, which is what
    # closes the quota race (B-10).
    db.execute(
        update(Lesson)
        .where(Lesson.id == lesson.id)
        .values(updated_at=Lesson.updated_at)
    )
    existing = db.scalar(
        select(LessonFile).where(
            LessonFile.lesson_id == lesson.id, LessonFile.file_id == file_id
        )
    )
    if existing is not None:
        stored_hash = existing.content_hash or content_hash(existing.content)
        if stored_hash == digest:
            if existing.committed or should_commit:
                if not existing.committed:
                    existing.committed = True
                    db.commit()
                    db.refresh(existing)
                return existing, False
            # Bytes match but the row is still staged: treat as confirmed staging.
            db.commit()
            db.refresh(existing)
            return existing, False
        if existing.committed:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "This image id already holds different committed bytes; "
                    "use a new image id to replace it."
                ),
            )
        db.delete(existing)
        db.flush()

    used = lesson_bytes(db, lesson.id, exclude_file_id=file_id)
    if used + len(upload.data) > MAX_LESSON_FILE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=(
                "This lesson's images exceed the "
                f"{MAX_LESSON_FILE_BYTES // (1024 * 1024)} MB total limit."
            ),
        )

    record = LessonFile(
        lesson_id=lesson.id,
        file_id=file_id,
        mime_type=upload.mime_type,
        byte_size=len(upload.data),
        content=upload.data,
        content_hash=digest,
        committed=should_commit,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record, True


def commit_files(db: Session, lesson_id: str, referenced: set[str]) -> list[str]:
    """Mark staged files referenced by an accepted save as committed.

    Runs in the *same transaction* as the lesson row update (the caller commits
    after the lesson write and this call together), which is the completeness
    guarantee of the commit workflow (B-07): a lesson revision is only visible
    once every file id its manifest references is committed.
    """
    if not referenced:
        return []
    rows = db.execute(
        update(LessonFile)
        .where(
            LessonFile.lesson_id == lesson_id,
            LessonFile.file_id.in_(referenced),
            LessonFile.committed.is_(False),
        )
        .values(committed=True)
        .execution_options(synchronize_session=False)
    )
    return list(rows.rowcount * [0])  # count only; ids are not needed by callers


def sync_attachments(db: Session, lesson_id: str, referenced: set[str]) -> list[str]:
    """Reconcile stored files with a manifest accepted in the same transaction.

    - referenced staged files become committed (durable with the lesson row);
    - committed files the manifest no longer references are deleted right here,
      in the same transaction as the lesson write, so a concurrent save can
      never observe a deleted-but-still-referenced file;
    - staged files are never deleted while fresh: they belong to an upload/
      save still in flight (B-09); only stale ones (interrupted uploads) go.
    Returns the referenced ids that have no stored bytes.
    """
    rows = db.scalars(
        select(LessonFile).where(LessonFile.lesson_id == lesson_id)
    ).all()
    present = {row.file_id for row in rows}
    now = datetime.now(timezone.utc)
    for row in rows:
        if row.file_id in referenced:
            if not row.committed:
                row.committed = True
            continue
        if not row.committed:
            created = row.created_at
            if (
                created is not None
                and created.tzinfo is None
            ):
                created = created.replace(tzinfo=timezone.utc)
            if (
                created is not None
                and (now - created).total_seconds() < STAGED_FILE_TTL_SECONDS
            ):
                continue
        db.delete(row)
    db.flush()
    return sorted(referenced - present)


def missing_file_ids(db: Session, lesson_id: str, referenced: set[str], *, committed_only: bool = False) -> list[str]:
    """Return ids lacking bytes, optionally requiring the bytes to be committed.

    Only identifiers are selected, in one query regardless of image count."""
    if not referenced:
        return []
    query = select(LessonFile.file_id).where(
        LessonFile.lesson_id == lesson_id, LessonFile.file_id.in_(referenced)
    )
    if committed_only:
        query = query.where(LessonFile.committed.is_(True))
    present = set(db.scalars(query).all())
    return sorted(set(referenced) - present)


def staged_file_ids(db: Session, lesson_id: str) -> set[str]:
    rows = db.scalars(
        select(LessonFile.file_id).where(
            LessonFile.lesson_id == lesson_id, LessonFile.committed.is_(False)
        )
    ).all()
    return set(rows)

    record = LessonFile(
        lesson_id=lesson.id,
        file_id=file_id,
        mime_type=upload.mime_type,
        byte_size=len(upload.data),
        content=upload.data,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


def get_file(db: Session, lesson_id: str, file_id: str) -> LessonFile | None:
    return db.scalar(
        select(LessonFile).where(
            LessonFile.lesson_id == lesson_id, LessonFile.file_id == file_id
        )
    )


def referenced_file_ids(elements: list[dict]) -> set[str]:
    """Image ``fileId`` values referenced by a saved scene."""
    ids: set[str] = set()
    for element in elements:
        if element.get("type") != "image":
            continue
        file_id = element.get("fileId")
        if isinstance(file_id, str) and file_id:
            ids.add(file_id)
    return ids


def prune_orphans(
    db: Session,
    lesson: Lesson,
    referenced: set[str],
    *,
    lesson_revision: int | None = None,
) -> int:
    """Drop files the saved scene no longer references, safely against races.

    The caller passes the ``base_revision`` it saved against (B-09/B-10): the
    prune transaction re-reads the lesson row and only deletes when that row is
    still the same revision. A save that committed a newer revision between the
    caller's write and the prune re-adds its own referenced set, so the stale
    caller's view of "unreferenced" is discarded instead of deleting bytes the
    newer lesson still uses. Staged rows older than ``STAGED_FILE_TTL_SECONDS``
    are always reclaimable: no accepted save has ever referenced them.
    """
    from datetime import datetime, timezone

    rows = db.scalars(select(LessonFile).where(LessonFile.lesson_id == lesson.id)).all()
    current = load_revision(db, lesson.id)
    if lesson_revision is not None and current is not None and current != lesson_revision:
        return 0
    removed = 0
    now = datetime.now(timezone.utc)
    for row in rows:
        if row.file_id in referenced:
            continue
        if not row.committed:
            created = row.created_at
            if created is not None and (now - created).total_seconds() < STAGED_FILE_TTL_SECONDS:
                continue
        db.delete(row)
        removed += 1
    if removed:
        db.commit()
    return removed


def load_revision(db: Session, lesson_id: str) -> int | None:
    row = db.scalar(select(Lesson.revision).where(Lesson.id == lesson_id))
    return int(row) if row is not None else None


def delete_files_for_lesson(db: Session, lesson_id: str) -> None:
    """Explicit cleanup, in addition to the foreign key's ON DELETE CASCADE."""
    for row in db.scalars(select(LessonFile).where(LessonFile.lesson_id == lesson_id)).all():
        db.delete(row)
    db.commit()
