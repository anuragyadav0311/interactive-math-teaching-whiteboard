"""P09 specialist source-only boundary; no actual qualified billing ledger.

Mathpix standalone strokes/PNG and MyScript actual strokes are distinct from
LLM token metering. Dedicated request contract below is deliberately fixture-
only until independently reviewed actual invoice terms, an expressly installed durable ledger, exact vendor
revision/retention and actual invoice semantics exist. No route is enabled.
"""
from __future__ import annotations
from dataclasses import dataclass
from decimal import Decimal,InvalidOperation
import hashlib,hmac,http.client,json,re,socket,ssl,threading,time,ipaddress,math
from typing import Protocol
from app.assistance.handwriting_gateway import (HandwritingLease,HandwritingRejected,prepare_specialist_strokes,prepare_mathpix_crop,accept_specialist_reply)
from app.assistance.provider_config import ProviderDeclaration,_parse_endpoint
from app.assistance.hosted_visual import PinnedHTTPSVisualTransport,validate_crop
from app.assistance.ink_smooth import INK_MAX_STROKES,INK_MAX_STROKE_POINTS,INK_MAX_TOTAL_POINTS
from app.assistance.operator_native_reader import OperatorReaderRefused,_digest,_pin

_SPECIALIST_PATHS={'mathpix-strokes-v1':('api.mathpix.com','/v3/strokes'),'mathpix-image-v1':('api.mathpix.com','/v3/text'),'myscript-strokes-v1':('cloud.myscript.com','/api/v4.0/iink/recognize/')}
MAX_SPECIALIST_RESPONSE=64*1024
MAX_STROKES_BODY=512*1024
MAX_CROP_BODY=2*1024*1024

@dataclass(frozen=True)
class SpecialistRequestPrice:
    """Separate exact one-standalone-recognition contract, not token counts."""
    currency:str
    price_version:str
    maximum_micros:int
    operator_reviewed:bool
    def __post_init__(self):
        if type(self.currency) is not str or not re.fullmatch(r'[A-Z]{3}',self.currency) or type(self.price_version) is not str or not re.fullmatch(r'[A-Za-z0-9_.-]{1,96}',self.price_version) or type(self.maximum_micros) is not int or not 0<=self.maximum_micros<=10**12 or self.operator_reviewed is not True:raise OperatorReaderRefused()

@dataclass(frozen=True)
class SpecialistPlan:
    protocol:str
    declaration:ProviderDeclaration
    auth_secret_ref:str
    price:SpecialistRequestPrice
    enabled:bool=False
    def __post_init__(self):
        try:
            if self.protocol not in _SPECIALIST_PATHS or type(self.declaration) is not ProviderDeclaration or self.declaration.mode!='hosted' or not self.declaration.operator_approved or not self.declaration.secret_ref or type(self.auth_secret_ref) is not str or not re.fullmatch(r'[A-Z][A-Z0-9_]{0,63}',self.auth_secret_ref) or self.auth_secret_ref==self.declaration.secret_ref or type(self.price) is not SpecialistRequestPrice or self.enabled is not False:raise ValueError()
            u,host,port,_=_parse_endpoint(self.declaration.endpoint)
            if (host,u.path)!=_SPECIALIST_PATHS[self.protocol] or u.scheme!='https' or port not in (None,443) or self.declaration.identity.transport_id!=self.protocol:raise ValueError()
        except Exception:raise OperatorReaderRefused() from None
    @property
    def binding_id(self):return _digest('specialist-request-v1',self.protocol,self.declaration.private_binding_id,self.auth_secret_ref,self.price.currency,self.price.price_version,self.price.maximum_micros)

@dataclass(frozen=True)
class NormalizedScaleReceipt:
    """Review actual mm-per-unit AFTER existing aspect-fit normalization.
    No fabricated CSS DPI, pressure, timestamps or pen order. Reusing a scale
    for another selected geometry is forbidden by the stroke digest.
    """
    stroke_digest:str
    calibration_evidence_sha256:str
    normalized_mm_per_unit:str
    operator_confirmed:bool
    def scale(self,lease):
        try:
            if lease.stroke_digest!=self.stroke_digest or not _pin(self.stroke_digest,64) or not _pin(self.calibration_evidence_sha256,64) or self.operator_confirmed is not True or type(self.normalized_mm_per_unit) is not str or not re.fullmatch(r'(?:0|[1-9][0-9]?)(?:\.[0-9]{1,12})?',self.normalized_mm_per_unit):raise ValueError()
            value=Decimal(self.normalized_mm_per_unit)
            if not 0<value<=10:raise ValueError()
            return float(value)
        except (ValueError,InvalidOperation,TypeError):raise OperatorReaderRefused() from None

