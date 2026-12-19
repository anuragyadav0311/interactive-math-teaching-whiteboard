"""Shared scene camera basis for stored scenes and host-led view updates."""
from math import hypot, isfinite

Triple = tuple[float, float, float]
MIN_VIEW_DISTANCE = 1e-6
MIN_UP_LENGTH = 1e-9
# This is sine of the angle; keep in parity with frontend cameraGeometry.ts.
MIN_BASIS_SINE = 1e-5


def camera_geometry_issue(position: Triple, target: Triple, up: Triple) -> str | None:
    delta = tuple(p - t for p, t in zip(position, target, strict=True))
    distance = hypot(*delta)
    up_length = hypot(*up)
    if not isfinite(distance) or distance < MIN_VIEW_DISTANCE:
        return "distance"
    if not isfinite(up_length) or up_length < MIN_UP_LENGTH:
        return "up"
    x, y, z = (value / distance for value in delta)
    u, v, w = (value / up_length for value in up)
    if hypot(y*w - z*v, z*u - x*w, x*v - y*u) < MIN_BASIS_SINE:
        return "up"
    return None
