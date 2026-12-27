"""Source-guided structured integral practice, private edit and proof refusal."""
import asyncio
import json
from pathlib import Path
import pytest

from app.assistance.polynomial_integrals import parse_integral,verify_integral_result,solve_integral
from app.assistance.practice import candidate,eligible,fingerprint
from app.assistance.practice_corpus import load_sections,corpus_candidate,REVISION
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

SOURCE='demorgan-1899-polynomial-integrals'
FIXTURE=Path(__file__).with_name('fixtures')/'assistance-polynomial-integral-proofs.json'


def test_exact_frontend_fixtures_are_bound_to_actual_solver():
    records=json.loads(FIXTURE.read_text());assert len(records)==4
    for record in records:
        integral=parse_integral(record['integral'])
        assert solve_integral(integral)==record and verify_integral_result(integral,record)==record


@pytest.mark.parametrize('tier',['Easy','Standard','Challenge'])
def test_generated_original_integrals_stay_bounded_and_distinct(tier):
    section=load_sections()[SOURCE]
    for seed in range(40):
        for index in range(10):
            source=corpus_candidate(section,tier,seed,index,0,0)
            generic=candidate('integral',tier,seed,index,0,0)
            for item in (source,generic):
                assert eligible(item,'integral',tier)
                assert parse_integral(item.integral.wire())==item.integral
                assert fingerprint(item)


def test_actual_private_source_challenge_and_bounded_edit(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['integral'],tier='Challenge',source_section_id=SOURCE,seed=137)
    for account,code in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,account,'practice',request).status_code==code
    for bad in ({'families':['critical']},{'source_section_id':'thompson-1914-critical'},{'integral':{'coefficients':['1'],'bounds':None}}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    initial=call(client,room,owner,'practice',request);assert initial.status_code==200,initial.text
    assert initial.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,initial.json());assert job['status']=='ready',job
    assert job['source_section_id']==SOURCE and job['source_section_revision']==REVISION
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    expected=['indefinite','reversed','equal','ordered','indefinite']
    for item,kind in zip(job['items'],expected,strict=True):
        assert item['problem']['operation']=='integrate_polynomial' and item['problem']['expressions']==[]
        problem=parse_integral(item['problem']['integral']);proof=item['keys'][0]['integral_checked'];assert verify_integral_result(problem,proof)==proof
        bounds=problem.bounds
        assert ('indefinite' if bounds is None else 'reversed' if bounds[0]>bounds[1] else 'equal' if bounds[0]==bounds[1] else 'ordered')==kind
        assert item['keys'][0]['discriminant'] is None
        if kind=='equal':assert proof['value']=='0'
    first=job['items'][0];edit_args={'item_id':first['item_id'],'revision':first['revision']}
    for changed in ({'coefficients':['1/x'],'bounds':None},{'coefficients':['1'],'bounds':['0','17']},{'coefficients':['1']*8,'bounds':None}):
        assert call(client,room,owner,'practice',action(job,'edit',**edit_args,integral=changed)).status_code==422
    assert call(client,room,owner,'practice',action(job,'edit',**edit_args,expression='x^2')).status_code==422
    changed={'coefficients':['2/4','0','3/2'],'bounds':['3/2','-1/2']}
    edit=action(job,'edit',**edit_args,integral=changed);pending=call(client,room,owner,'practice',edit)
    assert pending.status_code==200,pending.text
    assert pending.json()['items'][0]['keys']==[]
    ready=wait(client,room,owner,pending.json());assert ready['status']=='ready',ready
    item=ready['items'][0];assert item['problem']['integral']['coefficients'][0]=='1/2'
    assert item['keys'][0]['integral_checked']['value']=='-11/4'
    assert item['revision']==first['revision']+1
    assert call(client,room,owner,'practice',edit).json()['items'][0]==item
    assert call(client,room,owner,'practice',action(ready,'cancel')).json()['status']=='cancelled'


def test_false_integral_worker_certificate_never_acquires_key(monkeypatch):
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['integral'],tier='Standard');scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class FalseProof:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_integral' and set(payload)=={'action','integral'}
                checked=solve_integral(parse_integral(payload['integral']));checked['value']='999999999'
                asyncio.create_task(complete({'status':'checked','checked':checked}))
        async def authorize():return True
        store=PracticeStore();job=store.start(scope,parse(json.dumps(request).encode()),FalseProof(),authorize)
        await next(iter(store.tasks));current=store.act(scope,parse(json.dumps(action(job,'status')).encode()),FalseProof(),authorize)
        assert current['status']=='partial' and current['verified_count']==0
        assert all(i['status']=='unverified' and not i['keys'] for i in current['items'])
        await store.close()
    asyncio.run(run())


def test_actual_six_family_challenge_set_preserves_original_scalar_and_structured_keys(client,classroom,monkeypatch):
    owner,room,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    family_names=['linear','quadratic','derivative','critical','system','integral']
    response=call(client,room,owner,'practice',start(families=family_names,tier='Challenge',count=10,seed=43))
    assert response.status_code==200,response.text
    current=wait(client,room,owner,response.json());assert current['status']=='ready',current
    assert {i['family'] for i in current['items']}==set(family_names)
    for item in current['items']:
        if item['family']=='integral':assert verify_integral_result(parse_integral(item['problem']['integral']),item['keys'][0]['integral_checked'])
        elif item['family']=='system':assert item['keys'][0]['system_checked']['kind']=='linear_system_checked'
        else:assert all(key['checked']['status']=='exact_checked' for key in item['keys'])
    assert call(client,room,owner,'practice',action(current,'cancel')).json()['status']=='cancelled'
