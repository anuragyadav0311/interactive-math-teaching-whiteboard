"""S3 selected mathematical families: independent exact checks, not inference.

Worker-only trusted code. Fraction coefficient/polynomial and quadratic-field
oracles establish identities/root completeness/substitution independently of
SymPy. The engine supplies an additional candidate to compare, not authority.
"""
from __future__ import annotations
from fractions import Fraction as F

from app.assistance.exact import _parse_side, _analyse, Problem, ExactInputError
from app.assistance.rational import Oracle, Surd, Roots, FamilyError, ZERO, ONE, real_roots
from app.assistance.symbolic import expressions

CHECKER_VERSION="inkplot-exact-checker-s3-v2"
FRAC="inkplot-fraction-polynomial-v1"
SYMPY="sympy-1.14.0"


def receipt(check_type,engine):return {"check_type":check_type,"engine_version":engine}


def _rat(sp,value):return sp.Rational(value.numerator,value.denominator)


def _poly(sp,p,x):
    return sp.Add(*(sp.Mul(_rat(sp,c),sp.Pow(x,sp.Integer(i))) if i else _rat(sp,c)
                    for i,c in enumerate(p) if c))


def _root_expr(sp,r):
    return _rat(sp,r.a)+(_rat(sp,r.b)*sp.sqrt(_rat(sp,r.d)) if r.b else sp.S.Zero)


def _text(value):
    s=str(value).replace("**","^")
    if len(s)>512:raise FamilyError("resource_limit")
    return s


def _equal(sp,a,b):
    # Exact symbolic identity only on already constructed trusted objects.
    # No numeric sampling, rounded comparisons or user-string sympification.
    return sp.simplify(a-b)==0


def _domain(problem):
    if problem.domain["kind"]=="reals":return None
    if problem.domain["kind"]=="halfline":
        bound=_analyse(_parse_side(problem.domain["bound"],0,()).tree,[]).constant
        if bound is None:raise FamilyError("domain_not_established")
        closed=problem.domain["closed"]
        return (bound,None,closed,False) if problem.domain["side"]=="lower" else (None,bound,False,closed)
    if problem.domain["kind"]!="interval":raise FamilyError("unsupported_family")
    out=[]
    for key in ("lower","upper"):
        side=_parse_side(problem.domain[key],0,())
        cost=_analyse(side.tree,[])
        if cost.constant is None:raise FamilyError("domain_not_established")
        out.append(cost.constant)
    return out[0],out[1],problem.domain["lower_closed"],problem.domain["upper_closed"]


def _within(root,domain,interior=False):
    if domain is None:return True
    lo,hi,lc,uc=domain
    l=(root-Surd(lo)).sign() if lo is not None else 1
    u=(root-Surd(hi)).sign() if hi is not None else -1
    return (l>0 or (not interior and lc and l==0)) and (u<0 or (not interior and uc and u==0))


def _guard_ok(oracle,guards,root):
    return all(oracle.evaluate(p,root).sign()!=0 for p in guards)


def _wire_poly(sp,oracle,expr,x):
    try:
        p=sp.Poly(expr,x,domain=sp.QQ)
        return oracle.poly(F(int(c.p),int(c.q)) for c in reversed(p.all_coeffs()))
    except (sp.PolynomialError,TypeError,ValueError,AttributeError):
        raise FamilyError("conflicting_checks") from None


def _identity(sp,oracle,form,actual,x):
    # Compare rational coefficient arrays by exact cross multiplication. The
    # independent form was built/reduced from unsimplified input and guards
    # travel separately, even when the engine canceled a denominator.
    n,d=sp.fraction(sp.cancel(actual))
    a,b=_wire_poly(sp,oracle,n,x),_wire_poly(sp,oracle,d,x)
    if oracle.mul(form.n,b)!=oracle.mul(a,form.d):raise FamilyError("conflicting_checks")


