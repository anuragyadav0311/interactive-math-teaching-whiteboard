"""Server-side validation for the ephemeral highlight and laser channels (C-05).

The highlight channel is non-destructive, but it is still shared room state: a
malformed or oversized payload must never reach the broadcast, and a participant
must never be able to reach another participant's strokes or native ink. Every
mutation is validated in full before anything is stored (atomic reject), and the
laser channel is validated per batch and never stored.
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable
from typing import Any
from app.graph3d.schemas import SCENE_3D_KIND
from app.graphs.schemas import CARTESIAN_2D_KIND

ID_PATTERN = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
HEX_COLOR_PATTERN = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
GESTURE_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

MAX_STROKES_PER_USER = 200
MAX_POINTS_PER_STROKE = 4096
MAX_TOTAL_POINTS_PER_USER = 50_000
MAX_ROOM_STROKES = 2000
MAX_ROOM_POINTS = 150_000
MIN_STROKE_WIDTH = 1.0
MAX_STROKE_WIDTH = 64.0
MAX_COORD = 1_000_000.0
MAX_FUTURE_MS = 60_000

MAX_LASER_POINTS_PER_BATCH = 64
MAX_LASER_COORD = 1_000_000.0

STROKE_KEYS = frozenset({"id", "color", "width", "points", "graphId", "createdAt", "aboveGraphs", "viewKey"})
VIEW_KEY_PATTERN = re.compile(r"^(perspective|orthographic)(,-?[0-9]+[.][0-9]{4}){11}$")
POINT_KEYS = frozenset({"x", "y"})
LASER_KEYS = frozenset({"gestureId", "points", "ended", "graphId", "space"})


class HighlightValidationError(ValueError):
    """A highlight or laser payload failed validation."""


def _finite_number(value: Any, label: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise HighlightValidationError(f"{label} must be a number.")
    try:
        number = float(value)
    except OverflowError as exc:
        raise HighlightValidationError(f"{label} must be finite.") from exc
    if not math.isfinite(number):
        raise HighlightValidationError(f"{label} must be finite.")
    return number


def validate_highlight_stroke(
    raw: Any,
    *,
    now_ms: int,
    graph_kind: Callable[[str], str | None] | None = None,
) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise HighlightValidationError("Each highlight stroke must be an object.")
    unexpected = set(raw) - STROKE_KEYS
    if unexpected:
        raise HighlightValidationError(
            f"Unsupported highlight stroke field(s): {', '.join(sorted(unexpected))}."
        )

    stroke_id = raw.get("id")
    if not isinstance(stroke_id, str) or not ID_PATTERN.fullmatch(stroke_id):
        raise HighlightValidationError("Highlight stroke id is invalid.")

    color = raw.get("color")
    if not isinstance(color, str) or not HEX_COLOR_PATTERN.fullmatch(color):
        raise HighlightValidationError("Highlight stroke color is invalid.")

    width = _finite_number(raw.get("width"), "Highlight stroke width")
    if width < MIN_STROKE_WIDTH or width > MAX_STROKE_WIDTH:
        raise HighlightValidationError("Highlight stroke width is out of range.")

    points = raw.get("points")
    if not isinstance(points, list) or not points or len(points) > MAX_POINTS_PER_STROKE:
        raise HighlightValidationError("Highlight stroke points are missing or too many.")
    normalized_points: list[dict[str, float]] = []
    for index, point in enumerate(points):
        if not isinstance(point, dict) or not POINT_KEYS.issuperset(point):
            raise HighlightValidationError(
                f"Highlight point {index} has an unsupported structure."
            )
        x = _finite_number(point.get("x"), "Highlight point x")
        y = _finite_number(point.get("y"), "Highlight point y")
        if abs(x) > MAX_COORD or abs(y) > MAX_COORD:
            raise HighlightValidationError("Highlight point is out of range.")
        normalized_points.append({"x": x, "y": y})

    stroke: dict[str, Any] = {
        "id": stroke_id,
        "color": color,
        "width": width,
        "points": normalized_points,
    }

    graph_id = raw.get("graphId")
    if graph_id is not None:
        if not isinstance(graph_id, str) or not ID_PATTERN.fullmatch(graph_id):
            raise HighlightValidationError("Highlight graph id is invalid.")
        expected = SCENE_3D_KIND if raw.get("viewKey") is not None else CARTESIAN_2D_KIND
        if graph_kind is not None and graph_kind(graph_id) != expected:
            raise HighlightValidationError("Highlight references an unknown or incompatible graph.")
        stroke["graphId"] = graph_id

    view_key = raw.get("viewKey")
    if view_key is not None:
        if graph_id is None or not isinstance(view_key, str) or len(view_key) > 200 or not VIEW_KEY_PATTERN.fullmatch(view_key):
            raise HighlightValidationError("Highlight view key is invalid.")
        if any(not (0 <= p["x"] <= 1 and 0 <= p["y"] <= 1) for p in normalized_points):
            raise HighlightValidationError("View highlights require normalized screen coordinates.")
        stroke["viewKey"] = view_key

    placements = raw.get("aboveGraphs")
    if placements is not None:
        if graph_id is not None or not isinstance(placements, list) or len(placements) > 64:
            raise HighlightValidationError("Highlight placements are invalid.")
        normalized_placements = []
        seen_graphs = set()
        for entry in placements:
            if not isinstance(entry, dict) or set(entry) != {"graphId", "placement"}:
                raise HighlightValidationError("Highlight placement structure is invalid.")
            target = entry["graphId"]
            values = entry["placement"]
            if not isinstance(target, str) or not ID_PATTERN.fullmatch(target) or target in seen_graphs or (
                graph_kind is not None and graph_kind(target) not in {CARTESIAN_2D_KIND, SCENE_3D_KIND}
            ):
                raise HighlightValidationError("Highlight placement graph is invalid.")
            if not isinstance(values, list) or len(values) != 5:
                raise HighlightValidationError("Highlight placement bounds are invalid.")
            bounds = [_finite_number(value, "Highlight placement bound") for value in values]
            if any(abs(value) > MAX_COORD for value in bounds) or bounds[2] <= 0 or bounds[3] <= 0:
                raise HighlightValidationError("Highlight placement bounds are out of range.")
            seen_graphs.add(target)
            normalized_placements.append({"graphId": target, "placement": bounds})
        stroke["aboveGraphs"] = normalized_placements

    created_at = raw.get("createdAt")
    if created_at is not None:
        stamp = _finite_number(created_at, "Highlight createdAt")
        if stamp < 0 or stamp > now_ms + MAX_FUTURE_MS:
            raise HighlightValidationError("Highlight createdAt is out of range.")
        stroke["createdAt"] = stamp

    return stroke


def validate_highlight_list(
    raw_strokes: Any,
    *,
    user_id: str,
    existing_layers: dict[str, dict[str, Any]],
    now_ms: int,
    graph_kind: Callable[[str], str | None] | None = None,
) -> list[dict[str, Any]]:
    """Validate one participant's complete layer and the room-wide budgets."""
    if not isinstance(raw_strokes, list):
        raise HighlightValidationError("strokes must be a list.")
    if len(raw_strokes) > MAX_STROKES_PER_USER:
        raise HighlightValidationError("Too many highlight strokes for one participant.")

    seen: set[str] = set()
    normalized: list[dict[str, Any]] = []
    for raw in raw_strokes:
        stroke = validate_highlight_stroke(raw, now_ms=now_ms, graph_kind=graph_kind)
        if stroke["id"] in seen:
            raise HighlightValidationError("Highlight stroke ids must be unique.")
        seen.add(stroke["id"])
        normalized.append(stroke)

    validate_highlight_budget(normalized, user_id=user_id, existing_layers=existing_layers)
    return normalized


