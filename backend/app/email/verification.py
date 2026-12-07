"""Issuing and consuming email-verification tokens.

The rules that make this safe are all enforced here rather than in the router:

- 32 random bytes from :mod:`secrets`, stored only as a SHA-256 hash.
- One live token per account: issuing a new one deletes the previous, so a link
  forwarded by mistake stops working the moment the owner asks for another.
- A hard expiry, checked on read.
- Single use, claimed with a conditional ``UPDATE`` so two concurrent requests
  cannot both consume the same token.
- The token is bound to the address it was issued for, so it cannot verify a
  different address if the account's email ever changes.

Verification proves *control of a mailbox*. It does not prove enrolment, identity
or affiliation, and nothing in this module should be described as if it does.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import secrets
from typing import Literal
from urllib.parse import quote

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.models import EmailVerificationToken, User

# 32 bytes of entropy, URL-safe so the link survives mail clients and copy-paste.
TOKEN_BYTES = 32

ConsumeStatus = Literal["verified", "invalid", "expired", "already_verified"]
TokenStatus = Literal["pending", "active"]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime) -> datetime:
    """SQLite hands back naive datetimes; compare them in one timezone."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.strip().encode("utf-8")).hexdigest()


def stage_token(
    db: Session,
    user: User,
    *,
    ttl_hours: int,
) -> tuple[str, EmailVerificationToken]:
    """Mint a token that is not yet usable, and return its plaintext.

    The token is written before the message is sent, because the link has to
    contain it. It is written as ``pending`` so that the link is inert until the
    relay has accepted the message: if delivery fails, the previous link is still
    the only live one and the account is not stranded.

    This is the whole reason the lifecycle has two steps. A database transaction
    and an SMTP conversation cannot be made atomic, so the only question is which
    side of the boundary to fail on. Failing on "old link survives, new link
    never worked" costs the user one retry; failing the other way — deleting the
    working link before discovering the relay is down — costs them the account
    until the relay recovers.
    """
    token = secrets.token_urlsafe(TOKEN_BYTES)
    row = EmailVerificationToken(
        user_id=user.id,
        email=user.email,
        token_hash=hash_token(token),
        expires_at=_now() + timedelta(hours=ttl_hours),
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return token, row


def activate_token(db: Session, token_id: str) -> bool:
    """Promote a delivered token to the account's one live link.

    Superseding and promotion happen in a single transaction so there is no
    instant at which the account has two live links or none. A partial unique
    index on ``(user_id) WHERE status = 'active'`` is what actually enforces the
    invariant under concurrency; this loop is how a loser of that race resolves
    itself — it retries once and supersedes the winner, so the last activation to
    commit wins and exactly one link remains live.
    """
    for _ in range(2):
        try:
            row = db.get(EmailVerificationToken, token_id)
            if row is None or row.status != "pending":
                # Discarded or consumed while we were waiting on the relay.
                db.rollback()
                return False
            db.execute(
                delete(EmailVerificationToken).where(
                    EmailVerificationToken.user_id == row.user_id,
                    EmailVerificationToken.status == "active",
                )
            )
            row.status = "active"
            db.commit()
            return True
        except IntegrityError:
            # Another activation committed first. Roll back and supersede it.
            db.rollback()
    return False


def discard_token(db: Session, token_id: str) -> None:
    """Delete a staged token whose message never went out.

    Only a ``pending`` row is removed: if it was activated or consumed in the
    meantime, something else owns its fate and this must not delete it.
    """
    db.execute(
        delete(EmailVerificationToken).where(
            EmailVerificationToken.id == token_id,
            EmailVerificationToken.status == "pending",
        )
    )
    db.commit()


def issue_token(
    db: Session,
    user: User,
    *,
    ttl_hours: int,
) -> tuple[str, EmailVerificationToken]:
    """Mint an immediately usable token, superseding any previous one.

    For callers that are not sending mail — tests, and any future administrative
    path. The request endpoint uses :func:`stage_token` and :func:`activate_token`
    around the send instead, because it must not supersede a link it has not yet
    delivered.
    """
    token, row = stage_token(db, user, ttl_hours=ttl_hours)
    if not activate_token(db, row.id):
        raise RuntimeError("a freshly staged token could not be activated")
    db.refresh(row)
    return token, row


@dataclass(frozen=True)
class ConsumeResult:
    status: ConsumeStatus
    user_id: str | None = None


def consume_token(db: Session, token: str) -> ConsumeResult:
    """Redeem ``token`` once.

    ``invalid`` covers unknown, already-consumed and malformed tokens alike: a
    caller who does not hold the token learns nothing about whether one exists.
    ``expired`` is reported separately because the holder *did* have the link and
    needs to know to ask for another.
    """
    candidate = token.strip()
    if not candidate:
        return ConsumeResult(status="invalid")

    row = db.scalar(
        select(EmailVerificationToken).where(
            EmailVerificationToken.token_hash == hash_token(candidate),
            EmailVerificationToken.status == "active",
        )
    )
    if row is None or row.consumed_at is not None:
        return ConsumeResult(status="invalid")

    now = _now()
    if _as_utc(row.expires_at) <= now:
        return ConsumeResult(status="expired")

    # Claim it atomically. Two tabs opening the same link must not both succeed,
    # and the loser must not be told the token was fine. The status predicate is
    # part of the claim: a token superseded by a concurrent activation is no
    # longer a credential, even if it was live when it was read.
    claimed = db.execute(
        update(EmailVerificationToken)
        .where(
            EmailVerificationToken.id == row.id,
            EmailVerificationToken.consumed_at.is_(None),
            EmailVerificationToken.status == "active",
        )
        .values(consumed_at=now)
    )
    if claimed.rowcount != 1:
        db.rollback()
        return ConsumeResult(status="invalid")

    user = db.get(User, row.user_id)
    if user is None:
        db.rollback()
        return ConsumeResult(status="invalid")

    if user.email.strip().lower() != row.email.strip().lower():
        # The address changed after the mail went out. The link proves control of
        # the *old* mailbox, which says nothing about the current one.
        db.commit()
        return ConsumeResult(status="invalid", user_id=user.id)

    if user.email_verified_at is not None:
        db.commit()
        return ConsumeResult(status="already_verified", user_id=user.id)

    user.email_verified_at = now
    db.commit()
    return ConsumeResult(status="verified", user_id=user.id)


def build_verify_url(base_url: str, token: str) -> str:
    """The link that goes in the message.

    The token is URL-encoded: it is URL-safe base64, but ``quote`` costs nothing
    and removes any question about mail clients that mangle ``=`` or ``+``.
    """
    return f"{base_url.rstrip('/')}/verify-email?token={quote(token, safe='')}"
