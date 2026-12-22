"""The restricted expression grammar: acceptance, precedence, and refusal.

Two things are being proved here. First, that the parser agrees with the M7.1
contract on precedence and on what is ambiguous. Second, that nothing resembling
code can get through — there is no evaluator, no import, no attribute access, and
no path from a string to an executable object.

The corpus in ``fixtures/expression-corpus.json`` is also read by the TypeScript
suite (M7.4), which is what stops the client and the server from disagreeing about
what a teacher typed.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.core import limits
from app.graphs.grammar import GraphError
from app.graphs.parser import ExpressionError, parse_expression

CORPUS_PATH = Path(__file__).parent / "fixtures" / "expression-corpus.json"


def _corpus() -> list[dict]:
    return json.loads(CORPUS_PATH.read_text())


def _parse(expr: str, parameters: list[str] | None = None):
    return parse_expression(expr, parameters or [])


@pytest.mark.parametrize("case", _corpus(), ids=lambda case: case["expr"][:28])
def test_corpus_matches_the_contract(case: dict) -> None:
    if case["expect"] == "accept":
        parsed = _parse(case["expr"], case["parameters"])
        assert parsed.sexpr == case["sexpr"]
        if "rawNumerals" in case:
            assert parsed.source == case["expr"]
            assert list(parsed.numeral_lexemes) == case["rawNumerals"]
    else:
        with pytest.raises(ExpressionError) as caught:
            _parse(case["expr"], case["parameters"])
        assert caught.value.error.code == case["code"]


def test_raw_evidence_and_binary64_rendering_remain_distinct() -> None:
    first = _parse("0.1*x²")
    longer = _parse("0.10000000000000001*x²")
    assert first.ast == longer.ast
    assert first.sexpr == longer.sexpr
    assert longer.source == "0.10000000000000001*x²"
    assert longer.numeral_lexemes == ("0.10000000000000001", "2")


def test_the_corpus_covers_every_documented_error_code() -> None:
    """A code with no example is a code nobody has ever seen fire.

    Three codes are structural rather than lexical (length, node count, depth),
    so they are proved by the dedicated tests below instead of by a corpus entry
    that would be hundreds of characters long.
    """
    documented = {
        "EMPTY_EXPRESSION",
        "UNEXPECTED_CHARACTER",
        "UNEXPECTED_TOKEN",
        "UNBALANCED_PARENTHESIS",
        "UNKNOWN_IDENTIFIER",
        "UNKNOWN_FUNCTION",
        "WRONG_ARITY",
        "AMBIGUOUS_IMPLICIT_MULTIPLICATION",
        "NUMBER_OUT_OF_RANGE",
        "UNDECLARED_PARAMETER",
    }
    covered = {case["code"] for case in _corpus() if case["expect"] == "reject"}
    assert documented <= covered


@pytest.mark.parametrize(
    ("expression", "sexpr"),
    [
        # Precedence consequences teachers get wrong.
        ("-x^2", "(- (^ x 2))"),
        ("2^-1", "(^ 2 (- 1))"),
        ("2^3^2", "(^ 2 (^ 3 2))"),
        ("2/2/2", "(/ (/ 2 2) 2)"),
        ("1 - 2 - 3", "(- (- 1 2) 3)"),
        ("2 + 3 * 4", "(+ 2 (* 3 4))"),
    ],
)
def test_precedence(expression: str, sexpr: str) -> None:
    assert _parse(expression).sexpr == sexpr


def test_implicit_multiplication_is_accepted_in_the_documented_positions() -> None:
    assert _parse("2x").sexpr == "(* 2 x)"
    assert _parse("3(x+1)").sexpr == "(* 3 (+ x 1))"
    assert _parse("2sin(x)").sexpr == "(* 2 (sin x))"
    assert _parse("(x+1)x").sexpr == "(* (+ x 1) x)"
    assert _parse("(x+1)(x-1)").sexpr == "(* (+ x 1) (- x 1))"
    # A name followed by "(" is multiplication when the name is a value, and a
    # call when it is a function. This is the one place that distinction matters.
    assert _parse("x(x+1)").sexpr == "(* x (+ x 1))"


def test_two_names_in_a_row_are_refused_rather_than_guessed() -> None:
    with pytest.raises(ExpressionError) as caught:
        _parse("x y")
    assert caught.value.error.code == "AMBIGUOUS_IMPLICIT_MULTIPLICATION"
    assert "x*y" in caught.value.error.message


def test_xy_is_one_identifier_so_it_gets_a_multiplication_hint() -> None:
    """`xy` is lexically a single name, not `x` then `y`.

    It therefore cannot be caught by the adjacency rule; it is caught as an
    undeclared name, and the message says how to write the product. This is the
    correction the implementation forced on M7.1 §8.5, which assumed `xy` would
    reach the adjacency rule.
    """
    with pytest.raises(ExpressionError) as caught:
        _parse("xy")
    assert caught.value.error.code == "UNDECLARED_PARAMETER"
    assert "x*y" in caught.value.error.message


def test_lookalikes_from_a_word_processor_are_normalised() -> None:
    parsed = _parse("2x \u2212 3")  # U+2212 minus sign
    assert parsed.sexpr == "(- (* 2 x) 3)"
    assert parsed.normalised == "2x - 3"
    assert _parse("\u03c0*x").sexpr == "(* pi x)"


def test_error_positions_point_at_the_offending_span() -> None:
    with pytest.raises(ExpressionError) as caught:
        _parse("2x + c")
    error: GraphError = caught.value.error
    assert error.position == 5
    assert error.length == 1
    assert error.path is None


def test_length_limit_is_enforced_before_parsing() -> None:
    with pytest.raises(ExpressionError) as caught:
        _parse("x" + " + x" * 200)
    assert caught.value.error.code == "EXPRESSION_TOO_LONG"


def test_depth_limit_is_enforced_during_parsing() -> None:
    deep = "(" * 40 + "x" + ")" * 40
    with pytest.raises(ExpressionError) as caught:
        _parse(deep)
    assert caught.value.error.code == "AST_TOO_DEEP"

    # Unary chains recurse too, so they are bounded by the same limit.
    with pytest.raises(ExpressionError) as caught:
        _parse("-" * 40 + "x")
    assert caught.value.error.code == "AST_TOO_DEEP"


def test_node_limit_is_enforced() -> None:
    with pytest.raises(ExpressionError) as caught:
        _parse("+".join(["x"] * 130))
    assert caught.value.error.code == "AST_TOO_LARGE"


def test_a_realistic_expression_is_well_inside_every_limit() -> None:
    parsed = _parse("a*sin(b*x) + c*x^2 + sqrt(abs(x)) - ln(x)", ["a", "b", "c"])
    assert parsed.node_count < limits.GRAPH_MAX_AST_NODES // 4
    assert parsed.depth < limits.GRAPH_MAX_AST_DEPTH // 4


def test_no_code_path_can_reach_an_executable_object() -> None:
    """The parser's output is data. Nothing in it is callable."""
    parsed = _parse("sin(x) + a*x", ["a"])

    def walk(node: tuple) -> None:
        assert isinstance(node, tuple)
        for part in node[1:]:
            if isinstance(part, tuple):
                walk(part)
            else:
                assert not callable(part)

    walk(parsed.ast)


@pytest.mark.parametrize(
    "payload",
    [
        "__import__('os').system('id')",
        "().__class__.__bases__[0].__subclasses__()",
        "x; process.exit(0)",
        "lambda: 1",
        "x.__proto__",
        "constructor.constructor('return 1')()",
        "x\u0000",
    ],
)
def test_hostile_input_never_parses(payload: str) -> None:
    with pytest.raises(ExpressionError):
        _parse(payload)


def test_parameters_must_be_declared_and_cannot_shadow_reserved_names() -> None:
    with pytest.raises(ExpressionError) as caught:
        _parse("k*x")
    assert caught.value.error.code == "UNDECLARED_PARAMETER"

    # A reserved name is rejected by the spec validator, not the parser, because
    # the parser is only told which names exist. Declaring one must therefore
    # never make `pi` mean something else.
    parsed = _parse("pi*x", ["pi"])
    assert parsed.sexpr == "(* pi x)"
