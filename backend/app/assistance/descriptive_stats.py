"""Bounded exact descriptive statistics of explicitly supplied rational values.

No probability model, inferred population, significance test or computation
from arbitrary expressions. Independently check mean by identity, median
by rank witnesses, range by extrema witnesses and variance by all pairwise
squared differences, not the primary centered-deviation implementation.
"""
from dataclasses import dataclass
from fractions import Fraction as F
import json

from app.assistance.linear_systems import rational, SystemError

VERSION="inkplot-descriptive-statistics-v1"
MAX_DATA=12
MAX_PROOF_BYTES=4096
KINDS=frozenset(("center_range","population_variance","sample_variance"))
ZERO=F(0)


class StatsError(ValueError):
    def __init__(self):super().__init__("Invalid or unsupported bounded descriptive statistics task.")


def _require(ok):
    if not ok:raise StatsError()


def _q(value,*,proof=False):
    try:return rational(value,proof=proof)
    except SystemError:raise StatsError() from None


def _bounded(value):
    _require(value.numerator.bit_length()<=256 and value.denominator.bit_length()<=256)
    return value


@dataclass(frozen=True)
class StatsTask:
    kind:str
    values:tuple[F,...]

    def wire(self):
        return {"kind":self.kind,"values":[str(v) for v in self.values]}


def parse_stats(raw):
    _require(type(raw) is dict and set(raw)=={"kind","values"} and type(raw["kind"]) is str and raw["kind"] in KINDS)
    values=raw["values"]
    _require(type(values) is list and (2 if raw["kind"]=="sample_variance" else 1)<=len(values)<=MAX_DATA)
    return StatsTask(raw["kind"],tuple(_q(v) for v in values))


def _canonical(task):
    _require(isinstance(task,StatsTask) and parse_stats(task.wire())==task)
    return task


def solve_stats(task):
    _canonical(task);n=len(task.values);ordered=sorted(task.values)
    mean=_bounded(sum(task.values,ZERO)/n)
    middle=(ordered[n//2],) if n%2 else (ordered[n//2-1],ordered[n//2])
    median=_bounded(sum(middle,ZERO)/len(middle))
    variance=divisor=None
    if task.kind!="center_range":
        divisor=n if task.kind=="population_variance" else n-1
        variance=str(_bounded(sum(((x-mean)**2 for x in task.values),ZERO)/divisor))
    raw={"schema_version":1,"kind":"descriptive_statistics_checked","engine_version":VERSION,"task":task.wire(),
         "count":n,"mean":str(mean),"median":str(median),"middle":[str(v) for v in middle],
         "minimum":str(ordered[0]),"maximum":str(ordered[-1]),"range":str(ordered[-1]-ordered[0]),
         "variance":variance,"variance_divisor":divisor}
    return verify_stats_result(task,raw)


def verify_stats_result(task,raw):
    """Independent order-statistic proof with count/rank identities.

    For variance use n * Σ(x-mean)^2 = Σ_{i<j}(xi-xj)^2.
    Thus variance * n * (n or n-1) equals the independent pairwise sum.
    Exact rational equality only. A forged answer, median witness, dataset
    (including multiplicity), sample/population divisor, or unexpected field
    fail closed. No rounding, floats or unspecified denominator.
    """
    try:
        _canonical(task)
        _require(type(raw) is dict and set(raw)=={"schema_version","kind","engine_version","task","count","mean","median","middle","minimum","maximum","range","variance","variance_divisor"})
        _require(type(raw["schema_version"]) is int and raw["schema_version"]==1 and raw["kind"]=="descriptive_statistics_checked" and raw["engine_version"]==VERSION)
        _require(raw["task"]==task.wire() and parse_stats(raw["task"])==task)
        _require(len(json.dumps(raw,ensure_ascii=True,allow_nan=False).encode())<=MAX_PROOF_BYTES)
        vals=task.values;n=len(vals)
        _require(type(raw["count"]) is int and raw["count"]==n)
        mean,median,lo,hi,span=(_q(raw[k],proof=True) for k in ("mean","median","minimum","maximum","range"))
        _require(n*mean==sum(vals,ZERO))
        _require(lo in vals and hi in vals and all(lo<=x<=hi for x in vals) and span==hi-lo and span>=0)
        ranks=(n//2,) if n%2 else (n//2-1,n//2)
        _require(type(raw["middle"]) is list and len(raw["middle"])==len(ranks))
        middle=tuple(_q(v,proof=True) for v in raw["middle"])
        for rank,witness in zip(ranks,middle,strict=True):
            _require(sum(x<witness for x in vals)<=rank<sum(x<=witness for x in vals))
        _require(len(middle)*median==sum(middle,ZERO))
        if task.kind=="center_range":
            _require(raw["variance"] is None and raw["variance_divisor"] is None)
        else:
            divisor=n if task.kind=="population_variance" else n-1
            _require(type(raw["variance_divisor"]) is int and raw["variance_divisor"]==divisor and divisor>0)
            variance=_q(raw["variance"],proof=True)
            pairwise=_bounded(sum(((a-b)**2 for i,a in enumerate(vals) for b in vals[i+1:]),ZERO))
            _require(variance>=0 and variance*n*divisor==pairwise)
        return raw
    except (StatsError,ValueError,TypeError,KeyError,ZeroDivisionError,OverflowError,RecursionError):
        raise StatsError() from None
