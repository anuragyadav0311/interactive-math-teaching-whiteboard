"""Actual private source-backed counting/probability and typed exact edits."""
import asyncio
import json
from pathlib import Path
import pytest

from app.assistance.finite_math import parse_task,solve_finite,verify_finite_result
from app.assistance.practice import candidate,eligible,fingerprint,FAMILIES
from app.assistance.practice_corpus import load_sections,corpus_candidate,REVISION
from app.assistance.practice_curriculum import REVISION as CURRICULUM_REVISION
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

SOURCES={'counting':'demorgan-1858-counting','probability':'jevons-1883-finite-probability'}
FIXTURE=Path(__file__).with_name('fixtures')/'assistance-finite-math-proofs.json'


def test_frontend_exact_fixture_bound_to_actual_solver():
    records=json.loads(FIXTURE.read_text());assert len(records)==8
    for record in records:
        task=parse_task(record['task']);assert verify_finite_result(task,record)==solve_finite(task)==record


@pytest.mark.parametrize('family',list(SOURCES))
@pytest.mark.parametrize('tier',['Easy','Standard','Challenge'])
def test_original_finite_recipe_bounds_and_candidate_dedup(family,tier):
    section=load_sections()[SOURCES[family]]
    for seed in range(20):
        used=set()
        for index in range(10):
            generic=candidate(family,tier,seed,index,0,0);assert eligible(generic,family,tier)
            for attempt in range(8):
                proposed=corpus_candidate(section,tier,seed,index,0,attempt);sig=fingerprint(proposed)
                if set(sig)&used:continue
                assert eligible(proposed,family,tier) and parse_task(proposed.finite.wire())==proposed.finite
                assert verify_finite_result(proposed.finite,solve_finite(proposed.finite))
                used.update(sig);break
            else:pytest.fail('Original source-backed finite recipe exhausted unique candidates.')
        assert len(used)==10


@pytest.mark.parametrize('family,topic,edit,expected_field,expected_value',[
    ('counting','finite-counting',{'kind':'multiset_arrangements','groups':[2,9,4]},'count','75075'),
    ('probability','finite-probability',{'kind':'without_replacement','population':9,'marked':4,'draws':3,'exactly':2},'probability','5/14'),
])
def test_actual_curriculum_private_finite_task_and_new_verified_edit(client,classroom,monkeypatch,family,topic,edit,expected_field,expected_value):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=[family],tier='Challenge',seed=137,curriculum_topic_id=topic)
    for user,code in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,user,'practice',request).status_code==code
    for bad in ({'families':['linear']},{'source_section_id':SOURCES[family]},{'curriculum_topic_id':'statistics-inference'}):assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    response=call(client,room,owner,'practice',request);assert response.status_code==200,response.text
    assert response.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,response.json());assert job['status']=='ready',job
    assert job['source_section_id']==SOURCES[family] and job['source_section_revision']==REVISION and job['curriculum_revision']==CURRICULUM_REVISION and job['curriculum_topic_id']==topic
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    for item in job['items']:
        assert item['problem']['operation']=='finite_math' and item['problem']['expressions']==[]
        assert item['keys'][0]['discriminant'] is None
        assert verify_finite_result(parse_task(item['problem']['finite']),item['keys'][0]['finite_checked'])
    if family=='probability':assert job['items'][0]['keys'][0]['finite_checked']['probability']=='0'
    first=job['items'][0];args={'item_id':first['item_id'],'revision':first['revision']}
    for bad in ({'kind':'multiset_arrangements','groups':[0,2,3]},{'kind':'one_draw','population':0,'marked':0},{'kind':'without_replacement','population':3,'marked':1,'draws':4,'exactly':2},{'kind':'one_draw','population':3,'marked':True},{'kind':'one_draw','population':3,'marked':'1'},{'kind':'one_draw','population':3,'marked':1,'extra':None}):assert call(client,room,owner,'practice',action(job,'edit',**args,finite=bad)).status_code==422
    assert call(client,room,owner,'practice',action(job,'edit',**args,expression='2+2')).status_code==422
    edit_request=action(job,'edit',**args,finite=edit);reply=call(client,room,owner,'practice',edit_request)
    assert reply.status_code==200,reply.text;assert reply.json()['items'][0]['keys']==[]
    new=wait(client,room,owner,reply.json());assert new['status']=='ready',new
    new_item=new['items'][0];assert new_item['problem']['finite']==parse_task(edit).wire()
    assert new_item['keys'][0]['finite_checked'][expected_field]==expected_value and new_item['revision']==args['revision']+1
    assert call(client,room,owner,'practice',edit_request).json()['items'][0]==new_item
    assert call(client,room,owner,'practice',action(new,'cancel')).json()['status']=='cancelled'


def test_forged_finite_worker_receipt_never_acquires_verified_key(monkeypatch):
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['probability'],tier='Standard');scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_finite' and set(payload)=={'action','finite'}
                checked=solve_finite(parse_task(payload['finite']));checked['total']='999999999999999999999'
                asyncio.create_task(complete({'status':'checked','checked':checked}))
        async def authorize():return True
        store=PracticeStore();job=store.start(scope,parse(json.dumps(request).encode()),Forged(),authorize)
        await next(iter(store.tasks));current=store.act(scope,parse(json.dumps(action(job,'status')).encode()),Forged(),authorize)
        assert current['status']=='partial' and current['verified_count']==0 and all(not i['keys'] for i in current['items'])
        await store.close()
    asyncio.run(run())


def test_actual_eight_family_mixed_set_preserves_all_existing_family_keys(client,classroom,monkeypatch):
    owner,room,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    reply=call(client,room,owner,'practice',start(families=[f for f in FAMILIES if f not in ('number-theory','descriptive-statistics','finite-sequences','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic')],tier='Challenge',count=10,seed=43));assert reply.status_code==200,reply.text
    job=wait(client,room,owner,reply.json());assert job['status']=='ready',job
    assert {i['family'] for i in job['items']}==set(FAMILIES)-{'number-theory','descriptive-statistics','finite-sequences','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic'}
    for item in job['items']:
        if item['family'] in ('counting','probability'):assert verify_finite_result(parse_task(item['problem']['finite']),item['keys'][0]['finite_checked'])
        elif item['family']=='system':assert item['keys'][0]['system_checked']['kind']=='linear_system_checked'
        elif item['family']=='integral':assert item['keys'][0]['integral_checked']['kind']=='polynomial_integral_checked'
        else:assert all(k['checked']['status']=='exact_checked' for k in item['keys'])
    assert call(client,room,owner,'practice',action(job,'cancel')).json()['status']=='cancelled'
