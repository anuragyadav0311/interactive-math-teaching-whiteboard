"""P08 disposable database capacity, query plan and lifecycle evidence.
No direct DB other than the existing isolated db_engine fixture. No provider,
real account, release, archival/purge or schema change. Seeded over-cap rows
are a negative fixture only; never produced by production admission.
"""
import json
import math
import time
import pytest
from sqlalchemy import select,text,func
from app.assistance.provider_accounting import (AccountingDenied,ProviderAccounting,ProviderLimits,capacity_level,capacity_projection,capacity_snapshot,MAX_LEDGER_ROWS,CAPACITY_WARNING_ROWS,CAPACITY_CRITICAL_ROWS,DAY_MS,MINUTE_MS)
from app.database.migrations import ensure_current
from app.database.models import ProviderReservation,ProviderAccountingState
from test_provider_accounting import scope,rid,LOCAL,BINDING,ledger,receipt,LIMITS
from test_assistance_s1 import classroom
R=ProviderReservation.__table__

@pytest.mark.parametrize('count,level,remaining',[(0,'normal',100000),(79999,'normal',20001),(80000,'warning',20000),(94999,'warning',5001),(95000,'critical',5000),(99999,'critical',1),(100000,'blocked',0),(100001,'blocked',0)])
def test_static_content_free_thresholds(count,level,remaining):
    p=capacity_projection(count);assert p['level']==level and p['remaining_rows']==remaining and p['rows']==count and p['automatic_rotation'] is False
    assert p['admission_ceiling_reached']==(count>=MAX_LEDGER_ROWS)
    assert CAPACITY_WARNING_ROWS==80000 and CAPACITY_CRITICAL_ROWS==95000 and MAX_LEDGER_ROWS==100000


def seed_history(engine,first,count,now,*,include_unknown=False):
    # Bound each insert to 500 synthetic rows (works in both SQLite and PG16).
    created=now-2*DAY_MS
    with engine.begin() as conn:
        for start in range(first,first+count,500):
            batch=[]
            for i in range(start,min(first+count,start+500)):
                unsettled=include_unknown and i==first
                batch.append(dict(id=f'{i+1:032x}',request_key=f'{i+1:064x}',owner_key='a'*64,scope_key='b'*64,binding_key='c'*64,model_id='synthetic-history',model_revision='fixture-only',source='image',mode='hosted',price_version='synthetic-price-1',currency='XTS',max_input=10,max_output=20,max_image=5,input_rate=2,output_rate=3,image_rate=4,max_cost=100,actual_input=None,actual_output=None,actual_image=None,actual_cost=None if unsettled else 0,state='unknown' if unsettled else 'void',created_ms=created,expires_ms=created+90000,dispatched_ms=created+1 if unsettled else None,completed_ms=None if unsettled else created+2))
            conn.execute(R.insert(),batch)


def latency_summary(samples):
    values=sorted(samples);return {'n':len(values),'p50_ms':values[max(0,math.ceil(len(values)*.50)-1)]/1e6,'p95_ms':values[max(0,math.ceil(len(values)*.95)-1)]/1e6}


def query_plans(engine,now):
    prefix='EXPLAIN QUERY PLAN ' if engine.dialect.name=='sqlite' else 'EXPLAIN (FORMAT JSON) '
    commands={'capacity':'SELECT count(*) FROM provider_reservations','duplicate':'SELECT count(*) FROM provider_reservations WHERE request_key = :request','owner_rolling':'SELECT count(*) FROM provider_reservations WHERE owner_key = :owner AND created_ms > :now','inflight':"SELECT count(*) FROM provider_reservations WHERE state IN ('reserved','dispatched','unknown')",'daily_cost':"SELECT coalesce(sum(CASE WHEN state IN ('reserved','dispatched','unknown') THEN max_cost ELSE coalesce(actual_cost,max_cost) END),0) FROM provider_reservations WHERE mode='hosted' AND (state IN ('reserved','dispatched','unknown') OR completed_ms >= :now)"}
    with engine.connect() as conn:return {name:[str(row) for row in conn.execute(text(prefix+sql),{'request':'f'*64,'owner':'a'*64,'now':now-MINUTE_MS})] for name,sql in commands.items()}


