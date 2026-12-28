"""Bounded exact tangent and normal lines for real quadratics and cubics."""
from dataclasses import dataclass
from fractions import Fraction as F

from app.assistance.linear_systems import SystemError, rational

VERSION = "inkplot-tangent-lines-v1"
KINDS = {"slope", "tangent", "normal"}


class TangentError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported tangent or normal line.")


def _require(ok):
    if not ok:
        raise TangentError()


def _q(raw, *, proof=False):
    try:
        return rational(raw, proof=proof)
    except SystemError:
        raise TangentError() from None


@dataclass(frozen=True)
class TangentTask:
    kind: str
    at: F
    coefficients: tuple[F, ...]

    def wire(self):
        return {"kind": self.kind, "at": str(self.at),
                "coefficients": [str(c) for c in self.coefficients]}


def parse_tangent(raw):
    _require(type(raw) is dict and set(raw) == {"kind", "at", "coefficients"}
             and type(raw["kind"]) is str and raw["kind"] in KINDS)
    p = raw["coefficients"]
    _require(type(p) is list and len(p) in (3, 4))
    at, coefficients = _q(raw["at"]), tuple(_q(v) for v in p)
    _require(coefficients[-1] != 0 and abs(at) <= 12)
    return TangentTask(raw["kind"], at, coefficients)


def _canonical(task):
    _require(isinstance(task, TangentTask) and parse_tangent(task.wire()) == task)


def tangent_tier_suitable(task, tier):
    _canonical(task)
    p = task.coefficients
    if tier == "Easy":
        return task.kind == "slope" and len(p) == 3 and all(v.denominator == 1 for v in (task.at, *p))
    if tier == "Standard":
        return task.kind == "tangent" and len(p) == 4 and task.at.denominator > 1
    return tier == "Challenge" and task.kind == "normal" and task.at.denominator > 1


def solve_tangent(task):
    """Worker computes derivatives by the power rule, then Horner evaluation."""
    _canonical(task)
    x, p = task.at, task.coefficients

    def horner(coefficients):
        v = F(0)
        for c in reversed(coefficients):
            v = v * x + c
        return v

    y = horner(p)
    slope = horner(tuple(i * p[i] for i in range(1, len(p))))
    tangent = str(y - slope*x) if task.kind != "slope" else None
    normal = None
    if task.kind == "normal":
        if not slope:
            normal = {"kind": "vertical", "x": str(x)}
        else:
            m = -1/slope
            normal = {"kind": "sloped", "slope": str(m), "intercept": str(y - m*x)}
    return {"schema_version": 1, "kind": "tangent_lines_checked", "engine_version": VERSION,
            "task": task.wire(), "y": str(y), "slope": str(slope), "tangent_intercept": tangent, "normal": normal}


def verify_tangent_result(task, proof):
    """API certifies from exact centered secants and independent incidence tests."""
    _canonical(task)
    _require(type(proof) is dict and set(proof) ==
             {"schema_version", "kind", "engine_version", "task", "y", "slope", "tangent_intercept", "normal"}
             and type(proof["schema_version"]) is int and proof["schema_version"] == 1
             and proof["kind"] == "tangent_lines_checked" and proof["engine_version"] == VERSION
             and proof["task"] == task.wire() and parse_tangent(proof["task"]) == task)
    x, p = task.at, task.coefficients

    def evaluate(z):
        return sum((c*z**i for i,c in enumerate(p)), F(0))

    # For a cubic the centered secant is f'(x) + c3*h^2 exactly.
    # Extrapolation with h=1 and h=2 cancels the cubic error, not a numerical estimate.
    d1 = (evaluate(x+1)-evaluate(x-1))/2
    d2 = (evaluate(x+2)-evaluate(x-2))/4
    y, slope = _q(proof["y"], proof=True), _q(proof["slope"], proof=True)
    _require(y == evaluate(x) and slope == (4*d1-d2)/3)
    t, n = proof["tangent_intercept"], proof["normal"]
    if task.kind == "slope":
        _require(t is None and n is None)
        return proof
    _require(slope*x + _q(t, proof=True) == y)
    if task.kind == "tangent":
        _require(n is None)
    elif not slope:
        _require(type(n) is dict and set(n) == {"kind", "x"} and n["kind"] == "vertical"
                 and _q(n["x"], proof=True) == x)
    else:
        _require(type(n) is dict and set(n) == {"kind", "slope", "intercept"} and n["kind"] == "sloped")
        m, b = _q(n["slope"], proof=True), _q(n["intercept"], proof=True)
        _require(m*slope == -1 and m*x + b == y)
    return proof
