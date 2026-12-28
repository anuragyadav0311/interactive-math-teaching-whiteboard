"""Independent SymPy tests for exact vector geometry practice."""
import asyncio
import json

import pytest
from sympy import FiniteSet, Matrix, Rational, S, Symbol, solveset

from app.assistance.vector_geometry import GeometryError, parse_geometry, solve_geometry, verify_geometry_result
from app.assistance.practice import TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

TOPIC='vector-products-and-planes'
SOURCE='wilson-1901-vector-products'
def raw(kind,*vectors,offset=None):
    return {'kind':kind,'vectors':[list(map(str,v)) for v in vectors],'offset':None if offset is None else str(offset)}
DOT=raw('dot',(2,-3),(4,5))
CROSS=raw('cross',('1/2',0,2),(0,4,0))
POINT=raw('line_plane',(1,0,0),(1,2,0),(1,1,1),offset=2)
PARALLEL=raw('line_plane',(1,0,0),(1,-1,0),(1,1,1),offset=2)
CONTAINED={**PARALLEL,'offset':'1'}


@pytest.mark.parametrize('value,wanted',[
    (DOT,{'kind':'scalar','value':'-7'}),
    (CROSS,{'kind':'vector','components':['-8','0','2']}),
    (POINT,{'kind':'point','parameter':'1/3','coordinates':['4/3','2/3','0']}),
    (PARALLEL,{'kind':'parallel'}),
    (CONTAINED,{'kind':'contained'}),
])
def test_known_geometry_and_bad_certificates(value,wanted):
    task=parse_geometry(value);proof=solve_geometry(task)
    assert proof['result']==wanted and verify_geometry_result(task,proof)==proof
    for bad in ({**proof,'schema_version':True},{**proof,'result':{**wanted,'unsolicited':1}},
                {**proof,'result':{'kind':'scalar','value':'9'}}):
        with pytest.raises(GeometryError):verify_geometry_result(task,bad)
    if wanted['kind']=='vector':
        with pytest.raises(GeometryError):
            verify_geometry_result(task,{**proof,'result':{'kind':'vector','components':['8','0','-2']}})
    if wanted['kind']=='point':
        with pytest.raises(GeometryError):
            verify_geometry_result(task,{**proof,'result':{**wanted,'coordinates':['1','1','0']}})


@pytest.mark.parametrize('bad',[
    {**DOT,'offset':'0'},raw('dot',(0,0),(1,2)),raw('dot',(1,2,3),(2,4,6)),
    raw('dot',('1/3',1),(1,2)),raw('cross',(1,2,3),(2,4,6)),
    raw('cross',('1/0',1,2),(3,4,5)),raw('line_plane',(1,2,3),(0,0,0),(1,2,3),offset=1),
    raw('line_plane',(1,2,3),(1,2,3),(0,0,0),offset=1),{**POINT,'offset':None},{**CROSS,'answer':1},
])
def test_reject_noncanonical_problem_shape(bad):
    with pytest.raises(GeometryError):parse_geometry(bad)


@pytest.mark.parametrize('tier',TIERS)
@pytest.mark.parametrize('via_book',[False,True])
def test_geometry_against_independent_sympy(tier,via_book):
    classifications=set()
    q=lambda x:Rational(x.numerator,x.denominator)
    for seed in (0,1,137,20261228):
        seen=set()
        for index in range(10):
            for attempt in range(8):
                item=corpus_candidate(load_sections()[SOURCE],tier,seed,index,0,attempt) if via_book else candidate('vector-geometry',tier,seed,index,0,attempt)
                signature=fingerprint(item)
                if signature not in seen:break
            else:pytest.fail('exhausted distinct geometry pool')
            seen.add(signature)
            assert eligible(item,'vector-geometry',tier) and not eligible(item,'linear',tier)
            task=item.geometry;proof=verify_geometry_result(task,solve_geometry(task))['result']
            v=[Matrix(list(map(q,row))) for row in task.vectors]
            if task.kind=='dot':
                assert q(task.offset or 0)==0 and Rational(proof['value'])==v[0].dot(v[1])
            elif task.kind=='cross':
                assert Matrix(list(map(Rational,proof['components'])))==v[0].cross(v[1])
                classifications.add('zero' if v[0].cross(v[1]).is_zero_matrix else 'nonzero')
            else:
                t=Symbol('t',real=True);eq=(v[0]+t*v[1]).dot(v[2])-q(task.offset)
                roots=solveset(eq,t,domain=S.Reals)
                classifications.add(proof['kind'])
                if proof['kind']=='point':
                    p=Rational(proof['parameter'])
                    assert roots==FiniteSet(p) and Matrix(list(map(Rational,proof['coordinates'])))==v[0]+p*v[1]
                else:assert roots==(S.Reals if proof['kind']=='contained' else S.EmptySet)
    assert classifications==({'point','parallel','contained'} if tier=='Challenge' else {'zero','nonzero'} if tier=='Standard' else set())


@pytest.mark.parametrize('tier,edited',[('Easy',DOT),('Standard',CROSS),('Challenge',POINT)])
def test_real_private_lifecycle(client,classroom,monkeypatch,tier,edited):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    body=start(families=['vector-geometry'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for u,status in [(writer,403),(viewer,403),(outsider,404)]:assert call(client,room,u,'practice',body).status_code==status
    response=call(client,room,owner,'practice',body)
    assert response.status_code==200 and response.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,response.json())
    assert job['status']=='ready' and job['verified_count']==5 and job['source_section_id']==SOURCE
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    before=job['items'][0];ids=dict(item_id=before['item_id'],revision=before['revision'])
    assert call(client,room,owner,'practice',action(job,'edit',**ids,geometry={**edited,'answer':'fake'})).status_code==422
    resp=call(client,room,owner,'practice',action(job,'edit',**ids,geometry=edited))
    assert resp.status_code==200 and not resp.json()['items'][0]['keys']
    after=wait(client,room,owner,resp.json())
    assert after['status']=='ready' and after['items'][0]['keys'][0]['geometry_checked']==solve_geometry(parse_geometry(edited))
    assert call(client,room,owner,'practice',action(after,'cancel')).json()['status']=='cancelled'


def test_forged_worker_cannot_publish_wrong_orientation(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['vector-geometry'],tier='Standard')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert set(payload)=={'action','geometry'} and payload['action']=='check_geometry'
                proof=solve_geometry(parse_geometry(payload['geometry']))
                proof['result']={'kind':'vector','components':['7','8','9']}
                asyncio.create_task(complete({'status':'checked','checked':proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,'status')).encode()),Forged(),auth)
        assert result['status']=='partial' and result['verified_count']==0 and all(not i['keys'] for i in result['items'])
        await store.close()
    asyncio.run(run())
