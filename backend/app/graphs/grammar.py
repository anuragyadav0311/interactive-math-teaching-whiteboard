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
# Authoring guard, intentionally separate from the historical native graph
# renderer. Reject lossy folding before either ordered meaning or exact maths
# can independently agree on the same mistranslated tree. Offsets refer to
# the untouched source in Unicode code points.
NOTATION_MESSAGE = "Write the full exponent as x^23. Use * for multiplication."
_SCRIPT = re.compile(r"[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾ⁿⁱ]+")
_COMPLETE_INTEGER_SCRIPT = re.compile(r"[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+\Z")

def ambiguous_math_span(text, *, allow_integer_run=False):
    for match in _SCRIPT.finditer(text):
        a,b=match.span()
        run=match.group()
        before=text[:a].rstrip()
        after=text[b:]
        right=after.lstrip()
        # A second caret/exponent, joined baseline numeral, decimal or
        # scientific suffix is never inferred. A following identifier without
        # a separator must be written as an explicit product.
        nested=re.search(r"\^\s*[+\-−]?\s*[A-Za-z0-9_.]+\Z",before)
        if before.endswith(")"):
            depth=1;j=len(before)-2
            while j>=0 and depth:
                if before[j]==")":depth+=1
                elif before[j]=="(":depth-=1
                j-=1
            if not depth:
                prefix=before[:j+1].rstrip()
                nested=nested or re.search(r"\^\s*(?:[A-Za-z]+)?\Z",prefix)
        if (not before or before.endswith("^") or nested or
                (not allow_integer_run and run not in ("²","³")) or
                (allow_integer_run and not _COMPLETE_INTEGER_SCRIPT.fullmatch(run)) or
                (right and re.match(r"(?:[0-9^]|\.[0-9])",right)) or
                (after and re.match(r"[A-Za-z_(]",after))):
            return a,b
    for i,c in enumerate(text):
        if c=="π" and ((i and re.match(r"[A-Za-z_π]",text[i-1])) or
                        (i+1<len(text) and re.match(r"[A-Za-z0-9_π]",text[i+1]))):
            return i,i+1
    return None


# The only variable in a 2D graph. A graph is y = f(x); x is not a parameter.
INDEPENDENT_VARIABLE = "x"

# What a 2D graph is parsed against, and the default for every call site.
#
# M8.3 gave the grammar a *variable set* rather than one hard-coded name, because
# a 3D surface is `z = f(x, y)` and a parametric curve is `x(t), y(t), z(t)`.
# There is still one parser and one grammar; only the names it will accept as a
# coordinate differ. The default is the 2D contract, so nothing that worked before
# M8.3 parses differently — the shared corpus is what holds that down.
DEFAULT_VARIABLES: tuple[str, ...] = (INDEPENDENT_VARIABLE,)

# The variable sets the 3D scene kinds use. Enumerated here so the client, the
# server and the documentation all quote the same lists.
VARIABLES_2D: tuple[str, ...] = ("x",)
VARIABLES_SURFACE: tuple[str, ...] = ("x", "y")
VARIABLES_IMPLICIT_SURFACE: tuple[str, ...] = ("x", "y", "z")
VARIABLES_CURVE: tuple[str, ...] = ("t",)
VARIABLES_POINT: tuple[str, ...] = ()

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
#
# This is the *2D* set, computed from `DEFAULT_VARIABLES` on purpose. `y` and `t`
# stay legal parameter names in a 2D graph because they were legal before M8.3 and
# a stored lesson may depend on it; reserving every name the app knows about would
# reject graphs that validated last week. `reserved_names_for` is the same rule
# for any other variable set.
RESERVED_NAMES: frozenset[str] = frozenset(
    {*DEFAULT_VARIABLES, *CONSTANTS, *FUNCTIONS}
)


def reserved_names_for(variables: tuple[str, ...]) -> frozenset[str]:
    """The names a parameter may not take, for the variable set in use."""
    return frozenset({*variables, *CONSTANTS, *FUNCTIONS})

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


def authoring_notation_error(raw: str) -> GraphError | None:
    """New-entry validation only. Stored native expressions remain v1 reads."""
    span = ambiguous_math_span(raw)
    return GraphError("AMBIGUOUS_NOTATION", NOTATION_MESSAGE, span[0], span[1]-span[0]) if span else None


def check_identifier_shape(name: str) -> bool:
    return bool(IDENTIFIER_PATTERN.match(name))


def expression_char_limit() -> int:
    return limits.GRAPH_MAX_EXPRESSION_CHARS
