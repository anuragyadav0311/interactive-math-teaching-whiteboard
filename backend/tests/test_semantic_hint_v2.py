"""P07 opt-in V2 hint: synthetic transports and disposable DB only."""
from copy import deepcopy
from dataclasses import replace
import json
import pytest
from app.assistance import semantic_protocol as sem
from app.assistance import hosted_visual as h, same_host_visual as sh
from app.assistance.native_question_gateway import NativeReadingGateway, GatewayRejected
from app.assistance.provider_accounting import ProviderLimits
from test_native_question_gateway import FakeWire, binding, envelope, PRICE
from test_hosted_visual import CONFIG, PROFILE, SECRET, enabled
from test_same_host_visual import CONFIG as LOCAL, PROFILE as LOCAL_PROFILE
from test_assistance_s1 import classroom
from test_provider_accounting import ledger,rows,rid
from api_helpers import auth_headers

TEXT='A box holds 18 pens split into 3 identical packets. How many in each packet?'
CANDIDATE={'disposition':'proposed','goal':'solve','formula':'3*x=18','variable':'x','domain':'unspecified','lower':'','upper':'','include_lower':False,'include_upper':False,'point':'','evidence':[TEXT],'reason':'none'}

def test_unverified_envelope_never_becomes_v1_verified_or_answer():
    with pytest.raises(ValueError):sem.validate(TEXT,CANDIDATE)
    out=sem.semantic_review_v2(TEXT,CANDIDATE)
    assert out['proposal']==sem.refusal('clarification','unrepresented_constraint')
    assert out['unverified_hint']['candidate']==CANDIDATE and out['unverified_hint']['disposition']=='unverified_private_hint'
    assert sem.validate_semantic_review_v2(TEXT,out)==out and h.checked_semantic_v2(TEXT,out)==out
    for change in [{'formula':'x=6'},{'formula':'x=3+18'},{'formula':'x=sin(3)'},{'formula':'3*x=19'},{'formula':'3*x+3=18'},{'formula':'3*x=-18'},{'formula':'3*x=18; exec()'},{'formula':'3*x=18+evil(3)'},{'formula':'3*x=18+z'},{'answer':'6'},{'evidence':['18']},{'evidence':['A box holds 18','8']},{'evidence':['forged original']},{'goal':'create_graph','formula':'z=x+y'},{'include_lower':1}]:
        assert sem.semantic_review_v2(TEXT,{**CANDIDATE,**change})['unverified_hint'] is None,change
    for altered in [{**out,'schema_version':2.0},{**out,'unverified_hint':{**out['unverified_hint'],'schema_version':2.0}},{**out,'unverified_hint':{**out['unverified_hint'],'candidate':{**CANDIDATE,'formula':'x=6'}}},{**out,'unverified_hint':{**out['unverified_hint'],'clarification':'safe to solve'}},{**out,'proposal':{**out['proposal'],'formula':'3*x=18'}}]:
        with pytest.raises(ValueError):sem.validate_semantic_review_v2(TEXT,altered)
    with pytest.raises(ValueError):sem.validate_semantic_review_v2('A different source with 18 items.',out)
    assert sem.unverified_hint('A number doubled is 14. Find the number.',CANDIDATE) is None

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_v2_actual_native_gateway_single_call_no_downgrade(protocol):
    legacy=binding(protocol);b=replace(legacy,semantic_hint_version=2);wire=FakeWire(b);wire.proposal=CANDIDATE;g=NativeReadingGateway(b,PRICE,wire)
    req={**envelope(b,TEXT),'schema_version':2}
    with pytest.raises(GatewayRejected):g.interpret({**req,'schema_version':1},lambda:True,lambda:False)
    with pytest.raises(GatewayRejected):g.interpret({**req,'text':'A number doubled is 14. Find the number.'},lambda:True,lambda:False)
    assert wire.calls==[]
    result=g.interpret(req,lambda:True,lambda:False);assert [x[0] for x in wire.calls]==['count','complete']
    assert result['schema_version']==2 and result['unverified_hint']['candidate']==CANDIDATE
    assert result['accounting_usage']=={'dispatch_id':'b'*32,'price_version':PRICE.price_version,'input_units':140,'output_units':80,'image_units':0}
    oldwire=FakeWire(legacy);oldwire.proposal=CANDIDATE;old=NativeReadingGateway(legacy,PRICE,oldwire)
    with pytest.raises(GatewayRejected):old.interpret(req,lambda:True,lambda:False)
    assert oldwire.calls==[]
    oldresult=old.interpret(envelope(legacy,TEXT),lambda:True,lambda:False);assert oldresult['schema_version']==1 and oldresult['proposal']['disposition']=='clarification' and 'unverified_hint' not in oldresult

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_actual_hosted_v2_owner_authority_and_one_metered_settlement(client,db_engine,classroom,monkeypatch,protocol):
    enabled(monkeypatch);monkeypatch.setenv('ASSISTANCE_WORD_PROBLEM','1')
    owner,room,writer,viewer,outsider,*_=classroom;b=replace(binding(protocol),semantic_hint_version=2);wire=FakeWire(b);wire.proposal=CANDIDATE;gw=NativeReadingGateway(b,PRICE,wire)
    p=deepcopy(PROFILE);p['protocol']='inkplot-reading-v2';p['sources']=['word_problem'];p['metering']=PRICE.model_dump(mode='json');p['declaration']['identity']={'transport_id':'synthetic-native-v2','model_id':b.model_id,'revision':b.revision}
    a=ledger(db_engine,ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=20000,global_daily_micros=40000,total_micros=50000))
    class Bridge:
        def post(self,profile,body,credential,current,cancelled):
            assert credential==SECRET and rows(db_engine)[0]['state']=='dispatched'
            return gw.interpret(body,current,cancelled)
        def close(self):pass
    credential=[];rt=h.HostedVisualRuntime(h.parse_config(json.dumps({**CONFIG,'profiles':[p]})),Bridge(),lambda ref:(credential.append(ref) or SECRET),a)
    client.app.state.assistance_hosted_visual_runtime=rt;path=f'/rooms/{room["room_code"]}/assistance/v1/hosted_word_problem';head=auth_headers(owner['access_token']);body={'schema_version':2,'request_id':rid(1),'profile_id':p['id'],'profile_revision':rt.revisions[p['id']],'source':'word_problem','text':TEXT,'consent':True}
    for actor,status in [(writer,403),(viewer,403),(outsider,404)]:assert client.post(path,headers=auth_headers(actor['access_token']),json=body).status_code==status
    for changed in [{'consent':False},{'schema_version':1},{'text':'A number doubled is 14. Find the number.'}]:assert client.post(path,headers=head,json={**body,**changed}).status_code==422
    assert not rows(db_engine) and not wire.calls and not credential
    res=client.post(path,headers=head,json=body);assert res.status_code==200,res.text
    result=res.json();assert result['schema_version']==2 and result['proposal']['disposition']=='clarification' and result['unverified_hint']['candidate']==CANDIDATE
    assert len(rows(db_engine))==1 and rows(db_engine)[0]['state']=='settled' and rows(db_engine)[0]['actual_cost']==520 and TEXT not in str(dict(rows(db_engine)[0]))
    assert [v[0] for v in wire.calls]==['count','complete'] and len(credential)==1
    assert client.post(path,headers=head,json=body).status_code==429 and len(wire.calls)==2


