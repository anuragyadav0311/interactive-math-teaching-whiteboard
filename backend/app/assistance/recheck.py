"""S7 independent, bounded checks inside the existing isolated math worker.

The sparse polynomial representation below is separate from the S3 rational
normalizer and SymPy. Fresh S3 evidence alone is not an S7 independent result.
Unsupported independent families are explicitly unconfirmed. No inference,
string evaluation, I/O, provider or classroom dependency.
"""
from __future__ import annotations
from fractions import Fraction as F
import math

from app.assistance.exact import MAX_POWER, _parse_side
from app.assistance.rational import Surd, Oracle, FamilyError, bounded
from app.assistance.checker import check, _domain, _within, _root_expr, _text
from app.assistance.plot import PlotError, backend_spec, verify_native, value_at

RECHECK_VERSION="inkplot-independent-recheck-s7-v1"
MAX_DEGREE=32
MAX_WORK=40_000


class Sparse:
    """Direct sparse expansion with all arithmetic exact and capped."""
    def __init__(self):self.work=0

    def tick(self,count=1):
        self.work+=count
        if self.work>MAX_WORK:raise FamilyError("resource_limit")

    def norm(self,coefficients):
        if any(k>MAX_DEGREE or k<0 for k in coefficients):raise FamilyError("resource_limit")
        return {k:bounded(v) for k,v in coefficients.items() if v}

    def add(self,left,right,scale=F(1)):
        self.tick(len(left)+len(right));out=dict(left)
        for exp,coef in right.items():out[exp]=bounded(out.get(exp,F(0))+bounded(scale*coef))
        return self.norm(out)

    def mul(self,left,right):
        self.tick(len(left)*len(right));out={}
        for i,a in left.items():
            for j,b in right.items():
                if i+j>MAX_DEGREE:raise FamilyError("resource_limit")
                out[i+j]=bounded(out.get(i+j,F(0))+bounded(a*b))
        return self.norm(out)

    def polynomial(self,node,var):
        self.tick()
        if node[0]=="num":return self.norm({0:node[1]})
        if node[0]=="var" and node[1]==var:return {1:F(1)}
        if node[0]=="neg":return self.add({},self.polynomial(node[1],var),F(-1))
        if node[0]!="bin":raise FamilyError()
        op,l,r=node[1:4]
        left,right=self.polynomial(l,var),self.polynomial(r,var)
        if op in ("+","-"):return self.add(left,right,F(1 if op=="+" else -1))
        if op=="*":return self.mul(left,right)
        if op=="/" and set(right)=={0}:
            return self.add({},left,F(1)/right[0])
        if op=="^" and set(right)=={0} and right[0].denominator==1 and 1<=right[0]<=MAX_POWER:
            result={0:F(1)}
            for _ in range(int(right[0])):result=self.mul(result,left)
            return result
        # No cancellation through a variable denominator or 0^0: the extra
        # method cannot independently establish the original exclusions.
        raise FamilyError()

    def at(self,p,x):
        self.tick(max(p,default=0)+1);result=Surd(F(0))
        for i in range(max(p,default=0),-1,-1):result=result*x+Surd(p.get(i,F(0)))
        return result

    def derivative(self,p):
        self.tick(len(p));return self.norm({k-1:bounded(k*v) for k,v in p.items() if k})


def _roots(problem,claim,poly,engine):
    variable=problem.variables[0]
    p=poly.add(poly.polynomial(problem.sides[0].tree,variable),poly.polynomial(problem.sides[1].tree,variable),F(-1))
    degree=max(p,default=0);members=[];kind="finite"
    c,b,a=(p.get(k,F(0)) for k in range(3))
    if degree>2:raise FamilyError()
    if degree==0:kind="empty" if c else "all_allowed_reals"
    elif degree==1:members=[(Surd(-c/b),1)]
    else:
        d=bounded(b*b-4*a*c)
        if d<0:kind="empty"
        elif d==0:members=[(Surd(-b/(2*a)),2)]
        else:members=[(Surd(-b/(2*a),-F(1)/(2*a),d),1),(Surd(-b/(2*a),F(1)/(2*a),d),1)]
        if members:
            expanded=[root for root,m in members for _ in range(m)]
            # Vieta checks independently establish the coefficient/root
            # relationship, including multiplicity, before domain filtering.
            if (expanded[0]+expanded[1]-Surd(-b/a)).sign()!=0 or (expanded[0]*expanded[1]-Surd(c/a)).sign()!=0:
                raise FamilyError("conflicting_checks")
    allowed=[];oracle=Oracle();domain=_domain(problem)
    for root,m in sorted(members):
        if poly.at(p,root).sign()!=0 or (degree==2 and (poly.at(poly.derivative(p),root).sign()==0)!=(m==2)):
            raise FamilyError("conflicting_checks")
        if not _within(root,domain):continue
        left,right=(oracle.original_at(side.tree,variable,root) for side in problem.sides)
        if (left-right).sign()!=0:raise FamilyError("conflicting_checks")
        allowed.append({"value":_text(_root_expr(engine,root)),"multiplicity":m})
    if kind=="finite" and not allowed:kind="empty"
    if claim["kind"]!="exact_set" or claim["set_kind"]!=kind or claim["roots"]!=allowed or claim["exclusions"] or claim["conditions"]:
        raise FamilyError("conflicting_checks")
    return "polynomial_roots"


def _rhs(relation,var,poly):
    if " = " not in relation:raise FamilyError("conflicting_checks")
    try:return poly.polynomial(_parse_side(relation.split(" = ",1)[1],0,(var,)).tree,var)
    except (ValueError,KeyError):raise FamilyError("conflicting_checks") from None


