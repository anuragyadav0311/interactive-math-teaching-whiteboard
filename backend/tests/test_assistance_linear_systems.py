"""Independent exact structured system solver, not an arbitrary math parser."""
import asyncio
from copy import deepcopy
from fractions import Fraction as F
import itertools
import json
import random

import pytest
import sympy as sp

from app.assistance.linear_systems import (
    SystemError, parse_system, solve_system, verify_system_result, rank_minors,
    determinant, VERSION
)


def system(a,b):
    return parse_system({'coefficients':[[str(v) for v in row] for row in a],
                         'constants':[str(v) for v in b]})


@pytest.mark.parametrize('a,b,classification,ranks,part,basis',[
    ([[2,1],[1,-1]],[7,2],'unique',(2,2),['3','1'],[]),
    ([[F(1,2),F(1,3)],[F(1,4),F(-1,2)]],[F(1,3),F(3,4)],'unique',(2,2),['5/4','-7/8'],[]),
    ([[0,1,2],[1,0,1],[2,1,0]],[7,3,5],'unique',(3,3),['1','3','2'],[]),
    ([[1,2],[2,4]],[3,6],'underdetermined',(1,1),['3','0'],[['-2','1']]),
    ([[1,2],[2,4]],[3,7],'inconsistent',(1,2),None,[]),
    ([[0,0],[0,0]],[0,0],'underdetermined',(0,0),['0','0'],[['1','0'],['0','1']]),
    ([[0,0],[0,0]],[0,1],'inconsistent',(0,1),None,[]),
    ([[1,2,3],[2,4,6],[-1,-2,-3]],[7,14,-7],'underdetermined',(1,1),['7','0','0'],[['-2','1','0'],['-3','0','1']]),
    ([[1,2,3],[2,4,6],[-1,-2,-3]],[7,14,-8],'inconsistent',(1,2),None,[]),
    ([[1,0,2],[0,1,-3],[1,1,-1]],[4,-2,2],'underdetermined',(2,2),['4','-2','0'],[['-2','3','1']]),
    ([[0,1,0],[0,0,1],[0,1,1]],[2,3,6],'inconsistent',(2,3),None,[]),
])
def test_exact_system_known_answers(a,b,classification,ranks,part,basis):
    s=system(a,b);proof=solve_system(s)
    assert proof['classification']==classification
    assert (proof['rank_coefficient'],proof['rank_augmented'])==ranks
    assert proof['particular']==part
    assert proof['basis']==basis
    assert proof['engine_version']==VERSION
    assert verify_system_result(s,proof)==proof
    assert (proof['contradiction'] is not None)==(classification=='inconsistent')


def test_random_bounded_exact_oracle_matches_independent_sympy_rank():
    rng=random.Random(137)
    for n in (2,3):
        for index in range(60):
            a=[[F(rng.randint(-7,7),rng.choice((1,2,4))) for _ in range(n)] for _ in range(n)]
            x=[F(rng.randint(-5,5),rng.choice((1,2,3))) for _ in range(n)]
            if index%3:
                a[-1]=list(a[0]) # force rank deficiency, including zero pivots
            b=[sum((v*w for v,w in zip(row,x,strict=True)),F(0)) for row in a]
            if index%3==2:b[-1]+=1
            s=system(a,b);p=solve_system(s)
            A=sp.Matrix(a);aug=A.row_join(sp.Matrix(b))
            ra,rb=A.rank(),aug.rank()
            assert (p['rank_coefficient'],p['rank_augmented'])==(ra,rb)
            assert p['classification']==('inconsistent' if rb>ra else 'unique' if ra==n else 'underdetermined')
            if p['particular'] is not None:assert A*sp.Matrix([sp.Rational(v) for v in p['particular']])==sp.Matrix(b)
            for v in p['basis']:assert A*sp.Matrix([sp.Rational(x) for x in v])==sp.zeros(n,1)
            assert verify_system_result(s,p)==p


