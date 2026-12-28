"""Exact geometric area between bounded real polynomials (private practice)."""
from dataclasses import dataclass
from fractions import Fraction as F
from math import isqrt

from app.assistance.linear_systems import SystemError, rational

VERSION = "inkplot-polynomial-area-v1"
KINDS = ("no_crossing","one_crossing","two_crossings")


class AreaError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported geometric-area exercise.")


def _need(value):
    if not value:
        raise AreaError()


def _q(raw, *, proof=False):
    try:
        return rational(raw, proof=proof)
    except SystemError:
        raise AreaError() from None


def _poly(raw):
    _need(type(raw) is list and 1<=len(raw)<=3)
    p=tuple(_q(c) for c in raw)
    _need(len(p)==1 or p[-1]!=0)
    return p


@dataclass(frozen=True)
class AreaTask:
    kind: str
    first: tuple[F,...]
    second: tuple[F,...]
    bounds: tuple[F,F]

    @property
    def difference(self):
        f=(*self.first,*((F(0),)*(3-len(self.first))))
        g=(*self.second,*((F(0),)*(3-len(self.second))))
        return tuple(a-b for a,b in zip(f,g,strict=True))

    def wire(self):
        return {"kind":self.kind,"first":list(map(str,self.first)),"second":list(map(str,self.second)),
                "bounds":list(map(str,self.bounds))}


def _quadratic_roots(c,b,a):
    disc=b*b-4*a*c
    _need(disc>0)
    n,d=isqrt(disc.numerator),isqrt(disc.denominator)
    _need(n*n==disc.numerator and d*d==disc.denominator)
    delta=F(n,d)
    return tuple(sorted(((-b-delta)/(2*a),(-b+delta)/(2*a))))


def parse_area(raw):
    _need(type(raw) is dict and set(raw)=={"kind","first","second","bounds"}
          and type(raw["kind"]) is str and raw["kind"] in KINDS
          and type(raw["bounds"]) is list and len(raw["bounds"])==2)
    lo,hi=(_q(x) for x in raw["bounds"])
    _need(-12<=lo<hi<=12)
    t=AreaTask(raw["kind"],_poly(raw["first"]),_poly(raw["second"]),(lo,hi))
    c,b,a=t.difference
    if t.kind=="two_crossings":
        _need(a!=0)
        left,right=_quadratic_roots(c,b,a)
        _need(lo<left<right<hi)
    else:
        _need(len(t.first)<=2 and len(t.second)<=2 and (c!=0 or b!=0))
        opposite=(c+b*lo)*(c+b*hi)<0
        _need(opposite==(t.kind=="one_crossing"))
        if t.kind=="no_crossing":
            _need(all(x.denominator==1 for x in (*t.first,*t.second,lo,hi)))
    return t


def _canonical(task):
    _need(isinstance(task,AreaTask) and parse_area(task.wire())==task)


def area_tier_suitable(task,tier):
    _canonical(task)
    return tier in ("Easy","Standard","Challenge") and task.kind==KINDS[("Easy","Standard","Challenge").index(tier)]


def solve_area(task):
    """In the worker: algebraic split points plus exact monomial antiderivative."""
    _canonical(task)
    lo,hi=task.bounds
    c,b,a=task.difference
    cuts=() if task.kind=="no_crossing" else (-c/b,) if task.kind=="one_crossing" else _quadratic_roots(c,b,a)
    points=(lo,*cuts,hi)
    primitive=lambda x:((a*x/3+b/2)*x+c)*x
    total=F(0);parts=[]
    for left,right in zip(points,points[1:]):
        mid=(left+right)/2
        signed=primitive(right)-primitive(left)
        area=abs(signed);total+=area
        parts.append({"from":str(left),"to":str(right),"upper":"f" if (a*mid+b)*mid+c>0 else "g","area":str(area)})
    return {"schema_version":1,"kind":"polynomial_area_checked","engine_version":VERSION,
            "task":task.wire(),"crossings":list(map(str,cuts)),"parts":parts,"area":str(total)}


def verify_area_result(task,proof):
    """Certify roots with exact factor coefficients; integrate with Simpson's identity."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={"schema_version","kind","engine_version","task","crossings","parts","area"}
          and type(proof["schema_version"]) is int and proof["schema_version"]==1
          and proof["kind"]=="polynomial_area_checked" and proof["engine_version"]==VERSION
          and proof["task"]==task.wire() and parse_area(proof["task"])==task)
    exact_count=KINDS.index(task.kind);raw=proof["crossings"]
    _need(type(raw) is list and len(raw)==exact_count and type(proof["parts"]) is list and len(proof["parts"])==exact_count+1)
    cuts=tuple(_q(v,proof=True) for v in raw)
    c,b,a=task.difference
    lo,hi=task.bounds
    if exact_count==1:
        _need(lo<cuts[0]<hi and c+b*cuts[0]==0)
    elif exact_count==2:
        r,s=cuts
        _need(lo<r<s<hi and a*r*s==c and -a*(r+s)==b)
    def height(x):
        # Evaluate each curve separately, then subtract before the strip sum.
        f=sum((v*x**k for k,v in enumerate(task.first)),F(0))
        g=sum((v*x**k for k,v in enumerate(task.second)),F(0))
        return f-g
    total=F(0);points=(lo,*cuts,hi)
    for part,left,right in zip(proof["parts"],points,points[1:]):
        _need(type(part) is dict and set(part)=={"from","to","upper","area"}
              and part["from"]==str(left) and part["to"]==str(right))
        mid_height=height((left+right)/2)
        # Simpson's identity is exact for each bounded quadratic strip.
        area=abs((right-left)*(height(left)+4*mid_height+height(right))/6)
        _need(mid_height!=0 and part["upper"]==("f" if mid_height>0 else "g")
              and area>0 and _q(part["area"],proof=True)==area)
        total+=area
    _need(_q(proof["area"],proof=True)==total)
    return proof
