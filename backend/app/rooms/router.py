import secrets

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.auth.dependencies import get_current_user
from app.database.models import Room, RoomMember, User
from app.database.session import get_db
from app.permissions.schemas import PermissionUpdateRequest
from app.permissions.service import (
    get_room_member,
    require_admitted_member,
    require_room_educator,
    require_room_member,
)
from app.rooms.schemas import CreateRoomRequest, RoomMemberResponse, RoomResponse
from app.websocket.manager import room_manager

router = APIRouter(prefix="/rooms", tags=["rooms"])


def _generate_unique_room_code(db: Session) -> str:
    for _ in range(20):
        digits = 1000 + secrets.randbelow(9000)
        candidate = f"MATH-{digits}"
        exists = db.scalar(select(Room.id).where(Room.room_code == candidate))
        if exists is None:
            return candidate
    suffix = secrets.token_hex(3).upper()
    return f"MATH-{suffix}"


def _find_room(db: Session, room_identifier: str) -> Room:
    normalized = room_identifier.strip().upper()
    room = db.scalar(
        select(Room)
        .options(
            selectinload(Room.owner),
            selectinload(Room.members).selectinload(RoomMember.user),
        )
        .execution_options(populate_existing=True)
        .where(
            or_(
                Room.id == room_identifier.strip(),
                Room.room_code == normalized,
            )
        )
    )
    if room is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom room not found.",
        )
    return room


def _to_member_response(member: RoomMember) -> RoomMemberResponse:
    role = "EDUCATOR" if member.role == "EDUCATOR" else "STUDENT"
    admission = "ADMITTED" if member.admission_status == "ADMITTED" else "WAITING"
    return RoomMemberResponse(
        id=member.id,
        room_id=member.room_id,
        user_id=member.user_id,
        name=member.user.name if member.user else "Unknown User",
        role=role,
        admission_status=admission,
        can_view=member.can_view,
        can_write=member.can_write,
        can_highlight=member.can_highlight,
        joined_at=member.joined_at,
    )


def _to_room_response(
    room: Room,
    viewer_member: RoomMember | None = None,
) -> RoomResponse:
    if viewer_member is not None and viewer_member.admission_status != "ADMITTED":
        visible_members = [viewer_member]
    else:
        visible_members = list(room.members)

    return RoomResponse(
        id=room.id,
        room_code=room.room_code,
        name=room.name,
        subject=room.subject,
        owner_id=room.owner_id,
        owner_name=room.owner.name if room.owner else "Educator",
        active=room.active,
        created_at=room.created_at,
        members=[_to_member_response(m) for m in visible_members],
    )


@router.get("", response_model=list[RoomResponse])
def list_my_rooms(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RoomResponse]:
    rooms = db.scalars(
        select(Room)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .where(RoomMember.user_id == current_user.id)
        .options(
            selectinload(Room.owner),
            selectinload(Room.members).selectinload(RoomMember.user),
        )
        .order_by(Room.created_at.desc())
    ).all()
    results: list[RoomResponse] = []
    for room in rooms:
        viewer = next((m for m in room.members if m.user_id == current_user.id), None)
        results.append(_to_room_response(room, viewer))
    return results