def test_actual_disposable_ceiling_99999_100000_100001_and_latency(client,db_engine,classroom,monkeypatch,caplog):
    ensure_current(db_engine);clock=[DAY_MS*30000+1000];base=ledger(db_engine,LIMITS,clock);other=ledger(db_engine,LIMITS,clock)
    with db_engine.begin() as conn:conn.execute(ProviderAccountingState.__table__.insert().values(id=1,serial=0,last_epoch_ms=clock[0],policy_key=base.policy_key,currency='XTS'))
    seed_history(db_engine,0,99979,clock[0],include_unknown=True)
    samples=[]
    for i in range(20):
        clock[0]+=2*MINUTE_MS;book=base if i%2==0 else other;start=time.perf_counter_ns();ticket=book.reserve(scope('synthetic-'+str(i)),rid(200000+i),LOCAL);samples.append(time.perf_counter_ns()-start);book.abort(ticket)
    before=capacity_snapshot(db_engine);assert before['rows']==99999 and before['unknown_rows']==1 and before['remaining_rows']==1
    # Two independent actual accounting instances compete for the last row.
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    clock[0]+=2*MINUTE_MS;gate=Barrier(2)
    def final_attempt(book,index):
        gate.wait(5)
        try:return book.reserve(scope('synthetic-last-'+str(index)),rid(200100+index),LOCAL)
        except AccountingDenied as error:return error.reason
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending=[pool.submit(final_attempt,base,0),pool.submit(final_attempt,other,1)];results=[f.result(12) for f in pending]
    assert results.count('capacity')==1;last=next(v for v in results if not isinstance(v,str));base.abort(last)
    exact=capacity_snapshot(db_engine);assert exact['rows']==100000 and exact['level']=='blocked' and exact['unknown_rows']==1 and exact['held_rows']==1
    denied=[]
    for i in range(20):
        start=time.perf_counter_ns()
        with pytest.raises(AccountingDenied) as error:other.reserve(scope('synthetic-denied-'+str(i)),rid(201000+i),LOCAL)
        denied.append(time.perf_counter_ns()-start);assert error.value.reason=='capacity'
    # Negative seeded fixture beyond ceiling; no application admission or purge.
    seed_history(db_engine,300000,1,clock[0]);over=capacity_snapshot(db_engine);assert over['rows']==100001 and over['level']=='blocked'
    with pytest.raises(AccountingDenied) as error:base.reserve(scope('synthetic-over-cap'),rid(299999),LOCAL)
    assert error.value.reason=='capacity'
    with db_engine.connect() as conn:
        row=conn.execute(select(R.c.state,R.c.max_cost,R.c.actual_cost).where(R.c.id==f'{1:032x}')).one()
        assert tuple(row)==('unknown',100,None) and conn.scalar(select(func.count()).select_from(R))==100001
    for snapshot in (before,exact,over):assert 'synthetic-history' not in json.dumps(snapshot) and snapshot['read_only'] and snapshot['unknown_rows']==1
    assert any('level=critical' in m and 'review_required=true' in m for m in caplog.messages)
    assert any('level=blocked' in m for m in caplog.messages) and not any('synthetic-' in m for m in caplog.messages)
    print(json.dumps({'db':db_engine.dialect.name,'admitted':latency_summary(samples),'at_ceiling_refused':latency_summary(denied),'query_plans':query_plans(db_engine,clock[0]),'exact_counts':[before['rows'],exact['rows'],over['rows']]}))
    # Actual web API capacity denial before secret/provider, followed by ordinary
    # board image and deterministic exact maths in the same disposable room.
    from app.assistance import hosted_visual as h
    from test_hosted_visual import enabled,req
    from test_provider_accounting import MeteredTransport,configured
    from test_assistance_s1 import payload
    from test_assistance_s8 import joined,checked
    from test_assistance_s9 import add
    from test_lesson_files import _upload,_image_element
    from api_helpers import auth_headers
    enabled(monkeypatch);owner,room,writer,viewer,*_=classroom;fake=MeteredTransport();secret=[]
    runtime=h.HostedVisualRuntime(configured(),fake,lambda ref:secret.append(ref),base);client.app.state.assistance_hosted_visual_runtime=runtime
    code=room['room_code'];head=auth_headers(owner['access_token']);path=f'/rooms/{code}/assistance/v1/hosted_visual'
    denied=client.post(path,headers=head,json=req(runtime,request_id=rid(999999)));assert denied.status_code==429 and not secret and not fake.calls
    with joined(client,room,owner,viewer) as (host,peer):
        assert _upload(client,code,owner['access_token'],'capacity-image').status_code==201
        image={**_image_element('capacity-image','capacity-board-image'),'version':1,'versionNonce':17,'isDeleted':False};add(host,peer,image,0)
        answer=checked(client,room,owner,payload(text='2*x+3=7'));claim=answer['outcome']['claims'][0];assert claim['roots']==[{'value':'2','multiplicity':1}]
    assert capacity_snapshot(db_engine)['rows']==100001 and not secret and not fake.calls



def test_unknown_near_expiry_reservation_and_capacity_aggregate_no_write(db_engine):
    ensure_current(db_engine);clock=[DAY_MS*30000+1000];a=ledger(db_engine,LIMITS,clock);b=ledger(db_engine,LIMITS,clock)
    ticket=a.reserve(scope('synthetic-near-expiry'),rid(1),BINDING);a.dispatch(ticket);clock[0]+=89999;a.settle(ticket,receipt(ticket));assert capacity_snapshot(db_engine)['counts']['settled']==1
    clock[0]+=MINUTE_MS;late=b.reserve(scope('synthetic-late'),rid(2),BINDING);b.dispatch(late);clock[0]+=90001
    before=capacity_snapshot(db_engine);assert before['counts']['dispatched']==1 # read-only snapshot does not expire it
    with pytest.raises(AccountingDenied):b.settle(late,receipt(late))
    b.abort(late);clock[0]+=DAY_MS;after=capacity_snapshot(db_engine);assert after['counts']['unknown']==1 and after['held_rows']==1
    with pytest.raises(AccountingDenied):a.reconcile(late.id,usage=receipt(late),operator_confirmed=False)
    a.reconcile(late.id,usage=receipt(late),operator_confirmed=True);assert capacity_snapshot(db_engine)['counts']['settled']==2


def test_operator_capacity_cli_is_content_free_and_read_only(client,db_engine,capsys):
    from app.cli import main
    a=ledger(db_engine);ticket=a.reserve(scope('synthetic-cli-owner','synthetic-cli-room'),rid(1),BINDING);a.dispatch(ticket);a.abort(ticket)
    assert main(['provider-accounting-capacity'])==0;output=capsys.readouterr().out;value=json.loads(output)
    assert value['unknown_rows']==1 and value['rows']==1 and value['read_only'] and ticket.id not in output and 'synthetic-cli' not in output and 'synthetic-price' not in output
    with db_engine.connect() as conn:assert conn.scalar(select(R.c.state).where(R.c.id==ticket.id))=='unknown'
