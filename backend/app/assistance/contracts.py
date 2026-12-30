"""S1 wire contracts. Structure is not mathematical verification.

All input is untrusted data, including provider-proposed readings. Only future
trusted verifier code may construct checked outcomes; no request accepts them.
No board IDs for placement, generated markup, provider credentials or tools.
"""
from __future__ import annotations

import json
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, field_validator, model_validator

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
    # Descriptor only, no image bytes or OCR authority. S9 authorized room
    # acquisition and local crop processing are separate; only manually
    # reviewed typed notation reaches the exact checker until a provider is configured.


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


class LanguageSourceSpan(StrictModel):
    start: Index
    end: Index
    text: Text
    role: Literal["quantity","variable","unit","relation","domain","assumption","expression"]

    @model_validator(mode="after")
    def _ordered(self):
        if self.end<=self.start:raise ValueError("Invalid source span.")
        return self


class LanguageCandidate(StrictModel):
    # Untrusted proposed meaning only, never a solver/teacher confirmation.
    intent: Literal["solving","visualizing","simplifying","evaluating","differentiating","analyzing"]
    reading: ProposedReading
    source_spans: Annotated[list[LanguageSourceSpan],Field(min_length=1,max_length=32)]
    missing_details: Annotated[list[ShortText],Field(max_length=8)]
    suggested_visuals: Annotated[list[Literal["graph_2d","graph_3d","none"]],Field(max_length=2)]

    @model_validator(mode="after")
    def _shape(self):
        operations={"solving":("solve","solve_and_graph"),"visualizing":("create_graph",),"simplifying":("simplify",),
                    "evaluating":("evaluate",),"differentiating":("differentiate",),"analyzing":("critical_points",)}
        if self.reading.operation not in operations[self.intent] or any(len(e)>MAX_GRAPH_CHARS for e in self.reading.expressions):
            raise ValueError("Invalid proposed language operation.")
        if len(set(self.suggested_visuals))!=len(self.suggested_visuals) or "none" in self.suggested_visuals and len(self.suggested_visuals)>1:
            raise ValueError("Invalid proposed visuals.")
        if len({(p.start,p.end,p.role) for p in self.source_spans})!=len(self.source_spans):raise ValueError("Duplicate source span.")
        if any(len(set(p.alternatives))<2 for p in self.reading.uncertain_spans):raise ValueError("Ambiguity needs distinct alternatives.")
        variables=set(self.reading.variables);domain=self.reading.domain
        bounds=[d.variable for d in (domain.first,domain.second)] if domain.kind=="rectangle" else [domain.variable] if domain.kind in ("interval","halfline") else []
        if not set(bounds)<=variables or any(unit.variable not in variables for unit in self.reading.units):raise ValueError("Undeclared variable or unit.")
        if self.reading.units and not any(span.role=="unit" for span in self.source_spans):raise ValueError("Unit source anchor required.")
        return self


def validate_language_source(original,candidates):
    for candidate in candidates:
        for span in candidate.source_spans:
            if span.end>len(original) or original[span.start:span.end]!=span.text:raise ValueError("Source span mismatch.")
        for span in candidate.reading.uncertain_spans:
            if span.end>len(original):raise ValueError("Uncertainty outside original source.")


class FixtureMetering(StrictModel):
    mode: Literal["synthetic_fixture"]
    attempts: Annotated[int,Field(ge=0,le=2)]
    retries: Annotated[int,Field(ge=0,le=1)]
    input_tokens: Annotated[int,Field(ge=0,le=1_000_000)]
    output_tokens: Annotated[int,Field(ge=0,le=1_000_000)]
    image_tokens: Annotated[int,Field(ge=0,le=1_000_000)]
    unmetered_attempts: Annotated[int,Field(ge=0,le=2)]
    charged_units: Annotated[int,Field(ge=0,le=9_007_199_254_740_991)]
    actual_paid_cost: Literal[0]

    @field_validator("actual_paid_cost",mode="before")
    @classmethod
    def _no_paid_cost(cls,value):
        if type(value) is not int or value!=0:raise ValueError("Fixture cost cannot be paid.")
        return value

    @model_validator(mode="after")
    def _counts(self):
        if self.retries!=max(0,self.attempts-1) or self.unmetered_attempts>self.attempts or (not self.attempts and (self.input_tokens or self.output_tokens or self.image_tokens or self.charged_units)):
            raise ValueError("Invalid fixture usage.")
        return self


