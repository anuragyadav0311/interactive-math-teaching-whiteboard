"""SMTP configuration, message construction and relay behaviour.

The product rule these tests protect is narrow and easy to lose: a verification
link is a credential, so it may only travel over an encrypted connection in
production, only to an address that cannot be turned into a header injection, and
a relay saying "queued" must never be reported as "delivered to an inbox".
"""

from __future__ import annotations

from email.message import EmailMessage

import pytest

from app.email import delivery as email_delivery
from app.email.delivery import (
    DeliveryConfig,
    EmailConfigurationError,
    EmailDeliveryError,
    build_verification_message,
    health_report,
    load_delivery_config,
    probe_relay,
    send_verification_email,
    validate_public_base_url,
)
from smtp_relay import RelayServer

SMTP_ENV = {
    "EMAIL_DELIVERY_MODE": "smtp",
    "SMTP_HOST": "smtp.example.edu",
    "SMTP_FROM": "no-reply@example.edu",
}


@pytest.fixture(autouse=True)
def _clean_delivery():
    yield
    email_delivery.set_delivery_config(None)


def _env(monkeypatch: pytest.MonkeyPatch, **values: str) -> None:
    for name, value in values.items():
        monkeypatch.setenv(name, value)


def _smtp_env(
    monkeypatch: pytest.MonkeyPatch, *, app_env: str = "production", **overrides: str
):
    for name in (
        "SMTP_USE_TLS",
        "SMTP_USE_STARTTLS",
        "SMTP_ALLOW_PLAINTEXT",
        "SMTP_USERNAME",
        "SMTP_PASSWORD",
        "SMTP_PORT",
        "SMTP_TIMEOUT_SECONDS",
    ):
        monkeypatch.delenv(name, raising=False)
    _env(monkeypatch, **SMTP_ENV)
    _env(monkeypatch, **overrides)
    return load_delivery_config(app_env)


# ---------------------------------------------------------------------------
# Transport
# ---------------------------------------------------------------------------


def test_production_refuses_plaintext_smtp(monkeypatch: pytest.MonkeyPatch) -> None:
    """Both encrypted modes off is not a configuration, it is a downgrade."""
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, SMTP_USE_TLS="false", SMTP_USE_STARTTLS="false")
    assert "encrypted transport" in str(error.value)