@router.post("", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
def create_room(
    payload: CreateRoomRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    if current_user.role != "EDUCATOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only educators can create new classrooms.",
        )

    room_code = _generate_unique_room_code(db)
    room = Room(
        room_code=room_code,
        name=payload.name.strip(),
        subject=payload.subject.strip() or "Mathematics",
        owner_id=current_user.id,
        active=True,
    )
    db.add(room)
    db.flush()

    owner_member = RoomMember(
        room_id=room.id,
        user_id=current_user.id,
        role="EDUCATOR",
        admission_status="ADMITTED",
        can_view=True,
        can_write=True,
        can_highlight=True,
    )
    db.add(owner_member)
    db.commit()

    hydrated = _find_room(db, room.id)
    return _to_room_response(hydrated)


@router.get("/{room_id}", response_model=RoomResponse)
def get_room(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    room = _find_room(db, room_id)
    member = require_room_member(db, room.id, current_user.id)
    return _to_room_response(room, member)


@router.post("/{room_id}/join", response_model=RoomResponse)
async def join_room(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    room = _find_room(db, room_id)
    if not room.active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This classroom is no longer active.",
        )

    existing = get_room_member(db, room.id, current_user.id)
    added_new = False
    if existing is None:
        is_owner = room.owner_id == current_user.id
        member = RoomMember(
            room_id=room.id,
            user_id=current_user.id,
            role="EDUCATOR" if is_owner else "STUDENT",
            admission_status="ADMITTED" if is_owner else "WAITING",
            can_view=True,
            can_write=is_owner,
            can_highlight=True,
        )
        db.add(member)
        db.commit()
        added_new = True
    else:
        member = existing

    hydrated = _find_room(db, room.id)
    viewer = next((m for m in hydrated.members if m.user_id == current_user.id), member)
    if added_new:
        await room_manager.broadcast_to_room(
            hydrated.id,
            {
                "type": "USER_PRESENCE",
                "roomId": hydrated.room_code,
                "senderId": "server",
                "payload": {
                    "onlineUserIds": room_manager.get_online_user_ids(hydrated.id),
                    "refreshMembers": True,
                },
            },
        )
    return _to_room_response(hydrated, viewer)


@router.get("/{room_id}/members", response_model=list[RoomMemberResponse])
def list_room_members(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RoomMemberResponse]:
    room = _find_room(db, room_id)
    require_admitted_member(db, room.id, current_user.id)
    return [_to_member_response(member) for member in room.members]


@router.post("/{room_id}/members/{user_id}/admit", response_model=RoomMemberResponse)
async def admit_room_member(
    room_id: str,
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomMemberResponse:
    room = _find_room(db, room_id)
    require_room_educator(db, room, current_user)

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not in this classroom or waiting room.",
        )

    if target.admission_status != "ADMITTED":
        target.admission_status = "ADMITTED"
        db.commit()

    hydrated = _find_room(db, room.id)
    updated = next(m for m in hydrated.members if m.user_id == user_id)

    await room_manager.send_to_waiting_user(
        hydrated.id,
        user_id,
        {
            "type": "ADMISSION_DECISION",
            "roomId": hydrated.room_code,
            "senderId": current_user.id,
            "payload": {"status": "ADMITTED"},
        },
        close_after=True,
    )
    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "USER_PRESENCE",
            "roomId": hydrated.room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": room_manager.get_online_user_ids(hydrated.id),
                "refreshMembers": True,
            },
        },
    )
    return _to_member_response(updated)


@router.post("/{room_id}/waiting/admit-all", response_model=RoomResponse)
async def admit_all_waiting_members(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    room = _find_room(db, room_id)
    require_room_educator(db, room, current_user)

    admitted_ids: list[str] = []
    for member in room.members:
        if member.admission_status != "ADMITTED":
            member.admission_status = "ADMITTED"
            admitted_ids.append(member.user_id)

    if admitted_ids:
        db.commit()

    hydrated = _find_room(db, room.id)
    for uid in admitted_ids:
        await room_manager.send_to_waiting_user(
            hydrated.id,
            uid,
            {
                "type": "ADMISSION_DECISION",
                "roomId": hydrated.room_code,
                "senderId": current_user.id,
                "payload": {"status": "ADMITTED"},
            },
            close_after=True,
        )

    if admitted_ids:
        await room_manager.broadcast_to_room(
            hydrated.id,
            {
                "type": "USER_PRESENCE",
                "roomId": hydrated.room_code,
                "senderId": "server",
                "payload": {
                    "onlineUserIds": room_manager.get_online_user_ids(hydrated.id),
                    "refreshMembers": True,
                },
            },
        )
    return _to_room_response(hydrated)


@router.patch(
    "/{room_id}/members/{user_id}/permissions",
    response_model=RoomMemberResponse,
)
async def update_member_permissions(
    room_id: str,
    user_id: str,
    payload: PermissionUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomMemberResponse:
    room = _find_room(db, room_id)
    require_room_educator(db, room, current_user)

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not a member of this classroom.",
        )

    if target.user_id == room.owner_id and payload.can_write is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot revoke write access from the classroom owner.",
        )

    if payload.can_write is not None:
        target.can_write = payload.can_write
    if payload.can_highlight is not None:
        target.can_highlight = payload.can_highlight

    db.commit()
    hydrated = _find_room(db, room.id)
    updated = next(m for m in hydrated.members if m.user_id == user_id)

    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "PERMISSION_CHANGED",
            "roomId": hydrated.room_code,
            "senderId": current_user.id,
            "payload": {
                "userId": updated.user_id,
                "canWrite": updated.can_write,
                "canHighlight": updated.can_highlight,
                "revokeAll": False,
            },
        },
    )
    return _to_member_response(updated)