def _exclusions(sp,oracle,guards,x):
    out=[]
    for p in oracle.normalize_guards(guards):
        if len(p)<=3:
            roots=real_roots(p)
            for root,_ in roots.members:
                out.append(_text(x)+" != "+_text(_root_expr(sp,root)))
        else:out.append(_text(_poly(sp,p,x))+" != 0")
    out=list(dict.fromkeys(out))
    if len(out)>16:raise FamilyError("resource_limit")
    return out


def _interior_conditions(domain,x):
    if domain is None:return []
    lo,hi,_,_=domain
    if lo is None:return [f"{_text(x)} < {_text(hi)}"]
    if hi is None:return [f"{_text(x)} > {_text(lo)}"]
    return [f"{_text(lo)} < {_text(x)} < {_text(hi)}"]


def _root_check(sp,oracle,polynomial,x):
    expected=real_roots(polynomial)
    p=_poly(sp,polynomial,x)
    candidate=sp.solveset(p,x,domain=sp.S.Reals)
    if expected.kind=="all_allowed_reals":
        if candidate!=sp.S.Reals:raise FamilyError("conflicting_checks")
    elif expected.kind=="empty":
        if candidate!=sp.S.EmptySet:raise FamilyError("conflicting_checks")
    else:
        if not isinstance(candidate,sp.FiniteSet):
            raise FamilyError("unsupported_set")
        if len(candidate)!=len(expected.members):raise FamilyError("conflicting_checks")
        engine_roots=sp.roots(p,x)
        # Negative discriminants were treated separately; for real-only finite
        # roots every algebraic root of this degree-one/two polynomial is real.
        if len(engine_roots)!=len(expected.members):raise FamilyError("conflicting_checks")
        for root,multiplicity in expected.members:
            actual=_root_expr(sp,root)
            if sum(_equal(sp,c,actual) for c in candidate)!=1:raise FamilyError("conflicting_checks")
            matching=[m for c,m in engine_roots.items() if _equal(sp,c,actual)]
            if matching!=[multiplicity] or oracle.evaluate(polynomial,root).sign()!=0:
                raise FamilyError("conflicting_checks")
            if expected.degree==2 and (oracle.evaluate(oracle.derivative(polynomial),root).sign()==0)!=(multiplicity==2):
                raise FamilyError("conflicting_checks")
    return expected


def _claim(kind,check_type,exclusions=(),conditions=(),**kwargs):
    return {"kind":kind,"check_type":check_type,"exclusions":list(exclusions),"conditions":list(conditions),**kwargs}


def _set_claim(sp,kind,members,exclusions=(),conditions=()):
    return _claim("exact_set","completeness",exclusions,conditions,
                  set_kind=kind,roots=[{"value":_text(_root_expr(sp,r)),"multiplicity":m} for r,m in members])


def _step(before,after,explanation,claim_index=0):
    if not (before and after and len(before)<=512 and len(after)<=512 and len(explanation)<=160):
        return None
    return {"before":before,"after":after,"explanation":explanation,"claim_index":claim_index}


def _checked(claims,checks,steps=()):
    return {"status":"checked","claims":claims,"checks":checks,"steps":[step for step in steps if step is not None]}


