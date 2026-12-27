"""HTTP hardening: request correlation, security headers, and log redaction.

Three concerns live here because they share one middleware pass:

1. **Correlation.** Every request gets an id (client-supplied or generated) that
   is attached to log records and echoed in ``X-Request-ID``.
2. **Headers.** A restrictive default policy plus an explicitly relaxed one for
   the interactive docs, which load assets from a CDN.
3. **Redaction.** A logging filter that scrubs bearer tokens, JWTs, and
   ``token=``/``password=`` style pairs before any handler writes them.

Request paths are logged **without query strings**: a legacy client can still put
a credential in a URL, and we must not copy it into the log.
"""

from contextvars import ContextVar
import logging
import re
import time
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from app.core.config import settings
from app.assistance.flags import load_assistance_flags

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

# API responses are JSON: they need no scripts, styles, frames, or forms.
API_CSP = (
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
    "form-action 'none'"
)

# Swagger UI / ReDoc ship their JS and CSS from jsDelivr and use inline styles.
# This policy applies only to the documentation routes.
DOCS_CSP = (
    "default-src 'none'; "
    "script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
    "style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
    "img-src 'self' data: https://fastapi.tiangolo.com; "
    "font-src 'self' https://cdn.jsdelivr.net data:; "
    "frame-ancestors 'none'; base-uri 'none'"
)

_DOC_PATHS = ("/docs", "/redoc", "/openapi.json")


def frontend_csp(origin: str = "") -> str:
    """CSP for the built single-page app served from the API origin.

    Mirrors ``frontend/src/security/csp.ts``: the allowances are the ones the
    production bundle needs (Excalidraw workers and WASM codec, MathLive fonts),
    and ``connect-src`` names this origin plus its WebSocket form.
    """
    ws_origin = origin.replace("https://", "wss://", 1).replace("http://", "ws://", 1)
    connect_sources = "'self'" + (f" {origin} {ws_origin}" if origin else "")
    if load_assistance_flags().local_companion:
        connect_sources += " http://127.0.0.1:17643"
    return (
        "default-src 'self'; "
        "script-src 'self' blob: 'wasm-unsafe-eval'; "
        "worker-src 'self' blob: data:; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; "
        "font-src 'self' data: https://esm.sh; "
        f"connect-src {connect_sources}; "
        "object-src 'none'; base-uri 'none'; form-action 'self'; "
        "frame-ancestors 'none'"
    )

_REDACTIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    # Assistance input belongs only in a bounded JSON body. Never copy an
    # accidentally supplied or adversarial query on these private endpoints.
    (re.compile(r"(?i)(/rooms/[^/\s?#]+/assistance/v1(?:/[A-Za-z0-9_-]+)?)\?[^\s]*"), r"\1?[REDACTED_PRIVATE_QUERY]"),
    # Authorization: Bearer <jwt>
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-]{8,}"), "Bearer [REDACTED]"),
    # Any JWT-shaped string, even outside a header.
    (
        re.compile(r"eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}"),
        "[REDACTED_JWT]",
    ),
    # Invitation credentials in a page or callback path, e.g. /join/<token>.
    (re.compile(r"(?i)(/(?:join|invite|invitation)/)[^/\s?#\"'<>]+"), r"\1[REDACTED]"),
    # Versioned invitation credential format, wherever it appears.
    (re.compile(r"\binvc1\.[A-Za-z0-9._-]+"), "[REDACTED_INVITATION]"),
    # token=..., password=..., secret=..., ticket=... in query strings or logs
    (
        re.compile(
            r"(?i)\b(token|invitation_token|access_token|refresh_token|password|secret|ticket|authorization|credential|api[_-]?key)"
            r"=([^&\s\"',}]+)"
        ),
        r"\1=[REDACTED]",
    ),
    # JSON bodies that echo a credential field
    (
        re.compile(
            r'(?i)"(token|invitation_token|access_token|refresh_token|password|secret|ticket|credential)"\s*:\s*"[^"]*"'
        ),
        r'"\1":"[REDACTED]"',
    ),
)


def redact(text: str) -> str:
    """Apply every redaction rule to a log line."""
    for pattern, replacement in _REDACTIONS:
        text = pattern.sub(replacement, text)
    return text


class RedactingFormatter(logging.Formatter):
    """Formatter that redacts the *rendered* record.

    A logger filter only sees ``record.getMessage()``; tracebacks and stack info
    are added later by the formatter, so a token inside an exception message
    would otherwise slip through. Redacting after formatting closes that gap.
    """

    def format(self, record: logging.LogRecord) -> str:
        return redact(super().format(record))


class RedactionFilter(logging.Filter):
    """Scrub credentials from every record before it reaches a handler."""

    def filter(self, record: logging.LogRecord) -> bool:
        # Uvicorn's AccessFormatter destructures five original arguments.
        # Redact each string without flattening that record into an empty
        # args tuple; otherwise formatting a redacted URL itself raises.
        if record.name == "uvicorn.access" and isinstance(record.args, tuple) and len(record.args) == 5:
            record.args = tuple(redact(arg) if isinstance(arg, str) else arg for arg in record.args)
            return True
        try:
            message = record.getMessage()
        except Exception:  # pragma: no cover - defensive
            return True
        cleaned = redact(message)
        if cleaned != message:
            record.msg = cleaned
            record.args = ()
        return True


class RequestContextFilter(logging.Filter):
    """Attach the current request id to each record."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get()
        return True


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Add security headers and a correlation id to every HTTP response."""

    async def dispatch(self, request: Request, call_next):
        # Private draft identifiers/content are never correlation headers.
        private_assistance = "/assistance/v1/" in request.url.path and request.url.path.startswith("/rooms/")
        request_id = (None if private_assistance else request.headers.get("x-request-id")) or uuid.uuid4().hex[:16]
        token = request_id_var.set(request_id)
        started = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            origin = f"{request.url.scheme}://{request.url.netloc}"
            self.apply(response, request.url.path, origin)
            return response
        finally:
            duration_ms = (time.perf_counter() - started) * 1000
            # Path only: never the query string.
            logging.getLogger("mathclass.request").info(
                "request method=%s path=%s status=%s duration_ms=%.1f request_id=%s",
                request.method,
                request.url.path,
                status_code,
                duration_ms,
                request_id,
            )
            request_id_var.reset(token)

    @staticmethod
    def apply(response, path: str, origin: str = "") -> None:
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        # Every directive is an empty allowlist: the API serves JSON and the SPA
        # needs no device access. `microphone` is denied explicitly because the
        # media feature was removed in M3 and nothing may silently re-enable it.
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), payment=()",
        )
        content_type = (response.headers.get("content-type") or "").split(";")[0].strip().lower()
        if path in _DOC_PATHS:
            content_security_policy = DOCS_CSP
        elif content_type == "text/html":
            content_security_policy = frontend_csp(origin)
        else:
            content_security_policy = API_CSP
        response.headers.setdefault("Content-Security-Policy", content_security_policy)
        if settings.hsts_enabled:
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        response.headers.setdefault("X-Request-ID", request_id_var.get())
