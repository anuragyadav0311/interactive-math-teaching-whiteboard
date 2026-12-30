"""Actual shared DB, synthetic gateway replies only; never DNS or vendor calls."""
from concurrent.futures import ThreadPoolExecutor
import json
from threading import Barrier,Event
from unittest.mock import patch

import pytest
from alembic import command
from sqlalchemy import inspect,select,text

from app.assistance import hosted_visual as h
from app.assistance import same_host_visual as sh
from app.assistance.access import AccessIdentity
from app.assistance.provider_accounting import (AccountingDenied,ProviderAccounting,ProviderBinding,ProviderLimits,MeteredPrice,load_provider_limits,DAY_MS,MINUTE_MS)
from app.database.migrations import config_for,ensure_current,detect_revision,SchemaMismatch
from app.database.models import ProviderReservation
from api_helpers import auth_headers
from test_assistance_s1 import classroom
from test_hosted_visual import CONFIG,PROFILE,enabled,req,png,SECRET
from test_same_host_visual import config as local_config,FixtureSameHost

# XTS is the ISO reserved testing currency, not an actual spending decision.
PRICE={'contract':'inkplot-metering-v1','currency':'XTS','price_version':'synthetic-price-1','max_input':10,'max_output':20,'max_image':5,'input_rate':2,'output_rate':3,'image_rate':4,'operator_metering_approved':True}
METER=MeteredPrice.model_validate(PRICE)
LIMITS=ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=200,global_daily_micros=300,total_micros=600)
BINDING=ProviderBinding('hosted','a'*64,'synthetic','snapshot-1','image',METER)
LOCAL=ProviderBinding('same_host','b'*64,'synthetic-local','c'*64,'image')
R=ProviderReservation.__table__

def scope(id='owner-a',room='room-a',token=0):return AccessIdentity(id,room,token)
def rid(i):return f'{i:032x}'
def rows(engine):
    with engine.connect() as c:return list(c.execute(select(R).order_by(R.c.created_ms,R.c.id)).mappings())
def receipt(ticket,i=1,o=2,p=1):return {'dispatch_id':ticket.id,'price_version':ticket.price_version,'input_units':i,'output_units':o,'image_units':p}
def ledger(engine,limits=LIMITS,clock=None):return ProviderAccounting(engine,limits,clock=(lambda _:clock[0]) if clock is not None else None)
def ready(engine,limits=LIMITS,clock=None):ensure_current(engine);return ledger(engine,limits,clock)


def test_migration_forward_rollback_preserves_ordinary_tables_and_refuses_accounting_history(db_engine):
    ac=config_for(db_engine.url);ac.attributes['engine']=db_engine
    command.upgrade(ac,'0008_room_lifecycle_and_file_commit')
    with db_engine.begin() as conn:conn.execute(text("INSERT INTO users(id,name,email,password_hash,role,token_version,created_at) VALUES('opaque_fixture','Synthetic','test@example.edu','notreal','MEMBER',0,'2026-01-01 00:00:00')"))
    assert ensure_current(db_engine)=='0010_specialist_request_meter'
    assert {'provider_accounting_state','provider_reservations'}<=set(inspect(db_engine).get_table_names())
    command.downgrade(ac,'0008_room_lifecycle_and_file_commit');assert detect_revision(db_engine)=='0008_room_lifecycle_and_file_commit'
    with db_engine.connect() as conn:assert conn.scalar(text('SELECT count(*) FROM users'))==1
    ensure_current(db_engine);a=ledger(db_engine);a.reserve(scope(),rid(1),BINDING)
    # The new empty specialist ledger safely downgrades by itself without
    # touching the existing provider history. Then exercise its old guard.
    command.downgrade(ac,'0009_provider_accounting');assert detect_revision(db_engine)=='0009_provider_accounting'
    with pytest.raises(RuntimeError,match='accounting history'):command.downgrade(ac,'0008_room_lifecycle_and_file_commit')
    assert detect_revision(db_engine)=='0009_provider_accounting' and len(rows(db_engine))==1