def _solve(problem,sp,symbols,values,oracle):
    variable=problem.variables[0];x=symbols[variable]
    a,b=(oracle.form(s.tree,variable) for s in problem.sides)
    if a.d!=ONE or b.d!=ONE:raise FamilyError("unsupported_family")
    _identity(sp,oracle,a,values[0],x);_identity(sp,oracle,b,values[1],x)
    residual=oracle.sub(a.n,b.n)
    if len(residual) in (4,5):
        # New higher-degree family is intentionally polynomial-only. Original
        # variable denominator/domain holes require a separate proof family.
        if a.guards or b.guards:raise FamilyError("unsupported_family")
        from app.assistance.higher_polynomial import solve_higher
        members,total,total_multiplicity=solve_higher(problem,sp,x,oracle,residual,values,_domain(problem))
        claim=_claim("exact_set","completeness",set_kind="finite" if members else "empty",roots=members)
        checks=[receipt("completeness",FRAC+"/square-free-Sturm-isolation"),
                receipt("completeness",SYMPY+"/exact-real-algebraic-roots"),
                receipt("domain",FRAC+"/exact-domain")]
        if members:
            checks.extend((receipt("substitution",FRAC+"/original-polynomial-identity-Sturm"),
                           receipt("substitution",SYMPY+"/exact-factor-remainder")))
        p=_text(_poly(sp,residual,x))+" = 0"
        steps=[_step(problem.original,p,"Reduce the two original polynomial sides by exact rational coefficients."),
               _step(p,f"{total} distinct real root(s); total multiplicity {total_multiplicity}",
                     "Square-free factorization and Sturm sign variations prove the total before domain restrictions.")]
        for member in members:
            steps.append(_step(p,member["value"],f"Unique exact root, multiplicity {member['multiplicity']}; the independent symbolic polynomial check agrees."))
        if not members:steps.append(_step(p,"empty allowed real solution set","The complete exact real root count and original domain exclude all solutions."))
        return _checked([claim],[checks],steps)
    expected=_root_check(sp,oracle,residual,x)
    guards=oracle.normalize_guards((*a.guards,*b.guards));domain=_domain(problem)
    members=[]
    for root,m in expected.members:
        if not _within(root,domain):continue
        if not _guard_ok(oracle,guards,root):
            # Check that a canceled denominator truly is undefined in the
            # original expression, not an arbitrary exclusion.
            try:
                oracle.original_at(problem.sides[0].tree,variable,root)
                oracle.original_at(problem.sides[1].tree,variable,root)
            except FamilyError as error:
                if error.reason!="undefined":raise
            else:raise FamilyError("conflicting_checks")
            continue
        left,right=(oracle.original_at(s.tree,variable,root) for s in problem.sides)
        if (left-right).sign()!=0:raise FamilyError("conflicting_checks")
        candidate=_root_expr(sp,root)
        if not _equal(sp,values[0].subs(x,candidate),values[1].subs(x,candidate)):
            raise FamilyError("conflicting_checks")
        members.append((root,m))
    kind=expected.kind if expected.kind!="finite" or members else "empty"
    claim=_set_claim(sp,kind,members,_exclusions(sp,oracle,guards,x))
    checks=[receipt("completeness",FRAC),receipt("completeness",SYMPY+"/real-solveset-roots")]
    if members:checks.extend((receipt("substitution",FRAC+"/original-tree"),receipt("substitution",SYMPY+"/exact-substitution")))
    checks.append(receipt("domain",FRAC+"/exact-domain"))
    p=_text(_poly(sp,residual,x))+" = 0"
    steps=[_step(problem.original,p,"Reduce both sides by exact rational coefficients on the original allowed domain.")]
    if expected.discriminant is not None:
        count=len(expected.members)
        expl=f"The exact discriminant gives {count} distinct real root(s) before restrictions."
        steps.append(_step(p,"D = "+_text(expected.discriminant),expl))
    if expected.kind=="all_allowed_reals":
        steps.append(_step(p,"0 = 0","Identity on every allowed real value; original exclusions still apply."))
    elif members:
        values_text=", ".join(r["value"] for r in claim["roots"])
        steps.append(_step(p,f"{variable} in {{{values_text}}}","Substitution in both original sides and domain filtering confirmed the complete allowed set."))
    else:
        steps.append(_step(p,"empty real solution set","The independent degree/root count and original domain leave no allowed root."))
    return _checked([claim],[checks],steps)


def _has_sqrt(node):
    if node[0]=="call":return node[1]=="sqrt" or _has_sqrt(node[2])
    if node[0]=="neg":return _has_sqrt(node[1])
    if node[0]=="bin":return _has_sqrt(node[2]) or _has_sqrt(node[3])
    return False


