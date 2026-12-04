"""Graph specification validation: the shape, the semantics, and the refusals.

Every case asserts the *code* and the *path*, not just "it failed", because the
editor underlines a field from the path and switches on the code.
"""

from __future__ import annotations

import copy

import pytest

from app.core import limits
from app.graphs.schemas import GraphSpec
from app.graphs.validate import (
    build_meta,
    canonical_spec,
    clamp_view,
    spec_matches,
    validate_graph_collection,
    validate_graph_spec,
)
from graph_helpers import curve, graph_spec, new_graph_id


def _codes(errors) -> list[str]:
    return [error.code for error in errors]


def test_a_valid_spec_has_no_errors() -> None:
    assert validate_graph_spec(graph_spec()) == []


def test_the_m7_1_worked_examples_all_validate() -> None:
    """The five examples in the contract must be accepted as written."""
    examples = [
        graph_spec(curves=[curve("2x + 3")]),
        graph_spec(curves=[curve("x^2")], domain={"min": -5, "max": 5}),
        graph_spec(curves=[curve("sin(x)")], y_range={"min": -1.5, "max": 1.5}),
        graph_spec(
            curves=[curve("a*x^2 + b")],
            parameters=[
                {"name": "a", "value": 1, "min": -5, "max": 5, "step": 0.1},
                {"name": "b", "value": 0, "min": -10, "max": 10, "step": 0.5},
            ],
        ),
        graph_spec(curves=[curve("1/x"), curve("tan(x)", curve_id="cur_b2")]),
    ]
    for spec in examples:
        assert validate_graph_spec(spec) == [], spec["definition"]["curves"]


def test_unknown_kind_is_refused_by_name() -> None:
    spec = graph_spec()
    spec["kind"] = "surface-3d"
    errors = validate_graph_spec(spec)
    assert _codes(errors) == ["UNSUPPORTED_GRAPH_KIND"]
    assert errors[0].path == "graph.kind"


def test_unknown_schema_version_is_refused() -> None:
    spec = graph_spec()
    spec["schemaVersion"] = 2
    assert _codes(validate_graph_spec(spec)) == ["UNSUPPORTED_SCHEMA_VERSION"]


def test_a_missing_id_is_refused() -> None:
    spec = graph_spec()
    del spec["id"]
    assert _codes(validate_graph_spec(spec)) == ["MISSING_FIELD"]


@pytest.mark.parametrize(
    "bad_id",
    ["graph-1", "grf_notauuid", "grf_00000000-0000-1000-0000-000000000000"],
)
def test_ids_must_use_the_documented_format(bad_id: str) -> None:
    spec = graph_spec()
    spec["id"] = bad_id
    assert "INVALID_GRAPH_ID" in _codes(validate_graph_spec(spec))


def test_domain_must_be_ordered_and_bounded() -> None:
    reversed_domain = graph_spec(domain={"min": 10, "max": -10})
    errors = validate_graph_spec(reversed_domain)
    assert _codes(errors) == ["INVALID_DOMAIN"]
    assert errors[0].path == "graph.definition.domain"

    equal_domain = graph_spec(domain={"min": 3, "max": 3})
    assert _codes(validate_graph_spec(equal_domain)) == ["INVALID_DOMAIN"]

    too_wide = graph_spec(domain={"min": -2_000_000, "max": 2_000_000})
    assert _codes(validate_graph_spec(too_wide)) == ["INVALID_DOMAIN"]

    too_narrow = graph_spec(domain={"min": 0.0, "max": 0.0000001})
    assert _codes(validate_graph_spec(too_narrow)) == ["INVALID_DOMAIN"]


def test_nan_and_infinity_are_refused_wherever_they_hide() -> None:
    spec = graph_spec()
    spec["definition"]["domain"]["min"] = float("nan")
    assert _codes(validate_graph_spec(spec)) == ["NOT_FINITE"]

    spec = graph_spec()
    spec["definition"]["domain"]["max"] = float("inf")
    assert _codes(validate_graph_spec(spec)) == ["NOT_FINITE"]

    spec = graph_spec(view={**graph_spec()["view"], "xMax": float("nan")})
    assert "NOT_FINITE" in _codes(validate_graph_spec(spec))


