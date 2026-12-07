"""Conservative validation proofs over the same safe AST as the client."""

from __future__ import annotations

import math

from app.graphs.grammar import CONSTANTS
from app.graphs.parser import Node

Range = tuple[float, float]
_UNBOUNDED = (-math.inf, math.inf)


def _degree(node: Node) -> int:
    kind = node[0]
    if kind == "var":
        return 1
    if kind in ("num", "const", "param"):
        return 0
    if kind == "neg":
        return _degree(node[1])
    if kind == "call":
        return 0 if _degree(node[2]) == 0 else 2
    _, operator, a, b = node
    left, right = _degree(a), _degree(b)
    if left == right == 0:
        return 0
    if operator in ("+", "-"):
        return max(left, right)
    if operator == "*":
        return left + right
    if operator == "/" and right == 0:
        return left
    if operator == "^" and b == ("num", 1):
        return left
    return 2


def is_affine_plane(node: Node) -> bool:
    return _degree(node) <= 1


def _supports_domain_proof(node: Node, parameters: bool = False) -> bool:
    kind = node[0]
    if kind == "param":
        return parameters
    if kind == "neg":
        return _supports_domain_proof(node[1], parameters)
    if kind == "call":
        return node[1] in ("sqrt", "ln", "log") and _supports_domain_proof(node[2], parameters)
    if kind == "bin":
        _, operator, a, b = node
        return (operator != "^" or b == ("num", 2)) and (
            _supports_domain_proof(a, parameters) and _supports_domain_proof(b, parameters)
        )
    return True


def _bounds(*numbers: float) -> Range:
    if any(math.isnan(value) for value in numbers):
        return _UNBOUNDED
    return min(numbers), max(numbers)


def _enclose(node: Node, variables: dict[str, Range], bindings: dict[str, float] | None = None) -> Range | None:
    kind = node[0]
    if kind in ("num", "const"):
        value = float(node[1] if kind == "num" else CONSTANTS[node[1]])
        return value, value
    if kind == "var":
        return variables[node[1]]
    if kind == "param":
        value = (bindings or {}).get(node[1])
        return None if value is None else (value, value)
    if kind == "neg":
        part = _enclose(node[1], variables, bindings)
        return None if part is None else (-part[1], -part[0])
    if kind == "call":
        argument = _enclose(node[2], variables, bindings)
        if argument is None:
            return None
        low, high = argument
        if node[1] == "sqrt":
            return None if high < 0 else (math.sqrt(max(low, 0)), math.sqrt(high))
        if high <= 0:
            return None
        log = math.log if node[1] == "ln" else math.log10
        return (-math.inf if low <= 0 else log(low)), log(high)

    _, operator, a, b = node
    left, right = _enclose(a, variables, bindings), _enclose(b, variables, bindings)
    if left is None or right is None:
        return None
    x, y = left
    u, v = right
    if operator == "+":
        return _bounds(x + u, y + v)
    if operator == "-":
        return _bounds(x - v, y - u)
    if operator == "*":
        return _bounds(x * u, x * v, y * u, y * v)
    if operator == "/":
        if u == v == 0:
            return None
        if u <= 0 <= v:
            return _UNBOUNDED
        return _bounds(x / u, x / v, y / u, y / v)
    return (0, max(x * x, y * y)) if x <= 0 <= y else _bounds(x * x, y * y)


def proved_undefined(node: Node, variables: dict[str, Range]) -> bool:
    """Prove a domain is empty, or leave the result undecided."""
    return (
        all(math.isfinite(low) and math.isfinite(high) and low < high for low, high in variables.values())
        and _supports_domain_proof(node)
        and _enclose(node, variables) is None
    )

def crosses_proven_boundary(
    node: Node, start: tuple[float, float], end: tuple[float, float], bindings: dict[str, float],
) -> bool:
    """Resolve known rational and domain boundaries along a short annotation segment."""
    if not _supports_domain_proof(node, parameters=True):
        return False

    def blocked(a: tuple[float, float], b: tuple[float, float], depth: int) -> bool:
        box = {"x": (min(a[0], b[0]), max(a[0], b[0])),
               "y": (min(a[1], b[1]), max(a[1], b[1]))}
        interval = _enclose(node, box, bindings)
        if interval is not None and all(math.isfinite(value) for value in interval):
            return False
        middle = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        return depth == 0 or blocked(a, middle, depth - 1) or blocked(middle, b, depth - 1)

    return blocked(start, end, 4)
