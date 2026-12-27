"""Finite explicitly specified arithmetic/geometric sequences only.

Primary closed forms, separately verified by bounded exact recurrence.
No inference of an unknown rule, infinite sums, limits, convergence or
arbitrary expression evaluation.
"""
from dataclasses import dataclass
from fractions import Fraction as F
import json
from app.assistance.linear_systems import rational, SystemError

VERSION = "inkplot-finite-sequences-v1"
MAX_N = 24
MAX_PROOF_BYTES = 2048
KINDS = frozenset(("arithmetic", "geometric"))


class SequenceError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported bounded finite sequence.")


def _require(ok):
    if not ok:
        raise SequenceError()


def _q(raw, *, proof=False):
    try:
        return rational(raw, proof=proof)
    except SystemError:
        raise SequenceError() from None


def _bounded(value):
    _require(value.numerator.bit_length() <= 256 and value.denominator.bit_length() <= 256)
    return value


@dataclass(frozen=True)
class SequenceTask:
    kind: str
    first: F
    step: F
    n: int

    def wire(self):
        return {"kind": self.kind, "first": str(self.first), "step": str(self.step), "n": self.n}


def parse_sequence(raw):
    _require(type(raw) is dict and set(raw) == {"kind", "first", "step", "n"}
             and type(raw["kind"]) is str and raw["kind"] in KINDS
             and type(raw["n"]) is int and 1 <= raw["n"] <= MAX_N)
    first, step = _q(raw["first"]), _q(raw["step"])
    # The raw values must obey the parser's rational bounds before
    # normalization; the reduced geometric ratio has a smaller bound.
    if raw["kind"] == "geometric":
        _require(abs(step.numerator) <= 32 and step.denominator <= 16)
    return SequenceTask(raw["kind"], first, step, raw["n"])


def _canonical(task):
    _require(isinstance(task, SequenceTask) and parse_sequence(task.wire()) == task)


def solve_sequence(task):
    _canonical(task)
    a, step, n = task.first, task.step, task.n
    if task.kind == "arithmetic":
        term = a + (n - 1) * step
        total = n * (a + term) / 2
    else:
        # First term is defined as a, including a=0 or ratio=0;
        # this avoids asking a learner to evaluate ambiguous 0^0.
        term = a if n == 1 else a * step ** (n - 1)
        total = n * a if step == 1 else a * (1 - step ** n) / (1 - step)
    raw = {"schema_version": 1, "kind": "finite_sequence_checked", "engine_version": VERSION,
           "task": task.wire(), "nth": str(_bounded(term)), "sum": str(_bounded(total))}
    return verify_sequence_result(task, raw)


def sequence_terms(task):
    """Exact recurrence, independent of a closed-form worker answer."""
    _canonical(task)
    term, out = task.first, []
    for i in range(task.n):
        out.append(_bounded(term))
        if i + 1 < task.n:
            term = term + task.step if task.kind == "arithmetic" else term * task.step
    return tuple(out)


def verify_sequence_result(task, raw):
    try:
        _canonical(task)
        _require(type(raw) is dict and set(raw) == {"schema_version", "kind", "engine_version", "task", "nth", "sum"}
                 and type(raw["schema_version"]) is int and raw["schema_version"] == 1
                 and raw["kind"] == "finite_sequence_checked" and raw["engine_version"] == VERSION
                 and raw["task"] == task.wire() and parse_sequence(raw["task"]) == task)
        _require(len(json.dumps(raw, ensure_ascii=True, allow_nan=False).encode()) <= MAX_PROOF_BYTES)
        nth, total = _q(raw["nth"], proof=True), _q(raw["sum"], proof=True)
        terms = sequence_terms(task)
        # Direct recurrence and accumulation; no divide by (1-q), no closed
        # form. Uniquely checks q=0, q=1, negative/fractional q, n=1, a=0.
        _require(nth == terms[-1] and total == _bounded(sum(terms, F(0))))
        return raw
    except (SequenceError, ValueError, TypeError, KeyError, ZeroDivisionError, OverflowError, RecursionError):
        raise SequenceError() from None
