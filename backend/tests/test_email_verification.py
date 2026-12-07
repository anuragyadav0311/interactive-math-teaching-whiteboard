"""Email ownership: issuing a link, redeeming it, and what it is worth.

The point of these tests is not that a boolean flips. It is that the whole path
is safe: the token is random, stored only as a hash, single-use, expiring, bound
to one address, superseded on re-issue, and never returned by the API. And that
none of it gates anything on its own - an unverified account still signs in and
still uses unrestricted rooms.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import logging
import re

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from api_helpers import auth_headers, create_room, register_account
from sqlalchemy.exc import IntegrityError

from app.database.models import EmailVerificationToken, User
from app.email import delivery as email_delivery
from app.email import verification as email_verification
from app.email.delivery import DeliveryConfig, EmailConfigurationError, load_delivery_config
from app.email.verification import issue_token

TOKEN_IN_LINK = re.compile(r"token=([A-Za-z0-9_\-]+)")


@pytest.fixture(autouse=True)
def _console_delivery():
    """Every test starts from the development delivery mode, and leaves it."""
    email_delivery.set_delivery_config(DeliveryConfig(mode="console"))
    yield
    email_delivery.set_delivery_config(None)


def _link_from_console(captured: str, email: str) -> str:
    """The link the console sender wrote, which is the development delivery path.

    Read from stdout, not from the log: the logging pipeline redacts ``token=``,
    so a link that reached the log would arrive as ``[REDACTED]``.
    """
    for block in captured.split("=== EMAIL (console delivery"):
        if email in block:
            match = TOKEN_IN_LINK.search(block)
            if match:
                return match.group(1)
    raise AssertionError(f"no verification link was written for {email}")


def _db_session(client: TestClient):
    factory = client.app.state.testing_session_factory
    assert factory is not None
    return factory()


def _mint_token(client: TestClient, email: str) -> str:
    """Mint a token straight from the service, for tests that are not about sending."""
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == email))
        assert user is not None
        token, _row = issue_token(db, user, ttl_hours=24)
        return token


def test_registration_creates_an_unverified_account_that_can_still_sign_in(
    client: TestClient,
) -> None:
    data = register_account(client, name="Unverified", email="unverified@mathclass.edu")
    assert data["user"]["email_verified"] is False
    assert data["user"]["email_verified_at"] is None

    # Verification is not a gate on the product. Signing in works, and so does
    # hosting a room.
    login = client.post(
        "/auth/login",
        json={"email": "unverified@mathclass.edu", "password": "StrongPassword123!"},
    )
    assert login.status_code == 200
    assert login.json()["user"]["email_verified"] is False

    room = create_room(client, data["access_token"], name="Unverified Room")
    assert room["join_domain_policy"] == "OPEN"


def test_requesting_a_link_delivers_a_single_use_token_that_verifies_the_account(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    data = register_account(client, name="Verifies", email="verifies@mathclass.edu")
    headers = auth_headers(data["access_token"])

    response = client.post("/auth/email/verification", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "sent"
    assert body["delivery"] == "console"
    assert body["expires_in"] == 24 * 3600

    token = _link_from_console(capsys.readouterr().out, "verifies@mathclass.edu")

    confirm = client.post("/auth/email/verify", json={"token": token}, headers=headers)
    assert confirm.status_code == 200
    assert confirm.json()["status"] == "verified"
    # The account is returned because the caller proved they are the account.
    assert confirm.json()["user"]["email_verified"] is True

    me = client.get("/auth/me", headers=headers).json()
    assert me["email_verified"] is True
    assert me["email_verified_at"] is not None


def test_a_verification_link_cannot_be_redeemed_twice(client: TestClient) -> None:
    data = register_account(client, name="Twice", email="twice@mathclass.edu")
    token = _mint_token(client, "twice@mathclass.edu")

    first = client.post("/auth/email/verify", json={"token": token})
    assert first.json()["status"] == "verified"

    second = client.post("/auth/email/verify", json={"token": token})
    # Single use: the second attempt is not told the token was ever good.
    assert second.json()["status"] == "invalid"

    # And the account is still verified - the failure did not undo it.
    assert client.get("/auth/me", headers=auth_headers(data["access_token"])).json()[
        "email_verified"
    ] is True


def test_a_new_request_supersedes_the_previous_link(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    data = register_account(client, name="Supersede", email="supersede@mathclass.edu")
    headers = auth_headers(data["access_token"])

    assert client.post("/auth/email/verification", headers=headers).status_code == 200
    first = _link_from_console(capsys.readouterr().out, "supersede@mathclass.edu")

    assert client.post("/auth/email/verification", headers=headers).status_code == 200
    second = _link_from_console(capsys.readouterr().out, "supersede@mathclass.edu")
    assert first != second

    # The forwarded link stops working the moment a new one is asked for.
    assert client.post("/auth/email/verify", json={"token": first}).json()["status"] == (
        "invalid"
    )
    assert client.post("/auth/email/verify", json={"token": second}).json()["status"] == (
        "verified"
    )


def test_an_expired_link_is_reported_as_expired_and_does_not_verify(
    client: TestClient,
) -> None:
    register_account(client, name="Expires", email="expires@mathclass.edu")
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "expires@mathclass.edu"))
        assert user is not None
        token, row = issue_token(db, user, ttl_hours=24)
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    response = client.post("/auth/email/verify", json={"token": token})
    # "Expired" is a different answer from "invalid": the holder did have a real
    # link, so the remedy is to ask for another one.
    assert response.json()["status"] == "expired"

    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "expires@mathclass.edu"))
        assert user is not None
        assert user.email_verified_at is None


def test_unknown_and_malformed_tokens_are_reported_generically(
    client: TestClient,
) -> None:
    for token in ["not-a-real-token", "x" * 64, "  "]:
        response = client.post("/auth/email/verify", json={"token": token})
        assert response.status_code == 200
        assert response.json() == {"status": "invalid", "user": None}


def test_only_a_hash_of_the_token_is_stored(client: TestClient) -> None:
    register_account(client, name="Hashed", email="hashed@mathclass.edu")
    token = _mint_token(client, "hashed@mathclass.edu")

    with _db_session(client) as db:
        rows = db.scalars(select(EmailVerificationToken)).all()
        assert len(rows) == 1
        stored = rows[0].token_hash
        # A database leak must not hand out working links.
        assert stored != token
        assert stored == hashlib.sha256(token.encode("utf-8")).hexdigest()
        assert len(stored) == 64


def test_the_response_never_contains_the_token(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    data = register_account(client, name="Quiet", email="quiet@mathclass.edu")
    caplog.set_level(logging.INFO)
    body = client.post(
        "/auth/email/verification", headers=auth_headers(data["access_token"])
    ).text
    token = _link_from_console(capsys.readouterr().out, "quiet@mathclass.edu")
    # The secret is not in the HTTP response...
    assert token not in body
    # ...and not in the audit trail either, which is the copy that outlives the
    # request.
    assert any(
        "email_verification_requested" in record.getMessage() for record in caplog.records
    )
    for record in caplog.records:
        assert token not in record.getMessage()


def test_verification_is_refused_when_delivery_is_disabled(client: TestClient) -> None:
    data = register_account(client, name="NoMail", email="nomail@mathclass.edu")
    email_delivery.set_delivery_config(DeliveryConfig(mode="disabled"))

    response = client.post(
        "/auth/email/verification", headers=auth_headers(data["access_token"])
    )
    # Refusing is honest. Pretending to send would be a lie the person cannot
    # detect until the link never arrives.
    assert response.status_code == 503
    assert "not available" in response.json()["detail"]

    # Nothing was minted, so there is no live link to leak.
    with _db_session(client) as db:
        assert db.scalars(select(EmailVerificationToken)).all() == []


def test_an_already_verified_account_is_not_sent_another_link(
    client: TestClient,
) -> None:
    data = register_account(client, name="Already", email="already@mathclass.edu")
    token = _mint_token(client, "already@mathclass.edu")
    assert client.post("/auth/email/verify", json={"token": token}).json()["status"] == (
        "verified"
    )

    response = client.post(
        "/auth/email/verification", headers=auth_headers(data["access_token"])
    )
    assert response.status_code == 200
    assert response.json()["status"] == "already_verified"
    assert response.json()["expires_in"] == 0


def test_a_link_does_not_verify_an_address_it_was_not_issued_for(
    client: TestClient,
) -> None:
    """The token is bound to the address the mail went to.

    Someone who changes their address after requesting a link controls the old
    mailbox, not the new one, so the link must not confirm the new address.
    """
    data = register_account(client, name="Moves", email="moves@mathclass.edu")
    token = _mint_token(client, "moves@mathclass.edu")

    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "moves@mathclass.edu"))
        assert user is not None
        user.email = "moved@elsewhere.edu"
        db.commit()

    response = client.post("/auth/email/verify", json={"token": token})
    assert response.json()["status"] == "invalid"

    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "moved@elsewhere.edu"))
        assert user is not None
        assert user.email_verified_at is None


def test_requesting_verification_is_rate_limited(client: TestClient) -> None:
    data = register_account(client, name="Noisy", email="noisy@mathclass.edu")
    headers = auth_headers(data["access_token"])

    statuses = [
        client.post("/auth/email/verification", headers=headers).status_code
        for _ in range(6)
    ]
    assert statuses[:5] == [200] * 5
    assert statuses[5] == 429


def test_console_delivery_is_refused_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A link printed to a log proves nothing, so production may not use it."""
    monkeypatch.setenv("EMAIL_DELIVERY_MODE", "console")
    with pytest.raises(EmailConfigurationError) as error:
        load_delivery_config("production")
    assert "console" in str(error.value)


