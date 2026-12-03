"""Durable lesson storage.

The lesson row is the cold-start source of truth for a room's board; the live
board in :mod:`app.websocket.manager` stays the hot path. Nothing here touches
cursors, hands, presence or sockets — those are transient by design.
"""

from datetime import datetime, timezone
import json
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import Lesson, Room
from app.lessons.schemas import (
    CURRENT_LESSON_SCHEMA_VERSION,
    MAX_ELEMENTS,
    MAX_PAYLOAD_BYTES,
    LessonSaveRequest,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def load_lesson(db: Session, room_id: str) -> Lesson | None:
    return db.scalar(select(Lesson).where(Lesson.room_id == room_id))


def require_lesson(db: Session, room: Room) -> Lesson:
    lesson = load_lesson(db, room.id)
    if lesson is None:
        raise HTTPException(
            status_code=404,
            detail="This classroom has no saved lesson yet.",
        )
    return lesson


def _payload_bytes(payload: LessonSaveRequest) -> int:
    """Size of the payload exactly as it will be stored."""
    body = {
        "elements": [item.model_dump() for item in payload.elements],
        "equations": [item.model_dump() for item in payload.equations],
        "notes": payload.notes,
    }
    return len(json.dumps(body, separators=(",", ":"), default=str).encode("utf-8"))


def validate_payload(payload: LessonSaveRequest) -> None:
    """Bound the payload before anything is written.

    Runs before the row is touched, so a rejected save leaves the previously
    saved board exactly as it was.
    """
    if payload.schema_version != CURRENT_LESSON_SCHEMA_VERSION:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Unsupported lesson schema_version {payload.schema_version}; "
                f"this server stores version {CURRENT_LESSON_SCHEMA_VERSION}."
            ),
        )

    if len(payload.elements) > MAX_ELEMENTS:
        raise HTTPException(
            status_code=413,
            detail=f"A lesson may hold at most {MAX_ELEMENTS} elements.",
        )

    if len(payload.equations) > MAX_ELEMENTS:
        raise HTTPException(
            status_code=413,
            detail=f"A lesson may hold at most {MAX_ELEMENTS} equations.",
        )

    size = _payload_bytes(payload)
    if size > MAX_PAYLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=(
                f"Lesson payload is {size} bytes; the limit is {MAX_PAYLOAD_BYTES}."
            ),
        )


def save_lesson(
    db: Session,
    room: Room,
    user_id: str,
    payload: LessonSaveRequest,
    *,
    default_title: str,
) -> Lesson:
    """Create or replace the room's lesson, guarded by ``base_revision``.

    The revision check is the whole stale-write defence: a client that started
    from revision N may only write N+1. Anything else is a 409 carrying the
    current revision so the client can reload instead of guessing.
    """
    validate_payload(payload)

    lesson = load_lesson(db, room.id)
    current_revision = lesson.revision if lesson is not None else 0

    if payload.base_revision != current_revision:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "STALE_LESSON",
                "message": "This lesson was saved by someone else. Reload before saving.",
                "current_revision": current_revision,
            },
        )

    if lesson is None:
        lesson = Lesson(
            room_id=room.id,
            title=(payload.title or default_title).strip() or default_title,
            created_by=user_id,
            schema_version=CURRENT_LESSON_SCHEMA_VERSION,
            revision=0,
            board_state_json="[]",
            equations_json="[]",
            graphs_json="[]",
            notes="",
        )
        db.add(lesson)

    # Only reached once every check has passed, so a rejected request can never
    # leave a half-written lesson behind.
    lesson.board_state_json = json.dumps(
        [item.model_dump() for item in payload.elements], separators=(",", ":"), default=str
    )
    lesson.equations_json = json.dumps(
        [item.model_dump() for item in payload.equations], separators=(",", ":"), default=str
    )
    lesson.notes = payload.notes
    lesson.schema_version = payload.schema_version
    lesson.revision = current_revision + 1
    lesson.updated_at = _utc_now()
    if payload.title is not None:
        lesson.title = payload.title.strip() or lesson.title

    try:
        db.commit()
    except Exception:
        # Never leave the session holding a partial write.
        db.rollback()
        raise
    db.refresh(lesson)
    return lesson


def rename_lesson(db: Session, lesson: Lesson, title: str) -> Lesson:
    lesson.title = title.strip()
    lesson.updated_at = _utc_now()
    db.commit()
    db.refresh(lesson)
    return lesson


def set_archived(db: Session, lesson: Lesson, archived: bool) -> Lesson:
    lesson.archived = archived
    lesson.updated_at = _utc_now()
    db.commit()
    db.refresh(lesson)
    return lesson


def delete_lesson(db: Session, lesson: Lesson) -> None:
    db.delete(lesson)
    db.commit()


def _json_list(raw: str) -> list[dict[str, Any]]:
    """Decode stored JSON defensively; a corrupt row must not 500 the endpoint."""
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return []
    return value if isinstance(value, list) else []


def to_response(lesson: Lesson, room: Room) -> dict[str, Any]:
    return {
        "id": lesson.id,
        "room_id": room.id,
        "room_code": room.room_code,
        "title": lesson.title,
        "schema_version": lesson.schema_version,
        "revision": lesson.revision,
        "archived": lesson.archived,
        "elements": _json_list(lesson.board_state_json),
        "equations": _json_list(lesson.equations_json),
        "notes": lesson.notes,
        "created_at": lesson.created_at,
        "updated_at": lesson.updated_at,
    }


def to_summary(lesson: Lesson, room: Room) -> dict[str, Any]:
    return {
        "id": lesson.id,
        "room_id": room.id,
        "room_code": room.room_code,
        "title": lesson.title,
        "revision": lesson.revision,
        "archived": lesson.archived,
        "element_count": len(_json_list(lesson.board_state_json)),
        "updated_at": lesson.updated_at,
    }
