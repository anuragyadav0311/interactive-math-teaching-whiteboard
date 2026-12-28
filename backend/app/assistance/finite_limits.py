"""Exact finite-point limits of bounded polynomial, removable and piecewise forms.

The worker uses Horner evaluation/synthetic division. The API verifies the
receipt with independent monomial and shifted-coefficient arithmetic, never
floating samples or teacher-supplied symbolic expressions.
"""
from dataclasses import dataclass
from fractions import Fraction as F
from math import comb

from app.assistance.linear_systems import rational, SystemError

VERSION = "inkplot-finite-limits-v1"
FIELDS = {
    "polynomial": {"kind", "at", "coefficients"},
    "removable": {"kind", "at", "coefficients", "denominator_scale"},
    "piecewise": {"kind", "at", "left", "right", "at_value"},
}


class LimitError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported finite-point limit.")


def _require(ok):
    if not ok:
        raise LimitError()


def _q(raw, *, proof=False):
    try:
        return rational(raw, proof=proof)
    except SystemError:
        raise LimitError() from None


def _polynomial(raw, minimum, maximum):
    _require(type(raw) is list and minimum <= len(raw) <= maximum)
    values = tuple(_q(value) for value in raw)
    _require(len(values) == 1 or values[-1] != 0)
    return values


def _shifted(p, at, order):
    return sum((coefficient * comb(power, order) * at ** (power - order)
                for power, coefficient in enumerate(p) if power >= order), F(0))


@dataclass(frozen=True)
class LimitTask:
    kind: str
    at: F
    left: tuple[F, ...]
    right: tuple[F, ...] = ()
    at_value: F | None = None
    denominator_scale: F | None = None

    def wire(self):
        def series(p):
            return [str(v) for v in p]

        base = {"kind": self.kind, "at": str(self.at)}
        if self.kind == "piecewise":
            return dict(base, left=series(self.left), right=series(self.right),
                        at_value=None if self.at_value is None else str(self.at_value))
        if self.kind == "removable":
            return dict(base, coefficients=series(self.left), denominator_scale=str(self.denominator_scale))
        return dict(base, coefficients=series(self.left))


def parse_limit(raw):
    _require(type(raw) is dict and type(raw.get("kind")) is str and raw["kind"] in FIELDS
             and set(raw) == FIELDS[raw["kind"]])
    kind, at = raw["kind"], _q(raw["at"])
    if kind == "polynomial":
        return LimitTask(kind, at, _polynomial(raw["coefficients"], 2, 3))
    if kind == "piecewise":
        value = None if raw["at_value"] is None else _q(raw["at_value"])
        return LimitTask(kind, at, _polynomial(raw["left"], 1, 3),
                         _polynomial(raw["right"], 1, 3), value)
    coefficients, scale = _polynomial(raw["coefficients"], 3, 4), _q(raw["denominator_scale"])
    _require(scale != 0 and _shifted(coefficients, at, 0) == 0)
    return LimitTask(kind, at, coefficients, denominator_scale=scale)


def _canonical(task):
    _require(isinstance(task, LimitTask) and parse_limit(task.wire()) == task)


def limit_tier_suitable(task, tier):
    _canonical(task)
    if tier == "Easy":
        return task.kind == "polynomial" and all(v.denominator == 1 for v in (task.at, *task.left))
    if tier == "Standard":
        return task.kind == "removable" and all(v.denominator == 1 for v in (task.at, task.denominator_scale, *task.left))
    return tier == "Challenge" and task.kind == "piecewise"


def _horner(p, at):
    value = F(0)
    for c in reversed(p):
        value = value * at + c
    return value


def _measure(left, right, value):
    exists = left == right
    return {"left": str(left), "right": str(right), "limit": str(left) if exists else None,
            "value": str(value) if value is not None else None, "continuous": exists and value == left}


def solve_limit(task):
    _canonical(task)
    if task.kind == "removable":
        q = [task.left[-1]]
        for c in reversed(task.left[1:-1]):
            q.append(c + task.at * q[-1])
        _require(task.left[0] + task.at * q[-1] == 0)
        left = right = _horner(tuple(reversed(q)), task.at) / task.denominator_scale
        value = None
    else:
        left = _horner(task.left, task.at)
        right = _horner(task.right, task.at) if task.kind == "piecewise" else left
        value = task.at_value if task.kind == "piecewise" else left
    return verify_limit_result(task, {"schema_version": 1, "kind": "finite_limit_checked",
                                    "engine_version": VERSION, "task": task.wire(),
                                    **_measure(left, right, value)})


def verify_limit_result(task, proof):
    _canonical(task)
    _require(type(proof) is dict and set(proof) ==
             {"schema_version", "kind", "engine_version", "task", "left", "right", "limit", "value", "continuous"}
             and type(proof["schema_version"]) is int and proof["schema_version"] == 1
             and proof["kind"] == "finite_limit_checked" and proof["engine_version"] == VERSION
             and proof["task"] == task.wire() and parse_limit(proof["task"]) == task
             and type(proof["continuous"]) is bool)
    if task.kind == "removable":
        # In P(a+t)/[scale*t] the constant coefficient is zero; the
        # first-order coefficient determines the punctured limit. No deflation.
        left = right = _shifted(task.left, task.at, 1) / task.denominator_scale
        value = None
    else:
        left = _shifted(task.left, task.at, 0)
        right = _shifted(task.right, task.at, 0) if task.kind == "piecewise" else left
        value = task.at_value if task.kind == "piecewise" else left
    expected = _measure(left, right, value)
    for key in ("left", "right", "limit", "value"):
        if proof[key] is not None:
            _q(proof[key], proof=True)
    _require(all(proof[k] == v for k, v in expected.items()))
    return proof
