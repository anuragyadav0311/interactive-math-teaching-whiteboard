from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class ProfileUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=80)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value: object) -> object:
        if isinstance(value, str):
            value = value.strip()
            if any(ord(character) < 32 or 127 <= ord(character) <= 159 for character in value):
                raise ValueError("Use a display name without control characters.")
        return value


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

    ``email_verified`` reports control of the mailbox, nothing more. It is not an
    affiliation, an enrolment or a permission: registration never sets it, and no
    endpoint refuses an account because of it. The single thing that reads it is a
    room whose host chose a domain restriction.
    """

    id: str
    name: str
    email: EmailStr
    created_at: datetime
    email_verified: bool = False
    email_verified_at: datetime | None = None
    # A fact about the deployment, identical for every account, reported here
    # because it is what decides whether this account can ever satisfy a room's
    # domain restriction. Without it a client would have to attempt a request and
    # read a failure to learn the same thing.
    email_verification_available: bool = False


class AuthResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserResponse


class WsTicketResponse(BaseModel):
    """A single-use credential for opening one classroom WebSocket."""

    ticket: str
    expires_in: int


class VerificationRequestResponse(BaseModel):
    """The answer to "send me a link".

    ``delivery`` is not a detail of the account, it is a fact about the
    deployment, so returning it to the account's owner is safe and lets the UI
    say "check your inbox" versus "this server prints links to its log".
    """

    status: Literal["sent", "already_verified"]
    delivery: Literal["smtp", "console", "disabled"]
    expires_in: int


class VerificationConfirmRequest(BaseModel):
    token: str = Field(min_length=1, max_length=512)


class VerificationConfirmResponse(BaseModel):
    """The outcome of redeeming a link.

    ``invalid`` and ``expired`` are separate states because they mean different
    things to the person holding the link: one is "this link is not good", the
    other is "this link was good and has run out". Neither reveals whether an
    account exists.
    """

    status: Literal["verified", "invalid", "expired", "already_verified"]
    user: UserResponse | None = None
