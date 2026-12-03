from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import Room, RoomMember, User


def get_room_member(db: Session, room_id: str, user_id: str) -> RoomMember | None:
    return db.scalar(
        select(RoomMember).where(
            RoomMember.room_id == room_id,
            RoomMember.user_id == user_id,
        )
    )


def require_room_member(db: Session, room_id: str, user_id: str) -> RoomMember:
    member = get_room_member(db, room_id, user_id)
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of this classroom.",
        )
    return member


def require_admitted_member(db: Session, room_id: str, user_id: str) -> RoomMember:
    member = require_room_member(db, room_id, user_id)
    if member.admission_status != "ADMITTED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Waiting for the host to admit you to this classroom.",
        )
    return member


def require_room_educator(db: Session, room: Room, user: User) -> RoomMember:
    """Require that the caller owns the classroom.

    Authorization is based on ``Room.owner_id`` only. The previous version also
    accepted any member whose row said ``role == "EDUCATOR"``, which would grant
    host powers to a non-owner the moment co-teachers or role editing existed.
    There is no co-host concept in the data model today, so ownership is the
    only correct signal.
    """
    member = require_admitted_member(db, room.id, user.id)
    if room.owner_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the classroom owner can perform this action.",
        )
    return member


def can_member_write(member: RoomMember) -> bool:
    if member.admission_status != "ADMITTED":
        return False
    return member.role == "EDUCATOR" or member.can_write


def can_member_highlight(member: RoomMember) -> bool:
    if member.admission_status != "ADMITTED":
        return False
    return member.role == "EDUCATOR" or member.can_highlight
