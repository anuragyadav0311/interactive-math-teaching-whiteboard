"""S7 independent, bounded checks inside the existing isolated math worker.

The sparse polynomial representation below is separate from the S3 rational
normalizer and SymPy. Fresh S3 evidence alone is not an S7 independent result.
Unsupported independent families are explicitly unconfirmed. No inference,
string evaluation, I/O, provider or classroom dependency.
"""
from __future__ import annotations
from fractions import Fraction as F
from dataclasses import dataclass
import math

from app.assistance.exact import MAX_POWER, _parse_side
from app.assistance.rational import Surd, Oracle, FamilyError, bounded
from app.assistance.checker import check, _domain, _within, _root_expr, _text
from app.assistance.plot import PlotError, backend_spec, verify_native, root_value,reference_value_at,poly2

# Calculation evidence is unchanged. Graph revisions additionally bind the
# new PLOT_VERSION, so the earlier calculation-only engine label stays valid.
RECHECK_VERSION="inkplot-independent-recheck-s7-v4"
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



@dataclass(frozen=True)
class RationalCoefficients:
    n:dict
    d:dict
    guards:tuple


class IndependentRational(Sparse):
    """Unreduced sparse rational products; never call the primary Oracle
    normalizer, derivative or root solver. Retain each original divisor."""
    one={0:F(1)}

    def constant(self,form):
        if max(form.n,default=0)>0 or set(form.d)!={0}:raise FamilyError()
        return bounded(form.n.get(0,F(0))/form.d[0])

    def rational(self,node,var):
        self.tick()
        kind=node[0]
        if kind=="num":return RationalCoefficients(self.norm({0:node[1]}),self.one,())
        if kind=="var" and node[1]==var:return RationalCoefficients({1:F(1)},self.one,())
        if kind=="neg":
            f=self.rational(node[1],var);return RationalCoefficients(self.add({},f.n,F(-1)),f.d,f.guards)
        if kind=="call" and node[1]=="sqrt" and var is None:
            f=self.rational(node[2],None);value=self.constant(f)
            if value<0:raise FamilyError("undefined")
            # Independent integer-square proof, not a symbolic approximation.
            a,b=math.isqrt(value.numerator),math.isqrt(value.denominator)
            if a*a!=value.numerator or b*b!=value.denominator:raise FamilyError()
            return RationalCoefficients(self.norm({0:F(a,b)}),self.one,f.guards)
        if kind!="bin":raise FamilyError()
        op,l,r=node[1:4];a,b=self.rational(l,var),self.rational(r,var)
        guards=(*a.guards,*b.guards)
        if op in ("+","-"):
            n=self.add(self.mul(a.n,b.d),self.mul(b.n,a.d),F(1 if op=="+" else -1));d=self.mul(a.d,b.d)
        elif op=="*":n,d=self.mul(a.n,b.n),self.mul(a.d,b.d)
        elif op=="/":
            if not b.n:raise FamilyError("undefined")
            n,d=self.mul(a.n,b.d),self.mul(a.d,b.n)
            if max(b.n,default=0):guards=(*guards,b.n)
        elif op=="^":
            e=self.constant(b)
            # Every retained variable-dependent divisor has its own guard.
            if e.denominator!=1 or not 1<=e<=MAX_POWER:raise FamilyError()
            n,d=self.one,self.one
            for _ in range(int(e)):n,d=self.mul(n,a.n),self.mul(d,a.d)
        else:raise FamilyError()
        if not d:raise FamilyError("undefined")
        if len(guards)>32:raise FamilyError("resource_limit")
        return RationalCoefficients(n,d,guards)

    def same(self,a,b):
        return self.mul(a.n,b.d)==self.mul(b.n,a.d)

    def at_fraction(self,form,root):
        for guard in form.guards:
            if self.at(guard,root).sign()==0:raise FamilyError("undefined")
        return self.at(form.n,root)/self.at(form.d,root)

    def derivative_fraction(self,form):
        n=self.add(self.mul(self.derivative(form.n),form.d),self.mul(form.n,self.derivative(form.d)),F(-1))
        return RationalCoefficients(n,self.mul(form.d,form.d),form.guards)

    def quadratic_roots(self,p):
        """Complete zero, linear and quadratic coefficient root counts."""
        degree=max(p,default=0)
        if degree>2:raise FamilyError()
        if degree==0:return ("empty" if p else "all_allowed_reals"),[]
        # Leading-normalized coefficients make roots from proportional
        # unsimplified divisors agree exactly without primary cancellation.
        leading=p[degree];q=self.add({},p,F(1)/leading)
        c,b=q.get(0,F(0)),q.get(1,F(0))
        if degree==1:members=[(Surd(-c),1)]
        else:
            delta=bounded(b*b-4*c)
            if delta<0:return "empty",[]
            if delta==0:members=[(Surd(-b/2),2)]
            else:
                members=sorted([(Surd(-b/2,-F(1,2),delta),1),(Surd(-b/2,F(1,2),delta),1)])
                u,v=(root for root,_ in members)
                if (u+v-Surd(-b)).sign() or (u*v-Surd(c)).sign():raise FamilyError("conflicting_checks")
        for root,m in members:
            if self.at(p,root).sign() or (self.at(self.derivative(p),root).sign()==0)!=(m==2):raise FamilyError("conflicting_checks")
        return "finite",members

    def excluded_roots(self,form):
        result=[]
        for guard in form.guards:
            # A checked quotient derivative may have a repeated original
            # denominator on its independently parsed RHS (e.g. (x-2)^3).
            # Exclusions depend on distinct zero locations, not multiplicity.
            # The existing independent sparse GCD/long-division proof
            # removes multiplicities exactly, then the SAME bounded quadratic
            # root oracle proves the entire remaining distinct-zero set.
            # A square-free radical of degree >2 still fails closed.
            if max(guard,default=0)>2:
                from app.assistance.higher_recheck import SparseDescartes
                guard=SparseDescartes(self).radical(guard)
            kind,roots=self.quadratic_roots(guard)
            if kind=="all_allowed_reals":raise FamilyError("undefined")
            for root,_ in roots:
                if not any((root-v).sign()==0 for v in result):result.append(root)
        if len(result)>16:raise FamilyError("resource_limit")
        return result

    def domain(self,problem):
        d=problem.domain
        if d["kind"]=="reals":return None
        def bound(key):return self.constant(self.rational(_parse_side(d[key],0,()).tree,None))
        if d["kind"]=="halfline":
            value=bound("bound")
            return (value,None,d["closed"],False) if d["side"]=="lower" else (None,value,False,d["closed"])
        if d["kind"]=="interval":
            lo,hi=bound("lower"),bound("upper")
            if lo>=hi:raise FamilyError("domain_not_established")
            return lo,hi,d["lower_closed"],d["upper_closed"]
        raise FamilyError()

    def limit(self,form,root):
        """Finite rational continuation only, proven by repeated exact
        polynomial differentiation at the excluded input."""
        n,d=form.n,form.d
        for _ in range(MAX_DEGREE+1):
            a,b=self.at(n,root),self.at(d,root)
            if b.sign():return a/b
            if a.sign():return None  # genuine pole
            n,d=self.derivative(n),self.derivative(d)
            if not d:return None
        raise FamilyError("resource_limit")


