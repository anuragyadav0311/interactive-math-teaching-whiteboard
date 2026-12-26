"""Provider declarations are not connections; all transport tests remain synthetic."""
import asyncio
from copy import deepcopy
import json
import pytest

from app.assistance.provider_config import (
    ProviderConfiguration, ProviderDeclaration, ProviderConfigurationError,
    parse_provider_configuration, operator_provider_state, bind_declared_mock,
)
from app.assistance.language_executor import FixtureLanguageExecutor, FixtureBudgetPolicy, AdmissionDenied
from test_assistance_s5_models import Transport
from test_assistance_s5_fixture import SOURCE, exercise_job
from test_assistance_s1 import classroom, call, payload
from test_assistance_s3 import _enable_s3
from api_helpers import auth_headers


def hosted(**patch):
    value={'mode':'hosted','identity':{'transport_id':'mock-hosted','model_id':'opaque-hosted/model','revision':'artifact-01'},'endpoint':'https://api.example.com/v1/interpret','pinned_addresses':['8.8.8.8'],'secret_ref':'PROVIDER_HOSTED_SERVER_REF','operator_approved':True}
    return value|patch


def local(**patch):
    value={'mode':'local','identity':{'transport_id':'mock-local','model_id':'opaque-local/model','revision':'artifact-02'},'endpoint':'http://127.0.0.1:11434/v1/interpret','pinned_addresses':['127.0.0.1'],'secret_ref':None,'operator_approved':True}
    return value|patch


def raw(mode='disabled',declarations=None):
    return json.dumps({'mode':mode,'declarations':declarations if declarations is not None else [hosted(),local()]}).encode()


def test_default_empty_and_two_explicit_declared_modes_not_connected():
    assert operator_provider_state(None).redacted_status() is None
    assert operator_provider_state('').redacted_status() is None
    defaults=parse_provider_configuration(b'{}')
    assert defaults==ProviderConfiguration()
    with pytest.raises(ProviderConfigurationError):defaults.resolve()
    state=operator_provider_state(raw().decode())
    assert state.redacted_status()=={'state':'not_connected','configuration':'declared','operator_mode':'disabled','declared_modes':['hosted','local'],'approved_modes':['hosted','local']}
    assert parse_provider_configuration(raw('hosted')).resolve().identity.model_id=='opaque-hosted/model'
    assert parse_provider_configuration(raw('local')).resolve().identity.model_id=='opaque-local/model'
    for mode,declarations in [('hosted',[local()]),('local',[local(operator_approved=False)]),('disabled',[local(),local()])]:
        with pytest.raises(ProviderConfigurationError):parse_provider_configuration(raw(mode,declarations))


@pytest.mark.parametrize('endpoint,addresses',[
    ('http://api.example.com/v1',['8.8.8.8']),('https://127.0.0.1/v1',['8.8.8.8']),
    ('https://api.example.com@127.0.0.1/v1',['8.8.8.8']),('https://api.example.com/v1?token=x',['8.8.8.8']),
    ('https://api.example.com/v1#fragment',['8.8.8.8']),('https://api.example.com/%2e%2e/v1',['8.8.8.8']),
    ('https://api.example.com/../v1',['8.8.8.8']),('https://api.example.com//v1',['8.8.8.8']),
    ('https://api.example.com\\@local/v1',['8.8.8.8']),('https://API.EXAMPLE.COM/v1',['8.8.8.8']),
    ('https://api.example.com:0443/v1',['8.8.8.8']),('https://api.example.com:0/v1',['8.8.8.8']),
    ('https://localhost/v1',['8.8.8.8']),('https://host.docker.internal/v1',['8.8.8.8']),
    ('https://api.example.com/v1',['169.254.169.254']),('https://api.example.com/v1',['10.0.0.1']),
    ('https://api.example.com/v1',['127.0.0.1']),('https://api.example.com/v1',['100.64.0.1']),
    ('https://api.example.com/v1',['224.0.0.1']),('https://api.example.com/v1',['0.0.0.0']),
    ('https://api.example.com/v1',['::ffff:8.8.8.8']),('https://api.example.com/v1',['64:ff9b::a9fe:a9fe']),
    ('https://api.example.com/v1',['2002:a9fe:a9fe::']),('https://api.example.com/v1',['192.0.2.8']),
    ('https://api.example.com/v1',['8.8.8.8','192.168.1.1']),('https://api.example.com/v1',['8.8.8.8','8.8.8.8']),
])
def test_hosted_endpoint_confusion_and_address_policy_rejects(endpoint,addresses):
    with pytest.raises(ProviderConfigurationError):parse_provider_configuration(raw('hosted',[hosted(endpoint=endpoint,pinned_addresses=addresses)]))


@pytest.mark.parametrize('patch',[
    {'endpoint':'http://127.0.0.1/v1'}, {'endpoint':'http://127.0.0.1:11434/v1','pinned_addresses':['127.0.0.2']},
    {'endpoint':'http://localhost:11434/v1'}, {'endpoint':'http://192.168.0.2:11434/v1','pinned_addresses':['192.168.0.2'],'secret_ref':'LOCAL_REF'},
    {'endpoint':'https://192.168.0.2:11434/v1','pinned_addresses':['192.168.0.2']},
    {'endpoint':'https://host.docker.internal:11434/v1','pinned_addresses':['8.8.8.8'],'secret_ref':'LOCAL_REF'},
    {'endpoint':'https://169.254.169.254:11434/v1','pinned_addresses':['169.254.169.254'],'secret_ref':'LOCAL_REF'},
    {'endpoint':'https://192.168.0.2:11434/v1','pinned_addresses':['192.168.0.3'],'secret_ref':'LOCAL_REF'},
    {'endpoint':'http://[::1]:11434/v1','pinned_addresses':['::ffff:127.0.0.1']},
])
def test_local_endpoint_policy_rejects_insecure_or_unpinned_private(patch):
    with pytest.raises(ProviderConfigurationError):parse_provider_configuration(raw('local',[local(**patch)]))


