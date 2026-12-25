"""S11 private deterministic exercise families. Construction is not proof.

No provider, arbitrary wording, symbolic execution, network or board access.
The independent S3 worker must certify every concrete expression before its
exercise may acquire a key. All templates use the exact stored expression.
"""
from __future__ import annotations
from dataclasses import dataclass
from fractions import Fraction as F
from hashlib import sha256
from random import Random

from app.assistance.exact import ExactInputError, prepare_exact
from app.assistance.rational import FamilyError, Oracle, ONE, ZERO

FAMILIES=('linear','quadratic','derivative')
TIERS=('Easy','Standard','Challenge')
ATTEMPTS=8
DOMAIN={'kind':'reals'}


@dataclass(frozen=True)
class Candidate:
    operation: str
    expressions: tuple[str,...]
    mode: str='ordinary'
    # Finite parameter values only, not an unrestricted symbolic inequality.
    parameter: tuple[int,...]=()
    parameter_base: tuple[int,int]=()


def _n(value):
    return str(F(value))


def _poly(values):
    terms=[]
    for power,value in reversed(list(enumerate(values))):
        value=F(value)
        if not value:continue
        absolute=abs(value)
        term=(_n(absolute) if not power or absolute!=1 else '')
        if power:term+=('*' if term else '')+'x'+(f'^{power}' if power>1 else '')
        terms.append(('-' if value<0 else '+' if terms else '')+term)
    return ''.join(terms) or '0'


def _rng(seed,index,revision,attempt,family,tier):
    return Random(int.from_bytes(sha256(f'practice-v1:{seed}:{index}:{revision}:{attempt}:{family}:{tier}'.encode()).digest(),'big'))


def candidate(family,tier,seed,index,revision,attempt):
    if family not in FAMILIES or tier not in TIERS or not 0<=attempt<ATTEMPTS or not 0<=index<10 or not 0<=revision<=100:
        raise ValueError('Invalid practice family or generation bound.')
    r=_rng(seed,index,revision,attempt,family,tier)
    pick=lambda lo,hi,exclude=():r.choice([n for n in range(lo,hi+1) if n not in exclude])
    if family=='linear':
        root=F(pick(-30,30)) if tier!='Challenge' else F(pick(-34,34),pick(2,7))
        if tier=='Easy':
            if r.randrange(2):return _easy_linear(r,root)
            a=pick(-9,9,(0,1,-1));return Candidate('solve',(_poly((0,a))+'='+_n(a*root),))
        if tier=='Standard':a=pick(-9,9,(0,));b=pick(-9,9,(0,a))
        else:
            a=F(pick(-9,9,(0,)),pick(2,6));b=F(pick(-9,9,(0,)),pick(2,6))
            if a==b:b+=F(1,7)
        c=F(pick(-15,15));d=c+(a-b)*root
        if tier=='Challenge':c+=F(1,3);d+=F(1,3)
        return Candidate('solve',(_poly((c,a))+'='+_poly((d,b)),))
    if family=='quadratic':
        if tier=='Easy':
            u,v=sorted(r.sample(range(-8,9),2));return Candidate('solve',(_poly((u*v,-u-v,1))+'=0',))
        if tier=='Standard':
            u=pick(-12,12);v=u if r.randrange(4)==0 else pick(-12,12,(u,));a=pick(2,8)
            # Nonmonic rational roots, not just scaling an easy monic factorization.
            if u==v:return Candidate('solve',(_poly((u*u,-2*a*u,a*a))+'=0',))
            return Candidate('solve',(_poly((u*v,-a*v-u,a))+'=0',))
        if index%3==2:
            a=pick(1,7);b=2*a*pick(-8,8,(0,));threshold=b*b//(4*a)
            values=(threshold-pick(1,7),threshold,threshold+pick(1,7));values=tuple(sorted(values))
            return Candidate('solve',tuple(_poly((k,b,a))+'=0' for k in values),'parameter',values,(a,b))
        a=pick(1,8);b=pick(-19,19);c=pick(-21,21)
        return Candidate('solve',(_poly((c,b,a))+'=0',),'discriminant')
    if tier=='Easy':
        n=pick(1,24);return Candidate('differentiate',(_poly((0,)*n+(pick(-9,9,(0,)),)),))
    if tier=='Standard':
        n=pick(2,8);m=pick(1,n-1);values=[F(0)]*(n+1);values[n]=pick(-9,9,(0,));values[m]=pick(-9,9,(0,));values[0]=pick(-12,12)
        return Candidate('differentiate',(_poly(values),))
    n=pick(1,4);a=pick(-8,8,(0,-1,1) if n==1 else (0,));b=pick(-10,10);inner=_poly((b,)+(0,)*(n-1)+(a,))
    return Candidate('differentiate',(r.choice(('sin','cos','exp'))+'('+inner+')',))


def _easy_linear(r,root):
    offset=r.choice([n for n in range(-15,16) if n]);return Candidate('solve',(_poly((offset,1))+'='+_n(root+offset),))


