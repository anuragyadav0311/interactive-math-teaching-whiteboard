"""Private exact affine inequalities with interval-valued solutions."""
from dataclasses import dataclass
from fractions import Fraction as F
from operator import ge, gt, le, lt

from app.assistance.linear_systems import SystemError, rational

VERSION="inkplot-linear-inequalities-v1"
KINDS=("single","both_sides","intersection")
OPS={"<":lt,"<=":le,">":gt,">=":ge}
FLIP={"<":">","<=":">=",">":"<",">=":"<="}


class InequalityError(ValueError):
    def __init__(self):
        super().__init__("Invalid or unsupported bounded linear inequality.")


def _need(ok):
    if not ok:raise InequalityError()


def _q(raw):
    try:return rational(raw)
    except SystemError:raise InequalityError() from None


@dataclass(frozen=True)
class Comparison:
    op:str
    left:tuple[F,F]
    right:tuple[F,F]

    def wire(self):
        return {"op":self.op,"left":list(map(str,self.left)),"right":list(map(str,self.right))}


@dataclass(frozen=True)
class InequalityTask:
    kind:str
    clauses:tuple[Comparison,...]

    def wire(self):
        return {"kind":self.kind,"clauses":[v.wire() for v in self.clauses]}


def parse_inequality(raw):
    _need(type(raw) is dict and set(raw)=={"kind","clauses"} and type(raw["kind"]) is str and raw["kind"] in KINDS
          and type(raw["clauses"]) is list and len(raw["clauses"])==(2 if raw["kind"]=="intersection" else 1))
    def pair(v):
        _need(type(v) is list and len(v)==2)
        return tuple(_q(t) for t in v)
    clauses=[]
    for c in raw["clauses"]:
        _need(type(c) is dict and set(c)=={"op","left","right"} and type(c["op"]) is str and c["op"] in OPS)
        clauses.append(Comparison(c["op"],pair(c["left"]),pair(c["right"])))
    left,right=clauses[0].left,clauses[0].right
    kind=raw["kind"]
    if kind=="single":
        _need(left[0]>0 and right[0]==0 and all(v.denominator==1 for v in (*left,*right)))
    if kind=="both_sides":
        _need(left[0]!=0 and right[0]!=0 and left[0]<right[0] and any(v.denominator>1 for v in (*left,*right)))
    return InequalityTask(kind,tuple(clauses))


def _canonical(task):
    _need(isinstance(task,InequalityTask) and parse_inequality(task.wire())==task)


def inequality_tier_suitable(task,tier):
    _canonical(task)
    return tier in ("Easy","Standard","Challenge") and task.kind==KINDS[("Easy","Standard","Challenge").index(tier)]


def _interval(lower=None, upper=None, lower_closed=False, upper_closed=False):
    if lower is not None and upper is not None and (lower>upper or lower==upper and not (lower_closed and upper_closed)):
        return {"kind":"empty"}
    return {"kind":"interval","lower":None if lower is None else str(lower),
            "upper":None if upper is None else str(upper),
            "lower_closed":lower is not None and lower_closed,"upper_closed":upper is not None and upper_closed}


def solve_inequality(task):
    """Worker divides by each exact nonzero coefficient and intersects bounds."""
    _canonical(task)
    lower=upper=None;left_closed=right_closed=False;empty=False
    for c in task.clauses:
        factor=c.left[0]-c.right[0];b=c.right[1]-c.left[1]
        if factor==0:
            empty=empty or not OPS[c.op](F(0),b);continue
        op=c.op if factor>0 else FLIP[c.op];bound=b/factor;closed=op in ("<=",">=")
        if op in (">",">="):
            if lower is None or bound>lower:lower,left_closed=bound,closed
            elif bound==lower:left_closed=left_closed and closed
        else:
            if upper is None or bound<upper:upper,right_closed=bound,closed
            elif bound==upper:right_closed=right_closed and closed
    return {"schema_version":1,"kind":"linear_inequality_checked","engine_version":VERSION,
            "task":task.wire(),"solution":{"kind":"empty"} if empty else _interval(lower,upper,left_closed,right_closed)}


def verify_inequality_result(task,proof):
    """API verifies using exact sign cells and boundary membership, not the worker's inequality flips."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={"schema_version","kind","engine_version","task","solution"}
          and type(proof["schema_version"]) is int and proof["schema_version"]==1
          and proof["kind"]=="linear_inequality_checked" and proof["engine_version"]==VERSION
          and proof["task"]==task.wire() and parse_inequality(proof["task"])==task)
    def values(c,x):
        return c.left[0]*x+c.left[1],c.right[0]*x+c.right[1]
    def truth(x):
        return all(OPS[c.op](*values(c,x)) for c in task.clauses)
    roots=set()
    for c in task.clauses:
        l,r=values(c,F(0));m,n=values(c,F(1))
        delta=(m-n)-(l-r)
        if delta:roots.add((r-l)/delta)
    cuts=sorted(roots)
    if cuts:
        cells=[(None,cuts[0],False,truth(cuts[0]-1))]
        for i,b in enumerate(cuts):
            cells.append((b,b,True,truth(b)))
            right=cuts[i+1] if i+1<len(cuts) else None
            cells.append((b,right,False,truth(b+1 if right is None else (b+right)/2)))
    else:
        cells=[(None,None,False,truth(F(0)))]
    selected=[i for i,c in enumerate(cells) if c[3]]
    if not selected:
        expected={"kind":"empty"}
    else:
        i,j=selected[0],selected[-1]
        _need(selected==list(range(i,j+1)))
        first,last=cells[i],cells[j]
        expected=_interval(first[0],last[1],first[2],last[2])
    s=proof["solution"]
    _need(type(s) is dict and set(s)==set(expected) and all(type(s[k]) is type(v) and s[k]==v for k,v in expected.items()))
    return proof
