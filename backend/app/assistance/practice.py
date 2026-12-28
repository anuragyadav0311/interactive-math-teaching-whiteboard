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
from app.assistance.rational import FamilyError, Oracle, ONE, ZERO, real_roots
from app.assistance.linear_systems import System, parse_system, rank_minors, determinant, reduce_with_transform, SystemError

from app.assistance.polynomial_integrals import Integral, parse_integral, IntegralError

from app.assistance.finite_math import FiniteTask, parse_task, FiniteMathError
from app.assistance.number_theory import NumberTask,parse_number_task,NumberTheoryError
from app.assistance.descriptive_stats import StatsTask,parse_stats,StatsError
from app.assistance.finite_sequences import SequenceTask,parse_sequence,sequence_terms,SequenceError

from app.assistance.propositional_logic import LogicTask,parse_logic,logic_tier_suitable,logic_signature
from app.assistance.partition_probability import Partition,parse_partition,partition_tier_suitable,partition_signature
from app.assistance.matrix_basics import MatrixTask,parse_matrix_task,matrix_tier_suitable
from app.assistance.vector_geometry import GeometryTask,parse_geometry,geometry_tier_suitable,geometry_signature
from app.assistance.linear_inequalities import FLIP as INEQUALITY_FLIP, InequalityTask,parse_inequality,inequality_tier_suitable
from app.assistance.unit_circle import ACUTE,FUNCTIONS,SPECIAL,UnitCircleTask,parse_unit_circle,targets,unit_circle_tier_suitable
from app.assistance.quadratic_surfaces import SurfaceTask,parse_surface,surface_tier_suitable
from app.assistance.infinite_series import SeriesTask,parse_series,series_tier_suitable
from app.assistance.polynomial_area import AreaTask,parse_area,area_tier_suitable
from app.assistance.tangent_lines import TangentTask,parse_tangent,tangent_tier_suitable
from app.assistance.finite_limits import LimitTask,parse_limit,limit_tier_suitable

FAMILIES=('linear','quadratic','derivative','critical','system','integral','counting','probability','number-theory','descriptive-statistics','finite-sequences','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic')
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
    system: System|None=None
    integral: Integral|None=None
    finite: FiniteTask|None=None
    number: NumberTask|None=None
    stats: StatsTask|None=None
    sequence: SequenceTask|None=None
    limit: LimitTask|None=None
    tangent: TangentTask|None=None
    area: AreaTask|None=None
    series: SeriesTask|None=None
    surface: SurfaceTask|None=None
    unit_circle: UnitCircleTask|None=None
    inequality: InequalityTask|None=None
    geometry: GeometryTask|None=None
    matrix_task: MatrixTask|None=None
    partition: Partition|None=None
    logic: LogicTask|None=None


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
    if family=='propositional-logic':return logic_candidate(r,tier,index)
    if family=='partition-probability':return partition_candidate(r,tier,index)
    if family=='matrix-basics':return matrix_candidate(r,tier,index)
    if family=='vector-geometry':return geometry_candidate(r,tier,index)
    if family=='linear-inequalities':return inequality_candidate(r,tier,index)
    if family=='unit-circle':return unit_circle_candidate(r,tier,index,revision,attempt,f'unit-circle:{seed}')
    if family=='quadratic-surfaces':return surface_candidate(r,tier,index)
    if family=='infinite-series':return series_candidate(r,tier,index)
    if family=='polynomial-area':return area_candidate(r,tier,index)
    if family=='tangent-lines':return tangent_candidate(r,tier,index)
    if family=='finite-limits':return limit_candidate(r,tier,index)
    if family=='system':return system_candidate(r,tier,index)
    if family=='integral':return integral_candidate(r,tier,index)
    if family in ('counting','probability'):return finite_candidate(r,tier,index,family)
    if family=='number-theory':return number_candidate(r,tier,index)
    if family=='descriptive-statistics':return stats_candidate(r,tier,index)
    if family=='finite-sequences':return sequence_candidate(r,tier,index)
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
    if family=='critical':return critical_candidate(r,tier,index)
    if tier=='Easy':
        n=pick(1,24);return Candidate('differentiate',(_poly((0,)*n+(pick(-9,9,(0,)),)),))
    if tier=='Standard':
        n=pick(2,8);m=pick(1,n-1);values=[F(0)]*(n+1);values[n]=pick(-9,9,(0,));values[m]=pick(-9,9,(0,));values[0]=pick(-12,12)
        return Candidate('differentiate',(_poly(values),))
    n=pick(1,4);a=pick(-8,8,(0,-1,1) if n==1 else (0,));b=pick(-10,10);inner=_poly((b,)+(0,)*(n-1)+(a,))
    return Candidate('differentiate',(r.choice(('sin','cos','exp'))+'('+inner+')',))


def system_candidate(r,tier,index,*,source=False):
    """Original elimination exercises. Construction never supplies a trusted key.

    The reviewed source teaches simultaneous first-degree equations; the
    3x3 variant is InkPlot's original extension of the elimination concept.
    Rank/solution classification is independently proved later.
    """
    n=2 if tier=='Easy' else 3 if tier=='Standard' else 2+(index%2)
    kind='unique' if tier!='Challenge' else ('unique','underdetermined','inconsistent')[index%3]
    target_rank=n if kind=='unique' else n-1
    rows=[];span=4 if tier=='Challenge' else 6
    for i in range(target_rank):
        for _ in range(16):
            row=tuple(F(r.randint(-span,span)) for _ in range(n))
            if rank_minors((*rows,row))==i+1:
                rows.append(row);break
        else:
            # Bounded deterministic fallback; no unbounded search.
            rows=[tuple(F(r.choice((-3,-2,2,3)) if j==k else r.randint(-4,4) if j>k else 0) for j in range(n)) for k in range(i+1)]
    if kind!='unique':
        weights=[F(r.choice((-2,-1,1,2))) for _ in rows]
        rows.append(tuple(sum((w*row[j] for w,row in zip(weights,rows,strict=True)),F(0)) for j in range(n)))
    locations=list(range(-5,6)) if tier=='Challenge' else list(range(-12,13)) if source else list(range(-8,9))
    x=[F(r.choice(locations)) for _ in range(n)]
    if source and tuple(x) in ((F(6),F(4)),(F(7),F(5)),(F(12),F(3))):
        x[0]+=1
    if tier!='Easy':
        numerator=r.choice(tuple(k for k in range(-7,8) if k%2))
        x[0]=F(numerator,2)
        for j in range(1,n):
            if r.randrange(2):x[j]=F(r.randint(-7,7),r.choice((2,3)))
    b=[sum((a*v for a,v in zip(row,x,strict=True)),F(0)) for row in rows]
    if kind=='inconsistent':b[-1]+=F(r.choice((-3,-2,-1,1,2,3)))
    if tier=='Challenge':
        # Genuine rational coefficients; scaling a whole equation preserves
        # the designed rank/solution type, and bounds are rechecked by parser.
        scales=[F(1,r.choice((2,3))) for _ in rows]
        rows=[tuple(s*a for a in row) for s,row in zip(scales,rows,strict=True)]
        b=[s*v for s,v in zip(scales,b,strict=True)]
    system=parse_system(System(tuple(rows),tuple(b)).wire())
    return Candidate('solve_system',(),mode='system',system=system)