class LanguageReview(StrictModel):
    # Actual original text stamped by the server, never echoed from adapter.
    # There are no claims, receipts, confirmed interpretations or native ID.
    status: Literal["language_review"]
    disposition: Literal["proposed","clarification","unsupported","refusal","timeout","provider_failure","budget_exhausted"]
    original_text: Text
    candidates: Annotated[list[LanguageCandidate],Field(max_length=4)]
    missing_details: Annotated[list[ShortText],Field(max_length=8)]
    confirmation_required: Literal[True]
    manual_correction: Literal[True]
    metering: FixtureMetering

    @field_validator("confirmation_required","manual_correction",mode="before")
    @classmethod
    def _review_required(cls,value):
        if value is not True:raise ValueError("Explicit review is required.")
        return value

    @model_validator(mode="after")
    def _private_review(self):
        if len({c.reading.model_dump_json() for c in self.candidates})!=len(self.candidates):raise ValueError("Duplicate proposed readings.")
        if self.disposition=="proposed" and not self.candidates or self.disposition not in ("proposed","clarification") and self.candidates:
            raise ValueError("Invalid proposed reading status.")
        if self.disposition=="clarification" and not self.missing_details and not any(c.missing_details or c.reading.uncertain_spans for c in self.candidates):
            raise ValueError("Clarification needs a missing detail or ambiguity.")
        validate_language_source(self.original_text,self.candidates)
        return self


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
    # Canonical v1 requests that predate S7 must round-trip without these
    # optional defaults. Explicit absent/null/false have identical semantics
    # and fingerprints; nondefault values remain exact data.
    teacher_comment: ShortText | None = Field(default=None,exclude_if=lambda value:value is None)
    # Explicit unsupported-domain intent, never a new complex solver or a
    # change to the original real-only domain contract.
    complex_requested: bool = Field(default=False,exclude_if=lambda value:value is False)

    @model_validator(mode="after")
    def _complex_intent(self):
        if self.complex_requested and (self.reason!="reading" or self.domain.kind!="unspecified"):
            raise ValueError("Complex request must be a reading correction.")
        return self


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
    # S8 requires exact selected indices, since several steps can link one
    # claim. Omission remains structurally backward compatible, never grants
    # placement authority.
    step_indices: Annotated[list[Annotated[int,Field(ge=0,le=23)]],Field(min_length=1,max_length=24)] | None = Field(default=None,exclude_if=lambda v:v is None)

    @model_validator(mode="after")
    def _unique(self):
        if len(set(self.claim_ids)) != len(self.claim_ids) or self.step_indices is not None and self.step_indices!=sorted(set(self.step_indices)):
            raise ValueError("Duplicate or unordered step reference.")
        return self


Projection = Annotated[GraphProjection | AnswerProjection | StepsProjection, Field(discriminator="kind")]


class PlacementSourceRef(SourceRef):
    kind: Literal["native_text","equation"]


class PlacementPosition(StrictModel):
    x: Annotated[float,Field(allow_inf_nan=False,ge=-10_000_000,le=10_000_000)]
    y: Annotated[float,Field(allow_inf_nan=False,ge=-10_000_000,le=10_000_000)]
    width: Annotated[float,Field(allow_inf_nan=False,ge=240,le=1200)]
    height: Annotated[float,Field(allow_inf_nan=False,ge=200,le=1200)]


class PlacementPreviewRequest(PrivateRequest):
    kind: Literal["placement_preview"]
    target: DraftRef
    projection: Projection
    source_version: Version
    source_digest: Digest
    sources: Annotated[list[PlacementSourceRef],Field(max_length=8)]
    position: PlacementPosition

    @model_validator(mode="after")
    def _unique_sources(self):
        if len({(r.kind,r.object_id) for r in self.sources})!=len(self.sources):raise ValueError("Duplicate placement source.")
        return self


class PlacementRequest(PrivateRequest):
    kind: Literal["place"]
    target: DraftRef
    projection: Projection
    ticket_id: Id | None = Field(default=None,exclude_if=lambda v:v is None)
    public_digest: Digest | None = Field(default=None,exclude_if=lambda v:v is None)

    @model_validator(mode="after")
    def _paired(self):
        if (self.ticket_id is None)!=(self.public_digest is None):raise ValueError("Explicit preview confirmation required.")
        return self


class PlacementDiscardRequest(PrivateRequest):
    kind: Literal["placement_discard"]
    ticket_id: Id
    target: DraftRef


PublicPlacementJSON=Annotated[str,StringConstraints(min_length=2,max_length=MAX_RESULT_BYTES),AfterValidator(_text)]


class PlacementItem(StrictModel):
    object_id: ObjectId
    kind: Literal["graph","equation","text"]
    # Exact canonical ordinary object; never model text or private metadata.
    payload: PublicPlacementJSON


class PlacementReview(StrictModel):
    schema_version: Literal[1]=1
    request_id: Id
    ticket_id: Id
    operation_id: Id
    target: DraftRef
    projection: Literal["graph","answer","steps"]
    items: Annotated[list[PlacementItem],Field(min_length=1,max_length=24)]
    public_digest: Digest
    expires_at: AwareDatetime

    @model_validator(mode="after")
    def _homogeneous(self):
        if len({i.object_id for i in self.items})!=len(self.items) or len({i.kind for i in self.items})!=1 or self.projection=="graph" and (len(self.items)!=1 or self.items[0].kind!="graph") or self.projection=="steps" and self.items[0].kind!="text" or self.projection=="answer" and self.items[0].kind=="graph" or self.items[0].kind=="equation" and len(self.items)!=1:raise ValueError("Invalid public projection.")
        return self


