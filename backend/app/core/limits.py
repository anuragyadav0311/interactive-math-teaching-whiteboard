"""In-process rate limiting and payload budgets.

## Why these numbers

Board budgets are derived from measured Excalidraw payloads, not guessed. A
representative `BOARD_UPDATE` (the full element array, as this app sends it)
serialises to roughly:

| Scenario | Elements | JSON bytes |
| --- | --- | --- |
| Quick sketch | 10 | 5.8 KB |
| Typical board | 100 | 57 KB |
| Busy lesson | 300 | 171 KB |
| Heavy lesson (incl. freehand) | 606 | 363 KB |
| Extreme (incl. 10 freehand strokes) | 1,510 | 890 KB |

The per-update budget is therefore 1 MB - about 12% above the extreme case - and
the frame budget is 2 MB so a legal board update always fits inside one frame.

## Scope limitation

All counters live in this process, exactly like room state. This is safe for the
current single-process deployment and **must be revisited before running
multiple workers**: with N workers each limit becomes effectively N times larger,
because every worker keeps its own buckets. Moving to a shared store (Redis or
equivalent) is deliberately deferred; the architecture does not justify it yet.
"""

from dataclasses import dataclass
import math
import os
import threading
import time

from fastapi import HTTPException, status


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


# --- WebSocket transport -------------------------------------------------------

WS_MAX_MESSAGE_BYTES = _env_int("WS_MAX_MESSAGE_BYTES", 2_000_000)
WS_MESSAGE_BURST = _env_int("WS_MESSAGE_BURST", 60)
WS_MESSAGE_RATE_PER_SECOND = _env_float("WS_MESSAGE_RATE_PER_SECOND", 30.0)

# --- Board payloads ------------------------------------------------------------

# One BOARD_UPDATE carries the whole scene, so this is both the per-update and
# the practical per-board budget. 1 MB covers the measured 890 KB extreme case.
BOARD_UPDATE_MAX_BYTES = _env_int("BOARD_UPDATE_MAX_BYTES", 1_000_000)
BOARD_MAX_ELEMENTS = _env_int("BOARD_MAX_ELEMENTS", 5_000)

# Aggregate ceiling for everything a room holds in memory: board + equations +
# highlight layers. Repeated small writes must not grow a room without bound.
ROOM_SNAPSHOT_MAX_BYTES = _env_int("ROOM_SNAPSHOT_MAX_BYTES", 4_000_000)

# --- HTTP ----------------------------------------------------------------------

LOGIN_ATTEMPTS = _env_int("LOGIN_ATTEMPTS_PER_WINDOW", 10)
LOGIN_WINDOW_SECONDS = _env_float("LOGIN_WINDOW_SECONDS", 60.0)

# Per-account limits alone are bypassable by rotating the email on each attempt,
# and every attempt costs one scrypt derivation. This address-wide ceiling caps
# that work regardless of which accounts are targeted.
LOGIN_IP_ATTEMPTS = _env_int("LOGIN_IP_ATTEMPTS_PER_WINDOW", 30)
LOGIN_IP_WINDOW_SECONDS = _env_float("LOGIN_IP_WINDOW_SECONDS", 60.0)

REGISTER_ATTEMPTS = _env_int("REGISTER_ATTEMPTS_PER_WINDOW", 10)
REGISTER_WINDOW_SECONDS = _env_float("REGISTER_WINDOW_SECONDS", 60.0)

JOIN_ATTEMPTS = _env_int("JOIN_ATTEMPTS_PER_WINDOW", 20)
JOIN_WINDOW_SECONDS = _env_float("JOIN_WINDOW_SECONDS", 60.0)

# Single-room reads back the roster and are the enumeration-sensitive lookup.
ROOM_LOOKUP_ATTEMPTS = _env_int("ROOM_LOOKUP_ATTEMPTS_PER_WINDOW", 120)
ROOM_LOOKUP_WINDOW_SECONDS = _env_float("ROOM_LOOKUP_WINDOW_SECONDS", 60.0)

WS_TICKET_ATTEMPTS = _env_int("WS_TICKET_ATTEMPTS_PER_WINDOW", 30)
WS_TICKET_WINDOW_SECONDS = _env_float("WS_TICKET_WINDOW_SECONDS", 60.0)

# --- Graph specifications (M7) -------------------------------------------------
#
# Defaults come from the M7.1 contract §9. They are deployment settings, never a
# teacher-facing knob: raising them is a denial-of-service lever, so a client
# cannot influence them and the values below are the only authority.
#
# The sampler limits (samples per curve, render budget) are advisory here: the
# server never samples. They are documented so the client and this file cannot
# drift, and so a future server-side renderer has a number to enforce.

