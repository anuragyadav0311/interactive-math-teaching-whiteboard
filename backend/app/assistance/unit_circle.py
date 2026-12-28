"""Exact real unit-circle exercise values and complete one-turn solution sets."""
from dataclasses import dataclass
from fractions import Fraction as F

VERSION="inkplot-unit-circle-v1"
KINDS=("first_quadrant","signed_angle","one_turn")
FUNCTIONS=("sin","cos","tan")
ACUTE=(0,30,45,60,90)
SPECIAL=(0,30,45,60,90,120,135,150,180,210,225,240,270,300,315,330)
_TARGETS={
    "sin":("0","1/2","-1/2","sqrt(2)/2","-sqrt(2)/2","sqrt(3)/2","-sqrt(3)/2","1","-1"),
    "cos":("0","1/2","-1/2","sqrt(2)/2","-sqrt(2)/2","sqrt(3)/2","-sqrt(3)/2","1","-1"),
    "tan":("0","sqrt(3)/3","-sqrt(3)/3","1","-1","sqrt(3)","-sqrt(3)"),
}


class UnitCircleError(ValueError):
    def __init__(self):
        super().__init__("Unsupported exact unit-circle exercise.")


def _need(ok):
    if not ok:raise UnitCircleError()


def targets(function):
    return _TARGETS[function]


@dataclass(frozen=True)
class UnitCircleTask:
    kind:str
    function:str
    angle_degrees:int|None=None
    target:str|None=None

    def wire(self):
        base={"kind":self.kind,"function":self.function}
        return dict(base,target=self.target) if self.kind=="one_turn" else dict(base,angle_degrees=self.angle_degrees)


def parse_unit_circle(raw):
    _need(type(raw) is dict and type(raw.get("kind")) is str and raw["kind"] in KINDS
          and type(raw.get("function")) is str and raw["function"] in FUNCTIONS)
    kind,function=raw["kind"],raw["function"]
    if kind=="one_turn":
        _need(set(raw)=={"kind","function","target"} and type(raw["target"]) is str and raw["target"] in targets(function))
        return UnitCircleTask(kind,function,target=raw["target"])
    _need(set(raw)=={"kind","function","angle_degrees"} and type(raw["angle_degrees"]) is int)
    angle=raw["angle_degrees"]
    _need(-1440<=angle<=1440 and angle%360 in SPECIAL)
    _need((angle in ACUTE)==(kind=="first_quadrant"))
    return UnitCircleTask(kind,function,angle_degrees=angle)


def _canonical(task):
    _need(isinstance(task,UnitCircleTask) and parse_unit_circle(task.wire())==task)


def unit_circle_tier_suitable(task,tier):
    _canonical(task)
    return tier in ("Easy","Standard","Challenge") and task.kind==KINDS[("Easy","Standard","Challenge").index(tier)]


def _reflect(fn,angle):
    a=angle%360
    acute=a if a<=90 else 180-a if a<=180 else a-180 if a<=270 else 360-a
    i=ACUTE.index(acute)
    sin_negative=a>180
    cos_negative=90<a<270
    if fn=="sin":v,negative=("0","1/2","sqrt(2)/2","sqrt(3)/2","1")[i],sin_negative
    elif fn=="cos":v,negative=("1","sqrt(3)/2","sqrt(2)/2","1/2","0")[i],cos_negative
    else:v,negative=("0","sqrt(3)/3","1","sqrt(3)","undefined")[i],sin_negative!=cos_negative
    return "-"+v if negative and v not in ("0","undefined") else v


def solve_unit_circle(task):
    _canonical(task)
    inverse=task.kind=="one_turn"
    return {"schema_version":1,"kind":"unit_circle_checked","engine_version":VERSION,"task":task.wire(),
            "value":None if inverse else _reflect(task.function,task.angle_degrees),
            "angles_degrees":[a for a in SPECIAL if _reflect(task.function,a)==task.target] if inverse else []}


def _rotation(fn, angle):
    # Independent exact micro-oracle. Powers of (sqrt(3)+i)/2 give
    # all supported multiples of 30; powers of (sqrt(2)+i*sqrt(2))/2
    # cover the remaining multiples of 45. No floating trigonometry.
    a=angle%360
    if a%30==0:
        degree,rad,c,s=30,3,(F(0),F(1,2)),(F(1,2),F(0))
    else:
        degree,rad,c,s=45,2,(F(0),F(1,2)),(F(0),F(1,2))
    def mul(v,w):return (v[0]*w[0]+rad*v[1]*w[1],v[0]*w[1]+v[1]*w[0])
    def add(v,w):return (v[0]+w[0],v[1]+w[1])
    def neg(v):return (-v[0],-v[1])
    x,y=(F(1),F(0)),(F(0),F(0))
    for _ in range(a//degree):
        x,y=add(mul(x,c),neg(mul(y,s))),add(mul(x,s),mul(y,c))
    if fn=="sin":v=y
    elif fn=="cos":v=x
    elif x==(F(0),F(0)):return "undefined"
    else:
        conj=(x[0],-x[1]);norm=mul(x,conj)[0];v=tuple(t/norm for t in mul(y,conj))
    rational,irrational=v
    _need(not rational or not irrational)
    if not irrational:return str(rational)
    n,d=abs(irrational.numerator),irrational.denominator
    return ("-" if irrational<0 else "")+("" if n==1 else str(n)+"*")+f"sqrt({rad})"+(f"/{d}" if d!=1 else "")


def verify_unit_circle_result(task,proof):
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={"schema_version","kind","engine_version","task","value","angles_degrees"}
          and type(proof["schema_version"]) is int and proof["schema_version"]==1
          and proof["kind"]=="unit_circle_checked" and proof["engine_version"]==VERSION
          and proof["task"]==task.wire() and parse_unit_circle(proof["task"])==task
          and type(proof["angles_degrees"]) is list and all(type(v) is int for v in proof["angles_degrees"]))
    if task.kind=="one_turn":
        expected=[a for a in SPECIAL if _rotation(task.function,a)==task.target]
        _need(bool(expected) and proof["value"] is None and proof["angles_degrees"]==expected)
    else:
        _need(proof["angles_degrees"]==[] and proof["value"]==_rotation(task.function,task.angle_degrees))
    return proof
