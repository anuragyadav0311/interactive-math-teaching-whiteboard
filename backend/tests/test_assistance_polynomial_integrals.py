"""Exact structured polynomial integration and proof forgery regressions."""
import asyncio
from copy import deepcopy
from fractions import Fraction as F
import json
import random

import pytest
import sympy as sp

from app.assistance.polynomial_integrals import (
    IntegralError, parse_integral, solve_integral, verify_integral_result,
    verify_symbolic_identity, VERSION,
)


def integral(coefficients,bounds=None):
    return parse_integral({'coefficients':[str(v) for v in coefficients],
                           'bounds':None if bounds is None else [str(x) for x in bounds]})


@pytest.mark.parametrize('coefficients,bounds,primitive,endpoints,value',[
    ([0,0,3],None,['0','0','0','1'],None,None),
    ([3,2],(0,4),['0','3','1'],['0','28'],'28'),
    ([-5],(-2,3),['0','-5'],['10','-15'],'-25'),
    ([0,1],(3,-2),['0','0','1/2'],['9/2','2'],'-5/2'),
    ([2,0,3],(2,2),['0','2','0','1'],['12','12'],'0'),
    ([0],None,['0'],None,None),
    ([0,0],(-2,5),['0'],['0','0'],'0'),
    ([F(1,2),F(2,3)],(F(-1,2),F(3,2)),['0','1/2','1/3'],['-1/6','3/2'],'5/3'),
    ([0,0,0,0,0,0,7],(-1,1),['0','0','0','0','0','0','0','1'],['-1','1'],'2'),
])
def test_exact_known_answers(coefficients,bounds,primitive,endpoints,value):
    p=integral(coefficients,bounds);receipt=solve_integral(p)
    assert receipt['engine_version']==VERSION
    assert receipt['primitive']==primitive and receipt['endpoints']==endpoints and receipt['value']==value
    assert receipt['constant']==('arbitrary_real' if bounds is None else None)
    assert verify_integral_result(p,receipt)==verify_symbolic_identity(p,receipt)==receipt


def test_random_bounded_exact_independent_integrate_oracle():
    rng=random.Random(439);x=sp.Symbol('x',real=True)
    for i in range(104):
        c=[F(rng.randint(-11,11),rng.choice((1,2,3,4,7))) for _ in range(rng.randrange(1,8))]
        bounds=None if i%3==0 else tuple(F(rng.randint(-11,11),rng.choice((1,2,3,4))) for _ in range(2))
        p=integral(c,bounds);receipt=solve_integral(p)
        expr=sum(sp.Rational(t.numerator,t.denominator)*x**j for j,t in enumerate(c))
        independent=sp.integrate(expr,x)
        primary=sum(sp.Rational(t)*x**j for j,t in enumerate(receipt['primitive']))
        assert independent==primary
        if bounds is not None:
            a,b=(sp.Rational(q.numerator,q.denominator) for q in bounds)
            assert sp.integrate(expr,(x,a,b))==sp.Rational(receipt['value'])
        assert verify_integral_result(p,receipt)==verify_symbolic_identity(p,receipt)==receipt


@pytest.mark.parametrize('raw',[
    {'coefficients':[],'bounds':None},
    {'coefficients':['1']*8,'bounds':None},
    {'coefficients':['x'],'bounds':None},
    {'coefficients':['1/x'],'bounds':None},
    {'coefficients':['sqrt(2)'],'bounds':None},
    {'coefficients':['1/0'],'bounds':None},
    {'coefficients':['2/257'],'bounds':None},
    {'coefficients':['4097'],'bounds':None},
    {'coefficients':['0/999'],'bounds':None},
    {'coefficients':[True],'bounds':None},
    {'coefficients':['-0'],'bounds':None},
    {'coefficients':['1e2'],'bounds':None},
    {'coefficients':['9'*100000],'bounds':None},
    {'coefficients':['1'],'bounds':['-inf','1']},
    {'coefficients':['1'],'bounds':['0','17']},
    {'coefficients':['1'],'bounds':['-17','0']},
    {'coefficients':['1'],'bounds':['1/0','1']},
    {'coefficients':['1'],'bounds':['0']},
    {'coefficients':['1'],'bounds':None,'expression':'1/x'},
    {'coefficients':['1'],'bounds':['0','1'],'variable':'y'},
])
def test_reject_unsupported_grammar_bounds_and_domains(raw):
    with pytest.raises(IntegralError):parse_integral(raw)


def test_canonicalization_and_large_supported_finite_bounds():
    p=parse_integral({'coefficients':['2/4','0/2','1/2','0'],'bounds':['-16','32/2']})
    assert p.wire()=={'coefficients':['1/2','0','1/2'],'bounds':['-16','16']}
    assert solve_integral(p)['value']=='4144/3'
    p=integral([F(4096,251),F(-4095,253),F(4093,241),F(4092,239),F(4091,233),F(4089,229),F(4087,227)],(F(-4093,256),F(4091,256)))
    assert verify_symbolic_identity(p,solve_integral(p))


def test_exact_proof_tampering_refused():
    p=integral([2,3],(F(-1,2),F(3,2)));proof=solve_integral(p)
    q=integral([2,3]);indefinite=solve_integral(q)
    for source,raw,path,changed in [
        (p,proof,['primitive',0],'1'),(p,proof,['primitive',1],'3'),(p,proof,['primitive',2],'1'),
        (p,proof,['primitive',1],'4/2'),(p,proof,['primitive'],['0','2','3/2','0']),
        (p,proof,['endpoints',0],'0'),(p,proof,['endpoints'],None),
        (p,proof,['value'],'999'),(p,proof,['value'],True),(p,proof,['constant'],'arbitrary_real'),
        (p,proof,['integral','coefficients',0],'1'),(p,proof,['integral','bounds'],['3/2','-1/2']),
        (p,proof,['schema_version'],True),(p,proof,['engine_version'],'forged'),
        (q,indefinite,['constant'],None),(q,indefinite,['value'],'0'),(q,indefinite,['endpoints'],['0','0']),
    ]:
        tampered=deepcopy(raw);target=tampered
        for k in path[:-1]:target=target[k]
        target[path[-1]]=changed
        with pytest.raises(IntegralError):verify_integral_result(source,tampered)


def test_actual_isolated_worker_separate_structured_path_and_old_paths():
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    p=integral([0,3,-5],(2,-1))
    async def invoke(payload):
        return await run_subprocess(worker_command(),json.dumps(payload).encode(),deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
    async def scenario():
        result=await invoke({'action':'check_integral','integral':p.wire()})
        assert result['status']=='checked',result
        assert verify_integral_result(p,result['checked'])==solve_integral(p)
        assert (await invoke({'action':'check_integral','integral':p.wire(),'expression':'1/x'}))['status']=='error'
        assert (await invoke({'action':'check_integral','integral':{'coefficients':['1/x'],'bounds':None}}))=={'status':'unsupported','reason':'unsupported_integral'}
        system={'action':'check_system','system':{'coefficients':[['1','0'],['0','1']],'constants':['2','3']}}
        assert (await invoke(system))['status']=='checked'
        expression={'action':'check','text':'x+1=2','operation':'solve','variables':['x'],'domain':{'kind':'reals'},'units':[],'plot_cap':512,'plot_literal':10**12}
        assert (await invoke(expression))['status']=='checked'
        assert (await invoke({**expression,'integral':p.wire()}))['status']=='error'
    asyncio.run(scenario())
