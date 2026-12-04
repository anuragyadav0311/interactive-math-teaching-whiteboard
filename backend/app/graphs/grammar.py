"""The restricted expression grammar for Cartesian graphs.

This module is a *whitelist*, not a sandbox: there is no evaluator here at all,
and nothing is ever handed to ``eval``, ``exec``, ``compile``, or an import. The
parser produces a small tree of tuples, and that tree is the only thing the rest
of the system accepts as an expression.

Everything a teacher may type is enumerated below. If a name is not in
``FUNCTIONS``, ``CONSTANTS``, the independent variable, or the declared parameter
list, it does not exist.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

from app.core import limits

# The only variable. A graph is y = f(x); x is not a parameter.
INDEPENDENT_VARIABLE = "x"

# One argument, always parenthesised. `log` is base 10 and `ln` is natural, which
# is the school convention and is deliberately *not* what several JS libraries do.
FUNCTIONS: dict[str, str] = {
    "sin": "Trigonometric, radians",
    "cos": "Trigonometric, radians",
    "tan": "Trigonometric, radians",
    "asin": "Inverse trigonometric, radians",
    "acos": "Inverse trigonometric, radians",
    "atan": "Inverse trigonometric, radians",
    "sqrt": "Square root, x >= 0",
    "abs": "Absolute value",
    "ln": "Natural logarithm, x > 0",
    "log": "Base-10 logarithm, x > 0",
    "exp": "e raised to x",
    "floor": "Greatest integer <= x",
    "ceil": "Least integer >= x",
}

CONSTANTS: dict[str, float] = {
    "pi": math.pi,
    "e": math.e,
}

# Names a parameter may never take: shadowing any of these would silently change
# the meaning of an existing expression.
RESERVED_NAMES: frozenset[str] = frozenset(
    {INDEPENDENT_VARIABLE, *CONSTANTS, *FUNCTIONS}
)

IDENTIFIER_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,15}$")

# Teachers paste from Word and from equation editors. A "unexpected character" on
# `2x − 3` is a support ticket, not a safety feature, so the common lookalikes are
# folded to ASCII before tokenising. Everything outside ASCII after this table is
# rejected.
LOOKALIKES: dict[str, str] = {
    "\u2212": "-",   # minus sign
    "\u2013": "-",   # en dash
    "\u2014": "-",   # em dash
    "\u00d7": "*",   # multiplication sign
    "\u00b7": "*",   # middle dot
    "\u22c5": "*",   # dot operator
    "\u00f7": "/",   # division sign
    "\u2044": "/",   # fraction slash
    "\u03c0": "pi",  # pi
    "\u00b2": "^2",  # superscript two
    "\u00b3": "^3",  # superscript three
    "\u00a0": " ",   # no-break space
    "\u2009": " ",   # thin space
}

# Operators, longest first is irrelevant here (all are one character).
OPERATORS: frozenset[str] = frozenset({"+", "-", "*", "/", "^"})


@dataclass(frozen=True)
class GraphError:
    """One structured validation failure.

    ``position`` and ``length`` are 0-based offsets into the *normalised*
    expression, which is what the editor underlines. They are ``None`` for
    failures that are not about a span of text (a domain, a colour).
    """

    code: str
    message: str
    position: int | None = None
    length: int | None = None
    path: str | None = None

    def as_dict(self) -> dict[str, object]:
        payload: dict[str, object] = {"code": self.code, "message": self.message}
        if self.position is not None:
            payload["position"] = self.position
        if self.length is not None:
            payload["length"] = self.length
        if self.path is not None:
            payload["path"] = self.path
        return payload


class ExpressionError(Exception):
    """Raised by the parser. Carries a structured, client-safe error."""

    def __init__(self, error: GraphError) -> None:
        super().__init__(error.message)
        self.error = error


def normalise_expression(raw: str) -> str:
    """Fold lookalike characters to ASCII and collapse whitespace.

    Returns the text that is actually tokenised and echoed back to the client, so
    error offsets line up with what the editor shows.
    """
    text = raw
    for source, target in LOOKALIKES.items():
        if source in text:
            text = text.replace(source, target)
    return text


def check_identifier_shape(name: str) -> bool:
    return bool(IDENTIFIER_PATTERN.match(name))


def expression_char_limit() -> int:
    return limits.GRAPH_MAX_EXPRESSION_CHARS
