"""S11 independently checked family library and private practice contracts."""
from fractions import Fraction
import pytest
from app.assistance.practice import candidate, fingerprint, eligible, TIERS, FAMILIES, Candidate, template
from app.assistance.checker import check
from app.assistance.linear_systems import solve_system,verify_system_result
from app.assistance.polynomial_integrals import solve_integral,verify_integral_result
from app.assistance.finite_math import solve_finite,verify_finite_result
from app.assistance.number_theory import solve_number,verify_number_result
from app.assistance.descriptive_stats import solve_stats,verify_stats_result
from app.assistance.propositional_logic import solve_logic,verify_logic_result
from app.assistance.partition_probability import solve_partition,verify_partition_result
from app.assistance.matrix_basics import solve_matrix_task,verify_matrix_result
from app.assistance.vector_geometry import solve_geometry,verify_geometry_result
from app.assistance.linear_inequalities import solve_inequality,verify_inequality_result
from app.assistance.unit_circle import solve_unit_circle,verify_unit_circle_result
from app.assistance.quadratic_surfaces import solve_surface,verify_surface_result
from app.assistance.infinite_series import solve_series,verify_series_result
from app.assistance.polynomial_area import solve_area,verify_area_result
from app.assistance.tangent_lines import solve_tangent,verify_tangent_result
from app.assistance.finite_limits import solve_limit,verify_limit_result
from app.assistance.finite_sequences import solve_sequence,verify_sequence_result
from app.assistance.exact import prepare_exact


def checked(expression, operation):
    return check(prepare_exact(expression, operation=operation, variables=['x'], domain={'kind':'reals'}))


@pytest.mark.parametrize('family', FAMILIES)
@pytest.mark.parametrize('tier', TIERS)
@pytest.mark.parametrize('seed', (0, 137, 20261226))
@pytest.mark.parametrize('count', (5,10))
def test_deterministic_eligible_family_tier_count(family,tier,seed,count):
    used=set(); results=[]
    for index in range(count):
        for attempt in range(8):
            item=candidate(family,tier,seed,index,0,attempt)
            assert item==candidate(family,tier,seed,index,0,attempt)
            sig=fingerprint(item)
            if len(set(sig))!=len(sig) or set(sig)&used:continue
            assert eligible(item,family,tier)
            if item.system is not None:
                assert verify_system_result(item.system,solve_system(item.system))['kind']=='linear_system_checked'
            elif item.integral is not None:
                assert verify_integral_result(item.integral,solve_integral(item.integral))['kind']=='polynomial_integral_checked'
            elif item.finite is not None:
                assert verify_finite_result(item.finite,solve_finite(item.finite))['kind']=='finite_math_checked'
            elif item.number is not None:
                assert verify_number_result(item.number,solve_number(item.number))['kind']=='number_theory_checked'
            elif item.logic is not None:
                proof=solve_logic(item.logic)
                assert verify_logic_result(item.logic,proof)['kind']=='propositional_logic_checked'
            elif item.partition is not None:
                proof=solve_partition(item.partition)
                assert verify_partition_result(item.partition,proof)['kind']=='partition_probability_checked'
            elif item.matrix_task is not None:
                proof=solve_matrix_task(item.matrix_task)
                assert verify_matrix_result(item.matrix_task,proof)['kind']=='matrix_basics_checked'
            elif item.geometry is not None:
                proof=solve_geometry(item.geometry)
                assert verify_geometry_result(item.geometry,proof)['kind']=='vector_geometry_checked'
            elif item.inequality is not None:
                assert verify_inequality_result(item.inequality,solve_inequality(item.inequality))['kind']=='linear_inequality_checked'
            elif item.unit_circle is not None:
                assert verify_unit_circle_result(item.unit_circle,solve_unit_circle(item.unit_circle))['kind']=='unit_circle_checked'
            elif item.surface is not None:
                assert verify_surface_result(item.surface,solve_surface(item.surface))['kind']=='quadratic_surface_checked'
            elif item.series is not None:
                assert verify_series_result(item.series,solve_series(item.series))['kind']=='infinite_series_checked'
            elif item.area is not None:
                assert verify_area_result(item.area,solve_area(item.area))['kind']=='polynomial_area_checked'
            elif item.tangent is not None:
                assert verify_tangent_result(item.tangent,solve_tangent(item.tangent))['kind']=='tangent_lines_checked'
            elif item.limit is not None:
                assert verify_limit_result(item.limit,solve_limit(item.limit))['kind']=='finite_limit_checked'
            elif item.sequence is not None:
                assert verify_sequence_result(item.sequence,solve_sequence(item.sequence))['kind']=='finite_sequence_checked'
            elif item.stats is not None:
                assert verify_stats_result(item.stats,solve_stats(item.stats))['kind']=='descriptive_statistics_checked'
            else:
                assert item.expressions and all(checked(expr, item.operation)['status']=='checked' for expr in item.expressions)
            assert template(item) and all(expr in template(item) for expr in item.expressions)
            used.update(sig);results.append(item);break
    assert len(results)==count
    assert len(used)==sum(1 if item.system is not None or item.integral is not None or item.finite is not None or item.number is not None or item.stats is not None or item.sequence is not None or item.limit is not None or item.tangent is not None or item.area is not None or item.series is not None or item.surface is not None or item.unit_circle is not None or item.inequality is not None or item.geometry is not None or item.matrix_task is not None or item.partition is not None or item.logic is not None else len(item.expressions) for item in results)


