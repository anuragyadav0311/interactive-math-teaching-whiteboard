"""Private exact classification of fixed real geometric and p-series."""
from dataclasses import dataclass
from fractions import Fraction as F

from app.assistance.linear_systems import SystemError, rational

VERSION="inkplot-infinite-series-v1"
KINDS=("positive_geometric","signed_geometric","p_series")


class SeriesError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported bounded infinite series.")


def _need(ok):
    if not ok:
        raise SeriesError()


def _q(raw, *, proof=False):
    try:
        return rational(raw, proof=proof)
    except SystemError:
        raise SeriesError() from None


@dataclass(frozen=True)
class SeriesTask:
    kind: str
    parameter: F
    first: F|None=None

    def wire(self):
        if self.kind=="p_series":
            return {"kind":self.kind,"power":str(self.parameter)}
        return {"kind":self.kind,"ratio":str(self.parameter),"first":str(self.first)}


def parse_series(raw):
    _need(type(raw) is dict and type(raw.get("kind")) is str and raw["kind"] in KINDS)
    kind=raw["kind"]
    if kind=="p_series":
        _need(set(raw)=={"kind","power"})
        p=_q(raw["power"]);_need(abs(p)<=12)
        return SeriesTask(kind,p)
    _need(set(raw)=={"kind","ratio","first"})
    first,ratio=_q(raw["first"]),_q(raw["ratio"])
    _need(0<abs(first)<=64 and abs(ratio)<=8)
    if kind=="positive_geometric":
        _need(first.denominator==1 and first>0 and 0<=ratio<1)
    return SeriesTask(kind,ratio,first)


def _canonical(task):
    _need(isinstance(task,SeriesTask) and parse_series(task.wire())==task)


def series_tier_suitable(task,tier):
    _canonical(task)
    return tier in ("Easy","Standard","Challenge") and KINDS[("Easy","Standard","Challenge").index(tier)]==task.kind


def _geometric_status(r):
    if abs(r)<1:return "geometric_converges"
    if r==1:return "constant_nonzero_terms"
    if r==-1:return "alternating_unit_ratio"
    return "growing_terms" if r>0 else "alternating_growing_terms"


def solve_series(task):
    """Worker classifies real ratio or exponent; only geometric sums are requested."""
    _canonical(task);r=task.parameter
    if task.kind=="p_series":
        reason="p_above_one" if r>1 else "harmonic" if r==1 else "terms_do_not_decay" if r<=0 else "p_below_one"
    else:
        reason=_geometric_status(r)
    converges=reason in ("geometric_converges","p_above_one")
    value=str(task.first/(1-r)) if reason=="geometric_converges" else None
    return {"schema_version":1,"kind":"infinite_series_checked","engine_version":VERSION,
            "task":task.wire(),"converges":converges,"reason":reason,"sum":value}


def verify_series_result(task,proof):
    """Check boundaries by integer inequalities and enforce the unique sum identity."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={"schema_version","kind","engine_version","task","converges","reason","sum"}
          and type(proof["schema_version"]) is int and proof["schema_version"]==1
          and proof["kind"]=="infinite_series_checked" and proof["engine_version"]==VERSION
          and proof["task"]==task.wire() and parse_series(proof["task"])==task and type(proof["converges"]) is bool)
    r=task.parameter;n,d=r.numerator,r.denominator
    reason=proof["reason"]
    if task.kind=="p_series":
        if n>d: expected="p_above_one" # integral test; positive decreasing p-series
        elif n==d: expected="harmonic" # logarithmic antiderivative
        elif n>0: expected="p_below_one"
        else: expected="terms_do_not_decay"
        _need(reason==expected and proof["converges"]==(n>d) and proof["sum"] is None)
    else:
        allowed={
            "geometric_converges":-d<n<d,"alternating_unit_ratio":n==-d,
            "constant_nonzero_terms":n==d,"growing_terms":n>d,"alternating_growing_terms":n< -d,
        }
        _need(type(reason) is str and allowed.get(reason,False) and proof["converges"]==(-d<n<d))
        if proof["converges"]:
            value=_q(proof["sum"],proof=True)
            _need((value-task.first)*d==value*n)
        else:
            _need(proof["sum"] is None)
    return proof
