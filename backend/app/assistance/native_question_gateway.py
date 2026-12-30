"""P12 native question-reading gateway protocol, not a deployed vendor client.

The existing authenticated P11 runtime owns admission, reservation, dispatch
CAS, current authority, expiry and charge settlement. This separately usable
codec receives that exact envelope, translates it to a configured native
model, requires a pinned *upstream* count before one generation, validates
native response and emits only the neutral proposal and bounded usage receipt.
No default transport, network, credential, endpoint or model is configured
here. A real gateway must first be separately qualified for token-count
parity, vendor terms, preflight charges, immutable artifact and hard cap.
"""
from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
import json
import re
from typing import Literal, Protocol

from app.assistance import semantic_protocol as semantic
from app.assistance.contracts import _pairs, _nonfinite
from app.assistance.language_models import LanguageModelIdentity
from app.assistance.provider_accounting import MeteredPrice
from app.assistance.hosted_visual import reviewed_semantic,reviewed_semantic_v2

NativeProtocol = Literal['openai-responses-v1', 'vllm-chat-v1']
MAX_COMPLETE_BYTES = 64 * 1024
MAX_COUNT_BYTES = 256 * 1024  # bounded vLLM token-id vector; never returned to browser
_SCHEMA_NAME = 'inkplot_question_reading_v1'


class GatewayRejected(Exception):
    """Upstream/qualification refused; no raw source, error, or account data."""
    def __init__(self):
        super().__init__('Approved native question reading unavailable.')


@dataclass(frozen=True)
class NativeReaderBinding:
    protocol: NativeProtocol
    model_id: str
    revision: str
    served_model: str
    semantic_hint_version: int = 1

    def __post_init__(self):
        try:
            if type(self.semantic_hint_version) is not int or self.semantic_hint_version not in (1,2):raise ValueError()
            LanguageModelIdentity(transport_id=self.protocol, model_id=self.model_id, revision=self.revision)
            LanguageModelIdentity(transport_id=self.protocol, model_id=self.served_model, revision=self.revision)
            if self.protocol == 'openai-responses-v1':
                # A documented immutable dated snapshot, never a rolling model alias.
                if self.served_model != self.revision or not re.search(r'-\d{4}-\d{2}-\d{2}$',self.revision):raise ValueError()
            elif self.protocol == 'vllm-chat-v1':
                # A pinned served alias containing the exact artifact revision.
                # An operator must additionally verify that separate deployment.
                if not re.fullmatch(r'[a-f0-9]{40}|[a-f0-9]{64}',self.revision) or not self.served_model.endswith(self.revision):raise ValueError()
            else:raise ValueError()
        except Exception:raise GatewayRejected() from None


class NativeTransport(Protocol):
    """Trusted exact count + single completion at one approved upstream.

    Implementations must enforce the SAME pinned model, schema, message
    framing/tokenizer, timeout/cancellation, destination and vendor account
    hard cap. Count route must be separately approved (including any cost
    and data transfer). The core never chooses the transport or retries.
    """
    def count_input(self,protocol:NativeProtocol,body:dict)->bytes: ...
    def complete(self,protocol:NativeProtocol,body:dict)->bytes: ...


def _json(raw,limit):
    if type(raw) is not bytes or not 0<len(raw)<=limit:raise GatewayRejected()
    try:
        value=json.loads(raw.decode('utf-8'),object_pairs_hook=_pairs,parse_constant=_nonfinite)
        if type(value) is not dict:raise ValueError()
        return value
    except Exception:raise GatewayRejected() from None


def _proposal(text,raw,version=1):
    if type(raw) is not str or len(raw.encode('utf-8'))>MAX_COMPLETE_BYTES:return semantic.refusal('clarification','unrepresented_constraint')
    try:return (reviewed_semantic_v2 if version==2 else reviewed_semantic)(text,_json(raw.encode('utf-8'),MAX_COMPLETE_BYTES))
    except (GatewayRejected,UnicodeError):return semantic.refusal('clarification','unrepresented_constraint')


def _int(value,upper=32768):
    if type(value) is not int or not 0<=value<=upper:raise GatewayRejected()
    return value


def _current(current,cancelled):
    if current() is not True or cancelled():raise GatewayRejected()


def _format():return {'type':'json_schema','name':_SCHEMA_NAME,'strict':True,'schema':deepcopy(semantic.SCHEMA)}


