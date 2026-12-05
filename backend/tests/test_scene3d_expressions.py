"""The Python half of the 3D expression contract.

``backend/tests/fixtures/scene3d-corpus.json`` is read here and by
``frontend/src/graph3d/evaluate.test.ts``. One fixture, two implementations, one
set of expected answers: that is the only thing that keeps a TypeScript parser and
a Python parser from drifting apart at the edges, where the disagreements live.

The 2D corpus is a separate file and is not extended by M8.3 — M7's grammar had to
survive this batch unchanged, and keeping its corpus untouched is how that is
proved rather than asserted.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from app.graph3d.schemas import variables_for_kind
from app.graph3d.evaluate import Budget, evaluate
from app.graphs.grammar import ExpressionError
from app.graphs.parser import parse_expression

FIXTURE = Path(__file__).parent / "fixtures" / "scene3d-corpus.json"
CORPUS = json.loads(FIXTURE.read_text())


def _special(value: object) -> float:
    """JSON cannot spell NaN or Infinity, so the fixture spells them as strings."""
    if isinstance(value, str):
        return {"NaN": math.nan, "Infinity": math.inf, "-Infinity": -math.inf}[value]
    return float(value)  # type: ignore[arg-type]


def build(case: dict) -> str:
    """Construct a case's expression from the fixture's build rule.

    The excessive-expression cases cannot be written as literals without pasting a
    600-character string into JSON, so the fixture says *how* to build one and both
    suites build it the same way. One rule, two implementations, one input.
    """
    if "repeat" in case:
        rule = case["repeat"]
        return rule["unit"] * rule["count"] + rule["tail"]
    rule = case["nest"]
    depth = rule["depth"]
    return "(" * depth + rule["body"] + ")" * depth


def _parse(case: dict) -> object:
    expression = case["expr"] if "expr" in case else build(case)
    return parse_expression(
        expression,
        case.get("parameters", ()),
        variables_for_kind(case["kind"]),
    )


@pytest.mark.parametrize(
    "case",
    CORPUS["parse"] + CORPUS["generated"],
    ids=lambda case: f"{case['kind']}:{(case.get('expr') or case.get('code') or 'generated')!r}",
)
def test_parse_corpus(case: dict) -> None:
    if case["expect"] == "accept":
        assert _parse(case).sexpr == case["sexpr"]
        return
    with pytest.raises(ExpressionError) as caught:
        _parse(case)
    assert caught.value.error.code == case["code"]


@pytest.mark.parametrize(
    "case",
    CORPUS["numeric"],
    ids=lambda case: f"{case['kind']}:{case['expr']!r}@{case['vars']}",
)
def test_numeric_corpus(case: dict) -> None:
    parsed = _parse(case)
    value = evaluate(parsed.ast, case["vars"], case.get("parameters", {}))
    expected = _special(case["expect"])

    if math.isnan(expected):
        assert math.isnan(value), f"{case['expr']} should be NaN, got {value}"
    elif math.isinf(expected):
        assert value == expected, f"{case['expr']} should be {expected}, got {value}"
    else:
        assert math.isclose(value, expected, rel_tol=1e-12, abs_tol=1e-12), (
            f"{case['expr']} should be {expected}, got {value}"
        )


def test_the_corpus_covers_every_object_kind() -> None:
    """A kind with no cases is a variable set nobody tests."""
    kinds = {case["kind"] for case in CORPUS["parse"]}
    assert kinds == {"surface", "curve", "point", "plane"}


def test_every_reject_case_names_a_code() -> None:
    for case in CORPUS["parse"] + CORPUS["generated"]:
        if case["expect"] == "reject":
            assert case.get("code"), f"{case['expr']!r} is rejected without a code"


def test_a_variable_of_another_kind_is_not_in_scope() -> None:
    """The point of per-kind variable sets: a surface cannot see `t`."""
    for kind, foreign in (("surface", "t"), ("curve", "x"), ("point", "y")):
        with pytest.raises(ExpressionError) as caught:
            parse_expression(foreign, (), variables_for_kind(kind))
        assert caught.value.error.code == "UNDECLARED_PARAMETER"


def test_parameter_names_may_not_shadow_a_scene_variable() -> None:
    """`y` is legal in a 2D graph but not in a scene whose surface uses it."""
    from app.graphs.grammar import reserved_names_for

    assert "y" not in reserved_names_for(("x",))
    assert "y" in reserved_names_for(("x", "y"))


class TestBudget:
    def test_a_budget_stops_the_walk(self) -> None:
        parsed = parse_expression("x + x + x + x", (), ("x",))
        budget = Budget(limit=3)
        value = evaluate(parsed.ast, {"x": 1}, {}, budget=budget)
        assert budget.exceeded is True
        # The walk returns NaN once the budget is gone rather than a partial number,
        # so a truncated evaluation can never be mistaken for a real one.
        assert math.isnan(value)

    def test_a_sufficient_budget_does_not_change_the_answer(self) -> None:
        parsed = parse_expression("2x + 3", (), ("x",))
        budget = Budget(limit=1000)
        assert evaluate(parsed.ast, {"x": 4}, {}, budget=budget) == 11
        assert budget.exceeded is False
