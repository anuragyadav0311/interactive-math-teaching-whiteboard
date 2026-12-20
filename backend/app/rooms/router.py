import base64
import hashlib
import hmac
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import case, delete, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.auth.dependencies import get_current_user
from app.core import limits
from app.core.config import settings
from app.core.logging import audit
from app.database.models import (
    Room,
    RoomAllowedDomain,
    RoomInvitation,
    RoomJoinDenial,
    RoomMember,
    User,
)
from app.database.session import get_db
from app.email.delivery import email_delivery_available
from app.permissions.schemas import PermissionUpdateRequest
from app.permissions.service import get_room_member, require_room_host
from app.rooms import lifecycle
from app.rooms import policy as room_policy
from app.rooms.schemas import (
    CreateRoomRequest,
    DomainPolicyFields,
    InvitationResponse,
    InvitationStatusResponse,
    JoinRoomRequest,
    RoomMemberResponse,
    EndRoomRequest,
    RoomPolicyResponse,
    RoomPolicyUpdateRequest,
    RoomResponse,
)
from app.websocket.manager import room_manager

router = APIRouter(prefix="/rooms", tags=["rooms"])


def _as_utc(value: datetime) -> datetime:
    """SQLite returns naive datetimes; normalise before comparing."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _hash_invitation_token(token: str) -> str:
    return hashlib.sha256(token.strip().encode("utf-8")).hexdigest()


INVITATION_CREDENTIAL_VERSION = "invc1"


def _invitation_credential_signature(invitation_id: str, expires_epoch: int) -> str:
    key = hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        b"inkplot-room-invitation-credential-v1",
        hashlib.sha256,
    ).digest()
    payload = f"{INVITATION_CREDENTIAL_VERSION}.{invitation_id}.{expires_epoch}".encode(
        "utf-8"
    )
    digest = hmac.new(key, payload, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _issue_invitation_token(invitation_id: str, expires_at: datetime) -> str:
    expires_epoch = int(_as_utc(expires_at).timestamp())
    signature = _invitation_credential_signature(invitation_id, expires_epoch)
    return f"{INVITATION_CREDENTIAL_VERSION}.{invitation_id}.{expires_epoch}.{signature}"


def _invitation_token_matches(invitation: RoomInvitation) -> str | None:
    """Reconstruct a live-format token; None for historical random links."""
    token = _issue_invitation_token(invitation.id, invitation.expires_at)
    if not hmac.compare_digest(invitation.token_hash, _hash_invitation_token(token)):
        return None
    return token


def _parse_invitation_credential(token: str) -> tuple[str, int] | None:
    """Validate the versioned credential format; return (invitation_id, expiry)."""
    pattern = re.compile(
        rf"^{re.escape(INVITATION_CREDENTIAL_VERSION)}\."
        r"(?P<invitation_id>[0-9a-fA-F-]{36})\."
        r"(?P<expires>\d+)\."
        r"(?P<signature>[A-Za-z0-9_-]+)$"
    )
    match = pattern.match(token)
    if match is None:
        return None
    return match.group("invitation_id"), int(match.group("expires"))


def _find_invitation_by_token(db: Session, raw_token: str) -> RoomInvitation | None:
    token = raw_token.strip()
    if token.startswith(f"{INVITATION_CREDENTIAL_VERSION}."):
        parsed = _parse_invitation_credential(token)
        if parsed is None:
            return None
        invitation_id, expires_epoch = parsed
        invitation = db.scalar(
            select(RoomInvitation).where(RoomInvitation.id == invitation_id)
        )
        if invitation is None:
            return None
        expected = _issue_invitation_token(invitation.id, invitation.expires_at)
        expected_parsed = _parse_invitation_credential(expected)
        if (
            expected_parsed is None
            or expected_parsed[1] != expires_epoch
            or not hmac.compare_digest(expected, token)
            or not hmac.compare_digest(
                invitation.token_hash, _hash_invitation_token(token)
            )
        ):
            return None
        return invitation
    # Historical opaque links keep working through the original hash lookup.
    return db.scalar(
        select(RoomInvitation).where(
            RoomInvitation.token_hash == _hash_invitation_token(token)
        )
    )


def _room_not_found() -> HTTPException:
    """Uniform 404 for both "no such room" and "not allowed to see it".

    A 403 for an existing room would confirm its existence, which is exactly the
    enumeration signal this policy removes.
    """
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Room not found.",
    )


def _invalid_invitation() -> HTTPException:
    """One response for unknown, expired, and revoked tokens alike."""
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="This invitation is invalid or has expired.",
    )


def _prune_stale_waiting(db: Session, room: Room) -> list[str]:
    """Drop waiting entries older than the configured TTL.

    Without this an abandoned join request would hold a waiting-room slot for the
    lifetime of the room. Returns the removed user ids so their live waiting
    sockets can be told why they are no longer in the queue.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(
        minutes=limits.WAITING_ENTRY_TTL_MINUTES
    )
    removed: list[str] = []
    for member in list(room.members):
        if member.admission_status == "ADMITTED":
            continue
        if _as_utc(member.joined_at) < cutoff:
            removed.append(member.user_id)
            db.delete(member)
    if removed:
        db.commit()
        # Drop the deleted rows from the loaded relationship so capacity maths
        # and the response reflect the pruned state immediately.
        db.expire(room, ["members"])
    return removed