def _rational(problem,sp,symbols,values,oracle):
    variable=problem.variables[0] if problem.variables else None
    if problem.operation=="evaluate" and variable is None and _has_sqrt(problem.sides[0].tree):
        # Only constant exact evaluation. No change to the rational-form
        # grammar for solve/simplify, variable-domain radicals or root finding.
        # Original-tree Fraction arithmetic guards every operation (including
        # zero division, 0^0 and negative square roots) before checking the
        # independently constructed symbolic expression.
        value=oracle.original_at(problem.sides[0].tree,None,Surd(F(0)))
        if value.b:raise FamilyError("unsupported_family")
        expected=_root_expr(sp,value)
        if not _equal(sp,values[0],expected):raise FamilyError("conflicting_checks")
        claim=_claim("exact_value","substitution",value=_text(expected))
        return _checked([claim],[[receipt("substitution",FRAC+"/original-tree-perfect-rational-sqrt"),
                                  receipt("substitution",SYMPY+"/exact-substitution"),
                                  receipt("domain",FRAC+"/exact-nonnegative-square-and-zero-guards")]],
                        [_step(problem.original,_text(expected),"Every radical is a nonnegative rational perfect square; exact rational arithmetic and independent symbolic evaluation agree.")])

    # A trusted dummy symbol only for constant polynomial coefficient work.
    x=symbols[variable] if variable is not None else sp.Symbol("x",real=True)
    form=oracle.form(problem.sides[0].tree,variable)
    _identity(sp,oracle,form,values[0],x)
    guards=_exclusions(sp,oracle,form.guards,x)
    if problem.operation=="evaluate":
        root=Surd(problem.point_value if problem.point_value is not None else F(0))
        if not _within(root,_domain(problem)) or not _guard_ok(oracle,form.guards,root):
            raise FamilyError("undefined")
        value=oracle.original_at(problem.sides[0].tree,variable,root)
        if value.b:raise FamilyError("unsupported_family")
        expected=_root_expr(sp,value)
        actual=values[0].subs(x,_root_expr(sp,root)) if variable else values[0]
        if not _equal(sp,actual,expected):raise FamilyError("conflicting_checks")
        claim=_claim("exact_value","substitution",guards,value=_text(expected))
        return _checked([claim],[[receipt("substitution",FRAC+"/original-tree"),receipt("substitution",SYMPY+"/exact-substitution"),
                                  receipt("domain",FRAC+"/exact-domain")]],
                        [_step(problem.original,_text(expected),"Substitute the confirmed exact point, if any, into the original allowed expression using exact rational arithmetic.")])
    if variable is None:
        value=sp.cancel(_poly(sp,form.n,x)/_poly(sp,form.d,x))
        claim=_claim("exact_value","identity",guards,value=_text(value))
        return _checked([claim],[[receipt("identity",FRAC+"/cross-products"),receipt("identity",SYMPY+"/rational-cancel")]],
                        [_step(problem.original,_text(value),"The reduced value has identical exact rational coefficients.")])
    if len(problem.variables)!=1:raise FamilyError("unsupported_family")
    result=sp.cancel(_poly(sp,form.n,x)/_poly(sp,form.d,x))
    claim=_claim("exact_relation","identity",guards,relation=f"f({variable}) = {_text(result)}")
    return _checked([claim],[[receipt("identity",FRAC+"/cross-products"),receipt("identity",SYMPY+"/rational-cancel"),
                              receipt("domain",FRAC+"/original-denominator-conditions")]],
                    [_step(problem.original,_text(result),"Exact cross multiplication verifies the reduction; original denominator exclusions are retained.")])


def _positive_everywhere(p):
    return len(p)==1 and p[0]>0 or (len(p)==3 and p[2]>0 and p[1]**2-4*p[2]*p[0]<0)