def test_y_range_is_optional_but_validated_when_present() -> None:
    assert validate_graph_spec(graph_spec(y_range=None)) == []
    errors = validate_graph_spec(graph_spec(y_range={"min": 5, "max": 1}))
    assert _codes(errors) == ["INVALID_DOMAIN"]
    assert errors[0].path == "graph.definition.yRange"


def test_parameters_cannot_shadow_reserved_names() -> None:
    spec = graph_spec(
        curves=[curve("pi*x")],
        parameters=[{"name": "pi", "value": 3}],
    )
    assert _codes(validate_graph_spec(spec)) == ["RESERVED_IDENTIFIER"]

    for reserved in ("x", "e", "sin"):
        spec = graph_spec(
            curves=[curve("x")],
            parameters=[{"name": reserved, "value": 1}],
        )
        assert "RESERVED_IDENTIFIER" in _codes(validate_graph_spec(spec))


def test_duplicate_parameters_are_refused() -> None:
    spec = graph_spec(
        curves=[curve("a*x")],
        parameters=[
            {"name": "a", "value": 1},
            {"name": "a", "value": 2},
        ],
    )
    assert "DUPLICATE_PARAMETER" in _codes(validate_graph_spec(spec))


def test_parameter_count_is_capped() -> None:
    parameters = [{"name": f"p{i}", "value": 1} for i in range(9)]
    spec = graph_spec(curves=[curve("p0*x")], parameters=parameters)
    assert "TOO_MANY_PARAMETERS" in _codes(validate_graph_spec(spec))


def test_parameter_values_must_be_finite_and_bounded() -> None:
    spec = graph_spec(
        curves=[curve("a*x")],
        parameters=[{"name": "a", "value": float("nan")}],
    )
    assert "OUT_OF_RANGE" in _codes(validate_graph_spec(spec))

    spec = graph_spec(
        curves=[curve("a*x")],
        parameters=[{"name": "a", "value": 1e300}],
    )
    assert "OUT_OF_RANGE" in _codes(validate_graph_spec(spec))


def test_curves_are_required_capped_and_unique() -> None:
    empty = graph_spec(curves=[])
    assert "MISSING_FIELD" in _codes(validate_graph_spec(empty))

    seven = [curve("x", curve_id=f"cur_{i}") for i in range(7)]
    assert "TOO_MANY_CURVES" in _codes(validate_graph_spec(graph_spec(curves=seven)))

    duplicated = [curve("x", curve_id="cur_same"), curve("x^2", curve_id="cur_same")]
    assert "DUPLICATE_CURVE_ID" in _codes(
        validate_graph_spec(graph_spec(curves=duplicated))
    )


def test_an_invalid_expression_reports_its_curve_path() -> None:
    spec = graph_spec(
        curves=[curve("2x + 3"), curve("sin(x", curve_id="cur_b2")]
    )
    errors = validate_graph_spec(spec)
    assert _codes(errors) == ["UNBALANCED_PARENTHESIS"]
    assert errors[0].path == "graph.definition.curves.1.expression"


def test_style_fields_are_constrained() -> None:
    bad_colour = graph_spec(
        curves=[curve("x", style={"color": "red", "width": 2, "dash": "solid"})]
    )
    assert "INVALID_COLOR" in _codes(validate_graph_spec(bad_colour))

    # A CSS-injection attempt in a colour is just an invalid colour.
    injected = graph_spec(
        curves=[
            curve(
                "x",
                style={"color": "#fff;}body{display:none", "width": 2, "dash": "solid"},
            )
        ]
    )
    assert "INVALID_COLOR" in _codes(validate_graph_spec(injected))

    bad_width = graph_spec(
        curves=[curve("x", style={"color": "#2563eb", "width": 99, "dash": "solid"})]
    )
    assert "OUT_OF_RANGE" in _codes(validate_graph_spec(bad_width))


