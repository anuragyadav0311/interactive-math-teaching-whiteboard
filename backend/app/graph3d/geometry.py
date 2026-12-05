"""Bounded geometry probes — enough evaluation to validate, never enough to render.

The server does not draw. It runs a **fixed-size probe** over each object's domain
so it can answer three questions a structural check cannot:

1. Is this expression evaluable at all? (``sin(x) +`` parses badly; ``sqrt(-1)``
   parses fine and has no value.)
2. Is it undefined *everywhere* on the declared domain? A surface that draws nothing
   is a mistake worth reporting at save time, not a blank card discovered in class.
3. What range does it actually take? That is what tells a teacher their surface runs
   from 0 to 10^6 and will therefore fill the whole card.

The probe is capped at ``GRAPH3D_PROBE_GRID`` squared evaluations per surface, so its
cost is independent of the payload and cannot be used as a CPU lever. It is
deliberately *not* the mesh: the mesh is the client's job, at the client's
resolution, and duplicating it here would put two geometry implementations in the
repository.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from app.core import limits
from app.graph3d.evaluate import Budget, ProbeSummary, evaluate
from app.graphs.parser import Node


def _grid(interval_min: float, interval_max: float, count: int) -> list[float]:
    if count <= 1:
        return [interval_min]
    step = (interval_max - interval_min) / (count - 1)
    return [interval_min + index * step for index in range(count)]


@dataclass
class SurfaceProbe:
    summary: ProbeSummary
    """Fraction of probed corners that produced a usable number."""
    coverage: float

    def as_dict(self) -> dict[str, object]:
        payload = self.summary.as_dict()
        payload["coverage"] = round(self.coverage, 4)
        return payload


def probe_surface(
    ast: Node,
    *,
    x_min: float,
    x_max: float,
    y_min: float,
    y_max: float,
    parameters: dict[str, float] | None = None,
    grid: int | None = None,
) -> SurfaceProbe:
    """Evaluate ``z = f(x, y)`` on a small fixed grid."""
    size = grid if grid is not None else limits.GRAPH3D_PROBE_GRID
    size = max(2, min(33, size))
    budget = Budget(limit=limits.GRAPH3D_PROBE_MAX_EVALUATIONS)
    summary = ProbeSummary()

    xs = _grid(x_min, x_max, size)
    ys = _grid(y_min, y_max, size)
    bindings = parameters or {}

    for y in ys:
        for x in xs:
            if not budget.spend(1):
                summary.budget_exceeded = True
                break
            summary.note(evaluate(ast, {"x": x, "y": y}, bindings))
        if budget.exceeded:
            break

    coverage = summary.defined / summary.evaluated if summary.evaluated else 0.0
    return SurfaceProbe(summary=summary, coverage=coverage)


def probe_curve(
    components: tuple[Node, Node, Node],
    *,
    t_min: float,
    t_max: float,
    parameters: dict[str, float] | None = None,
    samples: int | None = None,
) -> SurfaceProbe:
    """Evaluate ``(x(t), y(t), z(t))`` on a small fixed grid of ``t``."""
    count = samples if samples is not None else limits.GRAPH3D_PROBE_GRID * 4
    count = max(2, min(256, count))
    budget = Budget(limit=limits.GRAPH3D_PROBE_MAX_EVALUATIONS)
    summary = ProbeSummary()
    bindings = parameters or {}

    for t in _grid(t_min, t_max, count):
        if not budget.spend(len(components)):
            summary.budget_exceeded = True
            break
        values = [evaluate(node, {"t": t}, bindings) for node in components]
        # A point is defined only if every component is: half a coordinate is not
        # a location, so the sample counts as undefined rather than three separate
        # numbers.
        if any(math.isnan(value) or math.isinf(value) for value in values):
            summary.evaluated += 1
            summary.undefined += 1
            continue
        summary.note(max(values, key=abs))

    coverage = summary.defined / summary.evaluated if summary.evaluated else 0.0
    return SurfaceProbe(summary=summary, coverage=coverage)


@dataclass
class PointProbe:
    values: tuple[float, float, float] | None
    reason: str | None = None

    def as_dict(self) -> dict[str, object]:
        return {
            "values": None if self.values is None else list(self.values),
            "reason": self.reason,
        }


def probe_point(
    components: tuple[Node, Node, Node],
    parameters: dict[str, float] | None = None,
) -> PointProbe:
    """A point has no variable, so it is one evaluation per component."""
    bindings = parameters or {}
    values = tuple(evaluate(node, {}, bindings) for node in components)
    if any(math.isnan(value) or math.isinf(value) for value in values):
        return PointProbe(values=None, reason="undefined")
    if any(abs(value) > limits.GRAPH3D_MAX_ABS_COORDINATE for value in values):
        return PointProbe(values=None, reason="out-of-range")
    return PointProbe(values=values)  # type: ignore[arg-type]


def probe_plane(
    ast: Node,
    *,
    x_min: float,
    x_max: float,
    y_min: float,
    y_max: float,
    parameters: dict[str, float] | None = None,
) -> SurfaceProbe:
    """A plane is flat, so its four corners are exact — no grid needed."""
    budget = Budget(limit=4)
    summary = ProbeSummary()
    bindings = parameters or {}
    for y in (y_min, y_max):
        for x in (x_min, x_max):
            if not budget.spend(1):
                summary.budget_exceeded = True
                break
            summary.note(evaluate(ast, {"x": x, "y": y}, bindings))
    coverage = summary.defined / summary.evaluated if summary.evaluated else 0.0
    return SurfaceProbe(summary=summary, coverage=coverage)


def estimate_geometry(
    *, surfaces: list[int], curve_samples: list[int]
) -> dict[str, int]:
    """Vertices and triangles a scene would produce at its declared resolutions.

    Same arithmetic the client uses in ``checkSceneBudget``: a surface at resolution
    ``n`` is ``n²`` vertices and ``2(n-1)²`` triangles. Stated once here so the
    validator and the documentation quote one formula.
    """
    vertices = sum(resolution * resolution for resolution in surfaces)
    vertices += sum(samples for samples in curve_samples)
    triangles = sum(2 * (resolution - 1) ** 2 for resolution in surfaces)
    return {"vertices": vertices, "triangles": triangles}
