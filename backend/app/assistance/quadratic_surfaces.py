"""Exact private partial derivatives, gradients and tangent planes of quadratic surfaces."""
from dataclasses import dataclass
from fractions import Fraction as F

from app.assistance.linear_systems import SystemError, rational

VERSION="inkplot-quadratic-surfaces-v1"
KINDS=("partial_x","gradient","plane")
EXPONENTS=((0,0),(1,0),(0,1),(2,0),(1,1),(0,2))


class SurfaceError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported quadratic surface exercise.")


def _need(ok):
    if not ok:raise SurfaceError()


def _q(raw, *, proof=False):
    try:return rational(raw, proof=proof)
    except SystemError:raise SurfaceError() from None


@dataclass(frozen=True)
class SurfaceTask:
    kind: str
    coefficients: tuple[F,...]
    at: tuple[F,F]

    def wire(self):
        return {"kind":self.kind,"coefficients":list(map(str,self.coefficients)),"at":list(map(str,self.at))}


def parse_surface(raw):
    _need(type(raw) is dict and set(raw)=={"kind","coefficients","at"} and type(raw["kind"]) is str and raw["kind"] in KINDS
          and type(raw["coefficients"]) is list and len(raw["coefficients"])==6
          and type(raw["at"]) is list and len(raw["at"])==2)
    c=tuple(_q(v) for v in raw["coefficients"]);a,b=(_q(v) for v in raw["at"])
    _need(any(c[3:]) and max(abs(a),abs(b))<=8)
    if raw["kind"]=="partial_x":
        _need(c[4]!=0 and all(t.denominator==1 for t in (*c,a,b)))
    else:
        _need(a.denominator>1 or b.denominator>1)
    return SurfaceTask(raw["kind"],c,(a,b))


def _canonical(task):
    _need(isinstance(task,SurfaceTask) and parse_surface(task.wire())==task)


def surface_tier_suitable(task,tier):
    _canonical(task)
    return tier in ("Easy","Standard","Challenge") and task.kind==KINDS[("Easy","Standard","Challenge").index(tier)]


def solve_surface(task):
    """Worker uses partial power rules and exact rational substitution."""
    _canonical(task)
    c,lx,ly,xx,xy,yy=task.coefficients;x,y=task.at
    dx=lx+2*xx*x+xy*y
    dy=ly+xy*x+2*yy*y
    z=c+lx*x+ly*y+xx*x*x+xy*x*y+yy*y*y
    plane=task.kind=="plane"
    return {"schema_version":1,"kind":"quadratic_surface_checked","engine_version":VERSION,"task":task.wire(),
            "dx":str(dx),"dy":None if task.kind=="partial_x" else str(dy),
            "z":str(z) if plane else None,"plane_constant":str(z-dx*x-dy*y) if plane else None}


def verify_surface_result(task,proof):
    """API uses exact central differences and tangent-plane incidence."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={"schema_version","kind","engine_version","task","dx","dy","z","plane_constant"}
          and type(proof["schema_version"]) is int and proof["schema_version"]==1
          and proof["kind"]=="quadratic_surface_checked" and proof["engine_version"]==VERSION
          and proof["task"]==task.wire() and parse_surface(proof["task"])==task)
    x,y=task.at
    def surface(a,b):
        return sum((v*a**i*b**j for v,(i,j) in zip(task.coefficients,EXPONENTS,strict=True)),F(0))
    # Along either fixed coordinate direction this is a degree <=2 polynomial.
    # The symmetric difference therefore cancels the quadratic term exactly.
    dx=_q(proof["dx"],proof=True)
    _need(dx==(surface(x+1,y)-surface(x-1,y))/2)
    if task.kind=="partial_x":
        _need(proof["dy"] is None and proof["z"] is None and proof["plane_constant"] is None)
        return proof
    dy=_q(proof["dy"],proof=True)
    _need(dy==(surface(x,y+1)-surface(x,y-1))/2)
    if task.kind=="gradient":
        _need(proof["z"] is None and proof["plane_constant"] is None)
    else:
        z=_q(proof["z"],proof=True)
        _need(surface(x,y)==z and dx*x+dy*y+_q(proof["plane_constant"],proof=True)==z)
    return proof