def integral_candidate(r,tier,index,*,source=False):
    """Original exact polynomial examples from the fundamental theorem.

    Easy: one integer term, indefinite. Standard: integer polynomial sum,
    ordered integral endpoints. Challenge: genuinely rational polynomial
    and rational endpoints, with indefinite, reversed/equal/ordinary cases.
    None of the construction values is accepted as an answer key.
    """
    ints=tuple(n for n in range(-12 if source else -8,13 if source else 9) if n!=0)
    if tier=='Easy':
        degree=r.randrange(7);coefficients=[F(0)]*degree+[F(r.choice(ints))];bounds=None
    else:
        degree=r.randint(2,6);powers=r.sample(range(degree),2);coefficients=[F(0)]*(degree+1)
        coefficients[degree]=F(r.choice(ints));coefficients[powers[0]]=F(r.choice(ints))
        if r.randrange(2):coefficients[powers[1]]=F(r.choice(ints))
        if tier=='Standard':bounds=tuple(F(v) for v in sorted(r.sample(range(-8,9),2)))
        else:
            denominator=r.choice((3,5,7));coefficients[degree]=F(r.choice(tuple(n for n in ints if n%denominator)),denominator)
            denominator=r.choice((3,5,7));a=F(r.choice(tuple(n for n in range(-17,18) if n%denominator)),denominator)
            b=a+F(r.randint(1,12),r.choice((2,3,5)))
            bounds=None if index%4==0 else (b,a) if index%4==1 else (a,a) if index%4==2 else (a,b)
    integral=parse_integral(Integral(tuple(coefficients),bounds).wire())
    return Candidate('integrate_polynomial',(),mode='integral',integral=integral)


def finite_candidate(r,tier,index,family,*,source=False):
    """Original labelled-object scenarios, no historical problem copying.

    Tier fixes the finite task kind; the independently checked key is never
    generated here. Source-specific bounds avoid the cited original examples.
    """
    if family=='counting':
        if tier=='Easy':
            choices=[(n,k) for n in range(9 if source else 5,25) for k in range(2,min(n,6)+1) if not source or (n,k)!=(12,4)]
            n,k=r.choice(choices);raw={'kind':'ordered_selection','population':n,'size':k}
        elif tier=='Standard':
            historical={(10,3),(11,4),(12,4),(15,6)}
            choices=[(n,k) for n in range(9 if source else 5,27) for k in range(2,n-1) if not source or (n,min(k,n-k)) not in historical]
            n,k=r.choice(choices);raw={'kind':'unordered_selection','population':n,'size':k}
        else:
            # Generated 3–4 positive groups, at least one repeated type. Never
            # reuse the cited text's sample (3,1,1,1) or (4,3,2).
            num=r.choice((3,4));groups=[r.randint(2,6) for _ in range(num)]
            if source and tuple(sorted(groups,reverse=True))==(4,3,2):groups[0]+=1
            raw={'kind':'multiset_arrangements','groups':groups}
    elif family=='probability':
        if tier=='Easy':
            n=r.randint(8 if source else 3,32);m=r.randint(1,n-1)
            raw={'kind':'one_draw','population':n,'marked':m}
        elif tier=='Standard':
            n=r.randint(5 if source else 3,16);m=r.randint(1,n-1);d=r.randint(2,7);exactly=r.randint(0,d)
            raw={'kind':'with_replacement','population':n,'marked':m,'draws':d,'exactly':exactly}
        else:
            n=r.randint(12,28);d=r.randint(3,10)
            if index%4==0:m=r.randint(1,d-1);exactly=r.randint(m+1,d) # impossible requested event, valid sample
            elif index%4==1:m=r.randint(d,n-2);exactly=d
            elif index%4==2:m=r.randint(1,n-d);exactly=0
            else:
                m=r.randint(2,n-2);exactly=r.randint(max(0,d-(n-m)),min(m,d))
            raw={'kind':'without_replacement','population':n,'marked':m,'draws':d,'exactly':exactly}
    else:raise ValueError('Unsupported finite family.')
    return Candidate('finite_math',(),mode='finite',finite=parse_task(raw))


def number_candidate(r,tier,index,*,source=False):
    """Original integer recipes, using no historical worked question wording."""
    from math import gcd
    if tier=='Easy':
        if source:
            # Build coprime cofactors and their common factor independently;
            # avoid every small worked pair from the reviewed historical rule.
            skip={(360,168),(360,112),(504,360),(87,25),(36,8),(21,14)}
            choices=[]
            for a in range(5,25):
                for b in range(3,a):
                    if gcd(a,b)!=1:continue
                    for g in ([1] if index%3==0 else range(2,16)):
                        if (a*g,b*g) not in skip:choices.append((a*g,b*g))
            a,b=r.choice(choices)
        else:a,b=r.sample(range(6,129),2)
        raw={'kind':'gcd_lcm','first':a,'second':b}
    elif tier=='Standard':
        if source:
            m=r.randint(11,97);q=r.choice((-1,1))*r.randint(13,80)
            rem=0 if index%4==0 else r.randint(1,m-1);dividend=q*m+rem
        else:m=r.randint(3,97);dividend=r.randint(-9999,9999)
        raw={'kind':'euclidean_remainder','dividend':dividend,'modulus':m}
    else:
        if source:
            # Rotate units and nonunits to require correct transient handling.
            m=r.choice((11,13,17,19,23,29,31,37,41,47,53,59,67,73,79,83,89,97) if index%2==0 else (12,18,20,24,28,30,36,42,45,48,60,72,84,90,96))
            residues=[v for v in range(2,m-1) if (gcd(v,m)==1)==(index%2==0)]
            base=r.choice(residues)+r.choice((-1,1))*r.randint(2,70)*m
            exponent=r.randint(1000,10**9)
        else:m=r.randint(2,97);base=r.randint(-9999,9999);exponent=r.randint(2,10**9)
        raw={'kind':'modular_power','base':base,'exponent':exponent,'modulus':m}
    return Candidate('number_theory',(),mode='number',number=parse_number_task(raw))


def logic_candidate(r,tier,index,*,source=False):
    def op(a,k,b):return f'({a} {k} {b})'
    p,q,v=r.sample(('p','q','r'),3)
    right=values=None
    if tier=='Easy':
        kind='evaluate';p,q=r.sample(('p','q'),2)
        values=[bool(r.randrange(2)),bool(r.randrange(2))]
        unary=('not ' if r.randrange(2) else '')
        left=op(p,('and','or','implies','iff')[index%4],unary+q)
        if index==0:left='p and q';values=[True,True]
        if index==1:left='p and q';values=[False,False]
    elif tier=='Standard':
        kind='classify'
        join=('and','or','implies','iff')
        f=op(p,r.choice(join),op(q,r.choice(join),v))
        if source and r.randrange(2):f='not '+f
        semantics=index%3
        left=op(f,'or','not '+f) if semantics==0 else op(f,'and','not '+f) if semantics==1 else f
    else:
        kind='equivalence';g=r.choice(('', 'not '))+v
        j=index%5
        if j==0:
            a,b=r.choice((('and','or'),('or','and')))
            left=op(p,a,op(q,b,g));right=op(op(p,a,q),b,op(p,a,g))
        elif j==1:
            left=op(p,'implies',op(q,'or',g));right=op(op(q,'or',g),'implies',p)
        elif j==2:
            left='not '+op(p,'and',op(q,'or',g));right=op('not '+p,'or',op('not '+q,'and',v if g.startswith('not ') else 'not '+v))
        elif j==3:
            left=op(p,'implies',op(q,'and',g));right=op(op(p,'implies',q),'and',op(p,'implies',g))
        else:
            left=op(p,'and',op(q,'or',g));right=op(op(p,'or',q),'and',op(p,'or',g))
    t=parse_logic({'kind':kind,'left':left,'right':right,'assigned':values})
    return Candidate('propositional_logic',(),mode='logic',logic=t)


