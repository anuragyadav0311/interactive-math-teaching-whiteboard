"""Actual owner-only private sequence practice and forged-worker refusal."""
import asyncio,json
import pytest
from app.assistance.finite_sequences import parse_sequence,solve_sequence,verify_sequence_result
from app.assistance.practice import FAMILIES
from app.assistance.practice_corpus import REVISION
from app.assistance.practice_curriculum import REVISION as CURRICULUM_REVISION
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

SOURCE='wentworth-1904-finite-sequences';TOPIC='finite-sequences'

@pytest.mark.parametrize('tier,edit,expected',[
    ('Easy',dict(kind='arithmetic',first='8',step='-3',n=5),('-4','10')),
    ('Standard',dict(kind='geometric',first='3',step='0',n=4),('0','3')),
    ('Challenge',dict(kind='geometric',first='3/2',step='-1/2',n=4),('-3/16','15/16')),
])
def test_actual_private_source_generation_and_edit(client,classroom,monkeypatch,tier,edit,expected):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['finite-sequences'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for actor,status in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,actor,'practice',request).status_code==status
    for bad in ({'families':['probability']},{'source_section_id':SOURCE},{'curriculum_topic_id':'calculus-series'}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    reply=call(client,room,owner,'practice',request);assert reply.status_code==200,reply.text
    job=wait(client,room,owner,reply.json());assert job['status']=='ready',job
    assert job['source_section_id']==SOURCE and job['source_section_revision']==REVISION and job['curriculum_revision']==CURRICULUM_REVISION and job['curriculum_topic_id']==TOPIC
    assert 'excerpt' not in json.dumps(job) and 'source_url' not in json.dumps(job)
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    for item in job['items']:
        assert item['problem']['operation']=='finite_sequence' and verify_sequence_result(parse_sequence(item['problem']['sequence']),item['keys'][0]['sequence_checked'])
    first=job['items'][0];args={'item_id':first['item_id'],'revision':first['revision']}
    for bad in ({**edit,'n':0},{**edit,'n':25},{**edit,'first':'1/0'},{**edit,'sum':'88'},{**edit,'kind':'infinite'}):
        assert call(client,room,owner,'practice',action(job,'edit',**args,sequence=bad)).status_code==422
    assert call(client,room,owner,'practice',action(job,'edit',**args,expression='2+3')).status_code==422
    edit_request=action(job,'edit',**args,sequence=edit)
    changed=call(client,room,owner,'practice',edit_request);assert changed.status_code==200,changed.text
    assert not changed.json()['items'][0]['keys']
    ready=wait(client,room,owner,changed.json());assert ready['status']=='ready',ready
    item=ready['items'][0];p=item['keys'][0]['sequence_checked']
    assert item['problem']['sequence']==parse_sequence(edit).wire() and (p['nth'],p['sum'])==expected and item['revision']==first['revision']+1
    assert call(client,room,owner,'practice',edit_request).json()['items'][0]==item
    assert call(client,room,owner,'practice',action(ready,'cancel')).json()['status']=='cancelled'


def test_mixed_family_cap_no_silent_topic_drop(client,classroom,monkeypatch):
    owner,room,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    for count,families in ((10,list(FAMILIES)),(5,list(FAMILIES)[:6])):
        assert call(client,room,owner,'practice',start(families=families,tier='Challenge',count=count)).status_code==422
    families=[f for f in FAMILIES if f not in ('linear','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic')]
    r=call(client,room,owner,'practice',start(families=families,tier='Challenge',count=10,seed=43));assert r.status_code==200,r.text
    job=wait(client,room,owner,r.json());assert job['status']=='ready',job
    assert {i['family'] for i in job['items']}==set(families)
    item=next(i for i in job['items'] if i['family']=='finite-sequences')
    assert verify_sequence_result(parse_sequence(item['problem']['sequence']),item['keys'][0]['sequence_checked'])
    assert call(client,room,owner,'practice',action(job,'cancel')).json()['status']=='cancelled'


def test_forged_sequence_worker_cannot_issue_key(monkeypatch):
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['finite-sequences'],tier='Challenge')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_sequence' and set(payload)=={'action','sequence'}
                checked=solve_sequence(parse_sequence(payload['sequence']));checked['sum']='9000000000'
                asyncio.create_task(complete({'status':'checked','checked':checked}))
        async def authorize():return True
        store=PracticeStore();job=store.start(scope,parse(json.dumps(request).encode()),Forged(),authorize)
        await next(iter(store.tasks));cur=store.act(scope,parse(json.dumps(action(job,'status')).encode()),Forged(),authorize)
        assert cur['status']=='partial' and cur['verified_count']==0 and all(not i['keys'] for i in cur['items'])
        await store.close()
    asyncio.run(run())
