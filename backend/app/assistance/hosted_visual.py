"""Explicit approved hosted visual-reading profiles. The only live protocol is
a neutral fixed JSON adapter contract, not a vendor SDK or an arbitrary URL.
No profile or credential is supplied by the teacher. No implicit fallback."""
from __future__ import annotations

import base64
import binascii
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import http.client
import hashlib
import ipaddress
import json
import os
import re
import secrets
import socket
import ssl
import struct
import threading
import time
from typing import Annotated, Literal
import zlib

from pydantic import Field, StringConstraints, model_validator

from app.assistance.contracts import StrictModel, Text, _pairs, _nonfinite
from app.assistance import semantic_protocol as semantic
from app.assistance.visual_notation import valid_plain_visual_notation
from app.assistance.provider_config import ProviderDeclaration, _parse_endpoint
from app.assistance.provider_accounting import AccountingDenied, MeteredPrice, ProviderAccounting, ProviderBinding

MAX_HOSTED_CONFIG = 16_384
MAX_CROP = 1024 * 1024
MAX_HOSTED_BODY = 1_410_000
MAX_REPLY = 64 * 1024
IDENTITY = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_-]{0,31}$")]
PIN = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
SOURCE = Literal["image","ink"]
PROFILE_SOURCE = Literal["image","ink","word_problem"]
MAX_SEMANTIC_BODY = 12_288
NOTATION = re.compile(r"[A-Za-z0-9_.()+*/^=<> \t-]{1,512}")
LABEL = Annotated[str, StringConstraints(min_length=1,max_length=64,pattern=r"^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,63}$")]
MANUAL = {"schemaVersion":1,"disposition":"manual_required","notation":"","uncertain":[],
          "clarification":["The approved reader did not return one supported mathematical reading. Enter the notation manually."]}


class HostedVisualError(Exception):
    def __init__(self, code="unavailable"):
        self.code=code
        super().__init__("Approved hosted visual reading unavailable.")


def _json(raw):
    return json.loads(raw.decode("utf-8"),object_pairs_hook=_pairs,parse_constant=_nonfinite)


class HostedVisualProfile(StrictModel):
    id: IDENTITY
    label: LABEL
    protocol: Literal["inkplot-visual-v1","inkplot-reading-v1","inkplot-reading-v2"]
    declaration: ProviderDeclaration
    sources: Annotated[tuple[PROFILE_SOURCE,...],Field(min_length=1,max_length=3)]
    metering: MeteredPrice | None = None
    @model_validator(mode="after")
    def authorized_profile(self):
        if self.declaration.mode!="hosted" or not self.declaration.operator_approved or len(set(self.sources))!=len(self.sources) or "word_problem" in self.sources and self.protocol not in ("inkplot-reading-v1","inkplot-reading-v2") or self.protocol=="inkplot-reading-v2" and self.sources!=("word_problem",):
            raise ValueError("Approved hosted profile required.")
        if self.metering is not None and any(source in ('image','ink') for source in self.sources) and self.metering.max_image==0:
            raise ValueError("Visual source requires an approved image-unit bound.")
        return self

    def binding(self,source):
        identity=self.declaration.identity
        return ProviderBinding('hosted',hashlib.sha256(self.model_dump_json().encode()).hexdigest(),identity.model_id,identity.revision,source,self.metering)


class HostedVisualConfig(StrictModel):
    allowed_origins: Annotated[tuple[str,...],Field(min_length=1,max_length=4)]
    profiles: Annotated[tuple[HostedVisualProfile,...],Field(min_length=1,max_length=4)]
    @model_validator(mode="after")
    def exact_destinations(self):
        if len(set(self.allowed_origins))!=len(self.allowed_origins) or len({p.id for p in self.profiles})!=len(self.profiles):
            raise ValueError("Duplicate hosted profile or origin.")
        for origin in self.allowed_origins:
            parsed,host,port,literal=_parse_endpoint(origin+"/")
            if parsed.scheme!="https" or literal is not None or f"https://{parsed.netloc}"!=origin or port==443:
                raise ValueError("Exact HTTPS origin required.")
        for p in self.profiles:
            u,_,_,_=_parse_endpoint(p.declaration.endpoint)
            if f"https://{u.netloc}" not in self.allowed_origins:
                raise ValueError("Hosted endpoint origin not allowlisted.")
        return self


def parse_config(raw: str):
    try:
        if type(raw) is not str or not 0<len(raw.encode())<=MAX_HOSTED_CONFIG:
            raise ValueError()
        _json(raw.encode())
        return HostedVisualConfig.model_validate_json(raw)
    except Exception:
        raise HostedVisualError() from None