def test_smtp_configuration_is_required_before_it_can_be_used(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("EMAIL_DELIVERY_MODE", "smtp")
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_FROM", raising=False)
    with pytest.raises(EmailConfigurationError) as error:
        load_delivery_config("production")
    assert "SMTP_HOST" in str(error.value)
    assert "SMTP_FROM" in str(error.value)


def test_both_tls_modes_at_once_is_a_configuration_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("EMAIL_DELIVERY_MODE", "smtp")
    monkeypatch.setenv("SMTP_HOST", "smtp.example.edu")
    monkeypatch.setenv("SMTP_FROM", "no-reply@example.edu")
    monkeypatch.setenv("SMTP_USE_TLS", "true")
    monkeypatch.setenv("SMTP_USE_STARTTLS", "true")
    with pytest.raises(EmailConfigurationError) as error:
        load_delivery_config("production")
    assert "mutually exclusive" in str(error.value)


def test_production_without_a_relay_degrades_to_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An unconfigured deployment still serves unrestricted rooms."""
    for name in ("EMAIL_DELIVERY_MODE", "SMTP_HOST", "SMTP_FROM"):
        monkeypatch.delenv(name, raising=False)
    assert load_delivery_config("production").mode == "disabled"
    assert load_delivery_config("development").mode == "console"


def test_a_failed_resend_leaves_the_previous_link_working(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A relay that refuses the second message must not burn the first link.

    The person asked for a second email because the first never arrived, or
    because they lost it. If the failed attempt supersedes the link that was
    already delivered, the account can no longer be verified at all until the
    relay recovers — the failure becomes destructive.
    """
    data = register_account(client, name="Resend", email="resend@mathclass.edu")
    headers = auth_headers(data["access_token"])

    assert client.post("/auth/email/verification", headers=headers).status_code == 200
    first = _link_from_console(capsys.readouterr().out, "resend@mathclass.edu")

    def refuse(**_: object) -> None:
        raise email_delivery.EmailDeliveryError("SMTPException")

    monkeypatch.setattr(email_delivery, "send_verification_email", refuse)
    failed = client.post("/auth/email/verification", headers=headers)
    assert failed.status_code == 503

    monkeypatch.undo()
    # The link that was actually delivered must still work.
    assert client.post("/auth/email/verify", json={"token": first}).json()["status"] == (
        "verified"
    )


# ---------------------------------------------------------------------------
# Token lifecycle: pending, active, superseded
# ---------------------------------------------------------------------------


def _active_tokens(client: TestClient, email: str) -> list[EmailVerificationToken]:
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == email))
        assert user is not None
        return list(
            db.scalars(
                select(EmailVerificationToken).where(
                    EmailVerificationToken.user_id == user.id,
                    EmailVerificationToken.status == "active",
                )
            )
        )


