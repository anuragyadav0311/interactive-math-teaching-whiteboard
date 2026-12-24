"""Recursive-descent parser for the restricted expression grammar.

No ``eval``, no ``exec``, no ``compile``, no imports, no attribute access. The
output is a tree of tuples that the client renders from and that the server uses
only for size and shape checks — the server never evaluates a graph.

Depth is bounded *during* parsing, not after: a hostile ``((((...))))`` is refused
at the limit instead of building a deep tree first. Unary chains are bounded the
same way, because ``-----x`` recurses too.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable

from app.core import limits
from app.graphs.grammar import (
    CONSTANTS,
    DEFAULT_VARIABLES,
    FUNCTIONS,
    INDEPENDENT_VARIABLE,
    OPERATORS,
    ExpressionError,
    GraphError,
    check_identifier_shape,
    normalise_expression,
)

# A tuple tree. Kept deliberately plain: it is cheap to build, cheap to count,
# and impossible to confuse with anything executable.
Node = tuple


@dataclass(frozen=True)
class _Token:
    kind: str  # num | ident | op | lparen | rparen | comma | eof
    value: str
    position: int
    length: int


@dataclass(frozen=True)
class ParsedExpression:
    ast: Node
    sexpr: str
    node_count: int
    depth: int
    normalised: str
    variables: tuple[str, ...] = DEFAULT_VARIABLES
    source: str = ""
    numeral_lexemes: tuple[str, ...] = ()


def _fail(code: str, message: str, position: int | None = None, length: int | None = None) -> None:
    raise ExpressionError(GraphError(code=code, message=message, position=position, length=length))


def _tokenize(text: str) -> list[_Token]:
    tokens: list[_Token] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in " \t\r\n":
            i += 1
            continue

        if ch.isdigit() or (ch == "." and i + 1 < n and text[i + 1].isdigit()):
            start = i
            while i < n and text[i].isdigit():
                i += 1
            if i < n and text[i] == ".":
                # A trailing dot ("5.") is not a number: it would make "2.x"
                # parse as 2*x, which is a worse surprise than an error.
                if i + 1 >= n or not text[i + 1].isdigit():
                    _fail(
                        "UNEXPECTED_CHARACTER",
                        "A decimal point must be followed by a digit.",
                        i,
                        1,
                    )
                i += 1
                while i < n and text[i].isdigit():
                    i += 1
            # Exponent form requires at least one digit, so "2e" stays 2*e.
            if i < n and text[i] in "eE" and i + 1 < n and (
                text[i + 1].isdigit()
                or (text[i + 1] in "+-" and i + 2 < n and text[i + 2].isdigit())
            ):
                i += 1
                if text[i] in "+-":
                    i += 1
                while i < n and text[i].isdigit():
                    i += 1
            tokens.append(_Token("num", text[start:i], start, i - start))
            continue

        if ch.isalpha() or ch == "_":
            start = i
            while i < n and (text[i].isalnum() or text[i] == "_"):
                i += 1
            tokens.append(_Token("ident", text[start:i], start, i - start))
            continue

        if ch in OPERATORS:
            tokens.append(_Token("op", ch, i, 1))
            i += 1
            continue
        if ch == "(":
            tokens.append(_Token("lparen", ch, i, 1))
            i += 1
            continue
        if ch == ")":
            tokens.append(_Token("rparen", ch, i, 1))
            i += 1
            continue
        if ch == ",":
            tokens.append(_Token("comma", ch, i, 1))
            i += 1
            continue

        _fail(
            "UNEXPECTED_CHARACTER",
            f"Unexpected character {ch!r}. Only numbers, x, declared parameters, "
            "the listed functions and + - * / ^ ( ) are allowed.",
            i,
            1,
        )

    tokens.append(_Token("eof", "", n, 0))
    return tokens


def _format_number(value: float) -> str:
    """Canonical text for a literal, so two languages agree on the S-expression."""
    # ECMAScript's shortest round-trippable binary64 spelling. All literals
    # are already finite and bounded. Only presentation changes, never the AST.
    if value < 0:
        return "-" + _format_number(-value)
    if float(value).is_integer():
        return str(int(value))
    shortest = repr(value)
    if "e" not in shortest:
        return shortest
    mantissa, exponent_text = shortest.split("e")
    exponent = int(exponent_text)
    if -6 <= exponent < 0:
        return "0." + "0" * (-exponent - 1) + mantissa.replace(".", "")
    return f"{mantissa}e{exponent:+d}"


class _Parser:
    def __init__(
        self,
        tokens: list[_Token],
        parameters: frozenset[str],
        variables: tuple[str, ...] = DEFAULT_VARIABLES,
    ) -> None:
        self._tokens = tokens
        self._index = 0
        self._parameters = parameters
        # A tuple, not a set: `_primary` needs a stable order to pick the
        # single-character variable for the `xy` hint, and a set's iteration order
        # is not something two languages agree on.
        self._variables = variables
        self._nodes = 0
        self._max_depth = 0

    # --- token helpers ---------------------------------------------------
    def _peek(self) -> _Token:
        return self._tokens[self._index]

    def _advance(self) -> _Token:
        token = self._tokens[self._index]
        self._index += 1
        return token

    def _node(self, node: Node, depth: int) -> Node:
        self._nodes += 1
        if self._nodes > limits.GRAPH_MAX_AST_NODES:
            _fail(
                "AST_TOO_LARGE",
                f"This expression is too complex (limit {limits.GRAPH_MAX_AST_NODES} elements).",
            )
        if depth > self._max_depth:
            self._max_depth = depth
        return node

    def _enter(self, depth: int) -> None:
        if depth > limits.GRAPH_MAX_AST_DEPTH:
            _fail(
                "AST_TOO_DEEP",
                f"This expression is nested too deeply (limit {limits.GRAPH_MAX_AST_DEPTH}).",
            )

    # --- grammar ---------------------------------------------------------
    def parse(self) -> Node:
        node = self._additive(0)
        token = self._peek()
        if token.kind != "eof":
            _fail(
                "UNEXPECTED_TOKEN",
                f"Unexpected {token.value!r}.",
                token.position,
                token.length,
            )
        return node

    def _additive(self, depth: int) -> Node:
        self._enter(depth)
        left = self._multiplicative(depth)
        while True:
            token = self._peek()
            if token.kind == "op" and token.value in ("+", "-"):
                self._advance()
                right = self._multiplicative(depth)
                left = self._node(("bin", token.value, left, right), depth)
                continue
            return left

    def _multiplicative(self, depth: int) -> Node:
        left = self._unary(depth)
        while True:
            token = self._peek()
            if token.kind == "op" and token.value in ("*", "/"):
                self._advance()
                right = self._unary(depth)
                left = self._node(("bin", token.value, left, right), depth)
                continue
            if self._implicit_multiplication():
                right = self._unary(depth)
                left = self._node(("bin", "*", left, right), depth)
                continue
            return left

    def _implicit_multiplication(self) -> bool:
        """`2x`, `3(x+1)`, `(x+1)(x-1)`, `x(x+1)` — but never `xy`.

        `xy` is refused rather than read as `x*y`: it is at least as likely to be
        a typo for `x` or a two-letter parameter name, and a silent `x*y` would
        plot a wrong line with no warning.
        """
        previous = self._tokens[self._index - 1]
        upcoming = self._peek()
        if previous.kind not in ("num", "rparen", "ident"):
            return False
        if upcoming.kind not in ("num", "ident", "lparen"):
            return False
        if previous.kind == "ident" and upcoming.kind == "ident":
            _fail(
                "AMBIGUOUS_IMPLICIT_MULTIPLICATION",
                f"Write {previous.value}*{upcoming.value} — two names in a row are ambiguous.",
                upcoming.position,
                upcoming.length,
            )
        return True

    def _unary(self, depth: int) -> Node:
        self._enter(depth)
        token = self._peek()
        if token.kind == "op" and token.value in ("+", "-"):
            self._advance()
            operand = self._unary(depth + 1)
            if token.value == "+":
                return operand
            return self._node(("neg", operand), depth)
        return self._power(depth)

    def _power(self, depth: int) -> Node:
        self._enter(depth)
        base = self._primary(depth)
        token = self._peek()
        if token.kind == "op" and token.value == "^":
            self._advance()
            # Right-associative, and it binds tighter than unary minus, so
            # -x^2 is -(x^2) and 2^-1 works.
            exponent = self._unary(depth + 1)
            return self._node(("bin", "^", base, exponent), depth)
        return base

    def _number_node(self, token: _Token, depth: int) -> Node:
        """Numeric leaf conversion; graph rendering retains its binary64 path."""
        try:
            value = float(token.value)
        except ValueError:
            _fail("UNEXPECTED_TOKEN", "Invalid number.", token.position, token.length)
        if not math.isfinite(value) or abs(value) > limits.GRAPH_MAX_NUMERIC_LITERAL:
            _fail(
                "NUMBER_OUT_OF_RANGE",
                f"The number {token.value} is out of range.",
                token.position,
                token.length,
            )
        return self._node(("num", value), depth)

    def _primary(self, depth: int) -> Node:
        self._enter(depth)
        token = self._advance()

        if token.kind == "num":
            return self._number_node(token, depth)

        if token.kind == "lparen":
            inner = self._additive(depth + 1)
            closing = self._advance()
            if closing.kind != "rparen":
                _fail(
                    "UNBALANCED_PARENTHESIS",
                    "Missing a closing ')'.",
                    token.position,
                    token.length,
                )
            return inner

        if token.kind == "rparen":
            _fail(
                "UNEXPECTED_TOKEN",
                "Unexpected ')'.",
                token.position,
                token.length,
            )

        if token.kind == "ident":
            name = token.value

            if name in FUNCTIONS:
                opening = self._advance()
                if opening.kind != "lparen":
                    _fail(
                        "WRONG_ARITY",
                        f"{name} needs one argument in parentheses, e.g. {name}(x).",
                        token.position,
                        token.length,
                    )
                argument = self._additive(depth + 1)
                separator = self._peek()
                if separator.kind == "comma":
                    _fail(
                        "WRONG_ARITY",
                        f"{name} takes exactly one argument.",
                        separator.position,
                        separator.length,
                    )
                closing = self._advance()
                if closing.kind != "rparen":
                    _fail(
                        "UNBALANCED_PARENTHESIS",
                        f"Missing a closing ')' for {name}(",
                        opening.position,
                        opening.length,
                    )
                return self._node(("call", name, argument), depth)

            if not check_identifier_shape(name):
                hint = name.lower()
                if hint in FUNCTIONS:
                    _fail(
                        "UNKNOWN_IDENTIFIER",
                        f"Unknown name {name!r}. Function names are lowercase: {hint}(x).",
                        token.position,
                        token.length,
                    )
                _fail(
                    "UNKNOWN_IDENTIFIER",
                    f"Unknown name {name!r}. Only lowercase names are allowed.",
                    token.position,
                    token.length,
                )

            if name in self._variables:
                return self._node(("var", name), depth)

            if name in CONSTANTS:
                return self._node(("const", name), depth)

            if name in self._parameters:
                return self._node(("param", name), depth)

            # An unknown name followed by "(" is a call attempt, which deserves a
            # clearer message than "unknown identifier".
            if self._peek().kind == "lparen":
                _fail(
                    "UNKNOWN_FUNCTION",
                    f"{name} is not a supported function.",
                    token.position,
                    token.length,
                )

            # `xy` is one identifier, not `x` then `y`, so it cannot be caught by
            # the adjacency rule. It is still the most common way a teacher types
            # a product, so say so rather than asking them to declare a parameter
            # called "xy". On a surface the pair that matters is `xy`; on a 2D
            # graph it is the same rule as before M8.3.
            first_variable = next((v for v in self._variables if len(v) == 1), None)
            if (
                first_variable is not None
                and len(name) == 2
                and name[0] == first_variable
                and name[1].isalpha()
            ):
                _fail(
                    "UNDECLARED_PARAMETER",
                    f"Unknown name {name!r}. Write {first_variable}*{name[1]} to multiply.",
                    token.position,
                    token.length,
                )

            _fail(
                "UNDECLARED_PARAMETER",
                f"{name!r} is not declared. Add it as a parameter first.",
                token.position,
                token.length,
            )

        _fail(
            "UNEXPECTED_TOKEN",
            f"Unexpected {token.value!r}.",
            token.position,
            token.length,
        )


def to_sexpr(node: Node) -> str:
    """Canonical text form, used by tests and by the validate endpoint."""
    kind = node[0]
    if kind == "num":
        return _format_number(node[1])
    if kind == "const":
        return node[1]
    if kind == "var":
        return node[1]
    if kind == "param":
        return node[1]
    if kind == "neg":
        return f"(- {to_sexpr(node[1])})"
    if kind == "bin":
        return f"({node[1]} {to_sexpr(node[2])} {to_sexpr(node[3])})"
    if kind == "call":
        return f"({node[1]} {to_sexpr(node[2])})"
    raise AssertionError(f"unknown node kind {kind}")


def parse_expression(
    raw: str,
    parameters: Iterable[str] = (),
    variables: tuple[str, ...] = DEFAULT_VARIABLES,
) -> ParsedExpression:
    """Parse one expression or raise :class:`ExpressionError`.

    ``parameters`` is the set of names the caller declared; anything else is
    ``UNDECLARED_PARAMETER``. This is why a graph's parameter list must be
    validated before its curves.

    ``variables`` is the set of names that refer to a coordinate. It defaults to
    the 2D contract (``("x",)``), so every existing call site keeps the same
    behaviour and the same S-expression. A 3D surface passes ``("x", "y")``, a
    parametric curve ``("t",)`` and a point ``()``.
    """
    text = normalise_expression(raw).strip()
    if not text:
        _fail("EMPTY_EXPRESSION", "Enter an expression.")
    if len(text) > limits.GRAPH_MAX_EXPRESSION_CHARS:
        _fail(
            "EXPRESSION_TOO_LONG",
            f"This expression is too long (limit {limits.GRAPH_MAX_EXPRESSION_CHARS} characters).",
        )

    tokens = _tokenize(text)
    parser = _Parser(tokens, frozenset(parameters), variables)
    ast = parser.parse()
    return ParsedExpression(
        ast=ast,
        sexpr=to_sexpr(ast),
        node_count=parser._nodes,
        depth=parser._max_depth,
        normalised=text,
        source=raw,
        numeral_lexemes=tuple(token.value for token in tokens if token.kind == "num"),
        variables=variables,
    )
