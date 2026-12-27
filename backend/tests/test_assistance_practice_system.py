"""Actual private structured system practice and reviewed-source verification."""
import asyncio
import json
from pathlib import Path
import pytest

from app.assistance.linear_systems import parse_system, verify_system_result, solve_system
from app.assistance.practice import candidate, fingerprint, eligible
from app.assistance.practice_corpus import load_sections, corpus_candidate, REVISION
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

SOURCE='wentworth-1904-systems'
FIXTURE=Path(__file__).with_name('fixtures')/'assistance-linear-system-proofs.json'


def test_system_fixture_is_exact_deterministic_solver_evidence():
    records=json.loads(FIXTURE.read_text())
    assert len(records)==3
    for record in records:
        system=parse_system(record['system'])
        assert solve_system(system)==record and verify_system_result(system,record)==record


@pytest.mark.parametrize('tier',['Easy','Standard','Challenge'])
def test_structured_generation_stays_in_input_bounds_and_honest_levels(tier):
    source=load_sections()[SOURCE]
    for seed in range(40):
        for index in range(10):
            for proposed in (candidate('system',tier,seed,index,0,0),corpus_candidate(source,tier,seed,index,0,0)):
                assert eligible(proposed,'system',tier)
                assert parse_system(proposed.system.wire())==proposed.system
                assert fingerprint(proposed)


def test_actual_private_source_system_job_and_matrix_edits(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['system'],tier='Challenge',source_section_id=SOURCE,seed=137)
    for user,code in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,user,'practice',request).status_code==code
    for bad in ({'families':['linear']},{'source_section_id':'dickson-1922-quadratic'},{'system':{'coefficients':[['1','0'],['0','1']],'constants':['1','2']}}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    response=call(client,room,owner,'practice',request)
    assert response.status_code==200,response.text
    job=wait(client,room,owner,response.json());assert job['status']=='ready',job
    assert job['source_section_id']==SOURCE and job['source_section_revision']==REVISION
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    assert [i['keys'][0]['system_checked']['classification'] for i in job['items']]==['unique','underdetermined','inconsistent','unique','underdetermined']
    for item in job['items']:
        assert item['problem']['operation']=='solve_system' and item['problem']['expressions']==[]
        assert item['keys'][0]['discriminant'] is None
        assert verify_system_result(parse_system(item['problem']['system']),item['keys'][0]['system_checked'])
    first=job['items'][0];old=first['revision']
    malformed={'coefficients':[['1','0'],['0']],'constants':['1','2']}
    assert call(client,room,owner,'practice',action(job,'edit',item_id=first['item_id'],revision=old,system=malformed)).status_code==422
    assert call(client,room,owner,'practice',action(job,'edit',item_id=first['item_id'],revision=old,expression='x+1=3')).status_code==422
    # A genuinely different inconsistent system, edited through typed coefficients.
    changed={'coefficients':[['2/4','2'],['1','4']],'constants':['3','7']}
    edit=action(job,'edit',item_id=first['item_id'],revision=old,system=changed)
    pending=call(client,room,owner,'practice',edit)
    assert pending.status_code==200,pending.text
    assert not pending.json()['items'][0]['keys']
    job=wait(client,room,owner,pending.json());assert job['status']=='ready',job
    first=job['items'][0]
    assert first['problem']['system']['coefficients'][0][0]=='1/2'
    assert first['keys'][0]['system_checked']['classification']=='inconsistent'
    assert first['revision']==old+1
    assert call(client,room,owner,'practice',edit).json()['items'][0]==first
    assert call(client,room,owner,'practice',action(job,'cancel')).json()['status']=='cancelled'


def test_unavailable_system_worker_does_not_generate_a_key(monkeypatch):
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),'synthetic_system_scope_1234')
    async def run():
        class NoProof:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_system' and set(payload)=={'action','system'}
                asyncio.create_task(complete({'status':'unsupported','reason':'unsupported_system'}))
        async def authorize():return True
        store=PracticeStore();job=store.start(scope,parse(json.dumps(start(families=['system'],tier='Easy')).encode()),NoProof(),authorize)
        await next(iter(store.tasks))
        current=store.act(scope,parse(json.dumps(action(job,'status')).encode()),NoProof(),authorize)
        assert current['status']=='partial' and current['verified_count']==0
        assert all(i['status']=='unverified' and not i['keys'] for i in current['items'])
        await store.close()
    # Scope fixture must be identical to the parsed request's tab scope.
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),start()['tab_scope'])
    asyncio.run(run())
