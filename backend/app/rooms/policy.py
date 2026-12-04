"""One place that decides whether an account may enter a room.

Every path that can create, admit or activate a membership calls
:func:`require_room_policy` (or :func:`policy_denial_reason` when it needs to
decide silently, as admit-all does). Keeping the rule in one function is the
point: a second implementation on any path is a bypass waiting to be found.

The rule:

- ``OPEN`` (the default) admits any authenticated account. Verification is not
  required, and an unverified account can use the whole product.
- ``EMAIL_DOMAIN`` requires a **verified** address whose domain is exactly one of
  the room's allowed domains. Unverified is a distinct refusal from wrong-domain,
  because the remedy is different: verify, versus this room is not for you.
- The host is always exempt. A room whose owner cannot enter their own room is a
  support incident, not a security win.

What this does **not** claim: that the address belongs to an institution. A
verified mailbox is a mailbox. An alumnus, a shared departmental inbox or a
compromised account all satisfy it.
"""

from __future__ import annotations

from typing import Literal

from fastapi import HTTPException, status

from app.database.models import Room, User
from app.rooms.domains import email_domain, matches_allowed_domain

DenialReason = Literal["unverified", "domain"]


def allowed_domain_set(room: Room) -> frozenset[str]:
    return frozenset(entry.domain for entry in room.allowed_domains)


def is_restricted(room: Room) -> bool:
    return room.join_domain_policy == "EMAIL_DOMAIN"


def policy_denial_reason(room: Room, user: User) -> DenialReason | None:
    """``None`` when the account may enter, otherwise why it may not."""
    if not is_restricted(room):
        return None

    # Ownership, not a role label. The host is never locked out of their room.
    if room.owner_id == user.id:
        return None

    domains = allowed_domain_set(room)
    if not domains:
        # A restricted room with no domains should be impossible (the API refuses
        # to save one), so treat it as closed rather than silently open. Failing
        # open here would turn a data problem into a hole.
        return "domain"

    if user.email_verified_at is None:
        return "unverified"

    if not matches_allowed_domain(user.email, domains):
        return "domain"

    return None


def denial_detail(room: Room, user: User, reason: DenialReason) -> str:
    """The message a refused joiner sees.

    Naming the allowed domains tells a non-member something about the room, which
    is a deliberate trade: the alternative is a generic refusal that leaves a
    legitimate participant with no idea what to do. Reaching this message already
    requires a valid invitation token, so it is not public information.
    """
    if reason == "unverified":
        return (
            "This room only accepts verified email addresses. Verify your email "
            "address, then try again."
        )
    allowed = ", ".join(sorted(allowed_domain_set(room)))
    own = email_domain(user.email) or "this address"
    return (
        f"This room only accepts email addresses at {allowed}. "
        f"Your account uses {own}."
    )


def require_room_policy(room: Room, user: User) -> None:
    """Raise 403 unless ``user`` satisfies ``room``'s join policy."""
    reason = policy_denial_reason(room, user)
    if reason is None:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=denial_detail(room, user, reason),
    )


def member_policy_mismatch(room: Room, user: User | None) -> bool:
    """Whether an *already admitted* member no longer satisfies the policy.

    Used to flag the roster after the host tightens the rule. It never removes
    anyone: a participant admitted before the change keeps their session, and the
    host decides whether to remove them. Ejecting people mid-lesson because a
    setting changed would be a worse failure than the one this flag reports.
    """
    if user is None or not is_restricted(room):
        return False
    if room.owner_id == user.id:
        return False
    return policy_denial_reason(room, user) is not None