def test_two_actual_independent_ledger_instances_and_admissions_atomic_owner_and_global_concurrency(db_engine):
    first=ready(db_engine);second=ledger(db_engine);admissions=[h.VisualAdmission(),h.VisualAdmission()];gate=Barrier(2)
    def one(book,guard,access,request):
        key=guard.admit(access,request)
        try:
            gate.wait(5)
            try:return book.reserve(access,request,BINDING)
            except AccountingDenied as e:return e.reason
        finally:guard.release(key)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures=[pool.submit(one,first,admissions[0],scope(room='room-a'),rid(1)),pool.submit(one,second,admissions[1],scope(room='room-b'),rid(2))];results=[f.result(12) for f in futures]
    assert len(rows(db_engine))==1 and results.count('busy')==1
    winner=next(r for r in results if not isinstance(r,str))
    receipt2=first.reserve(scope('owner-b'),rid(3),BINDING)
    with pytest.raises(AccountingDenied,match='unavailable') as error:second.reserve(scope('owner-c'),rid(4),LOCAL)
    assert error.value.reason=='busy'
    first.dispatch(winner)
    with pytest.raises(AccountingDenied) as error:second.dispatch(winner)
    assert error.value.reason=='duplicate'
    first.settle(winner,receipt(winner));second.abort(receipt2)
    # Account-wide ID cannot be reused in another room, after process restart,
    # or after token rotation; no second charge or private result reconstructed.
    won_request=rid(1) if not isinstance(results[0],str) else rid(2)
    restart=ledger(db_engine)
    with pytest.raises(AccountingDenied) as error:restart.reserve(scope(room='other',token=1),won_request,BINDING)
    assert error.value.reason=='duplicate'
    assert [row['state'] for row in rows(db_engine)].count('settled')==1
    assert sum(row['actual_cost'] or 0 for row in rows(db_engine))==12


def test_same_host_resource_slot_and_account_across_rooms_without_monetary_spend(db_engine):
    a=ready(db_engine,ProviderLimits());b=ledger(db_engine,ProviderLimits())
    assert not a.qualifies(BINDING) and a.qualifies(LOCAL)
    t=a.reserve(scope(),rid(1),LOCAL);a.dispatch(t)
    with pytest.raises(AccountingDenied) as e:b.reserve(scope('other'),rid(2),LOCAL)
    assert e.value.reason=='busy'
    a.settle(t)
    u=b.reserve(scope('other'),rid(2),LOCAL);b.abort(u)
    assert {r['actual_cost'] for r in rows(db_engine)}=={0}


def test_rate_day_total_and_backward_clock_do_not_reset_unknown_spend(db_engine):
    clock=[DAY_MS*30000+1000]
    limits=ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=100,global_daily_micros=200,total_micros=200,owner_per_minute=2,owner_per_day=2,global_per_minute=4,global_per_day=4)
    a=ready(db_engine,limits,clock);b=ledger(db_engine,limits,clock)
    t=a.reserve(scope(),rid(1),BINDING);a.dispatch(t);a.abort(t)
    # Unknown dispatch holds active slot and maximum across all clock changes.
    clock[0]+=DAY_MS
    with pytest.raises(AccountingDenied) as e:b.reserve(scope(room='next'),rid(2),BINDING)
    assert e.value.reason=='busy'
    # Failed reconciliation/over-limit wrong version cannot erase reservation.
    with pytest.raises(AccountingDenied):b.reconcile(t.id,usage=receipt(t,11),operator_confirmed=True)
    with pytest.raises(AccountingDenied):b.reconcile(t.id,charge_maximum=True)
    assert rows(db_engine)[0]['state']=='unknown' and rows(db_engine)[0]['actual_cost'] is None
    b.reconcile(t.id,charge_maximum=True,operator_confirmed=True)
    assert rows(db_engine)[0]['actual_cost']==100
    with pytest.raises(AccountingDenied):b.reconcile(t.id,charge_maximum=True,operator_confirmed=True)
    # Full same-owner daily charge until another real DB UTC day, backwards
    # movement must not reset recorded time or limits.
    clock[0]-=DAY_MS*2
    with pytest.raises(AccountingDenied) as e:a.reserve(scope(room='next'),rid(2),BINDING)
    assert e.value.reason=='budget'
    clock[0]+=DAY_MS*3
    u=a.reserve(scope(room='next'),rid(2),BINDING);a.dispatch(u);a.settle(u,receipt(u))
    with pytest.raises(AccountingDenied) as e:a.reserve(scope('other'),rid(3),BINDING)
    assert e.value.reason=='budget' # total 112 + next worst-case100 >200


