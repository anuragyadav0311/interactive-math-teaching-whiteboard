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

BOARD_MAX_ID_CHARS = 128
BOARD_MAX_NESTING_DEPTH = 12
BOARD_MAX_PAYLOAD_NODES = 50_000
BOARD_MAX_OBJECT_KEYS = 512
BOARD_MAX_STRING_CHARS = 200_000
BOARD_MAX_POINTS = 10_000
BOARD_MAX_INTEGER = 2**53
BOARD_MAX_ABS_COORDINATE = 10_000_000.0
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
GRAPH_MAX_ABS_Y_VIEW = _env_float("GRAPH_MAX_ABS_Y_VIEW", 2_000_000.0)
GRAPH_MIN_DOMAIN_WIDTH = _env_float("GRAPH_MIN_DOMAIN_WIDTH", 0.000001)
GRAPH_MAX_DOMAIN_WIDTH = _env_float("GRAPH_MAX_DOMAIN_WIDTH", 2_000_000.0)
GRAPH_MAX_NUMERIC_LITERAL = _env_float("GRAPH_MAX_NUMERIC_LITERAL", 1e12)
GRAPH_MAX_LABEL_CHARS = _env_int("GRAPH_MAX_LABEL_CHARS", 80)
# M8.U5.1 — mathematical constructions. A construction is a typed statement about
# the graph's curves, so the caps live beside the curve caps they multiply.
GRAPH_MAX_CONSTRUCTIONS = _env_int("GRAPH_MAX_CONSTRUCTIONS", 12)
GRAPH_MAX_RIEMANN_COUNT = _env_int("GRAPH_MAX_RIEMANN_COUNT", 200)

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

# --- 3D scenes (M8.3) ----------------------------------------------------------
#
# A `scene-3d` is a different card from a 2D graph and gets its own budget. The
# expression-shape limits (chars, AST nodes, AST depth, parameter count and
# magnitude, numeric literal) are deliberately *shared* with the 2D section above:
# it is one grammar, so a second set of numbers would be a second grammar.
#
# The new numbers are about geometry. A surface is a grid, so its cost is
# resolution^2 and it grows fast: 192^2 is 36 864 vertices and ~73 k triangles for
# ONE object. The ceilings below are what stops four of those from arriving in one
# payload.

GRAPH3D_MAX_OBJECTS_PER_SCENE = _env_int("GRAPH3D_MAX_OBJECTS_PER_SCENE", 8)
GRAPH3D_MAX_CONSTRUCTIONS_PER_SCENE = _env_int("GRAPH3D_MAX_CONSTRUCTIONS_PER_SCENE", 6)
GRAPH3D_MAX_SURFACES_PER_SCENE = _env_int("GRAPH3D_MAX_SURFACES_PER_SCENE", 3)

# Samples per axis for a surface. 192 is the top of the M8.1 range and the point
# where the measured frame time on software rasterisation leaves the 16.7 ms
# budget; below 32 a paraboloid is a tent.
GRAPH3D_MIN_RESOLUTION = _env_int("GRAPH3D_MIN_RESOLUTION", 8)
GRAPH3D_MAX_RESOLUTION = _env_int("GRAPH3D_MAX_RESOLUTION", 192)
GRAPH3D_DEFAULT_RESOLUTION = _env_int("GRAPH3D_DEFAULT_RESOLUTION", 64)

# Samples along a parametric curve. A curve is 1D, so it is cheap and can afford
# to be dense: 2 000 points is a smooth helix at any zoom a classroom uses.
GRAPH3D_MIN_CURVE_SAMPLES = _env_int("GRAPH3D_MIN_CURVE_SAMPLES", 8)
GRAPH3D_MAX_CURVE_SAMPLES = _env_int("GRAPH3D_MAX_CURVE_SAMPLES", 2_000)

