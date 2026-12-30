"""P09 server-side native reader adapter, deliberately not configured/wired.

Production room authority must issue an exact source preview/consent lease.
No browser URL, key, provider choice, listener, startup activation, fallback,
model pull or secret discovery. Only trusted in-process synthetic transport
injection is exercised before independently reviewed live qualification.
"""
from __future__ import annotations
from dataclasses import dataclass,asdict
import hashlib,hmac,json,re,threading,time
from types import SimpleNamespace
from app.assistance.access import AccessIdentity,authorize_live_owner
from app.assistance import semantic_protocol as semantic
from app.assistance.native_question_gateway import NativeReaderBinding,NativeReadingGateway,GatewayRejected,MAX_COMPLETE_BYTES,MAX_COUNT_BYTES
from app.assistance.provider_config import ProviderDeclaration,_parse_endpoint
from app.assistance.provider_accounting import ProviderAccounting,ProviderBinding,MeteredPrice,AccountingDenied
from app.assistance.hosted_visual import PinnedHTTPSVisualTransport,HostedVisualError

class OperatorReaderRefused(Exception):
    def __init__(self):super().__init__('Qualified private reader unavailable; continue with the local or manual tools.')

def _pin(x,size):return type(x) is str and re.fullmatch(r'[a-f0-9]{'+str(size)+'}',x) is not None

def _digest(*parts):return hashlib.sha256(json.dumps(parts,ensure_ascii=True,separators=(',',':'),sort_keys=True).encode()).hexdigest()

def text_digest(text):
    if not semantic.valid_source(text):raise OperatorReaderRefused()
    return hashlib.sha256(text.encode('utf-8')).hexdigest()

@dataclass(frozen=True)
class SourceAuthority:
    """Server-derived fresh owner identity and exact preview scope, never wire."""
    owner:AccessIdentity
    tab_scope:str
    request_id:str
    input_revision:int
    profile_revision:str
    source_digest:str
    def __post_init__(self):
        if not isinstance(self.owner,AccessIdentity) or not _pin(self.tab_scope,64) or not _pin(self.request_id,32) or type(self.input_revision) is not int or not 1<=self.input_revision<=2**31-1 or not _pin(self.profile_revision,32) or not _pin(self.source_digest,64):raise OperatorReaderRefused()

@dataclass(frozen=True)
class CurrentTextPreview:
    """Exact tab-local preview record, from server private preview registry.
    This is not obtainable by accepting a browser-provided owner or raw URL.
    """
    tab_scope:str
    request_id:str
    input_revision:int
    profile_revision:str
    source_digest:str

class ServerTextAuthority:
    """Use from the production room API with its fresh DB/session and trusted
    private preview lookup. Every count/completion current() call reauthorizes
    the live owner via the existing authority and exact active preview record.
    No token/owner or raw preview goes to a provider. Not a new public route.
    Existing generic reader requests are not upgraded into these leases.
    """
    def __init__(self,session_factory,room_identifier,credential,preview_current):
        if not callable(session_factory) or not callable(preview_current):raise OperatorReaderRefused()
        self.session_factory,self.room_identifier,self.credential,self.preview_current=session_factory,room_identifier,credential,preview_current
    def current(self):
        try:
            with self.session_factory() as db:owner=authorize_live_owner(db,self.room_identifier,self.credential)
            preview=self.preview_current(owner)
            if type(preview) is not CurrentTextPreview:return None
            return SourceAuthority(owner,preview.tab_scope,preview.request_id,preview.input_revision,preview.profile_revision,preview.source_digest)
        except Exception:return None
    def issue(self,text,consent):
        snapshot=self.current()
        if snapshot is None:raise OperatorReaderRefused()
        return NativeSourceLease(snapshot,text,consent,self.current)


class NativeSourceLease:
    """One current teacher-confirmed text preview; sticky stale and one-shot.
    Current callback must re-authorize live owner in fresh DB session and
    read exact current tab/revision/source preview. No authority from browser.
    Only the digest and short-lived scope remain locally; text not persisted.
    """
    def __init__(self,snapshot:SourceAuthority,text,consent,current,*,clock=time.monotonic):
        try:
            if type(snapshot) is not SourceAuthority or consent is not True or not semantic.valid_source(text) or semantic.is_explicit_math(text) or semantic.locally_determined(text) or not hmac.compare_digest(text_digest(text),snapshot.source_digest) or current()!=snapshot:raise ValueError()
        except Exception:raise OperatorReaderRefused() from None
        self.snapshot=snapshot;self.clock=clock;self.expiry=clock()+300;self.lock=threading.Lock();self.started=False;self.revoked=False
    def cancel(self):
        with self.lock:self.revoked=True
    def current(self,current,cancelled):
        with self.lock:
            if self.revoked:return False
        try:ok=self.clock()<self.expiry and cancelled() is False and current()==self.snapshot
        except Exception:ok=False
        with self.lock:
            if not ok:self.revoked=True
            return ok and not self.revoked
    def claim(self,text,current,cancelled):
        if not hmac.compare_digest(text_digest(text),self.snapshot.source_digest) or not self.current(current,cancelled):raise OperatorReaderRefused()
        with self.lock:
            if self.started or self.revoked:raise OperatorReaderRefused()
            self.started=True

