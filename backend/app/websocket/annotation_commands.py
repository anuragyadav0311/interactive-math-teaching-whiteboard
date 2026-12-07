"""Apply an authenticated, revision-guarded annotation command to one room."""

from __future__ import annotations

import re
from typing import Any

from app.core import limits
from app.graphs.annotations import (
    ANNOTATION_ID_PATTERN,
    annotation_target_error,
    canonical_annotation,
    parse_annotation,
    surface_geometry_error,
    total_points,
    validate_annotation,
)
from app.graphs.validate import utc_now_iso
from app.websocket.manager import RoomConnectionManager


class AnnotationConflict(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def apply_annotation_command(
    manager: RoomConnectionManager,
    room_id: str,
    payload: dict[str, Any],
    *,
    actor_id: str,
    actor_name: str,
    is_host: bool,
) -> tuple[str, dict[str, Any]]:
    action = payload.get("action")
    identifier = payload.get("annotationId")
    base = payload.get("baseRevision")
    raw = payload.get("annotation")
    if (
        action not in ("create", "edit", "remove", "restore")
        or not isinstance(identifier, str)
        or re.fullmatch(ANNOTATION_ID_PATTERN, identifier) is None
        or type(base) is not int
        or not 0 <= base < 2_147_483_647
    ):
        raise AnnotationConflict("INVALID_ANNOTATION", "Invalid annotation command.")

    existing = manager.find_graph_annotation(room_id, identifier)
    removed = manager.find_removed_annotation(room_id, identifier)
    prior = removed if action == "restore" else existing
    if action == "create":
        if existing is not None or removed is not None or base != 0:
            raise AnnotationConflict("STALE_ANNOTATION", "This annotation ID already has a history.")
    elif prior is None or (prior.get("revision") or 0) != base:
        raise AnnotationConflict("STALE_ANNOTATION", "This mark changed elsewhere. Select the current mark and try again.")
    if prior is not None and prior.get("authorId") != actor_id and not is_host:
        raise AnnotationConflict("FORBIDDEN_ACTION", "You can only change annotations you drew.")

    if action in ("create", "edit"):
        errors = validate_annotation(raw)
        if errors:
            raise AnnotationConflict("INVALID_ANNOTATION", errors[0])
        annotation = parse_annotation(raw)
        if action == "create" and annotation.kind == "highlight":
            raise AnnotationConflict("INVALID_ANNOTATION", "Highlighter strokes cannot be saved as new durable marks.")
        if annotation.coordinateSpace != "graph-data" and annotation.model_fields_set & {"authorId", "authorName", "createdAt", "revision"}:
            raise AnnotationConflict("INVALID_ANNOTATION", "The server assigns scene annotation authorship and revisions.")
        if annotation.id != identifier or annotation.schemaVersion != 2:
            raise AnnotationConflict("INVALID_ANNOTATION", "This command requires a matching version 2 annotation.")
        if prior is not None and (
            annotation.graphId != prior["graphId"]
            or annotation.coordinateSpace != (prior.get("coordinateSpace") or "graph-data")
            or annotation.surfaceId != prior.get("surfaceId")
            or annotation.kind != prior["kind"]
        ):
            raise AnnotationConflict("INVALID_ANNOTATION", "An edit cannot change a mark's target or tool.")
    else:
        annotation = parse_annotation(prior)

    target = manager.find_graph(room_id, annotation.graphId)
    if target is None:
        raise AnnotationConflict("GRAPH_NOT_FOUND", "This mark's target was removed.")
    if action != "remove":
        error = annotation_target_error(annotation, target)
        if not error and action in ("create", "edit") and (prior is None or annotation.points != prior["points"]):
            error = surface_geometry_error(annotation, target)
        if error:
            raise AnnotationConflict("INVALID_ANNOTATION_TARGET", error)

    revision = base + 1
    if action == "remove":
        manager.remember_removed_annotation(room_id, {
            **prior, "schemaVersion": 2,
            "coordinateSpace": prior.get("coordinateSpace") or "graph-data",
            "revision": revision,
        })
        collection = manager.remove_graph_annotation(room_id, identifier)
        return "GRAPH_ANNOTATION_REMOVED", {
            "annotationId": identifier,
            "revision": revision,
            "graphAnnotationRevision": collection,
        }

    entry = canonical_annotation(
        annotation,
        author_id=prior.get("authorId", "") if prior is not None else actor_id,
        author_name=prior.get("authorName", "") if prior is not None else actor_name,
        created_at=prior.get("createdAt", "") if prior is not None else utc_now_iso(),
    )
    entry.update(schemaVersion=2, coordinateSpace=annotation.coordinateSpace or "graph-data", revision=revision)

    projected = [row for row in manager.get_graph_annotations(room_id) if row["id"] != identifier]
    projected.append(entry)
    if (
        len(projected) > limits.GRAPH_ANNOTATION_MAX_PER_ROOM
        or (limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS and total_points(projected) > limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS)
        or manager.serialized_size(entry) > limits.GRAPH_ANNOTATION_EVENT_MAX_BYTES
        or manager.projected_state_bytes(room_id, extra_annotation=entry) > limits.ROOM_SNAPSHOT_MAX_BYTES
    ):
        raise AnnotationConflict("ANNOTATION_LIMIT_EXCEEDED", "This mark would exceed the room's drawing limits.")

    collection = manager.upsert_graph_annotation(room_id, entry)
    manager.forget_removed_annotation(room_id, identifier)
    return "GRAPH_ANNOTATION_ADDED", {
        "annotation": entry,
        "graphAnnotationRevision": collection,
    }
