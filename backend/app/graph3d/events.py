"""Where a 3D scene payload enters the system, and the two budgets it meets first.

`validate_scene_spec` judges a *parsed* scene. A real payload arrives as bytes from
an unauthenticated-or-not socket, and two checks have to happen before any of that
work: is it too big, and is this caller asking too often.

Both are here rather than in a router because M8.3 has no router yet. That is not a
reason to leave the limits unimplemented — a constant nothing enforces is a comment.
M8.4's endpoint calls `validate_scene_event` and gets the whole boundary, and these
tests hold it down in the meantime.

The order is deliberate: **rate, then size, then structure**. A caller who is over
their budget burns a token even if the payload is also oversized, which is what makes
the rate limit a rate limit rather than something a well-shaped request can sidestep.
"""

from __future__ import annotations

import json
import math
from typing import Any

from app.core import limits
from app.graph3d.validate import validate_scene_spec
from app.graphs.grammar import GraphError


def scene_event_size(raw: Any) -> int:
    """Serialised byte size of a payload, for the event budget.

    Measured on the canonical form rather than on the wire bytes: two clients that
    send the same scene with different key order must be judged the same, and the
    canonical form is what would actually be stored.

    Returns ``-1`` for a payload that cannot be serialised at all (a cycle, a
    non-JSON type, or nesting deep enough to exhaust the encoder). The caller treats
    that as a refusal rather than guessing a size.
    """
    try:
        return len(
            json.dumps(
                raw,
                sort_keys=True,
                separators=(",", ":"),
                ensure_ascii=False,
                allow_nan=False,
            ).encode("utf-8")
        )
    except (TypeError, ValueError, RecursionError):
        return -1


def validate_scene_event(
    raw: Any,
    *,
    account_key: str | None = None,
    rate_limit: bool = True,
) -> list[GraphError]:
    """The full ingress check for one scene payload.

    ``account_key`` enables the per-account rate limit; passing ``None`` skips it,
    which is what an internal caller (a migration, a test) wants and what a network
    caller must never be allowed to do.
    """
    if rate_limit and account_key is not None:
        refill = (
            limits.GRAPH3D_VALIDATE_ATTEMPTS / limits.GRAPH3D_VALIDATE_WINDOW_SECONDS
            if limits.GRAPH3D_VALIDATE_WINDOW_SECONDS > 0
            else float(limits.GRAPH3D_VALIDATE_ATTEMPTS)
        )
        retry_after = limits.limiter.consume(
            f"graph3d_validate:{account_key}",
            capacity=limits.GRAPH3D_VALIDATE_ATTEMPTS,
            refill_per_second=refill,
        )
        if retry_after is not None:
            return [
                GraphError(
                    code="RATE_LIMITED",
                    message=(
                        "Too many 3D scene validations. Try again in "
                        f"{max(1, math.ceil(retry_after))} seconds."
                    ),
                )
            ]

    size = scene_event_size(raw)
    if size < 0:
        return [
            GraphError(
                code="INVALID_FIELD",
                message="This payload is not serialisable as JSON.",
            )
        ]
    if size > limits.GRAPH3D_EVENT_MAX_BYTES:
        return [
            GraphError(
                code="PAYLOAD_TOO_LARGE",
                message=(
                    f"This scene is {size} bytes; the limit is "
                    f"{limits.GRAPH3D_EVENT_MAX_BYTES}. Lower a surface's resolution "
                    "or split the scene."
                ),
            )
        ]

    return validate_scene_spec(raw)