def test_same_host_v2_profile_legacy_fingerprint_and_receiver_validation():
    legacy={**deepcopy(LOCAL_PROFILE),'sources':['word_problem']};base=sh.parse_same_host_config(json.dumps({**LOCAL,'profiles':[legacy]}));assert json.loads(base.model_dump_json())['profiles'][0]==legacy
    approved={**legacy,'semantic_hint_version':2};calls=[]
    class Local:
        def recognize(self,p,max_bytes,source,content,current,cancelled,**kwargs):
            calls.append(kwargs);assert kwargs=={'semantic_version':2};return sem.semantic_review_v2(content,CANDIDATE)
        def close(self):pass
    rt=sh.SameHostRuntime(sh.parse_same_host_config(json.dumps({**LOCAL,'profiles':[approved]})),Local(),fixture_only=True)
    payload=h.HostedSemanticRequest(schema_version=2,request_id='a'*32,profile_id=approved['id'],profile_revision=rt.revisions[approved['id']],source='word_problem',text=TEXT,consent=True)
    from types import SimpleNamespace
    # Explicit copied owner access, no source persistence or actual daemon.
    access=SimpleNamespace(user_id='synthetic-owner',room_id='synthetic-room')
    # Production admission consumes the same existing owner key; replace only
    # this fixture's in-memory admission if its exact Access type is required.
    from unittest.mock import Mock
    rt.admission=Mock();rt.admission.admit.return_value='synthetic'
    result=rt.recognize(access,payload,lambda:True,lambda:False)
    assert result['unverified_hint']['candidate']==CANDIDATE and calls==[{'semantic_version':2}]
    invalid=sh.SameHostRuntime(base,Local(),fixture_only=True)
    with pytest.raises(h.HostedVisualError):invalid.recognize(access,payload.model_copy(update={'profile_revision':invalid.revisions[legacy['id']]}),lambda:True,lambda:False)
    assert len(calls)==1


def test_actual_same_host_ollama_codec_rejects_before_native_or_single_synthetic_reply(monkeypatch):
    p=sh.parse_same_host_config(json.dumps({**LOCAL,'profiles':[{**LOCAL_PROFILE,'sources':['word_problem'],'semantic_hint_version':2}]})).profiles[0]
    transport=sh.SameHostOllamaTransport();calls=[]
    monkeypatch.setattr(transport,'inspect',lambda *_:('ready',1_000_000));monkeypatch.setattr(sh,'available_memory',lambda:4_000_000_000)
    def call(path,body=None,**kwargs):
        calls.append((path,body))
        if path=='/api/ps':return {'models':[]}
        assert path=='/api/chat' and body['model']==p.model_name and body['messages'][-1]['content']==TEXT and body['format']==sem.SCHEMA
        return {'model':p.model_name,'done':True,'message':{'role':'assistant','content':json.dumps(CANDIDATE)}}
    monkeypatch.setattr(transport,'call',call)
    with pytest.raises(h.HostedVisualError):transport.recognize(p,3_000_000_000,'word_problem','A number doubled is 14. Find the number.',lambda:True,lambda:False,semantic_version=2)
    assert calls==[]
    result=transport.recognize(p,3_000_000_000,'word_problem',TEXT,lambda:True,lambda:False,semantic_version=2)
    assert result['unverified_hint']['candidate']==CANDIDATE and [x[0] for x in calls]==['/api/ps','/api/chat']