def _conditions(domain,var):
    if domain is None:return []
    lo,hi,_,_=domain
    if lo is None:return [f"{var} < {hi}"]
    if hi is None:return [f"{var} > {lo}"]
    return [f"{lo} < {var} < {hi}"]


def _wire_root(sp,root):
    # Trusted formatting only, after the independent sparse proof.
    return _text(_root_expr(sp,root))


def _verify_rational(problem,claims,sp,engine):
    if len(claims)!=1:raise FamilyError("conflicting_checks")
    claim=claims[0];var=problem.variables[0] if problem.variables else None
    form=engine.rational(problem.sides[0].tree,var);domain=engine.domain(problem)
    guards=engine.excluded_roots(form)
    exclusions=[f"{var} != {_wire_root(sp,r)}" for r in guards]
    if len(claim["exclusions"])!=len(exclusions) or set(claim["exclusions"])!=set(exclusions):raise FamilyError("conflicting_checks")
    conditions=_conditions(domain,var) if problem.operation=="differentiate" else []
    if claim["conditions"]!=conditions:raise FamilyError("conflicting_checks")
    rational=bool(guards or max(form.d,default=0)>0)
    if problem.operation=="differentiate" and var:
        expected=engine.derivative_fraction(form);prefix=f"f'({var}) = ";kind="derivative"
        method="rational_derivative" if rational else "polynomial_derivative"
    elif problem.operation=="simplify" and var:
        expected=form;prefix=f"f({var}) = ";kind="identity"
        method="rational_identity" if rational else "polynomial_identity"
    elif problem.operation=="evaluate" or var is None and problem.operation=="simplify":
        root=Surd(problem.point_value if problem.point_value is not None else F(0))
        if not _within(root,domain):raise FamilyError("undefined")
        value=engine.at_fraction(form,root)
        if value.b:raise FamilyError()
        kind="substitution" if problem.operation=="evaluate" else "identity"
        if claim["kind"]!="exact_value" or claim["check_type"]!=kind or claim["value"]!=_wire_root(sp,value):raise FamilyError("conflicting_checks")
        def has_radical(node):
            return node[0]=="call" and node[1]=="sqrt" or node[0]=="bin" and any(has_radical(n) for n in node[2:4]) or node[0]=="neg" and has_radical(node[1])
        return "perfect_rational_value" if var is None and has_radical(problem.sides[0].tree) else "rational_identity" if rational else "polynomial_identity"
    else:raise FamilyError()
    if claim["kind"]!="exact_relation" or claim["check_type"]!=kind or not claim["relation"].startswith(prefix):raise FamilyError("conflicting_checks")
    try:rhs=engine.rational(_parse_side(claim["relation"][len(prefix):],0,(var,)).tree,var)
    except (ValueError,KeyError):raise FamilyError("conflicting_checks") from None
    if not engine.same(rhs,expected):raise FamilyError("conflicting_checks")
    for root in engine.excluded_roots(rhs):
        if not any((root-r).sign()==0 for r in guards):raise FamilyError("conflicting_checks")
    return method