@dataclass(frozen=True)
class SpecialistTicket:
    dispatch_id:str
    binding_id:str
    price_version:str
    scope_key:str|None=None  # actual durable ticket binds exact owner/lifecycle scope

@dataclass(frozen=True)
class SpecialistUsage:
    dispatch_id:str
    price_version:str
    billed_requests:int
    charged_micros:int
    invoice_evidence_sha256:str
    def matches(self,ticket,plan):
        return type(self) is SpecialistUsage and _pin(self.dispatch_id,32) and self.dispatch_id==ticket.dispatch_id and self.price_version==ticket.price_version==plan.price.price_version and type(self.billed_requests) is int and self.billed_requests in (0,1) and type(self.charged_micros) is int and 0<=self.charged_micros<=plan.price.maximum_micros and (self.billed_requests==1 or self.charged_micros==0) and _pin(self.invoice_evidence_sha256,64)

class SpecialistMeteringBoundary(Protocol):
    """Future durable separate request-unit ledger. No token approximation.
    Reserve/dispatch CAS and lifetime replay before transport. Unknown charge
    retains whole maximum until reviewed reconciliation. Only a qualified
    trusted usage/invoice receipt settles; no provider model output authority.
    A separate SQL durable implementation exists; no actual runtime or provider qualification is installed by this source revision.
    """
    def reserve(self,owner,request_id,binding_id,price)->SpecialistTicket: ...
    def dispatch(self,ticket:SpecialistTicket): ...
    def settle(self,ticket:SpecialistTicket,usage:SpecialistUsage): ...
    def abort(self,ticket:SpecialistTicket): ...

@dataclass(frozen=True)
class SpecialistReply:
    raw:bytes
    usage:SpecialistUsage|None
    attested_revision:str|None=None


def _check_stroke_arrays(x,y):
    if type(x) is not list or type(y) is not list or not 1<=len(x)==len(y)<=INK_MAX_STROKES:raise OperatorReaderRefused()
    total=0
    for xs,ys in zip(x,y):
        if type(xs) is not list or type(ys) is not list or not 1<=len(xs)==len(ys)<=INK_MAX_STROKE_POINTS:raise OperatorReaderRefused()
        total+=len(xs)
        if total>INK_MAX_TOTAL_POINTS or any(type(v) is not int or not 0<=v<=1024 for v in (*xs,*ys)):raise OperatorReaderRefused()


def encode_specialist_request(protocol,payload,application_key,hmac_or_app_key):
    """Official fixed vendor authentication applied to exact serialized bytes.
    No credential appears in returned body, repository or browser. Source-only
    transport caller keeps headers local, passes exact bytes once. The second
    key is used for HMAC-SHA512 with concatenated keys for MyScript REST.
    """
    if protocol not in _SPECIALIST_PATHS or type(payload) is not dict:raise OperatorReaderRefused()
    for key in (application_key,hmac_or_app_key):
        if type(key) is not str or not 1<=len(key)<=4096 or not key.isascii() or any(ord(c)<=32 or ord(c)>=127 for c in key):raise OperatorReaderRefused()
    try:body=json.dumps(payload,ensure_ascii=True,separators=(',',':'),allow_nan=False).encode()
    except (ValueError,TypeError,RecursionError):raise OperatorReaderRefused() from None
    if not 0<len(body)<=(MAX_CROP_BODY if protocol=='mathpix-image-v1' else MAX_STROKES_BODY):raise OperatorReaderRefused()
    if protocol.startswith('mathpix'):
        if payload.get('metadata')!={'improve_mathpix':False} or payload.get('formats')!=['text','latex_styled'] or set(payload)!=({'src','formats','metadata'} if protocol=='mathpix-image-v1' else {'strokes','formats','metadata'}):raise OperatorReaderRefused()
        if protocol=='mathpix-image-v1':
            if type(payload['src']) is not str or not payload['src'].startswith('data:image/png;base64,'):raise OperatorReaderRefused()
            try:validate_crop(payload['src'][len('data:image/png;base64,'):])
            except Exception:raise OperatorReaderRefused() from None
        else:
            nested=payload['strokes']
            if type(nested) is not dict or set(nested)!={'strokes'} or type(nested['strokes']) is not dict or set(nested['strokes'])!={'x','y'}:raise OperatorReaderRefused()
            _check_stroke_arrays(nested['strokes']['x'],nested['strokes']['y'])
        headers={'app_id':application_key,'app_key':hmac_or_app_key,'Accept':'application/json'}
    else:
        if set(payload)!={'scaleX','scaleY','contentType','strokes'} or payload['contentType']!='Math' or type(payload['strokes']) is not list or any(type(stroke) is not dict or set(stroke)!={'x','y'} or type(stroke['x']) is not list or type(stroke['y']) is not list or not 1<=len(stroke['x'])==len(stroke['y']) for stroke in payload['strokes']):raise OperatorReaderRefused()
        if any(type(payload[k]) not in (int,float) or not math.isfinite(payload[k]) or not 0<payload[k]<=10 for k in ('scaleX','scaleY')):raise OperatorReaderRefused()
        _check_stroke_arrays([r['x'] for r in payload['strokes']],[r['y'] for r in payload['strokes']])
        signature=hmac.new((application_key+hmac_or_app_key).encode('ascii'),body,hashlib.sha512).hexdigest()
        headers={'applicationKey':application_key,'hmac':signature,'Accept':'application/x-latex,application/json'}
    return body,{**headers,'Content-Type':'application/json','Connection':'close'}


