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
from sqlalchemy.orm import Session

from app.database.models import EmailVerificationToken, User

# 32 bytes of entropy, URL-safe so the link survives mail clients and copy-paste.
TOKEN_BYTES = 32

ConsumeStatus = Literal["verified", "invalid", "expired", "already_verified"]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime) -> datetime:
    """SQLite hands back naive datetimes; compare them in one timezone."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.strip().encode("utf-8")).hexdigest()


def issue_token(
    db: Session,
    user: User,
    *,
    ttl_hours: int,
) -> tuple[str, EmailVerificationToken]:
    """Mint a new token for ``user``, invalidating any previous one.

    Returns the plaintext token — the only moment it exists outside the caller's
    message. It is never logged, stored, or returned in an API response.
    """
    # Supersede first. Deleting rather than flagging keeps "the newest link wins"
    # true in the data itself, with no reader that has to filter old rows.
    db.execute(
        delete(EmailVerificationToken).where(EmailVerificationToken.user_id == user.id)
    )

    token = secrets.token_urlsafe(TOKEN_BYTES)
    row = EmailVerificationToken(
        user_id=user.id,
        email=user.email,
        token_hash=hash_token(token),
        expires_at=_now() + timedelta(hours=ttl_hours),
    )
    db.add(row)
    db.commit()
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
            EmailVerificationToken.token_hash == hash_token(candidate)
        )
    )
    if row is None or row.consumed_at is not None:
        return ConsumeResult(status="invalid")

    now = _now()
    if _as_utc(row.expires_at) <= now:
        return ConsumeResult(status="expired")

    # Claim it atomically. Two tabs opening the same link must not both succeed,
    # and the loser must not be told the token was fine.
    claimed = db.execute(
        update(EmailVerificationToken)
        .where(
            EmailVerificationToken.id == row.id,
            EmailVerificationToken.consumed_at.is_(None),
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
