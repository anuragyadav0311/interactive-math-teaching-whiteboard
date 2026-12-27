"""Bounded exact combinatorics/probability, independently enumerated oracles."""
import asyncio
from copy import deepcopy
from fractions import Fraction
from itertools import combinations, permutations, product
import json
import random

import pytest

from app.assistance.finite_math import FiniteMathError,FiniteTask,parse_task,solve_finite,verify_finite_result,VERSION


def proof(raw):
    task=parse_task(raw);checked=solve_finite(task)
    assert verify_finite_result(task,checked)==checked and checked['engine_version']==VERSION
    return checked


@pytest.mark.parametrize('raw,count',[
    ({'kind':'ordered_selection','population':7,'size':3},210),
    ({'kind':'unordered_selection','population':7,'size':3},35),
    ({'kind':'ordered_selection','population':0,'size':0},1),
    ({'kind':'unordered_selection','population':0,'size':0},1),
    ({'kind':'ordered_selection','population':32,'size':32},263130836933693530167218012160000000),
    ({'kind':'unordered_selection','population':32,'size':16},601080390),
    ({'kind':'multiset_arrangements','groups':[2,3,1]},60),
    ({'kind':'multiset_arrangements','groups':[1,1,1,1,1]},120),
    ({'kind':'multiset_arrangements','groups':[12,12]},2704156),
])
def test_known_exact_counts(raw,count):
    p=proof(raw);assert p['outcome']=='count' and p['count']==str(count)
    assert p['favourable'] is p['total'] is p['probability'] is None


@pytest.mark.parametrize('raw,favourable,total,probability',[
    ({'kind':'one_draw','population':12,'marked':5},5,12,'5/12'),
    ({'kind':'one_draw','population':7,'marked':0},0,7,'0'),
    ({'kind':'one_draw','population':7,'marked':7},7,7,'1'),
    ({'kind':'with_replacement','population':5,'marked':2,'draws':3,'exactly':2},36,125,'36/125'),
    ({'kind':'without_replacement','population':5,'marked':2,'draws':3,'exactly':2},3,10,'3/10'),
    ({'kind':'without_replacement','population':5,'marked':2,'draws':3,'exactly':3},0,10,'0'),
    ({'kind':'without_replacement','population':5,'marked':2,'draws':5,'exactly':2},1,1,'1'),
    ({'kind':'with_replacement','population':3,'marked':0,'draws':10,'exactly':0},59049,59049,'1'),
    ({'kind':'with_replacement','population':3,'marked':3,'draws':10,'exactly':9},0,59049,'0'),
    ({'kind':'without_replacement','population':1,'marked':0,'draws':1,'exactly':0},1,1,'1'),
])
def test_known_exact_probabilities(raw,favourable,total,probability):
    p=proof(raw);assert p['outcome']=='probability' and p['count'] is None
    assert (p['favourable'],p['total'],p['probability'])==(str(favourable),str(total),probability)


def test_small_count_oracle_enumerates_distinct_objects_and_multisets():
    for n in range(7):
        for k in range(n+1):
            assert proof({'kind':'ordered_selection','population':n,'size':k})['count']==str(len(list(permutations(range(n),k))))
            assert proof({'kind':'unordered_selection','population':n,'size':k})['count']==str(len(list(combinations(range(n),k))))
    for groups in ([1,2],[1,3,2],[2,2,2],[1,1,4,2],[2,2,2,2]):
        symbols=tuple(i for i,g in enumerate(groups) for _ in range(g))
        assert proof({'kind':'multiset_arrangements','groups':list(groups)})['count']==str(len(set(permutations(symbols))))


def test_exhaustive_small_labelled_outcome_count_oracle():
    for n in range(1,6):
        for m in range(n+1):
            for d in range(1,5):
                for replacement in (True,False):
                    if not replacement and d>n:continue
                    outcomes=list(product(range(n),repeat=d) if replacement else combinations(range(n),d))
                    for r in range(d+1):
                        count=sum(sum(i<m for i in outcome)==r for outcome in outcomes)
                        actual=proof({'kind':'with_replacement' if replacement else 'without_replacement','population':n,'marked':m,'draws':d,'exactly':r})
                        assert (actual['favourable'],actual['total'],actual['probability'])==(str(count),str(len(outcomes)),str(Fraction(count,len(outcomes))))


def test_random_bounded_probability_distribution_mass_is_exactly_one():
    rng=random.Random(231)
    for _ in range(80):
        n=rng.randint(1,32);m=rng.randint(0,n);d=rng.randint(1,min(10,n))
        for kind in ('with_replacement','without_replacement'):
            all_proofs=[proof({'kind':kind,'population':n,'marked':m,'draws':d,'exactly':r}) for r in range(d+1)]
            assert sum(Fraction(p['probability']) for p in all_proofs)==1
            assert len({p['total'] for p in all_proofs})==1
            assert sum(int(p['favourable']) for p in all_proofs)==int(all_proofs[0]['total'])


