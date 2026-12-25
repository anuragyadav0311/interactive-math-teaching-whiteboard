"""S5 server-side model selection and neutral synthetic transport boundary.

No actual provider integration, network, endpoint URL, keys, dynamic import,
model download or environment activation. A concrete production transport and
global budget/privacy gate are deliberately deferred. Only trusted test code
can supply an in-process synthetic transport registry in this release.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from typing import Annotated, Mapping, Protocol

from pydantic import Field, StringConstraints, ValidationError, model_validator

from app.assistance.contracts import StrictModel, _pairs, _nonfinite
from app.assistance.language import LanguageInput, ProposalPacket

MAX_CONFIG_BYTES = 8192
MAX_MODELS = 32
MAX_TRANSPORTS = 16

# Opaque model and revision labels, NOT URL/credential fields. This syntax is
# not proof of a vendor's immutable revision: a real adapter must separately
# demonstrate actual pinning to an approved provider/runtime artifact.
OpaqueLabel = Annotated[str, StringConstraints(min_length=1, max_length=96,
    pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$")]
TransportLabel = Annotated[str, StringConstraints(min_length=1, max_length=64,
    pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")]


def _check_label(value: str) -> None:
    if "://" in value or "//" in value or any(part in (".", "..") for part in value.split("/")):
        raise ValueError("Invalid model identity.")


class LanguageConfigurationError(ValueError):
    def __init__(self):
        # No raw config, unknown user-supplied labels or transport errors.
        super().__init__("No approved synthetic language model is available.")


class LanguageModelIdentity(StrictModel):
    transport_id: TransportLabel
    model_id: OpaqueLabel
    revision: OpaqueLabel

    @model_validator(mode="after")
    def _exact(self):
        for value in (self.model_id, self.revision):
            _check_label(value)
        if self.revision.lower().replace(":", "/").split("/")[-1] in {"latest", "default", "auto", "current", "stable", "main", "master"}:
            raise ValueError("A fixed revision is required.")
        return self

    def key(self) -> tuple[str, str, str]:
        return self.transport_id, self.model_id, self.revision

    @property
    def synthetic_receipt(self) -> str:
        # Only a labelled, trusted fingerprint reaches the teacher-private
        # provenance, not config strings, a credential or an actual model claim.
        return "synthetic-" + hashlib.sha256(self.model_dump_json().encode()).hexdigest()[:48]


class LanguageModelSelection(StrictModel):
    enabled: bool = False
    selected: LanguageModelIdentity | None = None
    # Immutable exact tuples, no wildcard and no provider-specific format.
    allowlist: Annotated[tuple[LanguageModelIdentity, ...], Field(max_length=MAX_MODELS)] = ()

    @model_validator(mode="after")
    def _unique(self):
        if len({item.key() for item in self.allowlist}) != len(self.allowlist):
            raise ValueError("Duplicate model identity.")
        return self

    def resolve(self) -> LanguageModelIdentity:
        if not self.enabled or self.selected is None or self.selected.key() not in {item.key() for item in self.allowlist}:
            raise LanguageConfigurationError()
        return self.selected


def parse_language_selection(raw: bytes) -> LanguageModelSelection:
    """Parse a bounded server-owned document; never load it from environment or requests.

    JSON has an array rather than a tuple; strict model_validate_json converts
    that representation into a frozen tuple. First check duplicate keys and
    nonfinite values; never expose the actual bad document/field/value.
    """
    try:
        if type(raw) is not bytes or not 0 < len(raw) <= MAX_CONFIG_BYTES:
            raise ValueError()
        json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs, parse_constant=_nonfinite)
        return LanguageModelSelection.model_validate_json(raw)
    except (ValueError, TypeError, UnicodeError, ValidationError, RecursionError):
        raise LanguageConfigurationError() from None


class SyntheticLanguageTransport(Protocol):
    """Server-injected offline test transport; no client/vendor dependency.

    A fixed approved identity and detached selected problem/assumptions only.
    No owner/room/tab/request ID, credentials, external links/fetch, tool
    inventory, or board access. Future separately reviewed actual transports
    can implement this neutral shape using their own server-specific setup;
    this contract does not provision one or enable actual calls.
    """
    def estimate_input_tokens(self, model: LanguageModelIdentity, source: LanguageInput) -> int: ...
    async def interpret(self, model: LanguageModelIdentity, source: LanguageInput) -> ProposalPacket: ...


@dataclass(frozen=True, init=False)
class BoundSyntheticLanguageAdapter:
    identity: LanguageModelIdentity
    _transport: SyntheticLanguageTransport

    def __init__(self, selection: LanguageModelSelection,
                 transports: Mapping[str, SyntheticLanguageTransport]):
        # There is no public bare-identity constructor that could accidentally
        # bypass approval. The exact selected triple is resolved even when
        # trusted test code creates a bound object directly.
        identity, transport = _resolve_synthetic_transport(selection, transports)
        object.__setattr__(self, "identity", identity)
        object.__setattr__(self, "_transport", transport)

    @property
    def revision(self) -> str:
        return self.identity.revision

    @property
    def provenance_revision(self) -> str:
        return self.identity.synthetic_receipt

    def estimate_input_tokens(self, source: LanguageInput) -> int:
        return self._transport.estimate_input_tokens(self.identity, source)

    async def interpret(self, source: LanguageInput) -> ProposalPacket:
        return await self._transport.interpret(self.identity, source)


def _resolve_synthetic_transport(selection: LanguageModelSelection,
                                 transports: Mapping[str, SyntheticLanguageTransport]) -> tuple[LanguageModelIdentity, SyntheticLanguageTransport]:
    """Resolve only explicit immutable server selection, no fallback/discovery.

    Only a trusted in-process registration is accepted, never an import path,
    URL or user-supplied adapter. Capture exact object at binding; later
    dictionary mutation cannot substitute a provider for an active executor.
    """
    try:
        if type(selection) is not LanguageModelSelection:
            raise LanguageConfigurationError()
        # Check detached validated identity rather than trusting unsafe object
        # construction. All nested structures are immutable frozen values.
        checked = LanguageModelSelection.model_validate_json(selection.model_dump_json())
        identity = checked.resolve()
        if not isinstance(transports, Mapping) or not 0 < len(transports) <= MAX_TRANSPORTS:
            raise LanguageConfigurationError()
        chosen = transports.get(identity.transport_id)
        if chosen is None or not callable(getattr(chosen, "estimate_input_tokens", None)) or not callable(getattr(chosen, "interpret", None)):
            raise LanguageConfigurationError()
        return identity, chosen
    except Exception:
        # A trusted registry implementation may throw; do not propagate raw
        # endpoint/provider/config information even on unexpected failure.
        raise LanguageConfigurationError() from None


def bind_synthetic_transport(selection: LanguageModelSelection,
                             transports: Mapping[str, SyntheticLanguageTransport]) -> BoundSyntheticLanguageAdapter:
    return BoundSyntheticLanguageAdapter(selection, transports)
