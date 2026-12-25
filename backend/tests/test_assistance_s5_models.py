"""Revised S5: server-only configurable identities, synthetic transports and fail-closed selection."""
from __future__ import annotations

import asyncio
from copy import deepcopy
import hashlib
import json
import threading
import time

import pytest

from app.assistance.language import LanguageInput, ProposalPacket, Usage
from app.assistance.language_executor import FixtureLanguageExecutor, FixtureBudgetPolicy, TransientFixtureError, AdmissionDenied
from app.assistance.language_models import (
    LanguageModelIdentity, LanguageModelSelection, LanguageConfigurationError,
    parse_language_selection, bind_synthetic_transport,
)
from test_assistance_s5_fixture import SOURCE,response,candidate,exercise_job
from test_assistance_s1 import classroom


def identity(transport='fixture-alpha',model='synthetic/future:model-a',revision='r2026.12.fixture1'):
    return LanguageModelIdentity(transport_id=transport,model_id=model,revision=revision)


A=identity()
B=identity('fixture-beta','another/model-b','artifact.042')
C=identity('fixture-alpha','another/model-b','artifact.042')


def selection(selected=A,allowed=(A,B,C),enabled=True):
    return LanguageModelSelection(enabled=enabled,selected=selected,allowlist=allowed)


class Transport:
    """No network, endpoint or credentials. Record only detached wire data and server identity."""
    def __init__(self,steps=()):
        self.calls=[];self.estimates=[];self.steps=list(steps)

    def estimate_input_tokens(self,model,source):
        self.estimates.append((model,source.model_dump(mode='json')))
        return 2

    async def interpret(self,model,source):
        self.calls.append((model,source.model_dump(mode='json')))
        step=self.steps.pop(0) if self.steps else None
        if isinstance(step,Exception):raise step
        if callable(step):return await step(source)
        return ProposalPacket(response(candidate()),Usage(2,3))


def build(config=None,registry=None,**kwargs):
    if registry is None:registry={'fixture-alpha':Transport(),'fixture-beta':Transport()}
    return FixtureLanguageExecutor.for_synthetic_selection(config or selection(),registry,FixtureBudgetPolicy(daily_cap=100000,**kwargs))


def test_bounded_server_selection_default_off_exact_identity_and_no_wildcard():
    registry={'fixture-alpha':Transport(),'fixture-beta':Transport()}
    assert not LanguageModelSelection().enabled
    for config in (
        LanguageModelSelection(),selection(enabled=False),selection(selected=None),selection(allowed=()),
        selection(selected=identity(revision='unknown')),
        selection(selected=identity(model='other-model')),
        selection(selected=identity(transport='unregistered'),allowed=(identity(transport='unregistered'),)),
    ):
        with pytest.raises(LanguageConfigurationError):bind_synthetic_transport(config,registry)
    assert all(not v.calls and not v.estimates for v in registry.values())
    class BadRegistry(dict):
        def get(self,*args):raise RuntimeError('PRIVATE_CANARY_SECRET https://example.invalid')
    with pytest.raises(LanguageConfigurationError) as err:bind_synthetic_transport(selection(),BadRegistry(registry))
    assert 'PRIVATE_CANARY_SECRET' not in str(err.value)
    for fields in (
        dict(transport_id='https://example.invalid',model_id='test',revision='r1'),
        dict(transport_id='fixture-alpha',model_id='https://example.invalid/x',revision='r1'),
        dict(transport_id='fixture-alpha',model_id='some/../other',revision='r1'),
        dict(transport_id='fixture-alpha',model_id='a/b',revision='latest'),
        dict(transport_id='fixture-alpha',model_id='a/*',revision='r1'),
    ):
        with pytest.raises((ValueError,LanguageConfigurationError)):LanguageModelIdentity.model_validate(fields)
    with pytest.raises((ValueError,LanguageConfigurationError)):selection(allowed=(A,A))
    with pytest.raises((ValueError,LanguageConfigurationError)):selection(allowed=tuple(identity(model=f'model.{i}') for i in range(33)))
    with pytest.raises(LanguageConfigurationError):bind_synthetic_transport(selection(),{'fixture-alpha':None})