def _witness(oracle,positive,guards,domain):
    # The formula is an exact conditional identity, NOT certified by samples.
    # A rational witness only establishes that the stated domain is nonempty.
    trial={F(n) for n in range(-3,4)} | {F(1,2),F(-1,2)}
    if domain is not None:
        lo,hi,_,_=domain
        if lo is None:
            trial.update(hi-F(2**k) for k in range(8))
            trial.update(hi-F(1,2**k) for k in range(2,17))
        elif hi is None:
            trial.update(lo+F(2**k) for k in range(8))
            trial.update(lo+F(1,2**k) for k in range(2,17))
        else:
            trial.add((lo+hi)/2)
            for k in range(2,17):
                width=(hi-lo)/2**k
                trial.update((lo+width,hi-width))
    for p in positive:
        if len(p)==3:trial.add(-p[1]/(2*p[2]))
        if len(p)>1:
            b=1+max(abs(c/p[-1]) for c in p[:-1])
            trial.update((b,-b))
    for point in sorted(trial):
        root=Surd(point)
        if _within(root,domain,interior=True) and _guard_ok(oracle,guards,root) and all(oracle.evaluate(p,root).sign()>0 for p in positive):
            return True
    # An exact witness search failing is not proof that the domain is empty.
    return False


def _trig(node):
    if node[0]=="call":return node[1] in ("sin","cos","tan","asin","acos","atan") or _trig(node[2])
    if node[0]=="neg":return _trig(node[1])
    if node[0]=="bin":return _trig(node[2]) or _trig(node[3])
    return False


def _differentiate(problem,sp,symbols,values,oracle):
    x=symbols[problem.variables[0]];variable=problem.variables[0];positive=[];guards=[];uses_quotient=False
    def derive(node):
        nonlocal uses_quotient
        try:form=oracle.form(node,variable)
        except FamilyError as e:
            if e.reason!="unsupported_family":raise
        else:
            guards.extend(form.guards)
            if form.d==ONE:
                return _poly(sp,form.n,x),_poly(sp,oracle.derivative(form.n),x)
            # Independent exact quotient rule in bounded Fraction coefficient
            # arrays, not a call to the symbolic derivative. Guard the ORIGINAL
            # denominators even when a rational expression cancels a hole.
            uses_quotient=True
            n,d=form.n,form.d
            num=oracle.sub(oracle.mul(oracle.derivative(n),d),oracle.mul(n,oracle.derivative(d)))
            den=oracle.mul(d,d)
            derivative=oracle.reduced(num,den,form.guards)
            return _poly(sp,n,x)/_poly(sp,d,x),_poly(sp,derivative.n,x)/_poly(sp,derivative.d,x)
        kind=node[0]
        if kind=="neg":
            a,da=derive(node[1]);return -a,-da
        if kind=="bin" and node[1] in ("+","-","*"):
            a,da=derive(node[2]);b,db=derive(node[3])
            if node[1]=="+":return a+b,da+db
            if node[1]=="-":return a-b,da-db
            return a*b,da*b+a*db
        if kind=="call" and node[1] in ("sin","cos","exp","ln","sqrt"):
            fn=node[1];g=oracle.form(node[2],variable)
            if g.d!=ONE:raise FamilyError()
            guards.extend(g.guards);arg=_poly(sp,g.n,x);darg=_poly(sp,oracle.derivative(g.n),x)
            if fn=="sin":return sp.sin(arg),sp.cos(arg)*darg
            if fn=="cos":return sp.cos(arg),-sp.sin(arg)*darg
            if fn=="exp":return sp.exp(arg),sp.exp(arg)*darg
            if fn=="sqrt" and g.n==ZERO:return sp.S.Zero,sp.S.Zero
            if not _positive_everywhere(g.n):positive.append(g.n)
            if fn=="ln":return sp.log(arg),darg/arg
            return sp.sqrt(arg),darg/(2*sp.sqrt(arg))
        raise FamilyError("unsupported_family")
    original,independent=derive(problem.sides[0].tree)
    guards=oracle.normalize_guards(guards);domain=_domain(problem)
    positive=list(dict.fromkeys(positive))
    if len(positive)>16:raise FamilyError("resource_limit")
    if positive and not _witness(oracle,positive,guards,domain):raise FamilyError("domain_not_established")
    # Independent grammar rules supplied the expression/derivative. SymPy's
    # derivative must agree exactly, or don't claim the derivative.
    if not _equal(sp,original,values[0]) or not _equal(sp,independent,sp.diff(values[0],x)):
        raise FamilyError("conflicting_checks")
    conditions=list(dict.fromkeys([_text(_poly(sp,p,x))+" > 0" for p in positive]+_interior_conditions(domain,x)))
    ans=sp.factor(independent) if independent.is_polynomial(x) is not True else sp.expand(independent)
    if not _equal(sp,ans,independent):raise FamilyError("conflicting_checks")
    relation=f"f'({variable}) = {_text(ans)}"
    claim=_claim("exact_relation","derivative",_exclusions(sp,oracle,guards,x),conditions,relation=relation)
    explanation="Independent coefficient and restricted sum/product/chain rules agree exactly with the symbolic derivative."
    if _trig(problem.sides[0].tree):explanation="Independent differentiation rules in radians agree exactly with the symbolic derivative."
    if uses_quotient:explanation="Exact Fraction quotient rule and independent symbolic derivative agree; original denominator exclusions are preserved."
    rule="coefficient-quotient-rules" if uses_quotient else "coefficient-chain-rules"
    return _checked([claim],[[receipt("derivative",FRAC+"/"+rule),receipt("derivative",SYMPY+"/symbolic-diff"),
                              receipt("domain",FRAC+"/real-interior")]],[_step(problem.original,relation,explanation)])


