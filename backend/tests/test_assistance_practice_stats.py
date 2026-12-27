"""Actual authenticated practice path and forged-worker failure."""
import asyncio,json
import pytest
from app.assistance.descriptive_stats import parse_stats,solve_stats,verify_stats_result
from app.assistance.practice_corpus import REVISION
from app.assistance.practice_curriculum import REVISION as CURRICULUM_REVISION
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

SOURCE='yule-1911-descriptive-statistics';TOPIC='descriptive-statistics'

@pytest.mark.parametrize('tier,edit,expected',[
    ('Easy',{'kind':'center_range','values':['8','-3','4','8','6']},{'mean':'23/5','median':'6','range':'11','variance':None,'variance_divisor':None}),
    ('Standard',{'kind':'population_variance','values':['2','4','6']},{'mean':'4','median':'4','range':'4','variance':'8/3','variance_divisor':3}),
    ('Challenge',{'kind':'sample_variance','values':['1/2','-1/2','3/2','-3/2']},{'mean':'0','median':'0','range':'3','variance':'5/3','variance_divisor':3})
])
def test_actual_private_source_generation_and_fresh_edit(client,classroom,monkeypatch,tier,edit,expected):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['descriptive-statistics'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for actor,status in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,actor,'practice',request).status_code==status
    for bad in ({'families':['probability']},{'source_section_id':SOURCE},{'curriculum_topic_id':'statistics-inference'}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    reply=call(client,room,owner,'practice',request);assert reply.status_code==200,reply.text
    job=wait(client,room,owner,reply.json());assert job['status']=='ready',job
    assert job['source_section_id']==SOURCE and job['source_section_revision']==REVISION and job['curriculum_revision']==CURRICULUM_REVISION and job['curriculum_topic_id']==TOPIC
    assert 'excerpt' not in json.dumps(job) and 'source_url' not in json.dumps(job)
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    for item in job['items']:
        assert item['problem']['operation']=='descriptive_stats'
        assert verify_stats_result(parse_stats(item['problem']['stats']),item['keys'][0]['stats_checked'])
    first=job['items'][0];args={'item_id':first['item_id'],'revision':first['revision']}
    for bad in ({'kind':'sample_variance','values':['1']},{'kind':'center_range','values':['1/0','2']},{'kind':'center_range','values':['1']*13},{'kind':'population_variance','values':['1','2'],'variance':'1/4'}):
        assert call(client,room,owner,'practice',action(job,'edit',**args,stats=bad)).status_code==422
    assert call(client,room,owner,'practice',action(job,'edit',**args,expression='2+3')).status_code==422
    edit_request=action(job,'edit',**args,stats=edit)
    changed=call(client,room,owner,'practice',edit_request)
    assert changed.status_code==200,changed.text
    assert not changed.json()['items'][0]['keys']
    ready=wait(client,room,owner,changed.json());assert ready['status']=='ready',ready
    item=ready['items'][0];assert item['problem']['stats']==parse_stats(edit).wire()
    assert all(item['keys'][0]['stats_checked'][k]==v for k,v in expected.items()) and item['revision']==first['revision']+1
    assert call(client,room,owner,'practice',edit_request).json()['items'][0]==item
    assert call(client,room,owner,'practice',action(ready,'cancel')).json()['status']=='cancelled'


def test_forged_statistical_worker_cannot_issue_key(monkeypatch):
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['descriptive-statistics'],tier='Challenge')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_stats' and set(payload)=={'action','stats'}
                checked=solve_stats(parse_stats(payload['stats']));checked['variance_divisor']+=1
                asyncio.create_task(complete({'status':'checked','checked':checked}))
        async def authorize():return True
        store=PracticeStore();job=store.start(scope,parse(json.dumps(request).encode()),Forged(),authorize)
        await next(iter(store.tasks));cur=store.act(scope,parse(json.dumps(action(job,'status')).encode()),Forged(),authorize)
        assert cur['status']=='partial' and cur['verified_count']==0 and all(not i['keys'] for i in cur['items'])
        await store.close()
    asyncio.run(run())
