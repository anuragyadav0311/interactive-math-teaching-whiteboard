"""P09 actual operator/lease, shared DB and native codec with synthetic wires.
Never DNS, credentials, actual model/account, vendor request or deployment.
"""
from copy import deepcopy
from dataclasses import replace
import json
import pytest
from fastapi.security import HTTPAuthorizationCredentials
from app.assistance.operator_native_reader import (NativeOperatorPlan,NativeQualification,NativeSourceLease,SourceAuthority,CurrentTextPreview,ServerTextAuthority,OperatorNativeAdapter,PinnedNativeTransport,OperatorReaderRefused,text_digest)
from app.assistance.native_question_gateway import GatewayRejected
from app.assistance import semantic_protocol as sem
from app.assistance.provider_config import ProviderDeclaration
from app.assistance.provider_accounting import ProviderLimits
from app.assistance.access import AccessIdentity
from test_native_question_gateway import FakeWire,binding,PRICE
from test_semantic_hint_v2 import TEXT,CANDIDATE
from test_provider_accounting import ledger,rows,rid
from test_assistance_s1 import classroom

LIMITS=ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=20000,global_daily_micros=40000,total_micros=50000)

def plan(protocol,*,enabled=False,qualification=None):
    b=replace(binding(protocol),semantic_hint_version=2);common={'identity':{'transport_id':b.protocol,'model_id':b.model_id,'revision':b.revision},'secret_ref':'SYNTHETIC_TEST_REFERENCE','operator_approved':True}
    if protocol.startswith('openai'):a={'mode':'hosted','pinned_addresses':('8.8.8.8',),**common};urls=('https://api.openai.com/v1/responses/input_tokens','https://api.openai.com/v1/responses')
    else:a={'mode':'local','pinned_addresses':('10.0.0.8',),**common};urls=('https://10.0.0.8:8443/tokenize','https://10.0.0.8:8443/v1/chat/completions')
    return NativeOperatorPlan(b,ProviderDeclaration.model_validate({**a,'endpoint':urls[0]}),ProviderDeclaration.model_validate({**a,'endpoint':urls[1]}),PRICE,enabled,qualification)


def state(owner,request=1,text=TEXT):return SourceAuthority(owner,'a'*64,rid(request),1,'c'*32,text_digest(text))

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_default_off_and_exact_pinned_binding_refuse_unknown_destination(protocol):
    p=plan(protocol);assert not p.enabled and p.qualification is None
    with pytest.raises(OperatorReaderRefused):replace(p,enabled=True)
    with pytest.raises(OperatorReaderRefused):replace(p,count=p.complete)
    with pytest.raises(OperatorReaderRefused):NativeQualification('a'*64,True,False,True,True,True,True,True)
    with pytest.raises(OperatorReaderRefused):PinnedNativeTransport(p,'synthetic-key',lambda:True,lambda:False)
    assert p.provider_binding().price==PRICE and p.provider_binding().binding_key==p.binding_id

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
@pytest.mark.parametrize('result',['success','unknown_usage','overbound_count','stale_before_count','stale_after_count','stale_after_complete','timeout','invalid_json','wrong_revision','refusal','unsupported_native_format'])
def test_actual_shared_ledger_gateway_lease_one_dispatch_and_no_private_stale_result(db_engine,client,classroom,protocol,result):
    owner,room,writer,viewer,outsider,*_=classroom
    from app.database import session
    preview=[CurrentTextPreview('a'*64,rid(1),1,'c'*32,text_digest(TEXT))]
    def authority(actor):return ServerTextAuthority(session.SessionLocal,room['room_code'],HTTPAuthorizationCredentials(scheme='Bearer',credentials=actor['access_token']),lambda _:preview[0])
    live=authority(owner)
    for actor in (writer,viewer,outsider):
        with pytest.raises(OperatorReaderRefused):authority(actor).issue(TEXT,True)
    with pytest.raises(OperatorReaderRefused):live.issue(TEXT,False)
    lease=live.issue(TEXT,True);p=plan(protocol);a=ledger(db_engine,LIMITS);wire=FakeWire(p.binding);wire.proposal=CANDIDATE;resolved=[]
    if result=='unknown_usage':wire.in_units=141
    if result=='overbound_count':wire.count=PRICE.max_input+1
    if result=='wrong_revision':wire.bad=lambda value:value.update(model='unapproved-snapshot')
    if result=='refusal':wire.proposal=sem.refusal()
    if result=='unsupported_native_format':
        def unsupported(value):
            if protocol.startswith('openai'):value['output']=[{'type':'tool_call'}]
            else:value['choices'][0]['message']['tool_calls']=[{'type':'function'}]
        wire.bad=unsupported
    original_count,original_complete=wire.count_input,wire.complete
    def stale():preview[0]=replace(preview[0],input_revision=2)
    def count(*args):
        v=original_count(*args)
        if result=='stale_after_count':stale()
        return v
    def complete(*args):
        v=original_complete(*args)
        if result=='timeout':raise TimeoutError('synthetic after dispatch')
        if result=='invalid_json':return b'not JSON'
        if result=='stale_after_complete':stale()
        return v
    wire.count_input=count;wire.complete=complete
    # The disabled normal path cannot access a key, ledger or transport.
    off=OperatorNativeAdapter(p,a,lambda _:pytest.fail('operator-off secret access'))
    with pytest.raises(OperatorReaderRefused):off.read(lease,TEXT,live.current,lambda:False)
    assert not rows(db_engine) and not wire.calls
    def resolve(ref):
        rr=rows(db_engine);assert len(rr)==1 and rr[0]['state']=='reserved';resolved.append(ref);return 'synthetic-key-only'
    def transport(plan,credential,current,cancelled):
        assert plan==p and credential=='synthetic-key-only' and current()
        if result=='stale_before_count':stale()
        return wire
    adapter=OperatorNativeAdapter(p,a,resolve,fixture_transport=transport)
    if result in ('success','refusal','unsupported_native_format'):
        out=adapter.read(lease,TEXT,live.current,lambda:False)
        assert set(out)=={'schema_version','proposal','unverified_hint'}
        if result=='success':assert out['unverified_hint']['candidate']==CANDIDATE
        else:assert out['proposal']['disposition']!='proposed' and out['unverified_hint'] is None
    else:
        with pytest.raises(OperatorReaderRefused):adapter.read(lease,TEXT,live.current,lambda:False)
    row=rows(db_engine)[0]
    expected={'success':'settled','unknown_usage':'unknown','overbound_count':'unknown','stale_before_count':'void','stale_after_count':'unknown','stale_after_complete':'settled','timeout':'unknown','invalid_json':'unknown','wrong_revision':'unknown','refusal':'settled','unsupported_native_format':'settled'}[result]
    assert row['state']==expected and (row['actual_cost']==520 if expected=='settled' else row['actual_cost']==0 if expected=='void' else row['actual_cost'] is None)
    assert [c[0] for c in wire.calls]==([] if result=='stale_before_count' else ['count'] if result in ('overbound_count','stale_after_count') else ['count','complete'])
    assert TEXT not in str(dict(row)) and 'synthetic-key-only' not in str(dict(row))
    for _,body in wire.calls:assert 'tab_scope' not in body and 'owner' not in body and 'accounting_usage' not in body and 'request_id' not in body
    with pytest.raises(OperatorReaderRefused):adapter.read(lease,TEXT,live.current,lambda:False)
    assert len(resolved)==1 and len(rows(db_engine))==1
    if result=='success':
        duplicate=live.issue(TEXT,True)
        with pytest.raises(OperatorReaderRefused):adapter.read(duplicate,TEXT,live.current,lambda:False)
        assert len(resolved)==1 and len(rows(db_engine))==1 and len(wire.calls)==2


