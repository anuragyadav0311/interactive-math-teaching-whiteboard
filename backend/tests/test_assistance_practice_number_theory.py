"""Private source-backed number theory across all three tiers, with exact proof."""
import asyncio
import json
from pathlib import Path
from math import gcd
import pytest

from app.assistance.number_theory import parse_number_task,solve_number,verify_number_result
from app.assistance.practice import candidate,eligible,fingerprint,FAMILIES,Candidate
from app.assistance.descriptive_stats import parse_stats,verify_stats_result
from app.assistance.practice_corpus import load_sections,corpus_candidate,REVISION
from app.assistance.practice_curriculum import REVISION as CURRICULUM_REVISION
from app.assistance.finite_math import parse_task,verify_finite_result
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

SOURCE='demorgan-1858-number-theory';TOPIC='elementary-number-theory'
FIXTURE=Path(__file__).with_name('fixtures')/'assistance-number-theory-proofs.json'


def test_frontend_exact_fixture_bound_to_actual_solver():
    records=json.loads(FIXTURE.read_text());assert len(records)==8
    for record in records:
        task=parse_number_task(record['task']);assert verify_number_result(task,record)==solve_number(task)==record


@pytest.mark.parametrize('tier',['Easy','Standard','Challenge'])
def test_original_source_recipe_bounds_classes_and_dedup(tier):
    section=load_sections()[SOURCE]
    for seed in range(20):
        used=set();classes=set()
        for index in range(10):
            generic=candidate('number-theory',tier,seed,index,0,0);assert eligible(generic,'number-theory',tier)
            for attempt in range(8):
                proposed=corpus_candidate(section,tier,seed,index,0,attempt);sig=fingerprint(proposed)
                if set(sig)&used:continue
                assert eligible(proposed,'number-theory',tier)
                p=solve_number(proposed.number);assert verify_number_result(proposed.number,p)==p
                if tier=='Challenge':
                    t=proposed.number;classes.add(gcd(t.base,t.modulus)==1)
                    assert t.exponent>=1000
                elif tier=='Easy':classes.add(p['gcd']==1)
                else:classes.add(p['remainder']==0)
                used.update(sig);break
            else:pytest.fail('Original source-backed number-theory recipe exhausted unique candidates.')
        assert len(used)==10 and classes=={True,False}
    # Mathematically identical ordered pair or modular base is duplicate.
    def sig(raw):return fingerprint(Candidate('number_theory',(),mode='number',number=parse_number_task(raw)))
    assert sig({'kind':'gcd_lcm','first':16,'second':36})==sig({'kind':'gcd_lcm','first':36,'second':16})
    assert sig({'kind':'modular_power','base':-3,'exponent':100,'modulus':8})==sig({'kind':'modular_power','base':5,'exponent':100,'modulus':8})