@pytest.mark.parametrize('raw',[
    {'coefficients':[['1','0'],['0','1']],'constants':['1']},
    {'coefficients':[['1','0'],['0']],'constants':['1','2']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','2'],'url':'https://example.test'},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','2.0']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','1/0']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','4097']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','1/257']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','8192/2']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','0/999']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','1e2']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','sqrt(2)']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1',True]},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','__import__("os")']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','-0']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','02']},
    {'coefficients':[['1','0'],['0','1']],'constants':['1','9'*100000]},
])
def test_rejects_untrusted_or_unbounded_matrix(raw):
    with pytest.raises(SystemError):parse_system(raw)


def test_proof_tampering_and_forged_complete_solutions_are_rejected():
    unique=system([[2,1],[1,-1]],[7,2]);proof=solve_system(unique)
    singular=system([[1,2,3],[2,4,6],[-1,-2,-3]],[7,14,-7]);under=solve_system(singular)
    impossible=system([[1,2],[2,4]],[3,7]);inc=solve_system(impossible)
    def change(source,*path):
        v=deepcopy(source);target=v
        for key in path[:-2]:target=target[key]
        target[path[-2]]=path[-1];return v
    for s,p in [
        (unique,change(proof,'particular',0,'4')),
        (unique,change(proof,'rank_coefficient',1)),
        (unique,change(proof,'rank_coefficient',True)),
        (unique,change(proof,'rref',0,0,'2')),
        (unique,change(proof,'transform',0,0,'0')),
        (unique,change(proof,'classification','underdetermined')),
        (unique,change(proof,'system','constants',0,'6')),
        (unique,change(proof,'engine_version','forged')),
        (unique,change(proof,'particular',0,'6/2')), # noncanonical proof
        (singular,change(under,'basis',[])),
        (singular,change(under,'basis',0,['0','0','0'])),
        (singular,change(under,'basis',1,under['basis'][0])),
        (singular,change(under,'particular',0,'8')),
        (impossible,change(inc,'contradiction',['0','0'])),
        (impossible,change(inc,'contradiction',['1','1'])),
        (impossible,change(inc,'basis',[['1','0']])),
    ]:
        with pytest.raises(SystemError):verify_system_result(s,p)


def test_canonical_input_fraction_and_independent_determinants():
    s=parse_system({'coefficients':[['2/4','0/2'],['0','1']],'constants':['6/2','4']})
    assert s.wire()=={'coefficients':[['1/2','0'],['0','1']],'constants':['3','4']}
    assert determinant(s.coefficients)==F(1,2)
    assert rank_minors(s.augmented)==2
    assert solve_system(s)['particular']==['6','4']


def test_actual_isolated_worker_has_structured_path_and_refuses_extra_fields():
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    s=system([[1,2],[2,4]],[3,7])
    async def invoke(payload):
        return await run_subprocess(worker_command(),json.dumps(payload).encode(),deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
    async def scenario():
        out=await invoke({'action':'check_system','system':s.wire()})
        assert out['status']=='checked',out
        assert verify_system_result(s,out['checked'])['classification']=='inconsistent'
        assert (await invoke({'action':'check_system','system':s.wire(),'text':'x+1'}))['status']=='error'
        invalid=await invoke({'action':'check_system','system':{'coefficients':[['1','0'],['0','1']],'constants':['1','1/0']}})
        assert invalid=={'status':'unsupported','reason':'unsupported_system'}
        # Preserve the original one-variable action and reject system data there.
        expression={'action':'check','text':'x+1=2','operation':'solve','variables':['x'],'domain':{'kind':'reals'},'units':[],'plot_cap':512,'plot_literal':10**12}
        assert (await invoke(expression))['status']=='checked'
        assert (await invoke({**expression,'system':s.wire()}))['status']=='error'
    asyncio.run(scenario())