def _polynomial(node,oracle):
    form=oracle.form(node,'x')
    if form.d!=ONE or form.guards:raise FamilyError('unsupported_family')
    return form.n


def _tree(text,operation):
    if not isinstance(text,str) or not 1<=len(text)<=512:raise FamilyError('unsupported_family')
    return prepare_exact(text,operation=operation,variables=('x',),domain=DOMAIN).sides


def _facts(expression,operation):
    sides=_tree(expression,operation);o=Oracle()
    if operation=='solve':
        lhs,rhs=(_polynomial(s.tree,o) for s in sides)
        p=o.sub(lhs,rhs);return ('solve',p,lhs,rhs)
    if operation!='differentiate':raise FamilyError('unsupported_family')
    node=sides[0].tree
    if node[0]=='call' and node[1] in ('sin','cos','exp'):
        inner=_polynomial(node[2],o)
        if len(inner)<2:raise FamilyError('unsupported_family')
        return ('chain',node[1],inner)
    p=_polynomial(node,o)
    return ('derivative',p)


def fingerprint(item):
    """Algebraic signatures reject reordered/scaled equivalents and source copies."""
    out=[]
    for expression in item.expressions:
        facts=_facts(expression,item.operation);o=Oracle()
        if facts[0]=='solve':out.append(('solve',o.monic(facts[1])))
        elif facts[0]=='derivative':
            # Additive constants and overall rescaling teach the same derivative
            # calculation; derivatives equal up to scaling are not count fillers.
            out.append(('derivative',o.monic(o.derivative(facts[1]))))
        else:
            _,name,inner=facts
            if name=='exp':inner=(F(0),*inner[1:]) # constant shift only rescales exp
            elif inner[-1]<0:inner=tuple(-v for v in inner) # trig parity
            out.append(('chain',name,inner))
    return tuple(out)


def eligible(item,family,tier):
    """Validate the actual mathematical family/tier, not the asserted label."""
    try:
        if family not in FAMILIES or tier not in TIERS or len(item.expressions)!=(3 if item.mode=='parameter' else 1):return False
        if item.mode not in ('ordinary','parameter','discriminant'):return False
        facts=[_facts(expr,item.operation) for expr in item.expressions]
        if item.mode=='parameter':
            if family!='quadratic' or tier!='Challenge' or len(item.parameter)!=3 or len(set(item.parameter))!=3 or len(item.parameter_base)!=2:return False
            a,b=item.parameter_base
            if a==0 or any(f[0]!='solve' or f[1]!=(F(k),F(b),F(a)) or f[3]!=ZERO for f,k in zip(facts,item.parameter)):return False
        elif item.parameter or item.parameter_base:return False
        if item.mode=='discriminant' and (family!='quadratic' or tier!='Challenge'):return False
        for fact in facts:
            if family=='linear':
                if fact[0]!='solve' or len(fact[1])!=2:return False
                _,p,lhs,rhs=fact
                if tier=='Easy' and (len(lhs)!=2 or len(rhs)!=1 or any(v.denominator!=1 for v in (*lhs,*rhs)) or lhs[0] and abs(lhs[1])!=1):return False
                if tier=='Standard' and (len(lhs)!=2 or len(rhs)!=2 or any(v.denominator!=1 for v in (*lhs,*rhs))):return False
                if tier=='Challenge' and (len(lhs)!=2 or len(rhs)!=2 or all(v.denominator==1 for v in (*lhs,*rhs))):return False
            elif family=='quadratic':
                if fact[0]!='solve' or len(fact[1])!=3:return False
                c,b,a=fact[1];d=b*b-4*a*c
                if tier=='Easy':
                    from app.assistance.rational import real_roots
                    roots=real_roots(fact[1]);
                    if a!=1 or d<=0 or len(roots.members)!=2 or any(s.b or s.a.denominator!=1 for s,_ in roots.members):return False
                if tier=='Standard' and not (a!=1 or d==0):return False
            else:
                if fact[0]=='chain':
                    if tier!='Challenge' or len(fact[2])<2 or len(fact[2])==2 and abs(fact[2][1])==1:return False
                elif fact[0]!='derivative' or tier=='Challenge':return False
                else:
                    nonconstant=sum(bool(c) for c in fact[1][1:]);
                    if nonconstant!=(1 if tier=='Easy' else 2):return False
                    if tier=='Easy' and fact[1][0]:return False
        return True
    except (ExactInputError,FamilyError,ValueError,TypeError,ZeroDivisionError):return False


def template(item):
    """Only this exact structured data can be rendered; no prose suggestions."""
    if item.mode=='parameter':
        a,b=item.parameter_base
        return 'For each listed k in '+', '.join(map(str,item.parameter))+', classify the real roots of '+_poly((0,b,a))+'+k=0. '+ '; '.join(f'k={k}: {e}' for k,e in zip(item.parameter,item.expressions))
    if item.mode=='discriminant':return 'Use the discriminant to classify and solve over the reals: '+item.expressions[0]
    return ('Solve over the reals: ' if item.operation=='solve' else 'Differentiate with respect to x (real domain; trigonometric arguments in radians): ')+item.expressions[0]