def test_rate_per_owner_across_rooms_global_window_and_expiry_without_dispatch(db_engine):
    clock=[DAY_MS*30001+1000];limits=ProviderLimits(owner_per_minute=2,owner_per_day=2,global_per_minute=2,global_per_day=3)
    a=ready(db_engine,limits,clock);b=ledger(db_engine,limits,clock)
    for n in (1,2):ticket=a.reserve(scope(room=f'room{n}'),rid(n),LOCAL);a.abort(ticket)
    with pytest.raises(AccountingDenied):b.reserve(scope('other'),rid(3),LOCAL)
    clock[0]+=MINUTE_MS+1
    with pytest.raises(AccountingDenied):b.reserve(scope(room='third'),rid(3),LOCAL)
    t=b.reserve(scope('other'),rid(3),LOCAL)
    # Different owner, after minute clears and active local slot is safely void:
    # global day still counts all three previous admissions.
    b.abort(t);clock[0]+=MINUTE_MS+1
    with pytest.raises(AccountingDenied):a.reserve(scope('third-owner'),rid(8),LOCAL)
    # Separate next-day reservation remains undispatched over the following day.
    clock[0]+=DAY_MS;t=b.reserve(scope('other'),rid(6),LOCAL)
    clock[0]+=DAY_MS
    # Only undispatched expired slot is safe to release; stale dispatch denied.
    with pytest.raises(AccountingDenied):a.dispatch(t)
    future=a.reserve(scope('other'),rid(4),LOCAL);a.abort(future)
    assert next(row for row in rows(db_engine) if row['id']==t.id)['state']=='void'


def test_policy_mismatch_and_operator_reconfigure_preserves_spend_and_does_not_reactivate_stale_worker(db_engine):
    a=ready(db_engine);new=ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=200,global_daily_micros=300,total_micros=500)
    t=a.reserve(scope(),rid(1),BINDING);a.dispatch(t)
    with pytest.raises(AccountingDenied):a.reconfigure(new,operator_confirmed=True)
    a.settle(t,receipt(t));b=ledger(db_engine,new)
    with pytest.raises(AccountingDenied) as err:b.reserve(scope(),rid(2),BINDING)
    assert err.value.reason=='configuration'
    a.reconfigure(new,operator_confirmed=True)
    with pytest.raises(AccountingDenied):a.reserve(scope(),rid(2),BINDING)
    t2=b.reserve(scope(),rid(2),BINDING);b.abort(t2)
    assert sum(row['actual_cost'] or 0 for row in rows(db_engine))==12
    with pytest.raises(AccountingDenied):b.reconfigure(new.model_copy(update={'currency':'ZZZ'}),operator_confirmed=True)


class MeteredTransport:
    def __init__(self,kind='success',on_post=None):self.kind=kind;self.calls=[];self.on_post=on_post
    def close(self):pass
    def post(self,profile,body,credential,current,cancelled):
        assert credential==SECRET;self.calls.append(body)
        a=body['accounting'];assert a['maximum_micros']==100 and a['contract']=='inkplot-metering-v1'
        assert 'request_id' not in body and set(a)=={'contract','dispatch_id','price_version','currency','max_input_units','max_output_units','max_image_units','maximum_micros'}
        if self.on_post:self.on_post(a)
        if self.kind in ('429','503','timeout','cancel'):raise h.HostedVisualError(self.kind)
        value={'schema_version':1,'model_id':profile.declaration.identity.model_id,'revision':profile.declaration.identity.revision,'disposition':'review_required','notation':'x=2'}
        if self.kind!='unknown':value['accounting_usage']={'dispatch_id':a['dispatch_id'],'price_version':a['price_version'],'input_units':1,'output_units':2,'image_units':1 if self.kind!='over' else 500}
        if self.kind=='wrong_binding':value['revision']='other-revision'
        return value


def configured(meter=True):return h.parse_config(json.dumps({**CONFIG,'profiles':[{**PROFILE,**({'metering':PRICE} if meter else {})}]}))
def test_real_route_default_zero_no_credential_no_post_and_manual_still_available(client,db_engine,classroom,monkeypatch):
    enabled(monkeypatch);owner,room,writer,*_=classroom
    route=f'/rooms/{room["room_code"]}/assistance/v1';head=auth_headers(owner['access_token'])
    a=ledger(db_engine,ProviderLimits());transport=MeteredTransport();
    rt=h.HostedVisualRuntime(configured(),transport,lambda _:pytest.fail('no credential at default-zero'),a)
    client.app.state.assistance_hosted_visual_runtime=rt
    caps=client.get(route+'/capabilities',headers=head).json();assert caps['hosted_readers'][0]['state']=='unqualified' and caps['exact']
    r=client.post(route+'/hosted_visual',headers=head,json=req(rt));assert r.status_code==503 and 'spending' in r.text
    assert client.post(route+'/hosted_visual',headers=auth_headers(writer['access_token']),json=req(rt)).status_code==403
    assert not transport.calls and not rows(db_engine)


