from __future__ import annotations

import math
import re
from typing import Callable

from fastapi import HTTPException
import sympy as sp
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)

X_SYMBOL, Y_SYMBOL = sp.symbols("x y", real=True)

_FORBIDDEN_TOKENS = re.compile(
    r"__|import|exec|eval|compile|open|getattr|setattr|delattr|globals|locals|"
    r"builtins|lambda|class|subclasses|mro|bases|os\.|sys\.|subprocess",
    re.IGNORECASE,
)

# Reject brackets, quotes, statements, and non-numeric attribute access (e.g. "x.foo")
_DISALLOWED_SYNTAX = re.compile(r"[\[\]{};:\"'`@$\\]|(?<![0-9])\.(?![0-9])|[A-Za-z_]\s*\.")

_ALLOWED_GLOBAL_DICT: dict[str, object] = {
    "__builtins__": {},
    "Add": sp.Add,
    "Mul": sp.Mul,
    "Pow": sp.Pow,
    "Integer": sp.Integer,
    "Float": sp.Float,
    "Rational": sp.Rational,
    "Symbol": sp.Symbol,
}

_ALLOWED_LOCAL_DICT: dict[str, object] = {
    "x": X_SYMBOL,
    "y": Y_SYMBOL,
    "e": sp.E,
    "E": sp.E,
    "pi": sp.pi,
    "sin": sp.sin,
    "cos": sp.cos,
    "tan": sp.tan,
    "cot": sp.cot,
    "sec": sp.sec,
    "csc": sp.csc,
    "asin": sp.asin,
    "acos": sp.acos,
    "atan": sp.atan,
    "sinh": sp.sinh,
    "cosh": sp.cosh,
    "tanh": sp.tanh,
    "exp": sp.exp,
    "log": sp.log,
    "ln": sp.log,
    "sqrt": sp.sqrt,
    "abs": sp.Abs,
    "Abs": sp.Abs,
}

_TRANSFORMATIONS = (
    (convert_xor,)
    + standard_transformations
    + (implicit_multiplication_application,)
)

_MAX_EXPRESSION_LENGTH = 200
_MAX_SYMPY_NODES = 120


def normalize_equation_text(raw: str) -> str:
    text = raw.strip()
    if not text:
        raise HTTPException(
            status_code=422,
            detail="Please enter a mathematical function of x and y.",
        )

    if len(text) > _MAX_EXPRESSION_LENGTH:
        raise HTTPException(
            status_code=422,
            detail=f"Equation is too long (maximum {_MAX_EXPRESSION_LENGTH} characters).",
        )

    if _FORBIDDEN_TOKENS.search(text) or _DISALLOWED_SYNTAX.search(text):
        raise HTTPException(
            status_code=422,
            detail="Unsupported or unsafe expression syntax.",
        )

    # Allow leading "z = ..." or "f(x, y) = ..."
    lhs_match = re.match(
        r"^\s*(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*(.+)$",
        text,
        flags=re.IGNORECASE,
    )
    if lhs_match:
        text = lhs_match.group(1).strip()
    elif "=" in text:
        raise HTTPException(
            status_code=422,
            detail="Only explicit equations of the form z = f(x, y) or f(x, y) are supported.",
        )

    replacements = {
        "²": "^2",
        "³": "^3",
        "−": "-",
        "–": "-",
        "×": "*",
        "·": "*",
        "÷": "/",
        "π": "pi",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)

    if not text:
        raise HTTPException(
            status_code=422,
            detail="Please enter a mathematical expression after '='.",
        )

    return text


def _validate_sympy_tree(expr: sp.Basic) -> None:
    node_count = 0
    for node in sp.preorder_traversal(expr):
        node_count += 1
        if node_count > _MAX_SYMPY_NODES:
            raise HTTPException(
                status_code=422,
                detail="Expression is too complex to evaluate safely.",
            )
        if isinstance(node, sp.Number):
            try:
                if abs(float(node)) > 1e6:
                    raise HTTPException(
                        status_code=422,
                        detail="Numeric constants larger than 1,000,000 are not permitted.",
                    )
            except (TypeError, ValueError, OverflowError) as exc:
                raise HTTPException(
                    status_code=422,
                    detail="Numeric constant is out of range.",
                ) from exc
        if isinstance(node, sp.Pow):
            if node.base != sp.E and (
                isinstance(node.exp, sp.Pow)
                or (hasattr(node.exp, "has") and node.exp.has(sp.Pow))
            ):
                raise HTTPException(
                    status_code=422,
                    detail="Nested exponents are not permitted.",
                )
            if isinstance(node.exp, sp.Number):
                try:
                    if abs(float(node.exp)) > 20:
                        raise HTTPException(
                            status_code=422,
                            detail="Exponents larger than 20 are not permitted.",
                        )
                except (TypeError, ValueError, OverflowError) as exc:
                    raise HTTPException(
                        status_code=422,
                        detail="Exponent is out of range.",
                    ) from exc


def parse_safe_bivariate_expr(raw_equation: str) -> tuple[str, sp.Expr]:
    normalized = normalize_equation_text(raw_equation)

    try:
        raw_parsed = parse_expr(
            normalized,
            local_dict=_ALLOWED_LOCAL_DICT,
            global_dict=_ALLOWED_GLOBAL_DICT,
            transformations=_TRANSFORMATIONS,
            evaluate=False,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Could not parse equation: {exc}",
        ) from exc

    if not isinstance(raw_parsed, sp.Basic):
        raise HTTPException(
            status_code=422,
            detail="Expression did not produce a valid mathematical formula.",
        )

    _validate_sympy_tree(raw_parsed)
    expr = sp.simplify(raw_parsed) if False else raw_parsed.doit()
    unknown_symbols = expr.free_symbols - {X_SYMBOL, Y_SYMBOL}
    if unknown_symbols:
        names = ", ".join(sorted(str(s) for s in unknown_symbols))
        raise HTTPException(
            status_code=422,
            detail=f"Unsupported symbol(s): {names}. Use variables x and y only.",
        )

    _validate_sympy_tree(expr)
    return normalized, expr


def compile_safe_evaluator(expr: sp.Expr) -> Callable[[float, float], float | None]:
    fn = sp.lambdify((X_SYMBOL, Y_SYMBOL), expr, modules=["math"])

    def evaluate(x_val: float, y_val: float) -> float | None:
        try:
            raw = fn(x_val, y_val)
            if isinstance(raw, complex):
                if abs(raw.imag) > 1e-9:
                    return None
                val = float(raw.real)
            else:
                val = float(raw)
        except (ZeroDivisionError, ValueError, OverflowError, TypeError):
            return None
        if not math.isfinite(val):
            return None
        return val

    return evaluate