def _critical(problem,sp,symbols,values,oracle):
    x=symbols[problem.variables[0]];variable=problem.variables[0]
    form=oracle.form(problem.sides[0].tree,variable)
    if form.d!=ONE or form.guards or len(form.n)>4:raise FamilyError("unsupported_family")
    _identity(sp,oracle,form,values[0],x)
    d=oracle.derivative(form.n)
    if _wire_poly(sp,oracle,sp.diff(values[0],x),x)!=d:raise FamilyError("conflicting_checks")
    roots=_root_check(sp,oracle,d,x);domain=_domain(problem)
    if domain is not None and (domain[0] is None or domain[1] is None):raise FamilyError("unsupported_set")
    allowed=[];points=[]
    for root,m in roots.members:
        if not _within(root,domain,interior=True):continue
        allowed.append((root,m))
        y=oracle.original_at(problem.sides[0].tree,variable,root)
        # Sign on each side follows exactly from the first nonzero coefficient
        # of the derivative's local Taylor expansion (no sampled slopes).
        s=oracle.evaluate(oracle.derivative(d),root).sign()
        if m==1 and s:classification="minimum" if s>0 else "maximum"
        elif m==2 and not s and len(d)==3 and d[-1]:
            # Repeated stationary root of a genuine cubic: f'' changes sign.
            classification="stationary_inflection"
        else:raise FamilyError("conflicting_checks")
        if not _equal(sp,values[0].subs(x,_root_expr(sp,root)),_root_expr(sp,y)):
            raise FamilyError("conflicting_checks")
        points.append((root,y,classification,True))
    kind=roots.kind if roots.kind!="finite" or allowed else "empty"
    set_claim=_set_claim(sp,kind,allowed,(),_interior_conditions(domain,x))
    claims=[set_claim]
    checks=[[receipt("completeness",FRAC+"/derivative-roots"),receipt("completeness",SYMPY+"/derivative-solveset"),
             receipt("derivative",FRAC+"/coefficient-rule"),receipt("domain",FRAC+"/interior-domain")]]
    if allowed:
        checks[0].append(receipt("substitution",FRAC+"/derivative-substitution"))
    if domain is not None:
        lo,hi,lc,uc=domain
        # Real polynomial continuous on the closure, compare both endpoints
        # (even if open and unattained) and every interior stationary point.
        for bound,included in ((lo,lc),(hi,uc)):
            root=Surd(bound)
            y=oracle.original_at(problem.sides[0].tree,variable,root)
            if not _equal(sp,values[0].subs(x,_root_expr(sp,root)),_root_expr(sp,y)):raise FamilyError("conflicting_checks")
            points.append((root,y,"endpoint",included))
        low=min(p[1] for p in points);high=max(p[1] for p in points)
    for root,y,classification,included in points:
        bounded=None
        if domain is not None:
            if not included:bounded="excluded"
            else:
                a=(y-low).sign()==0;b=(y-high).sign()==0
                bounded="both" if a and b else "minimum" if a else "maximum" if b else "neither"
        claim=_claim("critical_point","classification",x=_text(_root_expr(sp,root)),y=_text(_root_expr(sp,y)),
                     classification=classification,bounded_extremum=bounded,endpoint_included=included if classification=="endpoint" else None)
        claims.append(claim)
        checks.append([receipt("classification",FRAC+"/exact-sign-or-boundary"),receipt("substitution",FRAC+"/original-tree"),
                       receipt("substitution",SYMPY+"/exact-substitution")])
    steps=[_step(problem.original,f"f'({variable}) = {_text(_poly(sp,d,x))}","Independent coefficient rule and exact derivative root count establish every interior stationary point.")]
    for i,(root,y,classification,included) in enumerate(points,1):
        expl=(("Exact value at the closed boundary; endpoints are compared separately." if included else "Exact limiting polynomial value at the open boundary; this endpoint is not attained.") if classification=="endpoint" else
              "Exact adjacent derivative signs classify the point; original polynomial substitution verifies its coordinates.")
        steps.append(_step(_text(_root_expr(sp,root)),f"({_text(_root_expr(sp,root))}, {_text(_root_expr(sp,y))})",expl,i))
    if roots.kind=="all_allowed_reals":
        steps.append(_step("f' = 0","all allowed interior values stationary","Constant function: no isolated critical-point classification."))
    return _checked(claims,checks,steps)


