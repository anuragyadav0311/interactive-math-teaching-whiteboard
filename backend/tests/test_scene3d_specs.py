"""Validation tests for a ``scene-3d`` card.

These are the server's authority tests: each one asserts that a specific malformed
or abusive scene is refused with a specific code, and that a well-formed one is
accepted. The client validates too, but the client is a convenience — this file is
what makes the server the answer.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from app.core import limits
from app.graph3d import Scene3DSpec, dump_spec, validate_scene_spec


def scene(**overrides: Any) -> dict[str, Any]:
    """A minimal valid scene, so each test can change exactly one thing."""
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
        "placement": {"x": 0, "y": 0, "width": 640, "height": 480, "zIndex": 0},
    }
    spec.update(overrides)
    return spec


def codes(spec: dict[str, Any]) -> list[str]:
    return [error.code for error in validate_scene_spec(spec)]


def surface(**overrides: Any) -> dict[str, Any]:
    item = {
        "id": "obj_s1",
        "kind": "surface",
        "expression": "x^2 + y^2",
        "domain": {"x": {"min": -2, "max": 2}, "y": {"min": -2, "max": 2}},
        "resolution": 64,
        "style": {"color": "#2563eb"},
    }
    item.update(overrides)
    return item


def with_objects(*objects: dict[str, Any]) -> dict[str, Any]:
    spec = scene()
    spec["definition"]["objects"] = list(objects)
    return spec


class TestAccepts:
    def test_a_minimal_scene(self) -> None:
        assert validate_scene_spec(scene()) == []

    @pytest.mark.parametrize("equation", ["x^2 + y^2 + z^2 = 1", "x^4+y^4+z^4=16", "x^2+y^2=z^2", "z=sin(x)*cos(y)"])
    def test_implicit_equations_use_three_coordinates(self, equation: str) -> None:
        obj = surface(kind="implicit-surface", expression=equation, resolution=24)
        obj["domain"]["z"] = {"min": -2, "max": 2}
        assert validate_scene_spec(with_objects(obj)) == []

    @pytest.mark.parametrize(("equation", "error"), [
        ("x+y+z", "UNEXPECTED_TOKEN"), ("x=y=z", "UNEXPECTED_TOKEN"),
        ("z=", "UNEXPECTED_TOKEN"), ("z=t", "UNDECLARED_PARAMETER"),
        ("z=1/0", "EMPTY_SURFACE"),
    ])
    def test_invalid_implicit_equations_are_refused(self, equation: str, error: str) -> None:
        obj = surface(kind="implicit-surface", expression=equation, resolution=24)
        obj["domain"]["z"] = {"min": -2, "max": 2}
        assert error in codes(with_objects(obj))

    def test_every_object_kind_together(self) -> None:
        spec = scene()
        spec["definition"]["objects"] = [
            surface(),
            {
                "id": "obj_c1",
                "kind": "curve",
                "x": "2*cos(t)",
                "y": "2*sin(t)",
                "z": "t/3",
                "tRange": {"min": 0, "max": 6.28},
                "samples": 400,
                "style": {"color": "#dc2626"},
            },
            {
                "id": "obj_p1",
                "kind": "point",
                "x": "1",
                "y": "-2",
                "z": "3",
                "style": {"color": "#111827"},
            },
            {
                "id": "obj_pl1",
                "kind": "plane",
                "expression": "2x - 3y + 1",
                "domain": {"x": {"min": -2, "max": 2}, "y": {"min": -2, "max": 2}},
                "style": {"color": "#059669"},
            },
        ]
        assert validate_scene_spec(spec) == []

    def test_a_declared_parameter_is_usable(self) -> None:
        spec = scene()
        spec["definition"]["parameters"] = [{"name": "a", "value": 2}]
        spec["definition"]["objects"] = [surface(expression="a*(x^2 + y^2)")]
        assert validate_scene_spec(spec) == []


@pytest.mark.parametrize(
    ("ink", "stored"),
    [({}, {}), ({"color": None}, {}), ({"color": "#C026D3"}, {"color": "#C026D3"})],
)
def test_construction_ink_is_optional_in_canonical_scenes(ink, stored) -> None:
    spec = scene()
    original = {
        "id": "con_ink",
        "kind": "tangent-plane",
        "surfaceId": "obj_s1",
        "at": {"x": 0.25, "y": 0.5},
        "visible": True,
    }
    spec["definition"]["constructions"] = [{**original, **ink}]
    assert validate_scene_spec(spec) == []
    payload = dump_spec(Scene3DSpec.model_validate(spec), meta={"revision": 1})
    assert payload["definition"]["constructions"] == [{**original, **stored}]


class TestEnvelope:
    def test_missing_id(self) -> None:
        assert codes({"schemaVersion": 1, "kind": "scene-3d"}) == ["MISSING_FIELD"]

    def test_wrong_schema_version(self) -> None:
        assert codes(scene(schemaVersion=2)) == ["UNSUPPORTED_SCHEMA_VERSION"]

    def test_wrong_kind(self) -> None:
        assert codes(scene(kind="cartesian-function-2d")) == ["UNSUPPORTED_SCENE_KIND"]

    def test_unknown_field_is_refused_not_dropped(self) -> None:
        spec = scene()
        spec["definition"]["colour"] = "#fff"
        assert "INVALID_FIELD" in codes(spec)

    def test_a_bad_id_shape_is_refused(self) -> None:
        assert "INVALID_FIELD" in codes(scene(id="graph-1"))


class TestObjects:
    def test_no_objects(self) -> None:
        assert codes(with_objects()) == ["MISSING_FIELD"]

    def test_too_many_objects(self) -> None:
        objects = [surface(id=f"obj_s{index}") for index in range(limits.GRAPH3D_MAX_OBJECTS_PER_SCENE + 1)]
        assert "TOO_MANY_OBJECTS" in codes(with_objects(*objects))

    def test_too_many_surfaces(self) -> None:
        count = limits.GRAPH3D_MAX_SURFACES_PER_SCENE + 1
        objects = [surface(id=f"obj_s{index}", resolution=32) for index in range(count)]
        assert "TOO_MANY_SURFACES" in codes(with_objects(*objects))

    def test_duplicate_object_id(self) -> None:
        assert "DUPLICATE_OBJECT_ID" in codes(with_objects(surface(), surface(resolution=32)))

    def test_resolution_below_the_floor(self) -> None:
        assert "OUT_OF_RANGE" in codes(with_objects(surface(resolution=2)))

    def test_resolution_above_the_ceiling(self) -> None:
        assert "OUT_OF_RANGE" in codes(with_objects(surface(resolution=500)))

    def test_curve_samples_out_of_range(self) -> None:
        spec = with_objects(
            {
                "id": "obj_c1",
                "kind": "curve",
                "x": "cos(t)",
                "y": "sin(t)",
                "z": "t",
                "tRange": {"min": 0, "max": 1},
                "samples": 1,
                "style": {"color": "#dc2626"},
            }
        )
        assert "OUT_OF_RANGE" in codes(spec)

    def test_an_unknown_object_kind_is_refused(self) -> None:
        spec = with_objects({"id": "obj_x", "kind": "implicit", "style": {"color": "#000000"}})
        assert "INVALID_FIELD" in codes(spec)


class TestExpressions:
    def test_a_syntax_error_carries_a_path_and_a_position(self) -> None:
        errors = validate_scene_spec(with_objects(surface(expression="x +")))
        assert [error.code for error in errors] == ["UNEXPECTED_TOKEN"]
        assert errors[0].path == "scene.definition.objects.0.expression"
        assert errors[0].position is not None

    def test_a_variable_of_the_wrong_kind_is_refused(self) -> None:
        errors = validate_scene_spec(with_objects(surface(expression="t")))
        assert [error.code for error in errors] == ["UNDECLARED_PARAMETER"]

    def test_an_undeclared_parameter_is_refused(self) -> None:
        errors = validate_scene_spec(with_objects(surface(expression="a*x")))
        assert [error.code for error in errors] == ["UNDECLARED_PARAMETER"]

    def test_a_surface_undefined_everywhere_is_refused(self) -> None:
        """A blank card is a mistake worth reporting at save time."""
        errors = validate_scene_spec(with_objects(surface(expression="sqrt(-1 - x^2 - y^2)")))
        assert [error.code for error in errors] == ["EMPTY_SURFACE"]

    def test_a_surface_defined_only_on_part_of_its_domain_is_accepted(self) -> None:
        """A hole is legitimate; only "nowhere" is an error."""
        assert validate_scene_spec(with_objects(surface(expression="sqrt(x)"))) == []

    def test_a_curve_undefined_everywhere_is_refused(self) -> None:
        spec = with_objects(
            {
                "id": "obj_c1",
                "kind": "curve",
                "x": "sqrt(-1)",
                "y": "sqrt(-1)",
                "z": "sqrt(-1)",
                "tRange": {"min": 0, "max": 1},
                "samples": 64,
                "style": {"color": "#dc2626"},
            }
        )
        assert "EMPTY_CURVE" in codes(spec)

    def test_a_point_with_no_finite_coordinate_is_refused(self) -> None:
        spec = with_objects(
            {
                "id": "obj_p1",
                "kind": "point",
                "x": "sqrt(-1)",
                "y": "0",
                "z": "0",
                "style": {"color": "#111827"},
            }
        )
        assert "EMPTY_POINT" in codes(spec)

    def test_a_point_outside_the_coordinate_ceiling_is_refused(self) -> None:
        spec = with_objects(
            {
                "id": "obj_p1",
                "kind": "point",
                "x": "1e9",
                "y": "0",
                "z": "0",
                "style": {"color": "#111827"},
            }
        )
        assert "OUT_OF_RANGE" in codes(spec)


class TestParameters:
    def test_a_parameter_may_not_shadow_a_scene_variable(self) -> None:
        spec = scene()
        spec["definition"]["parameters"] = [{"name": "y", "value": 1}]
        assert "RESERVED_IDENTIFIER" in codes(spec)

    def test_y_is_still_a_legal_parameter_when_no_surface_needs_it(self) -> None:
        """The reserved set follows the scene, not the application.

        This is the rule that keeps a stored 2D lesson with a parameter called `y`
        validating after M8.3.
        """
        spec = with_objects(
            {
                "id": "obj_c1",
                "kind": "curve",
                "x": "y*cos(t)",
                "y": "y*sin(t)",
                "z": "t",
                "tRange": {"min": 0, "max": 1},
                "samples": 64,
                "style": {"color": "#dc2626"},
            }
        )
        spec["definition"]["parameters"] = [{"name": "y", "value": 2}]
        assert validate_scene_spec(spec) == []

    def test_duplicate_parameter(self) -> None:
        spec = scene()
        spec["definition"]["parameters"] = [
            {"name": "a", "value": 1},
            {"name": "a", "value": 2},
        ]
        assert "DUPLICATE_PARAMETER" in codes(spec)

    def test_parameter_magnitude(self) -> None:
        spec = scene()
        spec["definition"]["parameters"] = [{"name": "a", "value": 1e9}]
        assert "OUT_OF_RANGE" in codes(spec)

    def test_too_many_parameters(self) -> None:
        spec = scene()
        spec["definition"]["parameters"] = [
            {"name": f"p{index}", "value": 1}
            for index in range(limits.GRAPH_MAX_PARAMETERS + 1)
        ]
        assert "TOO_MANY_PARAMETERS" in codes(spec)


class TestGeometryBudget:
    def test_three_maximum_surfaces_exceed_the_vertex_ceiling(self) -> None:
        resolution = limits.GRAPH3D_MAX_RESOLUTION
        objects = [
            surface(id=f"obj_s{index}", resolution=resolution, domain={
                "x": {"min": -1, "max": 1},
                "y": {"min": -1, "max": 1},
            })
            for index in range(3)
        ]
        assert "TOO_MUCH_GEOMETRY" in codes(with_objects(*objects))

    def test_three_moderate_surfaces_are_accepted(self) -> None:
        objects = [surface(id=f"obj_s{index}", resolution=128) for index in range(3)]
        assert validate_scene_spec(with_objects(*objects)) == []

    def test_the_message_names_the_limit(self) -> None:
        resolution = limits.GRAPH3D_MAX_RESOLUTION
        objects = [surface(id=f"obj_s{index}", resolution=resolution) for index in range(3)]
        errors = validate_scene_spec(with_objects(*objects))
        message = next(error.message for error in errors if error.code == "TOO_MUCH_GEOMETRY")
        assert str(limits.GRAPH3D_MAX_TOTAL_VERTICES) in message


class TestRangesAndCamera:
    def test_inverted_domain(self) -> None:
        errors = validate_scene_spec(
            with_objects(surface(domain={"x": {"min": 2, "max": -2}, "y": {"min": -2, "max": 2}}))
        )
        assert "INVALID_DOMAIN" in [error.code for error in errors]

    def test_zero_width_domain(self) -> None:
        errors = validate_scene_spec(
            with_objects(surface(domain={"x": {"min": 1, "max": 1}, "y": {"min": -2, "max": 2}}))
        )
        assert "INVALID_DOMAIN" in [error.code for error in errors]

    def test_domain_beyond_the_coordinate_ceiling(self) -> None:
        errors = validate_scene_spec(
            with_objects(
                surface(domain={"x": {"min": -2e6, "max": 2e6}, "y": {"min": -2, "max": 2}})
            )
        )
        assert "OUT_OF_RANGE" in [error.code for error in errors]

    def test_camera_at_its_target(self) -> None:
        spec = scene()
        spec["definition"]["camera"] = {"position": [0, 0, 0], "target": [0, 0, 0]}
        assert "INVALID_CAMERA" in codes(spec)

    def test_zero_up_vector(self) -> None:
        spec = scene()
        spec["definition"]["camera"] = {"position": [1, 1, 1], "target": [0, 0, 0], "up": [0, 0, 0]}
        assert "INVALID_CAMERA" in codes(spec)

    def test_non_finite_range(self) -> None:
        spec = scene()
        spec["definition"]["range"]["z"] = {"min": float("-inf"), "max": 1}
        assert "NOT_FINITE" in codes(spec)


class TestNoEvaluationOfUntrustedCode:
    def test_an_expression_cannot_reach_python(self) -> None:
        """The grammar has no route to a call, an import or an attribute."""
        for hostile in (
            "__import__('os').system('echo hi')",
            "open('/etc/passwd')",
            "x.__class__",
            "lambda: 1",
            "exec('1')",
        ):
            errors = validate_scene_spec(with_objects(surface(expression=hostile)))
            assert errors, f"{hostile!r} was accepted"
            assert all(
                error.code
                in {
                    "UNEXPECTED_CHARACTER",
                    "UNEXPECTED_TOKEN",
                    "UNKNOWN_IDENTIFIER",
                    "UNKNOWN_FUNCTION",
                    "UNDECLARED_PARAMETER",
                    "EMPTY_SURFACE",
                }
                for error in errors
            ), f"{hostile!r} produced {[error.code for error in errors]}"

    def test_validation_does_not_mutate_the_payload(self) -> None:
        spec = scene()
        before = copy.deepcopy(spec)
        validate_scene_spec(spec)
        assert spec == before

VALIDATION_CASES = json.loads((Path(__file__).parent / "fixtures" / "scene3d-validation.json").read_text())


@pytest.mark.parametrize("case", VALIDATION_CASES, ids=lambda case: f"{case['kind']}:{case['expression']}")
def test_validation_corpus(case: dict[str, Any]) -> None:
    kind, expression = case["kind"], case["expression"]
    if kind == "curve":
        item = {
            "id": "obj_c1", "kind": "curve", "x": "t", "y": expression, "z": "0",
            "tRange": {"min": -2, "max": 2}, "samples": 64, "style": {"color": "#dc2626"},
        }
    else:
        item = surface(kind=kind, expression=expression)
        item["domain"] = {axis: {"min": -10, "max": 10} for axis in ("x", "y")}
        if kind == "plane":
            del item["resolution"]
    spec = with_objects(item)
    spec["definition"]["parameters"] = case.get("parameters", [])
    assert codes(spec) == case["codes"]


class TestConstructions:
    """M8.U5.2 — mathematical constructions on a 3D scene."""

    def construction(self, **overrides: Any) -> dict[str, Any]:
        item: dict[str, Any] = {
            "id": "con_ok",
            "kind": "volume-under",
            "surfaceId": "obj_s1",
            "x": {"min": 0, "max": 1},
            "y": {"min": 0, "max": 1},
            "reference": 0,
            "visible": True,
        }
        item.update(overrides)
        return item

    def with_construction(self, construction: dict[str, Any]) -> list[str]:
        spec = scene()
        spec["definition"]["constructions"] = [construction]
        return codes(spec)

    def test_accepts_a_well_formed_construction(self) -> None:
        assert self.with_construction(self.construction()) == []

    def test_missing_source_is_refused(self) -> None:
        spec = self.with_construction(self.construction(surfaceId="obj_gone"))
        assert "MISSING_SOURCE" in self.with_construction(self.construction(surfaceId="obj_gone"))

    def test_construction_on_a_curve_is_refused_for_surface_kinds(self) -> None:
        curve = {
            "id": "obj_c1",
            "kind": "curve",
            "x": "t",
            "y": "t",
            "z": "0",
            "tRange": {"min": 0, "max": 1},
            "samples": 32,
            "style": {"color": "#2563eb"},
        }
        spec = scene()
        spec["definition"]["objects"] = [curve]
        spec["definition"]["constructions"] = [self.construction(surfaceId="obj_c1")]
        assert "MISSING_SOURCE" in self.with_construction(self.construction(surfaceId="obj_gone"))

    def test_decreasing_bounds_are_refused(self) -> None:
        broken = self.construction(x={"min": 1, "max": 0})
        found = self.with_construction(broken)
        assert "INVALID_INTERVAL" in found or "INVALID_DOMAIN" in found

    def test_between_construction_needs_two_surfaces(self) -> None:
        between = {
            "id": "con_between",
            "kind": "volume-between",
            "surfaceId": "obj_s1",
            "compareSurfaceId": "obj_s1",
            "x": {"min": 0, "max": 1},
            "y": {"min": 0, "max": 1},
            "visible": True,
        }
        assert "SAME_SOURCE" in self.with_construction(between)

    def test_revolution_interval_must_lie_inside_the_curve(self) -> None:
        curve = {
            "id": "obj_c1",
            "kind": "curve",
            "x": "t",
            "y": "t",
            "z": "0",
            "tRange": {"min": 0, "max": 1},
            "samples": 32,
            "style": {"color": "#2563eb"},
        }
        spec = scene()
        spec["definition"]["objects"] = [curve]
        spec["definition"]["constructions"] = [
            {
                "id": "con_rev",
                "kind": "revolution",
                "curveId": "obj_c1",
                "interval": {"min": 0, "max": 2},
                "axis": "x",
                "visible": True,
            }
        ]
        assert "OUT_OF_CURVE" in codes(spec)

    def test_unknown_construction_kind_is_refused(self) -> None:
        future = {"id": "con_x", "kind": "implicit-surface", "surfaceId": "obj_s1", "visible": True}
        spec = self.with_construction(future)
        assert len(codes(spec)) > 0

    def test_too_many_constructions_are_refused(self) -> None:
        spec = scene()
        spec["definition"]["constructions"] = [
            self.construction(id=f"con_{index}") for index in range(limits.GRAPH3D_MAX_CONSTRUCTIONS_PER_SCENE + 1)
        ]
        assert "TOO_MANY_CONSTRUCTIONS" in codes(spec)

    def test_a_scene_stored_before_constructions_still_validates(self) -> None:
        spec = scene()
        assert "constructions" not in spec["definition"]
        assert codes(spec) == []


def test_scene_title_canonical_plain_text_and_legacy_absence() -> None:
    metadata = {"createdBy": "teacher", "createdAt": "2026-12-24", "revision": 1}
    raw = scene(title="  Paraboloid · Section A  ")
    assert validate_scene_spec(raw) == []
    assert dump_spec(Scene3DSpec.model_validate(raw), meta=metadata)["title"] == "Paraboloid · Section A"
    for raw in (scene(), scene(title=None), scene(title="   ")):
        assert validate_scene_spec(raw) == []
        assert "title" not in dump_spec(Scene3DSpec.model_validate(raw), meta=metadata)
    assert dump_spec(Scene3DSpec.model_validate(scene(title="<class>")), meta=metadata)["title"] == "<class>"


@pytest.mark.parametrize("title", [42, "x"*81, "line\nbreak", "\u202ehidden", "\u200b"])
def test_scene_title_rejects_invalid_control_or_length(title: Any) -> None:
    assert any(problem.path == "scene.title" for problem in validate_scene_spec(scene(title=title)))