def _admitted_count(room: Room) -> int:
    return sum(1 for member in room.members if member.admission_status == "ADMITTED")


def _room_full_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=(
            "This room has reached its admitted-participant capacity. "
            "Remove a participant or raise ROOM_MAX_ADMITTED_MEMBERS."
        ),
    )


async def _notify_waiting_expired(room_id: str, room_code: str, user_id: str) -> None:
    await room_manager.send_to_waiting_user(
        room_id,
        user_id,
        {
            "type": "ADMISSION_DECISION",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "status": "EXPIRED",
                "code": "WAITING_EXPIRED",
                "message": (
                    f"Your waiting-room request expired after "
                    f"{limits.WAITING_ENTRY_TTL_MINUTES} minutes. Join the room again."
                ),
            },
        },
        close_after=True,
    )


def _generate_unique_room_code(db: Session) -> str:
    for _ in range(20):
        digits = 1000 + secrets.randbelow(9000)
        candidate = f"MATH-{digits}"
        exists = db.scalar(select(Room.id).where(Room.room_code == candidate))
        if exists is None:
            return candidate
    suffix = secrets.token_hex(3).upper()
    return f"MATH-{suffix}"


def _find_room(db: Session, room_identifier: str) -> Room:
    normalized = room_identifier.strip().upper()
    room = db.scalar(
        select(Room)
        .options(
            selectinload(Room.owner),
            selectinload(Room.allowed_domains),
            selectinload(Room.members).selectinload(RoomMember.user),
        )
        .execution_options(populate_existing=True)
        .where(
            or_(
                Room.id == room_identifier.strip(),
                Room.room_code == normalized,
            )
        )
    )
    if room is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Room not found.",
        )
    return room


def _lock_room(db: Session, room_identifier: str) -> Room:
    """Load the room and take its write lock for the rest of the transaction.

    One no-op UPDATE waits behind any concurrent lifecycle transition or lesson
    save on the same row (row lock on Postgres, database write lock on SQLite),
    so two end/cancel/prepare requests cannot interleave.
    """
    room = _find_room(db, room_identifier)
    db.execute(update(Room).where(Room.id == room.id).values(active=Room.active))
    db.expire(room)
    return _find_room(db, room.id)


def _to_member_response(
    member: RoomMember,
    *,
    viewer_is_host: bool = False,
) -> RoomMemberResponse:
    admission = "ADMITTED" if member.admission_status == "ADMITTED" else "WAITING"
    # Verification state is shown only to the host, who is the one person for
    # whom it changes a decision. A participant has no business knowing whether
    # a classmate has confirmed their address.
    email_verified = None
    domain_matches = None
    if viewer_is_host:
        account = member.user
        email_verified = bool(account and account.email_verified_at is not None)
        domain_matches = not room_policy.member_policy_mismatch(member.room, account)

    return RoomMemberResponse(
        id=member.id,
        room_id=member.room_id,
        user_id=member.user_id,
        name=member.user.name if member.user else "Unknown User",
        # Host is a fact about this membership, derived from ownership of this
        # room - never from the account and never from the legacy ``role``
        # column, which no longer carries authority.
        is_host=member.room.owner_id == member.user_id,
        admission_status=admission,
        can_view=member.can_view,
        can_write=member.can_write,
        can_highlight=member.can_highlight,
        joined_at=member.joined_at,
        email_verified=email_verified,
        domain_matches_policy=domain_matches,
    )


def _to_room_response(
    room: Room,
    viewer_member: RoomMember | None = None,
) -> RoomResponse:
    if viewer_member is not None and viewer_member.admission_status != "ADMITTED":
        visible_members = [viewer_member]
    else:
        visible_members = list(room.members)

    # ``None`` means the caller is the host (creation paths), so the host view is
    # the right default.
    viewer_is_host = viewer_member is None or viewer_member.user_id == room.owner_id

    return RoomResponse(
        id=room.id,
        room_code=room.room_code,
        name=room.name,
        subject=room.subject,
        owner_id=room.owner_id,
        owner_name=room.owner.name if room.owner else "Educator",
        active=room.active,
        status=lifecycle.room_status(room),
        created_at=room.created_at,
        members=[
            _to_member_response(m, viewer_is_host=viewer_is_host)
            for m in visible_members
        ],
        join_domain_policy=room.join_domain_policy,
        allowed_domains=sorted(entry.domain for entry in room.allowed_domains),
    )


def _apply_policy(room: Room, payload: RoomPolicyUpdateRequest) -> None:
    """Store a validated policy, replacing the allowlist wholesale.

    Replace rather than merge: the request carries the complete list the host
    wants, so merging would leave a domain the host believes they removed.
    """
    room.join_domain_policy = payload.join_domain_policy
    room.allowed_domains.clear()
    for domain in payload.allowed_domains:
        room.allowed_domains.append(RoomAllowedDomain(domain=domain))


def _refuse_unenforceable_policy(payload: DomainPolicyFields) -> None:
    """A restriction this deployment cannot check must not be storable.

    Without a relay nobody can prove ownership of an address, so every joiner
    would be refused as unverified. Storing the setting anyway would tell the
    host the room is limited to an institution while it is, in practice, closed.
    """
    if payload.join_domain_policy != "EMAIL_DOMAIN":
        return
    if email_delivery_available():
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=(
            "This server cannot verify email addresses, so a domain restriction "
            "cannot be enforced. Email delivery must be configured first."
        ),
    )


