"""P09 actual default-off API, private tab approval and synthetic native wire."""
from copy import deepcopy
from dataclasses import replace
import pytest
from app.main import app
from app.assistance.access import AccessIdentity
from app.assistance.operator_native_api import OperatorNativeApi,NativePreviewRegistry
from app.assistance.operator_native_reader import OperatorReaderRefused,text_digest
from test_operator_reader_adapter import plan,LIMITS
from test_native_question_gateway import FakeWire
from test_semantic_hint_v2 import TEXT,CANDIDATE
from test_provider_accounting import ledger,rows,rid
from test_assistance_s1 import classroom
from api_helpers import auth_headers

def flags(monkeypatch):
    for f in ('CORE','EXACT','WORD_PROBLEM','HOSTED','OPERATOR_NATIVE'):monkeypatch.setenv('ASSISTANCE_'+f,'1')

def setup(client,db_engine,classroom,monkeypatch,protocol='openai-responses-v1'):
    owner,room,writer,viewer,outsider,*_=classroom;p=plan(protocol);a=ledger(db_engine,LIMITS);wire=FakeWire(p.binding);wire.proposal=CANDIDATE;secrets=[]
    def resolve(ref):
        assert rows(db_engine)[0]['state']=='reserved';secrets.append(ref);return 'synthetic-key'
    runtime=OperatorNativeApi(p,a,resolve,fixture_transport=lambda *_:wire)
    gate=f"/rooms/{room['room_code']}/assistance/v1";headers=auth_headers(owner['access_token']);flags(monkeypatch)
    monkeypatch.setattr(app.state,'assistance_operator_native_runtime',runtime,raising=False)
    stamp={'tab_scope':'a'*64,'request_id':rid(1),'input_revision':1,'binding_id':p.binding_id}
    def post(action,data,h=headers):return client.post(gate+'/operator_native/'+action,headers=h,json=data)
    def preview(stamp=stamp):
        q=post('preview',{**stamp,'text':TEXT});assert q.status_code==200,q.text
        out=q.json();assert out['source_sha256']==text_digest(TEXT) and out['destination']==runtime.descriptor()
        envelope={**stamp,**{k:out[k] for k in ('preview_id','source_sha256','currency','maximum_micros')}}
        return envelope
    def approval(env):
        q=post('approve',{**env,'consent':True});assert q.status_code==200,q.text
        return {**env,'approval_id':q.json()['approval_id'],'text':TEXT}
    return owner,room,(writer,viewer,outsider),runtime,wire,secrets,gate,headers,stamp,post,preview,approval

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_actual_api_private_preview_confirm_dispatch_dedup_and_default_off(client,db_engine,classroom,monkeypatch,protocol):
    owner,room,actors,runtime,wire,secrets,gate,headers,stamp,post,preview,approval=setup(client,db_engine,classroom,monkeypatch,protocol)
    monkeypatch.delenv('ASSISTANCE_OPERATOR_NATIVE')
    assert client.get(gate+'/operator_native_reader',headers=headers).status_code==503
    assert post('preview',{**stamp,'text':TEXT}).status_code==503
    assert not wire.calls and not secrets and not rows(db_engine)
    monkeypatch.setenv('ASSISTANCE_OPERATOR_NATIVE','1')
    monkeypatch.delattr(app.state,'assistance_operator_native_runtime')
    assert post('preview',{**stamp,'text':TEXT}).status_code==503
    monkeypatch.setattr(app.state,'assistance_operator_native_runtime',runtime,raising=False)
    for actor,status in zip(actors,(403,403,404)):
        assert post('preview',{'malformed':True},auth_headers(actor['access_token'])).status_code==status
    q=client.get(gate+'/operator_native_reader',headers=headers)
    assert q.status_code==200 and q.json()==runtime.descriptor() and q.headers['cache-control']=='private, no-store'
    # No teacher endpoint, profile override, locally determined input or
    # malformed approval may initiate a dispatch.
    for wrong in ({**stamp,'binding_id':'f'*64,'text':TEXT},{**stamp,'text':TEXT,'endpoint':'https://random.invalid'},{**stamp,'text':'A number doubled is 14. Find the number.'},{**stamp,'text':'x^2=4'}):
        assert post('preview',wrong).status_code==409
    env=preview();assert not rows(db_engine) and not secrets and not wire.calls
    for wrong in ({**env,'tab_scope':'b'*64,'consent':True},{**env,'source_sha256':'e'*64,'consent':True},{**env,'maximum_micros':env['maximum_micros']+1,'consent':True},{**env,'consent':False}):
        assert post('approve',wrong).status_code==409
    approved=approval(env)
    assert post('approve',{**env,'consent':True}).status_code==409
    assert post('dispatch',{**approved,'tab_scope':'b'*64}).status_code==409
    assert post('dispatch',{**approved,'text':'Unapproved altered question'}).status_code==409
    assert not rows(db_engine) and not wire.calls and not secrets
    ok=post('dispatch',approved);assert ok.status_code==200,ok.text
    assert ok.headers['cache-control']=='private, no-store'
    assert set(ok.json())=={'schema_version','proposal','unverified_hint'}
    assert ok.json()['unverified_hint']['candidate']==CANDIDATE
    assert [kind for kind,_ in wire.calls]==['count','complete']
    for _,body in wire.calls:
        assert all(k not in body for k in ('tab_scope','owner','request_id','preview_id','approval_id','source_sha256','maximum_micros'))
    assert len(rows(db_engine))==1 and rows(db_engine)[0]['state']=='settled' and len(secrets)==1
    assert post('dispatch',approved).status_code==409
    assert post('preview',{**stamp,'text':TEXT}).status_code==409
    assert len(rows(db_engine))==1 and len(wire.calls)==2 and len(secrets)==1