def test_production_refuses_plaintext_even_when_it_is_asked_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The development escape hatch must not open in production."""
    with pytest.raises(EmailConfigurationError):
        _smtp_env(
            monkeypatch,
            SMTP_USE_TLS="false",
            SMTP_USE_STARTTLS="false",
            SMTP_ALLOW_PLAINTEXT="true",
        )


def test_production_refuses_both_encrypted_modes_at_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, SMTP_USE_TLS="true", SMTP_USE_STARTTLS="true")
    assert "mutually exclusive" in str(error.value)


def test_production_accepts_exactly_one_encrypted_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    implicit = _smtp_env(monkeypatch, SMTP_USE_TLS="true", SMTP_USE_STARTTLS="false")
    assert implicit.use_tls and not implicit.use_starttls
    # Implicit TLS defaults to the port that actually serves it.
    assert implicit.port == 465

    upgraded = _smtp_env(monkeypatch, SMTP_USE_TLS="false", SMTP_USE_STARTTLS="true")
    assert upgraded.use_starttls and not upgraded.use_tls
    assert upgraded.port == 587


def test_plaintext_needs_an_explicit_opt_in_outside_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, app_env="test", SMTP_USE_TLS="false", SMTP_USE_STARTTLS="false")
    assert "SMTP_ALLOW_PLAINTEXT" in str(error.value)


def test_a_test_relay_may_be_plaintext(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("SMTP_USE_TLS", "SMTP_USE_STARTTLS"):
        monkeypatch.delenv(name, raising=False)
    _env(monkeypatch, **SMTP_ENV)
    _env(monkeypatch, SMTP_USE_TLS="false", SMTP_USE_STARTTLS="false",
         SMTP_ALLOW_PLAINTEXT="true")
    config = load_delivery_config("test")
    assert not config.use_tls and not config.use_starttls


# ---------------------------------------------------------------------------
# Field validation
# ---------------------------------------------------------------------------


def test_half_a_credential_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, SMTP_USE_STARTTLS="true", SMTP_USERNAME="apikey")
    assert "SMTP_PASSWORD" in str(error.value)

    with pytest.raises(EmailConfigurationError):
        _smtp_env(monkeypatch, SMTP_USE_STARTTLS="true", SMTP_PASSWORD="secret")


def test_a_complete_credential_pair_is_accepted(monkeypatch: pytest.MonkeyPatch) -> None:
    config = _smtp_env(
        monkeypatch, SMTP_USE_STARTTLS="true", SMTP_USERNAME="apikey", SMTP_PASSWORD="secret"
    )
    assert config.username == "apikey" and config.password == "secret"


@pytest.mark.parametrize("port", ["0", "70000", "-1"])
def test_an_impossible_port_is_refused(monkeypatch: pytest.MonkeyPatch, port: str) -> None:
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, SMTP_USE_STARTTLS="true", SMTP_PORT=port)
    assert "SMTP_PORT" in str(error.value)


@pytest.mark.parametrize("timeout", ["0", "5000"])
def test_an_unbounded_timeout_is_refused(
    monkeypatch: pytest.MonkeyPatch, timeout: str
) -> None:
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, SMTP_USE_STARTTLS="true", SMTP_TIMEOUT_SECONDS=timeout)
    assert "SMTP_TIMEOUT_SECONDS" in str(error.value)


def test_a_sender_that_is_not_one_address_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(EmailConfigurationError):
        _smtp_env(monkeypatch, SMTP_USE_STARTTLS="true", SMTP_FROM="noreply")
    with pytest.raises(EmailConfigurationError):
        _smtp_env(
            monkeypatch,
            SMTP_USE_STARTTLS="true",
            SMTP_FROM="no-reply@example.edu\r\nBcc: victim@example.edu",
        )


def test_a_host_with_a_scheme_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(EmailConfigurationError) as error:
        _smtp_env(monkeypatch, SMTP_USE_STARTTLS="true", SMTP_HOST="smtps://smtp.example.edu")
    assert "bare hostname" in str(error.value)


# ---------------------------------------------------------------------------
# Public base URL
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    ["http://app.example.edu", "https://localhost:8000", "https://127.0.0.1", "not-a-url"],
)
def test_production_refuses_a_link_a_recipient_cannot_safely_open(url: str) -> None:
    with pytest.raises(EmailConfigurationError):
        validate_public_base_url(url, "production")


def test_production_accepts_an_https_origin() -> None:
    assert validate_public_base_url("https://math.example.edu", "production") == (
        "https://math.example.edu"
    )


def test_development_may_use_http_localhost() -> None:
    assert validate_public_base_url("http://localhost:5173", "development") == (
        "http://localhost:5173"
    )


# ---------------------------------------------------------------------------
# Message construction
# ---------------------------------------------------------------------------


def test_the_message_is_structured_and_carries_the_link() -> None:
    message = build_verification_message(
        sender="no-reply@example.edu", to="student@example.edu",
        verify_url="https://math.example.edu/verify-email?token=abc",
    )
    assert isinstance(message, EmailMessage)
    assert message["To"] == "student@example.edu"
    assert message["From"] == "no-reply@example.edu"
    assert message["Subject"] == "Verify your email address"
    assert "https://math.example.edu/verify-email?token=abc" in message.get_content()


@pytest.mark.parametrize(
    "recipient",
    ["student@example.edu\r\nBcc: victim@example.edu", "student@example.edu\nBcc: v@e.edu"],
)
def test_a_recipient_cannot_inject_a_header(recipient: str) -> None:
    with pytest.raises((EmailConfigurationError, ValueError)):
        build_verification_message(
            sender="no-reply@example.edu", to=recipient, verify_url="https://x/verify"
        )


def test_a_display_name_recipient_is_refused_rather_than_guessed() -> None:
    with pytest.raises(EmailConfigurationError):
        build_verification_message(
            sender="no-reply@example.edu", to="Student <student@example.edu>",
            verify_url="https://x/verify",
        )


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------


def test_health_reports_disabled_without_contacting_anything() -> None:
    email_delivery.set_delivery_config(DeliveryConfig(mode="disabled"))
    report = health_report()
    assert report["state"] == "disabled"
    assert report["delivery"] == "disabled"


def test_health_never_includes_the_credentials() -> None:
    email_delivery.set_delivery_config(
        DeliveryConfig(
            mode="smtp", host="smtp.example.edu", port=587, sender="no-reply@example.edu",
            username="apikey", password="super-secret", use_starttls=True,
        )
    )
    report = health_report()
    rendered = repr(report)
    assert "super-secret" not in rendered and "apikey" not in rendered
    assert report["state"] == "configured"


def test_a_probe_against_a_closed_port_is_a_temporary_failure() -> None:
    """Bounded and honest: nothing is listening, so nothing is claimed."""
    email_delivery.set_delivery_config(
        DeliveryConfig(
            mode="smtp", host="127.0.0.1", port=9, sender="no-reply@example.edu",
            use_starttls=False, timeout=2.0,
        )
    )
    assert probe_relay(email_delivery.delivery_config()).state == "temporary_failure"


def test_a_probe_against_a_live_relay_reaches_it() -> None:
    with RelayServer() as server:
        config = DeliveryConfig(
            mode="smtp", host=server.host, port=server.port, sender="no-reply@example.edu",
            use_starttls=False, timeout=2.0,
        )
        assert probe_relay(config).state == "reachable"


# ---------------------------------------------------------------------------
# Real relay
# ---------------------------------------------------------------------------


def test_a_message_reaches_a_real_relay_with_its_link_intact() -> None:
    with RelayServer() as server:
        config = DeliveryConfig(
            mode="smtp", host=server.host, port=server.port, sender="no-reply@example.edu",
            use_starttls=False, timeout=5.0,
        )
        send_verification_email(
            to="student@example.edu",
            verify_url="https://math.example.edu/verify-email?token=abc123",
            config=config,
        )
        delivered = server.relay.last_message_for("student@example.edu")
        assert delivered.mail_from == "no-reply@example.edu"
        assert "token=abc123" in delivered.body
        # The envelope and the header agree, because both come from one message.
        assert "To: student@example.edu" in delivered.data


def test_a_relay_that_refuses_the_envelope_raises() -> None:
    with RelayServer() as server:
        server.relay.reject = True
        config = DeliveryConfig(
            mode="smtp", host=server.host, port=server.port, sender="no-reply@example.edu",
            use_starttls=False, timeout=5.0,
        )
        with pytest.raises(EmailDeliveryError):
            send_verification_email(
                to="student@example.edu", verify_url="https://x/verify", config=config
            )
        assert server.relay.messages == []


# ---------------------------------------------------------------------------
# Health endpoint
# ---------------------------------------------------------------------------


def test_the_health_endpoint_reports_configuration_without_secrets(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    email_delivery.set_delivery_config(
        DeliveryConfig(
            mode="smtp", host="smtp.example.edu", port=587, sender="no-reply@example.edu",
            username="apikey", password="super-secret", use_starttls=True,
        )
    )
    response = client.get("/health/email")
    assert response.status_code == 200
    body = response.json()
    assert body["state"] == "configured"
    assert "super-secret" not in response.text and "apikey" not in response.text


def test_the_health_endpoint_reports_disabled(client) -> None:
    email_delivery.set_delivery_config(DeliveryConfig(mode="disabled"))
    assert client.get("/health/email").json()["state"] == "disabled"


def test_a_probe_through_the_health_endpoint_is_bounded_and_honest(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.main as main_module

    email_delivery.set_delivery_config(
        DeliveryConfig(
            mode="smtp", host="127.0.0.1", port=9, sender="no-reply@example.edu",
            use_starttls=False, timeout=2.0,
        )
    )
    monkeypatch.setenv("EMAIL_PROBE_TOKEN", "test-probe-token")
    main_module._email_probe_cache.update({"at": float("-inf"), "state": "unknown", "detail": ""})
    body = client.get(
        "/health/email?probe=true",
        cookies={"email_probe_token": "test-probe-token"},
    ).json()
    assert body["state"] == "temporary_failure"
    assert "super-secret" not in str(body)


def test_a_relay_probe_without_the_operator_token_is_refused(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.main as main_module

    email_delivery.set_delivery_config(DeliveryConfig(mode="disabled"))
    monkeypatch.setenv("EMAIL_PROBE_TOKEN", "test-probe-token")
    main_module._email_probe_cache.update({"at": 0.0, "state": "unknown", "detail": ""})
    refused = client.get("/health/email?probe=true")
    assert refused.status_code == 401
    wrong = client.get("/health/email?probe=true", cookies={"email_probe_token": "nope"})
    assert wrong.status_code == 401


def test_a_relay_probe_without_the_token_configured_reports_it_is_disabled(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("EMAIL_PROBE_TOKEN", raising=False)
    body = client.get("/health/email?probe=true").json()
    assert body["state"] == "probe_unavailable"
    assert "super-secret" not in str(body)
