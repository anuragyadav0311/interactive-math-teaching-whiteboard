"""P12 vendor wire contract; no actual DNS, model, key or cost."""
from copy import deepcopy
import json
import pytest
from test_assistance_s1 import classroom
from app.assistance import semantic_protocol as sem
from app.assistance.provider_accounting import MeteredPrice
from app.assistance.native_question_gateway import NativeReadingGateway, NativeReaderBinding, GatewayRejected

TEXT='Find the real t satisfying 7*t-4=31.'
PROPOSAL={'disposition':'proposed','goal':'solve','formula':'7*t-4=31','variable':'t','domain':'reals','lower':'','upper':'','include_lower':False,'include_upper':False,'point':'','evidence':[TEXT],'reason':'none'}
PRICE=MeteredPrice.model_validate({'contract':'inkplot-metering-v1','currency':'XTS','price_version':'test-only-1','max_input':3000,'max_output':512,'max_image':0,'input_rate':2,'output_rate':3,'image_rate':0,'operator_metering_approved':True})

def binding(protocol='openai-responses-v1'):
    revision='fixture-model-2026-03-17' if protocol.startswith('openai') else 'a'*40
    return NativeReaderBinding(protocol,'fixture-math-reader',revision,revision if protocol.startswith('openai') else 'fixture-'+revision)

def envelope(b=None,text=TEXT):
    b=b or binding()
    return {'schema_version':1,'model_id':b.model_id,'revision':b.revision,'source':'word_problem','text':text,'task':'extract_single_math_problem_no_solve','accounting':{'contract':'inkplot-metering-v1','dispatch_id':'b'*32,'price_version':PRICE.price_version,'currency':PRICE.currency,'max_input_units':PRICE.max_input,'max_output_units':PRICE.max_output,'max_image_units':0,'maximum_micros':PRICE.max_cost}}

