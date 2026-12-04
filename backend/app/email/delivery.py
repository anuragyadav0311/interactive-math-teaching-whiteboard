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
import os
import smtplib
import ssl
from typing import Literal

DeliveryMode = Literal["smtp", "console", "disabled"]

DEFAULT_SMTP_PORT = 587
DEFAULT_TIMEOUT_SECONDS = 10.0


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

    use_tls = _flag("SMTP_USE_TLS", False)
    use_starttls = _flag("SMTP_USE_STARTTLS", not use_tls)
    if use_tls and use_starttls:
        raise EmailConfigurationError(
            "SMTP_USE_TLS (implicit TLS) and SMTP_USE_STARTTLS (upgrade) are "
            "mutually exclusive; set exactly one."
        )

    return DeliveryConfig(
        mode="smtp",
        host=host,
        port=_int("SMTP_PORT", 465 if use_tls else DEFAULT_SMTP_PORT),
        username=(os.getenv("SMTP_USERNAME") or "").strip() or None,
        password=os.getenv("SMTP_PASSWORD") or None,
        use_tls=use_tls,
        use_starttls=use_starttls,
        sender=sender,
        timeout=float(_int("SMTP_TIMEOUT_SECONDS", int(DEFAULT_TIMEOUT_SECONDS))),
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


class EmailDeliveryError(RuntimeError):
    """The message could not be handed to a relay."""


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

    body = (
        f"Confirm this address to finish setting up your account.\n\n"
        f"{verify_url}\n\n"
        f"If you did not request this, ignore this message.\n"
    )
    message = (
        f"From: {active.sender}\r\n"
        f"To: {to}\r\n"
        f"Subject: Verify your email address\r\n"
        f"MIME-Version: 1.0\r\n"
        f"Content-Type: text/plain; charset=utf-8\r\n"
        f"\r\n"
        f"{body}"
    )

    try:
        if active.use_tls:
            context = ssl.create_default_context()
            with smtplib.SMTP_SSL(
                active.host, active.port, timeout=active.timeout, context=context
            ) as client:
                _authenticate_and_send(client, active, message, to)
        else:
            with smtplib.SMTP(active.host, active.port, timeout=active.timeout) as client:
                if active.use_starttls:
                    client.starttls(context=ssl.create_default_context())
                _authenticate_and_send(client, active, message, to)
    except (smtplib.SMTPException, OSError) as exc:
        # Type only: an SMTP error can quote the server's banner, and quoting a
        # banner back into our logs is how credentials leak.
        raise EmailDeliveryError(type(exc).__name__) from exc


def _authenticate_and_send(
    client: smtplib.SMTP, active: DeliveryConfig, message: str, recipient: str
) -> None:
    if active.username and active.password:
        client.login(active.username, active.password)
    client.sendmail(active.sender or "", [recipient], message)


def for_tests(mode: DeliveryMode) -> DeliveryConfig:
    """A delivery config for tests: no relay, no network."""
    return replace(DeliveryConfig(mode=mode), host=None, sender=None)