def partition_candidate(r,tier,index,*,source=False):
    n=3 if tier=='Challenge' else 2
    kind={'Easy':'joint','Standard':'total','Challenge':'posterior'}[tier]
    den=r.choice((7,8,9,10,11,12,13) if source else (5,6,7,8,9,10,11))
    cuts=(0,*sorted(r.sample(range(1,den),n-1)),den)
    probs=[F(cuts[i+1]-cuts[i],den) for i in range(n)]
    size=r.choice((6,7,8,9,10,11,12) if source else (5,6,7,8,9,10))
    rates=[F(r.randint(1,size-1),size) for _ in range(n)]
    target=None if kind=='total' else r.randrange(n)
    if index in (1,7):rates[target if target is not None else 0]=F(0)
    if index in (3,8):rates[(target+1)%n if target is not None else 1]=F(1)
    if kind=='total' and index==2:rates=[F(0)]*n
    if kind=='total' and index==5:rates=[F(1)]*n
    task=parse_partition({'kind':kind,'priors':list(map(str,probs)),'rates':list(map(str,rates)),'target':target})
    return Candidate('partition_probability',(),mode='partition',partition=task)


def matrix_candidate(r,tier,index,*,source=False):
    limit=12 if source else 8
    small=lambda:r.randint(-limit,limit)
    nz=lambda:r.choice(tuple(i for i in range(-limit,limit+1) if i))
    half=lambda:F(2*small()+1,2)
    if tier=='Easy':
        kind='determinant';a,b,c,d=(small() for _ in range(4))
        if index in (0,5):a=0
        if index in (3,7):c,d=-a,-b
    elif tier=='Standard':
        kind='inverse';a,b=half(),nz()
        if index in (2,7):
            k=r.choice((-2,-1,1,2));c,d=k*a,k*b
        else:
            c=0;d=nz()
    else:
        kind='eigen';u=half()
        if index in (1,6):
            a=d=u;b=nz();c=-b
        elif index in (2,7):
            a=d=u;b=nz();c=0
        elif index in (3,8):
            a=d=u;b=c=0
        else:
            v=u+nz();p=r.choice((-2,-1,1,2));q=r.choice((-3,-2,1,2));h=1+p*q
            a=h*u-p*q*v;b=p*(v-u);c=q*h*(u-v);d=h*v-p*q*u
    task=parse_matrix_task({'kind':kind,'matrix':[list(map(str,(a,b))),list(map(str,(c,d)))]})
    return Candidate('matrix_basics',(),mode='matrix_task',matrix_task=task)


def geometry_candidate(r,tier,index,*,source=False):
    limit=13 if source else 9
    nz=lambda:r.choice(tuple(n for n in range(-limit,limit+1) if n))
    small=lambda:r.randint(-limit,limit)
    def values(*v):return {'kind':kind,'vectors':[list(map(str,x)) for x in v],'offset':None if offset is None else str(offset)}
    offset=None
    if tier=='Easy':
        kind='dot';a=(nz(),nz());b=(-a[1],a[0]) if index in (2,8) else (nz(),nz())
        raw=values(a,b)
    elif tier=='Standard':
        kind='cross';a=(F(2*small()+1,2),nz(),small())
        if index in (2,7):
            k=r.choice((-3,-1,1,3))
            b=tuple(k*x for x in a)
        else:
            b=(0,nz(),small())
        raw=values(a,b)
    else:
        kind='line_plane';a=(small(),small(),small());n=(nz(),nz(),nz())
        projection=sum(x*y for x,y in zip(a,n,strict=True))
        if index in (1,2,7):
            d=(n[1],-n[0],0)
            offset=projection if index==2 else projection+nz()
        else:
            axis=r.randrange(3);d=tuple(r.choice((2,3,5,7)) if i==axis else 0 for i in range(3))
            offset=projection+n[axis]
        raw=values(a,d,n)
    return Candidate('vector_geometry',(),mode='geometry',geometry=parse_geometry(raw))


def inequality_candidate(r,tier,index,*,source=False):
    # Construct original affine comparisons; no bound or classification is
    # treated as proof. Include explicit open, closed and degenerate intersections.
    ops=('<','<=','>','>=')
    def c(a,b,k,v,op):return {'left':list(map(str,(a,b))),'right':list(map(str,(k,v))),'op':op}
    def nz():return r.choice((-8,-6,-4,-3,-2,2,3,4,6,8))
    def root():return F(r.randint(-21,21) if source else r.randint(-14,14),r.choice((2,3,5,7)))
    def authored(bound,desired):
        left=F(r.randint(-6,6),r.choice((1,2,3)))
        n=F(nz());right=left-n;constant=F(r.randint(-18,18))
        return c(left,constant,right,constant+n*bound,desired if n>0 else INEQUALITY_FLIP[desired])
    if tier=='Easy':
        kind='single';a=r.randint(2,9);b=r.randint(-18,18)
        clauses=[c(a,b,0,r.randint(-27,27) if source else r.randint(-20,20),r.choice(ops))]
    elif tier=='Standard':
        kind='both_sides';a=F(2*r.randint(-10,9)+1,2);n=r.randint(1,8);b=r.randint(-18,18)
        clauses=[c(a,b,a+n,b-n*root(),r.choice(ops))]
    else:
        kind='intersection';bound=root();other=bound+F(r.randint(1,10),r.choice((2,3,5)))
        truth=lambda:c(2,7,2,7,'<=')
        if index in (0,1,5):clauses=[authored(bound,r.choice(('>','>='))),authored(other,r.choice(('<','<=')))]
        elif index==2:clauses=[authored(bound,'>'),authored(bound,'<=')]
        elif index==3:clauses=[truth(),c(-1,4,-1,5,'<')]
        elif index==4:clauses=[truth(),authored(bound,r.choice(ops))]
        elif index==6:clauses=[authored(bound,r.choice(('<','<='))),authored(other,'<=')]
        elif index==7:clauses=[authored(other,'>'),authored(bound,'<')]
        elif index==8:clauses=[authored(bound,'>='),authored(bound,'<=')]
        else:clauses=[authored(bound,r.choice(('>','>='))),authored(other,'>')]
        if r.randrange(2):clauses.reverse()
    task=parse_inequality({'kind':kind,'clauses':clauses})
    return Candidate('linear_inequality',(),mode='inequality',inequality=task)


def unit_circle_candidate(r,tier,index,revision,attempt,order_key,*,source=False):
    # Each set uses one seeded permutation, not duplicate fills from changing
    # an angle by a whole turn or switching degree/radian notation.
    angles=ACUTE if tier=='Easy' else tuple(a for a in SPECIAL if a not in ACUTE)
    choices=[(f,target) for f in FUNCTIONS for target in targets(f)] if tier=='Challenge' else [
        (f,angle) for f in FUNCTIONS for angle in angles]
    order=Random(int.from_bytes(sha256(f'{order_key}:{tier}'.encode()).digest(),'big'));order.shuffle(choices)
    fn,value=choices[(index+revision*11+attempt*7)%len(choices)]
    if tier=='Challenge':
        raw={'kind':'one_turn','function':fn,'target':value}
    else:
        turn=0 if tier=='Easy' else r.choice((-3,-2,-1,1,2) if source else (-2,-1,0,1,2))
        raw={'kind':'first_quadrant' if tier=='Easy' else 'signed_angle','function':fn,'angle_degrees':value+360*turn}
    return Candidate('unit_circle',(),mode='unit_circle',unit_circle=parse_unit_circle(raw))