class FakeWire:
    def __init__(self,b):self.b=b;self.calls=[];self.count=140;self.in_units=140;self.out_units=80;self.bad=None;self.proposal=PROPOSAL
    def count_input(self,protocol,body):
        self.calls.append(('count',deepcopy(body)))
        if self.b.protocol.startswith('openai'):return json.dumps({'object':'response.input_tokens','input_tokens':self.count}).encode()
        return json.dumps({'count':self.count,'tokens':list(range(self.count)),'max_model_len':8192}).encode()
    def complete(self,protocol,body):
        self.calls.append(('complete',deepcopy(body)))
        if protocol.startswith('openai'):
            value={'object':'response','model':self.b.served_model,'status':'completed','output':[{'type':'message','role':'assistant','status':'completed','content':[{'type':'output_text','text':json.dumps(self.proposal),'annotations':[]}]}],'usage':{'input_tokens':self.in_units,'output_tokens':self.out_units,'total_tokens':self.in_units+self.out_units}}
        else:
            value={'object':'chat.completion','model':self.b.served_model,'choices':[{'index':0,'finish_reason':'stop','message':{'role':'assistant','content':json.dumps(self.proposal)}}],'usage':{'prompt_tokens':self.in_units,'completion_tokens':self.out_units,'total_tokens':self.in_units+self.out_units}}
        if self.bad:self.bad(value)
        return json.dumps(value).encode()

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_real_native_wire_translation_and_exact_meter_receipt(protocol):
    b=binding(protocol);wire=FakeWire(b);g=NativeReadingGateway(b,PRICE,wire)
    result=g.interpret(envelope(b),lambda:True,lambda:False)
    assert result['proposal']==PROPOSAL
    assert result['accounting_usage']=={'dispatch_id':'b'*32,'price_version':'test-only-1','input_units':140,'output_units':80,'image_units':0}
    assert [x[0] for x in wire.calls]==['count','complete']
    count,complete=[x[1] for x in wire.calls]
    for payload in (count,complete):
        assert payload['model']==b.served_model and TEXT in json.dumps(payload)
        assert not {'accounting','dispatch_id','revision','schema_version','source','task','api_key'}.intersection(payload)
    if protocol.startswith('openai'):
        assert count['input']==complete['input'] and count['text']==complete['text']
        assert complete['max_output_tokens']==512 and complete['store'] is False and complete['stream'] is False
        assert complete['text']['format']['strict'] is True and complete['tools']==[]
    else:
        assert count['messages']==complete['messages'] and complete['max_completion_tokens']==512 and complete['stream'] is False
        assert complete['response_format']['json_schema']['strict'] is True and complete['n']==1

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_bad_scope_wrong_meter_and_explicit_math_stop_before_native_call(protocol):
    b=binding(protocol);wire=FakeWire(b);g=NativeReadingGateway(b,PRICE,wire)
    for bad in [{**envelope(b),'source':'image'},{**envelope(b),'revision':'wrong'}, {**envelope(b),'text':'7*t-4=31'},{**envelope(b),'task':'solve'}, {**envelope(b),'accounting':{**envelope(b)['accounting'],'maximum_micros':0}}, {**envelope(b),'accounting':{**envelope(b)['accounting'],'max_input_units':3001}}, {**envelope(b),'destination':'https://forbidden'}]:
        with pytest.raises(GatewayRejected):g.interpret(bad,lambda:True,lambda:False)
    assert wire.calls==[]
    wire.count=3001
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)
    assert [x[0] for x in wire.calls]==['count']

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_cancellation_and_untrusted_usage_no_automatic_retry(protocol):
    b=binding(protocol);wire=FakeWire(b);g=NativeReadingGateway(b,PRICE,wire)
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:False,lambda:False)
    assert wire.calls==[]
    checks=iter([True,False]);
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:next(checks),lambda:False)
    assert [x[0] for x in wire.calls]==['count']
    wire.calls.clear(); wire.in_units=141
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)
    assert [x[0] for x in wire.calls]==['count','complete']
    wire.calls.clear();wire.in_units=140; wire.out_units=513
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)
    assert [x[0] for x in wire.calls]==['count','complete']

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_partial_refusal_forged_answer_tool_or_model_never_accepted(protocol):
    b=binding(protocol);wire=FakeWire(b);g=NativeReadingGateway(b,PRICE,wire)
    wire.proposal={**PROPOSAL,'answer':'5'}
    assert g.interpret(envelope(b),lambda:True,lambda:False)['proposal']['disposition']!='proposed'
    wire.proposal={**PROPOSAL,'formula':'7*t+4=31'}
    assert g.interpret(envelope(b),lambda:True,lambda:False)['proposal']['disposition']!='proposed'
    wire.proposal=PROPOSAL
    def incomplete(v):
        if protocol.startswith('openai'):v['status']='incomplete'
        else:v['choices'][0]['finish_reason']='length'
    wire.bad=incomplete
    assert g.interpret(envelope(b),lambda:True,lambda:False)['proposal']['disposition']!='proposed'
    def refusal(v):
        if protocol.startswith('openai'):v['output'][0]['content']=[{'type':'refusal','refusal':'not a supported request'}]
        else:v['choices'][0]['message']['refusal']='not a supported request'
    wire.bad=refusal
    assert g.interpret(envelope(b),lambda:True,lambda:False)['proposal']['disposition']=='refusal'
    def tool(v):
        if protocol.startswith('openai'):v['output'].append({'type':'function_call','name':'dangerous'})
        else:v['choices'][0]['message']['tool_calls']=[{'type':'function'}]
    wire.bad=tool
    assert g.interpret(envelope(b),lambda:True,lambda:False)['proposal']['disposition']!='proposed'
    wire.bad=lambda v:v.update(model='unapproved-other-model')
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
@pytest.mark.parametrize('outcome',['checked_proposal','overbound','wrong_usage','partial'])
def test_p11_actual_owner_route_through_native_adapter(client,db_engine,classroom,monkeypatch,protocol,outcome):
    from test_hosted_visual import enabled,CONFIG,PROFILE,SECRET
    from test_provider_accounting import ledger,rows,rid
    from api_helpers import auth_headers
    from app.assistance import hosted_visual as h
    from app.assistance.provider_accounting import ProviderLimits
    from test_semantic_hint_v2 import TEXT as UNRESOLVED
    refusal=sem.refusal('clarification','unrepresented_constraint')
    assert sem.locally_determined(TEXT) and sem.valid_source(UNRESOLVED) and not sem.locally_determined(UNRESOLVED)
    enabled(monkeypatch);monkeypatch.setenv('ASSISTANCE_WORD_PROBLEM','1')
    owner,room,writer,viewer,outsider,*_=classroom
    b=binding(protocol);wire=FakeWire(b);wire.proposal=refusal;gateway=NativeReadingGateway(b,PRICE,wire)
    if outcome=='overbound':wire.count=3001
    elif outcome=='wrong_usage':wire.in_units=141
    elif outcome=='partial':
        def partial(value):
            if protocol.startswith('openai'):value['status']='incomplete'
            else:value['choices'][0]['finish_reason']='length'
        wire.bad=partial
    profile=deepcopy(PROFILE);profile['protocol']='inkplot-reading-v1';profile['sources']=['word_problem'];profile['metering']=PRICE.model_dump(mode='json');profile['declaration']['identity']={'transport_id':'synthetic-native-fixture','model_id':b.model_id,'revision':b.revision}
    cfg=h.parse_config(json.dumps({**CONFIG,'profiles':[profile]}))
    a=ledger(db_engine,ProviderLimits(allow_hosted=True,currency='XTS',owner_daily_micros=20000,global_daily_micros=40000,total_micros=50000))
    class Bridge:
        def post(self,p,body,credential,current,cancelled):
            assert credential==SECRET and current() and not cancelled()
            # Actual DB dispatch has already committed before this boundary.
            r=rows(db_engine);assert len(r)==1 and r[0]['state']=='dispatched' and r[0]['max_cost']==PRICE.max_cost
            try:return gateway.interpret(body,current,cancelled)
            except GatewayRejected:raise h.HostedVisualError('accounting') from None
        def close(self):pass
    calls=[];rt=h.HostedVisualRuntime(cfg,Bridge(),lambda ref:(calls.append(ref) or SECRET),a)
    client.app.state.assistance_hosted_visual_runtime=rt
    path=f'/rooms/{room["room_code"]}/assistance/v1/hosted_word_problem';head=auth_headers(owner['access_token'])
    body={'schema_version':1,'request_id':rid(1),'profile_id':profile['id'],'profile_revision':rt.revisions[profile['id']],'source':'word_problem','text':TEXT,'consent':True}
    for actor,status in [(writer,403),(viewer,403),(outsider,404),(None,401)]:
        assert client.post(path,headers=auth_headers(actor['access_token']) if actor else {},json=body).status_code==status
    assert client.post(path,headers=head,json={**body,'consent':False}).status_code==422
    assert client.post(path,headers=head,json={**body,'profile_revision':'b'*32}).status_code==409
    assert wire.calls==[] and calls==[] and not rows(db_engine)
    # The original checked V1 source now has a complete local proof, hence an
    # actual production route must refuse external dispatch even with consent.
    local=client.post(path,headers=head,json=body)
    assert local.status_code==422 and 'proposal' not in local.json()
    assert wire.calls==[] and calls==[] and not rows(db_engine)
    body={**body,'request_id':rid(2),'text':UNRESOLVED}
    for actor,status in [(writer,403),(viewer,403),(outsider,404),(None,401)]:
        assert client.post(path,headers=auth_headers(actor['access_token']) if actor else {},json=body).status_code==status
    assert client.post(path,headers=head,json={**body,'consent':False}).status_code==422
    assert client.post(path,headers=head,json={**body,'profile_revision':'b'*32}).status_code==409
    assert wire.calls==[] and calls==[] and not rows(db_engine)
    actual=client.post(path,headers=head,json=body);r=rows(db_engine)[0]
    assert TEXT not in str(dict(r)) and UNRESOLVED not in str(dict(r)) and SECRET not in str(dict(r))
    if outcome in ('overbound','wrong_usage'):
        assert actual.status_code==503 and r['state']=='unknown' and 'proposal' not in actual.json()
    else:
        assert actual.status_code==200 and r['state']=='settled' and r['actual_cost']==520
        value=actual.json();assert set(value)=={'schema_version','request_id','profile_id','profile_revision','proposal'}
        # The historic checked-proposal case retains its full settlement
        # assertion; unresolved prose can only be an honest V1 clarification.
        # Exact accepted proposal translation remains tested independently above.
        assert value['proposal']==refusal if outcome=='checked_proposal' else value['proposal']['disposition']!='proposed'
    assert [q[0] for q in wire.calls]==(['count'] if outcome=='overbound' else ['count','complete'])
    assert all(UNRESOLVED in json.dumps(q[1]) and TEXT not in json.dumps(q[1]) for q in wire.calls)
    # Same dispatch cannot be retried/replayed, even across a new runtime.
    again=client.post(path,headers=head,json=body);assert again.status_code==429 and len(calls)==1

