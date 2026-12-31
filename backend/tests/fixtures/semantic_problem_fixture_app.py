"""Synthetic browser-only transport; no model service or credential."""
from contextlib import asynccontextmanager
import json
import os
from app.main import app
from app.assistance.hosted_visual import HostedVisualRuntime,parse_config
from app.assistance.same_host_visual import SameHostRuntime,parse_same_host_config
from app.assistance import semantic_protocol as sem
from hosted_visual_fixture_app import CONFIG,SAME

def extraction(text):
    assert not sem.locally_determined(text),"locally determined text must never reach provider fixture"
    if text=="A draft note contains x and 2, 3, 11; the equation and its signs are not stated. What relationship is intended?":
        return {"disposition":"proposed","goal":"solve","formula":"2*x-3=11","variable":"x","domain":"reals","lower":"","upper":"","include_lower":False,"include_upper":False,"point":"","evidence":[text],"reason":"none"}
    return sem.refusal("clarification","missing_detail")


class FixtureHosted:
    def post(self,profile,payload,credential,current,cancelled):
        assert credential=="synthetic-semantic-only" and current() and not cancelled()
        assert set(payload)=={"schema_version","model_id","revision","source","text","task"} and payload["source"]=="word_problem"
        return {"schema_version":1,"model_id":"fixture-vision","revision":"fixed-v1","proposal":extraction(payload["text"])}
    def close(self):pass


class FixtureNativeWire:
    # Only selected in this synthetic test entrypoint, never app startup.
    def __init__(self,binding):self.binding=binding
    def _record(self,phase,protocol,body):
        messages=body['input'] if protocol.startswith('openai') else body['messages']
        text=messages[-1]['content']
        assert not sem.locally_determined(text)
        assert text in ("A draft note contains x and 2, 3, 11; the equation and its signs are not stated. What relationship is intended?","A box holds 18 pens split into 3 identical packets. How many in each packet?")
        log=os.getenv('INKPLOT_P12_SYNTHETIC_WIRE_LOG')
        if log:
            with open(log,'a',encoding='utf-8') as output:
                output.write(json.dumps({'phase':phase,'protocol':protocol,'source':'sign-uncertain' if text.startswith('A draft') else 'unresolved'})+'\n')
    def count_input(self,protocol,body):
        assert body['model']==self.binding.served_model
        self._record('count',protocol,body)
        return json.dumps({'object':'response.input_tokens','input_tokens':155} if protocol.startswith('openai') else {'count':155,'tokens':list(range(155)),'max_model_len':8192}).encode()
    def complete(self,protocol,body):
        assert body['model']==self.binding.served_model
        self._record('complete',protocol,body)
        messages=body['input'] if protocol.startswith('openai') else body['messages'];text=messages[-1]['content'];value=json.dumps(extraction(text))
        if protocol.startswith('openai'):
            assert body['store'] is False and body['max_output_tokens']==512 and body['tools']==[]
            reply={'object':'response','model':self.binding.served_model,'status':'completed','output':[{'type':'message','role':'assistant','status':'completed','content':[{'type':'output_text','text':value,'annotations':[]}]}],'usage':{'input_tokens':155,'output_tokens':70,'total_tokens':225}}
        else:
            assert body['max_completion_tokens']==512 and body['response_format']['json_schema']['strict'] is True
            reply={'object':'chat.completion','model':self.binding.served_model,'choices':[{'index':0,'finish_reason':'stop','message':{'role':'assistant','content':value}}],'usage':{'prompt_tokens':155,'completion_tokens':70,'total_tokens':225}}
        return json.dumps(reply).encode()

class FixtureNativeBridge:
    def __init__(self,gateway):self.gateway=gateway
    def post(self,profile,body,credential,current,cancelled):
        from app.assistance.native_question_gateway import GatewayRejected
        from app.assistance.hosted_visual import HostedVisualError
        assert credential=='synthetic-semantic-only' and current() and not cancelled()
        try:return self.gateway.interpret(body,current,cancelled)
        except GatewayRejected:raise HostedVisualError('accounting') from None
    def close(self):pass

class FixtureLocal:
    def discover(self,profiles,max_bytes):return [(p,"ready",123000000) for p in profiles]
    def recognize(self,p,max_bytes,source,text,current,cancelled):
        assert source=="word_problem" and current() and not cancelled()
        return extraction(text)
    def close(self):pass

# Imported visual fixture owns lifespan. Replace that synthetic runtime, not
# production setup; no external destinations ever contacted.
original=app.router.lifespan_context
@asynccontextmanager
async def lifespan(application):
    async with original(application):
        hosted={**CONFIG,"profiles":[{**CONFIG["profiles"][0],"protocol":"inkplot-reading-v1","sources":["word_problem"]}]}
        local={**SAME,"profiles":[{**SAME["profiles"][0],"sources":["word_problem"]}]}
        prior_h=application.state.assistance_hosted_visual_runtime;prior_s=application.state.assistance_same_host_runtime
        protocol=os.getenv('INKPLOT_P12_SYNTHETIC_NATIVE')
        if protocol:
            from app.assistance.native_question_gateway import NativeReadingGateway,NativeReaderBinding
            from app.assistance.provider_accounting import MeteredPrice
            assert protocol in ('openai-responses-v1','vllm-chat-v1')
            revision='fixture-reader-2026-03-17' if protocol.startswith('openai') else 'd'*40
            binding=NativeReaderBinding(protocol,'synthetic-reader',revision,revision if protocol.startswith('openai') else 'fixture-'+revision)
            price=MeteredPrice.model_validate(dict(contract='inkplot-metering-v1',currency='XTS',price_version='synthetic-native-p12',max_input=3000,max_output=512,max_image=0,input_rate=2,output_rate=3,image_rate=0,operator_metering_approved=True))
            profile=hosted['profiles'][0];profile['declaration']={**profile['declaration'],'identity':{'transport_id':'synthetic-native-p12','model_id':binding.model_id,'revision':binding.revision}};profile['metering']=price.model_dump(mode='json')
            gateway=NativeReadingGateway(binding,price,FixtureNativeWire(binding))
            application.state.assistance_hosted_visual_runtime=HostedVisualRuntime(parse_config(json.dumps(hosted)),FixtureNativeBridge(gateway),lambda _:"synthetic-semantic-only",application.state.assistance_provider_accounting)
        else:
            application.state.assistance_hosted_visual_runtime=HostedVisualRuntime(parse_config(json.dumps(hosted)),FixtureHosted(),lambda _:"synthetic-semantic-only",fixture_only=True)
        application.state.assistance_same_host_runtime=SameHostRuntime(parse_same_host_config(json.dumps(local)),FixtureLocal(),fixture_only=True)
        try:yield
        finally:
            application.state.assistance_hosted_visual_runtime.close();application.state.assistance_same_host_runtime.close()
            application.state.assistance_hosted_visual_runtime=prior_h;application.state.assistance_same_host_runtime=prior_s
app.router.lifespan_context=lifespan
