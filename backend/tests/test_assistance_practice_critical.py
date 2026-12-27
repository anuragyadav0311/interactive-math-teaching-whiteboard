"""Bounded critical-point family using real exact S3 worker acceptance."""
import asyncio
import copy

import time
import pytest
from app.assistance.practice import Candidate, eligible, fingerprint
from app.assistance.practice_jobs import _eligible_signature, _check
from app.assistance.practice_corpus import load_sections, corpus_candidate, REVISION
from app.assistance.exact import prepare_exact, GRAMMAR_VERSION
from app.assistance.symbolic import ENGINE_VERSION
from app.assistance.checker import check, CHECKER_VERSION
from test_assistance_s11 import start, action, wait
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3


def test_exact_tier_boundaries_and_equivalent_stationary_tasks():
    p=lambda v:Candidate('critical_points',(v,))
    assert eligible(p('x^2-6*x+8'),'critical','Easy')
    assert eligible(p('x^3-3*x'),'critical','Standard')
    assert eligible(p('x^3'),'critical','Challenge')
    assert eligible(p('x^3+x'),'critical','Challenge')
    assert eligible(p('x^3-2*x'),'critical','Challenge')
    assert not eligible(p('x^4-2*x'),'critical','Challenge')
    assert not eligible(p('5'),'critical','Easy')
    assert not eligible(p('x^3-3*x'),'critical','Challenge')
    assert not eligible(p('sin(x)'),'critical','Challenge')
    assert not eligible(p('x+y'),'critical','Easy')
    assert not eligible(Candidate('differentiate',('x^2',)),'critical','Easy')
    assert fingerprint(p('x^2-6*x+8'))==fingerprint(p('3*x^2-18*x+1'))
    assert fingerprint(p('x^2-6*x+8'))!=fingerprint(p('-x^2+6*x-8'))


@pytest.mark.parametrize('tier',['Easy','Standard','Challenge'])
def test_source_concepts_actual_independent_coordinates(tier):
    section=load_sections()['thompson-1914-critical']
    for index in range(6):
        candidate=corpus_candidate(section,tier,137,index,0,0)
        assert eligible(candidate,'critical',tier)
        exact=prepare_exact(candidate.expressions[0],operation='critical_points',variables=['x'],domain={'kind':'reals'})
        out=check(exact);assert out['status']=='checked',out
        rootset,*points=out['claims']
        assert rootset['kind']=='exact_set'
        assert [p['x'] for p in points]==[r['value'] for r in rootset['roots']]
        assert all(p['kind']=='critical_point' and p['bounded_extremum'] is None and p['endpoint_included'] is None for p in points)
        if tier=='Easy':assert len(points)==1 and points[0]['classification'] in ('minimum','maximum')
        elif tier=='Standard':assert set(p['classification'] for p in points)=={'minimum','maximum'}
        elif index%3==0:assert len(points)==1 and points[0]['classification']=='stationary_inflection' and rootset['roots'][0]['multiplicity']==2
        elif index%3==1:assert rootset['set_kind']=='empty' and not points
        else:assert set(p['classification'] for p in points)=={'minimum','maximum'} and all('sqrt' in p['x'] for p in points)
        # Avoid the source worked example locations in the reviewed chapter.
        if rootset['roots']:
            assert not any(r['value'] in ('-1','0','1','2','3','3/2') for r in rootset['roots'])


def test_practice_rejects_incorrect_worker_claims_even_with_existing_receipts():
    expression='x^3-3*x'
    problem=prepare_exact(expression,operation='critical_points',variables=['x'],domain={'kind':'reals'})
    actual=check(problem);assert actual['status']=='checked'
    wire={'status':'checked','checked':{**{k:v for k,v in actual.items() if k!='status'},'original':expression,'operation':'critical_points','variables':['x'],'domain':{'kind':'reals'},'evaluation_point':None,'units':[],'grammar_version':GRAMMAR_VERSION,'engine_version':ENGINE_VERSION,'checker_version':CHECKER_VERSION}}
    _,expected=_eligible_signature(Candidate('critical_points',(expression,)),'critical','Standard')
    class Executor:
        def __init__(self,result):self.result=result
        def submit(self,payload,active,complete):asyncio.create_task(complete(self.result))
    async def run():
        result=await _check(expression,'critical_points',Executor(wire),lambda:True,time.monotonic()+5,expected[0])
        assert result and result['discriminant'] is None
        wrong=copy.deepcopy(wire);points=wrong['checked']['claims'];points[1]['classification']='minimum' if points[1]['classification']=='maximum' else 'maximum'
        assert await _check(expression,'critical_points',Executor(wrong),lambda:True,time.monotonic()+5,expected[0]) is None
        wrong_x=copy.deepcopy(wire);wrong_x['checked']['claims'][1]['x']='99'
        assert await _check(expression,'critical_points',Executor(wrong_x),lambda:True,time.monotonic()+5,expected[0]) is None
    asyncio.run(run())


def test_actual_source_critical_job_invalid_edit_and_exact_retry(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['critical'],tier='Challenge',source_section_id='thompson-1914-critical',seed=137)
    for actor,code in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,actor,'practice',request).status_code==code
    for bad in ({'families':['derivative']},{'examples':[{'operation':'critical_points','expression':'x^4'}]}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    reply=call(client,room,owner,'practice',request);assert reply.status_code==200,reply.text
    job=wait(client,room,owner,reply.json());assert job['status']=='ready',job
    assert job['source_section_revision']==REVISION and job['verified_count']==5
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    assert [len(item['keys'][0]['checked']['claims'])-1 for item in job['items']]==[1,0,2,1,0]
    assert all(item['keys'][0]['discriminant'] is None and item['problem']['operation']=='critical_points' for item in job['items'])
    first=job['items'][0]
    edit=action(job,'edit',item_id=first['item_id'],revision=first['revision'],expression='x^4')
    pending=call(client,room,owner,'practice',edit);assert pending.status_code==200,pending.text
    job=wait(client,room,owner,pending.json());assert job['status']=='partial' and not job['items'][0]['keys']
    retry=action(job,'regenerate',item_id=first['item_id'],revision=job['items'][0]['revision'])
    job=wait(client,room,owner,call(client,room,owner,'practice',retry).json())
    assert job['status']=='ready' and job['items'][0]['keys'][0]['checked']['claims'][1]['classification']=='stationary_inflection'
    assert call(client,room,owner,'practice',action(job,'cancel')).json()['status']=='cancelled'


def test_existing_standard_fallback_can_mix_all_four_families(client,classroom,monkeypatch):
    owner,room,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['linear','quadratic','derivative','critical'],tier='Standard',seed=137)
    reply=call(client,room,owner,'practice',request);assert reply.status_code==200,reply.text
    job=wait(client,room,owner,reply.json());assert job['status']=='ready',job
    assert [i['family'] for i in job['items']]==['linear','quadratic','derivative','critical','linear']
    assert 'source_section_id' not in job and all(i['keys'][0]['checked']['status']=='exact_checked' for i in job['items'])
    assert job['items'][3]['keys'][0]['checked']['reading']['operation']=='critical_points'