# Aggregate geometry ceilings for one scene, enforced at validation rather than at
# render time so a refused scene never reaches a GPU.
#
# The vertex ceiling is the one that actually binds, and the numbers are chosen so
# it binds *inside* the per-scene caps rather than after them. Three surfaces at the
# maximum resolution of 192 would be 110 592 vertices — over this ceiling — while
# three at 128 are 49 152 and pass. A ceiling that could never be reached would be
# dead code pretending to be a defence, which is why it is 100 000 and not 200 000.
#
# The triangle ceiling matches the M8.1 architecture document (200 000). At the
# vertex ceiling it is not reachable (100 000 vertices of grid is ~199 000
# triangles), so it is defence in depth for a future non-grid object kind rather
# than a number that fires today. Stated plainly so nobody later "discovers" it.
GRAPH3D_MAX_TOTAL_VERTICES = _env_int("GRAPH3D_MAX_TOTAL_VERTICES", 100_000)
GRAPH3D_MAX_TOTAL_TRIANGLES = _env_int("GRAPH3D_MAX_TOTAL_TRIANGLES", 200_000)

# Coordinates. A 3D scene's axes are unbounded in principle; the visible ranges and
# every stored coordinate are bounded here for the same reason the 2D domain is:
# beyond this the renderer's depth precision is meaningless and a pick returns a
# number nobody can use.
GRAPH3D_MAX_ABS_COORDINATE = _env_float("GRAPH3D_MAX_ABS_COORDINATE", 1_000_000.0)
GRAPH3D_MIN_RANGE_WIDTH = _env_float("GRAPH3D_MIN_RANGE_WIDTH", 0.000001)
GRAPH3D_MAX_RANGE_WIDTH = _env_float("GRAPH3D_MAX_RANGE_WIDTH", 2_000_000.0)

# The evaluation budget. The server does not sample a surface for rendering, but it
# does run a bounded probe (see app/graph3d/geometry.py) to prove an expression is
# evaluable and to report an all-undefined surface as an error rather than a blank
# card. That probe is capped here so validation stays O(1) in the payload size.
GRAPH3D_PROBE_GRID = _env_int("GRAPH3D_PROBE_GRID", 9)
GRAPH3D_PROBE_MAX_EVALUATIONS = _env_int("GRAPH3D_PROBE_MAX_EVALUATIONS", 2_000)

# One scene event carries one spec. Three surfaces at 192^2 with their parameters
# measure ~1.5 KB of JSON, so 64 KB is ample headroom and still small next to the
# 2 MB frame budget.
GRAPH3D_EVENT_MAX_BYTES = _env_int("GRAPH3D_EVENT_MAX_BYTES", 64_000)

# A camera drag is the 3D analogue of a slider drag and emits more often, because
# the camera is per-client and never touches the stored spec. The stored-spec
# budget matches the 2D one: a teacher dragging a parameter should not be punished
# for a correct client.
GRAPH3D_UPDATE_BURST = _env_int("GRAPH3D_UPDATE_BURST", 20)
GRAPH3D_UPDATE_RATE_PER_SECOND = _env_float("GRAPH3D_UPDATE_RATE_PER_SECOND", 10.0)
GRAPH3D_VALIDATE_ATTEMPTS = _env_int("GRAPH3D_VALIDATE_ATTEMPTS_PER_WINDOW", 60)
GRAPH3D_VALIDATE_WINDOW_SECONDS = _env_float("GRAPH3D_VALIDATE_WINDOW_SECONDS", 60.0)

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
# Resource caps for a single room. Existing admitted members are never evicted
# when these are lowered; the limits gate new admissions/connections only.
ROOM_MAX_ADMITTED_MEMBERS = _env_int("ROOM_MAX_ADMITTED_MEMBERS", 100)
ROOM_MAX_SOCKETS_PER_ACCOUNT = _env_int("ROOM_MAX_SOCKETS_PER_ACCOUNT", 4)
ROOM_MAX_ROOM_SOCKETS = _env_int("ROOM_MAX_ROOM_SOCKETS", 200)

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
