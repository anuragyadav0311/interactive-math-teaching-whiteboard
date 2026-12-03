"""Make request-validation failures safe to serialise.

Pydantic rejects a non-finite number (``NaN``/``Infinity``) correctly, but the
default 422 response echoes the offending input, and Python's JSON encoder
refuses to serialise those values — so the rejection itself crashed with a 500.
This scrubs non-finite floats out of the error payload so a malformed request
always produces a clean 422.
"""

from math import isfinite
from typing import Any

from fastapi.exceptions import RequestValidationError


def _scrub(value: Any) -> Any:
    if isinstance(value, float) and not isfinite(value):
        # "nan" / "inf" / "-inf": keep the information, drop the invalid literal.
        return str(value)
    if isinstance(value, dict):
        return {key: _scrub(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_scrub(item) for item in value]
    return value


def sanitized_errors(exc: RequestValidationError) -> list[dict[str, Any]]:
    return _scrub(exc.errors())
