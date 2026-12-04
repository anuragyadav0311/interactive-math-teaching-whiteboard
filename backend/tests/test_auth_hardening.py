"""Regression tests for the Batch 2.1 authentication/authorization hardening."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import secrets

from fastapi import HTTPException
from fastapi.testclient import TestClient
import jwt
import pytest
from sqlalchemy.orm import sessionmaker
from starlette.websockets import WebSocketDisconnect

from app.core.config import (
    MIN_JWT_SECRET_LENGTH,
    REJECTED_LEGACY_SECRETS,
    ConfigurationError,
    load_settings,
    settings,
)
from app.database.models import Room, RoomMember, User
from app.database.session import Base, build_engine
from app.permissions.service import can_member_write, get_room_member, require_room_host

from api_helpers import join_with_invite, register_account
from ws_helpers import issue_ticket, room_socket

PASSWORD = "StrongPassword123!"


def _register(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str = "EDUCATOR",
) -> dict:
    # Registration always yields a STUDENT; teachers go through provisioning.
    return register_account(client, name=name, email=email, role=role, password=PASSWORD)


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# Configuration: fail closed on a missing, weak, or previously published secret
# ---------------------------------------------------------------------------


def test_startup_fails_when_jwt_secret_is_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    with pytest.raises(ConfigurationError) as exc:
        load_settings()
    assert "JWT_SECRET_KEY" in str(exc.value)


def test_startup_fails_when_jwt_secret_is_blank(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "   ")
    with pytest.raises(ConfigurationError):
        load_settings()


def test_startup_fails_when_jwt_secret_is_too_short(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", "a" * (MIN_JWT_SECRET_LENGTH - 1))
    with pytest.raises(ConfigurationError) as exc:
        load_settings()
    assert str(MIN_JWT_SECRET_LENGTH) in str(exc.value)


@pytest.mark.parametrize("legacy_secret", sorted(REJECTED_LEGACY_SECRETS))
def test_startup_rejects_previously_published_default_secrets(
    monkeypatch: pytest.MonkeyPatch, legacy_secret: str
) -> None:
    monkeypatch.setenv("JWT_SECRET_KEY", legacy_secret)
    with pytest.raises(ConfigurationError):
        load_settings()


def test_startup_accepts_a_long_random_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    generated = secrets.token_urlsafe(48)
    monkeypatch.setenv("JWT_SECRET_KEY", generated)
    assert load_settings().jwt_secret_key == generated


def test_runtime_test_secret_is_not_a_published_default() -> None:
    assert settings.jwt_secret_key not in REJECTED_LEGACY_SECRETS
    assert len(settings.jwt_secret_key) >= MIN_JWT_SECRET_LENGTH


# ---------------------------------------------------------------------------
# Token forgery with the old published fallback
# ---------------------------------------------------------------------------


def test_token_signed_with_published_default_is_rejected(client: TestClient) -> None:
    account = _register(client, name="Forgery Target", email="forgery@mathclass.edu")
    now = datetime.now(timezone.utc)

    for legacy_secret in sorted(REJECTED_LEGACY_SECRETS):
        forged = jwt.encode(
            {
                "sub": account["user"]["id"],
                "role": "EDUCATOR",
                "ver": 0,
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(hours=1)).timestamp()),
            },
            legacy_secret,
            algorithm="HS256",
        )
        res = client.get("/auth/me", headers=_auth(forged))
        assert res.status_code == 401, "forged token must not authenticate"


# ---------------------------------------------------------------------------
# Token lifetime
# ---------------------------------------------------------------------------


def test_expired_token_is_rejected(client: TestClient) -> None:
    account = _register(client, name="Expiry", email="expiry@mathclass.edu")
    expired_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    token = jwt.encode(
        {
            "sub": account["user"]["id"],
            "role": "STUDENT",
            "ver": 0,
            "iat": int((expired_at - timedelta(hours=1)).timestamp()),
            "exp": int(expired_at.timestamp()),
        },
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )
    assert client.get("/auth/me", headers=_auth(token)).status_code == 401


# ---------------------------------------------------------------------------
# Logout / session revocation
# ---------------------------------------------------------------------------


def test_logout_invalidates_http_session(client: TestClient) -> None:
    account = _register(client, name="Leaver", email="leaver@mathclass.edu")
    token = account["access_token"]

    assert client.get("/auth/me", headers=_auth(token)).status_code == 200
    assert client.post("/auth/logout", headers=_auth(token)).status_code == 200
    assert client.get("/auth/me", headers=_auth(token)).status_code == 401


def test_relogin_after_logout_issues_a_working_token(client: TestClient) -> None:
    email = "returning@mathclass.edu"
    _register(client, name="Returning", email=email)
    first = client.post("/auth/login", json={"email": email, "password": PASSWORD}).json()
    assert client.post("/auth/logout", headers=_auth(first["access_token"])).status_code == 200

    second = client.post("/auth/login", json={"email": email, "password": PASSWORD})
    assert second.status_code == 200
    assert client.get("/auth/me", headers=_auth(second.json()["access_token"])).status_code == 200


def test_logout_invalidates_websocket_session(client: TestClient) -> None:
    owner = _register(client, name="WS Owner", email="ws_owner@mathclass.edu")
    token = owner["access_token"]
    room = client.post(
        "/rooms",
        json={"name": "WS Logout Room", "subject": "Calculus"},
        headers=_auth(token),
    ).json()
    room_code = room["room_code"]

    with room_socket(client, room_code, token) as ws:
        assert ws.receive_json()["type"] == "BOARD_SNAPSHOT"

    # A ticket handed out before logout must not survive it.
    stale_ticket = issue_ticket(client, token)

    assert client.post("/auth/logout", headers=_auth(token)).status_code == 200

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": stale_ticket})
            ws.receive_json()

    # A revoked token also cannot mint a new ticket.
    assert client.post("/auth/ws-ticket", headers=_auth(token)).status_code == 401


# ---------------------------------------------------------------------------
# Login failure responses
# ---------------------------------------------------------------------------


def test_unknown_user_and_wrong_password_are_indistinguishable(client: TestClient) -> None:
    email = "known@mathclass.edu"
    _register(client, name="Known", email=email)

    wrong_password = client.post(
        "/auth/login", json={"email": email, "password": "DefinitelyWrong123!"}
    )
    unknown_user = client.post(
        "/auth/login", json={"email": "nobody@mathclass.edu", "password": "DefinitelyWrong123!"}
    )

    assert wrong_password.status_code == 401
    assert unknown_user.status_code == 401
    assert wrong_password.json() == unknown_user.json()


# ---------------------------------------------------------------------------
# Ownership-based host authorization
# ---------------------------------------------------------------------------


def test_non_owner_with_educator_role_cannot_act_as_host(tmp_path: Path) -> None:
    """A member row claiming EDUCATOR must not confer host powers.

    The legacy ``role`` label is still written here on purpose: accounts are
    role-neutral now, so the only thing that may grant host authority is
    ``Room.owner_id``. Both rows say "EDUCATOR" and the impostor is still refused.
    """
    engine = build_engine(f"sqlite:///{tmp_path / 'authz.db'}")
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, expire_on_commit=False)

    with TestingSessionLocal() as db:
        owner = User(name="Owner", email="owner@authz.edu", password_hash="x", role="EDUCATOR")
        impostor = User(
            name="Impostor", email="impostor@authz.edu", password_hash="x", role="EDUCATOR"
        )
        db.add_all([owner, impostor])
        db.flush()

        room = Room(
            room_code="MATH-9001",
            name="Authz Room",
            subject="Mathematics",
            owner_id=owner.id,
        )
        db.add(room)
        db.flush()

        db.add_all(
            [
                RoomMember(
                    room_id=room.id,
                    user_id=impostor.id,
                    role="EDUCATOR",
                    admission_status="ADMITTED",
                    can_write=True,
                ),
                RoomMember(
                    room_id=room.id,
                    user_id=owner.id,
                    role="EDUCATOR",
                    admission_status="ADMITTED",
                    can_write=True,
                ),
            ]
        )
        db.commit()

        with pytest.raises(HTTPException) as exc:
            require_room_host(db, room, impostor)
        assert exc.value.status_code == 403

        assert require_room_host(db, room, owner).user_id == owner.id

        # The same label must not buy board access either: write authority comes
        # from ownership or an explicit grant, never from the legacy column.
        impostor_member = get_room_member(db, room.id, impostor.id)
        assert impostor_member is not None
        assert can_member_write(room, impostor_member) is True  # can_write=True was granted
        impostor_member.can_write = False
        assert can_member_write(room, impostor_member) is False

        owner_member = get_room_member(db, room.id, owner.id)
        assert owner_member is not None
        owner_member.can_write = False
        # The host keeps write access in their own room even with the flag off.
        assert can_member_write(room, owner_member) is True

    engine.dispose()


def test_non_owner_cannot_admit_members_over_http(client: TestClient) -> None:
    owner = _register(client, name="Owner Two", email="owner2@mathclass.edu")
    student = _register(client, name="Student Two", email="student2@mathclass.edu", role="STUDENT")

    room = client.post(
        "/rooms",
        json={"name": "Admit Guard Room", "subject": "Mathematics"},
        headers=_auth(owner["access_token"]),
    ).json()
    room_code = room["room_code"]

    join_with_invite(client, room_code, owner["access_token"], student["access_token"])

    res = client.post(
        f"/rooms/{room_code}/members/{student['user']['id']}/admit",
        headers=_auth(student["access_token"]),
    )
    assert res.status_code == 403