def surface_candidate(r,tier,index,*,source=False):
    coeff=tuple(range(-7,-1))+tuple(range(2,8)) if source else (-5,-3,-2,1,2,3,5)
    nz=lambda:r.choice(coeff)
    # A mixed term ensures the exercise really distinguishes holding x
    # constant from holding y constant. Challenge regularly has a horizontal plane.
    c,lx,ly,xx,xy,yy=r.randint(-12,12),nz(),nz(),nz(),nz(),nz()
    if tier=='Easy':
        kind='partial_x';x,y=F(r.randint(-5,5)),F(r.randint(-5,5))
    else:
        x=F(2*r.randint(-4,4)+1,2);y=F(r.randint(-8,8),r.choice((1,2,3)))
        kind='gradient' if tier=='Standard' else 'plane'
        if kind=='plane' and index%3==0:
            lx=-2*xx*x-xy*y
            ly=-xy*x-2*yy*y
    task=parse_surface({'kind':kind,'coefficients':list(map(str,(c,lx,ly,xx,xy,yy))),'at':[str(x),str(y)]})
    return Candidate('quadratic_surface',(),mode='surface',surface=task)


def _surface_formula(c):
    terms=[]
    for value,symbol in zip(c,('','x','y','x^2','x*y','y^2'),strict=True):
        if not value:continue
        magnitude=abs(value)
        terms.append(('-' if value<0 else '+' if terms else '')+
                     (symbol if symbol and magnitude==1 else str(magnitude)+('*'+symbol if symbol else '')))
    return ''.join(terms) or '0'


def series_candidate(r,tier,index,*,source=False):
    # Original rational examples. Challenge's exponent pools are disjoint
    # and partition five skills: p=1 has a single canonical exercise.
    sources=(range(19,46) if source else range(2,30))
    if tier=='Easy':
        den=r.choice((3,5,7,11,13,17,19))
        ratio=F(0) if index%7==0 else F(r.randint(1,den-1),den)
        raw={'kind':'positive_geometric','ratio':str(ratio),'first':str(r.choice(sources))}
    elif tier=='Standard':
        den=r.choice((3,5,7,11,13,17))
        ratio=(F(-r.randint(1,den-1),den),F(1),F(-1),
               F(1)+F(r.randint(1,17),den),-F(1)-F(r.randint(1,17),den),
               F(r.randint(1,den-1),den))[index%6]
        raw={'kind':'signed_geometric','ratio':str(ratio),'first':str(F(r.choice(sources),r.choice((1,2,3)))*r.choice((-1,1)))}
    else:
        den=r.choice((5,7,11,13,17,19,23,29))
        mode=(0,1,2,3,4,1,3,0,1,4)[index]
        power=(F(1)+F(r.randint(1,den-1),den),F(r.randint(1,den-1),den),F(1),
               -F(r.randint(1,35),den),F(0) if index==4 else F(r.randint(2,9)))[mode]
        raw={'kind':'p_series','power':str(power)}
    return Candidate('infinite_series',(),mode='series',series=parse_series(raw))


def area_candidate(r,tier,index,*,source=False):
    # Geometry is constructed from compact signed rectangles/strips; the
    # generated task exposes only expanded curves and bounds, not the roots.
    sign=F(r.choice((-1,1)))
    base=tuple(range(-6,0))+tuple(range(1,6)) if source else tuple(range(-6,6))
    if tier=='Easy':
        kind='no_crossing';lo=F(r.choice(base));hi=lo+r.randint(1,5)
        slope=F(r.randint(1,7) if index%5==0 else r.randint(0,7))
        height=F(0 if index%5==0 else r.randint(1,12))
        if index%2==0:d=(height-lo*slope,slope)
        else:d=(height+hi*slope,-slope)
    elif tier=='Standard':
        kind='one_crossing';root=F(2*r.choice(base)+1,2)
        lo=root-F(r.choice((1,3,5,7)),2);hi=root+F(r.choice((1,3,5,7,9)),2)
        slope=F(r.randint(1,8),r.choice((1,2,3)))
        d=(-slope*root,slope)
    else:
        kind='two_crossings';a=F(2*r.randint(-4,2)+1,2)
        b=a+F(r.randint(1,7),2)
        lo=a-F(r.randint(1,6),2);hi=b+F(r.randint(1,6),2)
        lead=F(r.randint(1,7),r.choice((1,2,3)))
        d=(lead*a*b,-lead*(a+b),lead)
    second=[F(r.randint(-7,7)) for _ in d]
    first=[v+sign*c for v,c in zip(second,d,strict=True)]
    def wire(values):
        while len(values)>1 and values[-1]==0:values.pop()
        return list(map(str,values))
    task=parse_area({'kind':kind,'first':wire(first),'second':wire(second),'bounds':[str(lo),str(hi)]})
    return Candidate('polynomial_area',(),mode='area',area=task)


def tangent_candidate(r,tier,index,*,source=False):
    # Original constructed polynomials. A separate bounded worker obtains the
    # point/line and the API independently certifies it before display.
    point_range=tuple(range(-9,0))+tuple(range(1,10)) if source else tuple(range(-9,10))
    at=F(r.choice(point_range))
    nz=lambda:r.choice((-8,-7,-5,-3,-2,2,3,5,7,8))
    c0=r.randint(-18,18)
    if tier=='Easy':
        kind,p='slope',(c0,nz(),nz())
    else:
        at=F(2*at+1,2)
        c2,c3=nz(),nz()
        if tier=='Standard':
            kind,p='tangent',(c0,nz(),c2,c3)
        elif index%3==0:
            # p=c0+c1*x+c2*x^2 has f'(a)=0. The normal is x=a,
            # not a negative reciprocal of zero.
            kind,p='normal',(c0,-2*c2*at,c2)
        else:
            c3=r.choice((-4,-2,2,4))
            m=F(r.choice((-7,-5,-3,3,5,7)),2)
            kind,p='normal',(c0,m-2*c2*at-3*c3*at**2,c2,c3)
    return Candidate('tangent_lines',(),mode='tangent',
                     tangent=parse_tangent({'kind':kind,'at':str(at),'coefficients':list(map(str,p))}))


def limit_candidate(r,tier,index,*,source=False):
    """Original exact limits; a separate worker must establish all answers."""
    at=r.choice(tuple(range(-9,0))+tuple(range(1,10))) if source else r.randint(-9,9)
    nz=lambda: r.choice((-8,-7,-5,-3,-2,2,3,5,7,8))
    if tier=='Easy':
        raw={'kind':'polynomial','at':str(at),'coefficients':list(map(str,(r.randint(-20,20),nz(),nz())))}
    elif tier=='Standard':
        q=(r.randint(-19,19),nz()) if index%2==0 else (r.randint(-19,19),nz(),nz())
        p=tuple((q[i-1] if i>0 else 0)-(at*q[i] if i<len(q) else 0) for i in range(len(q)+1))
        raw={'kind':'removable','at':str(at),'coefficients':list(map(str,p)),'denominator_scale':str(r.choice((-4,-3,-2,2,3,4)))}
    else:
        at=F(2*at+1,2)
        left_slope,right_slope=F(nz(),3),F(nz(),5)
        left_limit=F(r.randint(-20,20),3)
        right_limit=left_limit+nz() if index%4==0 else left_limit
        value=None if index%4==1 else left_limit+nz() if index%4==2 else left_limit
        raw={'kind':'piecewise','at':str(at),'left':list(map(str,(left_limit-left_slope*at,left_slope))),
             'right':list(map(str,(right_limit-right_slope*at,right_slope))),
             'at_value':None if value is None else str(value)}
    return Candidate('finite_limit',(),mode='limit',limit=parse_limit(raw))


