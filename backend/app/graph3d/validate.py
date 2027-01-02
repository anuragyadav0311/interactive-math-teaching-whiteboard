"""Validation for a ``scene-3d`` card — independent of the client.

The client validates too, because an editor should underline a mistake as it is
typed. That validation is a convenience. **This is the authority**: nothing is
stored, broadcast or exported unless it passed here.

The order matters and follows the 2D validator: parameters are checked first, then
each object's expressions are parsed against the variable set its *kind* implies,
then the geometry budget and conservative domain proofs are applied.
A finite sample grid cannot establish that a scene is undefined everywhere.
"""

from __future__ import annotations

import math
from typing import Any, Mapping

from pydantic import ValidationError

from app.core import limits
from app.graph3d import geometry
from app.graph3d.evaluate import evaluate
from app.graph3d.validation_math import is_affine_plane, proved_undefined
from app.graph3d.camera import camera_geometry_issue
from app.graph3d.schemas import (
    SCENE3D_SCHEMA_VERSION,
    SUPPORTED_SCENE_KINDS,
    Scene3DSpec,
    spec_envelope,
    variables_for_kind,
)
from app.graphs.grammar import (
    GraphError,
    ExpressionError,
    reserved_names_for,
)
from app.graphs.parser import Node, parse_expression

# The smallest surface a teacher can meaningfully look at, and the largest we will
# accept. Kept as module constants so the error messages and the tests quote one
# number.
MIN_RESOLUTION = limits.GRAPH3D_MIN_RESOLUTION
MAX_RESOLUTION = limits.GRAPH3D_MAX_RESOLUTION


def _path(prefix: str, parts: tuple[Any, ...]) -> str:
    """Dotted path, matching `app.graphs.validate._path`.

    Indexes are dots too (`graphs.0.definition.objects.1.expression`). The 2D
    validator already reports paths this way and the editor highlights by them, so a
    second bracket style for 3D would be two conventions in one API for no gain.
    """
    text = prefix
    for part in parts:
        text = f"{text}.{part}" if text else str(part)
    return text


def _pydantic_errors(error: ValidationError, prefix: str) -> list[GraphError]:
    """Turn pydantic failures into the same shape the 2D validator emits."""
    problems: list[GraphError] = []
    for item in error.errors():
        location = ".".join(str(part) for part in item["loc"])
        problems.append(
            GraphError(
                code="INVALID_FIELD",
                message=item["msg"],
                path=_path(prefix, (location,)) if location else prefix,
            )
        )
    return problems


def _check_interval(
    interval: Any,
    *,
    prefix: str,
    name: str,
    min_width: float,
    max_width: float,
) -> list[GraphError]:
    errors: list[GraphError] = []
    path = _path(prefix, (name,))
    low, high = interval.min, interval.max
    if not (math.isfinite(low) and math.isfinite(high)):
        errors.append(
            GraphError(code="NOT_FINITE", message=f"{name} bounds must be finite.", path=path)
        )
        return errors
    if low >= high:
        errors.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=f"{name} must satisfy min < max.",
                path=path,
            )
        )
        return errors
    width = high - low
    if width < min_width:
        errors.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=f"{name} is too narrow (minimum width {min_width:g}).",
                path=path,
            )
        )
    if width > max_width:
        errors.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=f"{name} is too wide (maximum width {max_width:g}).",
                path=path,
            )
        )
    if abs(low) > limits.GRAPH3D_MAX_ABS_COORDINATE or abs(high) > limits.GRAPH3D_MAX_ABS_COORDINATE:
        errors.append(
            GraphError(
                code="OUT_OF_RANGE",
                message=(
                    f"{name} must stay within +/-{limits.GRAPH3D_MAX_ABS_COORDINATE:g}."
                ),
                path=path,
            )
        )
    return errors


def _parse(
    expression: str,
    *,
    kind: str,
    parameters: frozenset[str],
    prefix: str,
    field: str,
) -> tuple[Node | None, GraphError | None]:
    try:
        parsed = parse_expression(expression, parameters, variables_for_kind(kind))
        return parsed.ast, None
    except ExpressionError as error:
        return None, GraphError(
            code=error.error.code,
            message=error.error.message,
            position=error.error.position,
            length=error.error.length,
            path=_path(prefix, (field,)),
        )


