"""Trusted tree-to-constructor bridge, used only inside the symbolic worker.

Candidate strings are internal diagnostics, never certified mathematical
claims. Original syntax and conditions travel separately from every candidate.
No parser for Python/SymPy strings is part of this module.
"""
from __future__ import annotations

from dataclasses import asdict

from app.assistance.exact import Problem, GRAMMAR_VERSION, ExactInputError, MAX_POWER, MAX_RATIONAL_BITS

ENGINE_VERSION = "sympy-1.14.0"
MPMATH_VERSION = "1.3.0"


def expressions(problem: Problem):
    import sympy as sp
    import mpmath
    if sp.__version__ != "1.14.0" or mpmath.__version__ != MPMATH_VERSION:
        raise RuntimeError("Pinned symbolic engine unavailable.")
    names = set(problem.variables)
    if problem.operation == "create_graph":
        names.add(problem.sides[0].tree[1])
    symbols = {name: sp.Symbol(name, real=True) for name in names}
    constants = {"e": sp.E, "pi": sp.pi}
    funcs = {"sin": sp.sin, "cos": sp.cos, "tan": sp.tan, "asin": sp.asin,
             "acos": sp.acos, "atan": sp.atan, "sqrt": sp.sqrt, "abs": sp.Abs,
             "ln": sp.log, "log": lambda a: sp.log(a,sp.Integer(10)),
             "exp": sp.exp, "floor": sp.floor, "ceil": sp.ceiling}

    def bounded(value):
        if isinstance(value,sp.Rational) and max(int(value.p).bit_length(),int(value.q).bit_length())>MAX_RATIONAL_BITS:
            raise ExactInputError("LIMIT_RATIONAL")
        return value

    def visit(node):
        kind=node[0]
        if kind=="num":
            value=node[1]
            return sp.Rational(value.numerator,value.denominator)
        if kind=="var": return symbols[node[1]]
        if kind=="const": return constants[node[1]]
        if kind=="neg": return bounded(sp.Mul(sp.Integer(-1),visit(node[1])))
        if kind=="call": return bounded(funcs[node[1]](visit(node[2])))
        if kind=="bin":
            op,a,b=node[1:4]; left,right=visit(a),visit(b)
            if op=="+":return bounded(sp.Add(left,right))
            if op=="-":return bounded(sp.Add(left,sp.Mul(sp.Integer(-1),right)))
            if op=="*":return bounded(sp.Mul(left,right))
            if op=="/":return bounded(sp.Mul(left,sp.Pow(right,sp.Integer(-1))))
            if op=="^":
                # A function or symbolic cancellation can reveal a rational
                # exponent that was unknown during structural preflight.
                # Recheck before Pow; do not evaluate unresolved exponent
                # branches or let a hidden constant bypass the same budget.
                if isinstance(right,sp.Rational):
                    if abs(right)>MAX_POWER or right.q>MAX_POWER:
                        raise ExactInputError("LIMIT_EXPONENT")
                    if isinstance(left,sp.Rational) and right.q==1 and (
                        max(int(left.p).bit_length(),int(left.q).bit_length())*abs(int(right.p))>MAX_RATIONAL_BITS
                    ):
                        raise ExactInputError("LIMIT_RATIONAL")
                    return bounded(sp.Pow(left,right))
                return sp.Pow(left,right,evaluate=False)
        raise RuntimeError("Unexpected trusted syntax node.")

    return sp,symbols,tuple(visit(s.tree) for s in problem.sides)


def construct(problem:Problem) -> dict:
    _,_,values=expressions(problem)
    return {
        "original":problem.original, "operation":problem.operation,
        "variables":list(problem.variables), "domain":problem.domain,
        "sides":[{"source":s.source,"start":s.start,"end":s.end,
                  "tokens":[asdict(t) for t in s.tokens]} for s in problem.sides],
        "conditions":list(problem.conditions), "candidates":[str(value) for value in values],
        "evaluation_point":problem.evaluation_point,
        "grammar_version":GRAMMAR_VERSION,"engine_version":ENGINE_VERSION,
    }
