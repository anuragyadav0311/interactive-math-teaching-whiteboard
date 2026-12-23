"""Only existing room ownership and admitted membership authorize private drafts."""
from dataclasses import dataclass

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.database.models import Room
from app.permissions.service import get_room_member, require_room_host
from app.rooms.lifecycle import require_room_writable


@dataclass(frozen=True)
class AccessIdentity:
    user_id: str
    room_id: str
    token_version: int


def authorize_live_owner(db: Session, room_identifier: str, credential: HTTPAuthorizationCredentials | None) -> AccessIdentity:
    """Call with a fresh DB session again after *every* awaited operation.

    No caller-provided identity, room scope, token version, role or grant.
    Equivalent id/code lookup without eagerly loading other members' details.
    """
    user = get_current_user(credentials=credential, db=db)
    room = db.scalar(select(Room).where(or_(
        Room.id == room_identifier.strip(), Room.room_code == room_identifier.strip().upper(),
    )).execution_options(populate_existing=True))
    if room is None or get_room_member(db, room.id, user.id) is None:
        raise HTTPException(404, "Classroom not found.")
    require_room_host(db, room, user)
    require_room_writable(room)
    return AccessIdentity(user.id, room.id, user.token_version)