@pytest.mark.parametrize('kind',['success','429','503','timeout','cancel','unknown','over','wrong_binding'])
def test_actual_metered_route_known_usage_or_unknown_no_retry_no_duplicate_and_privacy(client,db_engine,classroom,monkeypatch,kind):
    enabled(monkeypatch);owner,room,*_=classroom;head=auth_headers(owner['access_token']);path=f'/rooms/{room["room_code"]}/assistance/v1/hosted_visual'
    a=ledger(db_engine);resolved=[]
    def before_post(meta):
        rr=rows(db_engine);assert len(rr)==1 and rr[0]['state']=='dispatched' and rr[0]['id']==meta['dispatch_id']
    fake=MeteredTransport(kind,before_post)
    def resolver(ref):
        rr=rows(db_engine);assert len(rr)==1 and rr[0]['state']=='reserved';resolved.append(ref);return SECRET
    rt=h.HostedVisualRuntime(configured(),fake,resolver,a);client.app.state.assistance_hosted_visual_runtime=rt
    assert client.post(path,headers=head,json=req(rt,consent=False)).status_code==422
    assert not rows(db_engine) and not resolved
    r=client.post(path,headers=head,json=req(rt));assert r.status_code==(200 if kind=='success' else 503),r.text
    assert r.headers['cache-control']=='private, no-store'
    if kind=='success':assert r.json()['proposal']['notation']=='x=2'
    else:assert 'proposal' not in r.json()
    row=rows(db_engine)[0];assert row['state']==('settled' if kind=='success' else 'unknown') and row['actual_cost']==(12 if kind=='success' else None)
    assert len(fake.calls)==len(resolved)==1
    # Real independent runtime shares DB and no request can reconstruct a private answer.
    new=h.HostedVisualRuntime(configured(),fake,resolver,ledger(db_engine));client.app.state.assistance_hosted_visual_runtime=new
    assert client.post(path,headers=head,json=req(rt)).status_code==409
    assert client.post(path,headers=head,json=req(new)).status_code==429
    assert len(fake.calls)==1 and len(resolved)==1 and len(rows(db_engine))==1
    content=str(dict(row));assert png() not in content and SECRET not in content and owner['access_token'] not in content and room['room_code'] not in content and 'accounting_usage' not in r.text and fake.calls[0]['accounting']['dispatch_id'] not in r.text


def test_cancel_or_kill_switch_during_real_route_retains_unknown_no_late_response(client,db_engine,classroom,monkeypatch):
    enabled(monkeypatch);owner,room,*_=classroom;entered,release=Event(),Event();head=auth_headers(owner['access_token']);path=f'/rooms/{room["room_code"]}/assistance/v1/hosted_visual'
    class Held(MeteredTransport):
        def post(self,*args):
            entered.set();assert release.wait(5)
            # Actual transport refuses a revoked read after potential dispatch.
            if not args[-2]():raise h.HostedVisualError('cancelled')
            return super().post(*args)
    rt=h.HostedVisualRuntime(configured(),Held(),lambda _:SECRET,ledger(db_engine));client.app.state.assistance_hosted_visual_runtime=rt
    with ThreadPoolExecutor(1) as pool:
        pending=pool.submit(client.post,path,headers=head,json=req(rt));assert entered.wait(5)
        monkeypatch.setenv('ASSISTANCE_HOSTED_VISUAL','0');release.set();r=pending.result(8)
    assert r.status_code==409 and rows(db_engine)[0]['state']=='unknown' and 'proposal' not in r.text
    assert client.post(path,headers=head,json=req(rt,request_id='2'*32)).status_code==503