def check(problem:Problem,units=()):
    """Only bounded verified families. Every unsupported/unknown case abstains."""
    try:
        if any(_trig(s.tree) for s in problem.sides):
            if any(u["unit"].strip().lower() not in ("rad","radian","radians") for u in units):
                return {"status":"clarification_needed","reason":"ANGLE_UNITS"}
        if problem.operation not in ("solve","solve_and_graph","simplify","evaluate","differentiate","critical_points"):
            return {"status":"unsupported","reason":"unsupported_family"}
        if len(problem.variables)>1:raise FamilyError()
        sp,symbols,values=expressions(problem)
        oracle=Oracle()
        if problem.operation in ("solve","solve_and_graph"):out=_solve(problem,sp,symbols,values,oracle)
        elif problem.operation in ("simplify","evaluate"):out=_rational(problem,sp,symbols,values,oracle)
        elif problem.operation=="differentiate":out=_differentiate(problem,sp,symbols,values,oracle)
        else:out=_critical(problem,sp,symbols,values,oracle)
        # A rendered value must fit the private wire. Never truncate a claim.
        for claim in out["claims"]:
            if len(claim["conditions"])>16 or len(claim["exclusions"])>16:raise FamilyError("resource_limit")
            for key in ("value","relation","x","y"):
                if key in claim and len(claim[key])>512:raise FamilyError("resource_limit")
        return out
    except FamilyError as error:
        if error.reason=="conflicting_checks":return {"status":"conflicting_checks","reason":error.reason}
        if error.reason in ("undefined","domain_not_established","unsupported_set"):
            return {"status":"unresolved","reason":error.reason}
        return {"status":"unsupported","reason":error.reason}
    except ExactInputError:
        return {"status":"unsupported","reason":"resource_limit"}
