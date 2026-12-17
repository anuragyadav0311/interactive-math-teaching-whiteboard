from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.rooms.domains import InvalidDomain, normalize_domain_list

AdmissionStatus = Literal["WAITING", "ADMITTED"]

# ``OPEN`` is the default for every room and the only policy that needs nothing
# from the account. ``EMAIL_DOMAIN`` additionally requires a verified address on
# an allowlisted domain; see ``app.rooms.policy``.
JoinDomainPolicy = Literal["OPEN", "EMAIL_DOMAIN"]


class DomainPolicyFields(BaseModel):
    """Shared validation for creating a room and changing its policy later."""

    join_domain_policy: JoinDomainPolicy = "OPEN"
    allowed_domains: list[str] = Field(default_factory=list)

    @field_validator("allowed_domains")
    @classmethod
    def _normalize(cls, values: list[str]) -> list[str]:
        try:
            return normalize_domain_list(values)
        except InvalidDomain as exc:
            # Pydantic turns ValueError into a 422 whose message reaches the
            # host. The reason is written for a person, not for a developer.
            raise ValueError(exc.reason) from None

    @model_validator(mode="after")
    def _policy_and_list_agree(self):
        if self.join_domain_policy == "EMAIL_DOMAIN":
            if not self.allowed_domains:
                raise ValueError(
                    "a domain restriction needs at least one allowed domain"
                )
        elif self.allowed_domains:
            # Keeping a stale list next to OPEN invites the reader to believe a
            # restriction exists. Dropping it makes the stored state honest.
            self.allowed_domains = []
        return self


class RoomPolicyUpdateRequest(DomainPolicyFields):
    """A host changing who may join. Never applies retroactively."""

    model_config = {"extra": "forbid"}


class RoomPolicyResponse(BaseModel):
    join_domain_policy: JoinDomainPolicy
    allowed_domains: list[str]
    # Whether this deployment can prove mailbox ownership at all. False means the
    # host cannot switch to EMAIL_DOMAIN, because it could not be enforced.
    enforcement_available: bool
    # How many admitted participants the current policy would no longer let in.
    # Reported, never acted on: a policy change must not eject anyone.
    admitted_outside_policy: int = 0


class CreateRoomRequest(DomainPolicyFields):
    name: str = Field(min_length=3, max_length=120)
    # Optional: a classroom name alone is enough. No invented default subject.
    subject: str = Field(default="", max_length=80)


class JoinRoomRequest(BaseModel):
    """Joining requires an invitation token; the room code is only a label."""

    token: str = Field(min_length=8, max_length=200)


class InvitationResponse(BaseModel):
    """Returned once, at creation time. The token is never stored in plaintext."""

    token: str
    invitation_id: str
    room_id: str
    expires_at: datetime


class InvitationStatusResponse(BaseModel):
    room_id: str
    active: bool
    room_active: bool
    invitation_id: str | None = None
    expires_at: datetime | None = None
    revoked_at: datetime | None = None
    # New credentials are reproducible by the host for their lifetime. Links
    # issued before that format remain joinable but cannot be read back.
    retrievable: bool = False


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
    # Host-only detail: whether this account has proved control of its mailbox,
    # and whether that address satisfies the room's current policy. Both are
    # omitted for non-hosts, who have no admission decision to make.
    email_verified: bool | None = None
    domain_matches_policy: bool | None = None


class RoomResponse(BaseModel):
    id: str
    room_code: str
    name: str
    subject: str
    owner_id: str
    owner_name: str
    active: bool
    status: str
    created_at: datetime
    members: list[RoomMemberResponse]
    join_domain_policy: JoinDomainPolicy = "OPEN"
    allowed_domains: list[str] = Field(default_factory=list)


class EndRoomRequest(BaseModel):
    """Body of ``POST /rooms/{id}/end/confirm`` (and the legacy ``/end``).

    ``final_lesson`` is the host's authoritative last board: it is saved (with
    the usual revision guard) and committed with the attachment manifest before
    the room closes. ``discard_unsaved`` is the explicit destructive path for
    ending without persisting what the host has in front of them. Sending
    neither is refused when the room already has a durable lesson.
    """

    final_lesson: "LessonSaveRequest | None" = None
    discard_unsaved: bool = False


from app.lessons.schemas import LessonSaveRequest  # noqa: E402  (cycle-free: lessons.schemas imports no room module)

EndRoomRequest.model_rebuild()
