"""Semantic validation and canonicalisation for graph specifications.

Structural problems (wrong type, missing field, unknown key) are caught by the
Pydantic models. This module adds the checks a schema cannot express — domain
ordering, parameter rules, expression parsing, cross-field consistency — and
returns *every* problem with a path, so an editor can underline all of them at
once instead of fixing one per round trip.
"""

from __future__ import annotations

import json
import hashlib
import math
from datetime import datetime, timezone
from typing import Any, Iterable, Mapping

from pydantic import ValidationError

from app.core import limits
from app.graphs.grammar import GraphError, RESERVED_NAMES, authoring_notation_error
from app.graphs.parser import ExpressionError, parse_expression
from app.graph3d.schemas import SCENE3D_SCHEMA_VERSION, SCENE_3D_KIND, Scene3DSpec
from app.graph3d.schemas import dump_spec as dump_scene_spec
from app.graphs.schemas import (
    GRAPH_SCHEMA_VERSION,
    SUPPORTED_GRAPH_KINDS,
    GraphSpec,
    dump_spec,
    spec_envelope,
)

# Pydantic's error types are stable identifiers; map them to the contract's codes
# so a client switches on one vocabulary rather than two.
_PYDANTIC_CODES: dict[str, str] = {
    "missing": "MISSING_FIELD",
    "extra_forbidden": "UNEXPECTED_FIELD",
    "string_type": "INVALID_TYPE",
    "int_type": "INVALID_TYPE",
    "float_type": "INVALID_TYPE",
    "bool_type": "INVALID_TYPE",
    "list_type": "INVALID_TYPE",
    "dict_type": "INVALID_TYPE",
    "string_pattern_mismatch": "INVALID_VALUE",
    "string_too_short": "OUT_OF_RANGE",
    "string_too_long": "OUT_OF_RANGE",
    "too_long": "OUT_OF_RANGE",
    "too_short": "OUT_OF_RANGE",
    "greater_than": "OUT_OF_RANGE",
    "greater_than_equal": "OUT_OF_RANGE",
    "less_than": "OUT_OF_RANGE",
    "less_than_equal": "OUT_OF_RANGE",
    "literal_error": "INVALID_VALUE",
    "enum": "INVALID_VALUE",
    "finite_number": "NOT_FINITE",
    "value_error": "INVALID_VALUE",
}

# Fields whose pattern failure deserves its own code, because the client renders
# a different message for them.
_FIELD_CODES: dict[str, str] = {
    "color": "INVALID_COLOR",
    "id": "INVALID_GRAPH_ID",
}


