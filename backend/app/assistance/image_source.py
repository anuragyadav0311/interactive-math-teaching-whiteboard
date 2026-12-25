"""Read one already-room-scoped, current native image for private local crop.

This is not an upload or an inference endpoint. No crop/ink, provider call,
private attachment, or new storage exists here. Use the normal persisted file
only if the live canonical image object still references this exact version.
"""
from __future__ import annotations

import json
from typing import Annotated

from pydantic import Field, StringConstraints
from sqlalchemy import func, select

from app.assistance.access import authorize_live_owner
from app.assistance.contracts import Digest, ObjectId, StrictModel, Version, _nonfinite, _pairs
from app.assistance.flags import load_assistance_flags
from app.assistance.state import AssistanceError, unavailable
from app.database import session
from app.database.models import Lesson, LessonFile
from app.lessons.files import MAX_FILE_BYTES, MAX_IMAGE_DIMENSION, image_dimensions
from app.websocket.manager import room_manager

IMAGE_TYPES = frozenset(("image/png", "image/jpeg", "image/webp"))
MAX_PRIVATE_PIXELS = 8_000_000


class BoardImageRequest(StrictModel):
    schema_version: Annotated[int, Field(ge=1, le=1)]
    tab_scope: Digest  # Tab owns the local preview; not a credential.
    object_id: ObjectId
    object_version: Version
    object_version_nonce: Annotated[int, Field(ge=-9_007_199_254_740_991, le=9_007_199_254_740_991)]
    file_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


def parse_board_image(raw: bytes) -> BoardImageRequest:
    return BoardImageRequest.model_validate(json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs, parse_constant=_nonfinite))


def _missing():
    return AssistanceError(404, "ASSISTANCE_IMAGE_SOURCE_NOT_FOUND", "The selected classroom image is no longer available. Reselect it or use a private upload.")


def require_image_flag():
    flags=load_assistance_flags()
    if not flags.core or not flags.exact or not flags.image:
        raise unavailable()


def require_live_reference(room_id: str, request: BoardImageRequest):
    """Called on the event loop before and after DB retrieval, never mutate."""
    elements, _ = room_manager.get_snapshot(room_id)
    item = next((e for e in elements if e.get("id") == request.object_id), None)
    if (item is None or item.get("type") != "image" or item.get("isDeleted") or
            item.get("fileId") != request.file_id or item.get("version") != request.object_version or
            item.get("versionNonce") != request.object_version_nonce):
        raise _missing()


def read_approved_file(room_id, credential, original, request: BoardImageRequest):
    """Ordinary immutable stored content, with stricter room/image limits.

    Filter actual stored byte length before selecting binary content and never
    read an unrelated file, roster, lesson board payload, or source URL.
    """
    with session.SessionLocal() as db:
        access = authorize_live_owner(db, room_id, credential)
        if access != original:
            raise AssistanceError(403, "ASSISTANCE_AUTHORITY_CHANGED", "Private access changed.")
        require_image_flag()
        row = db.execute(select(LessonFile.mime_type, LessonFile.content, LessonFile.byte_size)
            .join(Lesson, Lesson.id == LessonFile.lesson_id)
            .where(Lesson.room_id == access.room_id, LessonFile.file_id == request.file_id,
                   LessonFile.byte_size > 0, LessonFile.byte_size <= MAX_FILE_BYTES,
                   func.length(LessonFile.content) == LessonFile.byte_size)).one_or_none()
        if row is None:
            raise _missing()
        mime, data, size = row
        dims = image_dimensions(mime, data) if mime in IMAGE_TYPES else None
        if (not dims or len(data) != size or any(n <= 0 or n > MAX_IMAGE_DIMENSION for n in dims)
                or dims[0]*dims[1] > MAX_PRIVATE_PIXELS):
            raise AssistanceError(422, "ASSISTANCE_IMAGE_SOURCE_UNSUPPORTED", "Use one still PNG, JPEG or WebP within the private image size limits.")
        return mime, bytes(data)
