"""S1 wire contracts. Structure is not mathematical verification.

All input is untrusted data, including provider-proposed readings. Only future
trusted verifier code may construct checked outcomes; no request accepts them.
No board IDs for placement, generated markup, provider credentials or tools.
"""
from __future__ import annotations

import json
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, model_validator

MAX_BODY_BYTES = 32 * 1024
MAX_RESULT_BYTES = 32 * 1024
MAX_SOURCE_CHARS = 2_000
MAX_GRAPH_CHARS = 512


def _text(value: str) -> str:
    # Keep exact characters/spans; reject invalid Unicode, not normalize it.
    if any(ord(c) < 32 and c not in "\t\r\n" or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        raise ValueError("Invalid text character.")
    return value


Text = Annotated[str, StringConstraints(min_length=1, max_length=MAX_SOURCE_CHARS), AfterValidator(_text)]
ShortText = Annotated[str, StringConstraints(min_length=1, max_length=160), AfterValidator(_text)]
MathText = Annotated[str, StringConstraints(min_length=1, max_length=MAX_GRAPH_CHARS), AfterValidator(_text)]
Id = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{16,64}$")]
ObjectId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,128}$")]
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
VersionLabel = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.@/-]{1,128}$")]
Variable = Annotated[str, StringConstraints(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,15}$")]
Version = Annotated[int, Field(ge=1, le=9_007_199_254_740_991)]
Index = Annotated[int, Field(ge=0, le=MAX_SOURCE_CHARS)]
Number = Annotated[float, Field(allow_inf_nan=False)]
ErrorBound = Annotated[float, Field(allow_inf_nan=False, ge=0)]
Coordinate = Annotated[float, Field(allow_inf_nan=False, ge=0, le=1)]
PlotBound = Annotated[float, Field(allow_inf_nan=False, ge=-1_000_000, le=1_000_000)]
Operation = Literal["solve", "create_graph", "solve_and_graph", "simplify", "evaluate",
                    "differentiate", "critical_points", "word_problem"]
SourceKind = Literal["typed", "native_text", "equation", "image_crop", "ink"]
Origin = Literal["synthetic", "teacher_authored", "student", "unknown"]
CheckType = Literal["substitution", "completeness", "identity", "derivative",
                    "classification", "domain", "numerical_bound", "plot_validation"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, hide_input_in_errors=True)


class SourceRef(StrictModel):
    # Scoped by the authenticated room later, no room ID or URL supplied.
    object_id: ObjectId
    object_version: Version
    source_digest: Digest


class SourceBase(StrictModel):
    origin: Origin
    source_version: Version


class TypedSource(SourceBase):
    kind: Literal["typed"]
    text: Text


class NativeTextSource(SourceBase):
    kind: Literal["native_text"]
    text: Text
    reference: SourceRef


class EquationSource(SourceBase):
    kind: Literal["equation"]
    text: Text
    reference: SourceRef


class Crop(StrictModel):
    x: Coordinate
    y: Coordinate
    width: Coordinate
    height: Coordinate

    @model_validator(mode="after")
    def _inside(self):
        if self.width <= 0 or self.height <= 0 or self.x + self.width > 1 or self.y + self.height > 1:
            raise ValueError("Crop lies outside the source.")
        return self


class ImageSource(SourceBase):
    kind: Literal["image_crop"]
    reference: SourceRef
    crop: Crop
    # No image bytes in this contract. S9 must authorize a private crop
    # acquisition/decoder and its byte limits before this source works.


class InkSource(SourceBase):
    kind: Literal["ink"]
    references: Annotated[list[SourceRef], Field(min_length=1, max_length=32)]

    @model_validator(mode="after")
    def _unique(self):
        if len({ref.object_id for ref in self.references}) != len(self.references):
            raise ValueError("Duplicate ink reference.")
        return self


Source = Annotated[TypedSource | NativeTextSource | EquationSource | ImageSource | InkSource,
                   Field(discriminator="kind")]


class RealDomain(StrictModel):
    kind: Literal["reals"]


class UnspecifiedDomain(StrictModel):
    kind: Literal["unspecified"]


class RealInterval(StrictModel):
    # Exact source lexemes; S2 validates/compares them without rounding.
    kind: Literal["interval"]
    variable: Variable
    lower: MathText
    upper: MathText
    lower_closed: bool
    upper_closed: bool


class RealHalfLine(StrictModel):
    kind: Literal["halfline"]
    variable: Variable
    bound: MathText
    side: Literal["lower","upper"]
    closed: bool


class RealRectangle(StrictModel):
    kind: Literal["rectangle"]
    first: RealInterval
    second: RealInterval

    @model_validator(mode="after")
    def _distinct(self):
        if self.first.variable == self.second.variable:
            raise ValueError("Duplicate rectangle variable.")
        return self


Domain = Annotated[RealDomain | UnspecifiedDomain | RealInterval | RealHalfLine | RealRectangle, Field(discriminator="kind")]


class Unit(StrictModel):
    variable: Variable
    unit: ShortText


class EvaluationPoint(StrictModel):
    variable: Variable
    value: MathText


class Intent(StrictModel):
    operation: Operation
    variables: Annotated[list[Variable], Field(max_length=3)]
    domain: Domain
    assumptions: Annotated[list[ShortText], Field(max_length=16)]
    units: Annotated[list[Unit], Field(max_length=3)]
    evaluation_point: EvaluationPoint | None = None

    @model_validator(mode="after")
    def _distinct_variables(self):
        if len(set(self.variables)) != len(self.variables):
            raise ValueError("Duplicate variable.")
        if len({unit.variable for unit in self.units}) != len(self.units):
            raise ValueError("Duplicate unit variable.")
        if self.evaluation_point is not None and (
            self.operation!="evaluate" or self.variables!=[self.evaluation_point.variable]
        ):
            raise ValueError("Point must match the single evaluation variable.")
        # Empty variable lists and unspecified domain are deliberate
        # clarification inputs, never implicit defaults.
        return self


class UncertainSpan(StrictModel):
    start: Index
    end: Index
    alternatives: Annotated[list[MathText], Field(min_length=1, max_length=4)]

    @model_validator(mode="after")
    def _ordered(self):
        if self.end <= self.start:
            raise ValueError("Empty or reversed span.")
        return self


class ProposedReading(Intent):
    expressions: Annotated[list[Text], Field(min_length=1, max_length=8)]
    uncertain_spans: Annotated[list[UncertainSpan], Field(max_length=32)]
    # Offsets are Unicode code points in the immutable original source. S5
    # checks against that actual source. This object cannot certify a reading.


class DraftRef(StrictModel):
    request_id: Id
    job_id: Id
    input_revision: Version


class PrivateRequest(StrictModel):
    schema_version: Annotated[int, Field(ge=1, le=1)]
    request_id: Id
    tab_scope: Digest  # 256-bit random, kept in tab memory; not authentication.


class ComputeRequest(PrivateRequest, Intent):
    input_revision: Version
    source: Source


class InterpretRequest(ComputeRequest):
    kind: Literal["interpret"]


class VerifyRequest(ComputeRequest):
    kind: Literal["verify"]
    target: DraftRef
    confirmed_reading: ProposedReading


class PreviewRequest(ComputeRequest):
    """Explicit owner action on an approved same-tab reading/checked result."""
    kind: Literal["preview"]
    target: DraftRef
    confirmed_reading: ProposedReading
    choice: Literal["residual","two_curves"] = "residual"


class RecheckRequest(ComputeRequest):
    kind: Literal["recheck"]
    target: DraftRef
    reason: Literal["reading", "calculation", "graph"]


class LookupRequest(PrivateRequest):
    job_id: Id
    input_revision: Version

    def target(self) -> DraftRef:
        return DraftRef(request_id=self.request_id, job_id=self.job_id, input_revision=self.input_revision)


class StatusRequest(LookupRequest):
    kind: Literal["status"]


class CancelRequest(LookupRequest):
    kind: Literal["cancel"]


class GraphProjection(StrictModel):
    kind: Literal["graph"]


class AnswerProjection(StrictModel):
    kind: Literal["answer"]


class StepsProjection(StrictModel):
    kind: Literal["steps"]
    claim_ids: Annotated[list[Id], Field(min_length=1, max_length=24)]

    @model_validator(mode="after")
    def _unique(self):
        if len(set(self.claim_ids)) != len(self.claim_ids):
            raise ValueError("Duplicate claim reference.")
        return self


Projection = Annotated[GraphProjection | AnswerProjection | StepsProjection, Field(discriminator="kind")]


class PlacementRequest(PrivateRequest):
    kind: Literal["place"]
    target: DraftRef
    projection: Projection


RequestType = Annotated[InterpretRequest | VerifyRequest | PreviewRequest | RecheckRequest | StatusRequest |
                        CancelRequest | PlacementRequest, Field(discriminator="kind")]
RequestEnvelope = TypeAdapter(RequestType)


def _pairs(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError("Duplicate JSON key.")
        result[key] = value
    return result


def _nonfinite(_):
    raise ValueError("Non-finite JSON number.")


def parse_request(raw: bytes, expected: str):
    """Reject duplicate keys, non-finite JSON, wrong tags and unknown fields.

    Caller enforces byte limit before joining stream. Do not log the exception:
    even validation locations can be attacker-controlled strings.
    """
    if len(raw) > MAX_BODY_BYTES:
        raise ValueError("Request too large.")
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=_pairs, parse_constant=_nonfinite)
    parsed = RequestEnvelope.validate_python(data)
    if parsed.kind != expected:
        raise ValueError("Incorrect action.")
    return parsed


class Approximation(StrictModel):
    value: Number
    absolute_error: ErrorBound


class ExactRoot(StrictModel):
    value: MathText
    multiplicity: Annotated[int, Field(ge=1, le=32)]


class ClaimBase(StrictModel):
    claim_id: Id
    check_type: CheckType
    exclusions: Annotated[list[MathText], Field(max_length=16)]
    units: Annotated[list[Unit], Field(max_length=3)]
    conditions: Annotated[list[MathText], Field(max_length=16)] = Field(default_factory=list)


class ExactValue(ClaimBase):
    kind: Literal["exact_value"]
    value: MathText
    approximation: Approximation | None = None


class ExactSet(ClaimBase):
    kind: Literal["exact_set"]
    set_kind: Literal["finite", "empty", "all_allowed_reals"]
    roots: Annotated[list[ExactRoot], Field(max_length=32)]

    @model_validator(mode="after")
    def _consistent(self):
        if (self.set_kind == "finite") != bool(self.roots):
            raise ValueError("Incorrect set members.")
        if len({root.value for root in self.roots}) != len(self.roots):
            raise ValueError("Duplicate exact roots.")
        return self


class ExactRelation(ClaimBase):
    kind: Literal["exact_relation"]
    relation: MathText


class CriticalPoint(ClaimBase):
    kind: Literal["critical_point"]
    x: MathText
    y: MathText
    classification: Literal["minimum", "maximum", "stationary_inflection", "endpoint"]
    bounded_extremum: Literal["minimum", "maximum", "both", "neither", "excluded"] | None = None
    endpoint_included: bool | None = None

    @model_validator(mode="after")
    def _boundary(self):
        if self.classification=="endpoint":
            if self.endpoint_included is None or self.bounded_extremum is None:
                raise ValueError("Endpoint needs an explicit attainment status.")
            if (self.bounded_extremum=="excluded")==self.endpoint_included:
                raise ValueError("Inconsistent endpoint inclusion.")
        elif self.endpoint_included is not None or self.bounded_extremum=="excluded":
            raise ValueError("Interior point cannot be an excluded boundary.")
        return self


class NumericalClaim(ClaimBase):
    kind: Literal["numerical"]
    check_type: Literal["numerical_bound"]
    estimate: Approximation


ExactClaim = Annotated[ExactValue | ExactSet | ExactRelation | CriticalPoint, Field(discriminator="kind")]


class CheckedStep(StrictModel):
    explanation: ShortText
    before: MathText
    after: MathText
    claim_ids: Annotated[list[Id], Field(min_length=1, max_length=24)]


class CheckReceipt(StrictModel):
    check_id: Id
    claim_id: Id | None  # null reserved for a plot validation receipt
    check_type: CheckType
    engine_version: VersionLabel


class PlotInterval(StrictModel):
    min: PlotBound
    max: PlotBound

    @model_validator(mode="after")
    def _positive_width(self):
        if self.max <= self.min:
            raise ValueError("Empty or reversed plot bounds.")
        return self


PlotLabel = Annotated[str, StringConstraints(min_length=1,max_length=80), AfterValidator(_text)]


class PreviewCurve(StrictModel):
    expression: MathText
    label: PlotLabel
    series: Annotated[int, Field(ge=0,le=1)]
    restriction: PlotInterval


class PreviewPoint(StrictModel):
    series: Annotated[int, Field(ge=0,le=1)]
    x: PlotBound
    y: PlotBound
    z: PlotBound | None = None


class PreviewMarker(StrictModel):
    x: PlotBound
    y: PlotBound
    z: PlotBound | None = None
    meaning: Literal["root","intersection","hole","intercept","minimum","maximum","stationary_inflection","endpoint"]
    label: PlotLabel
    transfer: Literal["private","scene_point"]


class _EditablePreview(StrictModel):
    # Optional for old v1 structural fixtures; S4 emits the complete group.
    # Older simple descriptions are not accepted by the native preview factory.
    view_x: PlotInterval | None = None
    view_y: PlotInterval | None = None
    markers: Annotated[list[PreviewMarker],Field(max_length=24)] | None = None
    points: Annotated[list[PreviewPoint],Field(min_length=1,max_length=18)] | None = None
    summary: ShortText | None = None
    confirmation_required: bool | None = None
    transfer_notice: ShortText | None = None

    def _complete(self,extra):
        fields=(self.view_x,self.view_y,self.markers,self.points,self.summary,
                self.confirmation_required,self.transfer_notice,extra)
        if all(v is None for v in fields):return False
        if any(v is None for v in fields):raise ValueError("Incomplete editable plot.")
        for p in (self.markers or []):
            if not self.view_x.min<=p.x<=self.view_x.max or not self.view_y.min<=p.y<=self.view_y.max:
                raise ValueError("Marker outside the finite preview.")
        return True


class Plot2D(_EditablePreview):
    kind: Literal["2d"]
    orientation: Literal["y=f(x)", "x=f(y)"]
    expressions: Annotated[list[MathText], Field(min_length=1, max_length=8)]
    domain: PlotInterval
    exclusions: Annotated[list[MathText], Field(max_length=16)]
    curves: Annotated[list[PreviewCurve],Field(min_length=1,max_length=6)] | None = None
    intersection_search: PlotInterval | None = None

    @model_validator(mode="after")
    def _editable(self):
        if not self._complete(self.curves):
            if self.intersection_search is not None:raise ValueError("Incomplete native construction.")
            return self
        if self.intersection_search is not None and (len(self.curves)!=2 or len(self.expressions)!=2 or
            self.curves[0].series!=0 or self.curves[1].series!=1 or
            any(c.restriction!=self.intersection_search for c in self.curves)):
            raise ValueError("Invalid intersection construction bounds.")
        if len(self.expressions)>2 or any(c.series>=len(self.expressions) or c.expression!=self.expressions[c.series] or
            c.restriction.min<self.domain.min or c.restriction.max>self.domain.max for c in self.curves):
            raise ValueError("Invalid native curve proposal.")
        if any(m.z is not None or m.transfer!="private" for m in self.markers):
            raise ValueError("2D markers are private overlays.")
        if any(p.z is not None or p.series>=len(self.expressions) for p in self.points):
            raise ValueError("Invalid 2D spot check.")
        return self


class Plot3D(_EditablePreview):
    kind: Literal["3d"]
    orientation: Literal["z=f(x,y)"]
    expression: MathText
    x_domain: PlotInterval
    y_domain: PlotInterval
    exclusions: Annotated[list[MathText], Field(max_length=16)]
    view_z: PlotInterval | None = None

    @model_validator(mode="after")
    def _editable(self):
        if not self._complete(self.view_z):return self
        if any(m.z is None or not self.view_z.min<=m.z<=self.view_z.max or
            m.transfer=="scene_point" and m.meaning not in ("minimum","maximum") for m in self.markers):
            raise ValueError("Invalid 3D marker.")
        if sum(m.transfer=="scene_point" for m in self.markers)>3:
            raise ValueError("Too many native scene markers.")
        if any(p.z is None or p.series!=0 for p in self.points):
            raise ValueError("Invalid 3D spot check.")
        return self


PlotProposal = Annotated[Plot2D | Plot3D, Field(discriminator="kind")]


class Pending(StrictModel):
    status: Literal["pending"]


class ReadingReady(StrictModel):
    status: Literal["reading_ready"]
    reading: ProposedReading


class Clarification(StrictModel):
    status: Literal["clarification_needed"]
    reading: ProposedReading | None
    missing: Annotated[list[ShortText], Field(min_length=1, max_length=8)]


class Failure(StrictModel):
    status: Literal["unsupported", "timeout", "provider_failure", "conflicting_checks", "error", "unresolved"]
    # No untrusted error prose or raw model responses.
    reading: ProposedReading | None = None
    reason: Literal["undefined","domain_not_established","unsupported_set","unsupported_family","resource_limit","conflicting_checks"] | None = None

    @model_validator(mode="after")
    def _reason(self):
        if self.status=="unresolved" and self.reason not in ("undefined","domain_not_established","unsupported_set"):
            raise ValueError("Unresolved result needs a specific reason.")
        return self


class NoSuitableGraph(StrictModel):
    status: Literal["no_suitable_graph"]
    reading: ProposedReading
    reason: Literal["no_relation","unsupported_domain","unsupported_family","resource_limit","conflicting_checks","native_validation"]


class Retired(StrictModel):
    status: Literal["cancelled", "stale"]


def _check_receipts(claims, receipts, steps, plot=None):
    ids = {claim.claim_id for claim in claims}
    if len(ids) != len(claims) or len({r.check_id for r in receipts}) != len(receipts):
        raise ValueError("Duplicate claim or receipt.")
    covered = set()
    plot_checked = False
    for receipt in receipts:
        if receipt.claim_id is None:
            if receipt.check_type != "plot_validation" or plot is None:
                raise ValueError("Unlinked receipt.")
            plot_checked = True
        else:
            claim = next((c for c in claims if c.claim_id == receipt.claim_id), None)
            if claim is None:
                raise ValueError("Unlinked receipt.")
            # Supplemental proof types may link to the same exact claim, but
            # never satisfy its required primary check by themselves.
            extras={
                "exact_set":{"substitution","domain","derivative"},
                "exact_value":{"substitution","identity","domain"},
                "exact_relation":{"identity","derivative","domain"},
                "critical_point":{"derivative","substitution","domain"},
            }.get(claim.kind,set())
            if receipt.check_type!=claim.check_type and receipt.check_type not in extras:
                raise ValueError("Unlinked receipt.")
            if receipt.check_type==claim.check_type:
                covered.add(receipt.claim_id)
    if covered != ids or (plot is not None and not plot_checked):
        raise ValueError("Missing check receipt.")
    if any(not set(step.claim_ids) <= ids for step in steps):
        raise ValueError("Step references unchecked claim.")


class ExactChecked(StrictModel):
    status: Literal["exact_checked"]
    reading: ProposedReading
    claims: Annotated[list[ExactClaim], Field(min_length=1, max_length=24)]
    steps: Annotated[list[CheckedStep], Field(max_length=24)]
    plot: PlotProposal | None = None
    receipts: Annotated[list[CheckReceipt], Field(min_length=1, max_length=48)]

    @model_validator(mode="after")
    def _checked(self):
        if any(c.check_type in ("numerical_bound", "plot_validation") for c in self.claims):
            raise ValueError("Non-exact check in exact claims.")
        _check_receipts(self.claims, self.receipts, self.steps, self.plot)
        return self


class NumericalEstimate(StrictModel):
    status: Literal["numerical_estimate"]
    reading: ProposedReading
    claims: Annotated[list[NumericalClaim], Field(min_length=1, max_length=24)]
    receipts: Annotated[list[CheckReceipt], Field(min_length=1, max_length=48)]

    @model_validator(mode="after")
    def _checked(self):
        _check_receipts(self.claims, self.receipts, [])
        return self


class PlotOnly(StrictModel):
    status: Literal["plot_only"]
    reading: ProposedReading
    plot: PlotProposal
    receipts: Annotated[list[CheckReceipt], Field(min_length=1, max_length=48)]

    @model_validator(mode="after")
    def _checked(self):
        _check_receipts([], self.receipts, [], self.plot)
        return self


Outcome = Annotated[Pending | ReadingReady | Clarification | Failure | NoSuitableGraph | Retired |
                    ExactChecked | NumericalEstimate | PlotOnly, Field(discriminator="status")]
OutcomeAdapter = TypeAdapter(Outcome)


class TrustedProvenance(StrictModel):
    # Only future trusted execution code fills measured data. None means
    # unavailable/unrun, never fictional zero-cost or provider evidence.
    grammar_version: VersionLabel | None = None
    engine_version: VersionLabel | None = None
    model_revision: VersionLabel | None = None
    elapsed_ms: Annotated[int, Field(ge=0, le=900_000)] | None = None
    input_tokens: Annotated[int, Field(ge=0, le=1_000_000)] | None = None
    output_tokens: Annotated[int, Field(ge=0, le=1_000_000)] | None = None


class DraftSnapshot(DraftRef):
    schema_version: Annotated[int, Field(ge=1, le=1)]
    source_kind: SourceKind
    source_version: Version
    operation: Operation
    created_at: AwareDatetime
    expires_at: AwareDatetime
    provenance: TrustedProvenance | None = None
    outcome: Outcome

    @model_validator(mode="after")
    def _expiry_window(self):
        if not 0 < (self.expires_at-self.created_at).total_seconds() <= 900:
            raise ValueError("Invalid private expiry window.")
        return self

    def target(self) -> DraftRef:
        return DraftRef(request_id=self.request_id, job_id=self.job_id, input_revision=self.input_revision)