class NativeReadingGateway:
    """Single admitted text extraction; no autonomous activation.

    In production the caller must be the authenticated P11 gateway boundary
    (not a browser), and supply its separately approved transport. This
    module has no connector implementation that could silently spend money.
    The production caller must run the local-source V2 preflight before it
    admits/reserves this envelope; the direct offline codec remains available
    to the frozen V1 protocol fixtures.
    """
    def __init__(self,binding:NativeReaderBinding,price:MeteredPrice,transport:NativeTransport):
        if not isinstance(binding,NativeReaderBinding) or not isinstance(price,MeteredPrice) or price.max_image or price.image_rate:raise GatewayRejected()
        self.binding=binding;self.price=price;self.transport=transport

    def _verify(self,body):
        b=self.binding;p=self.price
        if type(body) is not dict or set(body)!={'schema_version','model_id','revision','source','text','task','accounting'} or type(body['schema_version']) is not int or body['schema_version'] not in (1,2) or body['schema_version']!=b.semantic_hint_version or body['model_id']!=b.model_id or body['revision']!=b.revision or body['source']!='word_problem' or body['task']!='extract_single_math_problem_no_solve' or not semantic.valid_source(body['text']) or semantic.is_explicit_math(body['text']):raise GatewayRejected()
        if body['schema_version']==2 and semantic.locally_determined(body['text']):raise GatewayRejected()
        a=body['accounting']
        if type(a) is not dict or type(a.get('dispatch_id')) is not str or not re.fullmatch(r'[a-f0-9]{32}',a['dispatch_id']):raise GatewayRejected()
        expected={'contract':p.contract,'dispatch_id':a['dispatch_id'],'price_version':p.price_version,'currency':p.currency,'max_input_units':p.max_input,'max_output_units':p.max_output,'max_image_units':0,'maximum_micros':p.max_cost}
        if set(a)!=set(expected) or any(type(a[k]) is not type(v) or a[k]!=v for k,v in expected.items()):raise GatewayRejected()
        return body['text'],a['dispatch_id']

    def _requests(self,text):
        b=self.binding;p=self.price
        if b.protocol=='openai-responses-v1':
            common={'model':b.served_model,'input':[{'role':'developer','content':semantic.PROMPT},{'role':'user','content':text}], 'text':{'format':_format()}, 'tools':[], 'tool_choice':'none','truncation':'disabled','reasoning':{'effort':'none'}}
            # Count receives exactly the same framing/schema/model; max output
            # and persistence/stream controls belong only to create.
            return common,{**deepcopy(common),'max_output_tokens':p.max_output,'store':False,'stream':False}
        # Include exact schema in the counted system message too. Constrained
        # format is a decoder instruction, not a replacement for this prompt.
        schema=json.dumps(semantic.SCHEMA,separators=(',',':'),ensure_ascii=True,sort_keys=True)
        messages=[{'role':'system','content':semantic.PROMPT+'\nJSON schema: '+schema},{'role':'user','content':text}]
        count={'model':b.served_model,'messages':deepcopy(messages),'add_generation_prompt':True,'add_special_tokens':False}
        native={'model':b.served_model,'messages':messages,'response_format':{'type':'json_schema','json_schema':{'name':_SCHEMA_NAME,'strict':True,'schema':deepcopy(semantic.SCHEMA)}},'n':1,'max_completion_tokens':p.max_output,'stream':False,'temperature':0,'add_generation_prompt':True,'add_special_tokens':False}
        return count,native

    def _count(self,raw):
        value=_json(raw,MAX_COUNT_BYTES)
        if self.binding.protocol=='openai-responses-v1':
            if set(value)!={'object','input_tokens'} or value['object']!='response.input_tokens':raise GatewayRejected()
            return _int(value['input_tokens'],self.price.max_input)
        if not {'count','tokens','max_model_len'}<=set(value) or set(value)-{'count','tokens','max_model_len','token_strs'} or value.get('token_strs') not in (None,[]):raise GatewayRejected()
        n=_int(value['count'],self.price.max_input)
        if type(value['tokens']) is not list or len(value['tokens'])!=n or any(type(t) is not int or not 0<=t<=2**31-1 for t in value['tokens']) or type(value['max_model_len']) is not int or value['max_model_len']<n+self.price.max_output:raise GatewayRejected()
        return n

    def _result(self,text,value,count,version=1):
        b=self.binding;p=self.price
        if value.get('model')!=b.served_model or type(value.get('usage')) is not dict:raise GatewayRejected()
        u=value['usage']
        if b.protocol=='openai-responses-v1':
            if value.get('object')!='response':raise GatewayRejected()
            i=_int(u.get('input_tokens'),p.max_input);o=_int(u.get('output_tokens'),p.max_output)
            if i!=count or _int(u.get('total_tokens'),65536)!=i+o:raise GatewayRejected()
            # Unexpected billed categories cannot settle as text-only cost.
            if set(u)-{'input_tokens','output_tokens','total_tokens','input_tokens_details','output_tokens_details'}:raise GatewayRejected()
            for key,known,limit in [('input_tokens_details','cached_tokens',i),('output_tokens_details','reasoning_tokens',o)]:
                if key in u:
                    d=u[key]
                    if type(d) is not dict or set(d)-{known} or _int(d.get(known),limit)>limit:raise GatewayRejected()
            if not isinstance(value.get('output'),list) or value.get('status')!='completed':return semantic.refusal('clarification','unrepresented_constraint'),i,o
            items=value['output']
            # Reasoning metadata is never forwarded; a tool or unexpected item
            # invalidates the extraction, even if a separate message looks good.
            if any(type(item) is not dict or item.get('type') not in ('message','reasoning') for item in items):return semantic.refusal('refusal','unsupported_math'),i,o
            msgs=[item for item in items if item['type']=='message']
            if len(msgs)!=1 or msgs[0].get('role')!='assistant' or msgs[0].get('status')!='completed':return semantic.refusal('clarification','unrepresented_constraint'),i,o
            parts=msgs[0].get('content')
            if type(parts) is not list or len(parts)!=1 or type(parts[0]) is not dict:return semantic.refusal('clarification','unrepresented_constraint'),i,o
            part=parts[0]
            if part.get('type')=='refusal':return semantic.refusal('refusal','unsupported_math'),i,o
            if part.get('type')!='output_text' or part.get('annotations',[])!=[]:return semantic.refusal('clarification','unrepresented_constraint'),i,o
            return _proposal(text,part.get('text'),version),i,o
        if value.get('object')!='chat.completion':raise GatewayRejected()
        i=_int(u.get('prompt_tokens'),p.max_input);o=_int(u.get('completion_tokens'),p.max_output)
        if i!=count or _int(u.get('total_tokens'),65536)!=i+o or set(u)-{'prompt_tokens','completion_tokens','total_tokens','prompt_tokens_details','completion_tokens_details'}:raise GatewayRejected()
        # No image/extra billed usage may disappear into a text-only receipt.
        for key,known,limit in [('prompt_tokens_details','cached_tokens',i),('completion_tokens_details','reasoning_tokens',o)]:
            if key in u and u[key] is not None:
                d=u[key]
                if type(d) is not dict or set(d)-{known} or _int(d.get(known),limit)>limit:raise GatewayRejected()
        choices=value.get('choices')
        if type(choices) is not list or len(choices)!=1 or type(choices[0]) is not dict:return semantic.refusal('clarification','unrepresented_constraint'),i,o
        c=choices[0];m=c.get('message')
        if type(m) is not dict or c.get('index')!=0 or m.get('role')!='assistant' or c.get('finish_reason')!='stop':return semantic.refusal('clarification','unrepresented_constraint'),i,o
        if m.get('refusal') or m.get('tool_calls') or m.get('function_call'):return semantic.refusal('refusal','unsupported_math'),i,o
        return _proposal(text,m.get('content'),version),i,o

    def interpret(self,body,current,cancelled):
        # One admitted call, no loop, retry, fallback, raw provider output or
        # destination selection. If transport fails after dispatch, P11 holds
        # the full reservation; only exact bounded usage settles.
        try:
            text,dispatch=self._verify(body);count_body,native=self._requests(text)
            _current(current,cancelled)
            counted=self._count(self.transport.count_input(self.binding.protocol,count_body))
            if counted<1:raise GatewayRejected()
            _current(current,cancelled)
            value=_json(self.transport.complete(self.binding.protocol,native),MAX_COMPLETE_BYTES)
            version=body['schema_version'];proposal,i,o=self._result(text,value,counted,version)
            hint=None
            if version==2:
                if type(proposal) is dict and proposal.get('schema_version')==2:
                    checked=semantic.validate_semantic_review_v2(text,proposal);hint=checked['unverified_hint'];proposal=checked['proposal']
                else:proposal=semantic.validate(text,proposal)
            # A trusted completed usage receipt remains settleable even if a
            # concurrent End/role loss has happened: P11 independently checks
            # current authority before exposing the eventual private result.
            return {'schema_version':version,'model_id':self.binding.model_id,'revision':self.binding.revision,'proposal':proposal,**({'unverified_hint':hint} if version==2 else {}),'accounting_usage':{'dispatch_id':dispatch,'price_version':self.price.price_version,'input_units':i,'output_units':o,'image_units':0}}
        except GatewayRejected:raise
        except Exception:raise GatewayRejected() from None