def _verify_critical(problem,claims,sp,engine):
    var=problem.variables[0];p=engine.polynomial(problem.sides[0].tree,var)
    if max(p,default=0)>3:raise FamilyError()
    d=engine.derivative(p);kind,members=engine.quadratic_roots(d);domain=engine.domain(problem)
    if domain and (domain[0] is None or domain[1] is None):raise FamilyError()
    allowed=[];points=[]
    for i,(root,multiplicity) in enumerate(members):
        if not _within(root,domain,interior=True):continue
        allowed.append({"value":_wire_root(sp,root),"multiplicity":multiplicity})
        # Determine derivative signs on adjacent intervals from complete
        # counted real roots and parity, not the primary Taylor classifier
        # or numerical point sampling.
        sign=1 if d[max(d)]>0 else -1
        right=sign*(-1)**sum(m for _,m in members[i+1:]);left=right*(-1)**multiplicity
        label="maximum" if left>0>right else "minimum" if left<0<right else "stationary_inflection" if multiplicity==2 else None
        if label is None:raise FamilyError("conflicting_checks")
        points.append((root,engine.at(p,root),label,True))
    if kind=="finite" and not allowed:kind="empty"
    expected=[dict(kind="exact_set",check_type="completeness",exclusions=[],conditions=_conditions(domain,var),set_kind=kind,roots=allowed)]
    if domain:
        lo,hi,lc,uc=domain
        for x,included in ((lo,lc),(hi,uc)):
            root=Surd(x);points.append((root,engine.at(p,root),"endpoint",included))
        low=min(row[1] for row in points);high=max(row[1] for row in points)
    for root,y,label,included in points:
        bounded_label=None
        if domain:
            if not included:bounded_label="excluded"
            else:
                is_low=(y-low).sign()==0;is_high=(y-high).sign()==0
                bounded_label="both" if is_low and is_high else "minimum" if is_low else "maximum" if is_high else "neither"
        expected.append(dict(kind="critical_point",check_type="classification",exclusions=[],conditions=[],x=_wire_root(sp,root),y=_wire_root(sp,y),classification=label,bounded_extremum=bounded_label,endpoint_included=included if label=="endpoint" else None))
    if claims!=expected:raise FamilyError("conflicting_checks")
    return "polynomial_critical_points"

