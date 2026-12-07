"""Email delivery for verification links.

No commercial provider, no SDK: :mod:`smtplib` from the standard library covers
what this needs, and it works with any relay an operator already runs. The
delivery mode is explicit configuration rather than an implicit fallback, because
"we tried to send an email" and "we printed a link to a log" must never be
confused for one another.

Three modes:

``smtp``
    A real relay. The only mode that may exist in production.

``console``
    Development and tests. The link is written to stdout, where the developer who
    started the server can read it. Not through the logger: the logging pipeline
    redacts anything shaped like a credential — correctly — so a ``token=`` in a
    log line comes out as ``[REDACTED]`` and the mode would be useless. Refused
    outright when ``APP_ENV=production``: a console link proves nothing about
    mailbox ownership, so treating it as production verification would be a
    security claim the code cannot back.

``disabled``
    No delivery at all. Unrestricted rooms keep working; hosts cannot enable a
    domain restriction, because it could not be enforced.

Credentials are read from the environment and never logged. :func:`redacted_summary`
exists so a startup line can say *which* relay is configured without printing the
password.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from email.message import EmailMessage
from email.utils import parseaddr
import os
import smtplib
import ssl
from typing import Literal
from urllib.parse import urlparse

DeliveryMode = Literal["smtp", "console", "disabled"]

DEFAULT_SMTP_PORT = 587
DEFAULT_TIMEOUT_SECONDS = 10.0
MAX_TIMEOUT_SECONDS = 120

# Health states an operator can act on, in the order a request passes through
# them. "accepted" means the relay took responsibility for the message; it does
# not mean the message reached an inbox, and nothing here claims otherwise.
RelayState = Literal[
    "disabled",
    "invalid_configuration",
    "configured",
    "reachable",
    "auth_failed",
    "temporary_failure",
    "accepted",
]


class EmailConfigurationError(RuntimeError):
    """Delivery is misconfigured in a way that must stop the application."""


@dataclass(frozen=True)
class DeliveryConfig:
    mode: DeliveryMode
    host: str | None = None
    port: int = DEFAULT_SMTP_PORT
    username: str | None = None
    password: str | None = None
    # Implicit TLS: connect over TLS (usually port 465).
    use_tls: bool = False
    # STARTTLS: connect in the clear, then upgrade (usually port 587).
    use_starttls: bool = True
    sender: str | None = None
    timeout: float = DEFAULT_TIMEOUT_SECONDS

    @property
    def can_deliver(self) -> bool:
        if self.mode == "smtp":
            return bool(self.host and self.sender)
        if self.mode == "console":
            return True
        return False


def _flag(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise EmailConfigurationError(f"{name} must be an integer (received {raw!r}).") from exc


def _single_address(name: str, value: str) -> str:
    """One address, no header separators, no display-name games.

    A relay that accepts ``a@b\\r\\nBcc: ...`` turns our own configuration into a
    header injection, so the address is parsed rather than trusted and anything
    that is not exactly one plain addr-spec is refused.
    """
    if any(character in value for character in "\r\n"):
        raise EmailConfigurationError(f"{name} must not contain line breaks.")
    display, address = parseaddr(value)
    if not address or display:
        raise EmailConfigurationError(f"{name} must be a single plain email address.")
    local, _, domain = address.rpartition("@")
    if not local or not domain or any(character.isspace() for character in address):
        raise EmailConfigurationError(f"{name} must be a single plain email address.")
    return address


def validate_public_base_url(url: str, app_env: str) -> str:
    """Production links must be HTTPS and must not point at this machine.

    A verification link is a credential. Sent over plain HTTP it can be read by
    anything on the path, and sent to ``localhost`` it cannot be opened by the
    person who received it. Both are configuration mistakes that only surface
    after a real user is locked out, so they are refused at startup instead.
    """
    if app_env != "production":
        return url
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise EmailConfigurationError(
            "APP_PUBLIC_BASE_URL must be an absolute https URL when APP_ENV=production; "
            f"received {url!r}."
        )
    host = (parsed.hostname or "").lower()
    if host in {"localhost", "127.0.0.1", "::1", "0.0.0.0"}:
        raise EmailConfigurationError(
            "APP_PUBLIC_BASE_URL must be reachable by the recipient, not a loopback "
            f"address; received {url!r}."
        )
    return url


def load_delivery_config(app_env: str) -> DeliveryConfig:
    """Build the delivery configuration, refusing unsafe combinations.

    ``EMAIL_DELIVERY_MODE`` defaults to ``console`` outside production and to
    ``disabled`` inside it. The production default matters: a deployment that has
    not configured a relay must still serve unrestricted rooms, so it degrades to
    "no verification possible" instead of failing to boot.
    """
    production = app_env == "production"
    raw_mode = (os.getenv("EMAIL_DELIVERY_MODE") or "").strip().lower()
    if not raw_mode:
        raw_mode = "disabled" if production else "console"

    if raw_mode not in {"smtp", "console", "disabled"}:
        raise EmailConfigurationError(
            "EMAIL_DELIVERY_MODE must be one of smtp, console or disabled "
            f"(received {raw_mode!r})."
        )

    if raw_mode == "console" and production:
        raise EmailConfigurationError(
            "EMAIL_DELIVERY_MODE=console is not allowed when APP_ENV=production. A "
            "link printed to the server log proves nothing about mailbox ownership. "
            "Configure EMAIL_DELIVERY_MODE=smtp, or leave email delivery disabled "
            "and keep rooms unrestricted."
        )

    if raw_mode == "disabled":
        return DeliveryConfig(mode="disabled")

    if raw_mode == "console":
        return DeliveryConfig(mode="console")

    host = (os.getenv("SMTP_HOST") or "").strip()
    sender = (os.getenv("SMTP_FROM") or "").strip()
    missing = [
        name
        for name, value in (("SMTP_HOST", host), ("SMTP_FROM", sender))
        if not value
    ]
    if missing:
        raise EmailConfigurationError(
            "EMAIL_DELIVERY_MODE=smtp requires "
            + " and ".join(missing)
            + ". Set them, or use EMAIL_DELIVERY_MODE=disabled and keep rooms "
            "unrestricted."
        )

    if any(character.isspace() for character in host) or "://" in host:
        raise EmailConfigurationError(
            "SMTP_HOST must be a bare hostname (no scheme, no spaces), "
            f"received {host!r}."
        )
    sender = _single_address("SMTP_FROM", sender)

    use_tls = _flag("SMTP_USE_TLS", False)
    use_starttls = _flag("SMTP_USE_STARTTLS", not use_tls)
    if use_tls and use_starttls:
        raise EmailConfigurationError(
            "SMTP_USE_TLS (implicit TLS) and SMTP_USE_STARTTLS (upgrade) are "
            "mutually exclusive; set exactly one."
        )
    if not use_tls and not use_starttls:
        # A relay that answers in the clear is only acceptable when it is this
        # machine or a test harness. Production has no such case: the link in the
        # message is a credential, and the SMTP credentials travel with it.
        if production:
            raise EmailConfigurationError(
                "Production SMTP requires an encrypted transport: set exactly one of "
                "SMTP_USE_TLS (implicit TLS, usually port 465) or SMTP_USE_STARTTLS "
                "(upgrade, usually port 587). Plaintext SMTP is refused."
            )
        if not _flag("SMTP_ALLOW_PLAINTEXT", False):
            raise EmailConfigurationError(
                "SMTP_USE_TLS and SMTP_USE_STARTTLS are both off. For a local test "
                "relay set SMTP_ALLOW_PLAINTEXT=true; otherwise enable TLS."
            )

    port = _int("SMTP_PORT", 465 if use_tls else DEFAULT_SMTP_PORT)
    if not 1 <= port <= 65535:
        raise EmailConfigurationError(f"SMTP_PORT must be between 1 and 65535 (received {port}).")

    timeout_seconds = _int("SMTP_TIMEOUT_SECONDS", int(DEFAULT_TIMEOUT_SECONDS))
    if not 1 <= timeout_seconds <= MAX_TIMEOUT_SECONDS:
        raise EmailConfigurationError(
            "SMTP_TIMEOUT_SECONDS must be between 1 and "
            f"{MAX_TIMEOUT_SECONDS} (received {timeout_seconds})."
        )

    username = (os.getenv("SMTP_USERNAME") or "").strip() or None
    password = os.getenv("SMTP_PASSWORD") or None
    if bool(username) != bool(password):
        # Half a credential is not a configuration; it is a mistake that would
        # otherwise surface as an authentication failure against the relay.
        raise EmailConfigurationError(
            "SMTP_USERNAME and SMTP_PASSWORD must be set together or not at all."
        )

    return DeliveryConfig(
        mode="smtp",
        host=host,
        port=port,
        username=username,
        password=password,
        use_tls=use_tls,
        use_starttls=use_starttls,
        sender=sender,
        timeout=float(timeout_seconds),
    )


# Resolved once at import from the same environment the rest of the app reads,
# then replaceable in tests. Reading the environment per request would make the
# delivery mode change under a running server.
_config: DeliveryConfig | None = None


def delivery_config() -> DeliveryConfig:
    global _config
    if _config is None:
        from app.core.config import settings

        _config = load_delivery_config(settings.app_env)
    return _config


def set_delivery_config(config: DeliveryConfig | None) -> None:
    """Override delivery for tests, or pass ``None`` to re-read the environment."""
    global _config
    _config = config


def email_delivery_available() -> bool:
    """Whether this deployment can actually prove mailbox ownership.

    This is the gate on enabling a room domain restriction. A restriction that
    cannot be enforced must not be configurable: the host would believe the room
    is limited to an institution while it is limited to whatever the joiner types.

    ``console`` counts as available outside production — it is the development and
    test path, and the whole point is to exercise the real flow. Inside production
    it is refused at configuration time, so this returns False there by
    construction rather than by this check.
    """
    from app.core.config import settings

    config = delivery_config()
    if config.mode == "smtp":
        return config.can_deliver
    if config.mode == "console":
        return settings.app_env != "production"
    return False


def redacted_summary(config: DeliveryConfig) -> str:
    """A log-safe description. Never includes the password or username."""
    if config.mode == "smtp":
        return f"smtp host={config.host} port={config.port} sender={config.sender}"
    return config.mode


def health_report(*, probe: bool = False) -> dict[str, str]:
    """What the operator needs to know, without a secret in it.

    Configuration is always reported. The relay is only contacted when ``probe``
    is set, because a health endpoint that dials out on every call is a way to
    make the application a participant in someone else's load test.
    """
    from app.core.config import settings

    try:
        config = delivery_config()
    except EmailConfigurationError as exc:
        return {"state": "invalid_configuration", "detail": str(exc), "delivery": "invalid"}

    report = {"delivery": config.mode, "state": "configured", "detail": redacted_summary(config)}
    if config.mode == "disabled":
        report["state"] = "disabled"
        report["detail"] = "no relay configured; unrestricted rooms only"
        return report
    if config.mode == "console":
        report["detail"] = "console delivery (development only)"
        return report
    if not config.can_deliver:
        report["state"] = "invalid_configuration"
        return report
    if probe:
        outcome = probe_relay(config)
        report["state"] = outcome.state
        report["detail"] = outcome.detail
    return report


class EmailDeliveryError(RuntimeError):
    """The message could not be handed to a relay."""


@dataclass(frozen=True)
class DeliveryOutcome:
    """What actually happened, in terms an operator can act on.

    ``accepted`` is deliberately not called "delivered": an SMTP relay answering
    ``250`` has taken responsibility for the message, not proven an inbox
    received it. Nothing in this module claims more than it observed.
    """

    state: RelayState
    detail: str = ""


def build_verification_message(*, sender: str, to: str, verify_url: str) -> EmailMessage:
    """Build the message with the standard library's structured API.

    ``EmailMessage`` refuses a header value containing a line break, which is the
    injection guard: a crafted address cannot add a ``Bcc:`` of its own. The
    address is parsed here as well so the failure is a clear configuration or
    request error rather than a library exception.
    """
    recipient = _single_address("recipient", to)
    body = (
        "Confirm this address to finish setting up your account.\n\n"
        f"{verify_url}\n\n"
        "If you did not request this, ignore this message.\n"
    )
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = "Verify your email address"
    message.set_content(body)
    return message


def probe_relay(config: DeliveryConfig, *, timeout: float | None = None) -> DeliveryOutcome:
    """One bounded connection attempt, for diagnostics.

    It connects, upgrades, authenticates and says ``NOOP`` — and stops there. No
    message is sent, so probing is safe to repeat. The returned detail is a
    sanitized class name or a fixed phrase: a server banner can quote credentials
    and a hostname can name internal infrastructure, so neither is echoed.
    """
    if config.mode == "disabled":
        return DeliveryOutcome("disabled")
    if config.mode == "console":
        return DeliveryOutcome("configured", "console delivery (development)")
    if not config.can_deliver:
        return DeliveryOutcome("invalid_configuration", "host or sender missing")

    bounded = min(timeout or config.timeout, float(MAX_TIMEOUT_SECONDS))
    try:
        if config.use_tls:
            context = ssl.create_default_context()
            with smtplib.SMTP_SSL(
                config.host, config.port, timeout=bounded, context=context
            ) as client:
                return _probe_session(client, config)
        with smtplib.SMTP(config.host, config.port, timeout=bounded) as client:
            if config.use_starttls:
                client.starttls(context=ssl.create_default_context())
            return _probe_session(client, config)
    except smtplib.SMTPAuthenticationError:
        return DeliveryOutcome("auth_failed", "the relay refused the credentials")
    except (smtplib.SMTPException, OSError) as exc:
        return DeliveryOutcome("temporary_failure", type(exc).__name__)


def _probe_session(client: smtplib.SMTP, config: DeliveryConfig) -> DeliveryOutcome:
    if config.username and config.password:
        client.login(config.username, config.password)
    code, _ = client.noop()
    if 200 <= code < 300:
        return DeliveryOutcome("reachable", "connected, upgraded and authenticated")
    return DeliveryOutcome("temporary_failure", f"NOOP answered {code}")


def send_verification_email(*, to: str, verify_url: str, config: DeliveryConfig | None = None) -> None:
    """Deliver one verification link.

    The link is the secret. It is never written to the audit log, and the console
    mode below is the single deliberate exception — that *is* the delivery
    mechanism in development, which is why it is refused in production.
    """
    active = config or delivery_config()

    if active.mode == "console":
        # Deliberately loud and unmistakable: this is a development affordance,
        # not an email. Anything reading the console can act on it, which is
        # exactly why production may not run this mode.
        #
        # Written to stdout rather than through ``logger``: the logging pipeline
        # redacts ``token=...`` before it reaches a handler, so a logged link
        # would arrive as ``[REDACTED]``. Weakening that rule to make a dev
        # convenience work would be the wrong trade.
        print(  # noqa: T201 - the delivery mechanism, not a stray debug print
            "\n=== EMAIL (console delivery, development only) ===\n"
            f"  to:   {to}\n"
            f"  link: {verify_url}\n"
            "=================================================\n",
            flush=True,
        )
        return

    if active.mode == "disabled":
        raise EmailDeliveryError("email delivery is disabled")

    if not active.host or not active.sender:
        raise EmailDeliveryError("email delivery is not configured")

    try:
        message = build_verification_message(sender=active.sender, to=to, verify_url=verify_url)
    except (EmailConfigurationError, ValueError) as exc:
        # A malformed address is a request error, not a relay failure: do not
        # report it as "the mail server is down".
        raise EmailDeliveryError("invalid_recipient") from exc

    try:
        if active.use_tls:
            context = ssl.create_default_context()
            with smtplib.SMTP_SSL(
                active.host, active.port, timeout=active.timeout, context=context
            ) as client:
                _authenticate_and_send(client, active, message)
        else:
            with smtplib.SMTP(active.host, active.port, timeout=active.timeout) as client:
                if active.use_starttls:
                    client.starttls(context=ssl.create_default_context())
                _authenticate_and_send(client, active, message)
    except (smtplib.SMTPException, OSError) as exc:
        # Type only: an SMTP error can quote the server's banner, and quoting a
        # banner back into our logs is how credentials leak.
        raise EmailDeliveryError(type(exc).__name__) from exc


def _authenticate_and_send(
    client: smtplib.SMTP, active: DeliveryConfig, message: EmailMessage
) -> None:
    if active.username and active.password:
        client.login(active.username, active.password)
    # `send_message` derives the envelope from the structured message, so the
    # envelope and the headers cannot disagree about who the recipient is.
    client.send_message(message, from_addr=active.sender)


def for_tests(mode: DeliveryMode) -> DeliveryConfig:
    """A delivery config for tests: no relay, no network."""
    return replace(DeliveryConfig(mode=mode), host=None, sender=None)
