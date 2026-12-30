"""Default-off, authenticated native reader preview/approval transport.

The real API owns the current tab preview and an opaque, one-use approval.
No durable private source, automatic provider fallback, model discovery or
credential exposure. Installing a qualified runtime is deliberately a separate
operator decision; app startup never constructs one. Synthetic test injection
cannot activate the live sender.
"""
from __future__ import annotations
from dataclasses import dataclass,field
import hmac,threading,time
from uuid import uuid4
from app.assistance.access import AccessIdentity
from app.assistance.state import PrivateScope
from app.assistance import semantic_protocol as semantic
from app.assistance.hosted_visual import _json
from app.assistance.provider_accounting import ProviderAccounting
from app.assistance.operator_native_reader import (CurrentTextPreview,NativeOperatorPlan,NativeSourceLease,OperatorNativeAdapter,
    OperatorReaderRefused,ServerTextAuthority,_pin,text_digest)

MAX_OPERATOR_NATIVE_BODY=16384
MAX_OPERATOR_PREVIEWS=128
MAX_OPERATOR_PREVIEWS_PER_ROOM_OWNER=8
PREVIEW_TTL=180

def _same(a,b):
    return type(a) is str and type(b) is str and hmac.compare_digest(a,b)

def _fields(d,keys):
    if type(d) is not dict or set(d)!=set(keys):raise OperatorReaderRefused()

def _stamp(d):
    if not _pin(d.get('tab_scope'),64) or not _pin(d.get('request_id'),32) or type(d.get('input_revision')) is not int or not 1<=d['input_revision']<=2**31-1 or not _pin(d.get('binding_id'),64):raise OperatorReaderRefused()

def decode(action,raw):
    try:
        d=_json(raw)
        common=('tab_scope','request_id','input_revision','binding_id')
        if action=='preview':
            _fields(d,(*common,'text'));_stamp(d)
            if not semantic.valid_source(d['text']) or semantic.is_explicit_math(d['text']) or semantic.locally_determined(d['text']):raise OperatorReaderRefused()
        elif action=='approve':
            _fields(d,(*common,'preview_id','source_sha256','currency','maximum_micros','consent'));_stamp(d)
            if d['consent'] is not True:raise OperatorReaderRefused()
        elif action=='dispatch':
            _fields(d,(*common,'preview_id','source_sha256','currency','maximum_micros','approval_id','text'));_stamp(d)
            if not _pin(d['approval_id'],32) or not semantic.valid_source(d['text']):raise OperatorReaderRefused()
        elif action=='revoke':
            _fields(d,(*common,'preview_id'));_stamp(d)
        else:raise OperatorReaderRefused()
        if action!='preview' and not _pin(d['preview_id'],32):raise OperatorReaderRefused()
        if action in ('approve','dispatch') and (not _pin(d['source_sha256'],64) or type(d['currency']) is not str or type(d['maximum_micros']) is not int or not 0<=d['maximum_micros']<=10**12):raise OperatorReaderRefused()
        return d
    except Exception:raise OperatorReaderRefused() from None

@dataclass
class _Preview:
    scope:PrivateScope=field(repr=False)
    preview_id:str=field(repr=False)
    request_id:str=field(repr=False)
    input_revision:int
    binding_id:str
    profile_revision:str
    source_sha256:str=field(repr=False)
    maximum_micros:int
    currency:str
    deadline:float
    state:str='prepared'
    approval_id:str|None=field(default=None,repr=False)

class NativePreviewRegistry:
    """At most one current preview per authenticated tab/owner/lifecycle.
    Raw text, credentials and raw tab secrets are never retained. Volatile
    records are not durable authority, and durable reservation still protects
    request replay across tabs/process restarts.
    """
    def __init__(self,*,clock=time.monotonic):
        self.clock=clock;self.lock=threading.RLock();self.records={}
    def _expire(self):
        now=self.clock()
        for k,r in list(self.records.items()):
            if r.deadline<=now:self.records.pop(k,None)
        return now
    def prepare(self,access,d,plan):
        scope=PrivateScope.from_access(access,d['tab_scope'])
        source=text_digest(d['text'])
        if not _same(d['binding_id'],plan.binding_id):raise OperatorReaderRefused()
        with self.lock:
            now=self._expire();old=self.records.get(scope)
            if old is not None and (d['input_revision']<=old.input_revision or _same(old.request_id,d['request_id'])):raise OperatorReaderRefused()
            if old is None and (len(self.records)>=MAX_OPERATOR_PREVIEWS or sum(x.scope.access.user_id==access.user_id and x.scope.access.room_id==access.room_id for x in self.records.values())>=MAX_OPERATOR_PREVIEWS_PER_ROOM_OWNER):raise OperatorReaderRefused()
            record=_Preview(scope,uuid4().hex,d['request_id'],d['input_revision'],plan.binding_id,plan.binding_id[:32],source,plan.price.max_cost,plan.price.currency,now+PREVIEW_TTL)
            self.records[scope]=record
            return self.public(record)
    @staticmethod
    def public(r):
        return {'schema_version':1,'preview_id':r.preview_id,'request_id':r.request_id,'input_revision':r.input_revision,
                'binding_id':r.binding_id,'source_sha256':r.source_sha256,'currency':r.currency,'maximum_micros':r.maximum_micros}
    def _match(self,access,d,*,full=True):
        self._expire()
        r=self.records.get(PrivateScope.from_access(access,d['tab_scope']))
        if r is None or not all(_same(d[k],getattr(r,k)) for k in ('preview_id','request_id','binding_id')) or d['input_revision']!=r.input_revision:raise OperatorReaderRefused()
        if full and (not _same(d['source_sha256'],r.source_sha256) or d['currency']!=r.currency or d['maximum_micros']!=r.maximum_micros):raise OperatorReaderRefused()
        return r
    def approve(self,access,d):
        with self.lock:
            r=self._match(access,d)
            if r.state!='prepared' or d['consent'] is not True:raise OperatorReaderRefused()
            r.approval_id=uuid4().hex;r.state='approved'
            return {**self.public(r),'approval_id':r.approval_id}
    def claim(self,access,d):
        with self.lock:
            r=self._match(access,d)
            if r.state!='approved' or not _same(d['approval_id'],r.approval_id) or not _same(text_digest(d['text']),r.source_sha256):raise OperatorReaderRefused()
            r.state='dispatched';return r
    def revoke(self,access,d):
        with self.lock:
            r=self._match(access,d,full=False);r.state='retired';r.approval_id=None
    def ready(self,record):
        with self.lock:
            self._expire()
            if self.records.get(record.scope) is not record or record.state!='dispatched':raise OperatorReaderRefused()
            record.state='ready';record.approval_id=None
    def deliver(self,record,access,d):
        # Final response CAS, after fresh API authority check. A newer preview,
        # revoke, expiry or different tab after computation cannot release it.
        with self.lock:
            if self._match(access,d) is not record or record.state!='ready':raise OperatorReaderRefused()
            record.state='retired'
    def retire(self,record):
        with self.lock:
            if self.records.get(record.scope) is record:
                record.state='retired';record.approval_id=None
    def current(self,record,access,tab,active):
        if active() is not True:return None
        scope=PrivateScope.from_access(access,tab)
        with self.lock:
            self._expire()
            if scope!=record.scope or self.records.get(scope) is not record or record.state!='dispatched' or not _pin(record.approval_id,32):return None
            return CurrentTextPreview(tab,record.request_id,record.input_revision,record.profile_revision,record.source_sha256)
    def permitted(self,record,source,binding,maximum,tab,active):
        return (self.current(record,source.owner,tab,active) is not None and source.input_revision==record.input_revision and
                _same(source.request_id,record.request_id) and _same(source.profile_revision,record.profile_revision) and
                _same(source.source_digest,record.source_sha256) and _same(binding,record.binding_id) and maximum==record.maximum_micros)