def test_source_equivalents_rescaling_and_parameter_cases():
    def one(text,operation='solve'):
        return Candidate(operation,(text,))
    assert fingerprint(one('2*x+4=0'))==fingerprint(one('x=-2'))
    assert fingerprint(one('2*x^2-8*x+8=0'))==fingerprint(one('(x-2)^2=0'))
    assert fingerprint(one('x^2+3*x','differentiate'))==fingerprint(one('2*x^2+6*x','differentiate'))
    assert fingerprint(one('sin(2*x)','differentiate'))!=fingerprint(one('sin(3*x)','differentiate'))
    assert fingerprint(one('sin(-2*x)','differentiate'))==fingerprint(one('sin(2*x)','differentiate'))
    assert fingerprint(one('exp(2*x+1)','differentiate'))==fingerprint(one('exp(2*x+2)','differentiate'))
    assert not eligible(one('x^2=4'),'linear','Easy')
    assert not eligible(one('x^2+1=0'),'quadratic','Easy')
    assert not eligible(one('x+y=2'),'linear','Standard')
    assert not eligible(one('x/x=1'),'linear','Challenge')
    assert not eligible(one('x^100','differentiate'),'derivative','Easy')

from uuid import uuid4
import time
from test_assistance_s1 import classroom,call,SCOPE_A,SCOPE_B
from test_assistance_s3 import _enable_s3
from api_helpers import auth_headers


def start(**kwargs):
    return {'schema_version':1,'kind':'start','request_id':uuid4().hex,'tab_scope':SCOPE_A,'count':5,'tier':'Easy','families':['linear'],'seed':71,'examples':[],'confirmed':True,**kwargs}


def action(job,kind,**kwargs):
    return {'schema_version':1,'kind':kind,'request_id':uuid4().hex,'tab_scope':SCOPE_A,'job_id':job['job_id'],**kwargs}


def wait(client,room,owner,job):
    for _ in range(160):
        reply=call(client,room,owner,'practice',action(job,'status'));assert reply.status_code==200,reply.text
        job=reply.json()
        if job['status']!='pending':return job
        time.sleep(.1)
    pytest.fail('Practice deadline exceeded in test.')