@dataclass(frozen=True)
class NativeQualification:
    """Independently reviewed operator record; source description, not approval.
    Caller must additionally enforce current owner-approved destination, input
    and spend at every transfer. No qualification record is created by code.
    """
    evidence_sha256:str
    immutable_runtime_verified:bool
    count_no_separate_charge_verified:bool
    count_schema_parity_verified:bool
    usage_and_fees_verified:bool
    retention_terms_reviewed:bool
    upstream_hard_cap_verified:bool
    operator_confirmed:bool
    def __post_init__(self):
        if not _pin(self.evidence_sha256,64) or any(getattr(self,k) is not True for k in ('immutable_runtime_verified','count_no_separate_charge_verified','count_schema_parity_verified','usage_and_fees_verified','retention_terms_reviewed','upstream_hard_cap_verified','operator_confirmed')):raise OperatorReaderRefused()

@dataclass(frozen=True)
class NativeOperatorPlan:
    binding:NativeReaderBinding
    count:ProviderDeclaration
    complete:ProviderDeclaration
    price:MeteredPrice
    enabled:bool=False
    qualification:NativeQualification|None=None
    def __post_init__(self):
        try:
            if type(self.binding) is not NativeReaderBinding or type(self.price) is not MeteredPrice or self.price.max_image or self.price.image_rate or type(self.enabled) is not bool or self.qualification is not None and type(self.qualification) is not NativeQualification:raise ValueError()
            a,b=self.count,self.complete
            if type(a) is not ProviderDeclaration or type(b) is not ProviderDeclaration or not a.operator_approved or not b.operator_approved or a.identity!=b.identity or a.identity.model_id!=self.binding.model_id or a.identity.revision!=self.binding.revision or a.identity.transport_id!=self.binding.protocol or a.pinned_addresses!=b.pinned_addresses or a.secret_ref!=b.secret_ref or not a.secret_ref:raise ValueError()
            uc,hc,pc,ic=_parse_endpoint(a.endpoint);uf,hf,pf,jf=_parse_endpoint(b.endpoint)
            if uc.scheme!='https' or uf.scheme!='https' or uc.netloc!=uf.netloc or hc!=hf or pc!=pf:raise ValueError()
            if self.binding.protocol=='openai-responses-v1':
                if a.mode!='hosted' or b.mode!='hosted' or hc!='api.openai.com' or pc not in (None,443) or uc.path!='/v1/responses/input_tokens' or uf.path!='/v1/responses':raise ValueError()
            elif self.binding.protocol=='vllm-chat-v1':
                # Separate operator-approved private TLS service, not another
                # user's browser localhost or an arbitrary public proxy.
                if a.mode!='local' or b.mode!='local' or hc in ('localhost','127.0.0.1','::1') or pc is None or uc.path!='/tokenize' or uf.path!='/v1/chat/completions':raise ValueError()
            else:raise ValueError()
            if self.enabled and self.qualification is None:raise ValueError()
        except Exception:raise OperatorReaderRefused() from None
    @property
    def binding_id(self):
        return _digest('operator-native-v1',asdict(self.binding),self.count.private_binding_id,self.complete.private_binding_id,self.price.model_dump(mode='json'),asdict(self.qualification) if self.qualification else None,self.enabled)
    def provider_binding(self):
        # Both paths use existing durable hosted-token ceilings; private vLLM
        # is not a free or unmetered fallback merely because it is self-hosted.
        return ProviderBinding('hosted',self.binding_id,self.binding.model_id,self.binding.revision,'word_problem',self.price)