def independent_calculation(problem,units):
    checked=check(problem,units=units)
    if checked["status"]=="conflicting_checks":return {"verdict":"disagreement","method":"none"}
    if checked["status"]!="checked":return {"verdict":"unconfirmed","method":"none"}
    try:
        import sympy as sp  # Only trusted exact constructors format radicals.
        poly=Sparse();claims=checked["claims"];claim=claims[0]
        if len(claims)!=1 or len(problem.variables)>1:raise FamilyError()
        if problem.operation in ("solve","solve_and_graph"):
            method=_roots(problem,claim,poly,sp)
        elif problem.operation in ("differentiate","simplify","evaluate"):
            var=problem.variables[0] if problem.variables else None
            original=poly.polynomial(problem.sides[0].tree,var)
            if claim["exclusions"]:raise FamilyError("conflicting_checks")
            if problem.operation=="differentiate" and var is not None:
                if claim["kind"]!="exact_relation" or not claim["relation"].startswith(f"f'({var}) = ") or _rhs(claim["relation"],var,poly)!=poly.derivative(original):raise FamilyError("conflicting_checks")
                method="polynomial_derivative"
            elif problem.operation=="simplify" and var is not None:
                if claim["kind"]!="exact_relation" or not claim["relation"].startswith(f"f({var}) = ") or _rhs(claim["relation"],var,poly)!=original:raise FamilyError("conflicting_checks")
                method="polynomial_identity"
            elif problem.operation=="evaluate" or var is None and problem.operation=="simplify":
                point=Surd(problem.point_value if problem.point_value is not None else F(0))
                if not _within(point,_domain(problem)):raise FamilyError()
                value=poly.at(original,point)
                actual=Oracle().original_at(problem.sides[0].tree,var,point)
                if claim["kind"]!="exact_value" or (actual-value).sign()!=0 or claim["value"]!=_text(_root_expr(sp,value)):raise FamilyError("conflicting_checks")
                method="polynomial_identity"
            else:raise FamilyError()
        else:raise FamilyError()
        return {"verdict":"confirmed","method":method,"checked":checked}
    except FamilyError as error:
        return {"verdict":"disagreement" if error.reason=="conflicting_checks" else "unconfirmed","method":"none"}


def independent_graph(problem,proposal):
    """Reconstruct additional spot geometry with independent native parsing.

    Domain/holes are established by S4's exact partition/enclosure, not by
    spot samples. Compare points, axes, declared aspect and finite view.
    The caller compares the complete rebuilt proposal with the prior trusted
    proposal (including bounds, actual domain/holes and checked markers).
    """
    if proposal["status"]!="plotted":return
    plot=proposal["plot"];spec=backend_spec(plot)
    axes=("x","y") if plot["kind"]=="2d" else ("x","y","z")
    ranges={axis:plot["view_"+axis] for axis in axes}
    spans={axis:r["max"]-r["min"] for axis,r in ranges.items()}
    if any(not math.isfinite(v) or v<=0 for v in spans.values()):raise PlotError("conflicting_checks")
    if not math.isfinite(spans["x"]/spans["y"]) or spans["x"]/spans["y"]<=0:raise PlotError("conflicting_checks")
    def inside(point):
        return all(ranges[a]["min"]<=point[a]<=ranges[a]["max"] for a in axes)
    if not all(inside(pt) for pt in [*plot["points"],*plot["markers"]]):raise PlotError("conflicting_checks")
    # Check additional samples at quarter points (not merely replay the
    # previously recorded point list); ordinary evaluator is compared by
    # verify_native using those separately evaluated grammar-tree values.
    samples=[]
    if plot["kind"]=="2d":
        var=problem.variables[0];orientation="y=f(x)" if var=="x" else "x=f(y)"
        if plot["orientation"]!=orientation or spec["view"]["lockAspect"] is not False or any(c["independentVariable"]!=var for c in spec["definition"]["curves"]):raise PlotError("conflicting_checks")
        other="y" if var=="x" else "x"
        domain=plot["domain"]
        if not ranges[var]["min"]<domain["min"]<domain["max"]<ranges[var]["max"]:raise PlotError("conflicting_checks")
        for curve in plot["curves"]:
            lo,hi=curve["restriction"]["min"],curve["restriction"]["max"]
            if not domain["min"]<=lo<hi<=domain["max"]:raise PlotError("conflicting_checks")
            tree=_parse_side(curve["expression"],0,(var,)).tree
            for fraction in (.25,.75):
                x=lo+(hi-lo)*fraction;y=value_at(tree,{var:x})
                if y is None or not math.isfinite(y):raise PlotError("conflicting_checks")
                samples.append({"series":curve["series"],var:x,other:y})
    else:
        if problem.variables!=("x","y") or plot["orientation"]!="z=f(x,y)" or spec["definition"]["range"]!=ranges or spec["definition"]["camera"]["up"]!=[0,0,1]:raise PlotError("conflicting_checks")
        tree=problem.sides[1].tree
        for a in ("x","y"):
            d=plot[a+"_domain"]
            if not ranges[a]["min"]<d["min"]<d["max"]<ranges[a]["max"]:raise PlotError("conflicting_checks")
        for u,v in ((.25,.25),(.25,.75),(.75,.25),(.75,.75)):
            xd,yd=plot["x_domain"],plot["y_domain"]
            x=xd["min"]+(xd["max"]-xd["min"])*u;y=yd["min"]+(yd["max"]-yd["min"])*v
            z=value_at(tree,{"x":x,"y":y})
            if z is None or not math.isfinite(z):raise PlotError("conflicting_checks")
            samples.append({"series":0,"x":x,"y":y,"z":z})
    if not samples:raise PlotError("conflicting_checks")
    verify_native({**plot,"points":samples},spec)