def test_real_private_job_duplicate_lock_edit_and_end(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    from app.database import session
    from app.database.models import Room,Lesson
    from sqlalchemy import select
    owner,room,writer,viewer,outsider,*_=classroom
    req=start(examples=[{'operation':'solve','expression':'2*x+4=0'}])
    assert call(client,room,owner,'practice',req).status_code==503
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    assert call(client,room,writer,'practice',req).status_code==403
    assert call(client,room,viewer,'practice',req).status_code==403
    assert call(client,room,outsider,'practice',req).status_code==404
    assert call(client,room,owner,'practice',{**req,'provider':'anything'}).status_code==422
    assert call(client,room,owner,'practice',{**req,'confirmed':False}).status_code==422
    assert call(client,room,owner,'practice',{**req,'examples':[{'operation':'solve','expression':'student name + x=0'}]}).status_code==422
    data=call(client,room,owner,'practice',req);assert data.status_code==200,data.text
    assert data.headers['cache-control']=='private, no-store'
    job=data.json();assert job['status']=='pending' and job['verified_count']==0
    assert call(client,room,owner,'practice',req).json()['job_id']==job['job_id']
    assert call(client,room,owner,'practice',{**req,'seed':72}).status_code==409
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    assert call(client,room,writer,'practice',action(job,'status')).status_code==403
    # The real End lifecycle can proceed without waiting for this private job.
    # Use existing authorized endpoint, not a direct test-only state mutation.
    from app.rooms.lifecycle import room_status,ENDED
    headers=auth_headers(owner['access_token'])
    assert client.post(f"/rooms/{room['room_code']}/end/prepare",headers=headers).status_code==200
    end=client.post(f"/rooms/{room['room_code']}/end/confirm",headers=headers,json={'final_lesson':{'elements':[],'equations':[],'notes':'','base_revision':0}})
    assert end.status_code==200,end.text
    before=client.get(f"/rooms/{room['room_code']}/lesson",headers=headers);assert before.status_code==200,before.text
    assert client.get(f"/rooms/{room['room_code']}/assistance/v1/practice",headers=headers).status_code==200
    job=wait(client,room,owner,job);assert job['status']=='ready' and job['verified_count']==5,job
    assert all(i['keys'][0]['checked']['status']=='exact_checked' for i in job['items'])
    assert all(fingerprint(Candidate('solve',tuple(i['problem']['expressions'])))!=fingerprint(Candidate('solve',('x=-2',))) for i in job['items'])
    ids=[i['item_id'] for i in job['items']];first,second=job['items'][:2]
    lock=action(job,'lock',item_id=first['item_id'],revision=first['revision'],locked=True)
    job=call(client,room,owner,'practice',lock).json();assert job['items'][0]['locked']
    assert call(client,room,owner,'practice',lock).json()['items'][0]==job['items'][0]
    assert call(client,room,owner,'practice',action(job,'regenerate',item_id=first['item_id'],revision=job['items'][0]['revision'])).status_code==409
    edit=action(job,'edit',item_id=second['item_id'],revision=second['revision'],expression='x^2=4')
    edited=call(client,room,owner,'practice',edit).json();assert not edited['items'][1]['keys']
    job=wait(client,room,owner,edited);assert job['status']=='partial' and job['items'][1]['status']=='unverified' and not job['items'][1]['keys']
    assert job['items'][0]['keys']==first['keys']
    again=action(job,'regenerate',item_id=second['item_id'],revision=job['items'][1]['revision'])
    job=wait(client,room,owner,call(client,room,owner,'practice',again).json());assert job['status']=='ready' and [i['item_id'] for i in job['items']]==ids
    assert job['items'][0]['keys']==first['keys']
    assert not room_manager.get_snapshot(room['id'])[0] and not room_manager.get_equations(room['id'])
    with session.SessionLocal() as db:
        assert room_status(db.get(Room,room['id']))==ENDED
        saved=db.scalar(select(Lesson).where(Lesson.room_id==room['id']))
        if saved:assert all(getattr(saved,k)=='[]' for k in ('board_state_json','equations_json','graphs_json','graph_annotations_json'))
    cancelled=call(client,room,owner,'practice',action(job,'cancel')).json();assert cancelled['status']=='cancelled' and not any(i['keys'] or i['problem'] for i in cancelled['items'])
    # A new saved-board generation is authorized read-only, never reactivation.
    after=call(client,room,owner,'practice',start(families=['derivative'],seed=9));assert after.status_code==200,after.text
    after=wait(client,room,owner,after.json());assert after['verified_count']==5
    assert client.get(f"/rooms/{room['room_code']}/lesson",headers=headers).json()==before.json()
    with session.SessionLocal() as db:assert room_status(db.get(Room,room['id']))==ENDED


def test_bounded_partial_no_unchecked_keys_and_cancel(monkeypatch):
    import asyncio
    from app.assistance.practice_jobs import PracticeStore,parse,ATTEMPTS
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    import json
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),SCOPE_A)
    async def run():
        class NoProof:
            calls=0
            def submit(self,payload,active,complete):
                self.calls+=1
                asyncio.create_task(complete({'status':'unsupported','reason':'unsupported_family'}))
        async def authorize():return True
        store=PracticeStore();executor=NoProof();req=parse(json.dumps(start()).encode())
        job=store.start(scope,req,executor,authorize);await next(iter(store.tasks))
        current=store.act(scope,parse(json.dumps(action(job,'status')).encode()),executor,authorize)
        assert current['status']=='partial' and current['verified_count']==0 and all(not i['keys'] and i['status']=='unverified' for i in current['items'])
        assert 0<executor.calls<=ATTEMPTS*5
        cancelled=store.act(scope,parse(json.dumps(action(job,'cancel')).encode()),executor,authorize)
        assert cancelled['status']=='cancelled';await store.close();assert not store.jobs and not store.tasks
    asyncio.run(run())