def test_safe_declared_tls_private_and_literal_ipv6_loopback_no_dns_or_connection():
    private=local(endpoint='https://host.docker.internal:9443/v1',pinned_addresses=['192.168.1.5','fd00::1'],secret_ref='LOCAL_REF')
    cfg=parse_provider_configuration(raw('local',[private]));target=cfg.resolve()
    assert target.validated_addresses(('192.168.1.5','fd00::1'))==('192.168.1.5','fd00::1')
    for bad in [(),('192.168.1.6',),('192.168.1.5','169.254.169.254'),('192.168.1.5','192.168.1.5'),('fd00:0::1',)]:
        with pytest.raises(ProviderConfigurationError):target.validated_addresses(bad)
    loop=parse_provider_configuration(raw('local',[local(endpoint='http://[::1]:11434/v1',pinned_addresses=['::1'])])).resolve()
    assert loop.validated_addresses(('::1',))==('::1',)


def test_rejects_unknown_nested_fields_model_alias_keys_and_invalid_document_without_leak():
    malformed=[b'{"mode":"disabled","mode":"hosted"}',b'{"mode":NaN}',b'X'*13000,b'{']
    for patch in [{'key':'DO_NOT_ECHO_KEY'},{'secret_ref':'sk-actual-DO_NOT_ECHO_KEY'}, {'secret_ref':None}, {'identity':hosted()['identity']|{'revision':'latest'}},{'identity':hosted()['identity']|{'model_id':'https://private.invalid'}}]:malformed.append(raw('hosted',[hosted(**patch)]))
    for blob in malformed:
        with pytest.raises(ProviderConfigurationError) as err:parse_provider_configuration(blob)
        assert str(err.value)=='No approved language provider is connected.'
        assert 'DO_NOT_ECHO_KEY' not in str(err.value)
        result=operator_provider_state(blob.decode()).redacted_status()
        assert result=={'state':'not_connected','configuration':'invalid','operator_mode':'disabled','declared_modes':[],'approved_modes':[]}


def test_mock_registry_exact_declared_mode_and_binding_no_fallback_and_existing_executor_guards():
    async def run():
        h=Transport();l=Transport();cfg=parse_provider_configuration(raw('local'))
        ids={d.mode:d.private_binding_id for d in cfg.declarations};registry={ids['hosted']:h,ids['local']:l}
        with pytest.raises(ProviderConfigurationError):bind_declared_mock(parse_provider_configuration(raw()),registry)
        with pytest.raises(ProviderConfigurationError):bind_declared_mock(cfg,{ids['hosted']:h})
        changed=parse_provider_configuration(raw('local',[hosted(),local(endpoint='http://127.0.0.1:11435/v1/interpret')]))
        with pytest.raises(ProviderConfigurationError):bind_declared_mock(changed,registry)
        # Forged data cannot bypass revalidation at bind time.
        forged=ProviderConfiguration.model_construct(mode='local',declarations=(ProviderDeclaration.model_construct(**(local(endpoint='http://169.254.169.254:80/v1'))),))
        with pytest.raises(ProviderConfigurationError):bind_declared_mock(forged,registry)
        adapter=bind_declared_mock(cfg,registry);registry[ids['local']]=h
        blocked=FixtureLanguageExecutor(adapter,FixtureBudgetPolicy())
        with pytest.raises(AdmissionDenied):await exercise_job(blocked)
        assert not l.calls and not h.calls
        await blocked.close()
        runtime=FixtureLanguageExecutor(adapter,FixtureBudgetPolicy(daily_cap=100000))
        out=await exercise_job(runtime)
        assert out.disposition=='proposed' and out.confirmation_required and out.manual_correction
        assert len(l.calls)==1 and not h.calls and l.calls[0][0]==cfg.resolve().identity
        assert set(l.calls[0][1])=={'problem','approved_assumptions'}
        assert runtime.provenance_revision.startswith('synthetic-')
        await runtime.close()
    asyncio.run(run())


def test_real_room_capability_redacts_operator_declarations_and_cannot_activate_language(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,_=classroom;_enable_s3(monkeypatch)
    state=operator_provider_state(raw('hosted').decode());monkeypatch.setattr(client.app.state,'assistance_provider_state',state)
    address=f"/rooms/{room['room_code']}/assistance/v1/capabilities"
    def request(actor):return client.get(address,headers=auth_headers(actor['access_token']) if actor else {})
    for actor,code in [(None,401),(writer,403),(viewer,403),(outsider,404)]:
        reply=request(actor);assert reply.status_code==code and 'declared_modes' not in reply.text
    reply=request(owner);assert reply.status_code==200 and reply.headers['cache-control']=='private, no-store'
    assert reply.json()['language'] is False and reply.json()['provider']==state.redacted_status()
    assert all(needle not in reply.text for needle in ['api.example.com','127.0.0.1','8.8.8.8','opaque-hosted','artifact-01','PROVIDER_HOSTED_SERVER_REF','mock-hosted'])
    # Even an old hosted flag plus operator declaration cannot bind any adapter.
    monkeypatch.setenv('ASSISTANCE_HOSTED','1');request_body=payload(text=SOURCE);request_body.update(operation='word_problem',variables=[],domain={'kind':'unspecified'})
    assert call(client,room,owner,'interpret',request_body).status_code==503
    assert getattr(client.app.state,'assistance_fixture_executor',None) is None
