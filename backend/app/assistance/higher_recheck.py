"""Independent S7 proof for the bounded higher-polynomial solve family.

This uses sparse long division/derivative GCD chains, and exact Descartes
variation via interval-to-positive-axis substitution. It does not call the
primary dense Sturm or SymPy algebraic root finder. Root certificate formatting
is a shared wire grammar only.
"""
from __future__ import annotations
from fractions import Fraction as F
from math import comb
from app.assistance.rational import FamilyError, bounded
from app.assistance.higher_polynomial import extract_root, polynomial_text


class SparseDescartes:
    def __init__(self, engine):
        self.engine=engine

    def monic(self,p):
        if not p:return {}
        return self.engine.add({},p,F(1)/p[max(p)])

    def divmod(self,a,b):
        if not b:raise FamilyError("conflicting_checks")
        r=dict(a);q={}
        d=max(b)
        while r and max(r)>=d:
            degree=max(r);k=degree-d;factor=bounded(r[degree]/b[d])
            q[k]=bounded(q.get(k,F(0))+factor)
            r=self.engine.add(r,{i+k:v for i,v in b.items()},-factor)
            if r and max(r)>=degree:raise FamilyError("conflicting_checks")
        return self.engine.norm(q),r

    def gcd(self,a,b):
        while b:
            _,r=self.divmod(a,b)
            a,b=b,r
        return self.monic(a)

    def radical(self,p):
        g=self.gcd(p,self.engine.derivative(p))
        q,rem=self.divmod(p,g)
        if rem:raise FamilyError("conflicting_checks")
        return self.monic(q)

    def value(self,p,x):
        self.engine.tick(len(p))
        ans=F(0)
        for i,c in p.items():ans=bounded(ans+bounded(c*bounded(x**i)))
        return ans

    def variation(self,p,a,b):
        """Descartes signs of (1+t)^n p((a+b*t)/(1+t)), t>0.

        Roots at endpoints are excluded by the positive axis substitution.
        """
        n=max(p);coeff=[F(0)]*(n+1)
        for i,c in p.items():
            for j in range(i+1):
                v=bounded(c*comb(i,j)*bounded(a**(i-j))*bounded(b**j))
                for k in range(n-i+1):
                    self.engine.tick()
                    coeff[j+k]=bounded(coeff[j+k]+bounded(v*comb(n-i,k)))
        signs=[v>0 for v in coeff if v]
        return sum(x!=y for x,y in zip(signs,signs[1:]))

    def count_open(self,p,a,b):
        if not a<b or max(p,default=0)==0:return 0
        pending=[(a,b)];count=0;visits=0
        while pending:
            lo,hi=pending.pop()
            visits+=1
            if visits>512:raise FamilyError("resource_limit")
            changes=self.variation(p,lo,hi)
            if changes<=1:
                # Descartes counts positive roots with multiplicity, so zero
                # and one are exact for square-free input.
                count+=changes
                continue
            mid=bounded((lo+hi)/2)
            if self.value(p,mid)==0:count+=1
            pending.extend(((lo,mid),(mid,hi)))
        if count>max(p):raise FamilyError("conflicting_checks")
        return count


def verify_higher(problem,claim,p,engine,domain):
    proof=SparseDescartes(engine);p=proof.monic(p);degree=max(p)
    if degree not in (3,4):raise FamilyError("unsupported_family")
    # The GCD chain independently determines multiplicity: a root of
    # multiplicity m occurs in exactly m successive square-free radicals.
    layers=[]
    layer=p
    while max(layer,default=0)>0:
        layers.append(proof.radical(layer))
        layer=proof.gcd(layer,engine.derivative(layer))
        if len(layers)>degree:raise FamilyError("conflicting_checks")
    q=layers[0]
    if claim.get("kind")!="exact_set" or claim.get("exclusions") or claim.get("conditions"):
        raise FamilyError("conflicting_checks")
    bound=F(2+max((abs(c/q[max(q)]).numerator//abs(c/q[max(q)]).denominator for i,c in q.items() if i!=max(q)),default=0))
    if bound>2**40:raise FamilyError("resource_limit")
    if proof.value(q,-bound)==0 or proof.value(q,bound)==0:raise FamilyError("conflicting_checks")
    lo,hi,lc,uc=domain if domain is not None else (None,None,False,False)
    allowed=lambda v:(lo is None or v>lo or lc and v==lo) and (hi is None or v<hi or uc and v==hi)
    a,b=max(-bound,lo) if lo is not None else -bound,min(bound,hi) if hi is not None else bound
    expected=0
    if a<b:
        expected=proof.count_open(q,a,b)+sum(proof.value(q,v)==0 and allowed(v) for v in (a,b))
    elif a==b and proof.value(q,a)==0 and allowed(a):
        expected=1
    roots=claim.get("roots",[])
    if len(roots)!=expected or claim.get("set_kind")!=("finite" if expected else "empty"):
        raise FamilyError("conflicting_checks")
    spans=[];var=problem.variables[0]
    canonical=polynomial_text(tuple(p.get(i,F(0)) for i in range(degree+1)),var)
    for root in roots:
        value=root["value"];m=root["multiplicity"]
        if value.startswith("RootOf("):
            poly,v,low,high=extract_root(value)
            if poly!=canonical or v!=var or proof.value(q,low)==0 or proof.value(q,high)==0 or proof.count_open(q,low,high)!=1:
                raise FamilyError("conflicting_checks")
            inside_lo=max(low,lo) if lo is not None else low
            inside_hi=min(high,hi) if hi is not None else high
            if proof.count_open(q,inside_lo,inside_hi)!=1:
                raise FamilyError("conflicting_checks")
            actual=sum(proof.count_open(f,low,high)==1 for f in layers)
            spans.append((low,high))
        else:
            try:r=F(value)
            except (ValueError,ZeroDivisionError):raise FamilyError("conflicting_checks") from None
            if str(r)!=value or not allowed(r) or proof.value(p,r)!=0:
                raise FamilyError("conflicting_checks")
            actual=sum(proof.value(f,r)==0 for f in layers)
            spans.append((r,r))
        if actual!=m:raise FamilyError("conflicting_checks")
    # A complete list cannot duplicate one root in overlapping intervals.
    if spans!=sorted(spans):raise FamilyError("conflicting_checks")
    for (al,ah),(bl,bh) in zip(spans,spans[1:]):
        if ah>bl or al==ah==bl==bh:raise FamilyError("conflicting_checks")
    return "polynomial_roots"
