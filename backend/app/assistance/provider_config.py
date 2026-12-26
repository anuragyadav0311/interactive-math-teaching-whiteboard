"""Provider-neutral operator declarations, endpoint policy and OFFLINE mock binding.

This module never resolves DNS, connects to a socket, reads a credential, loads a
model or activates actual inference. A real transport must be separately approved
and enforce the exact validated destination at connection time; no host request
can change these server declarations. The existing synthetic S5 executor is the
only runnable adapter path here, via explicit in-process test injection.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import ipaddress
import json
import re
from typing import Annotated, Literal, Mapping
from urllib.parse import urlsplit

from pydantic import Field, StringConstraints, model_validator

from app.assistance.contracts import StrictModel, _pairs, _nonfinite
from app.assistance.language_models import (
    BoundSyntheticLanguageAdapter, LanguageModelIdentity, LanguageModelSelection,
    SyntheticLanguageTransport, bind_synthetic_transport,
)

MAX_PROVIDER_CONFIG_BYTES = 12_288
MAX_PINNED_ADDRESSES = 16
ProviderMode = Literal['hosted','local']
OperatorMode = Literal['disabled','hosted','local']
SecretReference = Annotated[str, StringConstraints(min_length=1,max_length=64,pattern=r'^[A-Z][A-Z0-9_]{0,63}$')]
EndpointURL = Annotated[str, StringConstraints(min_length=1,max_length=512)]
AddressText = Annotated[str, StringConstraints(min_length=1,max_length=64)]
_LOCAL_NETWORKS = tuple(ipaddress.ip_network(s) for s in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','fc00::/7'))
_LOOPBACK = frozenset({'127.0.0.1','::1'})
_TRANSLATION_NETWORKS = tuple(ipaddress.ip_network(s) for s in ('64:ff9b::/96','64:ff9b:1::/48','2002::/16','2001::/32'))
_SPECIAL_SUFFIXES = ('local','localhost','internal','onion','arpa','test','invalid','example')
_DNS_LABEL = re.compile(r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$')
_PATH_SEGMENT = re.compile(r'^[A-Za-z0-9_~.-]+$')


class ProviderConfigurationError(ValueError):
    def __init__(self):
        super().__init__('No approved language provider is connected.')


def _ip(text: str):
    if type(text) is not str or '%' in text:
        raise ValueError('Invalid endpoint address.')
    ip = ipaddress.ip_address(text)
    if str(ip) != text or getattr(ip,'ipv4_mapped',None) is not None:
        raise ValueError('Noncanonical endpoint address.')
    return ip


def _public(ip):
    return ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_unspecified or ip.is_loopback or ip.is_link_local) and getattr(ip,'sixtofour',None) is None and getattr(ip,'teredo',None) is None and not any(ip.version==n.version and ip in n for n in _TRANSLATION_NETWORKS)


def _private(ip):
    return any(ip.version == network.version and ip in network for network in _LOCAL_NETWORKS)


def _parse_endpoint(url: str):
    if not url.isascii() or any(ord(c)<=32 or ord(c)==127 for c in url) or any(c in url for c in ('\\','%','?','#','@')):
        raise ValueError('Invalid endpoint URL.')
    u=urlsplit(url)
    if u.scheme not in ('http','https') or not url.startswith(u.scheme+'://') or not u.hostname or u.username is not None or u.password is not None or u.query or u.fragment:
        raise ValueError('Invalid endpoint URL.')
    host=u.hostname;port=u.port
    if port is not None and not 1<=port<=65535:
        raise ValueError('Invalid endpoint port.')
    try:literal=_ip(host)
    except ValueError:
        literal=None
        labels=host.split('.')
        if len(labels)<2 or len(host)>253 or not all(_DNS_LABEL.fullmatch(label) for label in labels) or not labels[-1].isalpha():
            raise ValueError('Invalid endpoint host.')
    authority=f'[{host}]' if literal is not None and literal.version==6 else host
    if port is not None:authority+=f':{port}'
    if u.netloc!=authority:
        raise ValueError('Noncanonical endpoint authority.')
    if not u.path.startswith('/') or '//' in u.path:
        raise ValueError('A fixed endpoint path is required.')
    segments=u.path.strip('/').split('/') if u.path!='/' else []
    if any(s in ('.','..') or not _PATH_SEGMENT.fullmatch(s) for s in segments):
        raise ValueError('Invalid endpoint path.')
    return u,host,port,literal


class ProviderDeclaration(StrictModel):
    mode: ProviderMode
    identity: LanguageModelIdentity
    endpoint: EndpointURL
    pinned_addresses: Annotated[tuple[AddressText,...],Field(min_length=1,max_length=MAX_PINNED_ADDRESSES)]
    secret_ref: SecretReference | None = None
    operator_approved: bool = False

    @model_validator(mode='after')
    def validate_endpoint_policy(self):
        u,host,port,literal=_parse_endpoint(self.endpoint)
        ips=tuple(_ip(a) for a in self.pinned_addresses)
        if len(set(ips))!=len(ips):
            raise ValueError('Duplicate endpoint address.')
        if self.mode=='hosted':
            if u.scheme!='https' or literal is not None or host.split('.')[-1] in _SPECIAL_SUFFIXES or not self.secret_ref or not all(_public(ip) for ip in ips):
                raise ValueError('Hosted endpoints must use a pinned public HTTPS host and server credential reference.')
        elif host in _LOOPBACK:
            if literal is None or port is None or self.pinned_addresses!=(host,):
                raise ValueError('A local loopback endpoint requires its exact address and port.')
        else:
            # Private backend/container endpoints must be explicit, pinned,
            # authenticated TLS boundaries. No metadata/link-local/shared/
            # multicast/unspecified, DNS-to-public, or arbitrary browser URL.
            if u.scheme!='https' or port is None or not self.secret_ref or not all(_private(ip) for ip in ips):
                raise ValueError('Private local endpoints require pinned private HTTPS and a server credential reference.')
            if literal is not None and self.pinned_addresses!=(host,):
                raise ValueError('A literal endpoint must pin only itself.')
        return self

    def validated_addresses(self,observed: tuple[str,...]) -> tuple[str,...]:
        """Validate a future transport's DNS answer set without resolving it.

        The transport must use a returned address directly, verify TLS against
        the declared host, and refuse redirects; DO NOT resolve again implicitly.
        No adapter uses this to do any actual transport in this foundation.
        """
        try:
            checked=ProviderDeclaration.model_validate_json(self.model_dump_json(warnings="error"))
            if not checked.operator_approved or type(observed) is not tuple or not 0<len(observed)<=MAX_PINNED_ADDRESSES:
                raise ValueError()
            normalized=tuple(str(_ip(a)) for a in observed)
            if len(set(normalized))!=len(normalized) or not set(normalized).issubset(checked.pinned_addresses):
                raise ValueError()
            return normalized
        except Exception:
            raise ProviderConfigurationError() from None

    @property
    def private_binding_id(self) -> str:
        # Never published to client. Exact registry key includes mode, model,
        # revision, endpoint/address pins, secret-reference and approval state.
        value=ProviderDeclaration.model_validate_json(self.model_dump_json(warnings="error"))
        return hashlib.sha256(value.model_dump_json().encode()).hexdigest()


class ProviderConfiguration(StrictModel):
    mode: OperatorMode = 'disabled'
    declarations: Annotated[tuple[ProviderDeclaration,...],Field(max_length=2)] = ()

    @model_validator(mode='after')
    def validate_selection(self):
        choices={d.mode:d for d in self.declarations}
        if len(choices)!=len(self.declarations):
            raise ValueError('Duplicate provider mode.')
        if self.mode!='disabled' and (self.mode not in choices or not choices[self.mode].operator_approved):
            raise ValueError('Operator-selected provider must be explicitly approved.')
        return self

    def resolve(self) -> ProviderDeclaration:
        if self.mode!='disabled':
            match=next((d for d in self.declarations if d.mode==self.mode and d.operator_approved),None)
            if match is not None:return match
        raise ProviderConfigurationError()


def parse_provider_configuration(raw: bytes) -> ProviderConfiguration:
    try:
        if type(raw) is not bytes or not 0<len(raw)<=MAX_PROVIDER_CONFIG_BYTES:
            raise ValueError()
        json.loads(raw.decode('utf-8'),object_pairs_hook=_pairs,parse_constant=_nonfinite)
        return ProviderConfiguration.model_validate_json(raw)
    except Exception:
        # No invalid fields, endpoints, model names or secret refs in error/log.
        raise ProviderConfigurationError() from None


@dataclass(frozen=True)
class OperatorProviderState:
    configuration: ProviderConfiguration|None = None
    invalid: bool = False

    def redacted_status(self) -> dict|None:
        # Never claim connected from declarations. This status is read only, no
        # room-level config write and no disclosure of raw targets or refs.
        if self.invalid:
            return {'state':'not_connected','configuration':'invalid','operator_mode':'disabled','declared_modes':[],'approved_modes':[]}
        if self.configuration is None:return None
        active=self.configuration
        return {'state':'not_connected','configuration':'declared','operator_mode':active.mode,
                'declared_modes':sorted(d.mode for d in active.declarations),
                'approved_modes':sorted(d.mode for d in active.declarations if d.operator_approved)}


def operator_provider_state(raw: str|None) -> OperatorProviderState:
    """Startup-only operator JSON (strict size, no secret loading or activation)."""
    if raw is None or raw=='':return OperatorProviderState()
    try:
        if type(raw) is not str or len(raw)>MAX_PROVIDER_CONFIG_BYTES:raise ValueError()
        return OperatorProviderState(parse_provider_configuration(raw.encode('utf-8')))
    except Exception:
        return OperatorProviderState(invalid=True)


def bind_declared_mock(config: ProviderConfiguration,registry: Mapping[str,SyntheticLanguageTransport]) -> BoundSyntheticLanguageAdapter:
    """Explicit trusted offline mock only, using unchanged S5 executor guards.

    Registry key binds COMPLETE exact declaration, not merely model name or
    endpoint. Selection is server-owned; no dynamic import, discovery, fallback,
    alternate mode, secret resolution or actual transport. Production startup
    does not call this function and a declaration cannot activate S5.
    """
    try:
        if type(config) is not ProviderConfiguration or not isinstance(registry,Mapping) or not 0<len(registry)<=2:
            raise ProviderConfigurationError()
        cfg=parse_provider_configuration(config.model_dump_json(warnings="error").encode())
        declaration=cfg.resolve()
        transport=registry.get(declaration.private_binding_id)
        if transport is None:raise ProviderConfigurationError()
        identity=declaration.identity
        selection=LanguageModelSelection(enabled=True,selected=identity,allowlist=(identity,))
        return bind_synthetic_transport(selection,{identity.transport_id:transport})
    except Exception:
        raise ProviderConfigurationError() from None