def _roots(problem,claim,poly,engine):
    variable=problem.variables[0]
    p=poly.add(poly.polynomial(problem.sides[0].tree,variable),poly.polynomial(problem.sides[1].tree,variable),F(-1))
    degree=max(p,default=0);members=[];kind="finite"
    c,b,a=(p.get(k,F(0)) for k in range(3))
    if degree in (3,4):
        from app.assistance.higher_recheck import verify_higher
        return verify_higher(problem,claim,p,poly,_domain(problem))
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
        engine=IndependentRational();claims=checked["claims"]
        if not claims or len(problem.variables)>1:raise FamilyError()
        if problem.operation in ("solve","solve_and_graph"):
            if len(claims)!=1:raise FamilyError("conflicting_checks")
            method=_roots(problem,claims[0],engine,sp)
        elif problem.operation in ("differentiate","simplify","evaluate"):
            method=_verify_rational(problem,claims,sp,engine)
        elif problem.operation=="critical_points":
            method=_verify_critical(problem,claims,sp,engine)
        else:raise FamilyError()
        return {"verdict":"confirmed","method":method,"checked":checked}
    except FamilyError as error:
        return {"verdict":"disagreement" if error.reason=="conflicting_checks" else "unconfirmed","method":"none"}
    except (ValueError,KeyError,TypeError,IndexError,ZeroDivisionError):
        return {"verdict":"disagreement","method":"none"}