GRAPH_MAX_PER_LESSON = _env_int("GRAPH_MAX_PER_LESSON", 20)
GRAPH_MAX_CURVES = _env_int("GRAPH_MAX_CURVES", 6)
GRAPH_MAX_EXPRESSION_CHARS = _env_int("GRAPH_MAX_EXPRESSION_CHARS", 512)
GRAPH_MAX_AST_NODES = _env_int("GRAPH_MAX_AST_NODES", 256)
GRAPH_MAX_AST_DEPTH = _env_int("GRAPH_MAX_AST_DEPTH", 32)
GRAPH_MAX_PARAMETERS = _env_int("GRAPH_MAX_PARAMETERS", 8)
GRAPH_MAX_PARAM_MAGNITUDE = _env_float("GRAPH_MAX_PARAM_MAGNITUDE", 1_000_000.0)
GRAPH_MAX_ABS_DOMAIN = _env_float("GRAPH_MAX_ABS_DOMAIN", 1_000_000.0)
GRAPH_MIN_DOMAIN_WIDTH = _env_float("GRAPH_MIN_DOMAIN_WIDTH", 0.000001)
GRAPH_MAX_DOMAIN_WIDTH = _env_float("GRAPH_MAX_DOMAIN_WIDTH", 2_000_000.0)
GRAPH_MAX_NUMERIC_LITERAL = _env_float("GRAPH_MAX_NUMERIC_LITERAL", 1e12)
GRAPH_MAX_LABEL_CHARS = _env_int("GRAPH_MAX_LABEL_CHARS", 80)

# One graph event carries one spec. A 6-curve spec measures ~2.4 KB, so 16 KB is
# ~6x headroom and still far below the 2 MB frame budget.
GRAPH_EVENT_MAX_BYTES = _env_int("GRAPH_EVENT_MAX_BYTES", 16_000)

# A slider drag emits at most ~10 updates/s after client throttling; the server
# budget matches so a fast client is not punished for being correct.
GRAPH_UPDATE_BURST = _env_int("GRAPH_UPDATE_BURST", 20)
GRAPH_UPDATE_RATE_PER_SECOND = _env_float("GRAPH_UPDATE_RATE_PER_SECOND", 10.0)

# Expression validation is cheap but it is still a CPU path an unauthenticated
# caller must not be able to hammer.
GRAPH_VALIDATE_ATTEMPTS = _env_int("GRAPH_VALIDATE_ATTEMPTS_PER_WINDOW", 60)
GRAPH_VALIDATE_WINDOW_SECONDS = _env_float("GRAPH_VALIDATE_WINDOW_SECONDS", 60.0)

# Graph annotations. They are a separate collection from the graph specs (see
# docs/graphs.md), so they get their own budget: an annotation is append-only and
# never contends with a spec revision, but a freehand stroke is unbounded data
# unless something stops it. A pen stroke is decimated on the client to roughly
# one point per two scene pixels, so 500 points is a very long deliberate stroke
# and 40 000 points is a wall of them.
GRAPH_ANNOTATION_MAX_PER_ROOM = _env_int("GRAPH_ANNOTATION_MAX_PER_ROOM", 2_000)
GRAPH_ANNOTATION_MAX_POINTS_PER_STROKE = _env_int(
    "GRAPH_ANNOTATION_MAX_POINTS_PER_STROKE", 500
)
GRAPH_ANNOTATION_MAX_TOTAL_POINTS = _env_int("GRAPH_ANNOTATION_MAX_TOTAL_POINTS", 40_000)
GRAPH_ANNOTATION_MAX_TEXT_CHARS = _env_int("GRAPH_ANNOTATION_MAX_TEXT_CHARS", 200)
# Coordinates are graph data units. A graph's own domain is bounded by
# GRAPH_MAX_ABS_DOMAIN, and an annotation pinned outside that cannot be reached by
# panning, so the same bound applies.
GRAPH_ANNOTATION_MAX_COORDINATE = _env_float(
    "GRAPH_ANNOTATION_MAX_COORDINATE", 1_000_000.0
)
GRAPH_ANNOTATION_EVENT_MAX_BYTES = _env_int("GRAPH_ANNOTATION_EVENT_MAX_BYTES", 32_000)

# --- Access policy -------------------------------------------------------------

