"""Application logging and security audit trail.

Two rules govern this module:

1. **Never log a credential.** No function here accepts a token, password, or
   request header. Callers pass identifiers and actions only.
2. **Audit events are structured and greppable.** Every host action emits one
   record with ``action=`` followed by ``key=value`` fields, so admission,
   removal, permission changes, and session teardown can be reconstructed
   without parsing prose.
"""

import logging
import os
import sys

AUDIT_LOGGER_NAME = "mathclass.audit"

_configured = False


def configure_logging() -> None:
    """Install a stdout handler once, at application startup.

    Idempotent, and deliberately additive: uvicorn configures its own loggers,
    so this only ensures application records have somewhere to go.
    """
    global _configured
    if _configured:
        return

    level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)

    # Imported here to avoid a circular import at module load.
    from app.core.http_hardening import (
        RedactionFilter,
        RedactingFormatter,
        RequestContextFilter,
    )

    root = logging.getLogger()
    if not root.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(
            RedactingFormatter("%(asctime)s %(levelname)s %(name)s %(message)s")
        )
        root.addHandler(handler)

    if root.level > level or root.level == logging.NOTSET:
        root.setLevel(level)

    # Credentials must never reach a handler, whichever logger produced them.
    #
    # A filter on a *logger* only sees records emitted directly by that logger;
    # records propagated from child loggers skip it. Attaching to the handlers
    # covers every record that actually gets written - including uvicorn's own
    # handlers, which are created before this function runs.
    redaction = RedactionFilter()
    context = RequestContextFilter()
    watched = [
        root,
        logging.getLogger("uvicorn"),
        logging.getLogger("uvicorn.error"),
        logging.getLogger("uvicorn.access"),
    ]
    for logger in watched:
        for existing in logger.filters:
            if isinstance(existing, RedactionFilter):
                break
        else:
            logger.addFilter(redaction)
        if not any(isinstance(f, RequestContextFilter) for f in logger.filters):
            logger.addFilter(context)
        for handler in logger.handlers:
            if not any(isinstance(f, RedactionFilter) for f in handler.filters):
                handler.addFilter(redaction)
            if not any(isinstance(f, RequestContextFilter) for f in handler.filters):
                handler.addFilter(context)

    _configured = True


def audit(action: str, **fields: object) -> None:
    """Record a security-relevant action.

    Values must be identifiers, names, or booleans - never credentials. The
    formatter quotes values so embedded spaces stay parseable.
    """
    logger = logging.getLogger(AUDIT_LOGGER_NAME)
    rendered = " ".join(f"{key}={_render(value)}" for key, value in fields.items())
    logger.info("action=%s %s", action, rendered)


def _render(value: object) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if value is None:
        return "null"
    text = str(value)
    if not text or any(ch.isspace() for ch in text):
        return '"' + text.replace('"', "'") + '"'
    return text