def canonical_json(value: Any) -> str:
    """Stable text for equality checks (idempotency, unknown-kind preservation)."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _path(prefix: str, parts: Iterable[Any]) -> str:
    text = prefix
    for part in parts:
        text = f"{text}.{part}" if text else str(part)
    return text


def _pydantic_errors(error: ValidationError, prefix: str) -> list[GraphError]:
    out: list[GraphError] = []
    for item in error.errors():
        location = item.get("loc", ())
        field = str(location[-1]) if location else ""
        code = _FIELD_CODES.get(field, _PYDANTIC_CODES.get(item.get("type", ""), "INVALID_VALUE"))
        message = item.get("msg", "Invalid value.")
        out.append(GraphError(code=code, message=message, path=_path(prefix, location)))
    return out


def _check_interval(
    interval,
    *,
    prefix: str,
    name: str,
    min_width: float,
    max_width: float,
) -> list[GraphError]:
    out: list[GraphError] = []
    path = _path(prefix, (name,))
    if not (math.isfinite(interval.min) and math.isfinite(interval.max)):
        out.append(
            GraphError(
                code="NOT_FINITE",
                message=f"{name} bounds must be finite numbers.",
                path=path,
            )
        )
        return out
    if interval.min >= interval.max:
        out.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=f"{name}.min must be smaller than {name}.max.",
                path=path,
            )
        )
        return out
    if (
        abs(interval.min) > limits.GRAPH_MAX_ABS_DOMAIN
        or abs(interval.max) > limits.GRAPH_MAX_ABS_DOMAIN
    ):
        out.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=(
                    f"{name} must stay within +/-{limits.GRAPH_MAX_ABS_DOMAIN:g}."
                ),
                path=path,
            )
        )
        return out
    width = interval.max - interval.min
    if width < min_width:
        out.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=f"{name} is too narrow (minimum width {min_width:g}).",
                path=path,
            )
        )
    elif width > max_width:
        out.append(
            GraphError(
                code="INVALID_DOMAIN",
                message=f"{name} is too wide (maximum width {max_width:g}).",
                path=path,
            )
        )
    return out


def clamp_view(spec: GraphSpec) -> GraphSpec:
    """Clamp display bounds instead of rejecting them.

    The view is *display* state, not mathematics: a client that scrolls to an
    absurd coordinate has not made the graph wrong, so the server pulls it back
    into range rather than refusing the whole update. A degenerate window
    (zero or negative width) is still an error — there is nothing to clamp it to.
    """
    limit = limits.GRAPH_MAX_ABS_DOMAIN
    y_limit = limits.GRAPH_MAX_ABS_Y_VIEW
    updates = {}
    for field in ("view", "presentationView"):
        view = getattr(spec, field)
        if view is not None:
            updates[field] = view.model_copy(update={
                "xMin": max(-limit, min(limit, view.xMin)),
                "xMax": max(-limit, min(limit, view.xMax)),
                "yMin": max(-y_limit, min(y_limit, view.yMin)),
                "yMax": max(-y_limit, min(y_limit, view.yMax)),
            })
    return spec.model_copy(update=updates)


_CONSTRUCTION_KINDS = frozenset(
    {"integral", "area-between", "inequality", "tangent", "derivative", "riemann", "intersections"}
)


def _construction_bounds(item: Any, path: str) -> list[GraphError]:
    start = getattr(item, "from_", None)
    end = getattr(item, "to", None)
    if start is None or end is None:
        return [
            GraphError(
                code="MISSING_FIELD",
                message="This construction needs a lower and an upper bound.",
                path=_path(path, ("from",)),
            )
        ]
    if not math.isfinite(start) or not math.isfinite(end):
        return [
            GraphError(
                code="NOT_FINITE",
                message="Both bounds must be finite numbers.",
                path=_path(path, ("from",)),
            )
        ]
    if abs(start) > limits.GRAPH_MAX_ABS_DOMAIN or abs(end) > limits.GRAPH_MAX_ABS_DOMAIN:
        return [
            GraphError(
                code="OUT_OF_RANGE",
                message=f"Bounds must be within +/-{limits.GRAPH_MAX_ABS_DOMAIN:g}.",
                path=_path(path, ("from",)),
            )
        ]
    if start >= end:
        return [
            GraphError(
                code="INVALID_DOMAIN",
                message="The lower bound must be below the upper bound.",
                path=_path(path, ("from",)),
            )
        ]
    if end - start < limits.GRAPH_MIN_DOMAIN_WIDTH:
        return [
            GraphError(
                code="INVALID_DOMAIN",
                message="The interval is too narrow to evaluate.",
                path=_path(path, ("from",)),
            )
        ]
    if end - start > limits.GRAPH_MAX_DOMAIN_WIDTH:
        return [
            GraphError(
                code="OUT_OF_RANGE",
                message="The interval is too wide.",
                path=_path(path, ("from",)),
            )
        ]
    return []


def _validate_constructions(definition: Any, definition_path: str) -> list[GraphError]:
    """References, bounds and budgets a schema cannot express.

    Every check here corresponds to a client mirror in
    ``frontend/src/graph/constructions.ts``; the two must agree on the code and
    the path so the editor can name the same broken construction either way.
    """
    constructions = getattr(definition, "constructions", []) or []
    errors: list[GraphError] = []
    if len(constructions) > limits.GRAPH_MAX_CONSTRUCTIONS:
        errors.append(
            GraphError(
                code="TOO_MANY_CONSTRUCTIONS",
                message=(
                    "A graph may carry at most "
                    f"{limits.GRAPH_MAX_CONSTRUCTIONS} constructions."
                ),
                path=_path(definition_path, ("constructions",)),
            )
        )

    curve_ids = {curve.id for curve in definition.curves}
    seen: set[str] = set()
    for index, item in enumerate(constructions):
        path = _path(definition_path, ("constructions", index))
        identifier = getattr(item, "id", "")
        if identifier in seen:
            errors.append(
                GraphError(
                    code="DUPLICATE_CONSTRUCTION_ID",
                    message=f"Construction id {identifier!r} is used twice.",
                    path=_path(path, ("id",)),
                )
            )
        seen.add(identifier)

        primary = getattr(item, "curveId", None)
        if primary not in curve_ids:
            errors.append(
                GraphError(
                    code="UNKNOWN_CURVE_REFERENCE",
                    message="This construction references a curve that does not exist.",
                    path=_path(path, ("curveId",)),
                )
            )
        compare = getattr(item, "compareCurveId", None)
        if compare is not None:
            if compare not in curve_ids:
                errors.append(
                    GraphError(
                        code="UNKNOWN_CURVE_REFERENCE",
                        message=(
                            "This construction references a curve that does not exist."
                        ),
                        path=_path(path, ("compareCurveId",)),
                    )
                )
            elif compare == primary:
                errors.append(
                    GraphError(
                        code="INVALID_CONSTRUCTION",
                        message="A construction needs two different curves.",
                        path=_path(path, ("compareCurveId",)),
                    )
                )

        kind = getattr(item, "kind", None)
        if kind not in _CONSTRUCTION_KINDS:
            errors.append(
                GraphError(
                    code="INVALID_CONSTRUCTION",
                    message="This construction type is not supported.",
                    path=_path(path, ("kind",)),
                )
            )
            continue

        if kind in {"integral", "area-between", "inequality", "riemann", "intersections"}:
            errors.extend(_construction_bounds(item, path))

        if kind == "riemann":
            count = getattr(item, "count", 0)
            if not isinstance(count, int) or not 1 <= count <= limits.GRAPH_MAX_RIEMANN_COUNT:
                errors.append(
                    GraphError(
                        code="OUT_OF_RANGE",
                        message=(
                            "Rectangle count must be a whole number from 1 to "
                            f"{limits.GRAPH_MAX_RIEMANN_COUNT}."
                        ),
                        path=_path(path, ("count",)),
                    )
                )

        if kind == "inequality":
            relation = getattr(item, "relation", None)
            if relation == "between" and compare is None:
                errors.append(
                    GraphError(
                        code="INVALID_CONSTRUCTION",
                        message="A between-region needs a second curve.",
                        path=_path(path, ("compareCurveId",)),
                    )
                )
            elif relation != "between" and compare is not None:
                errors.append(
                    GraphError(
                        code="INVALID_CONSTRUCTION",
                        message="Only a between-region names a second curve.",
                        path=_path(path, ("compareCurveId",)),
                    )
                )

        if kind == "tangent":
            at = getattr(item, "at", None)
            at2 = getattr(item, "at2", None)
            mode = getattr(item, "mode", None)
            if at is None or not math.isfinite(at):
                errors.append(
                    GraphError(
                        code="NOT_FINITE",
                        message="The point must be a finite number.",
                        path=_path(path, ("at",)),
                    )
                )
            elif abs(at) > limits.GRAPH_MAX_ABS_DOMAIN:
                errors.append(
                    GraphError(
                        code="OUT_OF_RANGE",
                        message=f"The point must be within +/-{limits.GRAPH_MAX_ABS_DOMAIN:g}.",
                        path=_path(path, ("at",)),
                    )
                )
            if mode == "secant":
                if at2 is None:
                    errors.append(
                        GraphError(
                            code="MISSING_FIELD",
                            message="A secant needs a second point.",
                            path=_path(path, ("at2",)),
                        )
                    )
                elif not math.isfinite(at2):
                    errors.append(
                        GraphError(
                            code="NOT_FINITE",
                            message="The second point must be a finite number.",
                            path=_path(path, ("at2",)),
                        )
                    )
                elif at2 == at:
                    errors.append(
                        GraphError(
                            code="INVALID_VALUE",
                            message="A secant needs two different points.",
                            path=_path(path, ("at2",)),
                        )
                    )
            elif at2 is not None:
                errors.append(
                    GraphError(
                        code="INVALID_CONSTRUCTION",
                        message="A tangent does not take a second point.",
                        path=_path(path, ("at2",)),
                    )
                )

    return errors


def validate_graph_spec(raw: Any, *, prefix: str = "graph") -> list[GraphError]:
    """Validate one graph spec. Returns every problem found, not just the first."""
    identifier, version, kind = spec_envelope(raw)
    if identifier is None:
        return [
            GraphError(
                code="MISSING_FIELD",
                message="A graph needs a string id.",
                path=_path(prefix, ("id",)),
            )
        ]
    if version is None or version != GRAPH_SCHEMA_VERSION:
        return [
            GraphError(
                code="UNSUPPORTED_SCHEMA_VERSION",
                message=(
                    f"Unsupported graph schemaVersion {version!r}; "
                    f"this server understands version {GRAPH_SCHEMA_VERSION}."
                ),
                path=_path(prefix, ("schemaVersion",)),
            )
        ]
    if kind not in SUPPORTED_GRAPH_KINDS:
        return [
            GraphError(
                code="UNSUPPORTED_GRAPH_KIND",
                message=f"Unsupported graph kind {kind!r}.",
                path=_path(prefix, ("kind",)),
            )
        ]

    try:
        spec = GraphSpec.model_validate(raw)
    except ValidationError as error:
        return _pydantic_errors(error, prefix)

    errors: list[GraphError] = []
    definition = spec.definition
    definition_path = _path(prefix, ("definition",))

    errors.extend(
        _check_interval(
            definition.domain,
            prefix=definition_path,
            name="domain",
            min_width=limits.GRAPH_MIN_DOMAIN_WIDTH,
            max_width=limits.GRAPH_MAX_DOMAIN_WIDTH,
        )
    )
    if definition.yRange is not None:
        errors.extend(
            _check_interval(
                definition.yRange,
                prefix=definition_path,
                name="yRange",
                min_width=limits.GRAPH_MIN_DOMAIN_WIDTH,
                max_width=limits.GRAPH_MAX_DOMAIN_WIDTH,
            )
        )

    # --- parameters -------------------------------------------------------
    if len(definition.parameters) > limits.GRAPH_MAX_PARAMETERS:
        errors.append(
            GraphError(
                code="TOO_MANY_PARAMETERS",
                message=(
                    f"A graph may declare at most {limits.GRAPH_MAX_PARAMETERS} parameters."
                ),
                path=_path(definition_path, ("parameters",)),
            )
        )

    seen_parameters: set[str] = set()
    for index, parameter in enumerate(definition.parameters):
        parameter_path = _path(definition_path, ("parameters", index))
        if parameter.name in RESERVED_NAMES or (
            parameter.name == "y" and any(curve.independentVariable == "y" for curve in definition.curves)
        ):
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
        if not math.isfinite(parameter.value) or abs(parameter.value) > limits.GRAPH_MAX_PARAM_MAGNITUDE:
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

    # --- curves -----------------------------------------------------------
    if len(definition.curves) == 0:
        errors.append(
            GraphError(
                code="MISSING_FIELD",
                message="A graph needs at least one curve.",
                path=_path(definition_path, ("curves",)),
            )
        )
    if len(definition.curves) > limits.GRAPH_MAX_CURVES:
        errors.append(
            GraphError(
                code="TOO_MANY_CURVES",
                message=f"A graph may hold at most {limits.GRAPH_MAX_CURVES} curves.",
                path=_path(definition_path, ("curves",)),
            )
        )

    seen_curves: set[str] = set()
    for index, curve in enumerate(definition.curves):
        curve_path = _path(definition_path, ("curves", index))
        if curve.id in seen_curves:
            errors.append(
                GraphError(
                    code="DUPLICATE_CURVE_ID",
                    message=f"Curve id {curve.id!r} is used twice.",
                    path=_path(curve_path, ("id",)),
                )
            )
        seen_curves.add(curve.id)
        if curve.restriction is not None:
            errors.extend(_check_interval(
                curve.restriction,
                prefix=curve_path,
                name="restriction",
                min_width=limits.GRAPH_MIN_DOMAIN_WIDTH,
                max_width=limits.GRAPH_MAX_DOMAIN_WIDTH,
            ))
        try:
            parse_expression(curve.expression, seen_parameters, variables=(curve.independentVariable,))
        except ExpressionError as error:
            errors.append(
                GraphError(
                    code=error.error.code,
                    message=error.error.message,
                    position=error.error.position,
                    length=error.error.length,
                    path=_path(curve_path, ("expression",)),
                )
            )

    # --- constructions ----------------------------------------------------
    errors.extend(_validate_constructions(definition, definition_path))

    # --- view -------------------------------------------------------------
    for field, view in (("view", spec.view), ("presentationView", spec.presentationView)):
        if view is None:
            continue
        if not all(
            math.isfinite(value)
            for value in (view.xMin, view.xMax, view.yMin, view.yMax)
        ):
            errors.append(
                GraphError(
                    code="NOT_FINITE",
                    message="View bounds must be finite numbers.",
                    path=_path(prefix, (field,)),
                )
            )
        elif view.xMin >= view.xMax or view.yMin >= view.yMax:
            errors.append(
                GraphError(
                    code="INVALID_DOMAIN",
                    message="View bounds must satisfy xMin < xMax and yMin < yMax.",
                    path=_path(prefix, (field,)),
                )
            )

    return errors


def build_meta(
    *,
    created_by: str,
    created_at: str,
    updated_by: str | None,
    updated_at: str | None,
    revision: int,
) -> dict[str, Any]:
    meta: dict[str, Any] = {"createdBy": created_by, "createdAt": created_at, "revision": revision}
    if updated_by is not None:
        meta["updatedBy"] = updated_by
    if updated_at is not None:
        meta["updatedAt"] = updated_at
    return meta


def canonical_spec(spec: GraphSpec, *, meta: Mapping[str, Any]) -> dict[str, Any]:
    """The form that is stored and broadcast: server metadata, clamped view."""
    return dump_spec(clamp_view(spec), meta=dict(meta))


def _strip_meta(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _strip_meta(item) for key, item in value.items() if key != "meta"}
    if isinstance(value, list):
        return [_strip_meta(item) for item in value]
    return value


def spec_fingerprint(value: Any) -> str:
    """Stable text for one spec, ignoring server-authored ``meta``."""
    if isinstance(value, GraphSpec):
        value = dump_spec(value, meta={})
    elif isinstance(value, Scene3DSpec):
        value = value.model_dump(mode="json", exclude={"meta"})
    return canonical_json(_strip_meta(value))


def spec_matches(raw_a: Any, raw_b: Any) -> bool:
    """Compare two specs ignoring server-authored ``meta``.

    Used for the two idempotency rules: a repeated update must be a no-op, and an
    unknown-kind graph may only be preserved if the client echoed it unchanged.
    """
    try:
        return spec_fingerprint(raw_a) == spec_fingerprint(raw_b)
    except (TypeError, ValueError):
        return False


# --- kind dispatch ------------------------------------------------------------
#
# A `scene-3d` shares the collection with a 2D graph, so every boundary that used to
# assume one kind has to dispatch. These are the four functions the WebSocket path
# needs, kept here so the router does not grow a second copy of the rules.

def graph_kind_of(raw: Any) -> str | None:
    """The declared kind of an untrusted payload, or None."""
    _, _, kind = spec_envelope(raw)
    return kind


def legacy_notation_fields(raw: Any, prefix="graph") -> dict[str, GraphError]:
    """New-entry checks, not the read/persistence validator.

    Return only exact field identity digests (never expression logs). Existing
    version-1 native graphs are allowed to keep or undo their original meaning.
    Call after the normal structural/math validation.
    """
    identifier,version,kind=spec_envelope(raw)
    is_3d=kind==SCENE_3D_KIND and version==SCENE3D_SCHEMA_VERSION
    if not identifier or not (is_3d or kind in SUPPORTED_GRAPH_KINDS and version==GRAPH_SCHEMA_VERSION):return {}
    definition=raw.get("definition")
    if not isinstance(definition,Mapping):return {}
    items=definition.get("objects" if is_3d else "curves")
    if not isinstance(items,list):return {}
    result={}
    for i,item in enumerate(items):
        if not isinstance(item,Mapping) or not isinstance(item.get("id"),str):continue
        scope=item.get("kind") if is_3d else item.get("independentVariable") or "x"
        if not isinstance(scope,str):continue
        fields=("x","y","z") if is_3d and scope in ("curve","point") else ("expression",)
        for field in fields:
            value=item.get(field)
            if not isinstance(value,str):continue
            error=authoring_notation_error(value)
            if error is None:continue
            identity=json.dumps([kind,identifier,item["id"],scope,field,value],ensure_ascii=True,separators=(",",":"))
            digest=hashlib.sha256(identity.encode()).hexdigest()
            path=f"{prefix}.definition.{'objects' if is_3d else 'curves'}.{i}.{field}"
            result[digest]=GraphError(error.code,error.message,error.position,error.length,path)
    return result


def validate_any_graph(
    raw: Any, *, prefix: str = "graph", stored: Mapping[str, Any] | None = None
) -> list[GraphError]:
    """Validate a graph of either known kind.

    An unknown kind is *not* validated here — it is preserved verbatim by the
    collection validator and never accepted as a mutation, so reaching this with an
    unknown kind means a caller that skipped that check.
    """
    kind = graph_kind_of(raw)
    if kind == SCENE_3D_KIND:
        # Imported here rather than at module scope: `app.graph3d.validate` imports
        # `app.graphs.grammar`, which runs this package's `__init__`, which imports
        # this module. A module-level import closes that loop and fails with
        # "partially initialized module" for anyone who imports `app.graph3d` first.
        from app.graph3d.validate import validate_scene_spec

        return validate_scene_spec(raw, prefix=prefix, stored=stored)
    return validate_graph_spec(raw, prefix=prefix)


def graph_model(raw: Any) -> Any:
    """Parse a graph of either known kind. Raises ``ValidationError``.

    Callers must have run ``validate_any_graph`` first; this is the typed view of an
    already-validated payload, not a second check.
    """
    if graph_kind_of(raw) == SCENE_3D_KIND:
        return Scene3DSpec.model_validate(raw)
    return GraphSpec.model_validate(raw)


def canonical_graph(spec: Any, *, meta: Mapping[str, Any]) -> dict[str, Any]:
    """The stored and broadcast form of either kind, with server metadata."""
    if isinstance(spec, Scene3DSpec):
        return dump_scene_spec(spec, meta=dict(meta))
    return canonical_spec(spec, meta=meta)


def graph_event_max_bytes(raw: Any) -> int:
    """The size ceiling for an event carrying this kind.

    A scene is larger than a 2D graph — three surfaces carry three domains, three
    resolutions and a range — so it gets its own ceiling rather than being squeezed
    into the 2D one.
    """
    if graph_kind_of(raw) == SCENE_3D_KIND:
        return limits.GRAPH3D_EVENT_MAX_BYTES
    return limits.GRAPH_EVENT_MAX_BYTES


def validate_graph_collection(
    raw_graphs: Any,
    *,
    stored: list[Mapping[str, Any]] | None = None,
    prefix: str = "graphs",
) -> list[GraphError]:
    """Validate the graph list of a lesson save.

    Unknown kinds may be *preserved* but never *introduced*: a spec this build
    cannot validate is accepted only when a graph with the same id already exists
    in the stored lesson and the client echoed it unchanged. That is what stops an
    older client from deleting or fabricating a newer graph.
    """
    if not isinstance(raw_graphs, list):
        return [
            GraphError(
                code="INVALID_TYPE",
                message="graphs must be a list.",
                path=prefix,
            )
        ]

    errors: list[GraphError] = []
    if len(raw_graphs) > limits.GRAPH_MAX_PER_LESSON:
        errors.append(
            GraphError(
                code="GRAPH_LIMIT_EXCEEDED",
                message=f"A lesson may hold at most {limits.GRAPH_MAX_PER_LESSON} graphs.",
                path=prefix,
            )
        )

    stored_by_id: dict[str, Mapping[str, Any]] = {}
    for item in stored or []:
        identifier, _, _ = spec_envelope(item)
        if identifier is not None:
            stored_by_id[identifier] = item

    seen_ids: set[str] = set()
    for index, raw in enumerate(raw_graphs):
        item_path = _path(prefix, (index,))
        identifier, version, kind = spec_envelope(raw)
        if identifier is None:
            errors.append(
                GraphError(
                    code="MISSING_FIELD",
                    message="A graph needs a string id.",
                    path=_path(item_path, ("id",)),
                )
            )
            continue
        if identifier in seen_ids:
            errors.append(
                GraphError(
                    code="DUPLICATE_GRAPH_ID",
                    message=f"Graph id {identifier!r} appears twice.",
                    path=_path(item_path, ("id",)),
                )
            )
            continue
        seen_ids.add(identifier)

        # A 3D scene lives in the same collection as a 2D graph (M8.4's storage
        # decision). It is a *known* kind and is validated by its own module, so
        # `scene-3d` is dispatched rather than treated as opaque — an opaque kind is
        # only preserved verbatim, and a scene must be judged before it is stored.
        if version == SCENE3D_SCHEMA_VERSION and kind == SCENE_3D_KIND:
            # Lazy, for the same reason as `validate_any_graph`.
            from app.graph3d.validate import validate_scene_spec

            errors.extend(validate_scene_spec(raw, prefix=item_path, stored=stored_by_id.get(identifier)))
            continue

        known = version == GRAPH_SCHEMA_VERSION and kind in SUPPORTED_GRAPH_KINDS
        if not known:
            previous = stored_by_id.get(identifier)
            if previous is not None and spec_matches(previous, raw):
                continue  # preserved verbatim: not ours to judge
            errors.append(
                GraphError(
                    code="UNSUPPORTED_GRAPH_KIND"
                    if kind not in SUPPORTED_GRAPH_KINDS
                    else "UNSUPPORTED_SCHEMA_VERSION",
                    message=(
                        "This graph was created by a newer version of the app and "
                        "cannot be modified here."
                    ),
                    path=item_path,
                )
            )
            continue

        errors.extend(validate_graph_spec(raw, prefix=item_path))

    return errors