@router.get("", response_model=list[RoomResponse])
def list_my_rooms(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RoomResponse]:
    rooms = db.scalars(
        select(Room)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .where(RoomMember.user_id == current_user.id)
        .options(
            selectinload(Room.owner),
            selectinload(Room.allowed_domains),
            selectinload(Room.members).selectinload(RoomMember.user),
        )
        .order_by(Room.created_at.desc())
    ).all()
    results: list[RoomResponse] = []
    for room in rooms:
        viewer = next((m for m in room.members if m.user_id == current_user.id), None)
        results.append(_to_room_response(room, viewer))
    return results


@router.post("", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
def create_room(
    payload: CreateRoomRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """Create a room. Any signed-in account may do this, and becomes its host.

    There is no account-level permission to check. Hosting is created here, per
    room, by writing ``owner_id`` and an admitted owner membership - which is the
    only thing that grants host authority anywhere in the app.

    The room starts ``OPEN`` unless the host asked for a domain restriction, and
    that request is refused outright when this server cannot verify an address.
    """
    _refuse_unenforceable_policy(payload)

    room_code = _generate_unique_room_code(db)
    room = Room(
        room_code=room_code,
        name=payload.name.strip(),
        subject=payload.subject.strip(),
        owner_id=current_user.id,
        active=True,
        join_domain_policy=payload.join_domain_policy,
    )
    db.add(room)
    db.flush()

    for domain in payload.allowed_domains:
        db.add(RoomAllowedDomain(room_id=room.id, domain=domain))

    owner_member = RoomMember(
        room_id=room.id,
        user_id=current_user.id,
        role="MEMBER",
        admission_status="ADMITTED",
        can_view=True,
        can_write=True,
        can_highlight=True,
    )
    db.add(owner_member)
    db.commit()

    hydrated = _find_room(db, room.id)
    audit(
        "session_created",
        room_id=room.id,
        actor_id=current_user.id,
        join_policy=payload.join_domain_policy,
    )
    return _to_room_response(hydrated)


@router.get("/{room_id}", response_model=RoomResponse)
def get_room(
    room_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    # Single-room reads are the enumeration-sensitive lookup: bound them per
    # account so a code-guessing loop cannot run at full speed.
    limits.enforce_http_limit(
        limits.client_key(request, f"room-lookup:{current_user.id}"),
        capacity=limits.ROOM_LOOKUP_ATTEMPTS,
        window_seconds=limits.ROOM_LOOKUP_WINDOW_SECONDS,
        detail="Too many room lookups. Please wait and try again.",
    )
    room = _find_room(db, room_id)
    member = get_room_member(db, room.id, current_user.id)
    if member is None:
        # Same response as a room that does not exist.
        raise _room_not_found()
    return _to_room_response(room, member)


def _policy_response(room: Room) -> RoomPolicyResponse:
    outside = sum(
        1
        for m in room.members
        if m.admission_status == "ADMITTED"
        and room_policy.member_policy_mismatch(room, m.user)
    )
    return RoomPolicyResponse(
        join_domain_policy=room.join_domain_policy,
        allowed_domains=sorted(entry.domain for entry in room.allowed_domains),
        enforcement_available=email_delivery_available(),
        admitted_outside_policy=outside,
    )


@router.get("/{room_id}/policy", response_model=RoomPolicyResponse)
def get_room_policy(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomPolicyResponse:
    room = _find_room(db, room_id)
    member = get_room_member(db, room.id, current_user.id)
    if member is None or member.admission_status != "ADMITTED":
        raise _room_not_found()
    return _policy_response(room)


@router.patch("/{room_id}/policy", response_model=RoomPolicyResponse)
def update_room_policy(
    room_id: str,
    payload: RoomPolicyUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomPolicyResponse:
    """Change who may join from now on.

    Forward-only by design: participants who were already admitted keep their
    membership. ``admitted_outside_policy`` in the response tells the host how
    many people the new rule would not have let in, so the decision to remove
    anyone stays theirs.
    """
    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)
    _refuse_unenforceable_policy(payload)

    _apply_policy(room, payload)
    db.commit()
    audit(
        "room_policy_updated",
        room_id=room.id,
        actor_id=current_user.id,
        join_policy=payload.join_domain_policy,
        domain_count=len(payload.allowed_domains),
    )
    return _policy_response(_find_room(db, room.id))


@router.post("/join", response_model=RoomResponse)
async def join_with_invitation(
    payload: JoinRoomRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """Request entry using an invitation token.

    The token - not the room code - is the credential. A valid token only puts the
    caller in the waiting room; board access still requires the owner to admit
    them.
    """
    limits.enforce_http_limit(
        limits.client_key(request, f"join:{current_user.id}"),
        capacity=limits.JOIN_ATTEMPTS,
        window_seconds=limits.JOIN_WINDOW_SECONDS,
        detail="Too many join attempts. Please wait and try again.",
    )

    invitation = _find_invitation_by_token(db, payload.token)
    now = datetime.now(timezone.utc)
    if invitation is None:
        raise _invalid_invitation()
    # Serialise regeneration/revocation and policy changes against admission.
    # The invitation is re-read under the room lock so a link revoked while
    # this request waited cannot still add a member.
    room = _lock_room(db, invitation.room_id)
    invitation = db.scalar(
        select(RoomInvitation)
        .execution_options(populate_existing=True)
        .where(RoomInvitation.id == invitation.id)
    )
    if (
        invitation is None
        or invitation.revoked_at is not None
        or _as_utc(invitation.expires_at) <= now
    ):
        raise _invalid_invitation()
    if not room.active:
        raise _invalid_invitation()

    # A denial must outlive the member row it removed. Without this check the
    # next join with the same invitation re-created a WAITING entry, so the host
    # had to deny the same student repeatedly.
    denial = db.scalar(
        select(RoomJoinDenial).where(
            RoomJoinDenial.room_id == room.id,
            RoomJoinDenial.user_id == current_user.id,
        )
    )
    if denial is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your request to join this room was declined.",
        )

    expired_waiting = _prune_stale_waiting(db, room)
    for expired_user_id in expired_waiting:
        await _notify_waiting_expired(room.id, room.room_code, expired_user_id)

    existing = get_room_member(db, room.id, current_user.id)
    already_admitted = existing is not None and existing.admission_status == "ADMITTED"
    if not already_admitted and existing is None and (
        _admitted_count(room) >= limits.ROOM_MAX_ADMITTED_MEMBERS
    ):
        raise _room_full_error()
    if not already_admitted:
        # Checked on the way in, and checked again at admission: the host may
        # tighten the rule while someone is in the waiting room. A participant
        # who was already admitted is deliberately not re-checked here, because a
        # setting change must not throw anyone out of a lesson.
        room_policy.require_room_policy(room, current_user)

    added_new = False
    if existing is None:
        waiting_count = sum(
            1 for m in room.members if m.admission_status != "ADMITTED"
        )
        if waiting_count >= limits.WAITING_ROOM_CAPACITY:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The waiting room is full. Please try again shortly.",
            )
        member = RoomMember(
            room_id=room.id,
            user_id=current_user.id,
            role="MEMBER",
            admission_status="WAITING",
            can_view=True,
            can_write=False,
            can_highlight=True,
        )
        db.add(member)
        db.commit()
        added_new = True
    else:
        member = existing

    hydrated = _find_room(db, room.id)
    viewer = next((m for m in hydrated.members if m.user_id == current_user.id), member)
    if added_new:
        audit("join_requested", room_id=hydrated.id, user_id=current_user.id)
        await room_manager.broadcast_to_room(
            hydrated.id,
            {
                "type": "USER_PRESENCE",
                "roomId": hydrated.room_code,
                "senderId": "server",
                "payload": {
                    "onlineUserIds": room_manager.get_online_user_ids(hydrated.id),
                    "refreshMembers": True,
                },
            },
        )
    return _to_room_response(hydrated, viewer)


@router.post(
    "/{room_id}/invitations",
    response_model=InvitationResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_invitation(
    room_id: str,
    response: Response,
    expected: str | None = Query(default=None, max_length=44),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> InvitationResponse:
    """Issue a fresh invitation, revoking any previous one for this room.

    The plaintext token is returned exactly once; only its hash is persisted.
    """
    room = _lock_invitation_room(db, room_id, current_user)
    if not room.active:
        raise HTTPException(status_code=409, detail="This room has ended.")
    _check_invitation_version(expected, _current_invitation(db, room.id))

    now = datetime.now(timezone.utc)
    _revoke_room_links(db, room.id, now)

    invitation_id = str(uuid.uuid4())
    expires_at = now + timedelta(hours=limits.INVITATION_TTL_HOURS)
    token = _issue_invitation_token(invitation_id, expires_at)
    invitation = RoomInvitation(
        id=invitation_id,
        room_id=room.id,
        token_hash=_hash_invitation_token(token),
        created_by=current_user.id,
        created_at=now,
        expires_at=expires_at,
    )
    db.add(invitation)
    db.commit()

    audit("invitation_created", room_id=room.id, actor_id=current_user.id)
    response.headers["Cache-Control"] = "no-store"
    return InvitationResponse(
        token=token,
        invitation_id=invitation.id,
        room_id=room.id,
        expires_at=_as_utc(invitation.expires_at),
    )


def _lock_room(db: Session, identifier: str) -> Room:
    # UPDATE takes a row lock on PostgreSQL and the write lock on SQLite.
    # Admission, invitation and policy decisions read state only after this lock.
    room_id = db.scalar(
        update(Room)
        .where(
            or_(
                Room.id == identifier.strip(),
                Room.room_code == identifier.strip().upper(),
            )
        )
        .values(active=Room.active)
        .returning(Room.id)
    )
    return _find_room(db, room_id or identifier)


def _lock_invitation_room(db: Session, identifier: str, user: User) -> Room:
    room = _lock_room(db, identifier)
    require_room_host(db, room, user)
    return room


def _current_invitation(db: Session, room_id: str) -> RoomInvitation | None:
    # Earlier builds could issue overlapping links from concurrent host sessions.
    # Report a usable link before falling back to the latest historical entry.
    is_live = RoomInvitation.revoked_at.is_(None) & (
        RoomInvitation.expires_at > datetime.now(timezone.utc)
    )
    return db.scalar(
        select(RoomInvitation)
        .where(RoomInvitation.room_id == room_id)
        .order_by(case((is_live, 0), else_=1), RoomInvitation.created_at.desc(), RoomInvitation.id.desc())
        .limit(1)
    )


def _check_invitation_version(expected: str | None, invitation: RoomInvitation | None) -> None:
    version = "none"
    if invitation is not None:
        version = f"revoked-{invitation.id}" if invitation.revoked_at else invitation.id
    if expected is not None and expected != version:
        raise HTTPException(status_code=409, detail="The link changed. Review its current status and try again.")


def _revoke_room_links(db: Session, room_id: str, now: datetime) -> int:
    result = db.execute(
        update(RoomInvitation)
        .where(RoomInvitation.room_id == room_id, RoomInvitation.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    return result.rowcount


@router.delete("/{room_id}/invitations", status_code=status.HTTP_204_NO_CONTENT)
def revoke_invitations(
    room_id: str,
    expected: str | None = Query(default=None, max_length=44),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    room = _lock_invitation_room(db, room_id, current_user)
    _check_invitation_version(expected, _current_invitation(db, room.id))
    revoked = _revoke_room_links(db, room.id, datetime.now(timezone.utc))
    db.commit()

    audit("invitations_revoked", room_id=room.id, actor_id=current_user.id, count=revoked)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{room_id}/invitations", response_model=InvitationStatusResponse)
def get_invitation_status(
    room_id: str,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> InvitationStatusResponse:
    room = _find_room(db, room_id)
    require_room_host(db, room, current_user)

    response.headers["Cache-Control"] = "no-store"
    latest = _current_invitation(db, room.id)
    expires_at = _as_utc(latest.expires_at) if latest else None
    revoked_at = _as_utc(latest.revoked_at) if latest and latest.revoked_at else None
    active = (
        room.active
        and revoked_at is None
        and expires_at is not None
        and expires_at > datetime.now(timezone.utc)
    )
    return InvitationStatusResponse(
        room_id=room.id,
        room_active=room.active,
        active=active,
        invitation_id=latest.id if latest else None,
        expires_at=expires_at,
        revoked_at=revoked_at,
        retrievable=bool(
            active and latest is not None and _invitation_token_matches(latest)
        ),
    )


@router.get("/{room_id}/invitations/current", response_model=InvitationResponse)
def get_current_invitation(
    room_id: str,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> InvitationResponse:
    """Return the active host invitation so reloads and host tabs reuse it.

    The credential is reconstructed from its random identifier, expiry and an
    HMAC under the server key; only its hash is stored. Copying or reopening
    never rotates it. Regeneration/revocation explicitly invalidates it.
    """
    room = _find_room(db, room_id)
    require_room_host(db, room, current_user)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"

    latest = _current_invitation(db, room.id)
    now = datetime.now(timezone.utc)
    active = (
        room.active
        and latest is not None
        and latest.revoked_at is None
        and _as_utc(latest.expires_at) > now
    )
    if not active:
        raise HTTPException(
            status_code=409,
            detail="There is no active invitation link. Create a new link.",
        )
    token = _invitation_token_matches(latest)
    if token is None:
        raise HTTPException(
            status_code=409,
            detail=(
                "This link was issued by an earlier version and cannot be shown "
                "again. Replace it to create a reusable link."
            ),
        )
    return InvitationResponse(
        token=token,
        invitation_id=latest.id,
        room_id=room.id,
        expires_at=_as_utc(latest.expires_at),
    )


@router.get("/{room_id}/members", response_model=list[RoomMemberResponse])
def list_room_members(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RoomMemberResponse]:
    room = _find_room(db, room_id)
    member = get_room_member(db, room.id, current_user.id)
    if member is None:
        # Same response as an absent room: the roster must not confirm existence.
        raise _room_not_found()
    if member.admission_status != "ADMITTED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Waiting for the host to admit you to this room.",
        )
    return [
        _to_member_response(member_row, viewer_is_host=member.user_id == room.owner_id)
        for member_row in room.members
    ]


@router.post("/{room_id}/members/{user_id}/deny", status_code=status.HTTP_204_NO_CONTENT)
async def deny_room_member(
    room_id: str,
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Refuse a waiting participant and close their waiting-room socket."""
    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not in this room or its waiting room.",
        )
    if target.admission_status == "ADMITTED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use removal to eject an admitted participant.",
        )

    # Persist the decision *before* deleting the member row, so there is no
    # window in which the student can slip a join request through.
    existing_denial = db.scalar(
        select(RoomJoinDenial).where(
            RoomJoinDenial.room_id == room.id,
            RoomJoinDenial.user_id == user_id,
        )
    )
    if existing_denial is None:
        db.add(
            RoomJoinDenial(
                room_id=room.id,
                user_id=user_id,
                denied_by=current_user.id,
            )
        )

    db.delete(target)
    db.commit()

    audit("member_denied", room_id=room.id, actor_id=current_user.id, target_id=user_id)
    await room_manager.send_to_waiting_user(
        room.id,
        user_id,
        {
            "type": "ADMISSION_DECISION",
            "roomId": room.room_code,
            "senderId": current_user.id,
            "payload": {"status": "DENIED"},
        },
        close_after=True,
    )
    await room_manager.broadcast_to_room(
        room.id,
        {
            "type": "USER_PRESENCE",
            "roomId": room.room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": room_manager.get_online_user_ids(room.id),
                "refreshMembers": True,
            },
        },
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{room_id}/members/{user_id}/admit", response_model=RoomMemberResponse)
async def admit_room_member(
    room_id: str,
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomMemberResponse:
    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)
    expired_waiting = _prune_stale_waiting(db, room)
    for expired_user_id in expired_waiting:
        await _notify_waiting_expired(room.id, room.room_code, expired_user_id)
    if user_id in expired_waiting:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail=(
                "That waiting-room request has expired. Ask the participant to join again."
            ),
        )

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not in this room or its waiting room.",
        )

    if target.admission_status != "ADMITTED":
        if _admitted_count(room) >= limits.ROOM_MAX_ADMITTED_MEMBERS:
            raise _room_full_error()
        # Re-checked here, not only on the way in: the host may have tightened
        # the rule while this person was waiting, and a stale waiting-room row
        # must not become a way around the policy.
        account = db.get(User, user_id)
        if account is not None:
            room_policy.require_room_policy(room, account)
        target.admission_status = "ADMITTED"
        db.commit()
        audit(
            "member_admitted",
            room_id=room.id,
            actor_id=current_user.id,
            target_id=user_id,
        )

    hydrated = _find_room(db, room.id)
    updated = next(m for m in hydrated.members if m.user_id == user_id)

    await room_manager.send_to_waiting_user(
        hydrated.id,
        user_id,
        {
            "type": "ADMISSION_DECISION",
            "roomId": hydrated.room_code,
            "senderId": current_user.id,
            "payload": {"status": "ADMITTED"},
        },
        close_after=True,
    )
    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "USER_PRESENCE",
            "roomId": hydrated.room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": room_manager.get_online_user_ids(hydrated.id),
                "refreshMembers": True,
            },
        },
    )
    return _to_member_response(updated, viewer_is_host=True)


@router.post("/{room_id}/waiting/admit-all", response_model=RoomResponse)
async def admit_all_waiting_members(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)
    expired_waiting = _prune_stale_waiting(db, room)
    for expired_user_id in expired_waiting:
        await _notify_waiting_expired(room.id, room.room_code, expired_user_id)

    admitted_ids: list[str] = []
    skipped: list[str] = []
    capacity_skipped = 0
    free_slots = max(0, limits.ROOM_MAX_ADMITTED_MEMBERS - _admitted_count(room))
    for member in room.members:
        if member.admission_status == "ADMITTED":
            continue
        account = member.user or db.get(User, member.user_id)
        if account is not None and room_policy.policy_denial_reason(room, account):
            # Left in the waiting room rather than silently admitted: the host
            # sees the refusal on the roster and can decide what to do.
            skipped.append(member.user_id)
            continue
        if free_slots <= 0:
            capacity_skipped += 1
            continue
        member.admission_status = "ADMITTED"
        free_slots -= 1
        admitted_ids.append(member.user_id)

    if admitted_ids:
        db.commit()
        audit(
            "members_admitted_all",
            room_id=room.id,
            actor_id=current_user.id,
            count=len(admitted_ids),
            skipped_by_policy=len(skipped),
            skipped_by_capacity=capacity_skipped,
        )

    hydrated = _find_room(db, room.id)
    for uid in admitted_ids:
        await room_manager.send_to_waiting_user(
            hydrated.id,
            uid,
            {
                "type": "ADMISSION_DECISION",
                "roomId": hydrated.room_code,
                "senderId": current_user.id,
                "payload": {"status": "ADMITTED"},
            },
            close_after=True,
        )

    if admitted_ids:
        await room_manager.broadcast_to_room(
            hydrated.id,
            {
                "type": "USER_PRESENCE",
                "roomId": hydrated.room_code,
                "senderId": "server",
                "payload": {
                    "onlineUserIds": room_manager.get_online_user_ids(hydrated.id),
                    "refreshMembers": True,
                },
            },
        )
    return _to_room_response(hydrated)


@router.patch(
    "/{room_id}/members/{user_id}/permissions",
    response_model=RoomMemberResponse,
)
async def update_member_permissions(
    room_id: str,
    user_id: str,
    payload: PermissionUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomMemberResponse:
    room = _find_room(db, room_id)
    require_room_host(db, room, current_user)

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not a member of this room.",
        )

    if target.user_id == room.owner_id and payload.can_write is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot revoke write access from the room host.",
        )

    # Same guard for highlighting. Without it a host could revoke their own
    # highlight and, now that nothing short-circuits on a role, lose the laser in
    # the room they own.
    if target.user_id == room.owner_id and payload.can_highlight is False:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot revoke highlight access from the room host.",
        )

    if payload.can_write is not None:
        target.can_write = payload.can_write
    if payload.can_highlight is not None:
        target.can_highlight = payload.can_highlight

    db.commit()
    hydrated = _find_room(db, room.id)
    updated = next(m for m in hydrated.members if m.user_id == user_id)

    audit(
        "permissions_changed",
        room_id=room.id,
        actor_id=current_user.id,
        target_id=user_id,
        can_write=updated.can_write,
        can_highlight=updated.can_highlight,
    )

    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "PERMISSION_CHANGED",
            "roomId": hydrated.room_code,
            "senderId": current_user.id,
            "payload": {
                "userId": updated.user_id,
                "canWrite": updated.can_write,
                "canHighlight": updated.can_highlight,
                "revokeAll": False,
            },
        },
    )

    # Any permission change answers a pending request, whether or not the teacher
    # arrived there from the request card. Clearing it here keeps the queue from
    # showing a student who has already been dealt with.
    if room_manager.clear_hand(hydrated.id, user_id):
        await room_manager.broadcast_hand_state(
            hydrated.id, hydrated.room_code, actor_id="server"
        )

    return _to_member_response(updated, viewer_is_host=True)


@router.post("/{room_id}/permissions/revoke-all", response_model=RoomResponse)
async def revoke_all_participant_write(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """Turn off board editing for every participant in this room.

    The host's own membership is skipped explicitly. It used to be skipped only
    by accident - the loop filtered on ``role == "STUDENT"``, and the owner's row
    happened to say "EDUCATOR". With role-neutral accounts that filter would
    either do nothing or lock the host out, so ownership is now the condition.
    """
    room = _find_room(db, room_id)
    require_room_host(db, room, current_user)

    for member in room.members:
        if member.user_id != room.owner_id and member.can_write:
            member.can_write = False

    db.commit()
    hydrated = _find_room(db, room.id)

    audit("write_revoked_all", room_id=room.id, actor_id=current_user.id)

    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "PERMISSION_CHANGED",
            "roomId": hydrated.room_code,
            "senderId": current_user.id,
            "payload": {
                "userId": None,
                "canWrite": False,
                "canHighlight": None,
                "revokeAll": True,
            },
        },
    )
    return _to_room_response(hydrated)


@router.delete(
    "/{room_id}/members/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_room_member(
    room_id: str,
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    room = _find_room(db, room_id)
    is_self = current_user.id == user_id
    if not is_self:
        require_room_host(db, room, current_user)

    if user_id == room.owner_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The classroom owner cannot be removed from their room.",
        )

    target = get_room_member(db, room.id, user_id)
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User is not a member of this room.",
        )

    target_name = target.user.name if target.user else "Participant"
    db.delete(target)
    db.commit()

    audit(
        "member_removed",
        room_id=room.id,
        actor_id=current_user.id,
        target_id=user_id,
        self_removal=is_self,
    )

    had_highlights = room_manager.clear_user_highlights(room.id, user_id)
    if had_highlights:
        await room_manager.broadcast_to_room(
            room.id,
            {
                "type": "HIGHLIGHT_UPDATE",
                "roomId": room.room_code,
                "senderId": user_id,
                "payload": {
                    "userId": user_id,
                    "userName": target_name,
                    "strokes": [],
                },
            },
        )

    # A removed student's request dies with their membership.
    if room_manager.clear_hand(room.id, user_id):
        await room_manager.broadcast_hand_state(
            room.id, room.room_code, actor_id="server"
        )

    if not is_self:
        await room_manager.remove_user_connections(
            room.id,
            user_id,
            {
                "type": "MEMBER_REMOVED",
                "roomId": room.room_code,
                "senderId": current_user.id,
                "payload": {
                    "userId": user_id,
                    "removedBy": current_user.name,
                },
            },
        )

    await room_manager.broadcast_to_room(
        room.id,
        {
            "type": "USER_PRESENCE",
            "roomId": room.room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": room_manager.get_online_user_ids(room.id),
                "refreshMembers": True,
            },
        },
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_room(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Remove an ended classroom for good.

    Only the owner may delete, and only once the session has ended: deleting a
    live room would disconnect a class mid-lesson. Denials have no relationship
    back to the room, so they are removed explicitly rather than relying on the
    database's cascade behaviour.
    """
    room = _find_room(db, room_id)
    require_room_host(db, room, current_user)

    if room.active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="End the session before deleting this room.",
        )

    db.execute(delete(RoomJoinDenial).where(RoomJoinDenial.room_id == room.id))
    db.delete(room)
    db.commit()

    room_manager.clear_room(room.id)
    audit("room_deleted", room_id=room.id, actor_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{room_id}/end", response_model=RoomResponse)
async def end_room_meeting(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """End the session (legacy one-shot form).

    Kept for existing clients: marks the room ENDED, notifies and closes every
    socket with the same bounded teardown the staged flow uses. New clients
    should drive ``/end/prepare`` -> final save -> ``/end/confirm`` so the last
    board revision is durable before the room closes.
    """
    room = _find_room(db, room_id)
    require_room_host(db, room, current_user)
    room.status = lifecycle.ENDED
    room.active = False
    db.commit()

    hydrated = _find_room(db, room.id)
    room_manager.mark_room_closed(hydrated.id, lifecycle.ENDED)
    audit("meeting_ended", room_id=room.id, actor_id=current_user.id)

    ended_message = {
        "type": "MEETING_ENDED",
        "roomId": hydrated.room_code,
        "senderId": current_user.id,
        "payload": {
            "endedBy": current_user.name,
        },
    }
    # One bounded teardown path for admitted and waiting sockets; the slow
    # consumer bound keeps one stalled socket from holding the room open.
    await room_manager.close_room(hydrated.id, ended_message)
    return _to_room_response(hydrated)


@router.post("/{room_id}/end/prepare", response_model=RoomResponse)
async def prepare_end_room(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """Freeze the room: every mutation surface refuses new work from now on.

    The host client then settles pending saves/uploads against the frozen room,
    and either confirms the end or cancels it. An ENDING room can be re-prepared
    (a retry after a failed final save), which is why this endpoint is
    idempotent; only ENDED refuses, because that state is terminal.
    """
    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)
    if lifecycle.room_status(room) == lifecycle.ENDED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDED", "message": "This session has ended."},
        )

    room.status = lifecycle.ENDING
    db.commit()
    room_manager.mark_room_closed(room.id, lifecycle.ENDING)

    hydrated = _find_room(db, room.id)
    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "MEETING_ENDING",
            "roomId": hydrated.room_code,
            "senderId": "server",
            "payload": {"endedBy": current_user.name},
        },
    )
    audit("meeting_end_prepared", room_id=room.id, actor_id=current_user.id)
    return _to_room_response(hydrated)


@router.post("/{room_id}/end/cancel", response_model=RoomResponse)
async def cancel_end_room(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """Undo a prepared end: the room returns to ACTIVE and accepts work again."""
    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)
    if lifecycle.room_status(room) == lifecycle.ENDED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDED", "message": "This session has ended."},
        )

    room.status = lifecycle.ACTIVE
    db.commit()
    room_manager.reopen_room(room.id)

    hydrated = _find_room(db, room.id)
    await room_manager.broadcast_to_room(
        hydrated.id,
        {
            "type": "MEETING_END_CANCELLED",
            "roomId": hydrated.room_code,
            "senderId": "server",
            "payload": {},
        },
    )
    audit("meeting_end_cancelled", room_id=room.id, actor_id=current_user.id)
    return _to_room_response(hydrated)


@router.post("/{room_id}/end/confirm", response_model=RoomResponse)
async def confirm_end_room(
    room_id: str,
    payload: EndRoomRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RoomResponse:
    """Close an ENDING room permanently after its final state is settled.

    Deliberately host-only and *not* guarded by ``room_is_writable``: this is the
    one call that must succeed after the final save, exactly so an ending room
    can always be closed even though everything else refuses work.

    Contract:
    - ``final_lesson`` is saved here, in the same request that closes the room,
      with the normal revision guard and attachment-completeness check. A
      conflict or missing attachment leaves the room ENDING (not ENDED) so the
      host can retry or cancel; nothing is lost.
    - ``discard_unsaved`` is the explicit destructive path. Without either, a
      room with a durable lesson or any live work is refused with UNSAVED_WORK.
    - An ENDED room answers idempotently, which makes a retry after a dropped
      response safe.
    """
    from app.lessons import files as lesson_files
    from app.lessons import service as lesson_service

    room = _lock_room(db, room_id)
    require_room_host(db, room, current_user)

    ended_message = {
        "type": "MEETING_ENDED",
        "roomId": room.room_code,
        "senderId": current_user.id,
        "payload": {"endedBy": current_user.name},
    }

    state = lifecycle.room_status(room)
    if state == lifecycle.ENDED:
        room_manager.mark_room_closed(room.id, lifecycle.ENDED)
        await room_manager.close_room(room.id, ended_message)
        return _to_room_response(room)

    if state == lifecycle.ACTIVE:
        room.status = lifecycle.ENDING
        db.commit()
        room_manager.mark_room_closed(room.id, lifecycle.ENDING)
        room = _find_room(db, room.id)

    final_lesson = payload.final_lesson if payload is not None else None
    discard = bool(payload.discard_unsaved) if payload is not None else False

    if final_lesson is not None:
        items = [item.model_dump() for item in final_lesson.elements]
        referenced = lesson_files.referenced_file_ids(items)
        existing = lesson_service.load_lesson(db, room.id)
        if existing is not None:
            missing = lesson_files.missing_file_ids(db, existing.id, referenced)
        else:
            missing = sorted(referenced)
        if missing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "MISSING_ATTACHMENTS",
                    "message": "Some images on the board have no stored bytes yet.",
                    "missing_file_ids": missing,
                },
            )
        saved = lesson_service.save_lesson(
            db, room, current_user.id, final_lesson, default_title=room.name
        )
        missing_after = list(getattr(saved, "missing_file_ids", []) or [])
        if missing_after:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "MISSING_ATTACHMENTS",
                    "message": "Some images on the board have no stored bytes yet.",
                    "missing_file_ids": missing_after,
                },
            )
        audit(
            "lesson_saved",
            room_id=room.id,
            actor_id=current_user.id,
            revision=saved.revision,
        )
    elif not discard:
        existing = lesson_service.load_lesson(db, room.id)
        if existing is not None or room_manager.has_live_work(room.id):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "UNSAVED_WORK",
                    "message": (
                        "Send the final lesson or explicitly confirm discarding "
                        "unsaved work before ending the session."
                    ),
                },
            )

    room = _lock_room(db, room.id)
    if lifecycle.room_status(room) == lifecycle.ENDED:
        return _to_room_response(room)
    room.status = lifecycle.ENDED
    room.active = False
    db.commit()

    hydrated = _find_room(db, room.id)
    room_manager.mark_room_closed(hydrated.id, lifecycle.ENDED)
    audit("meeting_ended", room_id=hydrated.id, actor_id=current_user.id)

    await room_manager.close_room(hydrated.id, ended_message)
    return _to_room_response(hydrated)