def test_real_unknown_restart_and_missing_secret_before_post_cancel_refuses_no_charge(db_engine):
    acc=ready(db_engine);fake=MeteredTransport();rt=h.HostedVisualRuntime(configured(),fake,lambda _:None,acc)
    payload=h.HostedVisualRequest.model_validate(req(rt))
    with pytest.raises(h.HostedVisualError):rt.recognize(scope(),payload,lambda:True,lambda:False)
    assert not fake.calls and rows(db_engine)[0]['state']=='void' and rows(db_engine)[0]['actual_cost']==0
    # Real transport startup cannot be forced into historic unmetered fixture path.
    transport=h.PinnedHTTPSVisualTransport()
    try:
        with pytest.raises(ValueError):h.HostedVisualRuntime(configured(),transport,lambda _:SECRET,fixture_only=True)
    finally:transport.close()


def test_strict_default_and_metering_schema_config_no_inferred_approval():
    assert load_provider_limits('').total_micros==0 and not load_provider_limits('').allow_hosted
    for raw in ('{"allow_hosted":true}','{"owner_daily_micros":1}','{"allow_hosted":true,"allow_hosted":false}', '{"total_micros":NaN}'):
        with pytest.raises(AccountingDenied):load_provider_limits(raw)
    for change in ({'operator_metering_approved':1},{'operator_metering_approved':False},{'currency':'xxx'},{'max_output':100000},{'input_rate':-1}):
        with pytest.raises(Exception):MeteredPrice.model_validate({**PRICE,**change})


def test_real_server_local_runtime_shares_same_global_accounting_and_no_hosted_fallback(client,db_engine,classroom,monkeypatch):
    enabled(monkeypatch);monkeypatch.setenv('ASSISTANCE_SAME_HOST_OLLAMA','1');owner,room,*_=classroom
    access=scope(owner['user']['id'],room['id']);head=auth_headers(owner['access_token']);base=f'/rooms/{room["room_code"]}/assistance/v1'
    a=ledger(db_engine);t=a.reserve(access,rid(1),BINDING);a.dispatch(t)
    fake=FixtureSameHost();local=sh.SameHostRuntime(local_config(),fake,ledger(db_engine));client.app.state.assistance_same_host_runtime=local
    profile_id=local.config.profiles[0].id
    body={'schema_version':1,'request_id':rid(2),'profile_id':profile_id,'profile_revision':local.revisions[profile_id],'source':'ink','image_base64':png(),'consent':True}
    assert client.post(base+'/same_host_visual',headers=head,json=body).status_code==429 and not fake.reads
    a.settle(t,receipt(t));res=client.post(base+'/same_host_visual',headers=head,json={**body,'request_id':rid(3)})
    assert res.status_code==200,res.text
    assert len(fake.reads)==1 and sorted((r['mode'],r['actual_cost']) for r in rows(db_engine))==[('hosted',12),('same_host',0)]


def test_operator_status_and_reconciliation_require_exact_confirmation(client,db_engine,capsys,monkeypatch,tmp_path):
    from app.cli import main
    a=ledger(db_engine);t=a.reserve(scope(),rid(1),BINDING);a.dispatch(t);a.abort(t)
    assert main(['provider-accounting-status'])==0
    output=capsys.readouterr().out;assert t.id in output and 'owner-a' not in output and 'room-a' not in output and 'unknown' in output
    with pytest.raises(AccountingDenied):a.reconcile(t.id,usage=receipt(t),operator_confirmed=False)
    bad=['provider-accounting-reconcile','--dispatch-id',t.id,'--charge-maximum']
    assert main(bad)==1 and rows(db_engine)[0]['state']=='unknown'
    assert main(bad+['--confirm-invoice'])==0 and rows(db_engine)[0]['actual_cost']==100
    assert main(bad+['--confirm-invoice'])==1
    next_file=tmp_path/'provider-policy.json';next_file.write_text(LIMITS.model_copy(update={'total_micros':500}).model_dump_json())
    monkeypatch.setenv('ASSISTANCE_PROVIDER_ACCOUNTING_JSON',LIMITS.model_dump_json())
    rotate=['provider-accounting-rotate-limits','--next-policy',str(next_file)]
    assert main(rotate)==1 and main(rotate+['--confirm-all-readers-disabled'])==0
    with pytest.raises(AccountingDenied):a.reserve(scope(),rid(5),BINDING)
    assert rows(db_engine)[0]['actual_cost']==100


def _separate_process_reserve(url,gate,queue,room):
    # Spawned OS process, entirely new engine and VisualAdmission. The only
    # state shared with the sibling process is the actual disposable database.
    from app.database.session import build_engine
    eng=build_engine(url,app_env='development');a=ledger(eng);guard=h.VisualAdmission();who=scope(room=room)
    key=guard.admit(who,rid(31))
    try:
        gate.wait(10)
        try:queue.put(('reserved',a.reserve(who,rid(31),BINDING).id))
        except AccountingDenied as error:queue.put(('refused',error.reason))
    finally:guard.release(key);eng.dispose()


