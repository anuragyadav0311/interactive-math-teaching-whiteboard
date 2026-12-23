"""Validated graph contracts — the Python mirror of ``frontend/src/types/graph.ts``.

Field names are camelCase because the spec is a *wire contract* that travels on
both HTTP and the WebSocket envelope (which is already camelCase). The envelope
around it stays snake_case, exactly as ``elements``/``equations`` are opaque
camel-ish objects inside a snake_case lesson payload.

Nothing here evaluates an expression. The server's job is to prove a spec is well
formed and safe to store and broadcast; the client's job is to draw it.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

GRAPH_SCHEMA_VERSION = 1
CARTESIAN_2D_KIND = "cartesian-function-2d"
SUPPORTED_GRAPH_KINDS: frozenset[str] = frozenset({CARTESIAN_2D_KIND})

GRAPH_ID_PATTERN = r"^grf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
CURVE_ID_PATTERN = r"^cur_[A-Za-z0-9_-]{1,32}$"
COLOR_PATTERN = r"^#[0-9a-fA-F]{6}$"
PARAMETER_NAME_PATTERN = r"^[a-z][a-z0-9_]{0,15}$"


class _Strict(BaseModel):
    """Reject unknown keys: a typo must be a 422, not a silently dropped field."""

    model_config = ConfigDict(extra="forbid")


class GraphInterval(_Strict):
    min: float
    max: float


class GraphRestriction(_Strict):
    min: float = Field(strict=True)
    max: float = Field(strict=True)


class GraphParameter(_Strict):
    name: str = Field(pattern=PARAMETER_NAME_PATTERN)
    value: float
    min: float | None = None
    max: float | None = None
    step: float | None = Field(default=None, gt=0)


class GraphCurveStyle(_Strict):
    color: str = Field(pattern=COLOR_PATTERN)
    width: float = Field(ge=1, le=8)
    dash: Literal["solid", "dashed", "dotted"] = "solid"


class GraphCurve(_Strict):
    id: str = Field(pattern=CURVE_ID_PATTERN)
    independentVariable: Literal["x", "y"] = "x"
    expression: str = Field(min_length=1, max_length=512)
    label: str | None = Field(default=None, max_length=80)
    restriction: GraphRestriction | None = None
    visible: bool = True
    style: GraphCurveStyle


# --- mathematical constructions (M8.U5.1) ---------------------------------
#
# A construction references curve ids and carries parameters; it never carries
# an expression of its own. The discriminated union is what makes "an integral
# with a tangent's fields" a validation error instead of stored junk.

CONSTRUCTION_ID_PATTERN = r"^con_[A-Za-z0-9_-]{1,32}$"


class _ConstructionBase(_Strict):
    id: str = Field(pattern=CONSTRUCTION_ID_PATTERN)
    visible: bool = True
    color: str | None = Field(default=None, pattern=COLOR_PATTERN)


class IntegralConstruction(_ConstructionBase):
    kind: Literal["integral"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)
    from_: float = Field(alias="from")
    to: float
    showValue: bool = True


class AreaBetweenConstruction(_ConstructionBase):
    kind: Literal["area-between"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)
    compareCurveId: str = Field(pattern=CURVE_ID_PATTERN)
    from_: float = Field(alias="from")
    to: float
    showValue: bool = True


class InequalityConstruction(_ConstructionBase):
    kind: Literal["inequality"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)
    relation: Literal["above", "below", "between"]
    compareCurveId: str | None = Field(default=None, pattern=CURVE_ID_PATTERN)
    from_: float = Field(alias="from")
    to: float


class TangentConstruction(_ConstructionBase):
    kind: Literal["tangent"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)
    mode: Literal["tangent", "secant"]
    at: float
    at2: float | None = None


class DerivativeConstruction(_ConstructionBase):
    kind: Literal["derivative"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)


class RiemannConstruction(_ConstructionBase):
    kind: Literal["riemann"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)
    from_: float = Field(alias="from")
    to: float
    count: int
    method: Literal["left", "right", "midpoint"]


class IntersectionsConstruction(_ConstructionBase):
    kind: Literal["intersections"]
    curveId: str = Field(pattern=CURVE_ID_PATTERN)
    compareCurveId: str = Field(pattern=CURVE_ID_PATTERN)
    from_: float = Field(alias="from")
    to: float


GraphConstruction = Annotated[
    IntegralConstruction
    | AreaBetweenConstruction
    | InequalityConstruction
    | TangentConstruction
    | DerivativeConstruction
    | RiemannConstruction
    | IntersectionsConstruction,
    Field(discriminator="kind"),
]


class GraphDefinition(_Strict):
    independentVariable: Literal["x"] = "x"
    domain: GraphInterval
    yRange: GraphInterval | None = None
    parameters: list[GraphParameter] = Field(default_factory=list)
    curves: list[GraphCurve]
    constructions: list[GraphConstruction] = Field(default_factory=list)


class GraphPlacement(_Strict):
    x: float = Field(ge=-1_000_000, le=1_000_000)
    y: float = Field(ge=-1_000_000, le=1_000_000)
    width: float = Field(ge=240, le=4000)
    height: float = Field(ge=180, le=4000)
    zIndex: int = Field(ge=0, le=1000)


class GraphView(_Strict):
    xMin: float
    xMax: float
    yMin: float
    yMax: float
    showAxes: bool = True
    showGrid: bool = True
    showAxisLabels: bool = True
    showLegend: bool = True
    lockAspect: bool = True
    # M8.U2 range mode. Left optional: a view stored before this field keeps no
    # rangeMode on the wire, and readers treat absent as "explore" — the pre-mode
    # behaviour, which free navigation within the numeric budget exactly describes.
    # Injecting a default here would mutate every legacy payload on save/load.
    rangeMode: Literal["auto", "fixed", "explore"] | None = None


class GraphMeta(_Strict):
    createdBy: str = Field(max_length=36)
    createdAt: str
    updatedBy: str | None = Field(default=None, max_length=36)
    updatedAt: str | None = None
    revision: int = Field(ge=1)


class GraphSpec(_Strict):
    """One graph. ``meta`` is optional inbound and always server-authored.

    A client creating a graph has no revision to send, and a client updating one
    must not be able to set its own. The server overwrites ``meta`` on every
    write, so ``meta`` in an inbound payload is accepted and ignored rather than
    rejected — a stale client echo is not an attack, just noise.
    """

    id: str = Field(pattern=GRAPH_ID_PATTERN)
    schemaVersion: int = GRAPH_SCHEMA_VERSION
    kind: str
    definition: GraphDefinition
    placement: GraphPlacement
    view: GraphView
    presentationView: GraphView | None = None
    presentationRevision: int | None = Field(default=None, ge=0, le=9007199254740991)
    meta: GraphMeta | None = None


def dump_spec(spec: GraphSpec, *, meta: dict[str, Any]) -> dict[str, Any]:
    """Canonical stored/broadcast form: the model plus server-authored metadata."""
    payload = spec.model_dump(mode="json", exclude={"meta"}, by_alias=True)
    if payload.get("presentationView") is None:
        payload.pop("presentationView", None)
    elif payload["presentationView"].get("rangeMode") is None:
        payload["presentationView"].pop("rangeMode", None)
    if payload.get("presentationRevision") is None:
        payload.pop("presentationRevision", None)
    if payload["view"].get("rangeMode") is None:
        # A view stored before M8.U2 has no range mode; absent still means "explore",
        # so dropping the key keeps legacy payloads byte-identical on the wire.
        del payload["view"]["rangeMode"]
    for curve in payload["definition"]["curves"]:
        if curve["independentVariable"] == "x":
            del curve["independentVariable"]
        if curve["restriction"] is None:
            del curve["restriction"]
    constructions = payload["definition"].get("constructions")
    if constructions is not None:
        if not constructions:
            # A graph without constructions has the exact payload it had before
            # M8.U5.1, so an older client's fingerprints and equality checks hold.
            del payload["definition"]["constructions"]
        else:
            for construction in constructions:
                if construction.get("color") is None:
                    construction.pop("color", None)
                if construction.get("compareCurveId") is None:
                    construction.pop("compareCurveId", None)
                if construction.get("at2") is None:
                    construction.pop("at2", None)
    payload["meta"] = meta
    return payload


def spec_envelope(raw: Any) -> tuple[str | None, int | None, str | None]:
    """Cheaply read ``(id, schemaVersion, kind)`` from an untrusted mapping.

    Used before strict parsing so an unknown kind can be recognised as *opaque*
    rather than rejected as malformed — that distinction is what lets an older
    client carry a newer graph through a save without destroying it.
    """
    if not isinstance(raw, dict):
        return None, None, None
    identifier = raw.get("id")
    version = raw.get("schemaVersion")
    kind = raw.get("kind")
    return (
        identifier if isinstance(identifier, str) else None,
        version if isinstance(version, int) and not isinstance(version, bool) else None,
        kind if isinstance(kind, str) else None,
    )