class HostedVisualRequest(StrictModel):
    schema_version: Literal[1]
    request_id: PIN
    profile_id: IDENTITY
    profile_revision: PIN
    source: SOURCE
    image_base64: Annotated[str,StringConstraints(min_length=60,max_length=4*((MAX_CROP+2)//3))]
    consent: Literal[True]


def parse_request(raw):
    try:
        value=_json(raw)
        if type(value.get("schema_version")) is not int or value.get("schema_version")!=1 or value.get("consent") is not True:
            raise ValueError()
        return HostedVisualRequest.model_validate(value)
    except Exception:
        raise HostedVisualError("invalid") from None


class HostedSemanticRequest(StrictModel):
    schema_version: Literal[1,2]
    request_id: PIN
    profile_id: IDENTITY
    profile_revision: PIN
    source: Literal["word_problem"]
    text: Text
    consent: Literal[True]

def parse_semantic_request(raw):
    try:
        value=_json(raw)
        if type(value.get("schema_version")) is not int or value.get("schema_version") not in (1,2) or value.get("consent") is not True:
            raise ValueError()
        result=HostedSemanticRequest.model_validate(value)
        if not semantic.valid_source(result.text) or semantic.is_explicit_math(result.text):raise ValueError()
        return result
    except Exception:
        raise HostedVisualError("invalid") from None

def reviewed_semantic(text,value):
    # Validate shared standalone structure, then independently apply the
    # pinned exact grammar and full-token grounding; never solve here.
    from app.assistance.language import LanguageInput,validate_proposal
    try:
        value=semantic.validate(text,value)
        if value["disposition"]!="proposed":return value
        g,v,d=value["goal"],value["variable"],value["domain"]
        variables=[v] if v else []
        domain={"kind":d} if d in {"reals","unspecified"} else (
            {"kind":"interval","variable":v,"lower":value["lower"],"upper":value["upper"],"lower_closed":value["include_lower"],"upper_closed":value["include_upper"]} if d=="interval" else
            {"kind":"halfline","variable":v,"bound":value["lower"] if d=="above" else value["upper"],"side":"lower" if d=="above" else "upper","closed":value["include_lower"] if d=="above" else value["include_upper"]})
        intents={"solve":"solving","solve_and_graph":"solving","simplify":"simplifying","evaluate":"evaluating","differentiate":"differentiating","critical_points":"analyzing","create_graph":"visualizing"}
        # Exact independently derived role spans already cover every
        # permitted source expression and stated constraint. Provider excerpts
        # were checked above; do not duplicate them into the bounded contract.
        spans=semantic.source_meaning(text)["spans"]
        candidate={"intent":intents[g],"reading":{"operation":g,"expressions":[value["formula"]],"variables":variables,"domain":domain,"assumptions":[],"units":[],"evaluation_point":{"variable":v,"value":value["point"]} if value["point"] else None,"uncertain_spans":[]},"source_spans":spans,"missing_details":[],"suggested_visuals":["graph_2d"] if g in {"solve_and_graph","create_graph"} else ["none"]}
        validate_proposal(json.dumps({"schema_version":1,"disposition":"proposed","candidates":[candidate],"missing_details":[]}).encode(),LanguageInput(problem=text,approved_assumptions=[]))
        return value
    except Exception:
        return semantic.refusal("clarification","unrepresented_constraint")


def reviewed_semantic_v2(text,value):
    result=semantic.semantic_review_v2(text,value)
    return checked_semantic_v2(text,result)


def checked_semantic_v2(text,result):
    # Receiving boundary repeats the exact hint proof. A V1-valid proposal is
    # subjected to the existing independent rich grounding as before.
    checked=semantic.validate_semantic_review_v2(text,result)
    checked['proposal']=reviewed_semantic(text,checked['proposal'])
    return checked


def validate_crop(encoded):
    """Pixel-critical PNG only; no metadata, animation or unbounded inflate."""
    try:
        data=base64.b64decode(encoded,validate=True)
        if not 45<=len(data)<=MAX_CROP or data[:8]!=b"\x89PNG\r\n\x1a\n" or base64.b64encode(data).decode()!=encoded:
            raise ValueError()
        pos,w,h,channels,ended,idats=8,0,0,0,False,[]
        while pos+12<=len(data):
            n=struct.unpack_from(">I",data,pos)[0]; kind=data[pos+4:pos+8];end=pos+12+n
            if end>len(data):raise ValueError()
            chunk=data[pos+8:end-4]
            if binascii.crc32(kind+chunk)&0xffffffff!=struct.unpack_from(">I",data,end-4)[0]:raise ValueError()
            if kind==b"IHDR" and pos==8 and n==13:
                w,h,depth,color,comp,filt,inter=struct.unpack(">IIBBBBB",chunk)
                if not 1<=w<=1024 or not 1<=h<=1024 or depth!=8 or color not in {2,6} or comp or filt or inter:raise ValueError()
                channels=3 if color==2 else 4
            elif kind==b"IDAT" and w and not ended:
                idats.append(chunk)
                if len(idats)>512:raise ValueError()
            elif kind==b"IEND" and not n and idats and end==len(data):ended=True
            else:raise ValueError()
            pos=end
        if not ended:raise ValueError()
        stride=w*channels+1; limit=h*stride
        decoder=zlib.decompressobj();pixels=decoder.decompress(b"".join(idats),limit+1)
        if len(pixels)!=limit or not decoder.eof or decoder.unused_data or decoder.unconsumed_tail or any(pixels[i]>4 for i in range(0,limit,stride)):raise ValueError()
    except Exception:
        raise HostedVisualError("invalid") from None


class PinnedHTTPSVisualTransport:
    """Resolve only the configured host, validate complete answers against its
    public address pins, connect directly to one numeric address, verify TLS
    hostname, and never redirect, retry, proxy, or log a provider packet."""
    def __init__(self):
        self.pool=ThreadPoolExecutor(max_workers=2,thread_name_prefix="inkplot-hosted-dns")
        self.slots=threading.BoundedSemaphore(2)
    def close(self):
        self.pool.shutdown(wait=False,cancel_futures=True)
    def resolve(self,host,port,timeout):
        if not self.slots.acquire(blocking=False):raise HostedVisualError("busy")
        try:future=self.pool.submit(socket.getaddrinfo,host,port,socket.AF_UNSPEC,socket.SOCK_STREAM)
        except Exception:
            self.slots.release();raise HostedVisualError() from None
        future.add_done_callback(lambda _:self.slots.release())
        try:
            values=future.result(timeout=min(3,timeout))
            return tuple(dict.fromkeys(str(ipaddress.ip_address(row[4][0])) for row in values))
        except Exception:
            future.cancel();raise HostedVisualError() from None
    def post(self,profile,payload,credential,current,cancelled):
        declaration=profile.declaration
        u,host,port,_=_parse_endpoint(declaration.endpoint)
        port=port or 443
        end=time.monotonic()+18
        tls=raw=connection=None
        def remaining():
            result=end-time.monotonic()
            if result<=0 or cancelled():raise HostedVisualError("cancelled")
            return result
        try:
            if not current():raise HostedVisualError("cancelled")
            observed=declaration.validated_addresses(self.resolve(host,port,remaining()))
            if not current():raise HostedVisualError("cancelled")
            ip=ipaddress.ip_address(observed[0])
            raw=socket.socket(socket.AF_INET if ip.version==4 else socket.AF_INET6,socket.SOCK_STREAM)
            raw.settimeout(min(6,remaining()))
            raw.connect((str(ip),port) if ip.version==4 else (str(ip),port,0,0))
            if ipaddress.ip_address(raw.getpeername()[0])!=ip:raise HostedVisualError()
            # Default trust and hostname validation; no unverified TLS options.
            context=ssl.create_default_context()
            raw.settimeout(min(6,remaining()))
            tls=context.wrap_socket(raw,server_hostname=host)
            if not current():raise HostedVisualError("cancelled")
            tls.settimeout(remaining())
            # Already connected and TLS-verified; HTTPConnection never resolves
            # or reconnects implicitly because an exact socket is installed.
            connection=http.client.HTTPConnection(host,port,timeout=remaining())
            connection.sock=tls
            data=json.dumps(payload,separators=(",",":")).encode()
            connection.request("POST",u.path,body=data,headers={"Host":u.netloc,"Authorization":"Bearer "+credential,
                "Content-Type":"application/json","Accept":"application/json","Connection":"close"})
            response=connection.getresponse()
            if response.status!=200 or response.getheader("Content-Type","").split(";",1)[0].strip().lower()!="application/json" or response.getheader("Content-Encoding","identity").lower()!="identity":
                raise HostedVisualError()
            length=response.getheader("Content-Length")
            if length is not None and (not length.isascii() or not length.isdecimal() or len(length)>8 or int(length)>MAX_REPLY):raise HostedVisualError()
            parts=[];total=0
            while True:
                tls.settimeout(remaining())
                block=response.read1(min(8192,MAX_REPLY+1-total))
                if not block:break
                total+=len(block)
                if total>MAX_REPLY:raise HostedVisualError()
                parts.append(block)
            if not current():raise HostedVisualError("cancelled")
            return _json(b"".join(parts))
        except HostedVisualError:
            raise
        except Exception:
            raise HostedVisualError() from None
        finally:
            if connection:connection.close()
            if tls:tls.close()
            if raw:raw.close()


def decode_proposal(value,identity):
    try:
        if not isinstance(value,dict) or set(value)!={"schema_version","model_id","revision","disposition","notation"} or type(value["schema_version"]) is not int or value["schema_version"]!=1 or value["model_id"]!=identity.model_id or value["revision"]!=identity.revision:
            raise ValueError()
        if value["disposition"]=="manual_required" and value["notation"]=="":
            return MANUAL.copy()
        notation=value["notation"]
        if value["disposition"]!="review_required" or type(notation) is not str or not NOTATION.fullmatch(notation) or not notation.strip() or notation.count("=")>1:
            raise ValueError()
        if not valid_plain_visual_notation(notation):return MANUAL.copy()
        return {"schemaVersion":1,"disposition":"review_required","notation":notation,"uncertain":[],"clarification":[]}
    except Exception:
        raise HostedVisualError() from None


class VisualAdmission:
    """Private bounded ephemeral rate ledger, never stores crop or credential."""
    def __init__(self):
        self.lock=threading.Lock();self.active=set();self.per_owner={};self.global_times=deque();self.global_hour=deque();self.seen={}
    def admit(self,access,request_id):
        key=access.user_id; now=time.monotonic()
        with self.lock:
            self.per_owner={k:q for k,q in self.per_owner.items() if q and now-q[-1]<60}
            self.seen={k:v for k,v in self.seen.items() if now-v<900}
            while self.global_times and now-self.global_times[0]>=60:self.global_times.popleft()
            while self.global_hour and now-self.global_hour[0]>=3600:self.global_hour.popleft()
            if key not in self.per_owner and len(self.per_owner)>=128:raise HostedVisualError("busy")
            q=self.per_owner.setdefault(key,deque())
            while q and now-q[0]>=60:q.popleft()
            marker=(key,request_id)
            if key in self.active or len(self.active)>=2 or len(q)>=2 or len(self.global_times)>=8 or len(self.global_hour)>=60 or marker in self.seen or len(self.seen)>=512:
                raise HostedVisualError("busy")
            self.active.add(key);q.append(now);self.global_times.append(now);self.global_hour.append(now);self.seen[marker]=now
        return key
    def release(self,key):
        with self.lock:self.active.discard(key)


class HostedVisualRuntime:
    """Real hosted routes need an exact metered profile and shared reservation.

    A separately supplied fake-only transport may run the historic synthetic
    contract tests; normal operator startup cannot select this test path.
    """
    def __init__(self,config,transport,secret_resolver,accounting:ProviderAccounting|None=None,*,fixture_only=False):
        if fixture_only and (isinstance(transport,PinnedHTTPSVisualTransport) or accounting is not None):raise ValueError("Synthetic fixture only.")
        self.config=config;self.transport=transport;self.secret_resolver=secret_resolver;self.accounting=accounting;self.fixture_only=fixture_only
        self.revisions={p.id:secrets.token_hex(16) for p in config.profiles}
        self.admission=VisualAdmission();self.body_slots=threading.BoundedSemaphore(4)
    def _qualified(self,p,source):return self.fixture_only or self.accounting is not None and self.accounting.qualifies(p.binding(source))
    def capabilities(self,flags):
        ready=self.fixture_only or self.accounting is not None and self.accounting.available()
        return [{"id":p.id,"label":p.label,"revision":self.revisions[p.id],
                 "sources":[s for s in p.sources if getattr(flags,s)],
                 "state":("configured" if ready else "unavailable") if all(self._qualified(p,s) for s in p.sources if getattr(flags,s)) else "unqualified",**({"semantic_hint_version":2} if p.protocol=="inkplot-reading-v2" and getattr(flags,"word_problem") else {})}
                for p in self.config.profiles if any(getattr(flags,s) for s in p.sources)]
    def close(self):
        self.transport.close()
    def recognize(self,access,payload,current,cancelled):
        profile=next((p for p in self.config.profiles if p.id==payload.profile_id and payload.source in p.sources),None)
        if profile is None or not current():raise HostedVisualError("invalid")
        if self.revisions[profile.id]!=payload.profile_revision:raise HostedVisualError("expired")
        if payload.consent is not True:raise HostedVisualError("invalid")
        is_text=isinstance(payload,HostedSemanticRequest)
        v2=is_text and payload.schema_version==2
        if is_text and v2!=(profile.protocol=="inkplot-reading-v2"):raise HostedVisualError("invalid")
        if is_text and (not semantic.valid_source(payload.text) or semantic.is_explicit_math(payload.text)):
            raise HostedVisualError("invalid")
        # Known local readings and known manual boundaries never reserve,
        # resolve a credential or dispatch a provider. Historic isolated
        # fixture-only wire contracts remain callable without real inference.
        if is_text and (v2 or not self.fixture_only) and semantic.locally_determined(payload.text):raise HostedVisualError("invalid")
        if not is_text:validate_crop(payload.image_base64)
        if not self._qualified(profile,payload.source):raise HostedVisualError("budget")
        key=self.admission.admit(access,payload.request_id)
        ticket=None;settled=False
        try:
            if not current() or cancelled():raise HostedVisualError("cancelled")
            if not self.fixture_only:
                ticket=self.accounting.reserve(access,payload.request_id,profile.binding(payload.source))
            if not current() or cancelled():raise HostedVisualError("cancelled")
            # Server credential resolution only after the durable maximum
            # reservation commits. No outside call on default/failed policy.
            credential=self.secret_resolver(profile.declaration.secret_ref)
            if not isinstance(credential,str) or not 1<=len(credential)<=4096 or not credential.isascii() or any(ord(c)<=32 or ord(c)>=127 for c in credential):
                raise HostedVisualError("credential")
            identity=profile.declaration.identity
            body={"schema_version":2 if v2 else 1,"model_id":identity.model_id,"revision":identity.revision,"source":payload.source}
            if is_text:body.update(text=payload.text,task="extract_single_math_problem_no_solve")
            else:body.update(image_base64=payload.image_base64,task="transcribe_one_mathematical_reading_no_solve")
            if not current() or cancelled():raise HostedVisualError("cancelled")
            if ticket is not None:
                body['accounting']=ticket.metered_envelope(profile.metering)
                self.accounting.dispatch(ticket)  # Commit single dispatch CAS BEFORE any possible POST.
            if not current() or cancelled():raise HostedVisualError("cancelled")
            result=self.transport.post(profile,body,credential,current,cancelled)
            usage=None
            if ticket is not None:
                if type(result) is not dict or 'accounting_usage' not in result:raise HostedVisualError('accounting')
                usage=result['accounting_usage'];result={k:v for k,v in result.items() if k!='accounting_usage'}
            if is_text:
                expected={"schema_version","model_id","revision","proposal"}|({"unverified_hint"} if v2 else set())
                if type(result) is not dict or set(result)!=expected or type(result["schema_version"]) is not int or result["schema_version"]!=(2 if v2 else 1) or result["model_id"]!=identity.model_id or result["revision"]!=identity.revision:raise HostedVisualError()
                if v2:
                    try:review=checked_semantic_v2(payload.text,{"schema_version":2,"proposal":result['proposal'],"unverified_hint":result['unverified_hint']})
                    except ValueError:raise HostedVisualError() from None
                    proposal=review['proposal'];hint=review['unverified_hint']
                else:proposal=reviewed_semantic(payload.text,result["proposal"])
            else:proposal=decode_proposal(result,identity)
            if ticket is not None:
                self.accounting.settle(ticket,usage);settled=True
            if not current() or cancelled():raise HostedVisualError("cancelled")
            return {"schema_version":2 if v2 else 1,"request_id":payload.request_id,"profile_id":profile.id,
                    "profile_revision":payload.profile_revision,"proposal":proposal,**({"unverified_hint":hint} if v2 else {})}
        except AccountingDenied as error:
            raise HostedVisualError('busy' if error.reason in ('busy','duplicate','capacity') else 'budget' if error.reason=='budget' else 'accounting') from None
        finally:
            try:
                if ticket is not None and not settled:self.accounting.abort(ticket)
            except AccountingDenied:raise HostedVisualError('accounting') from None
            finally:self.admission.release(key)


def operator_hosted_visual_runtime(raw,accounting=None):
    """No network or credential access at startup; default hosted unqualified."""
    if not raw:return None
    try:return HostedVisualRuntime(parse_config(raw),PinnedHTTPSVisualTransport(),lambda ref:os.getenv(ref),accounting)
    except Exception:return None
