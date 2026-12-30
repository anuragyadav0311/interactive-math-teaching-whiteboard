"""Actual SQLite/PG specialist request accounting with synthetic proof only."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import json
from threading import Barrier
import pytest
from alembic import command
from sqlalchemy import select,text,inspect
from app.assistance.access import AccessIdentity
from app.assistance.provider_accounting import AccountingDenied,DAY_MS,MINUTE_MS
from app.assistance.specialist_accounting import SpecialistLimits,SpecialistRequestAccounting,REQUEST_TTL_MS
from app.assistance.operator_specialist_reader import SpecialistUsage,SpecialistReply,SpecialistOperatorAdapter,SpecialistRequestPrice
from app.assistance.operator_native_reader import OperatorReaderRefused
from app.database.models import SpecialistRequestReservation,ProviderReservation
from app.database.migrations import config_for,ensure_current,detect_revision,current_revision,SchemaMismatch
from test_operator_specialist_adapter import plan,source,WHO,SCOPE,VERSION
from test_provider_accounting import rid

P=plan('mathpix-strokes-v1');PRICE=P.price;BINDING=P.binding_id
R=SpecialistRequestReservation.__table__
HEAD='0010_specialist_request_meter';OLD='0009_provider_accounting'
LIMITS=SpecialistLimits(allow_specialist=True,currency='XTS',owner_daily_micros=500,global_daily_micros=1000,total_micros=2000)
def scope(user='specialist-owner',room='r1',version=0):return AccessIdentity(user,room,version)
def rows(engine):
    with engine.connect() as c:return list(c.execute(select(R).order_by(R.c.created_ms,R.c.id)).mappings())
def usage(t,micros=80,count=1,digest='a'*64):return SpecialistUsage(t.dispatch_id,t.price_version,count,micros,digest)
def ledger(engine,limits=LIMITS,clock=None):return SpecialistRequestAccounting(engine,limits,clock=(lambda _:clock[0]) if clock is not None else None)
def ready(engine,limits=LIMITS,clock=None):ensure_current(engine);return ledger(engine,limits,clock)
def old_config(engine):
    c=config_for(engine.url);c.attributes['engine']=engine;c.attributes['configure_logger']=False;return c

def test_additive_migration_empty_rollback_and_history_downgrade_guard(db_engine):
    config=old_config(db_engine);command.upgrade(config,OLD)
    assert detect_revision(db_engine)==OLD
    with db_engine.begin() as c:c.execute(text("INSERT INTO users(id,name,email,password_hash,role,token_version,created_at) VALUES('synthetic_specialist_user','Synthetic','specialist@example.invalid','notreal','MEMBER',0,'2026-01-01 00:00:00')"))
    assert ensure_current(db_engine)==HEAD and detect_revision(db_engine)==HEAD
    assert {'specialist_accounting_state','specialist_request_reservations'}<=set(inspect(db_engine).get_table_names())
    command.downgrade(config,OLD)
    assert detect_revision(db_engine)==OLD
    with db_engine.connect() as c:assert c.scalar(text('SELECT COUNT(*) FROM users'))==1
    a=ready(db_engine);t=a.reserve(scope(),rid(1),BINDING,PRICE);a.abort(t)
    # Even a void row protects lifetime request identity and rate accounting.
    with pytest.raises(RuntimeError,match='Specialist accounting history'):command.downgrade(config,OLD)
    assert detect_revision(db_engine)==HEAD and current_revision(db_engine)==HEAD and len(rows(db_engine))==1 and rows(db_engine)[0]['state']=='void'

def test_partial_specialist_migration_refused_not_adopted(db_engine):
    config=old_config(db_engine);command.upgrade(config,OLD)
    with db_engine.begin() as c:c.execute(text('CREATE TABLE specialist_accounting_state (id INTEGER PRIMARY KEY)'))
    with pytest.raises(SchemaMismatch,match='Specialist accounting schema'):detect_revision(db_engine)
    with pytest.raises(SchemaMismatch):ensure_current(db_engine)
    assert current_revision(db_engine)==OLD

def test_default_disabled_and_exact_independent_currency_budget(db_engine):
    a=ready(db_engine,SpecialistLimits());assert a.available() and not a.qualifies(PRICE)
    with pytest.raises(AccountingDenied) as err:a.reserve(scope(),rid(1),BINDING,PRICE)
    assert err.value.reason=='budget' and not rows(db_engine)
    b=ledger(db_engine,LIMITS)
    with pytest.raises(AccountingDenied):b.reserve(scope(),rid(1),BINDING,SpecialistRequestPrice('USD','other',100,True))
    t=b.reserve(scope(),rid(1),BINDING,PRICE)
    assert t.scope_key and len(t.scope_key)==64
    # Existing token ledger stays empty; request charges never become fake
    # token input/output or currency of another ledger.
    with db_engine.connect() as c:assert not c.execute(select(ProviderReservation.__table__)).all()
    b.abort(t);assert rows(db_engine)[0]['billed_requests']==0 and rows(db_engine)[0]['actual_cost']==0

def test_atomic_multi_instance_admission_and_lifetime_replay(db_engine):
    a=ready(db_engine);b=ledger(db_engine);barrier=Barrier(2)
    def reserve(book,room):
        barrier.wait(5)
        try:return book.reserve(scope(room=room),rid(1),BINDING,PRICE)
        except AccountingDenied as e:return e.reason
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(reserve,a,'r1');y=pool.submit(reserve,b,'r2');results=[x.result(10),y.result(10)]
    assert results.count('duplicate')==1
    ticket=next(t for t in results if not isinstance(t,str))
    other=a.reserve(scope('second'),rid(2),BINDING,PRICE)
    with pytest.raises(AccountingDenied) as e:b.reserve(scope('third'),rid(3),BINDING,PRICE)
    assert e.value.reason=='busy'
    with pytest.raises(AccountingDenied):b.dispatch(replace(ticket,scope_key='f'*64))
    a.dispatch(ticket)
    with pytest.raises(AccountingDenied):b.dispatch(ticket)
    b.settle(ticket,usage(ticket));a.abort(other)
    again=ledger(db_engine)
    with pytest.raises(AccountingDenied) as e:again.reserve(scope(room='other',version=1),rid(1),BINDING,PRICE)
    assert e.value.reason=='duplicate'
    assert sorted(r['state'] for r in rows(db_engine))==['settled','void']
    assert sum(r['actual_cost'] for r in rows(db_engine))==80
    assert 'specialist-owner' not in str(rows(db_engine)) and 'r1' not in str(rows(db_engine))

def test_unknown_invoice_holds_account_and_time_backward_reconcile(db_engine):
    clock=[DAY_MS*30000+1000];limits=SpecialistLimits(allow_specialist=True,currency='XTS',owner_daily_micros=100,global_daily_micros=200,total_micros=200)
    a=ready(db_engine,limits,clock);b=ledger(db_engine,limits,clock)
    t=a.reserve(scope(),rid(1),BINDING,PRICE);a.dispatch(t);a.abort(t)
    clock[0]+=DAY_MS
    with pytest.raises(AccountingDenied) as e:b.reserve(scope(room='other'),rid(2),BINDING,PRICE)
    assert e.value.reason=='busy' and rows(db_engine)[0]['state']=='unknown' and rows(db_engine)[0]['actual_cost'] is None
    with pytest.raises(AccountingDenied):b.reconcile(t.dispatch_id,usage=usage(t,101),operator_confirmed=True)
    with pytest.raises(AccountingDenied):b.reconcile(t.dispatch_id,charge_maximum=True)
    with pytest.raises(AccountingDenied):a.reconfigure(limits,operator_confirmed=True)
    b.reconcile(t.dispatch_id,charge_maximum=True,operator_confirmed=True)
    row=rows(db_engine)[0];assert row['state']=='max_charge' and row['actual_cost']==100 and row['billed_requests'] is None
    with pytest.raises(AccountingDenied):b.reconcile(t.dispatch_id,charge_maximum=True,operator_confirmed=True)
    clock[0]-=DAY_MS*2
    with pytest.raises(AccountingDenied) as e:a.reserve(scope(),rid(2),BINDING,PRICE)
    assert e.value.reason=='budget'
    clock[0]+=DAY_MS*3
    u=a.reserve(scope(),rid(2),BINDING,PRICE);a.dispatch(u);a.settle(u,usage(u,100))
    with pytest.raises(AccountingDenied) as e:a.reserve(scope('another'),rid(3),BINDING,PRICE)
    assert e.value.reason=='budget'

def test_expiry_zero_request_invoice_duplicate_receipts_and_invalid_hold(db_engine):
    clock=[DAY_MS*30000+1];a=ready(db_engine,clock=clock)
    t=a.reserve(scope(),rid(1),BINDING,PRICE);clock[0]+=REQUEST_TTL_MS+1
    # A new committed admission expires the old undispatched slot.
    u=a.reserve(scope(),rid(2),BINDING,PRICE);assert rows(db_engine)[0]['state']=='void'
    a.dispatch(u);a.settle(u,usage(u,0,0));assert rows(db_engine)[1]['billed_requests']==0
    clock[0]+=MINUTE_MS+1
    v=a.reserve(scope(),rid(3),BINDING,PRICE);a.dispatch(v)
    with pytest.raises(AccountingDenied) as e:a.settle(v,usage(v,80,1,digest='a'*64))
    assert e.value.reason=='usage' and rows(db_engine)[2]['state']=='unknown'
    with pytest.raises(AccountingDenied):a.reconcile(v.dispatch_id,usage=usage(v,0,0,digest='a'*64),operator_confirmed=True)
    a.reconcile(v.dispatch_id,usage=usage(v,50,1,digest='b'*64),operator_confirmed=True)
    assert rows(db_engine)[2]['actual_cost']==50
    z=a.reserve(scope('another'),rid(9),BINDING,PRICE);a.dispatch(z)
    with pytest.raises(AccountingDenied):a.settle(z,usage(z,1,0,digest='c'*64))
    assert next(r for r in rows(db_engine) if r['id']==z.dispatch_id)['state']=='unknown'

def test_policy_rotation_requires_no_live_or_unknown_and_old_replicas_refuse(db_engine):
    a=ready(db_engine)
    t=a.reserve(scope(),rid(1),BINDING,PRICE)
    updated=SpecialistLimits(allow_specialist=True,currency='XTS',owner_daily_micros=400,global_daily_micros=800,total_micros=1600)
    with pytest.raises(AccountingDenied):a.reconfigure(updated,operator_confirmed=True)
    a.abort(t)
    with pytest.raises(AccountingDenied):a.reconfigure(updated)
    a.reconfigure(updated,operator_confirmed=True)
    with pytest.raises(AccountingDenied) as e:a.reserve(scope(),rid(2),BINDING,PRICE)
    assert e.value.reason=='configuration'
    b=ledger(db_engine,updated);assert b.available()
    with pytest.raises(AccountingDenied) as e:b.reserve(scope(room='other'),rid(1),BINDING,PRICE)
    assert e.value.reason=='duplicate'

def test_actual_specialist_adapter_uses_real_durable_request_ledger_with_synthetic_wire(db_engine):
    p=plan('mathpix-strokes-v1');lease,scene,refs=source(p.protocol);a=ready(db_engine);seen=[]
    class Wire:
        def post(self,plan,body,headers,guard,cancelled):
            row=rows(db_engine)[0];assert row['state']=='dispatched' and guard() and not cancelled()
            assert row['maximum_cost']==100 and json.loads(body)['metadata']=={'improve_mathpix':False}
            assert not any(k in row for k in ('max_input','input_rate','output_rate','image_rate'))
            assert b'synthetic-owner' not in body and b'ink-a' not in body
            seen.append(1)
            out={'version':VERSION,'latex_styled':r'\frac{x_1}{2}=3','text':r'\(\frac{x_1}{2}=3\)','confidence':.98,'confidence_rate':.99}
            return SpecialistReply(json.dumps(out).encode(),SpecialistUsage(row['id'],p.price.price_version,1,77,'f'*64))
    def resolve(_):assert rows(db_engine)[0]['state']=='reserved';return 'synthetic-only'
    adapter=SpecialistOperatorAdapter(p,a,resolve,fixture_transport=Wire())
    current=lambda:(WHO,*SCOPE,scene,refs)
    result=adapter.read(lease,current,lambda:False)
    assert result['disposition']=='review_required' and result['notation']=='((x_1)/(2))=3'
    assert len(seen)==1 and len(rows(db_engine))==1 and rows(db_engine)[0]['state']=='settled' and rows(db_engine)[0]['actual_cost']==77
    with pytest.raises(OperatorReaderRefused):adapter.read(lease,current,lambda:False)
    # A new wrapper/lease cannot replay the durable same request.
    new,scene2,refs2=source(p.protocol);second=SpecialistOperatorAdapter(p,ledger(db_engine),lambda _:pytest.fail('replayed credential'),fixture_transport=Wire())
    with pytest.raises(OperatorReaderRefused):second.read(new,lambda:(WHO,*SCOPE,scene2,refs2),lambda:False)
    assert len(seen)==1
