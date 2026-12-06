"""A 3D scene stored in the same collection as a 2D graph.

M8.4's storage decision was "one list, two kinds, a dispatcher at every boundary".
These tests are the server half of that: a `scene-3d` in a lesson's `graphs` list must
be validated by the 3D module, not preserved as opaque and not judged by the 2D
validator. Getting this wrong in either direction is silent — an opaque scene would be
stored unvalidated, and a 2D-validated one would be refused for having no curves.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest

from app.graphs.validate import validate_graph_collection


def scene3d(**overrides: Any) -> dict[str, Any]:
    spec: dict[str, Any] = {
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
            "objects": [
                {
                    "id": "obj_s1",
                    "kind": "surface",
                    "expression": "x^2 + y^2",
                    "domain": {"x": {"min": -2, "max": 2}, "y": {"min": -2, "max": 2}},
                    "resolution": 64,
                    "style": {"color": "#2563eb"},
                }
            ],
            "camera": {"position": [8, -8, 6], "target": [0, 0, 0]},
        },
        "placement": {"x": 0, "y": 0, "width": 520, "height": 420, "zIndex": 10},
    }
    spec.update(overrides)
    return spec


def graph2d() -> dict[str, Any]:
    return {
        "id": "grf_1234abcd-1234-4234-8234-123456789abc",
        "schemaVersion": 1,
        "kind": "cartesian-function-2d",
        "definition": {
            "independentVariable": "x",
            "domain": {"min": -10, "max": 10},
            "yRange": None,
            "parameters": [],
            "curves": [
                {
                    "id": "cur_1",
                    "expression": "x^2",
                    "visible": True,
                    "style": {"color": "#2563eb", "width": 2, "dash": "solid"},
                }
            ],
        },
        "placement": {"x": 0, "y": 0, "width": 480, "height": 360, "zIndex": 0},
        "view": {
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


def codes(graphs: list[Any]) -> list[str]:
    return [error.code for error in validate_graph_collection(graphs)]


class TestDispatch:
    def test_a_valid_scene_is_accepted(self) -> None:
        assert validate_graph_collection([scene3d()]) == []

    def test_a_valid_2d_graph_is_still_accepted(self) -> None:
        assert validate_graph_collection([graph2d()]) == []

    def test_both_kinds_together(self) -> None:
        assert validate_graph_collection([graph2d(), scene3d()]) == []

    def test_a_broken_scene_is_judged_by_the_3d_validator(self) -> None:
        # No objects: the 2D validator would say MISSING_FIELD about curves; the 3D one
        # says MISSING_FIELD about objects. Either way it must be refused rather than
        # preserved as opaque.
        broken = scene3d()
        broken["definition"]["objects"] = []
        assert codes([broken]) == ["MISSING_FIELD"]

    def test_a_scene_with_a_bad_expression_is_refused(self) -> None:
        broken = scene3d()
        broken["definition"]["objects"][0]["expression"] = "x +"
        assert codes([broken]) == ["UNEXPECTED_TOKEN"]

    def test_a_scene_is_not_judged_by_the_2d_validator(self) -> None:
        """The 2D validator would reject a scene for having no curves."""
        errors = validate_graph_collection([scene3d()])
        assert "MISSING_FIELD" not in [error.code for error in errors]

    def test_the_error_path_points_into_the_graph_list(self) -> None:
        broken = scene3d()
        broken["definition"]["objects"] = []
        error = validate_graph_collection([graph2d(), broken])[0]
        assert error.path.startswith("graphs.1.")

    def test_an_unknown_kind_is_still_opaque_and_must_be_preserved(self) -> None:
        """The dispatcher must not swallow the older behaviour for future kinds."""
        future = {
            "id": "grf_1234abcd-1234-4234-8234-123456789abc",
            "schemaVersion": 9,
            "kind": "parametric-surface",
            "anything": True,
        }
        assert codes([future]) == ["UNSUPPORTED_GRAPH_KIND"]

    def test_a_scene_counts_toward_the_lesson_graph_limit(self) -> None:
        from app.core import limits

        graphs = [
            scene3d(id=f"scn_1234abcd-1234-4234-8234-1234567890{index:02d}")
            for index in range(limits.GRAPH_MAX_PER_LESSON + 1)
        ]
        assert "GRAPH_LIMIT_EXCEEDED" in codes(graphs)


class TestPersistence:
    def test_a_scene_survives_a_round_trip_through_the_collection(self) -> None:
        """What is stored is what was sent: no coercion into a 2D shape."""
        original = scene3d()
        assert validate_graph_collection([original]) == []
        assert original["kind"] == "scene-3d"
        assert original["definition"]["objects"][0]["resolution"] == 64

    @pytest.mark.parametrize("kind", ["surface", "curve", "point", "plane"])
    def test_every_object_kind_validates_in_a_collection(self, kind: str) -> None:
        spec = scene3d()
        objects = {
            "surface": spec["definition"]["objects"][0],
            "plane": {
                "id": "obj_pl1",
                "kind": "plane",
                "expression": "2x - 3y + 1",
                "domain": {"x": {"min": -2, "max": 2}, "y": {"min": -2, "max": 2}},
                "style": {"color": "#059669"},
            },
            "curve": {
                "id": "obj_c1",
                "kind": "curve",
                "x": "2*cos(t)",
                "y": "2*sin(t)",
                "z": "t/3",
                "tRange": {"min": 0, "max": 6.28},
                "samples": 200,
                "style": {"color": "#dc2626"},
            },
            "point": {
                "id": "obj_p1",
                "kind": "point",
                "x": "1",
                "y": "2",
                "z": "3",
                "style": {"color": "#111827"},
            },
        }
        spec["definition"]["objects"] = [objects[kind]]
        assert validate_graph_collection([spec]) == []


def test_legacy_plane_is_preserved_but_cannot_be_introduced_or_changed() -> None:
    stored = scene3d()
    plane = stored["definition"]["objects"][0]
    plane["kind"] = "plane"
    del plane["resolution"]
    assert codes([stored]) == ["NON_AFFINE_PLANE"]

    incoming = deepcopy(stored)
    incoming["placement"]["x"] = 20
    assert validate_graph_collection([incoming], stored=[stored]) == []

    incoming["definition"]["objects"][0]["expression"] = "exp(x)"
    assert [issue.code for issue in validate_graph_collection([incoming], stored=[stored])] == ["NON_AFFINE_PLANE"]

    incoming["definition"]["objects"][0].update(kind="surface", expression=plane["expression"], resolution=64)
    assert validate_graph_collection([incoming], stored=[stored]) == []
    assert plane["expression"] == "x^2 + y^2"