def _independent_rational_plot(problem,plot):
    """Independently rederive bounded rational curve identity, complete
    forbidden-root partitions and finite continuations. Numeric samples are
    only display witnesses, never the domain proof."""
    var=problem.variables[0];engine=IndependentRational()
    try:
        if problem.operation=="create_graph":
            forms=[engine.rational(problem.sides[1].tree,var)]
        elif problem.operation in ("solve","solve_and_graph"):
            a,b=[engine.rational(side.tree,var) for side in problem.sides]
            if len(plot["expressions"])==2:forms=[a,b]
            elif len(plot["expressions"])==1:
                forms=[RationalCoefficients(engine.add(engine.mul(a.n,b.d),engine.mul(b.n,a.d),F(-1)),
                                           engine.mul(a.d,b.d),(*a.guards,*b.guards))]
            else:raise PlotError("conflicting_checks")
        else:
            a=engine.rational(problem.sides[0].tree,var)
            forms=[a,engine.derivative_fraction(a)] if problem.operation=="differentiate" else [a]
        declared=engine.domain(problem)
    except FamilyError:
        # Existing nonrational families retain native independent geometry
        # and prior/fresh full comparison, not this separate rational proof.
        return False
    try:
        lo,hi=plot["domain"]["min"],plot["domain"]["max"]
        lc=uc=True;artificial_left=artificial_right=False
        if declared:
            a,b,lc,uc=declared
            if a is not None and lo!=float(a) or b is not None and hi!=float(b):raise PlotError("conflicting_checks")
            if a is None:lc=True;artificial_left=True
            if b is None:uc=True;artificial_right=True
        if len(plot["expressions"])!=len(forms) or {c["series"] for c in plot["curves"]}!=set(range(len(forms))):raise PlotError("conflicting_checks")
        all_excluded=set();expected_holes=set()
        other="y" if var=="x" else "x"
        near=lambda a,b:math.isclose(a,b,rel_tol=1e-9,abs_tol=1e-10)
        roots_by_series=[]
        for series,form in enumerate(forms):
            roots=engine.excluded_roots(form);forbidden={root_value(r) for r in roots if lo<=root_value(r)<=hi}
            roots_by_series.append(roots);all_excluded.update(forbidden)
            def equivalent(expression):
                actual=engine.rational(_parse_side(expression,0,(var,)).tree,var)
                if not engine.same(actual,form):raise PlotError("conflicting_checks")
                if any(not any((r-v).sign()==0 for v in roots) for r in engine.excluded_roots(actual)):raise PlotError("conflicting_checks")
            equivalent(plot["expressions"][series])
            actual_cells=[]
            for curve in plot["curves"]:
                if curve["series"]!=series:continue
                equivalent(curve["expression"]);cell=curve["restriction"];actual_cells.append((cell["min"],cell["max"]))
            cuts=[lo,*sorted(r for r in forbidden if lo<r<hi),hi];expected=[]
            for a,b in zip(cuts,cuts[1:]):
                start=a if a not in forbidden and (a!=lo or lc and not (artificial_left and form.guards)) else math.nextafter(a,math.inf)
                stop=b if b not in forbidden and (b!=hi or uc and not (artificial_right and form.guards)) else math.nextafter(b,-math.inf)
                if not start<stop:raise PlotError("unsupported_domain")
                expected.append((start,stop))
            if sorted(actual_cells)!=expected:raise PlotError("conflicting_checks")
            if problem.operation not in ("solve","solve_and_graph"):
                for r in roots:
                    u=root_value(r)
                    if expected[0][0]<u<expected[-1][1]:
                        limit=engine.limit(form,r)
                        if limit is not None:expected_holes.add((u,root_value(limit)))
            for pt in plot["points"]:
                if pt["series"]!=series:continue
                if not any(a<=pt[var]<=b for a,b in expected):raise PlotError("conflicting_checks")
                value=engine.at_fraction(form,Surd(F(str(pt[var]))))
                if not near(root_value(value),pt[other]):raise PlotError("conflicting_checks")
        if len(set(plot["exclusions"]))!=len(all_excluded):raise PlotError("conflicting_checks")
        for roots in roots_by_series:
            for r in roots:
                if not r.b and lo<=root_value(r)<=hi and f"{var} ≠ {r.a}" not in plot["exclusions"]:raise PlotError("conflicting_checks")
        actual_holes={(m[var],m[other]) for m in plot["markers"] if m["meaning"]=="hole"}
        if len(actual_holes)!=len(expected_holes) or any(not any(near(x,a) and near(y,b) for a,b in expected_holes) for x,y in actual_holes):raise PlotError("conflicting_checks")
        for mark in plot["markers"]:
            if mark["meaning"]=="hole":continue
            values=[]
            for form,roots in zip(forms,roots_by_series):
                if any(root_value(r)==mark[var] for r in roots):continue
                try:values.append(root_value(engine.at_fraction(form,Surd(F(str(mark[var]))))))
                except FamilyError:continue
            if mark["meaning"]=="intersection":
                if len(values)!=2 or not all(near(v,mark[other]) for v in values):raise PlotError("conflicting_checks")
            elif not any(near(v,mark[other]) for v in values):raise PlotError("conflicting_checks")
        return True
    except FamilyError as error:
        raise PlotError("conflicting_checks" if error.reason=="conflicting_checks" else "unsupported_domain") from None

