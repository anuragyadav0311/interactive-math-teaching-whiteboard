"""A restricted evaluator for the parsed tree — no ``eval``, no ``exec``.

The 2D server never evaluates anything: it parses, counts, and stores. M8.3 needs
one number it could not get structurally, which is *"does this expression produce a
value anywhere on its domain?"* A surface whose expression is undefined everywhere
is a blank card, and a teacher should be told that at save time rather than by an
empty canvas.

So this module walks the tuple tree the parser produced. It is a switch over node
kinds and a dictionary of ``math`` functions; there is no code generation, no
``getattr`` on user input, no import, and no way for an expression to reach anything
outside the whitelist in ``app.graphs.grammar``.

The TypeScript evaluator (``frontend/src/graph/expr.ts`` ``evaluateIn``) is the
same switch over the same tree. The differential corpus holds them together: if the
two disagree on a value, one of them fails CI.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Mapping

from app.graphs.grammar import CONSTANTS
from app.graphs.parser import Node

# One argument, always. `log` is base 10 and `ln` is natural — the school
# convention, and deliberately not what several JS libraries do.
#
# These are *JavaScript-faithful* wrappers, not `math` directly, because the two
# runtimes disagree at the edges and a validator that disagrees with the renderer
# about a number is worse than no validator:
#
#   expression   JavaScript   Python `math`        what this file returns
#   ln(0)        -Infinity    ValueError           -Infinity
#   log(0)       -Infinity    ValueError           -Infinity
#   exp(1000)    Infinity     OverflowError        Infinity
#   floor(inf)   Infinity     OverflowError        Infinity
#   0^-1         Infinity     ValueError           Infinity
#
# Every one of those is in the shared corpus, so the wrappers cannot silently
# regress.
def _ln(value: float) -> float:
    if math.isnan(value):
        return math.nan
    if value == 0.0:
        return -math.inf
    if value < 0.0:
        return math.nan
    return math.log(value)


def _log10(value: float) -> float:
    if math.isnan(value):
        return math.nan
    if value == 0.0:
        return -math.inf
    if value < 0.0:
        return math.nan
    return math.log10(value)


def _exp(value: float) -> float:
    if math.isnan(value):
        return math.nan
    try:
        return math.exp(value)
    except OverflowError:
        return math.inf


def _floor(value: float) -> float:
    if math.isnan(value) or math.isinf(value):
        return value
    return float(math.floor(value))


def _ceil(value: float) -> float:
    if math.isnan(value) or math.isinf(value):
        return value
    return float(math.ceil(value))


_FUNCTIONS: dict[str, Callable[[float], float]] = {
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "asin": math.asin,
    "acos": math.acos,
    "atan": math.atan,
    "sqrt": math.sqrt,
    "abs": abs,
    "ln": _ln,
    "log": _log10,
    "exp": _exp,
    "floor": _floor,
    "ceil": _ceil,
}


def _safe(function: Callable[[float], float], argument: float) -> float:
    """Call a whitelisted function, turning a domain error into NaN.

    ``math.sqrt(-1)`` raises ``ValueError`` and ``math.log(0)`` raises
    ``ValueError``, where JavaScript returns NaN. The two evaluators must agree, so
    the difference is removed here rather than in every caller: a domain error is a
    value, and the geometry layer decides what an undefined value means.
    """
    try:
        return float(function(argument))
    except (ValueError, OverflowError):
        return math.nan


@dataclass
class Budget:
    """Counted evaluations, so a hostile scene cannot spin the validator."""

    limit: int
    used: int = 0
    exceeded: bool = False

    def spend(self, count: int = 1) -> bool:
        if self.exceeded:
            return False
        if self.used + count > self.limit:
            self.exceeded = True
            return False
        self.used += count
        return True


@dataclass
class EvaluationResult:
    value: float
    evaluations: int = 1


def evaluate(
    node: Node,
    variables: Mapping[str, float] | None = None,
    bindings: Mapping[str, float] | None = None,
    *,
    budget: Budget | None = None,
) -> float:
    """Evaluate one parsed tree.

    Returns NaN for a missing variable or a domain error rather than raising: the
    geometry layer treats a non-finite value as "no geometry here", which is what
    makes ``sqrt(x)`` stop at zero instead of failing the whole scene.

    ``budget`` is decremented per node visited when supplied, so the caller can cap
    total work across many samples.
    """
    return _walk(node, variables or {}, bindings or {}, budget)


def _walk(
    node: Node,
    variables: Mapping[str, float],
    bindings: Mapping[str, float],
    budget: Budget | None,
) -> float:
    if budget is not None and not budget.spend(1):
        return math.nan

    kind = node[0]

    if kind == "num":
        return float(node[1])
    if kind == "const":
        return float(CONSTANTS[node[1]])
    if kind == "var":
        return float(variables.get(node[1], math.nan))
    if kind == "param":
        return float(bindings.get(node[1], math.nan))
    if kind == "neg":
        return -_walk(node[1], variables, bindings, budget)
    if kind == "bin":
        operator = node[1]
        left = _walk(node[2], variables, bindings, budget)
        right = _walk(node[3], variables, bindings, budget)
        if operator == "+":
            return left + right
        if operator == "-":
            return left - right
        if operator == "*":
            return left * right
        if operator == "/":
            # Python raises on division by zero where JavaScript returns infinity.
            # Infinity is the value both sides agree on, so produce it here.
            if right == 0.0:
                if left == 0.0 or math.isnan(left):
                    return math.nan
                return math.copysign(math.inf, left) * math.copysign(1.0, right)
            return left / right
        if operator == "^":
            return _power(left, right)
        raise AssertionError(f"unknown operator {operator!r}")
    if kind == "call":
        argument = _walk(node[2], variables, bindings, budget)
        function = _FUNCTIONS.get(node[1])
        if function is None:
            return math.nan
        if math.isnan(argument):
            return math.nan
        return _safe(function, argument)

    raise AssertionError(f"unknown node kind {kind!r}")


def _power(base: float, exponent: float) -> float:
    """``a ** b`` with JavaScript's answer instead of Python's exceptions.

    ``(-8) ** (1/3)`` is NaN in JavaScript and a complex number in Python; ``0 ** -1``
    raises ``ValueError`` in Python and is Infinity in JavaScript. Both are resolved
    to the JavaScript result because that is the value the client computes, and a
    validator that disagrees with the renderer about a number is worse than no
    validator.

    ``NaN ** 0`` is 1 in JavaScript (ECMA-262: if the exponent is +0, the result is
    1 whatever the base) and was NaN here until the differential fuzz corpus caught
    it on ``(0.2 + NaN) ^ 0``. That is the whole argument for having a fuzz corpus.
    """
    # The zero-exponent rule comes first, because it outranks the NaN base.
    if exponent == 0.0:
        return 1.0
    if math.isnan(base) or math.isnan(exponent):
        return math.nan
    # Zero to a negative power: Infinity, carrying the sign of a negative zero base
    # exactly as IEEE 754 and `Math.pow` do.
    if base == 0.0 and exponent < 0.0:
        return -math.inf if math.copysign(1.0, base) < 0 and _is_odd_integer(exponent) else math.inf
    try:
        return math.pow(base, exponent)
    except OverflowError:
        # `Math.pow(2, 1024)` is Infinity; Python raises.
        return math.inf
    except ValueError:
        # Negative base with a fractional exponent: no real root.
        return math.nan


def _is_odd_integer(value: float) -> bool:
    return math.isfinite(value) and float(value).is_integer() and int(value) % 2 == 1


@dataclass
class ProbeSummary:
    """What a bounded probe learned about one expression."""

    evaluated: int = 0
    defined: int = 0
    undefined: int = 0
    non_finite: int = 0
    minimum: float = math.inf
    maximum: float = -math.inf
    budget_exceeded: bool = False
    samples: list[float] = field(default_factory=list)

    @property
    def all_undefined(self) -> bool:
        return self.defined == 0 and self.evaluated > 0

    def note(self, value: float, *, keep: bool = False) -> None:
        self.evaluated += 1
        if math.isnan(value):
            self.undefined += 1
            return
        if math.isinf(value):
            self.non_finite += 1
            return
        self.defined += 1
        if value < self.minimum:
            self.minimum = value
        if value > self.maximum:
            self.maximum = value
        if keep:
            self.samples.append(value)

    def as_dict(self) -> dict[str, object]:
        return {
            "evaluated": self.evaluated,
            "defined": self.defined,
            "undefined": self.undefined,
            "nonFinite": self.non_finite,
            "min": None if self.defined == 0 else self.minimum,
            "max": None if self.defined == 0 else self.maximum,
            "budgetExceeded": self.budget_exceeded,
        }
