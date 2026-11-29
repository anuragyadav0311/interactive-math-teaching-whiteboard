from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.auth.schemas import UserRole

AdmissionStatus = Literal["WAITING", "ADMITTED"]


class CreateRoomRequest(BaseModel):
    name: str = Field(min_length=3, max_length=120)
    subject: str = Field(default="Mathematics", max_length=80)


class RoomMemberResponse(BaseModel):
    id: str
    room_id: str
    user_id: str
    name: str
    role: UserRole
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