def test_zero_and_repeated_roots_and_finite_parameter_ground_truth():
    cases=[('x^2-3*x=0',[('0',1),('3',1)]),('4*x^2-8*x+4=0',[('1',2)]),('2*x=0',[('0',1)]),('x^2+1=0',[])]
    for expression,expected in cases:
        result=checked(expression,'solve');assert result['status']=='checked'
        assert [(r['value'],r['multiplicity']) for r in result['claims'][0]['roots']]==expected
    item=candidate('quadratic','Challenge',137,2,0,0)
    assert item.mode=='parameter' and len(item.expressions)==3
    a,b=item.parameter_base
    results=[checked(text,'solve') for text in item.expressions]
    assert all(x['status']=='checked' for x in results)
    for k,result in zip(item.parameter,results):
        disc=b*b-4*a*k;roots=result['claims'][0]['roots']
        assert len(roots)==(2 if disc>0 else 1 if disc==0 else 0)
        if disc==0:assert roots[0]['multiplicity']==2


def test_active_cancellation_and_late_worker_cannot_resurrect(monkeypatch):
    import asyncio,json
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    scope=PrivateScope.from_access(AccessIdentity('owner','room',1),SCOPE_A)
    async def run():
        observed=asyncio.Event()
        class Held:
            def submit(self,payload,active,complete):
                self.active=active;self.complete=complete;observed.set()
        async def authorize():return True
        store=PracticeStore();executor=Held();req=parse(json.dumps(start()).encode())
        job=store.start(scope,req,executor,authorize);await asyncio.wait_for(observed.wait(),2)
        assert executor.active()
        cancel=store.act(scope,parse(json.dumps(action(job,'cancel')).encode()),executor,authorize)
        assert cancel['status']=='cancelled' and not executor.active()
        await executor.complete({'status':'checked','checked':{'forged':'late'}})
        await asyncio.sleep(0)
        view=store.act(scope,parse(json.dumps(action(job,'status')).encode()),executor,authorize)
        assert view['status']=='cancelled' and all(not i['keys'] and i['problem'] is None for i in view['items'])
        await store.close();assert not store.jobs and not store.tasks
    asyncio.run(run())


def test_scoped_logout_retires_only_exact_user_and_late_result(monkeypatch):
    import asyncio,json
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    first=PrivateScope.from_access(AccessIdentity('owner-one','room',1),SCOPE_A)
    second=PrivateScope.from_access(AccessIdentity('owner-two','other-room',1),SCOPE_B)
    async def run():
        observed=asyncio.Event()
        class Held:
            def __init__(self):self.pending=[]
            def submit(self,payload,active,complete):
                self.pending.append((active,complete))
                if len(self.pending)==2:observed.set()
        async def authorize():return True
        store=PracticeStore();executor=Held()
        a=store.start(first,parse(json.dumps(start()).encode()),executor,authorize)
        b=store.start(second,parse(json.dumps(start(tab_scope=SCOPE_B)).encode()),executor,authorize)
        await asyncio.wait_for(observed.wait(),2)
        records={j.id:j for j in store.jobs.values()};store.retire_user('owner-one')
        assert a['job_id'] not in store.jobs and b['job_id'] in store.jobs
        assert records[a['job_id']].status=='cancelled' and not any(i.keys or i.candidate for i in records[a['job_id']].items)
        assert records[b['job_id']].status=='pending' and sorted(active() for active,_ in executor.pending)==[False,True]
        for _,complete in executor.pending:await complete({'status':'checked','checked':{'forged':'late'}})
        await store.close();assert not store.jobs and not store.tasks
    asyncio.run(run())