def test_config_parser_strict_and_errors_omit_raw_values():
    valid=selection().model_dump_json().encode()
    assert parse_language_selection(valid)==selection()
    unknown=json.loads(valid);unknown['endpoint']='https://example.invalid/PRIVATE_CANARY_SECRET'
    invalid=json.loads(valid);invalid['selected']['credential']='PRIVATE_CANARY_SECRET'
    for raw in (json.dumps(unknown).encode(),json.dumps(invalid).encode(),
                b'{"enabled":true,"enabled":false}',b'{"enabled":NaN}',b'{"enabled":"true"}',
                b'{"enabled":true',b'x'*9000):
        with pytest.raises(LanguageConfigurationError) as err:parse_language_selection(raw)
        assert 'PRIVATE_CANARY_SECRET' not in str(err.value) and 'example.invalid' not in str(err.value)
    assert parse_language_selection(b'{}')==LanguageModelSelection()
    with pytest.raises((ValueError,TypeError)):selection().enabled=False


def test_configured_synthetic_transport_uses_exact_identity_and_never_falls_back():
    async def run():
        alpha=Transport([TransientFixtureError(0,Usage(2,1))]);beta=Transport()
        runtime=build(registry={'fixture-alpha':alpha,'fixture-beta':beta})
        out=await exercise_job(runtime)
        assert out.disposition=='proposed' and out.confirmation_required and out.manual_correction
        assert runtime.attempts==2 and out.metering.retries==1 and out.metering.actual_paid_cost==0
        assert [model for model,source in alpha.calls]==[A,A]
        assert all(set(source)=={'problem','approved_assumptions'} and source['problem']==SOURCE for model,source in alpha.calls)
        assert not beta.calls and len(alpha.estimates)==1
        assert runtime.provenance_revision=="synthetic-"+hashlib.sha256(A.model_dump_json().encode()).hexdigest()[:48]
        await runtime.close()
        second=build(selection(B),{'fixture-alpha':alpha,'fixture-beta':beta})
        out=await exercise_job(second)
        assert out.disposition=='proposed' and [model for model,src in beta.calls]==[B]
        await second.close()
    asyncio.run(run())


def test_model_registry_binding_captures_exact_selected_transport_no_late_mutation():
    async def run():
        alpha=Transport();beta=Transport()
        registry={'fixture-alpha':alpha,'fixture-beta':beta}
        runtime=build(selection(C),registry)
        registry['fixture-alpha']=beta
        out=await exercise_job(runtime)
        assert out.disposition=='proposed' and [model for model,data in alpha.calls]==[C] and not beta.calls
        await runtime.close()
    asyncio.run(run())


def test_configured_transport_budget_and_input_reject_before_provider_attempt():
    async def run():
        a=Transport();runtime=FixtureLanguageExecutor.for_synthetic_selection(selection(),{'fixture-alpha':a},FixtureBudgetPolicy())
        with pytest.raises(AdmissionDenied):await exercise_job(runtime)
        assert runtime.attempts==runtime.count==runtime.charged_units==0 and not a.calls
        await runtime.close()
        rt=FixtureLanguageExecutor.for_synthetic_selection(selection(),{'fixture-alpha':a},FixtureBudgetPolicy(daily_cap=100000,max_input_tokens=1))
        with pytest.raises(AdmissionDenied) as err:await exercise_job(rt)
        assert err.value.reason=='input' and rt.attempts==rt.count==0 and not a.calls
        await rt.close()
    asyncio.run(run())


