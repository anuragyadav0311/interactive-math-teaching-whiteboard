"""Bounded, process-private draft lifecycle; never a lesson or room broadcast.

S2/S3 admit only genuine bounded typed preparation or verification through the trusted
executor. Status and cancel only return actual admitted records. No durable
private storage or public board integration.
"""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import secrets
from threading import RLock
import time
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.assistance.access import AccessIdentity
from app.assistance.contracts import (
    ComputeRequest, DraftRef, DraftSnapshot, Failure, InterpretRequest, MAX_RESULT_BYTES,
    Outcome, OutcomeAdapter, Pending, RequestEnvelope, RecheckRequest, Retired, TrustedProvenance, VerifyRequest, PreviewRequest, ProposedReading, RevisionReview, PlacementPreviewRequest, PlacementRequest, PlacementDiscardRequest, PlacementReview, PlacementReceipt,
)
from app.assistance.flags import AssistanceFlags, load_assistance_flags

TTL_SECONDS = 15 * 60
CLEANUP_INTERVAL_SECONDS = 30
MAX_DRAFTS = 128
MAX_DRAFTS_PER_OWNER_ROOM = 8
# Terminal, redacted cancellation receipts still occupy a bounded idempotency
# ledger, but not an active draft slot. Never evict a live or unexpired
# cancelled request ID just to admit a replacement; that would permit replay.
RECEIPTS_PER_ACTIVE_SLOT = 4
MAX_RECEIPTS_PER_OWNER_ROOM = MAX_DRAFTS_PER_OWNER_ROOM * RECEIPTS_PER_ACTIVE_SLOT
MAX_PLACEMENT_TICKETS=128
MAX_PLACEMENT_PER_OWNER_ROOM=16
PLACEMENT_TTL_SECONDS=180
MAX_TIDY_RECORDS=128
MAX_TIDY_PER_OWNER_ROOM=16
TIDY_TTL_SECONDS=180


class AssistanceError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message


def unavailable() -> AssistanceError:
    return AssistanceError(503, "ASSISTANCE_UNAVAILABLE", "Math assistance is unavailable.")


def not_found() -> AssistanceError:
    return AssistanceError(404, "ASSISTANCE_NOT_FOUND", "Private draft not found or expired. Reopen the private workspace and start a new review.")


def conflict() -> AssistanceError:
    return AssistanceError(409, "ASSISTANCE_CONFLICT", "This request or draft revision is no longer current.")


def busy() -> AssistanceError:
    return AssistanceError(429, "ASSISTANCE_BUSY", "Private draft capacity reached. Cancel or try again later.")


@dataclass(frozen=True)
class PrivateScope:
    access: AccessIdentity
    tab_digest: bytes = field(repr=False)

    @classmethod
    def from_access(cls, access: AccessIdentity, tab_scope: str):
        # tab_scope is random, validated 256-bit material from in-memory tab
        # state, not a substitute for the normal authenticated owner check.
        return cls(access, hashlib.sha256(tab_scope.encode("ascii")).digest())

    def matches(self, other: PrivateScope | None) -> bool:
        return other is not None and self.access == other.access and hmac.compare_digest(self.tab_digest, other.tab_digest)


@dataclass
class _Record:
    scope: PrivateScope
    snapshot: DraftSnapshot
    fingerprint: bytes = field(repr=False)
    source_fingerprint: bytes = field(repr=False)
    deadline: float
    uses_hosted: bool
    uses_exact: bool
    uses_checked: bool
    uses_plot: bool = False
    parent_ref: DraftRef | None = None
    uses_recheck: bool = False
    intent_fingerprint: bytes = field(default=b"",repr=False)
    reading_fingerprint: bytes = field(default=b"",repr=False)
    plot_choice: str | None = None
    # A failed/interrupted graph check cannot permit an old answer or sibling
    # graph ticket. Only the exact successful recheck releases this authority.
    placement_blocked_by_graph: DraftRef | None = None


@dataclass(frozen=True)
class RecheckContext:
    previous: DraftSnapshot
    reading_changed: bool
    graph_authority: DraftSnapshot | None = None
    graph_choice: str | None = None


@dataclass
class _PlacementRecord:
    scope: PrivateScope
    request: PlacementPreviewRequest | None = field(repr=False)
    fingerprint: bytes = field(repr=False)
    review: PlacementReview | None = field(repr=False)
    base: str = field(repr=False)
    deadline: float
    confirmed_fingerprint: bytes | None = field(default=None,repr=False)
    receipt: PlacementReceipt | None = None
    discarded: bool = False


