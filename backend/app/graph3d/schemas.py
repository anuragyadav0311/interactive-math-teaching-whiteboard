"""3D scene contracts — the Python mirror of ``frontend/src/graph3d/spec.ts``.

A ``scene-3d`` is a *new card kind*, not a variant of ``cartesian-function-2d``.
That decision is in ``docs/adr/008-3d-renderer.md`` and it is what keeps M7's
contract untouched: a 2D graph is still exactly what it was, and a 3D scene is a
separate object with its own schema version, its own limits and its own validation
module.

Field names are camelCase for the same reason they are in ``app.graphs.schemas``:
the spec is a wire contract that travels on HTTP and inside the camelCase
WebSocket envelope, while the lesson payload around it stays snake_case.

Nothing here evaluates an expression. Evaluation lives in
``app.graph3d.evaluate`` and is used only by the bounded probe in
``app.graph3d.geometry``, which exists to answer "is this expression evaluable at
all" — never to produce pixels.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator

SCENE3D_SCHEMA_VERSION = 1
SCENE_3D_KIND = "scene-3d"
SUPPORTED_SCENE_KINDS: frozenset[str] = frozenset({SCENE_3D_KIND})

SCENE_ID_PATTERN = r"^scn_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
OBJECT_ID_PATTERN = r"^obj_[A-Za-z0-9_-]{1,32}$"
COLOR_PATTERN = r"^#[0-9a-fA-F]{6}$"
PARAMETER_NAME_PATTERN = r"^[a-z][a-z0-9_]{0,15}$"


class _Strict(BaseModel):
    """Reject unknown keys: a typo must be a 422, not a silently dropped field."""

    model_config = ConfigDict(extra="forbid")


class SceneInterval(_Strict):
    min: float
    max: float


class PlanarInterval(_Strict):
    """A domain on the `x`/`y` plane. Surfaces and planes both use one."""

    x: SceneInterval
    y: SceneInterval


class SceneRange3(_Strict):
    """The visible box. Display state, not mathematics — it never decides geometry."""

    x: SceneInterval
    y: SceneInterval
    z: SceneInterval


class SceneParameter(_Strict):
    name: str = Field(pattern=PARAMETER_NAME_PATTERN)
    value: float
    min: float | None = None
    max: float | None = None
    step: float | None = Field(default=None, gt=0)


class ObjectStyle(_Strict):
    color: str = Field(pattern=COLOR_PATTERN)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)
    wireframe: bool = False


class _ObjectBase(_Strict):
    id: str = Field(pattern=OBJECT_ID_PATTERN)
    label: str | None = Field(default=None, max_length=80)
    visible: bool = True
    style: ObjectStyle


class SurfaceObject(_ObjectBase):
    """``z = f(x, y)`` over its own domain, on its own grid."""

    kind: Literal["surface"]
    expression: str = Field(min_length=1, max_length=512)
    domain: PlanarInterval
    resolution: int


class ImplicitSurfaceObject(_ObjectBase):
    """An equation in x, y and z sampled within its own volume."""

    kind: Literal["implicit-surface"]
    expression: str = Field(min_length=1, max_length=512)
    domain: SceneRange3
    resolution: int = Field(ge=8, le=40)


class CurveObject(_ObjectBase):
    """A parametric curve: three expressions in ``t``, plus the interval of ``t``."""

    kind: Literal["curve"]
    x: str = Field(min_length=1, max_length=512)
    y: str = Field(min_length=1, max_length=512)
    z: str = Field(min_length=1, max_length=512)
    tRange: SceneInterval
    samples: int


class PointObject(_ObjectBase):
    """A fixed coordinate. Three expressions with no variable in scope."""

    kind: Literal["point"]
    x: str = Field(min_length=1, max_length=512)
    y: str = Field(min_length=1, max_length=512)
    z: str = Field(min_length=1, max_length=512)


class PlaneObject(_ObjectBase):
    """A plane as ``z = f(x, y)``, evaluated at four corners."""

    kind: Literal["plane"]
    expression: str = Field(min_length=1, max_length=512)
    domain: PlanarInterval


SceneObject = Annotated[
    Union[SurfaceObject, ImplicitSurfaceObject, CurveObject, PointObject, PlaneObject],
    Field(discriminator="kind"),
]


class SceneCamera(_Strict):
    """Per-client view state. The server stores a default; it never broadcasts a
    camera unless the host pushes one (see the M8.1 contract, §camera policy)."""

    position: tuple[float, float, float]
    target: tuple[float, float, float]
    up: tuple[float, float, float] = (0.0, 0.0, 1.0)
    projection: Literal["perspective", "orthographic"] = "perspective"
    fov: float = Field(default=45.0, ge=1, le=120)


class SceneAxes(_Strict):
    show: bool = True
    grid: bool = True
    labels: bool = True
    ticks: bool = True


class SceneSlice(_Strict):
    """One slice plane: `x = value`, `y = value` or `z = value`.

    Stored with the scene rather than beside the camera, because a cross-section is
    part of the lesson: a teacher who sets one up wants it to survive a reload and to
    reach everyone in the room.
    """

    id: str = Field(min_length=1, max_length=40)
    axis: Literal["x", "y", "z"]
    value: float
    visible: bool = True
    color: str = Field(pattern=COLOR_PATTERN)


CONSTRUCTION_ID_PATTERN = r"^con_[A-Za-z0-9_-]{1,32}$"


class ScenePoint2(_Strict):
    """A point in the x/y plane (the tangent point of a construction)."""

    x: float
    y: float


class _ConstructionBase(_Strict):
    id: str = Field(pattern=CONSTRUCTION_ID_PATTERN)
    visible: bool = True
    color: str | None = Field(default=None, pattern=COLOR_PATTERN)


class VolumeUnderConstruction(_ConstructionBase):
    """The region between one height field and a horizontal reference plane."""

    kind: Literal["volume-under"]
    surfaceId: str = Field(pattern=OBJECT_ID_PATTERN)
    x: SceneInterval
    y: SceneInterval
    reference: float = 0.0


class VolumeBetweenConstruction(_ConstructionBase):
    kind: Literal["volume-between"]
    surfaceId: str = Field(pattern=OBJECT_ID_PATTERN)
    compareSurfaceId: str = Field(pattern=OBJECT_ID_PATTERN)
    x: SceneInterval
    y: SceneInterval


class PatchConstruction(_ConstructionBase):
    kind: Literal["patch"]
    surfaceId: str = Field(pattern=OBJECT_ID_PATTERN)
    x: SceneInterval
    y: SceneInterval


class RevolutionConstruction(_ConstructionBase):
    """Rotating a planar profile curve about the x- or y-axis.

    The interval is the curve's own `t` interval, as ``min``/``max`` like every other
    interval in the contract (``from`` is a reserved word in Python, and a shape that
    differs per kind would make the client guard harder than the maths).
    """

    kind: Literal["revolution"]
    curveId: str = Field(pattern=OBJECT_ID_PATTERN)
    interval: SceneInterval
    axis: Literal["x", "y"]


class TangentPlaneConstruction(_ConstructionBase):
    kind: Literal["tangent-plane"]
    surfaceId: str = Field(pattern=OBJECT_ID_PATTERN)
    at: ScenePoint2


SceneConstruction = Annotated[
    Union[
        VolumeUnderConstruction,
        VolumeBetweenConstruction,
        PatchConstruction,
        RevolutionConstruction,
        TangentPlaneConstruction,
    ],
    Field(discriminator="kind"),
]


class SceneDefinition(_Strict):
    range: SceneRange3
    parameters: list[SceneParameter] = Field(default_factory=list)
    objects: list[SceneObject]
    camera: SceneCamera
    axes: SceneAxes = Field(default_factory=SceneAxes)
    # Defaulted, so a scene stored before slices existed still validates.
    slices: list[SceneSlice] = Field(default_factory=list)
    # Defaulted for the same reason: a scene stored before M8.U5.2 has no constructions.
    constructions: list[SceneConstruction] = Field(default_factory=list)
    # M8.U2 range mode. Left optional: a scene stored before this field keeps no
    # rangeMode on the wire, and readers treat absent as "fixed" — the pre-mode
    # behaviour, in which the declared range is the sampled domain. Injecting a
    # default here would mutate every legacy payload on save/load.
    rangeMode: Literal["auto", "fixed", "explore"] | None = None


class ScenePlacement(_Strict):
    x: float = Field(ge=-1_000_000, le=1_000_000)
    y: float = Field(ge=-1_000_000, le=1_000_000)
    width: float = Field(ge=240, le=4000)
    height: float = Field(ge=180, le=4000)
    zIndex: int = Field(ge=0, le=1000)


class SceneMeta(_Strict):
    createdBy: str = Field(max_length=36)
    createdAt: str
    updatedBy: str | None = Field(default=None, max_length=36)
    updatedAt: str | None = None
    revision: int = Field(ge=1)


class Scene3DSpec(_Strict):
    """One 3D card. ``meta`` is optional inbound and always server-authored."""

    id: str = Field(pattern=SCENE_ID_PATTERN)
    schemaVersion: int = SCENE3D_SCHEMA_VERSION
    kind: str
    # Optional user-authored display name. Missing/null/blank remains the
    # derived legacy name; it is content, not server-owned metadata.
    title: str | None = None
    definition: SceneDefinition
    # Last deliberately presented pose, distinct from the scene author's default.
    presentationCamera: SceneCamera | None = None
    presentationRevision: int | None = Field(default=None, ge=0, le=9007199254740991)
    placement: ScenePlacement
    meta: SceneMeta | None = None

    @field_validator("title", mode="before")
    @classmethod
    def validate_title(cls, raw: Any) -> str | None:
        if raw is None:
            return None
        if not isinstance(raw, str) or len(raw) > 80 or any(
            ord(ch) < 32 or 0x7F <= ord(ch) <= 0x9F
            or 0xD800 <= ord(ch) <= 0xDFFF
            or ord(ch) in {0x200B, 0x200E, 0x200F, 0x2028, 0x2029, 0x2060, 0xFEFF}
            or 0x202A <= ord(ch) <= 0x202E or 0x2066 <= ord(ch) <= 0x2069
            for ch in raw
        ):
            raise ValueError("Scene name must be single-line plain text of at most 80 characters.")
        return raw.strip() or None


def dump_spec(spec: Scene3DSpec, *, meta: dict[str, Any]) -> dict[str, Any]:
    """Canonical stored/broadcast form: the model plus server-authored metadata."""
    payload = spec.model_dump(mode="json", exclude={"meta"})
    if payload.get("title") is None:
        payload.pop("title", None)
    if payload.get("presentationRevision") is None:
        payload.pop("presentationRevision", None)
    if payload.get("presentationCamera") is None:
        payload.pop("presentationCamera", None)
    if payload["definition"].get("rangeMode") is None:
        # A scene stored before M8.U2 has no range mode; absent still means "fixed",
        # so dropping the key keeps legacy payloads byte-identical on the wire.
        del payload["definition"]["rangeMode"]
    for construction in payload["definition"]["constructions"]:
        if construction.get("color") is None:
            # Missing/default ink must not change a saved legacy scene on load.
            construction.pop("color", None)
    payload["meta"] = meta
    return payload


def spec_envelope(raw: Any) -> tuple[str | None, int | None, str | None]:
    """Cheaply read ``(id, schemaVersion, kind)`` from an untrusted mapping.

    Same purpose as the 2D version: an unknown kind must be recognisable as
    *opaque* rather than malformed, so an older client can carry a newer scene
    through a save without destroying it.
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


# Which variable names each object kind may reference. Quoted from
# `app.graphs.grammar` so the parser, the validator and the docs cannot disagree.
def variables_for_kind(kind: str) -> tuple[str, ...]:
    from app.graphs.grammar import (
        VARIABLES_CURVE,
        VARIABLES_IMPLICIT_SURFACE,
        VARIABLES_POINT,
        VARIABLES_SURFACE,
    )

    if kind == "surface":
        return VARIABLES_SURFACE
    if kind == "plane":
        return VARIABLES_SURFACE
    if kind == "implicit-surface":
        return VARIABLES_IMPLICIT_SURFACE
    if kind == "curve":
        return VARIABLES_CURVE
    if kind == "point":
        return VARIABLES_POINT
    raise ValueError(f"unknown object kind {kind!r}")
