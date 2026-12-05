"""Probe: server-side 3D validation, measured.

Answers three questions the M8.C1 brief asks, against the real validator:

1. Can a sparse evaluability probe falsely reject a scene whose valid region is
   real but narrower than the probe grid?
2. Can a ``plane`` object carry a nonlinear expression and be accepted, only to be
   rendered as a flat quad?
3. What does the probe actually cover, numerically?

Run from ``backend/``:

    .venv/bin/python ../docs/audits/diagnostics/graph3d_backend.py

This imports the validator directly. It opens no database and starts no server.
"""

from __future__ import annotations

import copy
import math
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))

from app.core import limits  # noqa: E402
from app.graph3d import validate_scene_spec  # noqa: E402
from app.graph3d.geometry import probe_curve, probe_plane, probe_surface  # noqa: E402
from app.graph3d.schemas import variables_for_kind  # noqa: E402
from app.graphs.parser import parse_expression  # noqa: E402


def parse3d(expression: str, kind: str):
    """Parse with the variable set the object kind allows, as the validator does."""
    return parse_expression(expression, (), variables_for_kind(kind)).ast



def scene(objects: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": "scn_1234abcd-1234-4234-8234-123456789abc",
        "schemaVersion": 1,
        "kind": "scene-3d",
        "definition": {
            "range": {
                "x": {"min": -3, "max": 3},
                "y": {"min": -3, "max": 3},
                "z": {"min": -2, "max": 6},
            },
            "parameters": [],
            "objects": objects,
            "camera": {"position": [8, -8, 6], "target": [0, 0, 0]},
        },
        "placement": {"x": 0, "y": 0, "width": 640, "height": 480, "zIndex": 0},
    }


def surface(expression: str, domain: float = 10.0, resolution: int = 64) -> dict[str, Any]:
    return {
        "id": "obj_s1",
        "kind": "surface",
        "expression": expression,
        "domain": {"x": {"min": -domain, "max": domain}, "y": {"min": -domain, "max": domain}},
        "resolution": resolution,
        "style": {"color": "#2563eb"},
    }


def plane(expression: str, domain: float = 10.0) -> dict[str, Any]:
    return {
        "id": "obj_pl1",
        "kind": "plane",
        "expression": expression,
        "domain": {"x": {"min": -domain, "max": domain}, "y": {"min": -domain, "max": domain}},
        "style": {"color": "#16a34a"},
    }


def curve(x: str, y: str, z: str, t_min: float = -2.0, t_max: float = 2.0, samples: int = 400) -> dict[str, Any]:
    return {
        "id": "obj_c1",
        "kind": "curve",
        "x": x,
        "y": y,
        "z": z,
        "tRange": {"min": t_min, "max": t_max},
        "samples": samples,
        "style": {"color": "#dc2626"},
    }


def codes(spec: dict[str, Any]) -> list[str]:
    return [error.code for error in validate_scene_spec(spec)]


def rule(title: str) -> None:
    print("")
    print(title)
    print("-" * len(title))


