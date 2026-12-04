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
from app.database.models import EmailVerificationToken, User
from app.email import delivery as email_delivery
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