def sequence_candidate(r,tier,index,*,source=False):
    """Original finite tasks, no historical exercises or unknown rules."""
    n=r.randint(2,20) if tier!='Challenge' else r.randint(1,24)
    # Historical-source recipe deliberately starts outside its worked small
    # examples; other deterministic generators use a separate magnitude.
    first=F(r.choice((-1,1))*r.randint(31,85) if source else r.randint(-12,12))
    if tier=='Easy':
        kind='arithmetic';step=F(r.randint(-15,15))
    elif tier=='Standard':
        kind='geometric';step=F(r.choice((0,1,2,3,4)))
    else:
        kind='geometric'
        first/=r.choice((2,3,5,7))
        # Cycle through signed, zero, constant, fractional, and growing
        # ratios so each generated set includes explicit edge cases.
        options=(F(-2),F(0),F(1),F(-1,2),F(3,2),F(2,3),F(-3,2))
        step=options[index%len(options)]
        if index%5==4:
            kind='arithmetic';step=F(r.randint(-25,25),r.choice((2,3,5,7)))
    return Candidate('finite_sequence',(),mode='sequence',sequence=parse_sequence({'kind':kind,'first':str(first),'step':str(step),'n':n}))


def stats_candidate(r,tier,index,*,source=False):
    """New signed datasets, deliberately vary parity, ties, zero spread and
    fraction denominators; never copy historical data tables or exercises."""
    kind={'Easy':'center_range','Standard':'population_variance','Challenge':'sample_variance'}[tier]
    n=(5 if index%2==0 else 6)+2*r.randrange(2)
    magnitude=40 if source else 16
    if tier=='Easy':
        values=[F(r.randint(-magnitude,magnitude)) for _ in range(n)]
        if index%3==0:values[-1]=values[0]
    elif tier=='Standard':
        denominator=r.choice((1,2,3,4,5)) if source else r.choice((1,2,3))
        values=[F(r.randint(-magnitude,magnitude),denominator) for _ in range(n)]
        if index%5==0:values=[values[0]]*n
    else:
        denoms=(2,3,5,7,11) if source else (2,3,4,5)
        values=[F(r.randint(-magnitude,magnitude),r.choice(denoms)) for _ in range(n)]
        values[0]=F(2*r.randint(-magnitude//2,magnitude//2)+1,2)
        if index%4==0:values[-1]=values[0]
    r.shuffle(values)
    return Candidate('descriptive_stats',(),mode='stats',stats=parse_stats({'kind':kind,'values':list(map(str,values))}))


def critical_candidate(r,tier,index,*,source=False):
    """Original bounded real quadratic/cubic critical-point exercises.

    Construction states no answer; S3 must independently prove all stationary
    roots and classify their coordinates. Source recipes deliberately avoid
    the historical chapter's familiar stationary-point locations.
    """
    locations=[n for n in range(-12,13) if n not in (-1,0,1,2,3)] if source else list(range(-10,11))
    c=r.choice([n for n in range(-18,19) if n!=0]) if source else r.randint(-12,12)
    if tier=='Easy':
        u=r.choice(locations);a=r.choice((-6,-5,-4,-3,-2,2,3,4,5,6)) if source else r.choice((-5,-4,-3,-2,-1,1,2,3,4,5))
        return Candidate('critical_points',(_poly((c,-2*a*u,a)),))
    a=r.choice((-6,-4,-2,2,4,6))
    if tier=='Standard':
        u,v=sorted(r.sample(locations,2))
        return Candidate('critical_points',(_poly((c,3*a*u*v,-3*a*(u+v)//2,a)),))
    u=r.choice(locations)
    # f' = 3a((x-u)^2+q). q=0 yields stationary inflection,
    # q>0 no real stationary point, q<0 a pair of irrational points.
    q=0 if index%3==0 else r.randint(2,9) if index%3==1 else -r.choice((2,3,5,6,7))
    return Candidate('critical_points',(_poly((c,3*a*(u*u+q),-3*a*u,a)),))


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
    if operation=='critical_points':
        p=_polynomial(sides[0].tree,o)
        if not 3<=len(p)<=4:raise FamilyError('unsupported_family')
        return ('critical',p)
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
    if item.operation=='propositional_logic':
        if item.logic is None or item.mode!='logic' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality,item.geometry,item.matrix_task,item.partition)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        return (('propositional_logic',item.logic.kind,logic_signature(item.logic)),)
    if item.logic is not None:raise FamilyError('unsupported_family')
    if item.operation=='partition_probability':
        if item.partition is None or item.mode!='partition' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality,item.geometry,item.matrix_task)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        return (('partition_probability',item.partition.kind,partition_signature(item.partition)),)
    if item.partition is not None:raise FamilyError('unsupported_family')
    if item.operation=='matrix_basics':
        if item.matrix_task is None or item.mode!='matrix_task' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality,item.geometry)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        t=parse_matrix_task(item.matrix_task.wire())
        m=t.matrix
        if t.kind in ('determinant','eigen'):
            m=min(m,tuple(zip(*m,strict=True)))
        return (('matrix_basics',t.kind,m),)
    if item.matrix_task is not None:raise FamilyError('unsupported_family')
    if item.operation=='vector_geometry':
        if item.geometry is None or item.mode!='geometry' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        return (('vector_geometry',item.geometry.kind,geometry_signature(item.geometry)),)
    if item.geometry is not None:raise FamilyError('unsupported_family')
    if item.operation=='linear_inequality':
        if item.inequality is None or item.mode!='inequality' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        task=parse_inequality(item.inequality.wire())
        pairs=[]
        for c in task.clauses:
            a=c.left[0]-c.right[0];b=c.right[1]-c.left[1]
            if a:pairs.append((c.op if a>0 else INEQUALITY_FLIP[c.op],b/a))
            else:pairs.append((c.op,F((b>0)-(b<0))))
        return (('linear_inequality',task.kind,tuple(sorted(pairs))),)
    if item.inequality is not None:raise FamilyError('unsupported_family')
    if item.operation=='unit_circle':
        if item.unit_circle is None or item.mode!='unit_circle' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        t=parse_unit_circle(item.unit_circle.wire())
        return (('unit_circle',t.kind,t.function,t.target if t.angle_degrees is None else t.angle_degrees%360),)
    if item.unit_circle is not None:raise FamilyError('unsupported_family')
    if item.operation=='quadratic_surface':
        if item.surface is None or item.mode!='surface' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        task=parse_surface(item.surface.wire());c=task.coefficients
        signature=(c[1],c[3],c[4]) if task.kind=='partial_x' else c[1:] if task.kind=='gradient' else c
        return (('quadratic_surface',task.kind,task.at,signature),)
    if item.surface is not None:raise FamilyError('unsupported_family')
    if item.operation=='infinite_series':
        if item.series is None or item.mode!='series' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        task=parse_series(item.series.wire())
        return (('infinite_series',task.kind,task.parameter,task.first),)
    if item.series is not None:raise FamilyError('unsupported_family')
    if item.operation=='polynomial_area':
        if item.area is None or item.mode!='area' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        task=parse_area(item.area.wire());diff=task.difference
        # Swap the two curves or translate both together: same mathematical task.
        return (('polynomial_area',task.kind,task.bounds,min(diff,tuple(-x for x in diff))),)
    if item.area is not None:raise FamilyError('unsupported_family')
    if item.operation=='tangent_lines':
        if item.tangent is None or item.mode!='tangent' or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        task=parse_tangent(item.tangent.wire())
        return (('tangent_lines',task.kind,task.at,task.coefficients),)
    if item.tangent is not None:raise FamilyError('unsupported_family')
    if item.operation=='finite_limit':
        if item.limit is None or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence)) or item.expressions or item.parameter or item.parameter_base:raise FamilyError('unsupported_family')
        task=parse_limit(item.limit.wire())
        # Scaling numerator and denominator equally preserves the problem.
        first=tuple(c/task.denominator_scale for c in task.left) if task.kind=='removable' else task.left
        return (('finite_limit',task.kind,task.at,first,task.right,task.at_value),)
    if item.limit is not None:raise FamilyError('unsupported_family')
    if item.operation=='finite_sequence':
        if item.sequence is None or item.stats is not None or item.number is not None or item.finite is not None or item.system is not None or item.integral is not None or item.expressions:raise FamilyError('unsupported_family')
        task=parse_sequence(item.sequence.wire())
        return (('finite_sequence',task.kind,sequence_terms(task)),)
    if item.sequence is not None:raise FamilyError('unsupported_family')
    if item.operation=='descriptive_stats':
        if item.stats is None or item.number is not None or item.finite is not None or item.system is not None or item.integral is not None or item.expressions:raise FamilyError('unsupported_family')
        task=parse_stats(item.stats.wire())
        return (('descriptive_stats',task.kind,tuple(sorted(task.values))),)
    if item.stats is not None:raise FamilyError('unsupported_family')
    if item.operation=='number_theory':
        if item.number is None or item.finite is not None or item.system is not None or item.integral is not None or item.expressions:raise FamilyError('unsupported_family')
        task=parse_number_task(item.number.wire())
        if task.kind=='gcd_lcm':signature=(task.first,task.second)
        elif task.kind=='euclidean_remainder':signature=(task.dividend,task.modulus)
        else:signature=(task.base%task.modulus,task.exponent,task.modulus)
        return (('number_theory',task.kind,signature),)
    if item.operation=='finite_math':
        if item.finite is None or item.number is not None or item.system is not None or item.integral is not None or item.expressions:raise FamilyError('unsupported_family')
        task=parse_task(item.finite.wire());n=task.population;k=task.size;m=task.marked;d=task.draws;r=task.exactly
        if task.kind=='ordered_selection':signature=(n,k)
        elif task.kind=='unordered_selection':signature=(n,min(k,n-k))
        elif task.kind=='multiset_arrangements':signature=task.groups
        elif task.kind=='one_draw':signature=(F(m,n),)
        elif task.kind=='with_replacement':signature=(F(m,n),d,r)
        else:signature=(n,d,*min((m,r),(n-m,d-r)))
        return (('finite_math',task.kind,signature),)
    if item.operation=='integrate_polynomial':
        if item.integral is None or item.system is not None or item.finite is not None or item.number is not None or item.expressions:raise FamilyError('unsupported_family')
        integral=parse_integral(item.integral.wire())
        return (('polynomial_integral',integral.coefficients,integral.bounds),)
    if item.operation=='solve_system':
        if item.system is None or item.integral is not None or item.finite is not None or item.number is not None or item.expressions:raise FamilyError('unsupported_family')
        rref,_=reduce_with_transform(item.system)
        return (('linear_system',item.system.size,rref),)
    if item.system is not None or item.integral is not None or item.finite is not None or item.number is not None:raise FamilyError('unsupported_family')
    out=[]
    for expression in item.expressions:
        facts=_facts(expression,item.operation);o=Oracle()
        if facts[0]=='solve':out.append(('solve',o.monic(facts[1])))
        elif facts[0]=='critical':
            d=o.derivative(facts[1]);out.append(('critical',o.monic(d),1 if d[-1]>0 else -1))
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
        if family not in FAMILIES or tier not in TIERS:return False
        if family=='propositional-logic':
            if item.operation!='propositional_logic' or item.mode!='logic' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality,item.geometry,item.matrix_task,item.partition)) or not isinstance(item.logic,LogicTask):return False
            return logic_tier_suitable(item.logic,tier)
        if item.logic is not None:return False
        if family=='partition-probability':
            if item.operation!='partition_probability' or item.mode!='partition' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality,item.geometry,item.matrix_task)) or not isinstance(item.partition,Partition):return False
            return partition_tier_suitable(item.partition,tier)
        if item.partition is not None:return False
        if family=='matrix-basics':
            if item.operation!='matrix_basics' or item.mode!='matrix_task' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality,item.geometry)) or not isinstance(item.matrix_task,MatrixTask):return False
            return matrix_tier_suitable(item.matrix_task,tier)
        if item.matrix_task is not None:return False
        if family=='vector-geometry':
            if item.operation!='vector_geometry' or item.mode!='geometry' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle,item.inequality)) or not isinstance(item.geometry,GeometryTask):return False
            return geometry_tier_suitable(item.geometry,tier)
        if item.geometry is not None:return False
        if family=='linear-inequalities':
            if item.operation!='linear_inequality' or item.mode!='inequality' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface,item.unit_circle)) or not isinstance(item.inequality,InequalityTask):return False
            return inequality_tier_suitable(item.inequality,tier)
        if item.inequality is not None:return False
        if family=='unit-circle':
            if item.operation!='unit_circle' or item.mode!='unit_circle' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series,item.surface)) or not isinstance(item.unit_circle,UnitCircleTask):return False
            return unit_circle_tier_suitable(item.unit_circle,tier)
        if item.unit_circle is not None:return False
        if family=='quadratic-surfaces':
            if item.operation!='quadratic_surface' or item.mode!='surface' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area,item.series)) or not isinstance(item.surface,SurfaceTask):return False
            return surface_tier_suitable(item.surface,tier)
        if item.surface is not None:return False
        if family=='infinite-series':
            if item.operation!='infinite_series' or item.mode!='series' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent,item.area)) or not isinstance(item.series,SeriesTask):return False
            return series_tier_suitable(item.series,tier)
        if item.series is not None:return False
        if family=='polynomial-area':
            if item.operation!='polynomial_area' or item.mode!='area' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit,item.tangent)) or not isinstance(item.area,AreaTask):return False
            return area_tier_suitable(item.area,tier)
        if item.area is not None:return False
        if family=='tangent-lines':
            if item.operation!='tangent_lines' or item.mode!='tangent' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence,item.limit)) or not isinstance(item.tangent,TangentTask):return False
            return tangent_tier_suitable(item.tangent,tier)
        if item.tangent is not None:return False
        if family=='finite-limits':
            if item.operation!='finite_limit' or item.mode!='limit' or item.expressions or item.parameter or item.parameter_base or any(v is not None for v in (item.system,item.integral,item.finite,item.number,item.stats,item.sequence)) or not isinstance(item.limit,LimitTask):return False
            return limit_tier_suitable(item.limit,tier)
        if item.limit is not None:return False
        if family=='finite-sequences':
            if item.operation!='finite_sequence' or item.mode!='sequence' or item.expressions or item.parameter or item.parameter_base or item.system is not None or item.integral is not None or item.finite is not None or item.number is not None or item.stats is not None or not isinstance(item.sequence,SequenceTask):return False
            task=parse_sequence(item.sequence.wire())
            return (tier=='Easy' and task.kind=='arithmetic' and task.first.denominator==task.step.denominator==1 or tier=='Standard' and task.kind=='geometric' and task.first.denominator==task.step.denominator==1 and 0<=task.step<=4 or tier=='Challenge' and task.kind in ('arithmetic','geometric'))
        if item.sequence is not None:return False
        if family=='descriptive-statistics':
            if item.operation!='descriptive_stats' or item.mode!='stats' or item.expressions or item.parameter or item.parameter_base or item.system is not None or item.integral is not None or item.finite is not None or item.number is not None or not isinstance(item.stats,StatsTask):return False
            task=parse_stats(item.stats.wire())
            return (tier=='Easy' and task.kind=='center_range' and all(v.denominator==1 for v in task.values) or tier=='Standard' and task.kind=='population_variance' or tier=='Challenge' and task.kind=='sample_variance')
        if item.stats is not None:return False
        if family=='number-theory':
            if item.operation!='number_theory' or item.mode!='number' or item.expressions or item.parameter or item.parameter_base or item.system is not None or item.integral is not None or item.finite is not None or not isinstance(item.number,NumberTask):return False
            task=parse_number_task(item.number.wire())
            return (task.kind=='gcd_lcm' and tier=='Easy' or task.kind=='euclidean_remainder' and tier=='Standard' or task.kind=='modular_power' and task.exponent>=2 and tier=='Challenge')
        if family in ('counting','probability'):
            if item.operation!='finite_math' or item.mode!='finite' or item.expressions or item.parameter or item.parameter_base or item.system is not None or item.integral is not None or item.number is not None or not isinstance(item.finite,FiniteTask):return False
            task=parse_task(item.finite.wire());n=task.population;k=task.size
            if family=='counting':
                if tier=='Easy':return task.kind=='ordered_selection' and n>=2 and k>=2
                if tier=='Standard':return task.kind=='unordered_selection' and n>=4 and 2<=k<=n-2
                return task.kind=='multiset_arrangements' and len(task.groups)>=3 and max(task.groups)>1
            if tier=='Easy':return task.kind=='one_draw'
            if tier=='Standard':return task.kind=='with_replacement' and n>=2 and task.draws>=2
            return task.kind=='without_replacement' and n>=3 and task.draws>=2
        if family=='integral':
            if item.operation!='integrate_polynomial' or item.mode!='integral' or item.expressions or item.parameter or item.parameter_base or item.system is not None or item.finite is not None or item.number is not None or not isinstance(item.integral,Integral):return False
            integral=parse_integral(item.integral.wire());v=integral.coefficients;b=integral.bounds
            integer_coefficients=all(c.denominator==1 for c in v);nonzero=sum(bool(c) for c in v)
            if tier=='Easy':return b is None and integer_coefficients and nonzero==1
            if len(v)<3 or nonzero<2:return False
            if tier=='Standard':return integer_coefficients and b is not None and b[0]<b[1] and all(c.denominator==1 for c in b)
            return not integer_coefficients and (b is None or any(c.denominator>1 for c in b))
        if family=='system':
            if item.integral is not None or item.finite is not None or item.number is not None or item.operation!='solve_system' or item.mode!='system' or item.expressions or item.parameter or item.parameter_base or not isinstance(item.system,System):return False
            system=parse_system(item.system.wire());n=system.size
            if tier=='Challenge':return True
            if (tier=='Easy' and n!=2) or (tier=='Standard' and n!=3):return False
            a,b=system.coefficients,system.constants
            if any(v.denominator!=1 for row in a for v in row):return False
            d=determinant(a)
            if not d:return False
            solution=[determinant(tuple(tuple(b[i] if k==j else a[i][k] for k in range(n)) for i in range(n)))/d for j in range(n)]
            return all(v.denominator==1 for v in (*b,*solution)) if tier=='Easy' else any(v.denominator>1 for v in solution)
        if item.system is not None or item.integral is not None or item.finite is not None or item.number is not None or len(item.expressions)!=(3 if item.mode=='parameter' else 1):return False
        if item.mode not in ('ordinary','parameter','discriminant'):return False
        facts=[_facts(expr,item.operation) for expr in item.expressions]
        if item.mode=='parameter':
            if family!='quadratic' or tier!='Challenge' or len(item.parameter)!=3 or len(set(item.parameter))!=3 or len(item.parameter_base)!=2:return False
            a,b=item.parameter_base
            if a==0 or any(f[0]!='solve' or f[1]!=(F(k),F(b),F(a)) or f[3]!=ZERO for f,k in zip(facts,item.parameter)):return False
        elif item.parameter or item.parameter_base:return False
        if family=='critical' and item.mode!='ordinary':return False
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
                    roots=real_roots(fact[1]);
                    if a!=1 or d<=0 or len(roots.members)!=2 or any(s.b or s.a.denominator!=1 for s,_ in roots.members):return False
                if tier=='Standard' and not (a!=1 or d==0):return False
            elif family=='critical':
                if fact[0]!='critical':return False
                p=fact[1]
                roots=real_roots(Oracle().derivative(p));members=roots.members
                if tier=='Easy' and (len(p)!=3 or len(members)!=1 or members[0][1]!=1):return False
                if tier=='Standard' and (len(p)!=4 or len(members)!=2 or any(root.b or root.a.denominator!=1 or m!=1 for root,m in members)):return False
                if tier=='Challenge' and (len(p)!=4 or not (roots.kind=='empty' or len(members)==1 and members[0][1]==2 or len(members)==2 and all(root.b and m==1 for root,m in members))):return False
            else:
                if fact[0]=='chain':
                    if tier!='Challenge' or len(fact[2])<2 or len(fact[2])==2 and abs(fact[2][1])==1:return False
                elif fact[0]!='derivative' or tier=='Challenge':return False
                else:
                    nonconstant=sum(bool(c) for c in fact[1][1:]);
                    if nonconstant!=(1 if tier=='Easy' else 2):return False
                    if tier=='Easy' and fact[1][0]:return False
        return True
    except (ExactInputError,FamilyError,ValueError,TypeError,ZeroDivisionError,SystemError,IntegralError,FiniteMathError,NumberTheoryError,StatsError,SequenceError):return False


