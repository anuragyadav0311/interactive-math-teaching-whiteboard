"""Durable lesson storage.

The lesson row is the cold-start source of truth for a room's board; the live
board in :mod:`app.websocket.manager` stays the hot path. Nothing here touches
cursors, hands, presence or sockets — those are transient by design.
"""

from datetime import datetime, timezone
import json
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.models import Lesson, LessonFile, Room, RoomMember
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


def _dump_items(items) -> str:
    """Serialise scene items exactly as they are stored.

    ``allow_nan=False`` is a second line of defence: the schema rejects
    non-finite numbers, and if that ever regressed this would raise instead of
    writing a ``NaN`` literal that no JSON parser on the client can read.
    """
    return json.dumps(
        [item.model_dump() for item in items],
        separators=(",", ":"),
        allow_nan=False,
    )


def _payload_bytes(payload: LessonSaveRequest) -> int:
    """Size of the payload exactly as it will be stored."""
    body = {
        "elements": [item.model_dump() for item in payload.elements],
        "equations": [item.model_dump() for item in payload.equations],
        "notes": payload.notes,
    }
    return len(json.dumps(body, separators=(",", ":"), allow_nan=False).encode("utf-8"))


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


def _stale_conflict(current_revision: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "STALE_LESSON",
            "message": "This lesson was saved by someone else. Reload before saving.",
            "current_revision": current_revision,
        },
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

    The guard is the *write itself*, not a read followed by a write: the update
    only matches a row still at ``base_revision``, so two requests that both read
    revision N cannot both advance it. The loser sees ``rowcount == 0`` and gets
    the documented 409 without touching any stored field.

    Creating the first lesson races the same way; the unique index on ``room_id``
    makes the second insert fail, which is reported as the same conflict.
    """
    validate_payload(payload)

    board_json = _dump_items(payload.elements)
    equations_json = _dump_items(payload.equations)
    now = _utc_now()

    lesson = load_lesson(db, room.id)

    if lesson is None:
        if payload.base_revision != 0:
            raise _stale_conflict(0)
        created = Lesson(
            room_id=room.id,
            title=(payload.title or default_title).strip() or default_title,
            created_by=user_id,
            schema_version=payload.schema_version,
            revision=1,
            board_state_json=board_json,
            equations_json=equations_json,
            graphs_json="[]",
            notes=payload.notes,
            updated_at=now,
        )
        db.add(created)
        try:
            db.commit()
        except IntegrityError:
            # Another request created the lesson between our read and our insert.
            db.rollback()
            existing = load_lesson(db, room.id)
            raise _stale_conflict(existing.revision if existing is not None else 0)
        db.refresh(created)
        return created

    values: dict[str, Any] = {
        "board_state_json": board_json,
        "equations_json": equations_json,
        "notes": payload.notes,
        "schema_version": payload.schema_version,
        "revision": Lesson.revision + 1,
        "updated_at": now,
    }
    if payload.title is not None:
        values["title"] = payload.title.strip() or lesson.title

    result = db.execute(
        update(Lesson)
        .where(Lesson.id == lesson.id, Lesson.revision == payload.base_revision)
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.rollback()
        current = load_lesson(db, room.id)
        raise _stale_conflict(current.revision if current is not None else 0)

    try:
        db.commit()
    except Exception:
        # Never leave the session holding a partial write.
        db.rollback()
        raise
    db.expire_all()
    refreshed = load_lesson(db, room.id)
    assert refreshed is not None
    return refreshed


def duplicate_lesson(
    db: Session,
    source_lesson: Lesson,
    source_room: Room,
    user_id: str,
) -> tuple[Room, Lesson]:
    """Copy a lesson into a new classroom owned by the caller.

    A lesson *is* a room in this model (one lesson per room, enforced by a unique
    index), so a duplicate is a new room plus a new lesson — never two rooms
    pointing at one mutable record. The copy gets its own identity, revision and
    timestamps; the original is untouched.

    Deliberately not copied: members, invitations, denials, and any live state
    (board, cursors, hands, sockets). The new classroom starts empty apart from
    its owner, which is what "a separate copy" has to mean — carrying another
    person's access into a new room would be a privilege leak.
    """
    # Imported here: the rooms module owns room-code generation, and a module
    # level import would make the two routers depend on each other.
    from app.rooms.router import _generate_unique_room_code

    room = Room(
        room_code=_generate_unique_room_code(db),
        name=f"{source_room.name} (copy)"[:120],
        subject=source_room.subject,
        owner_id=user_id,
        active=True,
    )
    db.add(room)
    db.flush()

    db.add(
        RoomMember(
            room_id=room.id,
            user_id=user_id,
            role="EDUCATOR",
            admission_status="ADMITTED",
            can_view=True,
            can_write=True,
            can_highlight=True,
        )
    )

    lesson = Lesson(
        room_id=room.id,
        title=f"Copy of {source_lesson.title}"[:160],
        created_by=user_id,
        schema_version=source_lesson.schema_version,
        # Independent revision: the copy is a fresh lesson, not a branch of the
        # original's history.
        revision=1,
        board_state_json=source_lesson.board_state_json,
        equations_json=source_lesson.equations_json,
        graphs_json=source_lesson.graphs_json,
        notes=source_lesson.notes,
        archived=False,
        updated_at=_utc_now(),
    )
    db.add(lesson)
    db.flush()

    for source_file in db.scalars(
        select(LessonFile).where(LessonFile.lesson_id == source_lesson.id)
    ).all():
        db.add(
            LessonFile(
                lesson_id=lesson.id,
                file_id=source_file.file_id,
                mime_type=source_file.mime_type,
                byte_size=source_file.byte_size,
                content=source_file.content,
            )
        )

    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(room)
    db.refresh(lesson)
    return room, lesson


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
