"""Regression tests for log redaction (Batch 2.7).

The defect these guard against: redaction was attached to the root *logger*,
which Python only applies to records emitted by that logger directly. Every
named logger in this app (``mathclass.audit``, ``mathclass.request``,
``mathclass.protocol``) bypassed it, so tokens written by application code were
logged in the clear.
"""

import io
import logging

from app.core import logging as app_logging
from app.core.http_hardening import RedactionFilter, RedactingFormatter, redact

JWT = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"
    ".eyJzdWIiOiJ1c3JfMTIzIiwidmVyIjowfQ"
    ".c2lnbmF0dXJlLXRoYXQtbXVzdC1ub3QtbGVhaw"
)


def _capture(logger_name: str) -> tuple[logging.Logger, io.StringIO]:
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(RedactingFormatter("%(message)s"))
    handler.addFilter(RedactionFilter())
    logger = logging.getLogger(logger_name)
    logger.handlers = [handler]
    logger.propagate = False
    logger.setLevel(logging.INFO)
    return logger, stream


def test_bearer_header_is_redacted() -> None:
    assert "secret" not in redact(f"Authorization: Bearer {JWT}").lower()


def test_jwt_is_redacted_even_without_a_prefix() -> None:
    cleaned = redact(f"payload was {JWT}")
    assert JWT not in cleaned
    assert "[REDACTED_JWT]" in cleaned


def test_query_style_pairs_are_redacted() -> None:
    cleaned = redact("GET /join?token=abc123&password=hunter2&ticket=tkt-9")
    assert "abc123" not in cleaned
    assert "hunter2" not in cleaned
    assert "tkt-9" not in cleaned


def test_json_credential_fields_are_redacted() -> None:
    cleaned = redact('{"ticket": "tkt-secret", "type": "AUTH"}')
    assert "tkt-secret" not in cleaned


def test_child_logger_records_are_redacted() -> None:
    """This is the exact case that leaked before the handler-level fix."""
    logger, stream = _capture("mathclass.test.child")
    logger.info("join token=%s", "SECRET-VALUE-123")

    output = stream.getvalue()
    assert "SECRET-VALUE-123" not in output
    assert "[REDACTED]" in output


def test_exception_traceback_is_redacted() -> None:
    """A token inside an exception message must not escape via the traceback."""
    logger, stream = _capture("mathclass.test.exc")
    try:
        raise RuntimeError("socket failed ticket=TRACE-SECRET-9")
    except RuntimeError:
        logger.exception("handler failed token=%s", "TICKET-SECRET-7")

    output = stream.getvalue()
    assert "TRACE-SECRET-9" not in output
    assert "TICKET-SECRET-7" not in output
    assert "Traceback" in output


def test_configure_logging_filters_uvicorn_handlers() -> None:
    """uvicorn installs its handlers before the app starts; they must be covered."""
    uvicorn_logger = logging.getLogger("uvicorn.error")
    handler = logging.StreamHandler(io.StringIO())
    uvicorn_logger.handlers = [handler]

    app_logging._configured = False
    app_logging.configure_logging()

    assert any(isinstance(f, RedactionFilter) for f in handler.filters)


def test_redaction_is_idempotent() -> None:
    once = redact("token=abc")
    assert redact(once) == once


def test_invitation_credentials_are_redacted_from_page_paths_and_logs() -> None:
    """M8.S2 C-10: /join/<token> reaches FastAPI access logs; the secret must not."""
    import uuid

    secret = f"invc1.{uuid.uuid4()}.1893456000.sig-{'a1b2c3d4' * 8}"
    assert secret not in redact(f"GET /join/{secret} HTTP/1.1")
    assert "invc1." not in redact(f'{{"invitePath": "/join/{secret}?source=email"}}')
    token = f"invc1.{uuid.uuid4()}.1893456000.legacy-opaque-secret"
    assert token not in redact(f"Referer: https://inkplot.example/join/{token}")

    logger, stream = _capture("mathclass.test.join-path")
    logger.info("404 Not Found: /join/%s", secret)
    assert secret not in stream.getvalue()