class PinnedSpecialistTransport:
    """Dormant HTTP wire implementation. No invocation/resolver is wired.
    The specialist adapter refuses this class until durable separate invoice
    metering and qualified actual revision are available. This class exposes
    only raw response, not imaginary billing usage or revision attestation.
    """
    def __init__(self,plan,*,resolver=None):
        if type(plan) is not SpecialistPlan:raise OperatorReaderRefused()
        self.plan=plan;self.resolver=resolver or PinnedHTTPSVisualTransport();self.sent=False
    def close(self):self.resolver.close()
    def post(self,payload,application_key,secondary,current,cancelled):
        # This dormant raw wire is deliberately not an alternative way to
        # invoke live work from the disabled specialist configuration.
        if not self.plan.enabled:raise OperatorReaderRefused()
        if self.sent or current() is not True or cancelled():raise OperatorReaderRefused()
        self.sent=True;body,headers=encode_specialist_request(self.plan.protocol,payload,application_key,secondary)
        declaration=self.plan.declaration;u,host,port,_=_parse_endpoint(declaration.endpoint);port=port or 443;end=time.monotonic()+18;raw=tls=conn=None
        def remaining():
            left=end-time.monotonic()
            if left<=0 or current() is not True or cancelled():raise OperatorReaderRefused()
            return left
        try:
            observed=declaration.validated_addresses(self.resolver.resolve(host,port,remaining()));ip=ipaddress.ip_address(observed[0]);remaining()
            raw=socket.socket(socket.AF_INET if ip.version==4 else socket.AF_INET6,socket.SOCK_STREAM);raw.settimeout(min(6,remaining()));raw.connect((str(ip),port) if ip.version==4 else (str(ip),port,0,0))
            if ipaddress.ip_address(raw.getpeername()[0])!=ip:raise OperatorReaderRefused()
            raw.settimeout(remaining());tls=ssl.create_default_context().wrap_socket(raw,server_hostname=host);tls.settimeout(remaining())
            conn=http.client.HTTPConnection(host,port,timeout=remaining());conn.sock=tls;conn.request('POST',u.path,body=body,headers={**headers,'Host':u.netloc});response=conn.getresponse()
            expected='application/json' if self.plan.protocol.startswith('mathpix') else 'application/x-latex'
            if response.status!=200 or response.getheader('Content-Type','').split(';',1)[0].strip().lower()!=expected or response.getheader('Content-Encoding','identity').lower()!='identity':raise OperatorReaderRefused()
            length=response.getheader('Content-Length')
            if length is not None and (not length.isascii() or not length.isdecimal() or len(length)>8 or int(length)>MAX_SPECIALIST_RESPONSE):raise OperatorReaderRefused()
            parts=[];total=0
            while True:
                tls.settimeout(remaining());chunk=response.read1(min(8192,MAX_SPECIALIST_RESPONSE+1-total))
                if not chunk:break
                parts.append(chunk);total+=len(chunk)
                if total>MAX_SPECIALIST_RESPONSE:raise OperatorReaderRefused()
            remaining();return b''.join(parts)
        except Exception:raise OperatorReaderRefused() from None
        finally:
            if conn:conn.close()
            if tls:tls.close()
            if raw:raw.close()