def validate_highlight_budget(
    strokes: list[dict[str, Any]],
    *,
    user_id: str,
    existing_layers: dict[str, dict[str, Any]],
) -> None:
    if len(strokes) > MAX_STROKES_PER_USER:
        raise HighlightValidationError("Too many highlight strokes for one participant.")
    points_total = sum(len(stroke["points"]) for stroke in strokes)
    if points_total > MAX_TOTAL_POINTS_PER_USER:
        raise HighlightValidationError("Too many highlight points for one participant.")
    room_strokes = len(strokes)
    room_points = points_total
    for owner_id, layer in existing_layers.items():
        if owner_id == user_id or not isinstance(layer, dict):
            continue
        strokes = layer.get("strokes")
        if not isinstance(strokes, list):
            continue
        room_strokes += len(strokes)
        for stroke in strokes:
            if isinstance(stroke, dict) and isinstance(stroke.get("points"), list):
                room_points += len(stroke["points"])
    if room_strokes > MAX_ROOM_STROKES:
        raise HighlightValidationError("Room highlight stroke budget reached.")
    if room_points > MAX_ROOM_POINTS:
        raise HighlightValidationError("Room highlight point budget reached.")


def validate_laser_payload(
    payload: Any,
    *,
    graph_matches: Callable[[str, str], bool] | None = None,
) -> dict[str, Any]:
    """Validate a bounded pointer batch. Identity is never read from the client."""
    if not isinstance(payload, dict):
        raise HighlightValidationError("Laser payload must be an object.")
    unexpected = set(payload) - LASER_KEYS
    if unexpected:
        raise HighlightValidationError("Unsupported laser payload field.")

    space = payload.get("space", "board")
    if space not in ("board", "graph-data", "scene-view"):
        raise HighlightValidationError("Unsupported laser coordinate space.")

    gesture_id = payload.get("gestureId")
    if not isinstance(gesture_id, str) or not GESTURE_PATTERN.fullmatch(gesture_id):
        raise HighlightValidationError("Laser gesture id is invalid.")

    ended = payload.get("ended", False)
    if not isinstance(ended, bool):
        raise HighlightValidationError("Laser ended flag is invalid.")

    points = payload.get("points")
    if not isinstance(points, list) or len(points) > MAX_LASER_POINTS_PER_BATCH:
        raise HighlightValidationError("Laser point batch is missing or too large.")
    if not points and not ended:
        raise HighlightValidationError("Laser batch has no points.")

    normalized_points: list[list[float]] = []
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            raise HighlightValidationError("Laser point must be a coordinate pair.")
        x = _finite_number(point[0], "Laser x")
        y = _finite_number(point[1], "Laser y")
        if abs(x) > MAX_LASER_COORD or abs(y) > MAX_LASER_COORD:
            raise HighlightValidationError("Laser point is out of range.")
        if space == "scene-view" and not (0 <= x <= 1 and 0 <= y <= 1):
            raise HighlightValidationError("Scene view pointer must use normalized coordinates.")
        normalized_points.append([x, y])

    result: dict[str, Any] = {
        "space": space,
        "gestureId": gesture_id,
        "points": normalized_points,
        "ended": ended,
    }
    graph_id = payload.get("graphId")
    if space != "board":
        if not isinstance(graph_id, str) or not ID_PATTERN.fullmatch(graph_id):
            raise HighlightValidationError("Laser graph id is invalid.")
        if graph_matches is not None and not graph_matches(graph_id, space):
            raise HighlightValidationError("Laser references an unknown or incompatible graph.")
        result["graphId"] = graph_id
    elif graph_id is not None:
        raise HighlightValidationError("Board laser cannot reference a graph.")
    return result