@pytest.mark.parametrize('tier,edit,expected',[
    ('Easy',{'kind':'gcd_lcm','first':36,'second':54},{'gcd':18,'lcm':108}),
    ('Standard',{'kind':'euclidean_remainder','dividend':-239,'modulus':13},{'quotient':-19,'remainder':8}),
    ('Challenge',{'kind':'modular_power','base':2,'exponent':1000000000,'modulus':8},{'remainder':0,'cycle_start':3,'cycle_length':1}),
])
def test_actual_curriculum_private_number_task_and_fresh_verified_edit(client,classroom,monkeypatch,tier,edit,expected):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['number-theory'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for user,code in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,user,'practice',request).status_code==code
    for bad in ({'families':['linear']},{'source_section_id':SOURCE},{'curriculum_topic_id':'proof-counting'}):assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    response=call(client,room,owner,'practice',request);assert response.status_code==200,response.text
    assert response.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,response.json());assert job['status']=='ready',job
    assert job['source_section_id']==SOURCE and job['source_section_revision']==REVISION and job['curriculum_revision']==CURRICULUM_REVISION and job['curriculum_topic_id']==TOPIC
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    for item in job['items']:
        assert item['problem']['operation']=='number_theory' and item['problem']['expressions']==[]
        assert item['keys'][0]['discriminant'] is None and verify_number_result(parse_number_task(item['problem']['number']),item['keys'][0]['number_checked'])
    first=job['items'][0];args={'item_id':first['item_id'],'revision':first['revision']}
    for bad in ({'kind':'gcd_lcm','first':0,'second':2},{'kind':'euclidean_remainder','dividend':-5,'modulus':0},{'kind':'gcd_lcm','first':True,'second':3},{'kind':'modular_power','base':2,'exponent':10**9+1,'modulus':8},{'kind':'modular_power','base':2,'exponent':'2^3','modulus':7},{'kind':'gcd_lcm','first':3,'second':4,'other':None}):
        assert call(client,room,owner,'practice',action(job,'edit',**args,number=bad)).status_code==422
    assert call(client,room,owner,'practice',action(job,'edit',**args,expression='2+2')).status_code==422
    edit_request=action(job,'edit',**args,number=edit);reply=call(client,room,owner,'practice',edit_request)
    assert reply.status_code==200,reply.text;assert reply.json()['items'][0]['keys']==[]
    new=wait(client,room,owner,reply.json());assert new['status']=='ready',new
    new_item=new['items'][0];assert new_item['problem']['number']==parse_number_task(edit).wire()
    assert all(new_item['keys'][0]['number_checked'][key]==value for key,value in expected.items()) and new_item['revision']==args['revision']+1
    assert call(client,room,owner,'practice',edit_request).json()['items'][0]==new_item
    assert call(client,room,owner,'practice',action(new,'cancel')).json()['status']=='cancelled'


def test_forged_number_worker_never_gets_a_verified_key(monkeypatch):
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['number-theory'],tier='Challenge');scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_number' and set(payload)=={'action','number'}
                checked=solve_number(parse_number_task(payload['number']));checked['remainder']=1000
                asyncio.create_task(complete({'status':'checked','checked':checked}))
        async def authorize():return True
        store=PracticeStore();job=store.start(scope,parse(json.dumps(request).encode()),Forged(),authorize)
        await next(iter(store.tasks));cur=store.act(scope,parse(json.dumps(action(job,'status')).encode()),Forged(),authorize)
        assert cur['status']=='partial' and cur['verified_count']==0 and all(not i['keys'] for i in cur['items'])
        await store.close()
    asyncio.run(run())


def test_actual_ten_family_mixed_set_preserves_all_prior_keys(client,classroom,monkeypatch):
    owner,room,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    prior=[f for f in FAMILIES if f not in ('finite-sequences','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic')]
    reply=call(client,room,owner,'practice',start(families=prior,tier='Challenge',count=10,seed=43));assert reply.status_code==200,reply.text
    job=wait(client,room,owner,reply.json());assert job['status']=='ready',job
    assert {i['family'] for i in job['items']}==set(prior)
    for item in job['items']:
        if item['family']=='descriptive-statistics':assert verify_stats_result(parse_stats(item['problem']['stats']),item['keys'][0]['stats_checked'])
        elif item['family']=='number-theory':assert verify_number_result(parse_number_task(item['problem']['number']),item['keys'][0]['number_checked'])
        elif item['family'] in ('counting','probability'):assert verify_finite_result(parse_task(item['problem']['finite']),item['keys'][0]['finite_checked'])
        elif item['family']=='system':assert item['keys'][0]['system_checked']['kind']=='linear_system_checked'
        elif item['family']=='integral':assert item['keys'][0]['integral_checked']['kind']=='polynomial_integral_checked'
        else:assert all(k['checked']['status']=='exact_checked' for k in item['keys'])
    assert call(client,room,owner,'practice',action(job,'cancel')).json()['status']=='cancelled'
