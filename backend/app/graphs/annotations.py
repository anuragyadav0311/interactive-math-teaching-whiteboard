"""Graph annotations — the durable marks a writer draws over a plot.

**Why this is not part of the graph spec.** The obvious alternative was an
``annotations`` array inside ``GraphSpec``, and it is the wrong shape for two
reasons that only show up under real use:

1. **Revision contention.** A spec write carries ``baseRevision`` and is refused
   as ``STALE_GRAPH`` when it does not match. Every stroke would be a full-spec
   write, so a teacher annotating a curve while a colleague drags the card would
   trade conflicts and silently lose strokes. Annotations are append/remove-only;
   they need their own collection and their own revision counter.
2. **Cost per stroke.** A spec write re-validates every expression server-side and
   is capped at ``GRAPH_EVENT_MAX_BYTES``. A freehand stroke would consume that
   budget for a mark that changes no mathematics.

So annotations are a separate versioned collection keyed by ``graphId``. See
``docs/graphs.md`` §6a for the decision record.

**Coordinates are graph data units**, not pixels: that is what keeps a mark
attached to the curve it was drawn on when the graph is panned, zoomed, resized or
moved on the board. ``width`` is in scene pixels, so a pen stroke keeps its weight
while the graph zooms underneath it.

**Nothing here trusts the client.** ``authorId``/``authorName`` are supplied by the
socket handler from the authenticated session, never from the payload, and the
model refuses unknown keys so a typo is a rejection rather than a dropped field.
"""

from __future__ import annotations

import math
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core import limits
from app.graph3d.evaluate import Budget, evaluate
from app.graph3d.validation_math import crosses_proven_boundary
from app.graphs.parser import parse_expression
from app.graphs.schemas import COLOR_PATTERN, GRAPH_ID_PATTERN

SCENE_TARGET_PATTERN = GRAPH_ID_PATTERN.replace("grf_", "scn_")
SURFACE_TARGET_PATTERN = r"^obj_[A-Za-z0-9_-]{1,32}$"
CoordinateSpace = Literal["graph-data", "scene-screen", "scene-surface"]

