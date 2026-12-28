"""Finite limits: isolated worker, separate oracle, teacher-only receipt lifecycle."""
import asyncio
import json

import pytest

from app.assistance.finite_limits import LimitError, parse_limit, solve_limit, verify_limit_result
from app.assistance.practice import Candidate, FAMILIES, TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

SOURCE = 'whitehead-1911-finite-limits'
TOPIC = 'limits-and-continuity'
POLY = dict(kind='polynomial', at='-2', coefficients=['1','-3','2'])
HOLE = dict(kind='removable', at='2', coefficients=['-6','1','1'], denominator_scale='2')
PIECE = dict(kind='piecewise', at='1/2', left=['1','2'], right=['3','-2'], at_value='5/2')


@pytest.mark.parametrize('raw,expected',[
    (POLY,('15','15','15','15',True)),
    (HOLE,('5/2','5/2','5/2',None,False)),
    (dict(kind='removable',at='3',coefficients=['9','-6','1'],denominator_scale='-2'),('0','0','0',None,False)),
    (PIECE,('2','2','2','5/2',False)),
    ({**PIECE,'at_value':'2'},('2','2','2','2',True)),
    ({**PIECE,'at_value':None},('2','2','2',None,False)),
    ({**PIECE,'right':['0','-2']},('2','-1',None,'5/2',False)),
])
def test_exact_limit_and_unsupported_forged_fields(raw,expected):
    task=parse_limit(raw)
    proof=solve_limit(task)
    assert tuple(proof[x] for x in ('left','right','limit','value','continuous'))==expected
    assert verify_limit_result(task,proof)==proof
    for bad in ({**proof,'left':'900'},{**proof,'continuous':int(proof['continuous'])},
                {**proof,'task':{**proof['task'],'at':'-1'}},{**proof,'extra':'spoof'}):
        with pytest.raises(LimitError):
            verify_limit_result(task,bad)


@pytest.mark.parametrize('raw',[
    {**POLY,'coefficients':['1','0']},{**POLY,'at':'1/0'},{**POLY,'at':'2+3'},
    {**POLY,'at':True},{**HOLE,'coefficients':['-7','1','1']},{**HOLE,'denominator_scale':'0'},
    {**PIECE,'right':['0','1','2','3']},{**PIECE,'at_value':'NaN'},{**PIECE,'continuous':True},
])
def test_unsupported_does_not_enter_engine(raw):
    with pytest.raises(LimitError):
        parse_limit(raw)


@pytest.mark.parametrize('mode',['original','source'])
@pytest.mark.parametrize('tier',TIERS)
def test_representative_independent_sympy_equivalence(mode,tier):
    from sympy import Rational, Symbol, limit, cancel
    x=Symbol('x',real=True)
    poly=lambda cs: sum(Rational(c)*x**i for i,c in enumerate(cs))
    observed=set()
    for seed in (0,1,12,137,20261228):
        used=set()
        for index in range(10):
            item=(candidate('finite-limits',tier,seed,index,0,0) if mode=='original' else
                  corpus_candidate(load_sections()[SOURCE],tier,seed,index,0,0))
            assert eligible(item,'finite-limits',tier)
            signature=fingerprint(item)
            assert signature not in used
            used.add(signature)
            task=item.limit;a=Rational(task.at);proof=solve_limit(task);p=poly(task.left)
            if task.kind=='removable':
                f=cancel(p/(Rational(task.denominator_scale)*(x-a)))
                left,right=limit(f,x,a,dir='-'),limit(f,x,a,dir='+')
                value=None
            elif task.kind=='piecewise':
                left,right=limit(p,x,a,dir='-'),limit(poly(task.right),x,a,dir='+')
                value=task.at_value
            else:
                left,right=limit(p,x,a,dir='-'),limit(p,x,a,dir='+')
                value=left
            assert str(left)==proof['left'] and str(right)==proof['right']
            assert (str(left) if left==right else None)==proof['limit']
            assert (str(value) if value is not None else None)==proof['value']
            observed.add((proof['limit'] is None,proof['value'] is None,proof['continuous']))
    if tier=='Challenge':
        assert observed=={(True,False,False),(False,True,False),(False,False,False),(False,False,True)}


def test_scaled_hole_deduplication_and_mismatched_tier():
    first=Candidate('finite_limit',(),mode='limit',limit=parse_limit(HOLE))
    scaled=Candidate('finite_limit',(),mode='limit',limit=parse_limit(
        dict(kind='removable',at='2',coefficients=['18','-3','-3'],denominator_scale='-6')))
    assert fingerprint(first)==fingerprint(scaled)
    assert not eligible(first,'finite-limits','Easy') and not eligible(first,'derivative','Standard')


@pytest.mark.parametrize('tier,edit,exact',[('Easy',POLY,'15'),('Standard',HOLE,'5/2'),('Challenge',PIECE,'2')])
def test_actual_teacher_only_workflow(client,classroom,monkeypatch,tier,edit,exact):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['finite-limits'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for actor,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,actor,'practice',request).status_code==code
    for fields in ({'source_section_id':SOURCE},{'curriculum_topic_id':'calculus-series'},{'families':list(FAMILIES)}):
        assert call(client,room,owner,'practice',{**request,**fields}).status_code==422
    response=call(client,room,owner,'practice',request);assert response.status_code==200,response.text
    assert response.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,response.json())
    assert job['status']=='ready' and job['verified_count']==5 and job['source_section_id']==SOURCE
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    for item in job['items']:
        assert verify_limit_result(parse_limit(item['problem']['limit']),item['keys'][0]['limit_checked'])
    first=job['items'][0];args=dict(item_id=first['item_id'],revision=first['revision'])
    for bad in ({**edit,'at':'0/0'},{**edit,'proof':{}},{**edit,'expressions':['x']}):
        assert call(client,room,owner,'practice',action(job,'edit',**args,limit=bad)).status_code==422
    request=action(job,'edit',**args,limit=edit)
    response=call(client,room,owner,'practice',request)
    assert response.status_code==200 and not response.json()['items'][0]['keys']
    changed=wait(client,room,owner,response.json())
    assert changed['status']=='ready' and changed['items'][0]['keys'][0]['limit_checked']['limit']==exact
    assert call(client,room,owner,'practice',request).json()['items'][0]==changed['items'][0]
    assert call(client,room,owner,'practice',action(changed,'cancel')).json()['status']=='cancelled'


def test_forged_worker_never_releases_key(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['finite-limits'],tier='Challenge')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),request['tab_scope'])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload['action']=='check_limit' and set(payload)=={'action','limit'}
                key=solve_limit(parse_limit(payload['limit']))
                key['limit']='1234567890'
                asyncio.create_task(complete({'status':'checked','checked':key}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,'status')).encode()),Forged(),auth)
        assert result['status']=='partial' and result['verified_count']==0 and all(not i['keys'] for i in result['items'])
        await store.close()
    asyncio.run(run())