def test_a_staged_token_is_not_a_credential_until_it_is_delivered(
    client: TestClient,
) -> None:
    """The link has to exist before the message does; it must not work yet.

    This is the property that makes a failed resend harmless: the staged row is
    inert, so the only live link remains the one that was actually delivered.
    """
    register_account(client, name="Staged", email="staged@mathclass.edu")
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "staged@mathclass.edu"))
        assert user is not None
        token, row = email_verification.stage_token(db, user, ttl_hours=24)
        assert row.status == "pending"

    assert client.post("/auth/email/verify", json={"token": token}).json()["status"] == (
        "invalid"
    )


def test_a_failed_resend_leaves_exactly_one_live_link(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Not just "the old link works" — the staged row is gone, not lingering."""
    data = register_account(client, name="OneLive", email="onelive@mathclass.edu")
    headers = auth_headers(data["access_token"])
    assert client.post("/auth/email/verification", headers=headers).status_code == 200
    capsys.readouterr()

    monkeypatch.setattr(
        email_delivery, "send_verification_email",
        lambda **_: (_ for _ in ()).throw(email_delivery.EmailDeliveryError("SMTPException")),
    )
    assert client.post("/auth/email/verification", headers=headers).status_code == 503
    monkeypatch.undo()

    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "onelive@mathclass.edu"))
        assert user is not None
        rows = list(
            db.scalars(
                select(EmailVerificationToken).where(EmailVerificationToken.user_id == user.id)
            )
        )
    assert [row.status for row in rows] == ["active"]


def test_a_successful_resend_leaves_exactly_one_live_link(
    client: TestClient, capsys: pytest.CaptureFixture[str]
) -> None:
    data = register_account(client, name="Supersede2", email="supersede2@mathclass.edu")
    headers = auth_headers(data["access_token"])
    for _ in range(3):
        assert client.post("/auth/email/verification", headers=headers).status_code == 200
    capsys.readouterr()
    assert len(_active_tokens(client, "supersede2@mathclass.edu")) == 1


def test_the_database_refuses_a_second_live_link(client: TestClient) -> None:
    """The invariant is enforced by storage, not by the issuing code.

    Without this, two concurrent requests can both delete the previous row, both
    insert, and leave two links live — which is what the old delete-then-send
    code did under load.
    """
    register_account(client, name="TwoLive", email="twolive@mathclass.edu")
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "twolive@mathclass.edu"))
        assert user is not None
        email_verification.stage_token(db, user, ttl_hours=24)
        assert email_verification.activate_token(db, _first_pending_id(db, user.id))

        db.add(
            EmailVerificationToken(
                user_id=user.id, email=user.email, token_hash=hashlib.sha256(b"x").hexdigest(),
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

    assert len(_active_tokens(client, "twolive@mathclass.edu")) == 1


def _first_pending_id(db, user_id: str) -> str:
    row = db.scalar(
        select(EmailVerificationToken).where(
            EmailVerificationToken.user_id == user_id,
            EmailVerificationToken.status == "pending",
        )
    )
    assert row is not None
    return row.id


def test_redemption_while_a_resend_is_in_flight_still_verifies(
    client: TestClient,
) -> None:
    """The live link keeps working until its replacement is actually delivered."""
    register_account(client, name="InFlight", email="inflight@mathclass.edu")
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "inflight@mathclass.edu"))
        assert user is not None
        live, _row = email_verification.issue_token(db, user, ttl_hours=24)
        _staged_token, staged = email_verification.stage_token(db, user, ttl_hours=24)

    assert client.post("/auth/email/verify", json={"token": live}).json()["status"] == (
        "verified"
    )

    # The send completes afterwards; the account is already verified, so the new
    # link is recorded but cannot verify anything twice.
    with _db_session(client) as db:
        assert email_verification.activate_token(db, staged.id) is True
    assert client.post("/auth/email/verify", json={"token": _staged_token}).json()[
        "status"
    ] == "already_verified"
    assert len(_active_tokens(client, "inflight@mathclass.edu")) == 1


def test_two_concurrent_activations_leave_one_live_link(client: TestClient) -> None:
    """Two resends finishing at once must not leave two working links."""
    from concurrent.futures import ThreadPoolExecutor

    register_account(client, name="Race", email="race@mathclass.edu")
    factory = client.app.state.testing_session_factory
    assert factory is not None

    with factory() as db:
        user = db.scalar(select(User).where(User.email == "race@mathclass.edu"))
        assert user is not None
        ids = [
            email_verification.stage_token(db, user, ttl_hours=24)[1].id for _ in range(2)
        ]

    def activate(token_id: str) -> bool:
        with factory() as db:
            return email_verification.activate_token(db, token_id)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(activate, ids))

    assert any(results)
    assert len(_active_tokens(client, "race@mathclass.edu")) == 1


def test_an_expired_staged_token_never_becomes_a_working_link(
    client: TestClient,
) -> None:
    register_account(client, name="Late", email="late@mathclass.edu")
    with _db_session(client) as db:
        user = db.scalar(select(User).where(User.email == "late@mathclass.edu"))
        assert user is not None
        token, row = email_verification.stage_token(db, user, ttl_hours=-1)
        email_verification.activate_token(db, row.id)

    assert client.post("/auth/email/verify", json={"token": token}).json()["status"] == (
        "expired"
    )