@pytest.mark.parametrize('protocol',['openai-responses-v1','vllm-chat-v1'])
def test_duplicate_native_json_and_unaccounted_usage_fail_closed(protocol):
    b=binding(protocol)
    class InvalidCount(FakeWire):
        def count_input(self,protocol,body):
            self.calls.append(('count',body));return b'{"input_tokens":100,"input_tokens":140}'
    wire=InvalidCount(b);g=NativeReadingGateway(b,PRICE,wire)
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)
    assert [c[0] for c in wire.calls]==['count']
    class InvalidReply(FakeWire):
        def complete(self,protocol,body):
            raw=super().complete(protocol,body);return raw[:-1]+b',"model":"different"}'
    wire=InvalidReply(b);g=NativeReadingGateway(b,PRICE,wire)
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)
    assert [c[0] for c in wire.calls]==['count','complete']
    wire=FakeWire(b);wire.bad=lambda value:value['usage'].update(image_tokens=10);g=NativeReadingGateway(b,PRICE,wire)
    with pytest.raises(GatewayRejected):g.interpret(envelope(b),lambda:True,lambda:False)
    assert [c[0] for c in wire.calls]==['count','complete']


def test_native_binding_rejects_unpinned_alias_and_visual_meter():
    with pytest.raises(GatewayRejected):NativeReaderBinding('openai-responses-v1','fixture','fixed-v1','fixed-v1')
    with pytest.raises(GatewayRejected):NativeReaderBinding('vllm-chat-v1','fixture','a'*40,'rolling-model')
    with pytest.raises(GatewayRejected):NativeReaderBinding('different-provider','fixture','a'*40,'a'*40)
    with pytest.raises(GatewayRejected):NativeReadingGateway(binding(),PRICE.model_copy(update={'max_image':1}),FakeWire(binding()))