def test_actual_private_selection_not_client_or_env_control_and_legacy_exact_path(client,classroom,monkeypatch,caplog):
    from test_assistance_s1 import call,payload
    from test_assistance_s3 import _enable_s3,_api_ready
    owner,room,writer,viewer,*_=classroom
    _enable_s3(monkeypatch); monkeypatch.setenv('ASSISTANCE_HOSTED','1')
    monkeypatch.setenv('ASSISTANCE_MODEL_SELECTION',selection().model_dump_json())
    monkeypatch.setenv('ASSISTANCE_PROVIDER','synthetic/PRIVATE_CANARY_SECRET')
    req=payload(text=SOURCE);req.update(operation='word_problem',variables=[],domain={'kind':'unspecified'})
    assert call(client,room,owner,'interpret',req).status_code==503
    a,b=Transport(),Transport();runtime=build(selection(B),{'fixture-alpha':a,'fixture-beta':b})
    client.app.state.assistance_fixture_executor=runtime
    for f,v in (('provider','fixture-alpha'),('model_id',A.model_id),('model_revision',A.revision),('endpoint','https://example.invalid/PRIVATE_CANARY_SECRET')):
        invalid={**req,f:v};res=call(client,room,owner,'interpret',invalid);assert res.status_code==422 and 'PRIVATE_CANARY_SECRET' not in res.text
    assert runtime.attempts==0
    assert call(client,room,viewer,'interpret',req).status_code==403
    snap,ref=_api_ready(client,room,owner,req)
    assert snap['outcome']['status']=='language_review' and snap['outcome']['confirmation_required']
    assert snap['provenance']['model_revision']==runtime.provenance_revision and snap['provenance']['engine_version']=='fixture-language-s5-v1'
    assert call(client,room,owner,'interpret',req).json()==snap
    assert call(client,room,owner,'status',{**ref,'tab_scope':'b'*64}).status_code==404
    assert len(b.calls)==1 and b.calls[0][0]==B and not a.calls
    exact,_=_api_ready(client,room,owner,payload(text='x^2-5*x+6=0'))
    assert exact['outcome']['status']=='reading_ready' and len(b.calls)==1
    assert 'PRIVATE_CANARY_SECRET' not in caplog.text
    assert A.model_id not in json.dumps(snap) and B.model_id not in json.dumps(snap)


def test_replacing_synthetic_runtime_retires_old_pending_without_cross_model_fallback(client,classroom,monkeypatch):
    from test_assistance_s1 import call,payload
    from test_assistance_s3 import _enable_s3,_api_ready
    owner,room,*_=classroom;_enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_HOSTED','1')
    started=threading.Event();stopped=threading.Event()
    async def held(source):
        started.set()
        try:await asyncio.sleep(60)
        finally:stopped.set()
    a=Transport([held]);b=Transport()
    old=build(selection(A),{'fixture-alpha':a});new=build(selection(B),{'fixture-beta':b})
    client.app.state.assistance_fixture_executor=old
    req=payload(text=SOURCE);req.update(operation='word_problem',variables=[],domain={'kind':'unspecified'})
    res=call(client,room,owner,'interpret',req)
    assert res.status_code==200 and res.json()['outcome']['status']=='pending' and started.wait(2)
    initial=res.json();ref={'kind':'status','schema_version':1,'tab_scope':req['tab_scope'],**{k:initial[k] for k in ('request_id','job_id','input_revision')}}
    client.app.state.assistance_fixture_executor=new
    assert stopped.wait(2),'replaced runtime failed to cancel old computation'
    end=time.monotonic()+2
    while old.count and time.monotonic()<end:time.sleep(.01)
    assert old.count==old.budget_reserved==0
    assert call(client,room,owner,'status',ref).status_code==404
    assert not b.calls
    newer,ref2=_api_ready(client,room,owner,{**req,'request_id':'s5_new_selection_12345'})
    assert newer['outcome']['status']=='language_review' and len(b.calls)==1 and b.calls[0][0]==B
    assert newer['provenance']['model_revision']==new.provenance_revision