class SpecialistOperatorAdapter:
    """Trusted synthetic boundary exercising real lease/codecs/metering contract.
    An independently metered SQL ledger can be used with synthetic fixtures; no live provider billing or vendor version attestation is qualified. Default
    source module and no public route cannot call a provider. Fixture-only
    injection is never reachable from production settings or teacher requests.
    """
    def __init__(self,plan,ledger,secret_resolver,*,fixture_transport=None):
        if type(plan) is not SpecialistPlan or not callable(secret_resolver):raise OperatorReaderRefused()
        self.plan,self.ledger,self.resolve,self.fixture_transport=plan,ledger,secret_resolver,fixture_transport;self.lock=threading.Lock();self.requests=set()
    def read(self,lease,current,cancelled,*,scale_receipt=None):
        if type(lease) is not HandwritingLease or lease.protocol!=self.plan.protocol or lease.specialist_version!=self.plan.declaration.identity.revision or self.fixture_transport is None or isinstance(self.fixture_transport,PinnedSpecialistTransport) or not callable(getattr(self.fixture_transport,'post',None)):raise OperatorReaderRefused()
        # Current callback must return server-derived owner, tab, request,
        # profile revision, exact scene/selected refs OR reviewed crop.
        def scope():
            if cancelled() is not False:raise OperatorReaderRefused()
            snapshot=current()
            if type(snapshot) is not tuple or len(snapshot)!=6:raise OperatorReaderRefused()
            owner,tab,request,revision,source,refs=snapshot
            lease.source(owner,tab,request,revision,source,refs,None)
            return snapshot
        def guard():
            try:scope();return True
            except Exception:lease.cancel();return False
        ticket=None;settled=False
        try:
            if not guard():raise OperatorReaderRefused()
            with self.lock:
                if lease.request in self.requests or len(self.requests)>=512 or lease.dispatched or lease.consumed:raise OperatorReaderRefused()
                self.requests.add(lease.request)
            owner,tab,request,revision,source,refs=scope()
            if lease.protocol=='myscript-strokes-v1':
                if type(scale_receipt) is not NormalizedScaleReceipt:raise OperatorReaderRefused()
                scale=scale_receipt.scale(lease)
            else:
                if scale_receipt is not None:raise OperatorReaderRefused()
                scale=None
            payload=prepare_mathpix_crop(lease,owner,tab,request,revision,source) if lease.protocol=='mathpix-image-v1' else prepare_specialist_strokes(lease,owner,tab,request,revision,source,refs,scale_mm=scale)
            if not guard():raise OperatorReaderRefused()
            ticket=self.ledger.reserve(owner,request,self.plan.binding_id,self.plan.price)
            if type(ticket) is not SpecialistTicket or not _pin(ticket.dispatch_id,32) or ticket.binding_id!=self.plan.binding_id or ticket.price_version!=self.plan.price.price_version:raise OperatorReaderRefused()
            if not guard():raise OperatorReaderRefused()
            a=self.resolve(self.plan.declaration.secret_ref);b=self.resolve(self.plan.auth_secret_ref)
            # Validate schema/credentials before a possible dispatch, not a
            # second call. Trusted mock receives the same request bytes/headers.
            body,headers=encode_specialist_request(lease.protocol,payload,a,b)
            if not guard():raise OperatorReaderRefused()
            self.ledger.dispatch(ticket)
            if not guard():raise OperatorReaderRefused()
            reply=self.fixture_transport.post(self.plan,body,headers,guard,cancelled)
            if type(reply) is not SpecialistReply or type(reply.usage) is not SpecialistUsage or not reply.usage.matches(ticket,self.plan):raise OperatorReaderRefused()
            self.ledger.settle(ticket,reply.usage);settled=True
            owner,tab,request,revision,source,refs=scope()
            return accept_specialist_reply(lease,owner,tab,request,revision,source,refs,reply.raw,response_version=reply.attested_revision)
        except Exception:raise OperatorReaderRefused() from None
        finally:
            lease.cancel()
            if ticket is not None and not settled:
                try:self.ledger.abort(ticket)
                except Exception:raise OperatorReaderRefused() from None
