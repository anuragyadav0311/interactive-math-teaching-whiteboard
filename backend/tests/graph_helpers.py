"""Builders for graph payloads used across the graph tests.

Kept separate so a test says what it is varying (one expression, one domain) and
not how a spec is shaped.
"""

from __future__ import annotations

import uuid
from typing import Any


def new_graph_id() -> str:
    """A client-minted id in the documented format (uuid4 with a prefix)."""
    return f"grf_{uuid.uuid4()}"


def curve(
    expression: str = "2x + 3",
    *,
    curve_id: str = "cur_a1",
    **overrides: Any,
) -> dict:
    data: dict[str, Any] = {
        "id": curve_id,
        "expression": expression,
        "label": "y = 2x + 3",
        "visible": True,
        "style": {"color": "#2563eb", "width": 2, "dash": "solid"},
    }
    data.update(overrides)
    return data


def graph_spec(
    *,
    identifier: str | None = None,
    curves: list[dict] | None = None,
    parameters: list[dict] | None = None,
    domain: dict | None = None,
    y_range: dict | None = None,
    view: dict | None = None,
    **overrides: Any,
) -> dict:
    spec: dict[str, Any] = {
        "id": identifier or new_graph_id(),
        "schemaVersion": 1,
        "kind": "cartesian-function-2d",
        "definition": {
            "independentVariable": "x",
            "domain": domain or {"min": -10, "max": 10},
            "yRange": y_range,
            "parameters": parameters if parameters is not None else [],
            "curves": curves if curves is not None else [curve()],
        },
        "placement": {"x": 120, "y": 80, "width": 480, "height": 360, "zIndex": 10},
        "view": view
        or {
            "xMin": -10,
            "xMax": 10,
            "yMin": -10,
            "yMax": 10,
            "showAxes": True,
            "showGrid": True,
            "showAxisLabels": True,
            "showLegend": True,
            "lockAspect": True,
        },
    }
    spec.update(overrides)
    return spec
