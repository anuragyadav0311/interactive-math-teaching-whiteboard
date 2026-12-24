"""Durable lesson endpoints.

Access follows the existing model rather than inventing one: every operation is
owner-only via :func:`require_room_host`, and a room the caller does not own
answers 404 (not 403) so a lesson cannot be probed by guessing identifiers.
"""

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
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
from app.permissions.service import get_room_member, require_room_host
# Reuses the rooms module's lookup so a lesson request answers exactly like the
# room endpoints (404 for an unknown room, id or code accepted).
# Reuses the rooms module's lookup so a lesson request answers exactly like the
# room endpoints (404 for an unknown room, id or code accepted).
from app.rooms import lifecycle as room_lifecycle
from app.rooms.router import _find_room
from app.websocket.manager import room_manager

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
    require_room_host(db, room, user)


def _require_lesson_read_access(db: Session, room, user: User):
    """Host, or an admitted participant with view permission (B-08)."""
    member = get_room_member(db, room.id, user.id)
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom not found.",
        )
    if room.owner_id == user.id:
        return member
    if member.admission_status != "ADMITTED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admission to this classroom is required.",
        )
    if not member.can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this classroom.",
        )
    if room_lifecycle.room_status(room) == room_lifecycle.ENDED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDED", "message": "This session has ended."},
        )
    return member


def _require_room_mutable(room) -> None:
    """Management changes (rename/archive/duplicate/delete) wait for the room."""
    error = room_lifecycle.lifecycle_error(room)
    if error is not None:
        raise error


def _require_lesson_write_access(db: Session, room, user: User):
    """Host, or an admitted participant with write permission (B-08).

    Also enforces the session lifecycle boundary: once the host has prepared to
    end the session, a participant cannot upload or associate image bytes any
    more; the host keeps access because the final authoritative save and any
    pending-image settlement run while the room is ENDING.
    """
    member = get_room_member(db, room.id, user.id)
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom not found.",
        )
    is_host = room.owner_id == user.id
    state = room_lifecycle.room_status(room)
    if state == room_lifecycle.ENDED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDED", "message": "This session has ended."},
        )
    if state == room_lifecycle.ENDING and not is_host:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDING", "message": "This session is ending."},
        )
    if is_host:
        return member
    if member.admission_status != "ADMITTED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admission to this classroom is required.",
        )
    if not member.can_write:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to add files to this classroom.",
        )
    return member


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
    view = service.to_response(lesson, room)
    # GET is read-only. Staged bytes may become durable on a later save; they
    # are not committed now. One indexed query, no blobs/N+1 reads.
    view["missing_file_ids"] = files.missing_file_ids(
        db, lesson.id, files.referenced_file_ids(view["elements"]), committed_only=True
    )
    return LessonResponse(**view)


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
    if room_lifecycle.room_status(room) == room_lifecycle.ENDED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDED", "message": "This session has ended."},
        )

    receipt = service.save_lesson(
        db, room, current_user.id, payload, default_title=room.name
    )
    audit(
        "lesson_saved",
        room_id=room.id,
        actor_id=current_user.id,
        revision=receipt.revision,
        missing_file_count=len(receipt.missing_file_ids),
    )
    return LessonResponse(**receipt.response())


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
    _require_room_mutable(room)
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
    _require_room_mutable(room)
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
    _require_room_mutable(room)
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
    _require_room_mutable(room)
    lesson = service.require_lesson(db, room)

    files.delete_files_for_lesson(db, lesson.id)
    service.delete_lesson(db, lesson)
    from app.assistance.state import assistance_store
    assistance_store.retire_room(room.id)
    audit("lesson_deleted", room_id=room.id, actor_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _notify_live_image_ready(room_id: str, room_code: str, file_id: str) -> None:
    # An uploaded file may arrive after its BOARD_UPDATE. Announce only files
    # still referenced by this room's live scene; an orphan upload is not board
    # content. No bytes, credentials or source URLs are included. Joining peers
    # need this ordered metadata too if their snapshot predates the upload.
    elements, _ = room_manager.get_snapshot(room_id)
    if not any(element.get("type") == "image" and
               not element.get("isDeleted") and element.get("fileId") == file_id
               for element in elements):
        return
    await room_manager.broadcast_to_room(room_id, {
        "type": "LESSON_FILE_READY", "roomId": room_code, "senderId": "server",
        "payload": {"fileId": file_id},
    })


@router.post(
    "/rooms/{room_id}/lesson/files",
    response_model=LessonFileSummary,
    status_code=status.HTTP_201_CREATED,
)
def upload_lesson_file(
    room_id: str,
    payload: LessonFileUploadRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonFileSummary:
    """Store one image for this lesson.

    Host or admitted writer only. Notify the live room after the actual file
    transaction commits, without making binary uploads block its event loop.
    """
    room = _find_room(db, room_id)
    _require_lesson_write_access(db, room, current_user)
    lesson = service.ensure_lesson(db, room)

    upload = files.parse_data_url(payload.file_id, payload.data_url)
    record, _created = files.put_file(db, lesson, payload.file_id, upload)
    audit(
        "lesson_file_stored",
        room_id=room.id,
        actor_id=current_user.id,
        file_id=payload.file_id,
        byte_size=record.byte_size,
    )
    # Even an idempotent retry may be recovering a lost original signal.
    # FastAPI runs the async notification after sending the committed response;
    # the existing sync DB/blob work stays on its worker thread.
    background_tasks.add_task(_notify_live_image_ready, room.id, room.room_code, record.file_id)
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

    Owner-only management stays owner-only (rename, archive, duplicate, delete),
    while *delivery* is room-scoped (M8.Q3 / B-08): the host and any admitted
    member with view permission can receive the bytes a board references, so
    images work in every admitted client. Non-members and removed participants
    get the same 404 as a missing room; admitted members without view get 403.
    """
    room = _find_room(db, room_id)
    _require_lesson_read_access(db, room, current_user)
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
