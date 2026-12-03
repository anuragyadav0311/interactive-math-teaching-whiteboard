from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

UserRole = Literal["EDUCATOR", "STUDENT"]


class RegisterRequest(BaseModel):
    """Public registration always creates a STUDENT.

    There is deliberately no ``role`` field: teacher accounts are provisioned
    through the documented admin command (``python -m app.cli provision-teacher``),
    never by self-selection. Extra fields are ignored by Pydantic, so an old
    client sending ``role`` still succeeds - as a student.
    """

    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserResponse(BaseModel):
    id: str
    name: str
    email: EmailStr
    role: UserRole
    created_at: datetime


class AuthResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserResponse


class WsTicketResponse(BaseModel):
    """A single-use credential for opening one classroom WebSocket."""

    ticket: str
    expires_in: int