def test_two_separately_spawned_os_workers_and_restart_share_single_durable_request(db_engine):
    import multiprocessing as mp
    ensure_current(db_engine);ctx=mp.get_context('spawn');barrier=ctx.Barrier(2);queue=ctx.Queue()
    url=db_engine.url.render_as_string(hide_password=False)
    workers=[ctx.Process(target=_separate_process_reserve,args=(url,barrier,queue,room)) for room in ('other-one','other-two')]
    try:
        for p in workers:p.start()
        values=[queue.get(timeout=20) for _ in workers]
        for p in workers:p.join(8)
        assert all(p.exitcode==0 for p in workers)
    finally:
        for p in workers:
            if p.is_alive():p.terminate();p.join(3)
        queue.close();queue.join_thread()
    assert [status for status,_ in values].count('reserved')==1 and ('refused','duplicate') in values
    original=rows(db_engine);assert len(original)==1 and original[0]['state']=='reserved'
    restarted=ledger(db_engine)
    with pytest.raises(AccountingDenied) as err:restarted.reserve(scope(room='third-room',token=2),rid(31),BINDING)
    assert err.value.reason=='duplicate'
    # A crashed process did not dispatch. Expiry allows *new* work, never
    # retries or reconstructs the old private request.
    clock=[original[0]['expires_ms']+1];later=ledger(db_engine,clock=clock);t=later.reserve(scope('other-owner'),rid(32),LOCAL);later.abort(t)
    assert next(x for x in rows(db_engine) if x['id']==original[0]['id'])['state']=='void'


def test_read_only_capability_shows_unavailable_db_or_mismatched_policy_and_keeps_local_discovery_off(db_engine):
    from app.assistance.flags import load_assistance_flags
    from types import SimpleNamespace
    flags=SimpleNamespace(image=True,ink=True,word_problem=True)
    a=ledger(db_engine);assert not a.available()
    fake=MeteredTransport();rt=h.HostedVisualRuntime(configured(),fake,lambda _:pytest.fail('no credential'),a)
    assert rt.capabilities(flags)[0]['state']=='unavailable'
    local_fake=FixtureSameHost();local=sh.SameHostRuntime(local_config(),local_fake,a)
    assert local.capabilities(flags)[0]['state']=='unavailable'
    with pytest.raises(h.HostedVisualError):local.discover(flags,lambda:True)
    assert local_fake.discoveries==0 and not fake.calls
    ensure_current(db_engine);assert a.available()
    assert rt.capabilities(flags)[0]['state']=='configured' and local.capabilities(flags)[0]['state']=='configured'
    ticket=a.reserve(scope(),rid(1),BINDING);a.abort(ticket)
    changed=LIMITS.model_copy(update={'total_micros':500});b=ledger(db_engine,changed)
    assert not b.available() and h.HostedVisualRuntime(configured(),fake,lambda _:SECRET,b).capabilities(flags)[0]['state']=='unavailable'


def test_actual_wrong_private_process_and_restart_expiry_without_shared_result(client,classroom,monkeypatch):
    import importlib
    from app.assistance.state import AssistanceStore
    from app.assistance.contracts import InterpretRequest
    from test_assistance_s1 import authorized_scope,payload,reading,lookup,call,CANARY,enable
    router=importlib.import_module('app.assistance.router')
    enable(monkeypatch);owner,room,*_=classroom
    original=client.app.state.assistance_store;scope=authorized_scope(owner,room)
    snapshot,_=original.begin(scope,InterpretRequest.model_validate(payload()))
    original.finish(scope,snapshot.target(),reading(),lambda:scope)
    assert CANARY in call(client,room,owner,'status',lookup(snapshot)).text
    second=AssistanceStore();monkeypatch.setattr(router,'assistance_store',second)
    r=call(client,room,owner,'status',lookup(snapshot))
    assert r.status_code==404 and 'Reopen the private workspace' in r.text and CANARY not in r.text and second.count==0
    original.clear();monkeypatch.setattr(router,'assistance_store',original)
    r=call(client,room,owner,'status',lookup(snapshot))
    assert r.status_code==404 and 'Reopen the private workspace' in r.text and CANARY not in r.text and original.count==0