# Invitation links are meant to be shared for one lesson, not kept forever.
# Email verification. The request limit is keyed per account (asking for another
# link is cheap but sending mail is not), the confirm limit per address, because
# that endpoint is reachable without signing in and a guess is a token attempt.
EMAIL_VERIFICATION_REQUEST_ATTEMPTS = _env_int(
    "EMAIL_VERIFICATION_REQUEST_ATTEMPTS_PER_WINDOW", 5
)
EMAIL_VERIFICATION_REQUEST_WINDOW_SECONDS = _env_float(
    "EMAIL_VERIFICATION_REQUEST_WINDOW_SECONDS", 900.0
)
EMAIL_VERIFICATION_CONFIRM_ATTEMPTS = _env_int(
    "EMAIL_VERIFICATION_CONFIRM_ATTEMPTS_PER_WINDOW", 20
)
EMAIL_VERIFICATION_CONFIRM_WINDOW_SECONDS = _env_float(
    "EMAIL_VERIFICATION_CONFIRM_WINDOW_SECONDS", 900.0
)
EMAIL_VERIFICATION_TTL_HOURS = _env_int("EMAIL_VERIFICATION_TTL_HOURS", 24)

INVITATION_TTL_HOURS = _env_int("INVITATION_TTL_HOURS", 24)

# Waiting-room guard rails. Entries older than the TTL are pruned so an
# abandoned join request cannot hold a slot indefinitely.
WAITING_ROOM_CAPACITY = _env_int("WAITING_ROOM_CAPACITY", 50)
WAITING_ENTRY_TTL_MINUTES = _env_int("WAITING_ENTRY_TTL_MINUTES", 30)

# Bound memory if many distinct keys appear (e.g. spoofed client addresses).
_MAX_TRACKED_KEYS = 20_000
_STALE_AFTER_SECONDS = 600.0


@dataclass
class _Bucket:
    tokens: float
    updated_at: float


class RateLimiter:
    """Token bucket keyed by an arbitrary string.

    ``consume`` returns ``None`` when the caller may proceed, or the number of
    seconds until a token is available. Buckets refill continuously, so a client
    that stays under the sustained rate is never blocked, while bursts are capped
    by ``capacity``.
    """

    def __init__(self) -> None:
        self._buckets: dict[str, _Bucket] = {}
        self._lock = threading.Lock()

    def consume(
        self, key: str, *, capacity: int, refill_per_second: float
    ) -> float | None:
        if capacity <= 0:
            return 1.0
        now = time.monotonic()
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is None:
                bucket = _Bucket(tokens=float(capacity), updated_at=now)
                self._buckets[key] = bucket
            else:
                elapsed = max(0.0, now - bucket.updated_at)
                bucket.tokens = min(
                    float(capacity), bucket.tokens + elapsed * refill_per_second
                )
                bucket.updated_at = now

            if bucket.tokens >= 1.0:
                bucket.tokens -= 1.0
                allowed = True
                retry_after = None
            else:
                allowed = False
                if refill_per_second > 0:
                    retry_after = (1.0 - bucket.tokens) / refill_per_second
                else:
                    retry_after = 60.0

            if len(self._buckets) > _MAX_TRACKED_KEYS:
                self._prune_locked(now)

        if allowed:
            return None
        return retry_after

    def check(self, key: str, *, capacity: int, refill_per_second: float) -> bool:
        return self.consume(
            key, capacity=capacity, refill_per_second=refill_per_second
        ) is None

    def reset(self) -> None:
        """Clear all buckets. Used by tests to isolate rate-limit state."""
        with self._lock:
            self._buckets.clear()

    def _prune_locked(self, now: float) -> None:
        cutoff = now - _STALE_AFTER_SECONDS
        for key in [k for k, b in self._buckets.items() if b.updated_at < cutoff]:
            self._buckets.pop(key, None)


limiter = RateLimiter()


def client_key(request, suffix: str) -> str:
    """Build a rate-limit key from the caller's address.

    Note: this trusts ``request.client``. Behind a reverse proxy that does not
    rewrite the peer address, every user would share one bucket, so deployments
    must set ``--proxy-headers`` and a trusted ``--forwarded-allow-ips``.
    """
    host = request.client.host if request.client else "unknown"
    return f"{suffix}:{host}"


def enforce_http_limit(
    key: str,
    *,
    capacity: int,
    window_seconds: float,
    detail: str = "Too many requests. Please wait and try again.",
) -> None:
    refill = capacity / window_seconds if window_seconds > 0 else capacity
    retry_after = limiter.consume(key, capacity=capacity, refill_per_second=refill)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=detail,
            headers={"Retry-After": str(max(1, math.ceil(retry_after)))},
        )