@pytest.mark.parametrize('raw',[
    {'kind':'ordered_selection','population':33,'size':1},
    {'kind':'ordered_selection','population':1,'size':2},
    {'kind':'unordered_selection','population':-1,'size':0},
    {'kind':'ordered_selection','population':True,'size':1},
    {'kind':'unordered_selection','population':3.0,'size':1},
    {'kind':'unordered_selection','population':'30','size':1},
    {'kind':'unordered_selection','population':5,'size':'2+1'},
    {'kind':'unordered_selection','population':5,'size':1,'script':'print()'},
    {'kind':'multiset_arrangements','groups':[25,1]},
    {'kind':'multiset_arrangements','groups':[0,1]},
    {'kind':'multiset_arrangements','groups':[12,13]},
    {'kind':'multiset_arrangements','groups':[1]*6},
    {'kind':'multiset_arrangements','groups':[1]},
    {'kind':'multiset_arrangements','groups':[1,True]},
    {'kind':'one_draw','population':0,'marked':0},
    {'kind':'one_draw','population':5,'marked':6},
    {'kind':'one_draw','population':5,'marked':2,'draws':1},
    {'kind':'with_replacement','population':3,'marked':1,'draws':11,'exactly':1},
    {'kind':'without_replacement','population':3,'marked':1,'draws':4,'exactly':0},
    {'kind':'without_replacement','population':3,'marked':1,'draws':2,'exactly':3},
    {'kind':'without_replacement','population':3,'marked':1,'draws':0,'exactly':0},
    {'kind':'normal_distribution','population':10,'marked':5},
    {'kind':[], 'population':10},
])
def test_strict_malformed_unsupported_and_out_of_bounds(raw):
    with pytest.raises(FiniteMathError):parse_task(raw)


def test_canonical_multiset_and_noncanonical_task_refused():
    task=parse_task({'kind':'multiset_arrangements','groups':[1,4,2]})
    assert task.wire()=={'kind':'multiset_arrangements','groups':[4,2,1]}
    assert solve_finite(task)['count']=='105'
    with pytest.raises(FiniteMathError):solve_finite(FiniteTask('multiset_arrangements',groups=(1,4,2)))
    with pytest.raises(FiniteMathError):solve_finite(FiniteTask('one_draw',population=5,marked=2,draws=2))


def test_forged_or_noncanonical_proof_cannot_be_accepted():
    task=parse_task({'kind':'without_replacement','population':5,'marked':2,'draws':3,'exactly':2});p=solve_finite(task)
    for key,value in [('favourable','4'),('total','11'),('probability','6/20'),('probability','03/10'),('probability','1/0'),('probability','3/9'),('probability','0'),('probability','1'),('probability','9'*10000),('probability',.3),('count','3'),('outcome','count'),('schema_version',True),('engine_version','forged')]:
        changed=deepcopy(p);changed[key]=value
        with pytest.raises(FiniteMathError):verify_finite_result(task,changed)
    changed=deepcopy(p);changed['task']['exactly']=1
    with pytest.raises(FiniteMathError):verify_finite_result(task,changed)
    # A valid proof for independent draws cannot be reused for no replacement.
    other=solve_finite(parse_task({'kind':'with_replacement','population':5,'marked':2,'draws':3,'exactly':2}))
    with pytest.raises(FiniteMathError):verify_finite_result(task,other)
    count=parse_task({'kind':'unordered_selection','population':7,'size':3});valid=solve_finite(count)
    for k,v in [('count','035'),('count',35),('count','36'),('favourable','35'),('outcome','probability')]:
        bad=deepcopy(valid);bad[k]=v
        with pytest.raises(FiniteMathError):verify_finite_result(count,bad)


def test_actual_isolated_worker_new_path_and_existing_paths():
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    async def invoke(payload):
        return await run_subprocess(worker_command(),json.dumps(payload).encode(),deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
    async def scenario():
        task=parse_task({'kind':'without_replacement','population':8,'marked':3,'draws':4,'exactly':2})
        result=await invoke({'action':'check_finite','finite':task.wire()});assert result['status']=='checked',result
        assert verify_finite_result(task,result['checked'])==solve_finite(task)
        assert (await invoke({'action':'check_finite','finite':task.wire(),'expression':'1+1'}))['status']=='error'
        assert (await invoke({'action':'check_finite','finite':{'kind':'one_draw','population':0,'marked':0}}))=={'status':'unsupported','reason':'unsupported_finite_math'}
        for request in (
            {'action':'check_system','system':{'coefficients':[['1','0'],['0','1']],'constants':['2','3']}},
            {'action':'check_integral','integral':{'coefficients':['1','2'],'bounds':['0','1']}},
            {'action':'check','text':'x+1=2','operation':'solve','variables':['x'],'domain':{'kind':'reals'},'units':[],'plot_cap':512,'plot_literal':10**12},
        ):assert (await invoke(request))['status']=='checked'
    asyncio.run(scenario())