def test_bound_adapter_cannot_be_constructed_with_unapproved_identity_only():
    from app.assistance.language_models import BoundSyntheticLanguageAdapter
    a=Transport()
    with pytest.raises((ValueError,TypeError,LanguageConfigurationError)):
        BoundSyntheticLanguageAdapter(A,a)
    with pytest.raises(LanguageConfigurationError):
        BoundSyntheticLanguageAdapter(selection(enabled=False),{'fixture-alpha':a})
    # Pydantic's model_construct is not a trusted config parser. Revalidation
    # of a forged unapproved selected identity must happen before registry use.
    constructed=LanguageModelIdentity.model_construct(transport_id='fixture-alpha',model_id='https://example.invalid/private',revision='r1')
    forged=LanguageModelSelection.model_construct(enabled=True,selected=constructed,allowlist=(constructed,))
    with pytest.raises(LanguageConfigurationError):bind_synthetic_transport(forged,{'fixture-alpha':a})
    assert not a.calls and not a.estimates


def test_actual_selected_transport_private_source_and_receipt_never_reach_board_or_peer(client,classroom,monkeypatch,caplog):
    from test_assistance_s1 import auth_headers,call,payload
    from test_assistance_s3 import _enable_s3,_api_ready
    from ws_helpers import room_socket,receive_json_within
    owner,room,writer,viewer,*_=classroom;_enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_HOSTED','1')
    canary='synthetic-private-assumption-canary-model-selection-93a54f'
    a=Transport();b=Transport()
    runtime=build(selection(B),{'fixture-alpha':a,'fixture-beta':b})
    client.app.state.assistance_fixture_executor=runtime
    headers=auth_headers(owner['access_token']);url=f"/rooms/{room['room_code']}/lesson"
    put=client.put(url,headers=headers,json={'elements':[],'equations':[],'notes':'ordinary selected fixture board','base_revision':0})
    assert put.status_code==200
    before=client.get(url,headers=headers).json();frames=[]
    req=payload(text=SOURCE);req.update(operation='word_problem',variables=[],domain={'kind':'unspecified'},assumptions=[canary])
    def until(ws,kind):
        for _ in range(30):
            message=receive_json_within(ws);frames.append(message)
            if message.get('type')==kind:return message
        pytest.fail('Missing actual '+kind)
    with room_socket(client,room['room_code'],owner['access_token']) as host_ws:
        until(host_ws,'BOARD_SNAPSHOT')
        with room_socket(client,room['room_code'],viewer['access_token']) as peer_ws:
            until(peer_ws,'BOARD_SNAPSHOT')
            snap,ref=_api_ready(client,room,owner,req)
            assert snap['outcome']['status']=='language_review' and snap['provenance']['model_revision']==runtime.provenance_revision
            assert snap['outcome']['confirmation_required'] and snap['outcome']['manual_correction']
            assert all(key not in snap['outcome'] for key in ('claims','plot','receipts','verified'))
            assert b.calls==[(B,{'problem':SOURCE,'approved_assumptions':[canary]})] and not a.calls
            assert call(client,room,writer,'status',ref).status_code==403
            assert call(client,room,owner,'status',{**ref,'tab_scope':'b'*64}).status_code==404
            host_ws.send_json({'type':'CURSOR_MOVE','roomId':room['room_code'],'payload':{'x':41,'y':76}})
            assert until(peer_ws,'CURSOR_UPDATE')['payload']['x']==41
            assert call(client,room,owner,'cancel',{**ref,'kind':'cancel'}).json()['outcome']=={'status':'cancelled'}
    after=client.get(url,headers=headers).json();assert before==after
    for private in (SOURCE,canary,snap['request_id'],snap['job_id'],runtime.provenance_revision,A.model_id,B.model_id):
        assert private not in json.dumps(frames) and private not in json.dumps(after) and private not in caplog.text