def test_expiry_wrong_current_source_and_locally_determined_before_ledger():
    owner=AccessIdentity('synthetic','room',1);clock=[100];s=state(owner);current=[s]
    with pytest.raises(OperatorReaderRefused):NativeSourceLease(s,'different text',True,lambda:s)
    with pytest.raises(OperatorReaderRefused):NativeSourceLease(state(owner,text='A number doubled is 14. Find the number.'),'A number doubled is 14. Find the number.',True,lambda:state(owner,text='A number doubled is 14. Find the number.'))
    lease=NativeSourceLease(s,TEXT,True,lambda:current[0],clock=lambda:clock[0]);current[0]=replace(s,owner=AccessIdentity('synthetic','room',2));assert not lease.current(lambda:current[0],lambda:False);current[0]=s;assert not lease.current(lambda:current[0],lambda:False)
    renewed=NativeSourceLease(s,TEXT,True,lambda:s,clock=lambda:clock[0]);clock[0]=401;assert not renewed.current(lambda:s,lambda:False)

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_pinned_transport_source_fixed_paths_and_no_extra_call_with_mock_http(protocol):
    # Pure fixture-only evidence values, not genuine operator approval or DNS.
    p=plan(protocol,enabled=True,qualification=NativeQualification('a'*64,True,True,True,True,True,True,True))
    class FakeHTTP:
        def __init__(self):self.calls=[]
        def post(self,profile,body,credential,current,cancelled):
            self.calls.append((profile.declaration.endpoint,body));assert current() and not cancelled() and credential=='fixture-only';return {'synthetic':True}
        def close(self):pass
    http=FakeHTTP();transport=PinnedNativeTransport(p,'fixture-only',lambda:True,lambda:False,http=http)
    with pytest.raises(GatewayRejected):transport.complete(protocol,{})
    assert not http.calls
    assert json.loads(transport.count_input(protocol,{'model':'synthetic'}))=={'synthetic':True}
    assert json.loads(transport.complete(protocol,{'model':'synthetic'}))=={'synthetic':True}
    with pytest.raises(GatewayRejected):transport.complete(protocol,{})
    assert [x[0] for x in http.calls]==[p.count.endpoint,p.complete.endpoint];transport.close()


def test_real_budget_denial_and_cancel_before_credential_or_count(client,db_engine,classroom):
    from app.database import session
    owner,room,*_=classroom;preview=CurrentTextPreview('a'*64,rid(1),1,'c'*32,text_digest(TEXT));authority=ServerTextAuthority(session.SessionLocal,room['room_code'],HTTPAuthorizationCredentials(scheme='Bearer',credentials=owner['access_token']),lambda _:preview)
    p=plan('openai-responses-v1');a=ledger(db_engine,ProviderLimits());adapter=OperatorNativeAdapter(p,a,lambda _:pytest.fail('credential must not be accessed'),fixture_transport=lambda *_:pytest.fail('wire must not be constructed'))
    for cancelled in (True,False):
        lease=authority.issue(TEXT,True)
        with pytest.raises(OperatorReaderRefused):adapter.read(lease,TEXT,authority.current,lambda:cancelled)
    assert not rows(db_engine)