def test_unknown_fields_are_refused_rather_than_ignored() -> None:
    spec = graph_spec()
    spec["definition"]["expresion"] = "typo"
    assert "UNEXPECTED_FIELD" in _codes(validate_graph_spec(spec))


def test_a_degenerate_view_is_refused() -> None:
    view = dict(graph_spec()["view"])
    view["xMax"] = view["xMin"]
    assert "INVALID_DOMAIN" in _codes(validate_graph_spec(graph_spec(view=view)))


def test_canonicalisation_adds_metadata_and_clamps_the_view() -> None:
    spec = GraphSpec.model_validate(
        graph_spec(view={**graph_spec()["view"], "xMin": -5_000_000, "xMax": 5_000_000})
    )
    meta = build_meta(
        created_by="usr_1",
        created_at="2026-12-04T10:00:00Z",
        updated_by=None,
        updated_at=None,
        revision=1,
    )
    canonical = canonical_spec(spec, meta=meta)
    assert canonical["meta"] == {
        "createdBy": "usr_1",
        "createdAt": "2026-12-04T10:00:00Z",
        "revision": 1,
    }
    # The view is display state: clamping it does not change the mathematics.
    assert canonical["view"]["xMin"] == -limits.GRAPH_MAX_ABS_DOMAIN
    assert canonical["view"]["xMax"] == limits.GRAPH_MAX_ABS_DOMAIN
    assert canonical["definition"] == graph_spec()["definition"]


def test_clamp_view_leaves_a_normal_view_untouched() -> None:
    spec = GraphSpec.model_validate(graph_spec())
    assert clamp_view(spec).view == spec.view


def test_spec_matches_ignores_server_metadata() -> None:
    spec = graph_spec()
    stored = copy.deepcopy(spec)
    stored["meta"] = {"createdBy": "usr_1", "createdAt": "x", "revision": 4}
    assert spec_matches(spec, stored)
    stored["definition"]["curves"][0]["expression"] = "x^2"
    assert not spec_matches(spec, stored)


# --- collections ------------------------------------------------------------


def test_collection_is_capped() -> None:
    graphs = [graph_spec() for _ in range(limits.GRAPH_MAX_PER_LESSON + 1)]
    assert "GRAPH_LIMIT_EXCEEDED" in _codes(validate_graph_collection(graphs))


def test_collection_rejects_duplicate_ids() -> None:
    identifier = new_graph_id()
    graphs = [graph_spec(identifier=identifier), graph_spec(identifier=identifier)]
    assert "DUPLICATE_GRAPH_ID" in _codes(validate_graph_collection(graphs))


def test_a_newer_kind_cannot_be_introduced() -> None:
    future = graph_spec()
    future["kind"] = "surface-3d"
    errors = validate_graph_collection([future])
    assert _codes(errors) == ["UNSUPPORTED_GRAPH_KIND"]


def test_a_newer_kind_can_be_preserved_but_only_unchanged() -> None:
    future = graph_spec()
    future["kind"] = "surface-3d"
    stored = [copy.deepcopy(future)]

    # Echoed back byte-for-byte: preserved, not judged.
    assert validate_graph_collection([copy.deepcopy(future)], stored=stored) == []

    # Modified while carrying an unknown kind: refused, so an old client cannot
    # silently rewrite a graph it does not understand.
    tampered = copy.deepcopy(future)
    tampered["placement"]["x"] = 999
    errors = validate_graph_collection([tampered], stored=stored)
    assert _codes(errors) == ["UNSUPPORTED_GRAPH_KIND"]

    # And a brand-new id with an unknown kind is an introduction, not a
    # preservation.
    fresh = copy.deepcopy(future)
    fresh["id"] = new_graph_id()
    assert _codes(validate_graph_collection([fresh], stored=stored)) == [
        "UNSUPPORTED_GRAPH_KIND"
    ]
