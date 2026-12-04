from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    """Registration creates a plain account.

    There is no ``role`` field and no email-domain restriction: an account is
    not a teacher or a student, it is just an account. What someone may do is
    decided per room - creating a room makes you its host, joining one makes you
    a participant. Extra fields are ignored by Pydantic, so an old client that
    still sends ``role`` succeeds and the field has no effect.
    """

    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserResponse(BaseModel):
    """An account.

    Deliberately no ``role``: there is no account-level role to report. A client
    that wants to know whether the signed-in person hosts a particular room reads
    ``isHost`` on that room's member record.
    """

    id: str
    name: str
    email: EmailStr
    created_at: datetime


class AuthResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserResponse


class WsTicketResponse(BaseModel):
    """A single-use credential for opening one classroom WebSocket."""

    ticket: str
    expires_in: int