def test_global_daily_spend_includes_prior_owner_and_free_tariff_still_explicit(db_engine):
    clock=[DAY_MS*30002+1000]
    limits=ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=100,global_daily_micros=150,total_micros=600)
    a=ready(db_engine,limits,clock);t=a.reserve(scope(),rid(1),BINDING);a.dispatch(t);a.settle(t,receipt(t,10,20,5))
    with pytest.raises(AccountingDenied) as e:a.reserve(scope('new-owner'),rid(2),BINDING)
    assert e.value.reason=='budget' # 100 charged today +100 max > global150
    clock[0]+=DAY_MS;u=a.reserve(scope('new-owner'),rid(2),BINDING);a.abort(u)
    free=MeteredPrice.model_validate({**PRICE,'input_rate':0,'output_rate':0,'image_rate':0})
    b=ProviderBinding('hosted','b'*64,'synthetic','snapshot-1','image',free)
    assert not ledger(db_engine,ProviderLimits()).qualifies(b)
    assert ledger(db_engine,ProviderLimits(allow_hosted=True,currency='XTS')).qualifies(b) # only explicit zero-tariff approval, no real entitlement


@pytest.mark.parametrize('image_units',[0,1])
def test_real_word_problem_uses_exact_shared_metered_source_and_refuses_image_billing(client,db_engine,classroom,monkeypatch,image_units):
    from test_semantic_problem import SOURCE,PROPOSAL
    from test_semantic_hint_v2 import TEXT
    from app.assistance import semantic_protocol as semantic
    # SOURCE is the unchanged earlier V1 fixture, now locally provable.
    # TEXT is genuinely unresolved, valid prose: a consented V1 reader can
    # only return an honest refusal here, not an unverified formula.
    refusal=semantic.refusal('clarification','unrepresented_constraint')
    assert semantic.locally_determined(SOURCE) and not semantic.locally_determined(TEXT) and semantic.valid_source(TEXT)
    enabled(monkeypatch);monkeypatch.setenv('ASSISTANCE_WORD_PROBLEM','1');owner,room,*_=classroom
    path=f'/rooms/{room["room_code"]}/assistance/v1/hosted_word_problem';head=auth_headers(owner['access_token'])
    cfg=h.parse_config(json.dumps({**CONFIG,'profiles':[{**PROFILE,'protocol':'inkplot-reading-v1','sources':['word_problem'],'metering':{**PRICE,'max_image':1}}]}))
    class SemanticGateway:
        def __init__(self):self.calls=[]
        def close(self):pass
        def post(self,profile,body,credential,current,cancelled):
            assert current() and body['source']=='word_problem' and body['text']==TEXT and 'image_base64' not in body;self.calls.append(body)
            a=body['accounting'];return {'schema_version':1,'model_id':profile.declaration.identity.model_id,'revision':profile.declaration.identity.revision,'proposal':refusal,'accounting_usage':{'dispatch_id':a['dispatch_id'],'price_version':a['price_version'],'input_units':1,'output_units':2,'image_units':image_units}}
    fake=SemanticGateway();rt=h.HostedVisualRuntime(cfg,fake,lambda _:SECRET,ledger(db_engine));client.app.state.assistance_hosted_visual_runtime=rt
    body={'schema_version':1,'request_id':rid(1),'profile_id':cfg.profiles[0].id,'profile_revision':rt.revisions[cfg.profiles[0].id],'source':'word_problem','text':SOURCE,'consent':True}
    # Earlier SOURCE must now refuse the external path even with consent.
    local=client.post(path,headers=head,json=body);assert local.status_code==422 and not fake.calls and not rows(db_engine) and 'proposal' not in local.json()
    body={**body,'request_id':rid(2),'text':TEXT}
    assert client.post(path,headers=head,json={**body,'consent':False}).status_code==422 and not fake.calls and not rows(db_engine)
    r=client.post(path,headers=head,json=body);assert len(fake.calls)==1
    row=rows(db_engine)[0];assert row['source']=='word_problem' and SOURCE not in str(dict(row)) and TEXT not in str(dict(row))
    if image_units:assert r.status_code==503 and row['state']=='unknown' and 'proposal' not in r.json()
    else:assert r.status_code==200 and r.json()['proposal']==refusal and refusal!=PROPOSAL and row['state']=='settled' and row['actual_cost']==8