def test_actual_api_new_preview_and_revoke_retire_before_provider(client,db_engine,classroom,monkeypatch):
    *_,runtime,wire,secrets,gate,headers,stamp,post,preview,approval=setup(client,db_engine,classroom,monkeypatch)
    first=approval(preview());second_stamp={**stamp,'request_id':rid(2),'input_revision':2}
    env=preview(second_stamp);second=approval(env)
    assert post('dispatch',first).status_code==409
    revoke={k:env[k] for k in ('tab_scope','request_id','input_revision','binding_id','preview_id')}
    assert post('revoke',{**revoke,'tab_scope':'b'*64}).status_code==409
    assert post('revoke',revoke).status_code==200
    assert post('dispatch',second).status_code==409
    assert not wire.calls and not secrets and not rows(db_engine)

def test_actual_api_retired_during_wire_never_returns_stale_output(client,db_engine,classroom,monkeypatch):
    owner,room,_,runtime,wire,secrets,gate,headers,stamp,post,preview,approval=setup(client,db_engine,classroom,monkeypatch)
    env=preview();authorized=approval(env)
    original=wire.complete
    def complete(*args):
        reply=original(*args)
        # Revocation inside a synthetic completion; real registry invalidates
        # exact source before result delivery. No vendor HTTP request.
        record=next(iter(runtime.registry.records.values()));runtime.registry.retire(record)
        return reply
    wire.complete=complete
    out=post('dispatch',authorized)
    assert out.status_code==409 and 'unverified_hint' not in out.json()
    assert len(rows(db_engine))==1 and rows(db_engine)[0]['state']=='settled' and len(wire.calls)==2 and len(secrets)==1
    assert post('dispatch',authorized).status_code==409

def test_response_cas_rejects_replaced_tab_and_expired_approval():
    p=plan('openai-responses-v1');clock=[1.0];r=NativePreviewRegistry(clock=lambda:clock[0]);access=AccessIdentity('synthetic','room',1)
    stamp={'tab_scope':'a'*64,'request_id':rid(1),'input_revision':1,'binding_id':p.binding_id}
    def create(stamp):
        v=r.prepare(access,{**stamp,'text':TEXT},p);d={**stamp,**{k:v[k] for k in ('preview_id','source_sha256','currency','maximum_micros')}}
        a=r.approve(access,{**d,'consent':True});return {**d,'approval_id':a['approval_id'],'text':TEXT}
    first=create(stamp);record=r.claim(access,first);r.ready(record)
    # Independent newer generation before actual HTTP response CAS.
    new=create({**stamp,'request_id':rid(2),'input_revision':2})
    with pytest.raises(OperatorReaderRefused):r.deliver(record,access,first)
    clock[0]+=181
    with pytest.raises(OperatorReaderRefused):r.claim(access,new)
