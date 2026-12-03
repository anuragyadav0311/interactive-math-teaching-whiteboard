"""Durable lesson endpoints.

Access follows the existing model rather than inventing one: every operation is
owner-only via :func:`require_room_educator`, and a room the caller does not own
answers 404 (not 403) so a lesson cannot be probed by guessing identifiers.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.core.logging import audit
from app.database.models import Lesson, Room, User
from app.database.session import get_db
from app.lessons import service
from app.lessons.schemas import (
    LessonArchiveRequest,
    LessonRenameRequest,
    LessonResponse,
    LessonSaveRequest,
    LessonSummary,
)
from app.permissions.service import get_room_member, require_room_educator
# Reuses the rooms module's lookup so a lesson request answers exactly like the
# room endpoints (404 for an unknown room, id or code accepted).
# Reuses the rooms module's lookup so a lesson request answers exactly like the
# room endpoints (404 for an unknown room, id or code accepted).
from app.rooms.router import _find_room

router = APIRouter(tags=["lessons"])


def _require_owner(db: Session, room, user: User) -> None:
    """Owner-only, and strangers learn nothing.

    A caller with no membership row gets 404 rather than 403, matching
    ``GET /rooms/{room_id}``: a 403 would confirm the room exists and make room
    codes enumerable. An admitted member who is not the owner gets 403.
    """
    if get_room_member(db, room.id, user.id) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom not found.",
        )
    require_room_educator(db, room, user)


@router.get("/lessons", response_model=list[LessonSummary])
def list_my_lessons(
    include_archived: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[LessonSummary]:
    """Lessons for classrooms the caller owns, newest save first.

    A student owns no classrooms, so this is naturally empty for them — there is
    no separate "student lessons" concept.
    """
    statement = (
        select(Lesson, Room)
        .join(Room, Room.id == Lesson.room_id)
        .where(Room.owner_id == current_user.id)
        .order_by(Lesson.updated_at.desc().nullslast(), Lesson.created_at.desc())
    )
    if not include_archived:
        statement = statement.where(Lesson.archived.is_(False))

    rows = db.execute(statement).all()
    return [LessonSummary(**service.to_summary(lesson, room)) for lesson, room in rows]


@router.get("/rooms/{room_id}/lesson", response_model=LessonResponse)
def get_lesson(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    lesson = service.require_lesson(db, room)
    return LessonResponse(**service.to_response(lesson, room))


@router.put("/rooms/{room_id}/lesson", response_model=LessonResponse)
def save_lesson(
    room_id: str,
    payload: LessonSaveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    """Replace the saved board.

    Responds 409 with the current revision when ``base_revision`` is stale, so a
    slow client can reload rather than overwrite newer work.
    """
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)

    lesson = service.save_lesson(
        db, room, current_user.id, payload, default_title=room.name
    )
    audit(
        "lesson_saved",
        room_id=room.id,
        actor_id=current_user.id,
        revision=lesson.revision,
    )
    return LessonResponse(**service.to_response(lesson, room))


@router.patch("/rooms/{room_id}/lesson", response_model=LessonResponse)
def rename_lesson(
    room_id: str,
    payload: LessonRenameRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    lesson = service.require_lesson(db, room)

    lesson = service.rename_lesson(db, lesson, payload.title)
    audit("lesson_renamed", room_id=room.id, actor_id=current_user.id)
    return LessonResponse(**service.to_response(lesson, room))


@router.post("/rooms/{room_id}/lesson/archive", response_model=LessonResponse)
def archive_lesson(
    room_id: str,
    payload: LessonArchiveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    """Hide or restore a lesson without destroying it."""
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    lesson = service.require_lesson(db, room)

    lesson = service.set_archived(db, lesson, payload.archived)
    audit(
        "lesson_archived",
        room_id=room.id,
        actor_id=current_user.id,
        archived=payload.archived,
    )
    return LessonResponse(**service.to_response(lesson, room))


@router.delete("/rooms/{room_id}/lesson", status_code=status.HTTP_204_NO_CONTENT)
def delete_lesson(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Delete the saved lesson. The classroom itself is untouched."""
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    lesson = service.require_lesson(db, room)

    service.delete_lesson(db, lesson)
    audit("lesson_deleted", room_id=room.id, actor_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