def test_real_private_logout_old_token_relogin_and_zero_content(client,classroom,monkeypatch):
    from api_helpers import PASSWORD
    owner,room,writer,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    r=call(client,room,owner,'practice',start());assert r.status_code==200,r.text
    ready=wait(client,room,owner,r.json());assert ready['verified_count']==5
    store=client.app.state.practice_store
    ready_record=store.jobs[ready['job_id']]
    pending=call(client,room,owner,'practice',start(count=10,tier='Challenge',families=['quadratic']));assert pending.status_code==200,pending.text
    pending=pending.json();assert pending['status']=='pending';pending_record=store.jobs[pending['job_id']]
    assert client.post('/auth/logout',headers=auth_headers(owner['access_token'])).status_code==200
    assert ready['job_id'] not in store.jobs and pending['job_id'] not in store.jobs
    assert all(j.status=='cancelled' and not j.signatures and all(not i.keys and i.candidate is None for i in j.items) for j in (ready_record,pending_record))
    assert call(client,room,owner,'practice',action(ready,'status')).status_code==401
    login=client.post('/auth/login',json={'email':'s1host@example.com','password':PASSWORD});assert login.status_code==200,login.text
    new=login.json();assert new['access_token']!=owner['access_token']
    assert call(client,room,new,'practice',action(ready,'status')).status_code==404
    assert call(client,room,new,'practice',action(pending,'status')).status_code==404
    assert call(client,room,writer,'practice',action(ready,'status')).status_code==403
    for _ in range(40):
        if not store.tasks and not store.normalizations and not client.app.state.symbolic_executor.count:break
        time.sleep(.05)
    assert not store.tasks and not store.normalizations and not client.app.state.symbolic_executor.count


def test_cancel_keeps_physical_normalization_slot_until_completion(monkeypatch):
    import asyncio,json,threading
    from app.assistance import practice_jobs as p
    from app.assistance.access import AccessIdentity
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    real=p._eligible_signature;entered=[];guard=threading.Lock();release=threading.Event()
    def held(*args):
        with guard:entered.append(args[0])
        if not release.wait(4):raise RuntimeError('Synthetic hold exceeded.')
        return real(*args)
    monkeypatch.setattr(p,'_eligible_signature',held)
    def scope(user,tab):return PrivateScope.from_access(AccessIdentity(user,'room-'+user,1),tab)
    async def wait_for_count(n):
        async with asyncio.timeout(2):
            while len(entered)<n:await asyncio.sleep(.01)
    async def run():
        store=p.PracticeStore()
        class NoProof:
            def submit(self,payload,active,complete):asyncio.create_task(complete({'status':'unsupported','reason':'unsupported_family'}))
        executor=NoProof()
        async def authorize():return True
        a=scope('a',SCOPE_A);b=scope('b',SCOPE_B);c=scope('c','c'*64)
        try:
            first=store.start(a,p.parse(json.dumps(start()).encode()),executor,authorize)
            store.start(b,p.parse(json.dumps(start(tab_scope=SCOPE_B)).encode()),executor,authorize)
            await wait_for_count(2);assert len(store.normalizations)==p.MAX_ACTIVE==2
            store.act(a,p.parse(json.dumps(action(first,'cancel')).encode()),executor,authorize)
            third=store.start(c,p.parse(json.dumps(start(tab_scope='c'*64)).encode()),executor,authorize)
            # A third waiting job is genuinely admitted after first cancellation,
            # but neither physical slot has completed. It cannot start math.
            await asyncio.sleep(.05)
            assert len(entered)==2 and len(store.normalizations)==2 and store.jobs[third['job_id']].status=='pending'
            release.set();await wait_for_count(3)
            assert store.jobs[first['job_id']].status=='cancelled' and not any(i.keys or i.candidate for i in store.jobs[first['job_id']].items)
        finally:
            release.set();await store.close()
        assert not store.jobs and not store.tasks and not store.normalizations
    asyncio.run(run())
