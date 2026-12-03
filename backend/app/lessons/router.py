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
from app.lessons import files, service
from app.lessons.schemas import (
    LessonArchiveRequest,
    LessonDuplicateResponse,
    LessonFileSummary,
    LessonFileUploadRequest,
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
    # An image deleted from the board should not keep its bytes (or the quota).
    files.prune_orphans(
        db, lesson, files.referenced_file_ids([item.model_dump() for item in payload.elements])
    )
    audit(
        "lesson_saved",
        room_id=room.id,
        actor_id=current_user.id,
        revision=lesson.revision,
    )
    return LessonResponse(**service.to_response(lesson, room))


@router.post(
    "/rooms/{room_id}/lesson/duplicate",
    response_model=LessonDuplicateResponse,
    status_code=status.HTTP_201_CREATED,
)
def duplicate_lesson(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonDuplicateResponse:
    """Copy this lesson into a new classroom owned by the caller.

    The original is not touched, and the copy carries no membership, invitations
    or live state — only the board, equations, graphs, notes and image files.
    """
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    source = service.require_lesson(db, room)

    new_room, lesson = service.duplicate_lesson(db, source, room, current_user.id)
    audit(
        "lesson_duplicated",
        room_id=room.id,
        actor_id=current_user.id,
        new_room_id=new_room.id,
    )
    return LessonDuplicateResponse(
        room_code=new_room.room_code,
        lesson=LessonResponse(**service.to_response(lesson, new_room)),
    )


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

    files.delete_files_for_lesson(db, lesson.id)
    service.delete_lesson(db, lesson)
    audit("lesson_deleted", room_id=room.id, actor_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/rooms/{room_id}/lesson/files",
    response_model=LessonFileSummary,
    status_code=status.HTTP_201_CREATED,
)
def upload_lesson_file(
    room_id: str,
    payload: LessonFileUploadRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonFileSummary:
    """Store one image for this lesson.

    Owner-only, like every other lesson operation: an admitted student cannot
    read or write a lesson, so they cannot upload to one either.
    """
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    lesson = service.require_lesson(db, room)

    upload = files.parse_data_url(payload.file_id, payload.data_url)
    record = files.put_file(db, lesson, payload.file_id, upload)
    audit(
        "lesson_file_stored",
        room_id=room.id,
        actor_id=current_user.id,
        file_id=payload.file_id,
        byte_size=record.byte_size,
    )
    return LessonFileSummary(
        file_id=record.file_id,
        mime_type=record.mime_type,
        byte_size=record.byte_size,
    )


@router.get("/rooms/{room_id}/lesson/files/{file_id}")
def download_lesson_file(
    room_id: str,
    file_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Return the bytes of one stored image.

    A caller who is not the owner gets the same 404/403 the lesson itself gives,
    so a file id cannot be used to probe another teacher's lesson.
    """
    room = _find_room(db, room_id)
    _require_owner(db, room, current_user)
    lesson = service.require_lesson(db, room)

    record = files.get_file(db, lesson.id, file_id)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This lesson has no such file.",
        )
    return Response(
        content=record.content,
        media_type=record.mime_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
