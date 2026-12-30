"""S4: bounded, typed mathematical plan; the ordinary graph renderer is not an oracle.

Run this inside the same isolated symbolic worker. No model-supplied code, graph
IDs, geometry bytes, HTML or SVG. Original exact syntax, approved orientation,
domain and checked S3 claim remain authoritative. Numerical view fitting is not
an exact mathematical claim. The client builds an editable native graph using
its existing app factories; the server independently validates a native spec
with the same definition/restrictions/view.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction as F
import math
from uuid import uuid4

from app.assistance.exact import (
    Problem, ExactInputError, MAX_POWER, _analyse, _parse_side, plot_bound_pair, plot_bound_bracket,
)
from app.assistance.rational import Oracle, Surd, FamilyError, ZERO, ONE, real_roots, bounded
from app.assistance.checker import check
from app.core import limits as L

PLOT_VERSION="inkplot-private-plot-s4-v3"
COLORS=("#2563eb","#dc2626","#16a34a","#7c3aed","#ea580c","#0f766e")
MAX_MARKERS=24
MAX_SEGMENTS=min(6,L.GRAPH_MAX_CURVES)
MAX_COORD=min(1_000_000,L.GRAPH_MAX_ABS_DOMAIN,L.GRAPH3D_MAX_ABS_COORDINATE)
MIN_WIDTH=max(1e-6,L.GRAPH_MIN_DOMAIN_WIDTH,L.GRAPH3D_MIN_RANGE_WIDTH)
MAX_EXPR=min(512,L.GRAPH_MAX_EXPRESSION_CHARS)
TRANSFER="Native curves/surface, supported scene points and agreeing constructions can transfer later; exact labelled 2D marks stay private."
PI=math.pi


class PlotError(ValueError):
    pass


def refuse(reason="unsupported_family"):
    raise PlotError(reason)


def finite(value):
    if not math.isfinite(value) or abs(value)>MAX_COORD:
        refuse("resource_limit")
    return float(value)


def real_number(text):
    side=_parse_side(text,0,())
    cost=_analyse(side.tree,[])
    if cost.constant is not None:return float(cost.constant)
    # Checked exact roots/coordinates can be quadratic surds. This is only
    # the finite display coordinate, not a replacement exact claim.
    try:
        lo,hi=plot_bound_bracket(plot_bound_pair(side.tree))
        return float((lo+hi)/2)
    except ExactInputError:
        from decimal import Decimal, localcontext
        with localcontext() as ctx:
            ctx.prec=400
            def numeric(n):
                k=n[0]
                if k=="num":return Decimal(n[1].numerator)/Decimal(n[1].denominator)
                if k=="neg":return -numeric(n[1])
                if k=="call" and n[1]=="sqrt":return numeric(n[2]).sqrt()
                if k=="bin":
                    a,b=numeric(n[2]),numeric(n[3]);op=n[1]
                    if op=="+":return a+b
                    if op=="-":return a-b
                    if op=="*":return a*b
                    if op=="/":return a/b
                    if op=="^" and b==b.to_integral_value():return a**int(b)
                refuse("unsupported_domain")
            try:return finite(float(numeric(side.tree)))
            except ArithmeticError:refuse("unsupported_domain")


@dataclass(frozen=True)
class Boundary:
    value:float
    root:Surd|None=None
    text:str|None=None


def exact_boundary(text):
    tree=_parse_side(text,0,()).tree
    const=_analyse(tree,[]).constant
    if const is not None:return Boundary(finite(float(const)),Surd(const),text)
    lo,hi=plot_bound_bracket(plot_bound_pair(tree))
    return Boundary(finite(float((lo+hi)/2)),None,text)


def root_value(root):
    # Direct exact quadratic field -> display only; no string interpretation.
    # Calculate via high precision rational arithmetic to avoid cancellation.
    from decimal import Decimal, localcontext
    with localcontext() as ctx:
        ctx.prec=400
        q=lambda f:Decimal(f.numerator)/Decimal(f.denominator)
        return finite(float(q(root.a)+q(root.b)*q(root.d).sqrt()))


def root_boundary(root):
    return Boundary(root_value(root),root)


def base_interval(domain,variable,important=()):
    proposed=domain["kind"]=="reals"
    if domain["kind"]=="rectangle":
        domain=next(d for d in (domain["first"],domain["second"]) if d["variable"]==variable)
    if domain["kind"]=="interval":
        return exact_boundary(domain["lower"]),exact_boundary(domain["upper"]),domain["lower_closed"],domain["upper_closed"],False
    # The approved domain is never changed: these are finite *view* limits.
    values=[-5.,5.,*(v for v in important if math.isfinite(v))]
    low,high=min(values),max(values)
    if domain["kind"]=="halfline":
        b=exact_boundary(domain["bound"])
        if domain["side"]=="lower":
            lo=b;hi=Boundary(finite(max(b.value+10.,high+(high-low)*.12)),None)
            return lo,hi,domain["closed"],True,True
        lo=Boundary(finite(min(b.value-10.,low-(high-low)*.12)),None);hi=b
        return lo,hi,True,domain["closed"],True
    if domain["kind"]!="reals":refuse("unsupported_domain")
    if low < -5 or high > 5:
        span=high-low
        low-=span*.12;high+=span*.12
    return Boundary(finite(low),Surd(F(str(low)))),Boundary(finite(high),Surd(F(str(high)))),True,True,proposed


def interval(lo,hi):
    lo,hi=finite(lo),finite(hi)
    if hi-lo<MIN_WIDTH or hi-lo>L.GRAPH_MAX_DOMAIN_WIDTH:refuse("resource_limit")
    return {"min":lo,"max":hi}


def padded(lo,hi,fraction=.12):
    if not math.isfinite(lo) or not math.isfinite(hi) or lo>hi:refuse("unsupported_domain")
    width=hi-lo
    if width==0:
        pad=max(abs(lo)*.07,1.)
    else:pad=max(width*fraction,MIN_WIDTH)
    # Do not silently clip important points or pretend a cropped view fits.
    return interval(lo-pad,hi+pad)


def evaluate(node,bindings):
    """Independent direct tree evaluation (spot/fitting only, never a proof)."""
    k=node[0]
    if k=="num":return float(node[1])
    if k=="var":return bindings[node[1]]
    if k=="const":return PI if node[1]=="pi" else math.e
    if k=="neg":return -evaluate(node[1],bindings)
    if k=="bin":
        op=node[1];a=evaluate(node[2],bindings);b=evaluate(node[3],bindings)
        if op=="+":return a+b
        if op=="-":return a-b
        if op=="*":return a*b
        if op=="/":return a/b
        if op=="^":
            if a==0 and b<=0:raise ValueError("undefined")
            return math.pow(a,b)
    if k=="call":
        functions={"sin":math.sin,"cos":math.cos,"tan":math.tan,"asin":math.asin,"acos":math.acos,
                   "atan":math.atan,"sqrt":math.sqrt,"abs":abs,"ln":math.log,"log":math.log10,
                   "exp":math.exp,"floor":math.floor,"ceil":math.ceil}
        return float(functions[node[1]](evaluate(node[2],bindings)))
    raise ValueError("unknown syntax")


def value_at(node,bindings):
    try:
        v=evaluate(node,bindings)
        return v if math.isfinite(v) else None
    except (ValueError,OverflowError,ZeroDivisionError):return None


def reference_value_at(node,bindings):
    """Bounded original-tree witness, distinct from the native binary64
    evaluator. Carry rational subexpressions exactly (including bivariate
    coordinates); only nonrational operations use a wide decimal context.
    This is a spot reference, NOT a global function/domain proof.
    """
    from decimal import Decimal,localcontext
    def decimal(value):
        return Decimal(value.numerator)/Decimal(value.denominator) if isinstance(value,F) else value
    def visit(n):
        k=n[0]
        if k=="num":return bounded(n[1])
        if k=="var":return bounded(F(str(bindings[n[1]])))
        if k=="const":
            return Decimal("3.141592653589793238462643383279502884197169399375105820974944592307816406286") if n[1]=="pi" else Decimal("2.718281828459045235360287471352662497757247093699959574966967627724076630353")
        if k=="neg":return -visit(n[1])
        if k=="bin":
            op=n[1];a,b=visit(n[2]),visit(n[3])
            if isinstance(a,F) and isinstance(b,F):
                if op=="+":return bounded(a+b)
                if op=="-":return bounded(a-b)
                if op=="*":return bounded(a*b)
                if op=="/":return bounded(a/b)
                if op=="^" and b.denominator==1:
                    if abs(b)>MAX_POWER or a==0 and b<=0:raise ValueError("undefined or bounded exponent")
                    return bounded(a**int(b))
            a,b=decimal(a),decimal(b)
            if op=="+":return a+b
            if op=="-":return a-b
            if op=="*":return a*b
            if op=="/":return a/b
            if op=="^":
                if abs(b)>MAX_POWER or a==0 and b<=0:raise ValueError("undefined or bounded exponent")
                return a**b
        if k=="call":
            fn=n[1];value=visit(n[2])
            if fn=="abs":return abs(value)
            if fn in ("floor","ceil"):
                if abs(decimal(value))>Decimal("1e308"):raise ValueError("precision")
                return bounded(F((math.floor if fn=="floor" else math.ceil)(value)))
            a=decimal(value)
            if fn=="sqrt":return a.sqrt()
            if fn=="ln":return a.ln()
            if fn=="log":return a.log10()
            if fn=="exp":
                if abs(a)>1000:raise ValueError("precision")
                return a.exp()
            # Limit argument reduction to a bounded range; a binary64
            # transcendental spot does not certify a huge phase.
            if abs(a)>2**40:raise ValueError("precision")
            functions={"sin":math.sin,"cos":math.cos,"tan":math.tan,"asin":math.asin,"acos":math.acos,"atan":math.atan}
            return Decimal.from_float(functions[fn](float(a)))
        raise ValueError("unsupported reference")
    try:
        with localcontext() as ctx:
            ctx.prec=360
            precise=visit(node)
            result=float(precise)
            if result==0 and precise!=0:return None  # no false zero from underflow
        return result if math.isfinite(result) else None
    except (FamilyError,ArithmeticError,ValueError,KeyError,OverflowError):return None


def precision_close(actual,expected):
    return actual is not None and expected is not None and math.isfinite(actual) and math.isfinite(expected) and math.isclose(actual,expected,rel_tol=1e-9,abs_tol=1e-9)


def witness_values(tree,bindings):
    values=[]
    for point in bindings:
        expected=reference_value_at(tree,point)
        if expected is None:refuse("precision_loss")
        values.append((point,expected))
    return values


def witnesses_match(tree,witnesses):
    # Use the reference range's scale, not an unconditional absolute epsilon
    # that would certify a false flat line for a small but nonzero function.
    # The final marker/wire checks still have their separate absolute bound.
    scale=max((abs(answer) for _,answer in witnesses),default=0.)
    absolute=max(16*math.ulp(scale),scale*1e-12)
    samples=[(value_at(tree,at),answer) for at,answer in witnesses]
    if all(actual==0 for actual,_ in samples) and any(answer!=0 for _,answer in samples):return False
    return all(actual is not None and math.isclose(actual,answer,rel_tol=1e-9,abs_tol=absolute) for actual,answer in samples)


def polynomial_literal(value):
    # Native grammar has an explicit per-literal cap. Do not widen it or
    # encode a giant number as an unevidenced approximate float.
    if max(abs(value.numerator),value.denominator)>L.GRAPH_MAX_NUMERIC_LITERAL:
        refuse("precision_loss")
    return str(value.numerator) if value.denominator==1 else f"({value.numerator}/{value.denominator})"


def polynomial_text(coefficients,variable):
    terms=[]
    for power,c in reversed(list(enumerate(coefficients))):
        if not c:continue
        magnitude=abs(c)
        sign="-" if c<0 else "+" if terms else ""
        if power==0:terms.append(sign+polynomial_literal(magnitude));continue
        factor=variable if power==1 else f"{variable}^{power}"
        terms.append(sign+(factor if magnitude==1 else f"{polynomial_literal(magnitude)}*{factor}"))
    return "".join(terms) or "0"


def stable_scalar(expr,tree,variable,witnesses):
    if witnesses_match(tree,witnesses):return expr
    # An exact total polynomial may be algebraically rewritten. A rational
    # function with original holes/poles, or an unsupported family, cannot
    # be silently simplified into a graph with a different domain.
    try:
        oracle=Oracle();form=oracle.form(tree,variable)
        if form.d!=ONE or form.guards:refuse("precision_loss")
        stable=exact_text(polynomial_text(form.n,variable))
        candidate=_parse_side(stable,0,(variable,),L.GRAPH_MAX_NUMERIC_LITERAL).tree
        _analyse(candidate,[])
        if oracle.form(candidate,variable)!=form or not witnesses_match(candidate,witnesses):refuse("precision_loss")
        return stable
    except (FamilyError,ExactInputError):refuse("precision_loss")


def scalar_witnesses(tree,variable,cells,boundaries,important):
    # Include every nonempty cell, safe interior points, and only permitted
    # actual endpoints (including internal closed cells). Inward-rounded open hole/pole endpoints are not
    # the actual domain boundary and are not evidence of a finite continuation.
    positions=[]
    exact_boundaries={b.value for b in boundaries}
    for cell in cells:
        a,b=cell["min"],cell["max"]
        positions.extend(a+(b-a)*j/32 for j in range(1,32))
        positions.extend(v for v in (a,b) if v in exact_boundaries)
    positions.extend(v for v in important if contains(cells,v))
    return witness_values(tree,[{variable:v} for v in dict.fromkeys(positions)])


def exact_text(node):
    # Renderer grammar accepts these exact, unchanged numeric lexemes source
    # elsewhere. For generated residual derivatives use validated tree text,
    # never serialize a Python/SymPy AST for evaluation.
    if len(node)>MAX_EXPR:refuse("resource_limit")
    return node


@dataclass
class Guard:
    kind:str
    form:object
    expr:tuple


def guard_specs(tree,variable,oracle):
    guards=[]
    jumps=[]
    def walk(n):
        k=n[0]
        if k=="neg":walk(n[1])
        elif k=="bin":
            op,left,right=n[1:4]
            walk(left);walk(right)
            if op=="/":guards.append(Guard("nonzero",oracle.form(right,variable),right))
            if op=="^":
                power=_analyse(right,[]).constant
                if power is not None:
                    if power.denominator==1 and power<=0:
                        guards.append(Guard("nonzero",oracle.form(left,variable),left))
                    elif power.denominator!=1:
                        guards.append(Guard("positive" if power<0 else "nonnegative",oracle.form(left,variable),left))
        elif k=="call":
            fn,arg=n[1:3];walk(arg)
            rel={"sqrt":"nonnegative","ln":"positive","log":"positive","asin":"unit","acos":"unit"}.get(fn)
            if rel:guards.append(Guard(rel,oracle.form(arg,variable),arg))
            if fn=="tan" or fn in ("floor","ceil"):
                form=oracle.form(arg,variable)
                if form.d!=ONE or len(form.n)>2:refuse("unsupported_domain")
                jumps.append((fn,form))
    walk(tree)
    if len(guards)>16 or len(jumps)>8:refuse("resource_limit")
    return guards,jumps


def guard_boundaries(guards,oracle):
    out=[]
    for guard in guards:
        form=guard.form
        polys=[form.n,form.d,*form.guards]
        if guard.kind=="unit":
            polys.extend((oracle.sub(form.n,form.d),oracle.add(form.n,form.d)))
        for poly in polys:
            if poly==ZERO:
                if guard.kind=="nonzero":refuse("unsupported_domain")
                continue
            if len(poly)>3:refuse("unsupported_domain")
            out.extend(root_boundary(root) for root,_ in real_roots(poly).members)
    return out


def guard_ok(guard,root,oracle):
    form=guard.form
    if any(oracle.evaluate(p,root).sign()==0 for p in form.guards):return False
    try:val=oracle.evaluate(form.n,root)/oracle.evaluate(form.d,root)
    except FamilyError as error:
        if error.reason=="undefined":return False
        raise
    if guard.kind=="nonzero":return val.sign()!=0
    if guard.kind=="positive":return val.sign()>0
    if guard.kind=="nonnegative":return val.sign()>=0
    return (val-Surd(F(-1))).sign()>=0 and (val-Surd(F(1))).sign()<=0


def discontinuities(jumps,lo,hi):
    result=[]
    for fn,form in jumps:
        b=form.n[0];a=form.n[1] if len(form.n)>1 else F(0)
        if not a:
            # Constant rational cannot equal a tan pole, floor/ceil constant.
            continue
        first,last=sorted((float(a)*lo+float(b),float(a)*hi+float(b)))
        if fn=="tan":
            start=math.ceil(first/PI-.5);end=math.floor(last/PI-.5)
            if end-start>=MAX_SEGMENTS:refuse("resource_limit")
            for i in range(start,end+1):
                value=((i+.5)*PI-float(b))/float(a)
                result.append((Boundary(finite(value),text=f"({F(2*i+1,2)}*pi-({b}))/({a})"),fn))
        else:
            start=math.ceil(first);end=math.floor(last)
            if end-start>=MAX_SEGMENTS:refuse("resource_limit")
            for i in range(start,end+1):
                r=Surd((F(i)-b)/a)
                result.append((root_boundary(r),fn))
    return result


def partition(tree,variable,lo,hi,lc,uc,oracle):
    guards,jumps=guard_specs(tree,variable,oracle)
    breaks=guard_boundaries(guards,oracle)
    discontinuous=discontinuities(jumps,lo.value,hi.value)
    internal=[b for b in breaks if lo.value<b.value<hi.value]
    internal.extend(b for b,_ in discontinuous if lo.value<b.value<hi.value)
    # Distinct exact breakpoints that collapse to one floating endpoint
    # cannot be represented as a truthful native interval. Refuse rather
    # than quietly using the endpoint's different domain classification.
    for b in [*breaks,*(p for p,_ in discontinuous)]:
        for edge in (lo,hi):
            if b.value==edge.value:
                if b.root is not None:
                    if root_compare_boundary(b.root,edge)!=0:refuse("unsupported_domain")
                elif b.text is not None and edge.text is not None:
                    if plot_bound_pair(_parse_side(b.text,0,()).tree)!=plot_bound_pair(_parse_side(edge.text,0,()).tree):refuse("unsupported_domain")
                elif b is not edge:refuse("unsupported_domain")
    points=[lo,*sorted(internal,key=lambda r:r.value),hi]
    merged=[]
    for point in points:
        if merged and point.value==merged[-1].value:
            # Shared real algebraic zero can be represented once. Never fuse
            # distinct close values into one fabricated interval.
            if point.root is not None and merged[-1].root is not None:
                try:
                    if (point.root-merged[-1].root).sign()!=0:refuse("unsupported_domain")
                except FamilyError:refuse("unsupported_domain")
            continue
        merged.append(point)
    if len(merged)>2*MAX_SEGMENTS+2:refuse("resource_limit")
    def includes(bound,left):
        if bound.value==lo.value and not lc:return False
        if bound.value==hi.value and not uc:return False
        if any(b.value==bound.value for b,fn in discontinuous if fn=="tan"):return False
        # A step-function endpoint belongs only to the matching one-sided
        # cell. Use exact affine slope and fn, never a float rounding guess.
        for fn,form in jumps:
            if fn in ("floor","ceil") and any(b.value==bound.value and name==fn for b,name in discontinuous):
                a=form.n[1] if len(form.n)>1 else F(0)
                if left!=(a>0 if fn=="floor" else a<0):return False
        if bound.root is None:
            # If root has no exact rational representation, only include when
            # no restrictive guards must be established at that endpoint.
            return not guards
        return all(guard_ok(g,bound.root,oracle) for g in guards)
    cells=[]
    for left,right in zip(merged,merged[1:]):
        if not left.value<right.value:continue
        midval=left.value+(right.value-left.value)*.5
        if not left.value<midval<right.value:refuse("unsupported_domain")
        mid=Surd(F(str(midval)))
        # Root isolation + sign continuity establishes guard truth across
        # the entire cell; this rational probe identifies the constant sign,
        # not a numerical proof that no singularity exists.
        if not all(guard_ok(g,mid,oracle) for g in guards):continue
        # Open boundaries are rounded inward, protecting the original hole.
        a=left.value if includes(left,True) else math.nextafter(left.value,math.inf)
        b=right.value if includes(right,False) else math.nextafter(right.value,-math.inf)
        cells.append(interval(a,b))
    if not cells:refuse("unsupported_domain")
    if len(cells)>MAX_SEGMENTS:refuse("resource_limit")
    return cells,breaks,guards,discontinuous


def marker(x,y,meaning,label=None,z=None,transfer="private"):
    out={"x":finite(x),"y":finite(y),"meaning":meaning,"label":label or meaning.replace("_"," "),"transfer":transfer}
    if z is not None:out["z"]=finite(z)
    return out


def contains(cells,v):
    return any(c["min"]<=v<=c["max"] for c in cells)


def root_compare_boundary(root,bound):
    try:
        if bound.root is not None:return (root-bound.root).sign()
        if bound.text is None:return (root-Surd(F(str(bound.value)))).sign()
        lo,hi=plot_bound_bracket(plot_bound_pair(_parse_side(bound.text,0,()).tree))
        l=(root-Surd(lo)).sign();h=(root-Surd(hi)).sign()
        if l<0:return -1
        if h>0:return 1
        if lo==hi and l==0:return 0
    except (FamilyError,ExactInputError):pass
    return None


def exact_root_in_bounds(root,lo,hi,lc,uc):
    a,b=root_compare_boundary(root,lo),root_compare_boundary(root,hi)
    return a is not None and b is not None and (a>0 or (a==0 and lc)) and (b<0 or (b==0 and uc))


def poly_features(tree,var,cells,oracle,lo,hi,lc,uc):
    """Independent exact rational roots, slope extrema and removable holes."""
    form=oracle.form(tree,var);marks=[]
    def oriented(u,v,meaning):return marker(u,v,meaning) if var=="x" else marker(v,u,meaning)
    for g in form.guards:
        if len(g)>3:refuse("unsupported_domain")
        for r,_ in real_roots(g).members:
            u=root_value(r)
            if exact_root_in_bounds(r,lo,hi,True,True) and min(c["min"] for c in cells)<=u<=max(c["max"] for c in cells) and oracle.evaluate(form.d,r).sign()!=0:
                try:oracle.original_at(tree,var,r)
                except FamilyError as e:
                    if e.reason!="undefined":raise
                else:refuse("conflicting_checks")
                y=root_value(oracle.evaluate(form.n,r)/oracle.evaluate(form.d,r))
                marks.append(oriented(u,y,"hole"))
    roots=real_roots(form.n) if len(form.n)<=3 else None
    if roots and roots.kind=="finite":
        for r,_ in roots.members:
            u=root_value(r)
            if exact_root_in_bounds(r,lo,hi,lc,uc) and contains(cells,u) and all(oracle.evaluate(g,r).sign()!=0 for g in form.guards):
                if oracle.original_at(tree,var,r).sign()!=0:refuse("conflicting_checks")
                marks.append(oriented(u,0.,"root"))
    if contains(cells,0.) and exact_root_in_bounds(Surd(F(0)),lo,hi,lc,uc):
        try:
            v=root_value(oracle.original_at(tree,var,Surd(F(0))))
            if not any(m["x"]==0 and m["y"]==0 for m in marks):marks.append(oriented(0.,v,"intercept"))
        except FamilyError as e:
            if e.reason!="undefined":raise
    deriv=oracle.sub(oracle.mul(oracle.derivative(form.n),form.d),oracle.mul(form.n,oracle.derivative(form.d)))
    if len(deriv)<=3:
        for r,m in real_roots(deriv).members:
            u=root_value(r)
            if not exact_root_in_bounds(r,lo,hi,lc,uc) or not contains(cells,u) or any(oracle.evaluate(g,r).sign()==0 for g in form.guards):continue
            slope=oracle.evaluate(oracle.derivative(deriv),r).sign()
            if not slope and m!=2:continue
            meaning="minimum" if slope>0 else "maximum" if slope<0 else "stationary_inflection"
            y=root_value(oracle.original_at(tree,var,r));marks.append(oriented(u,y,meaning))
    return marks


def inherited_derivative_holes(original_tree,derived_tree,var,cells,oracle,lo,hi):
    """A checked derivative may simplify away an original excluded input.

    Mark only an exact rational finite continuation at that inherited hole.
    Both curves already use the intersection of proved domain cells. A pole
    never acquires a finite mark, and a sampled coordinate proves nothing.
    """
    original=oracle.form(original_tree,var);derived=oracle.form(derived_tree,var);marks=[]
    for guard in original.guards:
        if len(guard)>3:refuse("unsupported_domain")
        for root,_ in real_roots(guard).members:
            u=root_value(root)
            if (not exact_root_in_bounds(root,lo,hi,True,True) or contains(cells,u)
                or not min(c["min"] for c in cells)<=u<=max(c["max"] for c in cells)
                or oracle.evaluate(derived.d,root).sign()==0):continue
            try:oracle.original_at(original_tree,var,root)
            except FamilyError as error:
                if error.reason!="undefined":raise
            else:refuse("conflicting_checks")
            value=root_value(oracle.evaluate(derived.n,root)/oracle.evaluate(derived.d,root))
            marks.append(marker(u,value,"hole") if var=="x" else marker(value,u,"hole"))
    return marks


def trig_features(tree,var,cells,oracle,lo_bound,hi_bound,lc,uc):
    # Exact periodic locations for sin/cos of a rational affine expression.
    if tree[0]!="call" or tree[1] not in ("sin","cos"):return []
    try:form=oracle.form(tree[2],var)
    except FamilyError:return []
    if form.d!=ONE or len(form.n)!=2:return []
    bf,af=form.n
    b,a=map(float,form.n)
    def parts(bound):
        if bound.root is not None and not bound.root.b:return (bound.root.a,F(0))
        if bound.text is not None:return plot_bound_pair(_parse_side(bound.text,0,()).tree)
        return (F(str(bound.value)),F(0))
    def compare(left,right):
        diff=(left[0]-right[0],left[1]-right[1])
        lo,hi=plot_bound_bracket(diff)
        return 1 if lo>0 else -1 if hi<0 else 0 if lo==hi==0 else None
    lower,upper=parts(lo_bound),parts(hi_bound)
    result=[]
    for c in cells:
        lo,hi=sorted((a*c["min"]+b,a*c["max"]+b))
        # Candidate range may be padded by one index for numerical
        # enumeration, but exact rational/pi bounds decide membership.
        start=math.floor(lo/(PI*.5))-1;end=math.ceil(hi/(PI*.5))+1
        if end-start>MAX_MARKERS+4:continue
        for i in range(start,end+1):
            candidate=(-bf/af,F(i,2)/af)
            l,u_bound=compare(candidate,lower),compare(candidate,upper)
            if l is None or u_bound is None or l<0 or l==0 and not lc or u_bound>0 or u_bound==0 and not uc:continue
            u=(i*PI*.5-b)/a
            if not c["min"]<=u<=c["max"]:continue
            y=(0,1,0,-1)[i%4] if tree[1]=="sin" else (1,0,-1,0)[i%4]
            meaning="root" if not y else "maximum" if y>0 else "minimum"
            result.append(marker(u,y,meaning) if var=="x" else marker(y,u,meaning))
    return result


def simple_features(tree,var,cells,oracle,lo,hi,lc,uc):
    # These analytic identities establish roots without trusting samples.
    # sqrt/abs are nonnegative; zero is a global minimum on the real domain.
    if tree[0]!="call" or tree[1] not in ("sqrt","abs","ln","log","asin","acos","atan"):return []
    fn,arg=tree[1:3]
    try:form=oracle.form(arg,var)
    except FamilyError:return []
    desired=F(1) if fn in ("ln","log","acos") else F(0)
    numerator=oracle.sub(form.n,oracle.scale(form.d,desired))
    if len(numerator)>3:return []
    roots=real_roots(numerator);marks=[]
    if roots.kind!="finite":return marks
    guards,_=guard_specs(tree,var,oracle)
    for root,_ in roots.members:
        u=root_value(root)
        if not contains(cells,u):continue
        # Near rounded endpoints, exact comparisons are required; abstain
        # for a non-rational boundary where the root membership is unresolved.
        if not exact_root_in_bounds(root,lo,hi,lc,uc) or not all(guard_ok(g,root,oracle) for g in guards):continue
        if (oracle.original_at(arg,var,root)-Surd(desired)).sign()!=0:refuse("conflicting_checks")
        xy=(u,0.) if var=="x" else (0.,u)
        suffix=" (minimum)" if fn in ("sqrt","abs","acos") else ""
        marks.append(marker(*xy,"root",label="root"+suffix))
        if suffix:marks.append(marker(*xy,"minimum"))
    return marks


def unique_markers(marks):
    out=[]
    for m in marks:
        if m not in out:out.append(m)
    if len(out)>MAX_MARKERS:refuse("resource_limit")
    return out


def checked_root_number(text):
    # Exact higher polynomial roots carry a checked rational isolating
    # interval. Its finite midpoint is display-only, never the exact answer.
    if text.startswith("RootOf("):
        from app.assistance.higher_polynomial import coordinate,extract_root
        u=finite(coordinate(text));_,_,lo,hi=extract_root(text)
        if not lo<F(str(u))<hi:refuse("resource_limit")
        return u
    return real_number(text)


def claim_values(checked):
    if not checked:return []
    out=[]
    for claim in checked["claims"]:
        if claim["kind"]=="exact_set":
            for r in claim["roots"]:
                try:out.append(checked_root_number(r["value"]))
                except (PlotError,ExactInputError):refuse("unsupported_family")
        elif claim["kind"]=="critical_point":
            out.append(real_number(claim["x"]))
    return out


def bound_label(bound):
    if bound.text is not None:return bound.text
    if bound.root is not None:
        r=bound.root
        if not r.b:return str(r.a)
        return f"{r.a}{'+' if r.b>=0 else ''}{r.b}√({r.d})"
    return f"≈{bound.value:.12g}"


def curve_label(base,var,cell,boundaries,domain,split):
    if not split and cell["min"]==domain[0].value and cell["max"]==domain[1].value:return base
    def edge(value,lower):
        direction=math.inf if lower else -math.inf
        for bound in boundaries:
            if value==bound.value:return bound_label(bound),True
            if value==math.nextafter(bound.value,direction):return bound_label(bound),False
        return f"≈{value:.12g}",False
    a,ac=edge(cell["min"],True);b,bc=edge(cell["max"],False)
    label=f"{base} · {var} ∈ {'[' if ac else '('}{a}, {b}{']' if bc else ')'}"
    # Graph's normal label bound is a contract, rather than truncating a
    # mathematical domain into a false expression or silently hiding it.
    if len(label)>80:refuse("resource_limit")
    return label


def scalar_graph(problem,choice,checked):
    var=problem.variables[0]
    if var not in ("x","y"):refuse("no_relation")
    oracle=Oracle()
    important=claim_values(checked)
    lo,hi,lc,uc,proposed=base_interval(problem.domain,var,important)
    if hi.value-lo.value<MIN_WIDTH:refuse("resource_limit")
    equation=problem.operation in ("solve","solve_and_graph")
    source=lambda side:side.source.strip()
    labels=[f"f({var})"]
    if equation:
        if choice=="two_curves":
            expressions=[source(s) for s in problem.sides];labels=[f"Left side f({var})",f"Right side g({var})"]
        elif choice=="residual":
            expressions=["("+source(problem.sides[0])+")-("+source(problem.sides[1])+")"];labels=[f"Residual f({var}) − g({var})"]
        else:refuse("unsupported_family")
    elif problem.operation=="create_graph":
        expressions=[source(problem.sides[1])]
    elif problem.operation=="differentiate":
        rel=next(c["relation"] for c in checked["claims"] if c["kind"]=="exact_relation")
        # Generated by S3's checked restricted grammar; parse with our normal
        # graph lexer, not a SymPy/string execution interface.
        expressions=[source(problem.sides[0]),rel.split(" = ",1)[1]]
        labels=[f"Original f({var})",f"Derivative f′({var})"]
    else:
        expressions=[source(problem.sides[0])]
    curves=[];marks=[];points=[];dependent=[];exclusions=[];sets=[];stabilized=False
    for i,expr in enumerate(expressions):
        expr=exact_text(expr)
        side=_parse_side(expr,0,(var,),L.GRAPH_MAX_NUMERIC_LITERAL)
        _analyse(side.tree,[])
        cells,breaks,_,discontinuous=partition(side.tree,var,lo,hi,lc,uc,oracle)
        # Derivative must remain inside the original domain (not a simplified
        # expression that magically acquires previously excluded points).
        boundaries=[lo,hi,*breaks,*(b for b,_ in discontinuous)]
        if problem.operation=="differentiate" and i==1:
            original=sets[0][1];boundaries.extend(sets[0][2]);intersections=[]
            for a in original:
                for b in cells:
                    x,y=max(a["min"],b["min"]),min(a["max"],b["max"])
                    if x<y:intersections.append(interval(x,y))
            cells=intersections
            if not cells:refuse("unsupported_domain")
            # An exact finite continuation of the derivative at an inherited
            # excluded point is a private hole marker, never a shared point.
            try:marks.extend(inherited_derivative_holes(sets[0][0],side.tree,var,cells,oracle,lo,hi))
            except FamilyError as error:
                # Non-rational expressions retain the independently proved
                # restrictions without claiming an uncertified finite hole.
                if error.reason not in ("unsupported_family","unsupported_set"):raise
        sets.append((side.tree,cells,boundaries))
        witnesses=scalar_witnesses(side.tree,var,cells,boundaries,important)
        native_expr=stable_scalar(expr,side.tree,var,witnesses)
        if native_expr!=expr:stabilized=True
        rendered_tree=side.tree if native_expr==expr else _parse_side(native_expr,0,(var,),L.GRAPH_MAX_NUMERIC_LITERAL).tree
        # Keep the existing native wire coordinates when they have passed
        # independent exact-reference comparison. This preserves the normal
        # sampling/fit contract down to harmless binary64 rounding, rather
        # than changing every previously verified native fixture.
        display_samples={at[var]:value_at(rendered_tree,at) for at,_ in witnesses}
        expressions[i]=native_expr
        for c in cells:
            curves.append({"expression":native_expr,"label":curve_label(labels[i],var,c,boundaries,(lo,hi),len(cells)>1),
                           "series":i,"restriction":c})
            # Interior probes are numerical display witnesses, not proof of
            # domain or extrema. Avoid using samples adjacent to poles for fit.
            for j in range(1,32):
                u=c["min"]+(c["max"]-c["min"])*j/32
                v=display_samples.get(u)
                if v is not None:dependent.append(v)
            for edge in (c["min"],c["max"]):
                # Closed original declared finite bounds matter to fit;
                # don't add one-ulp positions next to poles/asymptotes.
                if edge in (lo.value,hi.value):
                    v=display_samples.get(edge)
                    if v is not None:dependent.append(v)
            for j in (1,2,3):
                u=c["min"]+(c["max"]-c["min"])*j/4
                v=display_samples.get(u)
                if v is not None and abs(v)<=MAX_COORD:
                    points.append({"series":i,"x":u if var=="x" else v,"y":v if var=="x" else u})
        if not equation and i==0:
            try:marks.extend(poly_features(side.tree,var,cells,oracle,lo,hi,lc,uc))
            except FamilyError as e:
                if e.reason not in ("unsupported_family","unsupported_set"):raise
                marks.extend(trig_features(side.tree,var,cells,oracle,lo,hi,lc,uc))
                marks.extend(simple_features(side.tree,var,cells,oracle,lo,hi,lc,uc))
        for b in [*breaks,*(x for x,fn in discontinuous if fn=="tan")]:
            if lo.value<=b.value<=hi.value and not contains(cells,b.value):
                exclusions.append(f"{var} ≠ {bound_label(b)}")
    if len(curves)>MAX_SEGMENTS or not dependent:refuse("resource_limit")
    if equation:
        claim=checked["claims"][0]
        if claim["set_kind"]=="finite":
            for root in claim["roots"]:
                u=checked_root_number(root["value"])
                if not lo.value<=u<=hi.value:refuse("resource_limit")
                algebraic=root["value"].startswith("RootOf(")
                if choice=="two_curves" or algebraic:
                    left=reference_value_at(problem.sides[0].tree,{var:u});right=reference_value_at(problem.sides[1].tree,{var:u})
                    if left is None or right is None or not math.isclose(left,right,rel_tol=0 if algebraic else 1e-8,abs_tol=1e-8):
                        refuse("precision_loss")
                if choice=="two_curves":v=left;meaning="intersection"
                else:v=0.;meaning="root"
                label=meaning+" (approx. position)" if algebraic else None
                marks.append(marker(u,v,meaning,label) if var=="x" else marker(v,u,meaning,label))
        # Identity is explicitly not a list of finitely many intersections.
        summary="Coincident on the allowed domain; no finite intersection list." if claim["set_kind"]=="all_allowed_reals" else (
            "Two original sides; intersection markers are checked solutions." if choice=="two_curves" else
            "Residual (left − right); its zero markers are checked solutions.")
        if any(root["value"].startswith("RootOf(") for root in claim["roots"]):
            summary+=" Algebraic-root marks show approximate positions from exact isolating intervals."
        exclusions.extend(v.replace(" != "," ≠ ") for v in claim["exclusions"])
    else:
        summary="Explicit function; confirmed axes and domain. Labelled marks are bounded display coordinates, not a complete root or extrema list."
        if problem.operation=="differentiate":summary="Original and checked derivative use the same variable; derivative retains the original domain."
        if problem.operation=="critical_points":
            stationary=next(c for c in checked["claims"] if c["kind"]=="exact_set")
            summary={
                "empty":"No stationary points in the confirmed domain. Included endpoints may be labelled separately.",
                "all_allowed_reals":"Every allowed real value is stationary; there is no finite list of stationary points. Included endpoints are separate.",
                "finite":"Checked stationary points and their classifications; included endpoints are distinct from stationary points.",
            }[stationary["set_kind"]]
            for c in checked["claims"]:
                if c["kind"]!="critical_point":continue
                if c["classification"]=="endpoint" and not c["endpoint_included"]:continue
                u,v=real_number(c["x"]),real_number(c["y"])
                marks.append(marker(u,v,c["classification"]) if var=="x" else marker(v,u,c["classification"]))
    marks=unique_markers(marks)
    if equation and claim["set_kind"]=="finite":
        # A finite float graph may not distinguish extremely close exact
        # roots. Refuse an incomplete marker set rather than draw one zero
        # for two independently certified distinct roots.
        if len(marks)!=len(claim["roots"]) or len({m[var] for m in marks})!=len(claim["roots"]):refuse("precision_loss")
    if stabilized:
        if equation and claim["set_kind"]=="all_allowed_reals":summary="Coincident on the allowed domain; equivalent exact polynomial avoids precision loss. No finite intersection list."
        elif equation:summary=("Two curves; checked intersections." if choice=="two_curves" else "Residual; checked zero markers.")+" Equivalent exact polynomial avoids precision loss; original reading unchanged."
        elif problem.operation=="differentiate":summary="Original and checked derivative retain their domain. Equivalent exact polynomial avoids precision loss; original reading unchanged."
        else:summary="Equivalent exact polynomial avoids precision loss; confirmed axes, domain and original reading unchanged."
    dependent.extend(m["y"] if var=="x" else m["x"] for m in marks)
    # All important declared endpoints and exact markers must fit; unknown
    # extrema are not certified by a sampled view. For unbounded poles the
    # finite window is explicitly a display approximation.
    if any(abs(v)>MAX_COORD for v in dependent):refuse("resource_limit")
    ind_view=padded(lo.value,hi.value)
    dep_view=padded(min(dependent),max(dependent))
    out={"kind":"2d","orientation":("y=f(x)" if var=="x" else "x=f(y)"),
         "expressions":expressions,"domain":interval(lo.value,hi.value),"exclusions":list(dict.fromkeys(exclusions)),
         "curves":curves,"view_x":ind_view if var=="x" else dep_view,"view_y":dep_view if var=="x" else ind_view,
         "markers":marks,"points":points[:18],"summary":summary,"confirmation_required":proposed,
         "transfer_notice":TRANSFER}
    if len(out["exclusions"])>16:refuse("resource_limit")
    # Offer the ordinary intersection construction only when both complete
    # original curves have one identical finite interval and the independent
    # checked set is simple/empty/coincident. Exact labels remain private;
    # the client additionally verifies the numerical construction agrees.
    if equation and choice=="two_curves" and len(curves)==2 and curves[0]["restriction"]==curves[1]["restriction"] and (
        claim["set_kind"]!="finite" or all(r["multiplicity"]==1 for r in claim["roots"])
    ):
        out["intersection_search"]=curves[0]["restriction"]
    return out


def poly2(tree):
    """Independent exact bivariate coefficient oracle for degree <=2."""
    def add(a,b,sign=1):
        out=dict(a)
        for k,v in b.items():out[k]=bounded(out.get(k,F(0))+sign*v)
        return {k:v for k,v in out.items() if v}
    def mul(a,b):
        out={}
        for (i,j),x in a.items():
            for (k,l),y in b.items():
                m=(i+k,j+l)
                if sum(m)>2:raise FamilyError()
                out[m]=bounded(out.get(m,F(0))+x*y)
        return {k:v for k,v in out.items() if v}
    def visit(n):
        k=n[0]
        if k=="num":return {(0,0):n[1]}
        if k=="var":return {(1,0) if n[1]=="x" else (0,1):F(1)}
        if k=="neg":return {p:-v for p,v in visit(n[1]).items()}
        if k=="bin":
            op,left,right=n[1:4];a,b=visit(left),visit(right)
            if op in ("+","-"):return add(a,b,-1 if op=="-" else 1)
            if op=="*":return mul(a,b)
            if op=="/" and set(b)=={(0,0)} and b[(0,0)]:return {p:bounded(v/b[(0,0)]) for p,v in a.items()}
            if op=="^" and set(b)<= {(0,0)}:
                exponent=b.get((0,0),F(0))
                if set(a)<= {(0,0)} and exponent.denominator==1 and abs(exponent)<=MAX_POWER:
                    base=a.get((0,0),F(0))
                    if not base and exponent<=0:raise FamilyError("undefined")
                    value=bounded(base**int(exponent))
                    return {(0,0):value} if value else {}
                if exponent in (1,2):return mul(a,a) if exponent==2 else a
        raise FamilyError()
    return visit(tree)


def quadratic_extrema(p,xlo,xhi,ylo,yhi):
    a,b,c,d,e,f=(p.get(k,F(0)) for k in ((2,0),(1,1),(0,2),(1,0),(0,1),(0,0)))
    val=lambda x,y:bounded(a*x*x+b*x*y+c*y*y+d*x+e*y+f)
    candidates={(x,y) for x in (xlo,xhi) for y in (ylo,yhi)}
    for x in (xlo,xhi):
        if c:
            y=-(b*x+e)/(2*c)
            if ylo<=y<=yhi:candidates.add((x,y))
    for y in (ylo,yhi):
        if a:
            x=-(b*y+d)/(2*a)
            if xlo<=x<=xhi:candidates.add((x,y))
    determinant=4*a*c-b*b
    stationary=None
    if determinant:
        x=(b*e-2*c*d)/determinant;y=(b*d-2*a*e)/determinant
        if xlo<=x<=xhi and ylo<=y<=yhi:candidates.add((x,y));stationary=(x,y)
    values=[(x,y,val(x,y)) for x,y in candidates]
    low=min(v[2] for v in values);high=max(v[2] for v in values)
    marks=[]
    if stationary:
        x,y=stationary;z=val(x,y)
        if determinant>0 and xlo<x<xhi and ylo<y<yhi:
            meaning="minimum" if a>0 else "maximum"
            marks.append(marker(float(x),float(y),meaning,z=float(z),transfer="scene_point"))
    return low,high,marks


def stable_surface(expr,tree,witnesses):
    if witnesses_match(tree,witnesses):return expr
    # The existing exact bivariate coefficient oracle accepts only bounded
    # total degree <=2 polynomials (including constant divisions). It
    # cannot erase a variable guard. Preserve the full established rectangle.
    try:
        coefficients=poly2(tree);terms=[]
        for (i,j),c in sorted(coefficients.items(),key=lambda item:(sum(item[0]),item[0]),reverse=True):
            factors=[v if p==1 else f"{v}^{p}" for v,p in (("x",i),("y",j)) if p]
            factor="*".join(factors);magnitude=abs(c)
            sign="-" if c<0 else "+" if terms else ""
            terms.append(sign+(polynomial_literal(magnitude) if not factor else factor if magnitude==1 else polynomial_literal(magnitude)+"*"+factor))
        stable=exact_text("".join(terms) or "0")
        candidate=_parse_side(stable,0,("x","y"),L.GRAPH_MAX_NUMERIC_LITERAL).tree
        _analyse(candidate,[])
        if poly2(candidate)!=coefficients or not witnesses_match(candidate,witnesses):refuse("precision_loss")
        return stable
    except (FamilyError,ExactInputError):refuse("precision_loss")


def surface_box(node,x,y):
    """Conservative interval range over the full rectangle; ordinary sampled
    geometry is not used as proof of continuity. Return None when a guard
    cannot be established for every point; refuse the 3D surface rather than
    silently bridge an undefined part of its rectangular domain.
    """
    k=node[0]
    if k=="num":
        a=float(node[1]);exact=F.from_float(a)
        return (math.nextafter(a,-math.inf) if exact>node[1] else a,
                math.nextafter(a,math.inf) if exact<node[1] else a)
    if k=="const":a=PI if node[1]=="pi" else math.e;return (math.nextafter(a,-math.inf),math.nextafter(a,math.inf))
    if k=="var":return x if node[1]=="x" else y
    if k=="neg":
        a,b=surface_box(node[1],x,y);return -b,-a
    if k=="bin":
        op,a,b=node[1:4]
        al,ah=surface_box(a,x,y);bl,bh=surface_box(b,x,y)
        if op=="+":z=(al+bl,ah+bh)
        elif op=="-":z=(al-bh,ah-bl)
        elif op=="*":
            v=[al*bl,al*bh,ah*bl,ah*bh];z=(min(v),max(v))
        elif op=="/":
            if bl<=0<=bh:refuse("unsupported_domain")
            v=[al/bl,al/bh,ah/bl,ah/bh];z=(min(v),max(v))
        elif op=="^":
            exponent=_analyse(b,[]).constant
            if exponent is None:refuse("unsupported_domain")
            power=float(exponent)
            if exponent.denominator!=1 and (al<0 or al==0 and power<0):refuse("unsupported_domain")
            if exponent.denominator==1 and power<=0 and al<=0<=ah:refuse("unsupported_domain")
            v=[math.pow(al,power),math.pow(ah,power)]
            if exponent.denominator==1 and int(exponent)>0 and int(exponent)%2==0 and al<=0<=ah:v.append(0.)
            z=(min(v),max(v))
        else:refuse("unsupported_family")
    elif k=="call":
        fn,arg=node[1:3];lo,hi=surface_box(arg,x,y)
        if fn in ("sin","cos"):return (-1.,1.)
        if fn=="tan":
            # A whole rectangle may only use one continuous tan branch.
            if math.floor(lo/PI+.5)!=math.floor(hi/PI+.5) or abs(math.cos(lo))<1e-10 or abs(math.cos(hi))<1e-10:refuse("unsupported_domain")
            z=(math.tan(lo),math.tan(hi))
        elif fn=="abs":z=(0. if lo<=0<=hi else min(abs(lo),abs(hi)),max(abs(lo),abs(hi)))
        elif fn=="sqrt":
            if lo<0:refuse("unsupported_domain")
            z=(math.sqrt(lo),math.sqrt(hi))
        elif fn in ("ln","log"):
            if lo<=0:refuse("unsupported_domain")
            f=math.log if fn=="ln" else math.log10;z=(f(lo),f(hi))
        elif fn in ("asin","acos"):
            if lo < -1 or hi>1:refuse("unsupported_domain")
            z=(math.asin(lo),math.asin(hi)) if fn=="asin" else (math.acos(hi),math.acos(lo))
        elif fn=="atan":z=(math.atan(lo),math.atan(hi))
        elif fn=="exp":z=(math.exp(lo),math.exp(hi))
        elif fn in ("floor","ceil"):
            f=math.floor if fn=="floor" else math.ceil
            # Scene3D grid has no step partition support. Refuse jumping
            # surfaces instead of drawing a false connected mesh.
            if f(lo)!=f(hi):refuse("unsupported_domain")
            z=(float(f(lo)),float(f(hi)))
        else:refuse("unsupported_family")
    else:refuse("unsupported_family")
    if not all(math.isfinite(v) for v in z):refuse("resource_limit")
    return math.nextafter(z[0],-math.inf) if z[0] else 0.,math.nextafter(z[1],math.inf) if z[1] else 0.


def surface_graph(problem):
    if problem.domain["kind"] not in ("reals","rectangle"):refuse("unsupported_domain")
    x1,x2,xc,xd,xp=base_interval(problem.domain,"x")
    y1,y2,yc,yd,yp=base_interval(problem.domain,"y")
    if not (xc and xd and yc and yd):refuse("unsupported_domain")
    expr=exact_text(problem.sides[1].source.strip());tree=problem.sides[1].tree
    # Establish full rectangular real domain before building a connected
    # surface, never infer it from a grid of successful evaluations.
    try:
        enclosure=surface_box(tree,(x1.value,x2.value),(y1.value,y2.value))
    except (ValueError,OverflowError,ZeroDivisionError):refuse("unsupported_domain")
    marks=[];points=[];values=[]
    try:
        if any(b.root is None or b.root.b for b in (x1,x2,y1,y2)):raise FamilyError()
        coeff=poly2(tree)
        low,high,marks=quadratic_extrema(coeff,x1.root.a,x2.root.a,y1.root.a,y2.root.a);values.extend((float(low),float(high)))
    except FamilyError as e:
        if e.reason!="unsupported_family":raise
        values.extend(enclosure)
    positions=[{"x":x1.value+(x2.value-x1.value)*i/8,"y":y1.value+(y2.value-y1.value)*j/8} for i in range(9) for j in range(9)]
    positions.extend({"x":m["x"],"y":m["y"]} for m in marks)
    witnesses=witness_values(tree,positions)
    native_expr=stable_surface(expr,tree,witnesses)
    rendered_tree=tree if native_expr==expr else _parse_side(native_expr,0,("x","y"),L.GRAPH_MAX_NUMERIC_LITERAL).tree
    display_samples={(at["x"],at["y"]):value_at(rendered_tree,at) for at,_ in witnesses}
    for i in range(9):
        for j in range(9):
            x=x1.value+(x2.value-x1.value)*i/8;y=y1.value+(y2.value-y1.value)*j/8
            z=display_samples[(x,y)]
            if z is None:refuse("unsupported_domain")
            values.append(finite(z))
            if i in (0,4,8) and j in (0,4,8):points.append({"series":0,"x":x,"y":y,"z":z})
    summary="Explicit height surface; finite viewing box and independently established points in numerical display coordinates."
    if native_expr!=expr:summary="Equivalent exact height polynomial avoids precision loss. Confirmed axes and rectangle; original reading unchanged."
    return {"kind":"3d","orientation":"z=f(x,y)","expression":native_expr,"x_domain":interval(x1.value,x2.value),"y_domain":interval(y1.value,y2.value),
            "exclusions":[],"view_x":padded(x1.value,x2.value),"view_y":padded(y1.value,y2.value),"view_z":padded(min(values),max(values)),
            "markers":marks,"points":points,"summary":summary,
            "confirmation_required":xp or yp,"transfer_notice":TRANSFER}


def backend_spec(plot):
    """Trusted ordinary spec projection for the server validator; no storage or
    server-authored revision metadata.  Frontend uses its ordinary factories
    for its new preview/spec IDs and the same deterministic style/geometry.
    """
    def ident(prefix):return prefix+str(uuid4())
    if plot["kind"]=="2d":
        def curve(c):
            return {"id":"cur_"+uuid4().hex[:8],"expression":c["expression"],"label":c["label"],
                    "independentVariable":"x" if plot["orientation"]=="y=f(x)" else "y",
                    "restriction":c["restriction"],"visible":True,"style":{"color":COLORS[c["series"]],"width":2,"dash":"solid"}}
        curves=[curve(c) for c in plot["curves"]]
        search=plot.get("intersection_search")
        constructions=[] if search is None else [{"id":"con_"+uuid4().hex[:8],"kind":"intersections","curveId":curves[0]["id"],
            "compareCurveId":curves[1]["id"],"from":search["min"],"to":search["max"],"visible":True}]
        return {"id":ident("grf_"),"schemaVersion":1,"kind":"cartesian-function-2d","definition":{
            "independentVariable":"x","domain":plot["domain"],"yRange":None,"parameters":[],"curves":curves,"constructions":constructions},
            "placement":{"x":232,"y":96,"width":480,"height":360,"zIndex":10},
            "view":{"xMin":plot["view_x"]["min"],"xMax":plot["view_x"]["max"],"yMin":plot["view_y"]["min"],"yMax":plot["view_y"]["max"],
                    "showAxes":True,"showGrid":True,"showAxisLabels":True,"showLegend":True,"lockAspect":False,"rangeMode":"fixed"}}
    ranges={axis:plot["view_"+axis] for axis in ("x","y","z")}
    midpoint=lambda r:(r["min"]+r["max"])/2
    center=[midpoint(ranges[a]) for a in ("x","y","z")]
    span=max(r["max"]-r["min"] for r in ranges.values())
    dist=max(span*2.5,1e-5)
    horizontal=max(ranges["x"]["max"]-ranges["x"]["min"],ranges["y"]["max"]-ranges["y"]["min"])
    elevation=(-1 if any(m["meaning"]=="minimum" and m["transfer"]=="scene_point" for m in plot["markers"]) else 1)*math.atan(max(.65,(ranges["z"]["max"]-ranges["z"]["min"])/horizontal))
    lateral=math.cos(elevation)/math.sqrt(2)
    camera={"position":[center[0]+dist*lateral,center[1]-dist*lateral,center[2]+dist*math.sin(elevation)],"target":center,
            "up":[0,0,1],"projection":"perspective","fov":45}
    objects=[{"id":"obj_surface_1","kind":"surface","expression":plot["expression"],"domain":{"x":plot["x_domain"],"y":plot["y_domain"]},
              "resolution":65,"visible":True,"style":{"color":COLORS[0],
                  "opacity":1,
                  "wireframe":False}}]
    for i,m in enumerate(plot["markers"]):
        if m["transfer"]=="scene_point":
            objects.append({"id":f"obj_point_{i+1}","kind":"point","x":str(m["x"]),"y":str(m["y"]),"z":str(m["z"]),
                            "label":m["label"],"visible":True,"style":{"color":"#ffea00","opacity":1,"wireframe":False}})
    title="z = "+" ".join(plot["expression"].split())
    if len(title)>80:title="3D height function"
    return {"id":ident("scn_"),"schemaVersion":1,"kind":"scene-3d","title":title,"definition":{"range":ranges,"parameters":[],"objects":objects,
        "camera":camera,"axes":{"show":True,"grid":True,"labels":True,"ticks":True},"slices":[],"rangeMode":"fixed"},
        "placement":{"x":232,"y":96,"width":520,"height":420,"zIndex":10}}


def verify_native(plot,spec):
    from app.graphs.validate import validate_graph_spec
    from app.graph3d.validate import validate_scene_spec
    from app.graphs.parser import parse_expression
    from app.graph3d.evaluate import evaluate as ordinary_eval, Budget
    errs=validate_graph_spec(spec) if plot["kind"]=="2d" else validate_scene_spec(spec)
    if errs:refuse("native_validation")
    axes=("x","y") if plot["kind"]=="2d" else ("x","y","z")
    if any(not all(plot["view_"+a]["min"]<=p[a]<=plot["view_"+a]["max"] for a in axes)
           for p in [*plot["points"],*plot["markers"]]):refuse("precision_loss")
    # Check the actual native definition, not another evaluation of the
    # proposal's source. Domain proof/checked claims originate in the
    # original-tree analysis; these witnesses can disprove a render.
    if plot["kind"]=="2d":
        var="x" if plot["orientation"]=="y=f(x)" else "y"
        other="y" if var=="x" else "x"
        native=spec["definition"]["curves"]
        if len(native)!=len(plot["curves"]):refuse("native_validation")
        series=[]
        for c,actual in zip(plot["curves"],native):
            if (actual["expression"]!=c["expression"] or actual["restriction"]!=c["restriction"] or actual.get("independentVariable","x")!=var
                or c["expression"]!=plot["expressions"][c["series"]]):refuse("native_validation")
            ast=parse_expression(actual["expression"],(),variables=(var,)).ast
            series.append((c["series"],c["restriction"],ast))
        def available(u,index=None):
            return [(i,ast) for i,restriction,ast in series if (index is None or i==index) and restriction["min"]<=u<=restriction["max"]]
        for i,r,_ in series:
            if not any(pt["series"]==i and r["min"]<pt[var]<r["max"] for pt in plot["points"]):refuse("precision_loss")
        for pt in plot["points"]:
            available_curves=available(pt[var],pt["series"])
            if not available_curves or any(not precision_close(ordinary_eval(ast,{var:pt[var]},budget=Budget(512)),pt[other]) for _,ast in available_curves):
                refuse("precision_loss")
        for m in plot["markers"]:
            if not plot["domain"]["min"]<=m[var]<=plot["domain"]["max"]:refuse("precision_loss")
            native_curves=available(m[var])
            if m["meaning"]=="hole":
                # A hole is an independently proved absent point, never an
                # instruction to evaluate its undefined expression.
                if len({i for i,_ in native_curves})==len(plot["expressions"]):refuse("precision_loss")
                continue
            matches={i for i,ast in native_curves if precision_close(ordinary_eval(ast,{var:m[var]},budget=Budget(512)),m[other])}
            if m["meaning"]=="root" and m[other]!=0:refuse("precision_loss")
            if m["meaning"]=="intersection":
                if matches!={0,1}:refuse("precision_loss")
            elif not matches:refuse("precision_loss")
    else:
        objects=spec["definition"]["objects"]
        if not objects or objects[0]["kind"]!="surface" or objects[0]["expression"]!=plot["expression"] or objects[0]["domain"]!={"x":plot["x_domain"],"y":plot["y_domain"]}:refuse("native_validation")
        ast=parse_expression(objects[0]["expression"],(),variables=("x","y")).ast
        for pt in [*plot["points"],*plot["markers"]]:
            if not all(plot[a+"_domain"]["min"]<=pt[a]<=plot[a+"_domain"]["max"] for a in ("x","y")):refuse("precision_loss")
            result=ordinary_eval(ast,{"x":pt["x"],"y":pt["y"]},budget=Budget(512))
            if not precision_close(result,pt["z"]):refuse("precision_loss")
        scene_marks=[m for m in plot["markers"] if m["transfer"]=="scene_point"]
        if len(objects)!=1+len(scene_marks):refuse("native_validation")
        for actual,m in zip(objects[1:],scene_marks):
            if actual["kind"]!="point":refuse("native_validation")
            for a in ("x","y","z"):
                coordinate=ordinary_eval(parse_expression(actual[a],(),variables=()).ast,budget=Budget(512))
                if not precision_close(coordinate,m[a]):refuse("precision_loss")


def build_plot(problem:Problem,*,choice="residual",units=(),checked=None):
    try:
        if not problem.variables:return {"status":"no_suitable_graph","reason":"no_relation"}
        if choice not in ("residual","two_curves") or choice=="two_curves" and problem.operation not in ("solve","solve_and_graph"):
            refuse("unsupported_family")
        if any(u["unit"].strip().lower() in ("degree","degrees","deg","°") for u in units):
            refuse("unsupported_domain")
        if problem.operation!="create_graph":
            checked=checked if checked is not None else check(problem,units=units)
            if checked.get("status")!="checked":refuse("unsupported_family")
        plot=surface_graph(problem) if problem.operation=="create_graph" and problem.variables==("x","y") else scalar_graph(problem,choice,checked)
        spec=backend_spec(plot);verify_native(plot,spec)
        return {"status":"plotted","plot":plot}
    except PlotError as e:
        return {"status":"no_suitable_graph","reason":e.args[0]}
    except FamilyError as e:
        reason=e.reason if e.reason in ("resource_limit","conflicting_checks","unsupported_family") else "unsupported_domain"
        return {"status":"no_suitable_graph","reason":reason}
    except ExactInputError:
        return {"status":"no_suitable_graph","reason":"unsupported_family"}