@router.post("/{room_id}/permissions/revoke-all", response_model=RoomResponse)
async def revoke_all_student_write(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    room = _find_room(db, room_id)
    require_room_educator(db, room, current_user)

    for member in room.members:
        if member.role == "STUDENT" and member.can_write:
            member.can_write = False

    db.commit()
    hydrated = _find_room(db, room.id)

    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "PERMISSION_CHANGED",
            "roomId": hydrated.room_code,
            "senderId": current_user.id,
            "payload": {
                "userId": None,
                "canWrite": False,
                "canHighlight": None,
                "revokeAll": True,
            },
        },
    )
    return _to_room_response(hydrated)


@router.delete(
    "/{room_id}/members/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_room_member(
    room_id: str,
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    room = _find_room(db, room_id)
    is_self = current_user.id == user_id
    if not is_self:
        require_room_educator(db, room, current_user)

    if user_id == room.owner_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The classroom owner cannot be removed from their room.",
        )

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not a member of this classroom.",
        )

    target_name = target.user.name if target.user else "Participant"
    db.delete(target)
    db.commit()

    room_manager.set_audio_state(room.id, user_id, False)
    had_highlights = room_manager.clear_user_highlights(room.id, user_id)
    if had_highlights:
        await room_manager.broadcast_to_room(
            room.id,
            {
                "type": "HIGHLIGHT_UPDATE",
                "roomId": room.room_code,
                "senderId": user_id,
                "payload": {
                    "userId": user_id,
                    "userName": target_name,
                    "strokes": [],
                },
            },
        )

    if not is_self:
        await room_manager.remove_user_connections(
            room.id,
            user_id,
            {
                "type": "MEMBER_REMOVED",
                "roomId": room.room_code,
                "senderId": current_user.id,
                "payload": {
                    "userId": user_id,
                    "removedBy": current_user.name,
                },
            },
        )

    await room_manager.broadcast_to_room(
        room.id,
        {
            "type": "USER_PRESENCE",
            "roomId": room.room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": room_manager.get_online_user_ids(room.id),
                "refreshMembers": True,
            },
        },
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{room_id}/end", response_model=RoomResponse)
async def end_room_meeting(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    room = _find_room(db, room_id)
    require_room_educator(db, room, current_user)

    waiting_ids = [
        m.user_id for m in room.members if m.admission_status != "ADMITTED"
    ]
    if room.active:
        room.active = False
        db.commit()

    hydrated = _find_room(db, room.id)
    ended_message = {
        "type": "MEETING_ENDED",
        "roomId": hydrated.room_code,
        "senderId": current_user.id,
        "payload": {
            "endedBy": current_user.name,
        },
    }
    await room_manager.broadcast_to_room(hydrated.id, ended_message)
    for uid in waiting_ids:
        await room_manager.send_to_waiting_user(
            hydrated.id,
            uid,
            ended_message,
            close_after=True,
        )
    return _to_room_response(hydrated)