def validate_scene_spec(
    raw: Any, *, prefix: str = "scene", stored: Mapping[str, Any] | None = None
) -> list[GraphError]:
    """Validate one 3D scene. Returns every problem found, not just the first."""
    identifier, version, kind = spec_envelope(raw)
    if identifier is None:
        return [
            GraphError(
                code="MISSING_FIELD",
                message="A 3D scene needs a string id.",
                path=_path(prefix, ("id",)),
            )
        ]
    if version is None or version != SCENE3D_SCHEMA_VERSION:
        return [
            GraphError(
                code="UNSUPPORTED_SCHEMA_VERSION",
                message=(
                    f"Unsupported schemaVersion {version!r}; this server understands "
                    f"version {SCENE3D_SCHEMA_VERSION}."
                ),
                path=_path(prefix, ("schemaVersion",)),
            )
        ]
    if kind not in SUPPORTED_SCENE_KINDS:
        return [
            GraphError(
                code="UNSUPPORTED_SCENE_KIND",
                message=f"Unsupported scene kind {kind!r}.",
                path=_path(prefix, ("kind",)),
            )
        ]

    try:
        spec = Scene3DSpec.model_validate(raw)
    except ValidationError as error:
        return _pydantic_errors(error, prefix)

    # Historical plane expressions can be carried through edits. The same
    # authoritative record must already contain that exact mathematical object.
    legacy_planes: dict[str, Any] = {}
    if stored is not None and stored.get("id") == spec.id:
        try:
            previous = Scene3DSpec.model_validate(stored)
        except ValidationError:
            pass
        else:
            legacy_planes = {obj.id: obj for obj in previous.definition.objects if obj.kind == "plane"}

    errors: list[GraphError] = []
    definition = spec.definition
    definition_path = _path(prefix, ("definition",))

    # --- visible range ----------------------------------------------------
    # Iterated as a literal tuple rather than through `getattr`, so this file never
    # reaches a name that came from data — even though the names here are constants.
    for axis, interval in (
        ("x", definition.range.x),
        ("y", definition.range.y),
        ("z", definition.range.z),
    ):
        errors.extend(
            _check_interval(
                interval,
                prefix=_path(definition_path, ("range",)),
                name=axis,
                min_width=limits.GRAPH3D_MIN_RANGE_WIDTH,
                max_width=limits.GRAPH3D_MAX_RANGE_WIDTH,
            )
        )

    # --- parameters -------------------------------------------------------
    if len(definition.parameters) > limits.GRAPH_MAX_PARAMETERS:
        errors.append(
            GraphError(
                code="TOO_MANY_PARAMETERS",
                message=f"A scene may declare at most {limits.GRAPH_MAX_PARAMETERS} parameters.",
                path=_path(definition_path, ("parameters",)),
            )
        )

    # A parameter name is judged against the variables of the object kinds that
    # exist in *this* scene, not against every variable the app knows: a 2D lesson
    # with a parameter called `y` must keep validating, and so must a 3D scene whose
    # only object is a curve with a parameter called `x`.
    scene_variables: set[str] = set()
    for item in definition.objects:
        scene_variables.update(variables_for_kind(item.kind))
    reserved = reserved_names_for(tuple(sorted(scene_variables)))

    seen_parameters: set[str] = set()
    bindings: dict[str, float] = {}
    for index, parameter in enumerate(definition.parameters):
        parameter_path = _path(definition_path, ("parameters", index))
        if parameter.name in reserved:
            errors.append(
                GraphError(
                    code="RESERVED_IDENTIFIER",
                    message=f"{parameter.name!r} is reserved and cannot be a parameter.",
                    path=_path(parameter_path, ("name",)),
                )
            )
        if parameter.name in seen_parameters:
            errors.append(
                GraphError(
                    code="DUPLICATE_PARAMETER",
                    message=f"Parameter {parameter.name!r} is declared twice.",
                    path=_path(parameter_path, ("name",)),
                )
            )
        seen_parameters.add(parameter.name)
        bindings[parameter.name] = parameter.value
        if (
            not math.isfinite(parameter.value)
            or abs(parameter.value) > limits.GRAPH_MAX_PARAM_MAGNITUDE
        ):
            errors.append(
                GraphError(
                    code="OUT_OF_RANGE",
                    message=(
                        f"Parameter {parameter.name!r} must be finite and within "
                        f"+/-{limits.GRAPH_MAX_PARAM_MAGNITUDE:g}."
                    ),
                    path=_path(parameter_path, ("value",)),
                )
            )

    # --- objects ----------------------------------------------------------
    if len(definition.objects) == 0:
        errors.append(
            GraphError(
                code="MISSING_FIELD",
                message="A scene needs at least one object.",
                path=_path(definition_path, ("objects",)),
            )
        )
    if len(definition.objects) > limits.GRAPH3D_MAX_OBJECTS_PER_SCENE:
        errors.append(
            GraphError(
                code="TOO_MANY_OBJECTS",
                message=(
                    f"A scene may hold at most {limits.GRAPH3D_MAX_OBJECTS_PER_SCENE} objects."
                ),
                path=_path(definition_path, ("objects",)),
            )
        )

    surfaces = sum(1 for item in definition.objects if item.kind in ("surface", "implicit-surface"))
    if surfaces > limits.GRAPH3D_MAX_SURFACES_PER_SCENE:
        errors.append(
            GraphError(
                code="TOO_MANY_SURFACES",
                message=(
                    f"A scene may hold at most {limits.GRAPH3D_MAX_SURFACES_PER_SCENE} "
                    "surfaces; each one is a full grid."
                ),
                path=_path(definition_path, ("objects",)),
            )
        )

    seen_objects: set[str] = set()
    surface_resolutions: list[int] = []
    curve_sample_counts: list[int] = []

    for index, item in enumerate(definition.objects):
        object_path = _path(definition_path, ("objects", index))
        if item.id in seen_objects:
            errors.append(
                GraphError(
                    code="DUPLICATE_OBJECT_ID",
                    message=f"Object id {item.id!r} is used twice.",
                    path=_path(object_path, ("id",)),
                )
            )
        seen_objects.add(item.id)

        if item.kind == "implicit-surface":
            domain = {}
            for axis, interval in (
                ("x", item.domain.x), ("y", item.domain.y), ("z", item.domain.z),
            ):
                domain[axis] = (interval.min, interval.max)
                errors.extend(_check_interval(
                    interval, prefix=_path(object_path, ("domain",)), name=axis,
                    min_width=limits.GRAPH3D_MIN_RANGE_WIDTH,
                    max_width=limits.GRAPH3D_MAX_RANGE_WIDTH,
                ))
            sides = item.expression.split("=")
            if len(sides) != 2 or not all(side.strip() for side in sides):
                errors.append(GraphError(
                    code="UNEXPECTED_TOKEN",
                    message="Enter two expressions separated by one equals sign.",
                    path=_path(object_path, ("expression",)),
                ))
                continue
            for side in sides:
                ast, problem = _parse(
                    side, kind=item.kind, parameters=frozenset(bindings),
                    prefix=object_path, field="expression",
                )
                if problem is not None:
                    errors.append(problem)
                elif ast is not None and proved_undefined(ast, domain):
                    errors.append(GraphError(
                        code="EMPTY_SURFACE",
                        message="One side of this equation is undefined throughout the sampling box.",
                        path=_path(object_path, ("expression",)),
                    ))

        elif item.kind in ("surface", "plane"):
            errors.extend(
                _check_interval(
                    item.domain.x,
                    prefix=_path(object_path, ("domain",)),
                    name="x",
                    min_width=limits.GRAPH3D_MIN_RANGE_WIDTH,
                    max_width=limits.GRAPH3D_MAX_RANGE_WIDTH,
                )
            )
            errors.extend(
                _check_interval(
                    item.domain.y,
                    prefix=_path(object_path, ("domain",)),
                    name="y",
                    min_width=limits.GRAPH3D_MIN_RANGE_WIDTH,
                    max_width=limits.GRAPH3D_MAX_RANGE_WIDTH,
                )
            )
            ast, problem = _parse(
                item.expression,
                kind=item.kind,
                parameters=frozenset(bindings),
                prefix=object_path,
                field="expression",
            )
            if problem is not None:
                errors.append(problem)
            if item.kind == "surface":
                surface_resolutions.append(item.resolution)
                errors.extend(_check_surface_resolution(item.resolution, object_path))
                if ast is not None and proved_undefined(ast, {
                    "x": (item.domain.x.min, item.domain.x.max),
                    "y": (item.domain.y.min, item.domain.y.max),
                }):
                    errors.append(
                        GraphError(
                            code="EMPTY_SURFACE",
                            message=(
                                "This surface has no defined value anywhere on its domain, "
                                "so it would draw nothing."
                            ),
                            path=_path(object_path, ("expression",)),
                        )
                    )

            elif ast is not None:
                previous_plane = legacy_planes.get(item.id)
                unchanged = (
                    previous_plane is not None
                    and previous_plane.expression == item.expression
                    and previous_plane.domain == item.domain
                )
                if not is_affine_plane(ast):
                    if not unchanged:
                        errors.append(GraphError(
                            code="NON_AFFINE_PLANE",
                            message="Use an affine expression in x and y, or convert this plane to a surface.",
                            path=_path(object_path, ("expression",)),
                        ))
                elif not unchanged and any(
                    not math.isfinite(evaluate(ast, {"x": x, "y": y}, bindings))
                    for x in (item.domain.x.min, item.domain.x.max)
                    for y in (item.domain.y.min, item.domain.y.max)
                ):
                    errors.append(GraphError(
                        code="UNDEFINED_PLANE",
                        message="This plane must have finite coordinates at the current parameter values.",
                        path=_path(object_path, ("expression",)),
                    ))

        elif item.kind == "curve":
            errors.extend(
                _check_interval(
                    item.tRange,
                    prefix=object_path,
                    name="tRange",
                    min_width=limits.GRAPH3D_MIN_RANGE_WIDTH,
                    max_width=limits.GRAPH3D_MAX_RANGE_WIDTH,
                )
            )
            if not (
                limits.GRAPH3D_MIN_CURVE_SAMPLES <= item.samples <= limits.GRAPH3D_MAX_CURVE_SAMPLES
            ):
                errors.append(
                    GraphError(
                        code="OUT_OF_RANGE",
                        message=(
                            f"samples must be between {limits.GRAPH3D_MIN_CURVE_SAMPLES} and "
                            f"{limits.GRAPH3D_MAX_CURVE_SAMPLES}."
                        ),
                        path=_path(object_path, ("samples",)),
                    )
                )
            else:
                curve_sample_counts.append(item.samples)
            parsed_components: list[Node] = []
            for field, expression in (("x", item.x), ("y", item.y), ("z", item.z)):
                ast, problem = _parse(
                    expression,
                    kind="curve",
                    parameters=frozenset(bindings),
                    prefix=object_path,
                    field=field,
                )
                if problem is not None:
                    errors.append(problem)
                elif ast is not None:
                    parsed_components.append(ast)
            if len(parsed_components) == 3 and any(
                proved_undefined(ast, {"t": (item.tRange.min, item.tRange.max)})
                for ast in parsed_components
            ):
                errors.append(
                    GraphError(
                        code="EMPTY_CURVE",
                        message=(
                            "This curve has no defined point anywhere on its interval, "
                            "so it would draw nothing."
                        ),
                        path=_path(object_path, ("x",)),
                    )
                )

        elif item.kind == "point":
            parsed_components = []
            for field, expression in (("x", item.x), ("y", item.y), ("z", item.z)):
                ast, problem = _parse(
                    expression,
                    kind="point",
                    parameters=frozenset(bindings),
                    prefix=object_path,
                    field=field,
                )
                if problem is not None:
                    errors.append(problem)
                elif ast is not None:
                    parsed_components.append(ast)
            if len(parsed_components) == 3:
                probe = geometry.probe_point(tuple(parsed_components), bindings)  # type: ignore[arg-type]
                if probe.values is None and probe.reason == "undefined":
                    errors.append(
                        GraphError(
                            code="EMPTY_POINT",
                            message="This point has no finite coordinate.",
                            path=_path(object_path, ("x",)),
                        )
                    )
                elif probe.values is None and probe.reason == "out-of-range":
                    errors.append(
                        GraphError(
                            code="OUT_OF_RANGE",
                            message=(
                                "This point lies outside "
                                f"+/-{limits.GRAPH3D_MAX_ABS_COORDINATE:g}."
                            ),
                            path=_path(object_path, ("x",)),
                        )
                    )

    # --- aggregate geometry budget ---------------------------------------
    estimate = geometry.estimate_geometry(
        surfaces=surface_resolutions, curve_samples=curve_sample_counts
    )
    if estimate["vertices"] > limits.GRAPH3D_MAX_TOTAL_VERTICES:
        errors.append(
            GraphError(
                code="TOO_MUCH_GEOMETRY",
                message=(
                    f"This scene would build {estimate['vertices']} vertices; the limit is "
                    f"{limits.GRAPH3D_MAX_TOTAL_VERTICES}. Lower a surface's resolution."
                ),
                path=_path(definition_path, ("objects",)),
            )
        )
    elif estimate["triangles"] > limits.GRAPH3D_MAX_TOTAL_TRIANGLES:
        errors.append(
            GraphError(
                code="TOO_MUCH_GEOMETRY",
                message=(
                    f"This scene would build {estimate['triangles']} triangles; the limit is "
                    f"{limits.GRAPH3D_MAX_TOTAL_TRIANGLES}."
                ),
                path=_path(definition_path, ("objects",)),
            )
        )

    # --- slice planes ------------------------------------------------------
    if len(definition.slices) > 4:
        errors.append(
            GraphError(
                code="TOO_MANY_SLICES",
                message="A scene may hold at most 4 slice planes.",
                path=_path(definition_path, ("slices",)),
            )
        )
    seen_slices: set[str] = set()
    for index, slice_plane in enumerate(definition.slices):
        slice_path = _path(definition_path, ("slices", index))
        if slice_plane.id in seen_slices:
            errors.append(
                GraphError(
                    code="DUPLICATE_SLICE_ID",
                    message=f"Slice id {slice_plane.id!r} is used twice.",
                    path=_path(slice_path, ("id",)),
                )
            )
        seen_slices.add(slice_plane.id)
        if not math.isfinite(slice_plane.value) or abs(slice_plane.value) > limits.GRAPH3D_MAX_ABS_COORDINATE:
            errors.append(
                GraphError(
                    code="OUT_OF_RANGE",
                    message=(
                        "A slice value must be finite and within "
                        f"+/-{limits.GRAPH3D_MAX_ABS_COORDINATE:g}."
                    ),
                    path=_path(slice_path, ("value",)),
                )
            )

    # --- constructions (M8.U5.2) -------------------------------------------
    #
    # A construction is a reference plus parameters, so the checks are: a bounded
    # count, unique ids, a source object of the right kind, increasing finite
    # bounds, and a revolution interval inside the profile curve. The maths itself
    # is computed on the client and echoed with its approximation semantics; the
    # server refuses shapes it does not understand rather than storing them.
    if len(definition.constructions) > limits.GRAPH3D_MAX_CONSTRUCTIONS_PER_SCENE:
        errors.append(
            GraphError(
                code="TOO_MANY_CONSTRUCTIONS",
                message=(
                    "A scene may hold at most "
                    f"{limits.GRAPH3D_MAX_CONSTRUCTIONS_PER_SCENE} constructions."
                ),
                path=_path(definition_path, ("constructions",)),
            )
        )
    object_by_id = {item.id: item for item in definition.objects}
    seen_constructions: set[str] = set()
    for index, construction in enumerate(definition.constructions):
        construction_path = _path(definition_path, ("constructions", index))
        if construction.id in seen_constructions:
            errors.append(
                GraphError(
                    code="DUPLICATE_CONSTRUCTION_ID",
                    message=f"Construction id {construction.id!r} is used twice.",
                    path=_path(construction_path, ("id",)),
                )
            )
        seen_constructions.add(construction.id)

        source_kind = (
            "curve"
            if construction.kind == "revolution"
            else "surface"
        )
        source_id = (
            construction.curveId
            if construction.kind == "revolution"
            else construction.surfaceId
        )
        source = object_by_id.get(source_id)
        if source is None or source.kind != source_kind:
            errors.append(
                GraphError(
                    code="MISSING_SOURCE",
                    message=(
                        "This construction needs a "
                        f"{source_kind} that exists in this scene."
                    ),
                    path=_path(construction_path, (f"{source_kind}Id",)),
                )
            )

        if construction.kind in ("volume-under", "volume-between", "patch"):
            intervals = (("x", construction.x), ("y", construction.y))
        else:
            intervals = ()
        for axis, interval in intervals:
            errors.extend(
                _check_interval(
                    interval,
                    prefix=construction_path,
                    name=axis,
                    min_width=limits.GRAPH3D_MIN_RANGE_WIDTH,
                    max_width=limits.GRAPH3D_MAX_RANGE_WIDTH,
                )
            )
        if construction.kind == "volume-under" and (
            not math.isfinite(construction.reference)
            or abs(construction.reference) > limits.GRAPH3D_MAX_ABS_COORDINATE
        ):
            errors.append(
                GraphError(
                    code="OUT_OF_RANGE",
                    message="The reference plane must be finite and in range.",
                    path=_path(construction_path, ("reference",)),
                )
            )
        if construction.kind == "volume-between" and (
            construction.surfaceId == construction.compareSurfaceId
        ):
            errors.append(
                GraphError(
                    code="SAME_SOURCE",
                    message="Pick two different surfaces.",
                    path=_path(construction_path, ("compareSurfaceId",)),
                )
            )
        if construction.kind == "revolution":
            interval = construction.interval
            curve = object_by_id.get(construction.curveId)
            t_range = curve.tRange if curve is not None and curve.kind == "curve" else None
            if (
                interval.min < interval.max
                and t_range is not None
                and (interval.min < t_range.min or interval.max > t_range.max)
            ):
                errors.append(
                    GraphError(
                        code="OUT_OF_CURVE",
                        message=(
                            "The revolution interval must lie inside the profile "
                            "curve's own interval."
                        ),
                        path=_path(construction_path, ("interval",)),
                    )
                )
        if construction.kind == "tangent-plane":
            for axis, value in (("x", construction.at.x), ("y", construction.at.y)):
                if not math.isfinite(value) or abs(value) > limits.GRAPH3D_MAX_ABS_COORDINATE:
                    errors.append(
                        GraphError(
                            code="OUT_OF_RANGE",
                            message="The tangent point must be finite and in range.",
                            path=_path(construction_path, ("at", axis)),
                        )
                    )

    # --- camera -----------------------------------------------------------
    cameras = [(definition.camera, ("definition", "camera"))]
    if spec.presentationCamera is not None:
        cameras.append((spec.presentationCamera, ("presentationCamera",)))
    for camera, cam_path in cameras:
        if not all(
            math.isfinite(value)
            for value in (*camera.position, *camera.target, *camera.up)
        ):
            errors.append(
                GraphError(
                    code="NOT_FINITE",
                    message="Camera position, target and up must be finite.",
                    path=_path(prefix, cam_path),
                )
            )
        elif any(abs(n) > limits.GRAPH3D_MAX_ABS_COORDINATE for n in (*camera.position, *camera.target, *camera.up)):
            errors.append(GraphError(
                code="OUT_OF_RANGE",
                message="Camera vectors exceed the supported coordinate range.",
                path=_path(prefix, cam_path),
            ))
        else:
            issue = camera_geometry_issue(camera.position, camera.target, camera.up)
            if issue == "distance":
                errors.append(GraphError(
                    code="INVALID_CAMERA",
                    message="Camera position is too close to its target.",
                    path=_path(prefix, cam_path),
                ))
            elif issue == "up":
                errors.append(GraphError(
                    code="INVALID_CAMERA",
                    message="Camera up vector must be nonzero and not parallel to the view.",
                    path=_path(prefix, (*cam_path, "up")),
                ))

    return errors


def _check_surface_resolution(resolution: int, prefix: str) -> list[GraphError]:
    if MIN_RESOLUTION <= resolution <= MAX_RESOLUTION:
        return []
    return [
        GraphError(
            code="OUT_OF_RANGE",
            message=f"resolution must be between {MIN_RESOLUTION} and {MAX_RESOLUTION}.",
            path=_path(prefix, ("resolution",)),
        )
    ]