def independent_graph(problem,proposal):
    """Reconstruct additional spot geometry with independent native parsing.

    Independently derive exact supported rational domain partitions and
    finite hole continuations, then check native geometry and extra samples.
    Other existing families retain explicit native geometry checks.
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
        _independent_rational_plot(problem,plot)
        var=problem.variables[0];orientation="y=f(x)" if var=="x" else "x=f(y)"
        if problem.operation in ("solve","solve_and_graph"):
            # For the new higher-degree family, separately prove the complete
            # algebraic answer using sparse Descartes. Bind every displayed
            # marker one-to-one to its exact certificate, not merely a near-zero
            # floating evaluation that might hide a missed/repeated root.
            engine=IndependentRational()
            try:
                residual=engine.add(engine.polynomial(problem.sides[0].tree,var),engine.polynomial(problem.sides[1].tree,var),F(-1))
            except FamilyError:
                residual={}
            if max(residual,default=0) in (3,4):
                from app.assistance.higher_recheck import verify_higher
                from app.assistance.higher_polynomial import extract_root
                candidate=check(problem)
                if candidate.get("status")!="checked":raise PlotError("conflicting_checks")
                claim=candidate["claims"][0]
                try:verify_higher(problem,claim,residual,engine,_domain(problem))
                except FamilyError as error:raise PlotError("conflicting_checks" if error.reason=="conflicting_checks" else "unsupported_domain") from None
                marks=sorted(plot["markers"],key=lambda m:m[var]);roots=claim["roots"]
                expected_meaning="intersection" if len(plot["expressions"])==2 else "root"
                if len(marks)!=len(roots) or any(m["meaning"]!=expected_meaning for m in marks):
                    raise PlotError("conflicting_checks")
                for root,mark in zip(roots,marks):
                    value=root["value"];position=F(str(mark[var]))
                    if value.startswith("RootOf("):
                        _,_,lo,hi=extract_root(value)
                        if not lo<position<hi or "approx." not in mark["label"]:raise PlotError("conflicting_checks")
                    # Exact rational roots have a unique canonical float
                    # display coordinate, as derived independently from their
                    # certified Fraction. Never compare to a near-zero value
                    # or rely on the separate rational-curve helper's locals.
                    elif mark[var]!=float(F(value)):raise PlotError("conflicting_checks")
        if plot["orientation"]!=orientation or spec["view"]["lockAspect"] is not False or any(c["independentVariable"]!=var for c in spec["definition"]["curves"]):raise PlotError("conflicting_checks")
        other="y" if var=="x" else "x"
        domain=plot["domain"]
        if not ranges[var]["min"]<domain["min"]<domain["max"]<ranges[var]["max"]:raise PlotError("conflicting_checks")
        for curve in plot["curves"]:
            lo,hi=curve["restriction"]["min"],curve["restriction"]["max"]
            if not domain["min"]<=lo<hi<=domain["max"]:raise PlotError("conflicting_checks")
            tree=_parse_side(curve["expression"],0,(var,)).tree
            for fraction in (.25,.75):
                x=lo+(hi-lo)*fraction;y=reference_value_at(tree,{var:x})
                if y is None or not math.isfinite(y):raise PlotError("conflicting_checks")
                samples.append({"series":curve["series"],var:x,other:y})
    else:
        if problem.variables!=("x","y") or plot["orientation"]!="z=f(x,y)" or spec["definition"]["range"]!=ranges or spec["definition"]["camera"]["up"]!=[0,0,1]:raise PlotError("conflicting_checks")
        tree=problem.sides[1].tree
        # Additional exact coefficient identity when this supported
        # bivariate family used a lossless stable representation.
        try:
            original=poly2(tree)
        except FamilyError:original=None
        if original is not None:
            try:actual=poly2(_parse_side(plot["expression"],0,("x","y")).tree)
            except FamilyError:raise PlotError("conflicting_checks") from None
            if original!=actual:raise PlotError("conflicting_checks")
        for a in ("x","y"):
            d=plot[a+"_domain"]
            if not ranges[a]["min"]<d["min"]<d["max"]<ranges[a]["max"]:raise PlotError("conflicting_checks")
        for u,v in ((.25,.25),(.25,.75),(.75,.25),(.75,.75)):
            xd,yd=plot["x_domain"],plot["y_domain"]
            x=xd["min"]+(xd["max"]-xd["min"])*u;y=yd["min"]+(yd["max"]-yd["min"])*v
            z=reference_value_at(tree,{"x":x,"y":y})
            if z is None or not math.isfinite(z):raise PlotError("conflicting_checks")
            samples.append({"series":0,"x":x,"y":y,"z":z})
    if not samples:raise PlotError("conflicting_checks")
    verify_native({**plot,"points":samples},spec)