def template(item):
    """Only this exact structured data can be rendered; no prose suggestions."""
    if item.operation=='propositional_logic' and item.logic:
        t=item.logic.wire()
        if t['kind']=='evaluate':return f"Evaluate {t['left']} when p={str(t['assigned'][0]).lower()} and q={str(t['assigned'][1]).lower()}."
        if t['kind']=='classify':return f"Classify {t['left']} as a tautology, contradiction or contingent formula."
        return f"Are {t['left']} and {t['right']} logically equivalent? If not, give a counterexample."
    if item.operation=='partition_probability' and item.partition:
        t=item.partition;rows='; '.join(f"Box {'ABC'[i]}: {p} chance to choose, {r} chance of a marked token then" for i,(p,r) in enumerate(zip(t.priors,t.rates,strict=True)))
        asks={'joint':'Find the probability of choosing box '+('ABC'[t.target] if t.target is not None else '')+' and drawing a marked token.', 'total':'Find the total probability of drawing a marked token.', 'posterior':'Given that the token is marked, find the probability it came from box '+('ABC'[t.target] if t.target is not None else '')+'.'}
        return rows+'. '+asks[t.kind]
    if item.operation=='matrix_basics' and item.matrix_task:
        t=item.matrix_task;display='['+'; '.join(', '.join(map(str,row)) for row in t.matrix)+']'
        ask={'determinant':'Find the exact determinant.', 'inverse':'Find the exact inverse, or show that A is singular.', 'eigen':'Find all real eigenvalues and their multiplicities and eigenspace dimensions, or show that no real eigenvalues exist.'}
        return 'A = '+display+'. '+ask[t.kind]
    if item.operation=='vector_geometry' and item.geometry:
        t=item.geometry;named=['('+', '.join(map(str,v))+')' for v in t.vectors]
        if t.kind=='dot':return f'Given a = {named[0]} and b = {named[1]}, find the dot product a dot b.'
        if t.kind=='cross':return f'Given a = {named[0]} and b = {named[1]}, find the oriented cross product a cross b.'
        return f'Line r(t) = {named[0]} + t*{named[1]}, plane n dot r = {t.offset}, n = {named[2]}. Classify their intersection and find the parameter and point if unique.'
    if item.operation=='linear_inequality' and item.inequality:
        t=item.inequality
        statement=[_poly((c.left[1],c.left[0]))+' '+c.op+' '+_poly((c.right[1],c.right[0])) for c in t.clauses]
        return 'Solve over the reals: '+' AND '.join(statement)+'. State the exact solution set.'
    if item.operation=='unit_circle' and item.unit_circle:
        t=item.unit_circle
        if t.kind=='one_turn':return f'Find every angle x in [0, 2*pi) with {t.function}(x)={t.target}. Give exact radians.'
        if t.kind=='first_quadrant':return f'Find the exact value of {t.function}({t.angle_degrees} degrees), or state undefined.'
        q=F(t.angle_degrees,180)
        return f'Find the exact value of {t.function}(({q})*pi), or state undefined.'
    if item.operation=='quadratic_surface' and item.surface:
        t=item.surface
        action={'partial_x':'find the partial derivative with respect to x, holding y constant.',
                'gradient':'find the gradient in (x, y) component order.',
                'plane':'find the tangent plane to z=f(x,y).'}[t.kind]
        return f'For f(x,y)={_surface_formula(t.coefficients)} at (x,y)=({t.at[0]}, {t.at[1]}), '+action
    if item.operation=='infinite_series' and item.series:
        t=item.series
        if t.kind=='p_series':return f'Does the infinite series of 1/n^({t.parameter}) from n=1 converge? Classify and justify; no sum is requested.'
        return f'An infinite geometric series starts at {t.first} with common ratio {t.parameter}. Decide convergence and find its exact sum if convergent.'
    if item.operation=='polynomial_area' and item.area:
        t=item.area
        return f'Find the total geometric area between f(x)={_poly(t.first)} and g(x)={_poly(t.second)} on [{t.bounds[0]}, {t.bounds[1]}].'
    if item.operation=='tangent_lines' and item.tangent:
        t=item.tangent
        request={'slope':'find the point and the tangent slope.',
                 'tangent':'find the tangent line equation.',
                 'normal':'find the tangent and normal line equations.'}[t.kind]
        return f'For f(x)={_poly(t.coefficients)} at x={t.at}, '+request
    if item.operation=='finite_limit' and item.limit:
        t=item.limit
        if t.kind=='piecewise':
            value='undefined' if t.at_value is None else str(t.at_value)
            definition=f'f(x)={_poly(t.left)} for x<{t.at}; f(x)={_poly(t.right)} for x>{t.at}; f({t.at})={value}.'
        elif t.kind=='removable':
            definition=f'f(x)=({_poly(t.left)})/(({t.denominator_scale})*({_poly((-t.at,1))})) for x≠{t.at}; f({t.at}) is undefined.'
        else:
            definition=f'f(x)={_poly(t.left)}.'
        return definition+f' At x={t.at}, find the left and right limits, the two-sided limit if it exists, and decide continuity.'
    if item.operation=='finite_sequence' and item.sequence:
        t=item.sequence
        label='common difference' if t.kind=='arithmetic' else 'common multiplier'
        return f'Given the {t.kind} sequence with first term {t.first} and {label} {t.step}, find term {t.n} and the finite sum of the first {t.n} terms.'
    if item.operation=='descriptive_stats' and item.stats:
        t=item.stats
        data=', '.join(map(str,t.values))
        question=f'Given the exact data [{data}], find the arithmetic mean, median and range.'
        if t.kind=='population_variance':question+=' Also find the population variance, dividing the squared deviations by n.'
        elif t.kind=='sample_variance':question+=' Also find the sample variance, dividing the squared deviations by n−1.'
        return question
    if item.operation=='number_theory' and item.number:
        t=item.number
        if t.kind=='gcd_lcm':return f'Find the greatest common divisor (GCD) and least common multiple (LCM) of {t.first} and {t.second}.'
        if t.kind=='euclidean_remainder':return f'Find the integer quotient q and nonnegative remainder r such that {t.dividend} = {t.modulus} × q + r, with 0 ≤ r < {t.modulus}.'
        return f'Find the exact nonnegative residue of ({t.base})^{t.exponent} modulo {t.modulus}. Use modular remainders, not the unmodded power.'
    if item.operation=='finite_math' and item.finite:
        t=item.finite;n=t.population;k=t.size;m=t.marked;d=t.draws;r=t.exactly
        if t.kind=='ordered_selection':return f'From {n} distinct labelled tiles, arrange {k} in order with no repetition. How many different ordered selections are possible?'
        if t.kind=='unordered_selection':return f'Choose {k} distinct tiles from {n} labelled tiles. Order does not matter. How many different subsets are possible?'
        if t.kind=='multiset_arrangements':return 'Arrange all tiles from groups with counts '+', '.join(map(str,t.groups))+'. Tiles within a group are identical; groups are distinct. How many distinct ordered arrangements are possible?'
        base=f'A box contains {n} distinct labelled tokens, of which {m} are marked. '
        if t.kind=='one_draw':return base+'Draw one token uniformly at random. Find the exact probability that it is marked.'
        if t.kind=='with_replacement':return base+f'Make {d} independent uniform draws, returning the token after every draw. Find the exact probability of exactly {r} marked draws.'
        return base+f'Choose a uniformly random unordered subset of {d} distinct tokens, with no replacement. Find the exact probability that exactly {r} selected tokens are marked.'
    if item.operation=='integrate_polynomial' and item.integral:
        b=item.integral.bounds;f=_poly(item.integral.coefficients)
        return 'Find the indefinite integral with an arbitrary constant: integral ('+f+') dx.' if b is None else 'Evaluate the exact signed definite integral from '+str(b[0])+' to '+str(b[1])+' of ('+f+') dx.'
    if item.operation=='solve_system' and item.system:
        return 'Classify and solve the real linear system (augmented rows, variable order x, y'+(', z' if item.system.size==3 else '')+'): '+ '; '.join('['+', '.join(map(str,row[:-1]))+' | '+str(row[-1])+']' for row in item.system.augmented)
    if item.mode=='parameter':
        a,b=item.parameter_base
        return 'For each listed k in '+', '.join(map(str,item.parameter))+', classify the real roots of '+_poly((0,b,a))+'+k=0. '+ '; '.join(f'k={k}: {e}' for k,e in zip(item.parameter,item.expressions))
    if item.mode=='discriminant':return 'Use the discriminant to classify and solve over the reals: '+item.expressions[0]
    if item.operation=='critical_points':return 'Find every real stationary point (x, y) and classify it as a local maximum, local minimum, or stationary inflection. If none, state that. f(x) = '+item.expressions[0]
    return ('Solve over the reals: ' if item.operation=='solve' else 'Differentiate with respect to x (real domain; trigonometric arguments in radians): ')+item.expressions[0]