def main() -> int:
    print(f"GRAPH3D_PROBE_GRID = {limits.GRAPH3D_PROBE_GRID}")
    print(f"GRAPH3D_PROBE_MAX_EVALUATIONS = {limits.GRAPH3D_PROBE_MAX_EVALUATIONS}")
    print(f"GRAPH3D_MAX_ABS_COORDINATE = {limits.GRAPH3D_MAX_ABS_COORDINATE}")

    # ------------------------------------------------------------------ 1
    rule("1. A narrow but real valid region, off the probe grid")
    for label, expression, centre in [
        ("disc r=0.01 at the origin", "sqrt(0.0001 - x^2 - y^2)", (0.0, 0.0)),
        ("disc r=0.01 at (1.3, 0.7)", "sqrt(0.0001 - (x-1.3)^2 - (y-0.7)^2)", (1.3, 0.7)),
        ("disc r=0.5 at (1.3, 0.7)", "sqrt(0.25 - (x-1.3)^2 - (y-0.7)^2)", (1.3, 0.7)),
    ]:
        spec = scene([surface(expression, domain=10.0)])
        found = codes(spec)
        ast = parse3d(expression, "surface")
        probe = probe_surface(ast, x_min=-10, x_max=10, y_min=-10, y_max=10)
        print(
            f"  {label:34s} probe defined={probe.summary.defined:2d}/"
            f"{probe.summary.evaluated:2d} coverage={probe.coverage:.3f} "
            f"validator={found or ['accepted']}"
        )
        if centre != (0.0, 0.0) and "EMPTY_SURFACE" in found:
            print("     ^ refused, though the surface exists: a false rejection")

    # ------------------------------------------------------------------ 2
    rule("2. A plane carrying a nonlinear expression")
    for expression in ["2x - 3y + 1", "x^2 + y^2", "sin(x)*cos(y)", "exp(x)"]:
        spec = scene([plane(expression)])
        found = codes(spec)
        ast = parse3d(expression, "surface")
        probe = probe_plane(ast, x_min=-10, x_max=10, y_min=-10, y_max=10)
        # How far the four-corner quad is from the true surface at the centre?
        centre = probe_surface(ast, x_min=-10, x_max=10, y_min=-10, y_max=10, grid=3)
        print(
            f"  plane z={expression:16s} validator={found or ['accepted']} "
            f"corners={[round(v, 3) for v in (probe.summary.minimum, probe.summary.maximum)]} "
            f"centre z={centre.summary.minimum if centre.summary.defined else None}"
        )

    # ------------------------------------------------------------------ 3
    rule("3. Probe coverage of a legitimate surface")
    for expression in ["x^2 + y^2", "sin(x)*cos(y)", "1/(x*y)", "sqrt(x)"]:
        ast = parse3d(expression, "surface")
        probe = probe_surface(ast, x_min=-2, x_max=2, y_min=-2, y_max=2)
        print(
            f"  {expression:14s} defined={probe.summary.defined:2d} "
            f"undefined={probe.summary.undefined:2d} nonfinite={probe.summary.non_finite:2d} "
            f"coverage={probe.coverage:.3f} "
            f"range=[{probe.summary.minimum:.4g}, {probe.summary.maximum:.4g}]"
            if probe.summary.defined
            else f"  {expression:14s} all undefined"
        )

    # ------------------------------------------------------------------ 4
    rule("4. Parametric curve whose singularity falls between probe samples")
    for label, payload in [
        ("(t, 1/t, t) on [-2,2]", curve("t", "1/t", "t")),
        ("(t, 1/t, t) on [0.5,2]", curve("t", "1/t", "t", 0.5, 2.0)),
        ("(t, tan(t), t) on [-2,2]", curve("t", "tan(t)", "t")),
    ]:
        spec = scene([payload])
        found = codes(spec)
        components = tuple(parse3d(payload[key], "curve") for key in ("x", "y", "z"))
        probe = probe_curve(components, t_min=payload["tRange"]["min"], t_max=payload["tRange"]["max"])
        print(
            f"  {label:26s} probe defined={probe.summary.defined:3d} "
            f"undefined={probe.summary.undefined:3d} validator={found or ['accepted']}"
        )

    # ------------------------------------------------------------------ 5
    rule("5. Is a nonlinear plane detectable at all?")
    # If the four-corner quad is flat, the renderer's planeGeometry output is the
    # linear interpolant. Compare its midpoint with the true value.
    for expression, true_centre in [("x^2 + y^2", 0.0), ("sin(x)*cos(y)", 0.0), ("exp(x)", 1.0)]:
        ast = parse3d(expression, "surface")
        from app.graph3d.evaluate import evaluate

        corners = [
            evaluate(ast, {"x": -10.0, "y": -10.0}),
            evaluate(ast, {"x": 10.0, "y": -10.0}),
            evaluate(ast, {"x": 10.0, "y": 10.0}),
            evaluate(ast, {"x": -10.0, "y": 10.0}),
        ]
        quad_centre = sum(corners) / 4.0
        truth = evaluate(ast, {"x": 0.0, "y": 0.0})
        print(
            f"  z={expression:14s} corner mean={quad_centre:12.4g} true z(0,0)={truth:12.4g} "
            f"error={abs(quad_centre - truth):.4g}"
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
