"""Exact educational number theory: independent bounded certificates and controls."""
import asyncio
from copy import deepcopy
from fractions import Fraction
import json
import random
import pytest
from app.assistance.number_theory import NumberTheoryError,NumberTask,parse_number_task,solve_number,verify_number_result


def proof(data):
    task=parse_number_task(data);p=solve_number(task)
    assert verify_number_result(task,p)==p
    return p


@pytest.mark.parametrize('a,b,g,l',[(1,1,1,1),(1,512,1,512),(36,54,18,108),(12,35,1,420),(512,511,1,261632),(512,256,256,512),(512,512,512,512)])
def test_exact_gcd_and_lcm(a,b,g,l):
    p=proof({'kind':'gcd_lcm','first':a,'second':b});assert (p['gcd'],p['lcm'])==(g,l)
    assert p['task']['first']>=p['task']['second'];assert p['quotient'] is p['remainder'] is None


@pytest.mark.parametrize('x,m,q,r',[(0,7,0,0),(99,8,12,3),(-99,8,-13,5),(-100,5,-20,0),(9999,97,103,8),(-9999,2,-5000,1)])
def test_exact_canonical_signed_division(x,m,q,r):
    p=proof({'kind':'euclidean_remainder','dividend':x,'modulus':m});assert (p['quotient'],p['remainder'])==(q,r)


@pytest.mark.parametrize('base,exp,m,r,start,period',[(7,999999999,5,3,0,4),(2,1,8,2,3,1),(2,1000000000,8,0,3,1),(6,1000000000,12,0,2,1),(-3,3,7,1,0,3),(0,1,97,0,1,1),(-9999,1000000000,97,1,0,16)])
def test_exact_large_modular_powers(base,exp,m,r,start,period):
    p=proof({'kind':'modular_power','base':base,'exponent':exp,'modulus':m});assert (p['remainder'],p['cycle_start'],p['cycle_length'])==(r,start,period)


def test_exhaustive_small_independent_integer_oracles():
    for a in range(1,37):
        for b in range(1,37):
            first=Fraction(a,b);p=proof({'kind':'gcd_lcm','first':a,'second':b});assert p['gcd']==a//first.numerator and p['lcm']==first.numerator*b
    for x in range(-25,26):
        for m in range(2,15):
            p=proof({'kind':'euclidean_remainder','dividend':x,'modulus':m})
            assert p['remainder']==x-p['quotient']*m and p['quotient']*m<=x<(p['quotient']+1)*m
    for a in range(-8,9):
        for m in range(2,14):
            for e in range(1,23):
                p=proof({'kind':'modular_power','base':a,'exponent':e,'modulus':m});assert p['remainder']==a**e%m
                assert p['cycle_start']+p['cycle_length']<=m


def test_large_random_modular_cycle_complete_and_exact():
    rng=random.Random(876)
    for _ in range(250):
        a=rng.randint(-9999,9999);m=rng.randint(2,97);e=rng.randint(1,10**9)
        p=proof({'kind':'modular_power','base':a,'exponent':e,'modulus':m});s,l=p['cycle_start'],p['cycle_length']
        direct=[a**k%m for k in range(s+l+1)]
        assert len(set(direct[:-1]))==len(direct)-1 and direct[-1]==direct[s]
        idx=e if e<s else s+(e-s)%l;assert p['remainder']==direct[idx]


@pytest.mark.parametrize('bad',[
    {'kind':'gcd_lcm','first':False,'second':1},{'kind':'gcd_lcm','first':513,'second':1},
    {'kind':'gcd_lcm','first':0,'second':1},{'kind':'gcd_lcm','first':'2','second':1},
    {'kind':'gcd_lcm','first':2,'second':1,'extra':0},{'kind':'euclidean_remainder','dividend':10000,'modulus':2},
    {'kind':'euclidean_remainder','dividend':-10000,'modulus':97},{'kind':'euclidean_remainder','dividend':1,'modulus':1},
    {'kind':'euclidean_remainder','dividend':1,'modulus':98},{'kind':'modular_power','base':0,'exponent':0,'modulus':5},
    {'kind':'modular_power','base':2,'exponent':-1,'modulus':5},{'kind':'modular_power','base':2,'exponent':10**9+1,'modulus':5},
    {'kind':'modular_power','base':2,'exponent':True,'modulus':5},{'kind':'modular_power','base':2,'exponent':'2^3','modulus':5},
    {'kind':'modular_power','base':2,'exponent':2,'modulus':0},{'kind':'crt','first':1,'second':2},
])
def test_strict_unsupported_bounds(bad):
    with pytest.raises(NumberTheoryError):parse_number_task(bad)


def test_forged_proofs_and_unrelated_input_fail_closed():
    for data,changes in [({'kind':'gcd_lcm','first':18,'second':12}, [('gcd',3),('lcm',72),('gcd',True),('remainder',0)]),
        ({'kind':'euclidean_remainder','dividend':-13,'modulus':5}, [('quotient',-2),('remainder',-3),('remainder',7),('gcd',1)]),
        ({'kind':'modular_power','base':2,'exponent':25,'modulus':8}, [('remainder',2),('cycle_start',0),('cycle_length',2),('quotient',0),('schema_version',True),('engine_version','forged')])]:
        task=parse_number_task(data);p=solve_number(task)
        for k,v in changes:
            bad=deepcopy(p);bad[k]=v
            with pytest.raises(NumberTheoryError):verify_number_result(task,bad)
        for key in data:
            if key=='kind':continue
            bad=deepcopy(p);bad['task'][key]+=1
            with pytest.raises(NumberTheoryError):verify_number_result(task,bad)
    with pytest.raises(NumberTheoryError):solve_number(NumberTask('gcd_lcm',first=2,second=3))
    with pytest.raises(NumberTheoryError):solve_number(NumberTask('euclidean_remainder',dividend=1,modulus=2,exponent=1))


def test_actual_isolated_worker_preserves_all_old_actions():
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    async def invoke(payload):
        return await run_subprocess(worker_command(),json.dumps(payload).encode(),deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
    async def scenario():
        for data in ({'kind':'gcd_lcm','first':42,'second':32},{'kind':'euclidean_remainder','dividend':-239,'modulus':13},{'kind':'modular_power','base':2,'exponent':999999999,'modulus':12}):
            task=parse_number_task(data);out=await invoke({'action':'check_number','number':task.wire()});assert out['status']=='checked',out
            assert verify_number_result(task,out['checked'])==solve_number(task)
        assert (await invoke({'action':'check_number','number':{'kind':'gcd_lcm','first':0,'second':2}}))=={'status':'unsupported','reason':'unsupported_number_theory'}
        assert (await invoke({'action':'check_number','number':{'kind':'gcd_lcm','first':2,'second':3},'expression':'1+2'}))['status']=='error'
        for request in ({'action':'check_finite','finite':{'kind':'one_draw','population':4,'marked':2}},
                        {'action':'check_system','system':{'coefficients':[['1','0'],['0','1']],'constants':['2','3']}},
                        {'action':'check_integral','integral':{'coefficients':['1','2'],'bounds':['0','1']}},
                        {'action':'check','text':'x+1=2','operation':'solve','variables':['x'],'domain':{'kind':'reals'},'units':[],'plot_cap':512,'plot_literal':10**12}):
            assert (await invoke(request))['status']=='checked'
    asyncio.run(scenario())