class PlacementReceipt(StrictModel):
    schema_version: Literal[1]=1
    request_id: Id
    ticket_id: Id
    operation_id: Id
    status: Literal["accepted_live","accepted_then_changed","accepted_then_removed","discarded"]
    object_ids: Annotated[list[ObjectId],Field(max_length=24)]
    layer: Literal["graph","equation","text"]
    accepted_revision: Annotated[int,Field(ge=0)]
    duplicate: bool = False

    @model_validator(mode="after")
    def _accepted(self):
        if len(set(self.object_ids))!=len(self.object_ids) or self.status=="discarded" and (self.object_ids or self.accepted_revision!=0 or self.duplicate) or self.status!="discarded" and (not self.object_ids or self.accepted_revision<1 or self.layer!="text" and len(self.object_ids)!=1):
            raise ValueError("Invalid placement receipt.")
        return self


RequestType = Annotated[InterpretRequest | VerifyRequest | PreviewRequest | RecheckRequest | StatusRequest |
                        CancelRequest | PlacementPreviewRequest | PlacementRequest | PlacementDiscardRequest, Field(discriminator="kind")]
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
    reason: Literal["no_relation","unsupported_domain","unsupported_family","resource_limit","conflicting_checks","native_validation","precision_loss"]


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


Outcome = Annotated[Pending | ReadingReady | Clarification | Failure | NoSuitableGraph | Retired | LanguageReview |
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


class RevisionReview(StrictModel):
    previous: DraftRef
    reason: Literal["reading", "calculation", "graph"]
    disposition: Literal["pending", "unchanged", "corrected", "ambiguous", "disagreement"]
    method: Literal["reading_comparison", "polynomial_roots", "polynomial_derivative", "polynomial_identity", "perfect_rational_value", "rational_derivative", "rational_identity", "polynomial_critical_points", "native_graph", "none"]
    detail: Literal["awaiting_check", "reading_changed", "reading_unchanged", "complex_unsupported", "no_independent_method", "agreed", "contradiction", "clarification", "timeout", "error"]
    teacher_comment: ShortText | None = None
    provider_attempts: Literal[0] = 0
    actual_paid_cost: Literal[0] = 0

    @field_validator("provider_attempts", "actual_paid_cost", mode="before")
    @classmethod
    def _no_provider(cls,value):
        if type(value) is not int or value!=0:raise ValueError("Recheck has no provider usage.")
        return value

    @model_validator(mode="after")
    def _consistent(self):
        allowed={"pending":{"awaiting_check"},"unchanged":{"reading_unchanged","agreed"},
                 "corrected":{"reading_changed"},"ambiguous":{"complex_unsupported","no_independent_method","clarification","timeout","error"},
                 "disagreement":{"contradiction"}}
        if self.detail not in allowed[self.disposition]:raise ValueError("Invalid revision outcome.")
        if self.reason=="reading" and self.method not in ("none","reading_comparison") or self.reason=="graph" and self.method not in ("none","native_graph") or self.reason=="calculation" and self.method not in ("none","polynomial_roots","polynomial_derivative","polynomial_identity","perfect_rational_value","rational_derivative","rational_identity","polynomial_critical_points"):
            raise ValueError("Revision method does not match its reason.")
        if self.detail=="agreed" and self.method=="none" or self.detail in ("reading_changed","reading_unchanged") and self.method!="reading_comparison":raise ValueError("Independent evidence is missing.")
        return self


class DraftSnapshot(DraftRef):
    schema_version: Annotated[int, Field(ge=1, le=1)]
    source_kind: SourceKind
    source_version: Version
    operation: Operation
    created_at: AwareDatetime
    expires_at: AwareDatetime
    provenance: TrustedProvenance | None = None
    outcome: Outcome
    revision: RevisionReview | None = None

    @model_validator(mode="after")
    def _expiry_window(self):
        if self.outcome.status=="language_review" and (self.operation!="word_problem" or self.source_kind!="typed"):
            raise ValueError("Language proposal does not belong to this draft.")
        if self.revision is not None:
            if self.revision.previous.input_revision>=self.input_revision or self.revision.previous.request_id==self.request_id:
                raise ValueError("Revision must follow a distinct earlier draft.")
            if self.revision.disposition=="pending" and self.outcome.status not in ("pending","cancelled","stale") or self.revision.disposition in ("disagreement","ambiguous") and self.outcome.status in ("exact_checked","plot_only","numerical_estimate"):
                raise ValueError("Invalid revision authority.")
        if not 0 < (self.expires_at-self.created_at).total_seconds() <= 900:
            raise ValueError("Invalid private expiry window.")
        return self

    def target(self) -> DraftRef:
        return DraftRef(request_id=self.request_id, job_id=self.job_id, input_revision=self.input_revision)