class OperatorNativeApi:
    """Explicit operator-installed runtime; not instantiated at startup.
    Real path requires qualified immutable plan; synthetic transport permitted
    exclusively by in-process test injection with disabled plan, no approval
    callback bypass for a live transport.
    """
    def __init__(self,plan,accounting,secret_resolver,*,fixture_transport=None,registry=None):
        if type(plan) is not NativeOperatorPlan or not isinstance(accounting,ProviderAccounting) or not callable(secret_resolver):raise OperatorReaderRefused()
        self.synthetic=fixture_transport is not None
        if self.synthetic:
            if plan.enabled or not callable(fixture_transport):raise OperatorReaderRefused()
        elif not plan.enabled or plan.qualification is None:raise OperatorReaderRefused()
        self.plan,self.accounting,self.secret_resolver,self.fixture_transport=plan,accounting,secret_resolver,fixture_transport
        self.registry=registry if registry is not None else NativePreviewRegistry()
        if type(self.registry) is not NativePreviewRegistry:raise OperatorReaderRefused()
        self.body_slots=threading.BoundedSemaphore(4);self.dispatch_slots=threading.BoundedSemaphore(2)
    def descriptor(self):
        from urllib.parse import urlsplit
        u=urlsplit(self.plan.complete.endpoint)
        return {'schema_version':1,'binding_id':self.plan.binding_id,'destination_origin':u.scheme+'://'+u.netloc,
                'model_id':self.plan.binding.model_id,'model_revision':self.plan.binding.revision,'currency':self.plan.price.currency,
                'maximum_micros':self.plan.price.max_cost,'synthetic_fixture':self.synthetic,'source':'word_problem'}
    def prepare(self,access,d):
        # No DNS, credentials, actual provider or spend at preview. Refuse a
        # locally determined question even if someone bypasses the client.
        if not semantic.valid_source(d['text']) or semantic.is_explicit_math(d['text']) or semantic.locally_determined(d['text']):raise OperatorReaderRefused()
        return {**self.registry.prepare(access,d,self.plan),'destination':self.descriptor()}
    def approve(self,access,d):return self.registry.approve(access,d)
    def revoke(self,access,d):self.registry.revoke(access,d);return {'schema_version':1,'retired':True}
    def read(self,access,d,session_factory,room_identifier,credential,active,cancelled):
        if not self.dispatch_slots.acquire(blocking=False):raise OperatorReaderRefused()
        record=None;ready=False
        try:
            if active() is not True or cancelled() is not False:raise OperatorReaderRefused()
            record=self.registry.claim(access,d);tab=d['tab_scope']
            authority=ServerTextAuthority(session_factory,room_identifier,credential,lambda owner:self.registry.current(record,owner,tab,active))
            lease=authority.issue(d['text'],True)
            if lease.snapshot.owner!=access:raise OperatorReaderRefused()
            permit=lambda source,binding,maximum:self.registry.permitted(record,source,binding,maximum,tab,active)
            adapter=OperatorNativeAdapter(self.plan,self.accounting,self.secret_resolver,
                        approved_transfer=None if self.synthetic else permit,fixture_transport=self.fixture_transport)
            result=adapter.read(lease,d['text'],authority.current,cancelled)
            if authority.current()!=lease.snapshot or active() is not True or cancelled() is not False:raise OperatorReaderRefused()
            self.registry.ready(record);ready=True;return record,result
        finally:
            if record is not None and not ready:self.registry.retire(record)
            self.dispatch_slots.release()
