from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

AdmissionStatus = Literal["WAITING", "ADMITTED"]


class CreateRoomRequest(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    # Optional: a classroom name alone is enough. No invented default subject.
    subject: str = Field(default="", max_length=80)


class JoinRoomRequest(BaseModel):
    """Joining requires an invitation token; the room code is only a label."""

    token: str = Field(min_length=8, max_length=200)


class InvitationResponse(BaseModel):
    """Returned once, at creation time. The token is never stored in plaintext."""

    token: str
    room_id: str
    expires_at: datetime


class InvitationStatusResponse(BaseModel):
    room_id: str
    active: bool
    expires_at: datetime | None = None
    revoked_at: datetime | None = None


class RoomMemberResponse(BaseModel):
    """One person's membership of one room.

    ``is_host`` replaces the old ``role`` field. Whether someone is a host is a
    property of this membership, not of their account, so the same account can be
    a host in one room and an ordinary participant in another.
    """

    id: str
    room_id: str
    user_id: str
    name: str
    is_host: bool
    admission_status: AdmissionStatus
    can_view: bool
    can_write: bool
    can_highlight: bool
    joined_at: datetime


class RoomResponse(BaseModel):
    id: str
    room_code: str
    name: str
    subject: str
    owner_id: str
    owner_name: str
    active: bool
    created_at: datetime
    members: list[RoomMemberResponse]
