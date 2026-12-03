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
import re
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.models import Lesson, LessonFile

# Raster formats only. SVG is excluded on purpose: it is a document that can
# carry script, and nothing in the product needs it.
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_LESSON_FILE_BYTES = 10 * 1024 * 1024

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

    return ParsedUpload(mime_type=mime_type, data=data)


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
) -> LessonFile:
    """Store or replace one file, enforcing the per-lesson ceiling."""
    used = lesson_bytes(db, lesson.id, exclude_file_id=file_id)
    if used + len(upload.data) > MAX_LESSON_FILE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=(
                "This lesson's images exceed the "
                f"{MAX_LESSON_FILE_BYTES // (1024 * 1024)} MB total limit."
            ),
        )

    existing = db.scalar(
        select(LessonFile).where(
            LessonFile.lesson_id == lesson.id, LessonFile.file_id == file_id
        )
    )
    if existing is not None:
        existing.mime_type = upload.mime_type
        existing.byte_size = len(upload.data)
        existing.content = upload.data
        db.commit()
        db.refresh(existing)
        return existing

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


def prune_orphans(db: Session, lesson: Lesson, referenced: set[str]) -> int:
    """Drop files the saved scene no longer references.

    A deleted image should not keep its bytes (and the lesson's quota) forever.
    """
    rows = db.scalars(select(LessonFile).where(LessonFile.lesson_id == lesson.id)).all()
    removed = 0
    for row in rows:
        if row.file_id in referenced:
            continue
        db.delete(row)
        removed += 1
    if removed:
        db.commit()
    return removed


def delete_files_for_lesson(db: Session, lesson_id: str) -> None:
    """Explicit cleanup, in addition to the foreign key's ON DELETE CASCADE."""
    for row in db.scalars(select(LessonFile).where(LessonFile.lesson_id == lesson_id)).all():
        db.delete(row)
    db.commit()
