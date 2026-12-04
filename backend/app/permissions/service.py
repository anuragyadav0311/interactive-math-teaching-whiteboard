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
            detail="You are not a member of this room.",
        )
    return member


def require_admitted_member(db: Session, room_id: str, user_id: str) -> RoomMember:
    member = require_room_member(db, room_id, user_id)
    if member.admission_status != "ADMITTED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Waiting for the host to admit you to this room.",
        )
    return member


def require_room_host(db: Session, room: Room, user: User) -> RoomMember:
    """Require that the caller owns this room.

    Authorization is based on ``Room.owner_id`` only, and nothing else. An
    account's ability to host is not a property of the account: the same person
    can host the room they created and be an ordinary participant in someone
    else's room at the same time. Ownership is therefore read per room.

    There is no co-host concept in the data model, so ownership is the only
    correct signal.
    """
    member = require_admitted_member(db, room.id, user.id)
    if room.owner_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the room host can perform this action.",
        )
    return member


def is_room_host(room: Room, member: RoomMember) -> bool:
    """True when this membership row belongs to the room's host."""
    return room.owner_id == member.user_id


def can_member_write(room: Room, member: RoomMember) -> bool:
    """Whether this member may edit the board.

    The host always may: locking the host out of their own board would leave a
    room nobody can edit. Everyone else needs admission and an explicit grant,
    and writing is off by default.
    """
    if member.admission_status != "ADMITTED":
        return False
    return is_room_host(room, member) or member.can_write


def can_member_highlight(room: Room, member: RoomMember) -> bool:
    """Whether this member may use the laser/highlight tool.

    Admission is the grant: an admitted participant may highlight unless the
    host revokes it. The host always may.
    """
    if member.admission_status != "ADMITTED":
        return False
    return is_room_host(room, member) or member.can_highlight