@dataclass
class _TidyRecord:
    scope: PrivateScope
    fingerprint: bytes = field(repr=False)
    deadline: float
    request: object | None = field(default=None,repr=False)
    review: dict | None = field(default=None,repr=False)
    base: str | None = field(default=None,repr=False)
    accepted: dict | None = field(default=None,repr=False)
    receipt: dict | None = None
    confirmed_fingerprint: bytes | None = field(default=None,repr=False)
    discarded: bool = False


class AssistanceStore:
    def __init__(self, *, clock=time.monotonic, utcnow=lambda: datetime.now(timezone.utc),
                 capacity=MAX_DRAFTS, flags=load_assistance_flags):
        if not 1 <= capacity <= MAX_DRAFTS:
            raise ValueError("Invalid draft capacity.")
        self._clock = clock
        self._utcnow = utcnow
        self._flags = flags
        self._capacity = capacity
        self._key = secrets.token_bytes(32)
        self._entries: dict[tuple[str,str,str], _Record] = {}
        self._placements: dict[tuple[str,str,str], _PlacementRecord] = {}
        self._tidy_records: dict[tuple[str,str,str], _TidyRecord] = {}
        self._lock = RLock()

    @property
    def count(self) -> int:
        with self._lock:
            return len(self._entries)

    @staticmethod
    def _id(scope: PrivateScope, request_id: str):
        return scope.access.user_id, scope.access.room_id, request_id

    @staticmethod
    def _allowed(flags: AssistanceFlags, source: str, uses_hosted: bool, uses_exact: bool = False, uses_checked: bool = False, uses_plot: bool = False, uses_recheck: bool = False) -> bool:
        return (flags.core and (not uses_hosted or flags.hosted) and (not uses_exact or flags.exact) and (not uses_checked or flags.checked) and
                (not uses_plot or flags.plot) and (not uses_recheck or flags.recheck) and
                (source != "image_crop" or flags.image) and (source != "ink" or flags.ink))

    def _cleanup_locked(self, flags: AssistanceFlags):
        now = self._clock()
        for key, record in list(self._entries.items()):
            if record.deadline <= now or not self._allowed(flags, record.snapshot.source_kind, record.uses_hosted, record.uses_exact, record.uses_checked, record.uses_plot, record.uses_recheck):
                del self._entries[key]
        # A preview is an explicit derivative of one still-current same-tab
        # reading or checked answer. Retire it if the parent is invalidated,
        # even if the preview's own expiry would otherwise be later.
        for key,record in list(self._entries.items()):
            if record.parent_ref is None:continue
            parent=self._entries.get(self._id(record.scope,record.parent_ref.request_id))
            if (parent is None or not parent.scope.matches(record.scope) or parent.snapshot.target()!=record.parent_ref or
                parent.snapshot.outcome.status not in ("reading_ready","exact_checked")):
                del self._entries[key]
        for key,record in list(self._tidy_records.items()):
            if not flags.tidy or record.deadline<=now:
                del self._tidy_records[key]
        for key,ticket in list(self._placements.items()):
            if not flags.place or ticket.deadline<=now:
                del self._placements[key]
            elif ticket.receipt is None and not ticket.discarded:
                parent=self._entries.get(self._id(ticket.scope,ticket.request.target.request_id))
                if parent is None or not parent.scope.matches(ticket.scope) or parent.snapshot.target()!=ticket.request.target or parent.snapshot.outcome.status not in ("exact_checked","plot_only"):
                    # Keep the bounded discarded id/ticket tombstone, but it
                    # cannot acquire a new payload or resurrect a stale draft.
                    ticket.discarded=True;ticket.request=None;ticket.review=None

    def cleanup(self):
        with self._lock:
            self._cleanup_locked(self._flags())

    def clear(self):
        with self._lock:
            self._entries.clear()
            self._placements.clear()
            self._tidy_records.clear()
            self._key = secrets.token_bytes(32)

    def retire_room(self, room_id: str):
        # Ordinary board path only invokes existing lifecycle boundaries.
        # Empty store means no scan, no DB/IO or other work.
        if not self._entries and not self._placements and not self._tidy_records:
            return
        with self._lock:
            for key in list(self._entries):
                if key[1] == room_id:
                    del self._entries[key]
            for key in list(self._placements):
                if key[1]==room_id:del self._placements[key]
            for key in list(self._tidy_records):
                if key[1]==room_id:del self._tidy_records[key]

    def retire_user(self, user_id: str):
        if not self._entries and not self._placements and not self._tidy_records:
            return
        with self._lock:
            for key in list(self._entries):
                if key[0] == user_id:
                    del self._entries[key]
            for key in list(self._placements):
                if key[0]==user_id:del self._placements[key]
            for key in list(self._tidy_records):
                if key[0]==user_id:del self._tidy_records[key]

    def retire_offline_ink(self,room_id:str,user_id:str):
        """Unconfirmed copy positions cannot survive loss of live authority.

        Keep bounded tombstones and already accepted idempotency receipts. A
        reconnect may inspect an accepted copy, never confirm an old draft.
        """
        if not self._tidy_records:return
        with self._lock:
            for key,entry in self._tidy_records.items():
                if key[:2]==(user_id,room_id) and entry.receipt is None:
                    entry.discarded=True;entry.request=None;entry.review=None;entry.base=None

    def _check_flags(self):
        flags = self._flags()
        self._cleanup_locked(flags)
        if not flags.core:
            raise unavailable()
        return flags

    def enforce_core(self):
        with self._lock:
            self._check_flags()

    def _mac(self, value):
        # Only process-ephemeral keyed digests; not raw prompts nor a retained
        # searchable bare content hash. No source/credential stored in record.
        content = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        return hmac.digest(self._key, content.encode("ascii"), "sha256")

    def _find_locked(self, scope: PrivateScope, target: DraftRef) -> _Record:
        record = self._entries.get(self._id(scope, target.request_id))
        if record is None or not record.scope.matches(scope) or record.snapshot.target() != target:
            raise not_found()
        return record

    @staticmethod
    def _copy(record: _Record) -> DraftSnapshot:
        return record.snapshot.model_copy(deep=True)

    @staticmethod
    def _retire(record: _Record, status: str):
        # A retired receipt carries only the immutable lineage and disposition;
        # remove teacher comments and all previous formula/answer content.
        review=record.snapshot.revision
        if review is not None:review=review.model_copy(update={"teacher_comment":None})
        record.snapshot = record.snapshot.model_copy(update={"outcome": Retired(status=status), "provenance": None,"revision":review})

    def begin(self, scope: PrivateScope, request: ComputeRequest, *, uses_hosted=False, uses_exact=False, uses_checked=False, uses_plot=False, admission_allowed=None, recheck_context: list[RecheckContext] | None = None) -> tuple[DraftSnapshot,bool]:
        """Reserve a real executor job; S2 calls only after normal owner checks.

        Only authorized internal callers. One pending item per owner/room,
        bounded completed/cancelled receipts, original TTL never renewed.
        """
        exact_recheck=uses_exact and isinstance(request,RecheckRequest)
        graph_recheck=exact_recheck and request.reason=="graph"
        if not isinstance(request, (InterpretRequest, VerifyRequest, RecheckRequest, PreviewRequest)) or (isinstance(request,PreviewRequest) or graph_recheck)!=uses_plot:
            raise unavailable()
        try:
            request = RequestEnvelope.validate_python(request.model_dump(mode="python", warnings=False))
        except ValidationError:
            raise AssistanceError(422, "ASSISTANCE_INVALID_REQUEST", "Invalid private assistance request.") from None
        if not PrivateScope.from_access(scope.access, request.tab_scope).matches(scope):
            raise not_found()
        with self._lock:
            flags = self._check_flags()
            if not self._allowed(flags, request.source.kind, uses_hosted, uses_exact, uses_checked, uses_plot, exact_recheck):
                raise unavailable()
            if (uses_hosted or request.source.kind in ("image_crop", "ink")) and request.source.origin not in ("synthetic","teacher_authored"):
                raise AssistanceError(403, "ASSISTANCE_SOURCE_DISALLOWED", "This source is not approved for private interpretation.")
            key = self._id(scope, request.request_id)
            if key in self._tidy_records:raise conflict()
            fingerprint = self._mac({"request": request.model_dump(mode="json", exclude={"tab_scope"}),
                                     "uses_hosted": uses_hosted,"uses_exact": uses_exact,"uses_checked":uses_checked,"uses_plot":uses_plot})
            source_fp = self._mac(request.source.model_dump(mode="json"))
            intent=request.model_dump(mode="json",include={"operation","variables","domain","assumptions","units","evaluation_point"})
            intent_fp=self._mac(intent)
            reading_fp=self._mac({"source":request.source.model_dump(mode="json",exclude={"source_version"}),"intent":intent,
                                  "complex":bool(exact_recheck and request.complex_requested)})
            old = self._entries.get(key)
            if old is not None:
                if not old.scope.matches(scope):
                    raise not_found()
                if not hmac.compare_digest(old.fingerprint, fingerprint):
                    raise conflict()
                return self._copy(old), False
            siblings = [r for k,r in self._entries.items() if k[:2] == key[:2]]
            active = sum(r.snapshot.outcome.status not in ("cancelled","stale") for r in self._entries.values())
            active_siblings = sum(r.snapshot.outcome.status not in ("cancelled","stale") for r in siblings)
            if (active >= self._capacity or active_siblings >= MAX_DRAFTS_PER_OWNER_ROOM
                    or len(self._entries) >= self._capacity * RECEIPTS_PER_ACTIVE_SLOT
                    or len(siblings) >= MAX_RECEIPTS_PER_OWNER_ROOM):
                raise busy()
            if any(r.snapshot.outcome.status == "pending" for r in siblings):
                raise busy()
            parent = None
            if isinstance(request, (VerifyRequest, RecheckRequest, PreviewRequest)):
                parent = self._find_locked(scope, request.target)
                previous = parent.snapshot
                if previous.outcome.status in ("pending", "cancelled", "stale"):
                    raise conflict()
                if request.input_revision < previous.input_revision:
                    raise conflict()
                if request.input_revision == previous.input_revision and not hmac.compare_digest(source_fp, parent.source_fingerprint):
                    raise conflict()
            context=None
            if exact_recheck:
                if parent is None or not parent.uses_exact or request.source.kind!="typed" or request.input_revision<=previous.input_revision:
                    raise conflict()
                if recheck_context is None:raise unavailable()
                if request.reason=="reading":
                    if request.source.source_version<=previous.source_version:raise conflict()
                    context=RecheckContext(self._copy(parent),not hmac.compare_digest(reading_fp,parent.reading_fingerprint))
                else:
                    if (not hmac.compare_digest(source_fp,parent.source_fingerprint) or not hmac.compare_digest(intent_fp,parent.intent_fingerprint)):
                        raise conflict()
                    if request.reason=="calculation":
                        if request.operation=="create_graph" or previous.outcome.status not in ("exact_checked","numerical_estimate","unsupported","unresolved","conflicting_checks"):
                            raise conflict()
                        context=RecheckContext(self._copy(parent),False)
                    else:
                        if not parent.uses_plot or previous.outcome.status!="plot_only" or parent.parent_ref is None or parent.plot_choice is None:raise conflict()
                        authority=self._find_locked(scope,parent.parent_ref)
                        if authority.placement_blocked_by_graph is not None:raise conflict()
                        if authority.snapshot.outcome.status!=("reading_ready" if request.operation=="create_graph" else "exact_checked"):
                            raise conflict()
                        context=RecheckContext(self._copy(parent),False,self._copy(authority),parent.plot_choice)
            elif uses_plot:
                if not isinstance(request,PreviewRequest) or parent is None or request.source.kind!="typed" or not parent.uses_exact or parent.placement_blocked_by_graph is not None:
                    raise conflict()
                expected=ProposedReading(operation=request.operation,variables=request.variables,domain=request.domain,
                    assumptions=request.assumptions,units=request.units,evaluation_point=request.evaluation_point,
                    expressions=[request.source.text],uncertain_spans=[])
                required_status="reading_ready" if request.operation=="create_graph" else "exact_checked"
                if (previous.outcome.status!=required_status or previous.outcome.reading!=expected or
                    request.confirmed_reading!=expected or previous.input_revision!=request.input_revision or
                    not hmac.compare_digest(source_fp,parent.source_fingerprint) or
                    (required_status=="exact_checked" and not parent.uses_checked)):
                    raise conflict()
            elif uses_checked:
                # S3 verifies only the explicitly confirmed typed reading that
                # this owner actually received. Changed source, intent, domain,
                # units or revision requires a new interpretation; no hidden
                # model verification or source substitution.
                if not isinstance(request,VerifyRequest) or parent is None or previous.outcome.status!="reading_ready" or request.source.kind!="typed":
                    raise conflict()
                expected=ProposedReading(operation=request.operation,variables=request.variables,domain=request.domain,
                    assumptions=request.assumptions,units=request.units,evaluation_point=request.evaluation_point,
                    expressions=[request.source.text],uncertain_spans=[])
                if (previous.outcome.reading!=expected or request.confirmed_reading!=expected or
                    previous.input_revision!=request.input_revision or not hmac.compare_digest(source_fp,parent.source_fingerprint)):
                    raise conflict()
                if not parent.uses_exact:
                    raise conflict()
            if admission_allowed is not None and not admission_allowed():
                # Queue full must leave the previously accepted reading intact.
                raise busy()
            created_at = self._utcnow()
            deadline = self._clock()+TTL_SECONDS
            expires_at = created_at+timedelta(seconds=TTL_SECONDS)
            inherited=parent.snapshot.revision if parent is not None and not exact_recheck else None
            if parent is not None and (uses_plot or exact_recheck or inherited is not None):
                # Never give a dependent preview a later client-visible or
                # monotonic expiry than the reading/answer that authorized it.
                deadline=min(deadline,parent.deadline)
                expires_at=min(expires_at,parent.snapshot.expires_at)
                if deadline<=self._clock() or expires_at<=created_at:raise conflict()
            review=inherited
            if exact_recheck:
                review=RevisionReview(previous=request.target,reason=request.reason,disposition="pending",method="none",detail="awaiting_check",teacher_comment=request.teacher_comment)
            snap = DraftSnapshot(schema_version=1, request_id=request.request_id, job_id=uuid4().hex,
                                 input_revision=request.input_revision, source_kind=request.source.kind,
                                 source_version=request.source.source_version, operation=request.operation,
                                 created_at=created_at, expires_at=expires_at,
                                 outcome=Pending(status="pending"),revision=review)
            if context is not None:recheck_context.append(context)
            if graph_recheck:
                # Retain the authority for the independent graph worker only,
                # fence all public effects through the exact same checked parent.
                graph_authority=self._find_locked(scope,parent.parent_ref)
                graph_authority.placement_blocked_by_graph=snap.target()
            if parent is not None and (not uses_plot or exact_recheck):
                if exact_recheck and request.reason=="reading" and parent.parent_ref is not None:
                    # A corrected graph reading also invalidates the original
                    # same-tab checked answer/reading that authorized it.
                    self._retire(self._find_locked(scope,parent.parent_ref),"stale")
                self._retire(parent, "stale")
            # A graph preview never erases a valid checked answer. Cancelling
            # or invalidating that answer does retire its dependent previews.
            r = _Record(scope, snap, fingerprint, source_fp, deadline, uses_hosted, uses_exact,
                        uses_checked, uses_plot, parent.parent_ref if graph_recheck else request.target if uses_plot else None,
                        exact_recheck or inherited is not None,intent_fp,reading_fp,context.graph_choice if graph_recheck else request.choice if isinstance(request,PreviewRequest) else None)
            self._entries[key] = r
            return self._copy(r), True

    def _placement_authority_locked(self,scope,request):
        flags=self._check_flags()
        if not flags.place:raise unavailable()
        parent=self._find_locked(scope,request.target)
        snapshot=parent.snapshot;outcome=snapshot.outcome
        graph=request.projection.kind=="graph"
        if parent.placement_blocked_by_graph is not None:raise conflict()
        if graph and parent.parent_ref is not None and self._find_locked(scope,parent.parent_ref).placement_blocked_by_graph is not None:raise conflict()
        if (not parent.uses_exact or snapshot.source_kind!="typed" or snapshot.source_version!=request.source_version or
            graph and (not flags.plot or not parent.uses_plot or outcome.status!="plot_only") or
            not graph and (not flags.checked or not parent.uses_checked or outcome.status!="exact_checked") or
            snapshot.revision is not None and snapshot.revision.disposition in ("ambiguous","disagreement","pending")):
            raise conflict()
        reading=outcome.reading
        if len(reading.expressions)!=1 or reading.uncertain_spans or not hmac.compare_digest(hashlib.sha256(reading.expressions[0].encode("utf-8")).hexdigest(),request.source_digest):raise conflict()
        return parent

    def preview_placement(self,scope:PrivateScope,request:PlacementPreviewRequest,build):
        """Only an explicit approved public preview; no mutation or await here."""
        if not PrivateScope.from_access(scope.access,request.tab_scope).matches(scope):raise not_found()
        with self._lock:
            parent=self._placement_authority_locked(scope,request)
            key=self._id(scope,request.request_id)
            if key in self._entries or key in self._tidy_records:raise conflict()
            fingerprint=self._mac(request.model_dump(mode="json",exclude={"tab_scope"}))
            old=self._placements.get(key)
            if old is not None:
                if not old.scope.matches(scope):raise not_found()
                if old.discarded or not hmac.compare_digest(old.fingerprint,fingerprint):raise conflict()
                return old.review.model_copy(deep=True)
            siblings=[r for k,r in self._placements.items() if k[:2]==key[:2]]
            if len(self._placements)>=MAX_PLACEMENT_TICKETS or len(siblings)>=MAX_PLACEMENT_PER_OWNER_ROOM:raise busy()
            if any(r.scope.matches(scope) and r.receipt is not None and r.receipt.status!="discarded" and r.request.target==request.target and r.request.projection==request.projection for r in siblings):raise conflict()
            now=self._utcnow();expiry=min(parent.snapshot.expires_at,now+timedelta(seconds=PLACEMENT_TTL_SECONDS));deadline=min(parent.deadline,self._clock()+PLACEMENT_TTL_SECONDS)
            if expiry<=now or deadline<=self._clock():raise conflict()
            review,base=build(self._copy(parent),expiry)
            if len(review.model_dump_json().encode("utf-8"))>MAX_RESULT_BYTES:raise AssistanceError(413,"ASSISTANCE_PROJECTION_TOO_LARGE","Select fewer complete steps or claims; nothing was published.")
            self._placements[key]=_PlacementRecord(scope,request.model_copy(deep=True),fingerprint,review.model_copy(deep=True),base,deadline)
            return review.model_copy(deep=True)

    def confirm_placement(self,scope:PrivateScope,request:PlacementRequest,apply,current_receipt):
        """Verify exact live target/ticket, then perform one bounded synchronous
        ordinary room mutation. The callback never awaits or starts a save.
        Record the accepted receipt before any network broadcast can yield.
        """
        if not PrivateScope.from_access(scope.access,request.tab_scope).matches(scope):raise not_found()
        with self._lock:
            if not self._check_flags().place:raise unavailable()
            key=self._id(scope,request.request_id);entry=self._placements.get(key)
            if entry is None or not entry.scope.matches(scope):raise not_found()
            if entry.discarded or entry.review.ticket_id!=request.ticket_id or not hmac.compare_digest(entry.review.public_digest,request.public_digest or "") or request.target!=entry.request.target or request.projection!=entry.request.projection:raise conflict()
            fingerprint=self._mac(request.model_dump(mode="json",exclude={"tab_scope"}))
            if entry.receipt is not None:
                if entry.confirmed_fingerprint is None or not hmac.compare_digest(entry.confirmed_fingerprint,fingerprint):raise conflict()
                return current_receipt(entry.review,entry.receipt),None
            parent=self._placement_authority_locked(scope,entry.request)
            if any(other is not entry and other.scope.matches(scope) and other.receipt is not None and not other.discarded and other.request.target==entry.request.target and other.request.projection==entry.request.projection for other in self._placements.values()):raise conflict()
            receipt,event=apply(self._copy(parent),entry.request,entry.review,entry.base)
            entry.receipt=receipt.model_copy(deep=True);entry.confirmed_fingerprint=fingerprint
            return receipt,event

    def discard_placement(self,scope:PrivateScope,request:PlacementDiscardRequest):
        if not PrivateScope.from_access(scope.access,request.tab_scope).matches(scope):raise not_found()
        with self._lock:
            if not self._check_flags().place:raise unavailable()
            entry=self._placements.get(self._id(scope,request.request_id))
            if entry is None or not entry.scope.matches(scope):raise not_found()
            if entry.discarded or request.ticket_id!=entry.review.ticket_id or request.target!=entry.request.target or entry.receipt is not None:raise conflict()
            receipt=PlacementReceipt(request_id=entry.review.request_id,ticket_id=entry.review.ticket_id,operation_id=entry.review.operation_id,status="discarded",object_ids=[],layer=entry.review.items[0].kind,accepted_revision=0)
            entry.discarded=True;entry.request=None;entry.review=None
            return receipt

    def ink_tidy(self,scope:PrivateScope,request,operations):
        """Only explicit, bounded tidy reviews/receipts. Authority is freshly
        checked by caller; mutation callback is synchronous and uses the
        ordinary board path. No raw source image or durable private store."""
        if not PrivateScope.from_access(scope.access,request.tab_scope).matches(scope):raise not_found()
        with self._lock:
            if not self._check_flags().tidy:raise unavailable()
            key=self._id(scope,request.request_id)
            if key in self._entries or key in self._placements:raise conflict()
            entry=self._tidy_records.get(key)
            fingerprint=self._mac(request.model_dump(mode="json",exclude={"tab_scope"}))
            if entry is not None and not entry.scope.matches(scope):raise not_found()
            if request.kind in ("smooth_preview","convert_preview"):
                if entry is not None:
                    if entry.discarded or not hmac.compare_digest(entry.fingerprint,fingerprint):raise conflict()
                    if entry.review is not None and entry.receipt is None:
                        try:operations.review_current(entry.request,entry.base)
                        except AssistanceError:
                            entry.request=None;entry.review=None;entry.base=None;entry.discarded=True
                            raise
                        return dict(entry.review),None
                    raise conflict()
                if len(self._tidy_records)>=MAX_TIDY_RECORDS or sum(k[:2]==key[:2] for k in self._tidy_records)>=MAX_TIDY_PER_OWNER_ROOM:raise busy()
                deadline=self._clock()+TIDY_TTL_SECONDS;expiry=self._utcnow()+timedelta(seconds=TIDY_TTL_SECONDS)
                review,base=operations.smooth_preview(request,expiry) if request.kind=="smooth_preview" else operations.preview(request,expiry)
                if len(json.dumps(review,ensure_ascii=False).encode("utf-8"))>MAX_RESULT_BYTES:
                    raise AssistanceError(413,"ASSISTANCE_PROJECTION_TOO_LARGE","The reviewed copy is too large.")
                self._tidy_records[key]=_TidyRecord(scope,fingerprint,deadline,request=request,review=review,base=base)
                return dict(review),None
            if entry is None:raise not_found()
            if entry.discarded:raise conflict()
            if entry.receipt is not None:
                if request.kind not in ("convert_apply","smooth_copy_apply") or entry.confirmed_fingerprint is None or not hmac.compare_digest(entry.confirmed_fingerprint,fingerprint):raise conflict()
                return operations.current(entry.receipt,entry.accepted),None
            if entry.review is None or entry.request is None or request.ticket_id!=entry.review["ticket_id"]:raise conflict()
            if request.kind=="discard":
                result={"kind":"discarded","request_id":request.request_id,"ticket_id":request.ticket_id}
                entry.request=None;entry.review=None;entry.base=None;entry.discarded=True
                return result,None
            expected="smooth_copy_apply" if entry.request.kind=="smooth_preview" else "convert_apply"
            if request.kind!=expected or not hmac.compare_digest(request.public_digest,entry.review["public_digest"]):raise conflict()
            try:receipt,event,accepted=(operations.smooth_copy(entry.request,entry.review,entry.base) if expected=="smooth_copy_apply" else operations.convert(entry.request,entry.review,entry.base))
            except AssistanceError:
                # The exact source/base/authority is no longer current. Do
                # not let an Undo or reconnect resurrect a rejected review.
                entry.request=None;entry.review=None;entry.base=None;entry.discarded=True
                raise
            entry.request=None;entry.review=None;entry.base=None;entry.accepted=accepted;entry.receipt=dict(receipt);entry.confirmed_fingerprint=fingerprint
            return receipt,event

    def status(self, scope: PrivateScope, target: DraftRef) -> DraftSnapshot:
        with self._lock:
            self._check_flags()
            return self._copy(self._find_locked(scope, target))

    def cancel(self, scope: PrivateScope, target: DraftRef) -> DraftSnapshot:
        with self._lock:
            self._check_flags()
            record = self._find_locked(scope, target)
            self._retire(record, "cancelled")
            return self._copy(record)

    def is_pending(self, scope: PrivateScope, target: DraftRef) -> bool:
        """Trusted executor cancellation barrier; no private content returned."""
        with self._lock:
            try:
                self._check_flags()
                return self._find_locked(scope,target).snapshot.outcome.status=="pending"
            except AssistanceError:
                return False

    def abandon_pending(self, scope: PrivateScope, target: DraftRef):
        """Undo only a just-admitted, never-scheduled job when queue is full."""
        with self._lock:
            try:
                record=self._find_locked(scope,target)
            except AssistanceError:
                return
            if record.snapshot.outcome.status=="pending":
                del self._entries[self._id(scope,target.request_id)]

    def finish(self, scope: PrivateScope, target: DraftRef, outcome: Outcome,
               authorize_fresh: Callable[[], PrivateScope], *, provenance: TrustedProvenance | None = None, revision_result: tuple[str,str,str] | None = None) -> DraftSnapshot | None:
        """Commit only a trusted outcome after fresh normal auth.

        Caller supplies original request bearer via a short-lived closure,
        never in a store/job record. On cancellation, ownership/preparation/
        logout/deletion/expiry or replacement, never deliver the old result.
        """
        with self._lock:
            try:
                self._check_flags()
                record = self._find_locked(scope, target)
                if record.snapshot.outcome.status != "pending":
                    return None
            except AssistanceError:
                return None
        try:
            latest = authorize_fresh()
        except (HTTPException, AssistanceError, SQLAlchemyError):
            latest = None
        with self._lock:
            try:
                self._check_flags()
                record = self._find_locked(scope, target)
            except AssistanceError:
                return None
            if not scope.matches(latest):
                del self._entries[self._id(scope, target.request_id)]
                return None
            if record.snapshot.outcome.status != "pending":
                return None
            try:
                # Frozen model lists can still be mutated by a caller; validate
                # a detached full copy and cap serialized result before attach.
                checked = OutcomeAdapter.validate_python(outcome.model_dump(mode="python", warnings=False))
                if checked.status=="language_review" and (not record.uses_hosted or record.uses_exact or record.snapshot.operation!="word_problem" or record.snapshot.source_kind!="typed"):
                    raise ValueError("Language proposal does not belong to the private fixture draft.")
                if checked.status in ("pending","cancelled","stale"):
                    raise ValueError("Invalid completion state.")
                details = None if provenance is None else TrustedProvenance.model_validate(provenance.model_dump(mode="python", warnings=False))
                review=record.snapshot.revision
                if revision_result is not None:
                    if review is None or review.disposition!="pending":raise ValueError("Missing pending revision.")
                    disposition,method,detail=revision_result
                    review=RevisionReview.model_validate({**review.model_dump(),"disposition":disposition,"method":method,"detail":detail})
                candidate = DraftSnapshot.model_validate({**record.snapshot.model_dump(mode="python"),"outcome": checked,"provenance":details,"revision":review})
                if len(candidate.model_dump_json().encode("utf-8")) > MAX_RESULT_BYTES:
                    raise ValueError("Result too large.")
            except (AttributeError, UnicodeError, ValueError, ValidationError):
                # Terminal, sanitized error; an oversized/malformed outcome
                # must not occupy the one-active-job slot until its TTL.
                review=record.snapshot.revision
                if review is not None and review.disposition=="pending":review=review.model_copy(update={"disposition":"ambiguous","method":"none","detail":"error"})
                candidate = record.snapshot.model_copy(update={"outcome": Failure(status="error"),"revision":review})
            if candidate.revision is not None and candidate.revision.reason=="graph" and candidate.revision.disposition=="disagreement" and record.parent_ref is not None:
                # Conflicting reconstruction invalidates both the old graph
                # and its parent checked authority; keep the new failure as a
                # private terminal receipt, never a placeable graph.
                try:authority=self._find_locked(scope,record.parent_ref)
                except AssistanceError:return None
                self._retire(authority,"stale")
                record.parent_ref=None
            if candidate.revision is not None and candidate.revision.reason=="graph" and candidate.revision.disposition=="unchanged" and candidate.outcome.status=="plot_only" and record.parent_ref is not None:
                try:authority=self._find_locked(scope,record.parent_ref)
                except AssistanceError:return None
                if authority.placement_blocked_by_graph!=target:
                    # A stale or cancelled completion never grants publication.
                    return None
                authority.placement_blocked_by_graph=None
            record.snapshot = candidate.model_copy(deep=True)
            return self._copy(record)


# Process-local only, no background worker or provider imported here.
assistance_store = AssistanceStore()