ANNOTATION_SCHEMA_VERSION = 1
ANNOTATION_ID_PATTERN = (
    r"^ann_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)

# `eraser` and `laser` are deliberately absent: the eraser is a gesture that
# removes, and the laser is a transient pointer effect. Neither is ever stored, so
# accepting them here would let a client persist something the UI cannot show.
StoredKind = Literal["pen", "highlight", "line", "arrow", "rectangle", "ellipse", "text"]

# Kinds that need at least two points to mean anything.
_SHAPE_KINDS = frozenset({"pen", "highlight", "line", "arrow", "rectangle", "ellipse"})


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ScenePointer(_Strict):
    """A camera-local room signal. This type is never accepted in a lesson."""
    sceneId: str = Field(pattern=SCENE_TARGET_PATTERN)
    viewKey: str = Field(pattern=r"^(perspective|orthographic)(,-?[0-9]+[.][0-9]{4}){11}$", max_length=200)
    kind: Literal["laser", "highlight"]
    color: str = Field(pattern=COLOR_PATTERN)
    points: list[tuple[float, float]] = Field(min_length=2, max_length=96)

    @field_validator("points", mode="before")
    @classmethod
    def _normalized_points(cls, points: Any) -> Any:
        if not isinstance(points, list) or any(
            not isinstance(point, list) or len(point) != 2 or
            any(type(axis) not in (float, int) or not 0 <= axis <= 1 for axis in point)
            for point in points
        ):
            raise ValueError("scene pointer points must be normalized pairs")
        return points


class GraphAnnotation(_Strict):
    """One durable mark over one graph.

    ``points`` is a list of ``[x, y]`` pairs rather than a list of objects: this is
    the payload-size-sensitive part of the collection, and a pair costs about a
    third of ``{"x": …, "y": …}``. A 500-point stroke is ~9 KB as pairs and ~26 KB
    as objects, which is the difference between one event and two.
    """

    id: str = Field(pattern=ANNOTATION_ID_PATTERN)
    schemaVersion: Literal[1, 2] = ANNOTATION_SCHEMA_VERSION
    graphId: str
    coordinateSpace: CoordinateSpace | None = None
    surfaceId: str | None = Field(default=None, pattern=SURFACE_TARGET_PATTERN, max_length=60)
    # Source framing for new camera-relative marks. Old marks lack this field
    # and keep their normalized viewport semantics.
    sourceAspect: float | None = Field(default=None, gt=0, le=100, allow_inf_nan=False, strict=True)
    revision: int | None = Field(default=None, ge=1, le=2_147_483_647, strict=True)
    kind: StoredKind
    # Optional inbound and always overwritten: a client has no business naming an
    # author, and requiring the field would make every client send a lie it knows
    # will be replaced. `canonical_annotation` fills both in from the session.
    authorId: str = Field(default="", max_length=36)
    authorName: str = Field(default="", max_length=80)
    color: str = Field(pattern=COLOR_PATTERN)
    width: float = Field(ge=0.5, le=40)
    points: list[list[float]] = Field(
        min_length=1,
        max_length=limits.GRAPH_ANNOTATION_MAX_POINTS_PER_STROKE,
    )
    text: str | None = Field(default=None, max_length=limits.GRAPH_ANNOTATION_MAX_TEXT_CHARS)
    createdAt: str = Field(default="", max_length=40)

    @model_validator(mode="before")
    @classmethod
    def _strict_version_two_numbers(cls, raw: Any) -> Any:
        if not isinstance(raw, dict):
            return raw
        if "schemaVersion" in raw and type(raw["schemaVersion"]) is not int:
            raise ValueError("annotation schemaVersion must be an integer")
        if raw.get("schemaVersion") != 2:
            return raw
        if type(raw.get("width")) not in (int, float):
            raise ValueError("annotation width must be a JSON number")
        points = raw.get("points")
        if not isinstance(points, list) or any(
            not isinstance(point, list) or any(type(value) not in (float, int) for value in point)
            for point in points
        ):
            raise ValueError("annotation points must contain JSON numbers")
        return raw

    @field_validator("points")
    @classmethod
    def _each_point_is_a_finite_pair(cls, value: list[list[float]]) -> list[list[float]]:
        """Check the two properties pydantic's coercion cannot give us.

        By the time this runs every element is already a float — pydantic coerced
        the pair for us, and a non-numeric string has already failed. What is left
        is what coercion silently allows and storage cannot survive:

        * **Non-finite.** ``NaN``/``inf`` serialize as bare literals that
          ``JSON.parse`` refuses, which makes the whole lesson unreadable.
        * **Unreachable.** An annotation pinned outside the graph's own coordinate
          bound can never be panned into view, so it would be stored data no one
          can see or erase.
        """
        bound = limits.GRAPH_ANNOTATION_MAX_COORDINATE
        for index, point in enumerate(value):
            if len(point) != 2:
                raise ValueError(f"points[{index}] must be an [x, y] pair")
            for coordinate in point:
                if coordinate != coordinate or coordinate in (float("inf"), float("-inf")):
                    raise ValueError(f"points[{index}] must be finite")
                if abs(coordinate) > bound:
                    raise ValueError(
                        f"points[{index}] is outside the reachable range (±{bound:g})"
                    )
        return value

    @model_validator(mode="after")
    def _shape_matches_kind(self) -> GraphAnnotation:
        if self.schemaVersion == 1:
            if self.model_fields_set & {"coordinateSpace", "surfaceId", "revision", "sourceAspect"}:
                raise ValueError("version 1 annotations use graph-data coordinates")
        elif self.coordinateSpace is None:
            raise ValueError("version 2 annotations require a coordinateSpace")

        space = self.coordinateSpace or "graph-data"
        identifier_pattern = GRAPH_ID_PATTERN if space == "graph-data" else SCENE_TARGET_PATTERN
        if re.fullmatch(identifier_pattern, self.graphId) is None:
            raise ValueError("graphId does not match the annotation coordinate space")
        if (space == "scene-surface") != (self.surfaceId is not None):
            raise ValueError("a surfaceId is required only for scene-surface annotations")
        if self.sourceAspect is not None and space != "scene-screen":
            raise ValueError("sourceAspect belongs only to scene-screen marks")
        if space == "scene-screen" and any(not 0 <= value <= 1 for point in self.points for value in point):
            raise ValueError("scene-screen points must be normalized to [0, 1]")

        if self.kind in _SHAPE_KINDS and len(self.points) < 2:
            raise ValueError(f"a {self.kind} annotation needs at least two points")
        if self.schemaVersion == 2 and self.kind in {"line", "arrow", "rectangle", "ellipse"} and len(self.points) != 2:
            raise ValueError(f"a {self.kind} annotation needs exactly two endpoints")
        if self.kind == "text":
            if len(self.points) != 1:
                raise ValueError("a text annotation needs exactly one anchor point")
            if not (self.text or "").strip():
                raise ValueError("a text annotation needs some text")
        elif self.text is not None:
            # Only text carries text. Silently keeping it on a pen stroke would
            # store data no renderer reads.
            raise ValueError(f"a {self.kind} annotation cannot carry text")
        return self


def validate_annotation(raw: Any, *, prefix: str = "annotation") -> list[str]:
    """Return human-readable errors; empty means valid.

    Mirrors ``validate_graph_spec``: a list of messages rather than an exception,
    so a socket handler can report all of them at once.
    """
    try:
        GraphAnnotation.model_validate(raw)
    except Exception as error:  # pydantic ValidationError and plain ValueErrors
        return [_message_of(error, prefix)]
    return []


def _message_of(error: Exception, prefix: str) -> str:
    errors = getattr(error, "errors", None)
    if callable(errors):
        try:
            first = errors()[0]
            location = ".".join(str(part) for part in first.get("loc", ()))
            detail = first.get("msg", "is not valid")
            return f"{prefix}.{location}: {detail}" if location else f"{prefix}: {detail}"
        except Exception:
            pass
    return f"{prefix}: {error}"


def parse_annotation(raw: Any) -> GraphAnnotation:
    return GraphAnnotation.model_validate(raw)


def annotation_target_error(annotation: GraphAnnotation, target: dict[str, Any] | None) -> str | None:
    """Validate against the authoritative graph or scene, independently of the id format."""
    if target is None or target.get("id") != annotation.graphId:
        return "The annotation target is not in this room."
    expected = "cartesian-function-2d" if annotation.coordinateSpace in (None, "graph-data") else "scene-3d"
    if target.get("kind") != expected or target.get("schemaVersion") != 1:
        return "The annotation coordinate space does not match its target."
    if annotation.coordinateSpace == "scene-surface":
        objects = target.get("definition", {}).get("objects", [])
        surface = next(
            (obj for obj in objects if obj.get("id") == annotation.surfaceId and obj.get("kind") == "surface"),
            None,
        )
        if surface is None:
            return "The referenced surface does not exist in this scene."
        domain = surface["domain"]
        if any(not (domain["x"]["min"] <= x <= domain["x"]["max"] and
                    domain["y"]["min"] <= y <= domain["y"]["max"]) for x, y in annotation.points):
            return "The annotation is outside the referenced surface domain."
    return None


def surface_geometry_error(annotation: GraphAnnotation, target: dict[str, Any]) -> str | None:
    """Check a new surface gesture with the same bounded evaluator as the scene."""
    if annotation.coordinateSpace != "scene-surface":
        return None
    if annotation.kind not in {"pen", "text"}:
        return "Only pen strokes and text labels can attach to a surface."
    definition = target["definition"]
    surface = next(obj for obj in definition["objects"] if obj["id"] == annotation.surfaceId)
    if not surface.get("visible", True):
        return "The annotation target surface is hidden."
    bindings = {parameter["name"]: parameter["value"] for parameter in definition["parameters"]}
    ast = parse_expression(surface["expression"], bindings, ("x", "y")).ast
    budget = Budget(limit=200_000)
    samples = list(annotation.points)
    for (x0, y0), (x1, y1) in zip(annotation.points, annotation.points[1:]):
        if crosses_proven_boundary(ast, (x0, y0), (x1, y1), bindings):
            return "The annotation crosses a singularity or an unresolved surface boundary."
        samples.extend((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t) for t in (0.25, 0.5, 0.75))
    for x, y in samples:
        height = evaluate(ast, {"x": x, "y": y}, bindings, budget=budget)
        if not math.isfinite(height) or abs(height) > 1e9:
            return "The annotation touches an undefined or undrawable surface location."
    return None


def canonical_annotation(
    annotation: GraphAnnotation,
    *,
    author_id: str,
    author_name: str,
    created_at: str,
) -> dict[str, Any]:
    """Stored/broadcast form: the model with server-authored authorship.

    The payload's own ``authorId``/``authorName``/``createdAt`` are overwritten, so
    a client cannot attribute a mark to someone else.
    """
    payload = annotation.model_dump(mode="json", exclude={"coordinateSpace", "surfaceId", "revision"}
                                    if annotation.schemaVersion == 1 else set())
    if annotation.sourceAspect is None:
        payload.pop("sourceAspect", None)
    if annotation.schemaVersion == 2:
        if annotation.surfaceId is None:
            payload.pop("surfaceId", None)
        if annotation.revision is None:
            payload.pop("revision", None)
    payload["authorId"] = author_id
    payload["authorName"] = author_name
    payload["createdAt"] = created_at
    return payload


def total_points(annotations: list[dict[str, Any]]) -> int:
    total = 0
    for annotation in annotations:
        points = annotation.get("points")
        if isinstance(points, list):
            total += len(points)
    return total


def validate_collection(raw: Any) -> list[str]:
    """Validate a whole collection from a lesson save.

    The lesson is the durable copy, so this is the path that has to be strict:
    every annotation is checked, and the aggregate budgets are enforced here as
    well as on the socket, because a save is the one request that can introduce
    thousands of them at once.
    """
    if raw is None:
        return []
    if not isinstance(raw, list):
        return ["graph_annotations must be a list"]
    if len(raw) > limits.GRAPH_ANNOTATION_MAX_PER_ROOM:
        return [
            "graph_annotations holds more than "
            f"{limits.GRAPH_ANNOTATION_MAX_PER_ROOM} annotations"
        ]

    errors: list[str] = []
    seen: set[str] = set()
    points = 0
    for index, item in enumerate(raw):
        item_errors = validate_annotation(item, prefix=f"graph_annotations[{index}]")
        if item_errors:
            errors.extend(item_errors)
            continue
        identifier = item.get("id") if isinstance(item, dict) else None
        if isinstance(identifier, str):
            if identifier in seen:
                errors.append(f"graph_annotations[{index}].id: duplicate id {identifier}")
            seen.add(identifier)
        item_points = item.get("points") if isinstance(item, dict) else None
        if isinstance(item_points, list):
            points += len(item_points)
    if points > limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS:
        errors.append(
            "graph_annotations holds more than "
            f"{limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS} points in total"
        )
    return errors