class PinnedNativeTransport:
    """Real HTTP adapter implementation, no default construction/activation.
    Reuses the existing reviewed HTTPS pin/TLS/no-redirect/size guard. The
    narrower 64KiB transport bound can conservatively refuse a large vLLM
    token count. Duplicate JSON is rejected before any re-encoding.
    """
    def __init__(self,plan,credential,current,cancelled,*,http=None):
        if type(plan) is not NativeOperatorPlan or not plan.enabled or plan.qualification is None or type(credential) is not str or not 1<=len(credential)<=4096 or not credential.isascii() or any(ord(c)<=32 or ord(c)>=127 for c in credential) or current() is not True or cancelled():raise OperatorReaderRefused()
        self.plan,self.credential,self.current,self.cancelled=plan,credential,current,cancelled;self.http=http if http is not None else PinnedHTTPSVisualTransport();self.stage=0
    def close(self):
        self.credential='';self.http.close()
    def _send(self,protocol,body,kind):
        if protocol!=self.plan.binding.protocol or self.current() is not True or self.cancelled() or self.stage!=(0 if kind=='count' else 1):raise GatewayRejected()
        self.stage+=1  # before any potential post, no retry or alternate endpoint
        declaration=self.plan.count if kind=='count' else self.plan.complete
        try:
            reply=self.http.post(SimpleNamespace(declaration=declaration),body,self.credential,self.current,self.cancelled)
            raw=json.dumps(reply,ensure_ascii=True,separators=(',',':'),allow_nan=False).encode()
            if not 0<len(raw)<=(MAX_COUNT_BYTES if kind=='count' else MAX_COMPLETE_BYTES):raise ValueError()
            return raw
        except Exception:raise GatewayRejected() from None
    def count_input(self,protocol,body):return self._send(protocol,body,'count')
    def complete(self,protocol,body):return self._send(protocol,body,'complete')

class OperatorNativeAdapter:
    """Actual durable reservation/dispatch path around one native codec call.
    No listener or app startup registration. Future production API wiring must
    present a server-derived exact lease and current approved transfer callback.
    Mock injection is trusted tests only; no automatic live or fixture fallback.
    """
    def __init__(self,plan,accounting,secret_resolver,*,approved_transfer=None,fixture_transport=None):
        if type(plan) is not NativeOperatorPlan or not isinstance(accounting,ProviderAccounting) or not callable(secret_resolver):raise OperatorReaderRefused()
        if fixture_transport is not None and (plan.enabled or approved_transfer is not None or not callable(fixture_transport)):raise OperatorReaderRefused()
        self.plan,self.accounting,self.resolve=plan,accounting,secret_resolver;self.approved_transfer=approved_transfer;self.fixture_transport=fixture_transport
    def read(self,lease,text,current,cancelled):
        if type(lease) is not NativeSourceLease:raise OperatorReaderRefused()
        synthetic=self.fixture_transport is not None
        # No default / configured-but-unqualified activation.
        if not synthetic and (not self.plan.enabled or self.plan.qualification is None or not callable(self.approved_transfer)):raise OperatorReaderRefused()
        def guard():
            if not lease.current(current,cancelled):return False
            try:ok=synthetic or self.approved_transfer(lease.snapshot,self.plan.binding_id,self.plan.price.max_cost) is True
            except Exception:ok=False
            if not ok:lease.cancel()
            return ok
        if not guard():raise OperatorReaderRefused()
        lease.claim(text,current,cancelled);ticket=None;transport=None;settled=False
        try:
            if not guard():raise OperatorReaderRefused()
            ticket=self.accounting.reserve(lease.snapshot.owner,lease.snapshot.request_id,self.plan.provider_binding())
            if not guard():raise OperatorReaderRefused()
            credential=self.resolve(self.plan.complete.secret_ref)
            if type(credential) is not str or not 1<=len(credential)<=4096 or not credential.isascii() or any(ord(c)<=32 or ord(c)>=127 for c in credential):raise OperatorReaderRefused()
            transport=self.fixture_transport(self.plan,credential,guard,cancelled) if synthetic else PinnedNativeTransport(self.plan,credential,guard,cancelled)
            if synthetic and isinstance(transport,PinnedNativeTransport):raise OperatorReaderRefused()
            if not guard():raise OperatorReaderRefused()
            self.accounting.dispatch(ticket)  # before either count or completion
            if not guard():raise OperatorReaderRefused()
            b=self.plan.binding
            body={'schema_version':b.semantic_hint_version,'model_id':b.model_id,'revision':b.revision,'source':'word_problem','text':text,'task':'extract_single_math_problem_no_solve','accounting':ticket.metered_envelope(self.plan.price)}
            result=NativeReadingGateway(b,self.plan.price,transport).interpret(body,guard,cancelled)
            # Trusted exact metering may settle the old dispatch even on an
            # authority loss, but private result must never return to old tab.
            self.accounting.settle(ticket,result['accounting_usage']);settled=True
            if not guard():raise OperatorReaderRefused()
            return {'schema_version':b.semantic_hint_version,'proposal':result['proposal'],**({'unverified_hint':result['unverified_hint']} if b.semantic_hint_version==2 else {})}
        except Exception:raise OperatorReaderRefused() from None
        finally:
            if transport is not None and callable(getattr(transport,'close',None)):
                try:transport.close()
                except Exception:pass
            lease.cancel()
            if ticket is not None and not settled:
                try:self.accounting.abort(ticket)
                except AccountingDenied:raise OperatorReaderRefused() from None
