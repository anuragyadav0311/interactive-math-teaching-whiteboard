from datetime import datetime, timedelta, timezone
from functools import lru_cache
import hashlib
import hmac
import os
import secrets

import jwt

from app.core.config import settings


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
    )
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
    except ValueError:
        return False
    candidate = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
    )
    return hmac.compare_digest(candidate, expected)


@lru_cache(maxsize=1)
def _dummy_password_hash() -> str:
    """A throwaway hash used only to equalise work for unknown-account logins."""
    return hash_password(secrets.token_urlsafe(32))


def verify_password_with_timing_parity(password: str, stored_hash: str | None) -> bool:
    """Verify a password, or burn an equivalent derivation when no account exists.

    Always performs exactly one scrypt derivation, so that "no such email" and
    "wrong password" do not differ by a full hash computation.
    """
    if stored_hash is None:
        verify_password(password, _dummy_password_hash())
        return False
    return verify_password(password, stored_hash)


def create_access_token(user_id: str, token_version: int = 0) -> str:
    """Mint a bearer token.

    The token names the account and the version it was issued at, nothing more.
    It deliberately carries no role: authority is resolved per room on every
    request, so a stale token cannot encode a privilege that has since changed.
    """
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "ver": token_version,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.jwt_expire_minutes)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict:
    return jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=[settings.jwt_algorithm],
    )
