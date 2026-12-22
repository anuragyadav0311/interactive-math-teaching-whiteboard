"""Durable lesson storage.

The lesson row is the cold-start source of truth for a room's board; the live
board in :mod:`app.websocket.manager` stays the hot path. Nothing here touches
cursors, hands, presence or sockets — those are transient by design.
"""

from datetime import datetime, timezone
import json
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.models import Lesson, LessonFile, Room, RoomMember, User
from app.graphs.annotations import annotation_target_error, canonical_annotation, parse_annotation, surface_geometry_error
from app.websocket.manager import room_manager
from app.graphs.schemas import (
    GRAPH_SCHEMA_VERSION,
    SUPPORTED_GRAPH_KINDS,
    GraphSpec,
    spec_envelope,
)
from app.graphs.validate import (
    build_meta,
    canonical_spec,
    utc_now_iso,
    validate_graph_collection,
)
from app.rooms import lifecycle as room_lifecycle
from app.lessons import files as lesson_files
from app.lessons.schemas import (
    ANNOTATIONS_SCHEMA_VERSION,
    CURRENT_LESSON_SCHEMA_VERSION,
    GRAPHS_SCHEMA_VERSION,
    MAX_ELEMENTS,
    MAX_PAYLOAD_BYTES,
    SUPPORTED_LESSON_SCHEMA_VERSIONS,
    LessonSaveRequest,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def load_lesson(db: Session, room_id: str) -> Lesson | None:
    return db.scalar(select(Lesson).where(Lesson.room_id == room_id))


def ensure_lesson(db: Session, room: Room) -> Lesson:
    """Return the room's lesson, creating an empty revision-0 anchor if needed.

    Image staging (B-07) uploads bytes before the manifest that references them
    is saved, and files are stored against a lesson row. A revision-0 anchor
    holds only staged bytes; the first accepted save advances it to revision 1
    exactly as before.
    """
    lesson = load_lesson(db, room.id)
    if lesson is not None:
        return lesson
    created = Lesson(
        room_id=room.id,
        title=room.name,
        created_by=room.owner_id,
        schema_version=CURRENT_LESSON_SCHEMA_VERSION,
        revision=0,
        board_state_json="[]",
        equations_json="[]",
        graphs_json="[]",
        graph_annotations_json="[]",
        notes="",
    )
    db.add(created)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = load_lesson(db, room.id)
        if existing is None:
            raise
        return existing
    db.refresh(created)
    return created


def require_lesson(db: Session, room: Room) -> Lesson:
    lesson = load_lesson(db, room.id)
    if lesson is None:
        raise HTTPException(
            status_code=404,
            detail="This classroom has no saved lesson yet.",
        )
    return lesson


def _equation_content(equation: dict[str, Any]) -> dict[str, Any]:
    # An older mobile/browser bundle may have persisted the OBJECT_MOVED
    # acknowledgement as if it were an editable field. Preserve other data.
    return {k: v for k, v in equation.items() if k not in {"acknowledged", "duplicate", "operationId"}}


def _dump_items(items) -> str:
    """Serialise scene items exactly as they are stored.

    ``allow_nan=False`` is a second line of defence: the schema rejects
    non-finite numbers, and if that ever regressed this would raise instead of
    writing a ``NaN`` literal that no JSON parser on the client can read.
    """
    return json.dumps(
        [item.model_dump() for item in items],
        separators=(",", ":"),
        allow_nan=False,
    )


def _dump_graphs(graphs: list[dict[str, Any]]) -> str:
    """Graph specs are stored exactly as validated, metadata included."""
    return json.dumps(graphs, separators=(",", ":"), allow_nan=False)


def canonicalise_graphs(
    graphs: list[dict[str, Any]],
    *,
    actor_id: str,
    stored: list[dict[str, Any]] | None = None,
    now: str | None = None,
) -> list[dict[str, Any]]:
    """Give every stored graph the same complete metadata the socket assigns.

    The durable copy must be indistinguishable from a live one, otherwise a
    lesson restored into a room would broadcast a spec with no ``revision`` and
    the first edit would have nothing to compare against. A graph of an unknown
    kind is passed through untouched — it is not ours to rewrite.
    """
    timestamp = now or utc_now_iso()
    stored_by_id: dict[str, dict[str, Any]] = {}
    for item in stored or []:
        identifier, _, _ = spec_envelope(item)
        if identifier is not None:
            stored_by_id[identifier] = item

    canonical: list[dict[str, Any]] = []
    for raw in graphs:
        identifier, version, kind = spec_envelope(raw)
        known = version == GRAPH_SCHEMA_VERSION and kind in SUPPORTED_GRAPH_KINDS
        if not known or identifier is None:
            canonical.append(raw)
            continue

        spec = GraphSpec.model_validate(raw)
        supplied = raw.get("meta") or {}
        previous = (stored_by_id.get(identifier) or {}).get("meta") or {}
        created_by = supplied.get("createdBy") or previous.get("createdBy") or actor_id
        created_at = supplied.get("createdAt") or previous.get("createdAt") or timestamp
        revision = supplied.get("revision") or previous.get("revision") or 1
        canonical.append(
            canonical_spec(
                spec,
                meta=build_meta(
                    created_by=str(created_by),
                    created_at=str(created_at),
                    updated_by=supplied.get("updatedBy"),
                    updated_at=supplied.get("updatedAt"),
                    revision=int(revision),
                ),
            )
        )
    return canonical


def canonicalise_annotations(
    annotations: list[dict[str, Any]],
    *,
    actor_id: str,
    actor_name: str,
    graphs: list[dict[str, Any]],
    stored: list[dict[str, Any]],
    authoritative: bool,
) -> list[dict[str, Any]]:
    targets = {item.get("id"): item for item in graphs}
    saved = {item.get("id"): item for item in stored}
    result: list[dict[str, Any]] = []
    for raw in annotations:
        annotation = parse_annotation(raw)
        target = targets.get(annotation.graphId)
        error = annotation_target_error(annotation, target)
        if error:
            if authoritative:
                # The lesson can omit a graph and its attached marks together.
                continue
            raise HTTPException(status_code=422, detail=error)
        if authoritative:
            result.append(raw)
            continue
        previous = saved.get(annotation.id)
        if previous is not None and previous.get("graphId") != annotation.graphId:
            raise HTTPException(status_code=422, detail="An annotation cannot change its target.")
        if previous is not None and previous.get("schemaVersion") == 2:
            # Version 2 edits are accepted through the revision-checked live channel.
            result.append(previous)
            continue
        if previous is None:
            if annotation.coordinateSpace in ("scene-screen", "scene-surface") and annotation.kind == "highlight":
                raise HTTPException(status_code=422, detail="Scene highlights are temporary.")
            error = surface_geometry_error(annotation, target)
            if error:
                raise HTTPException(status_code=422, detail=error)
        canonical = canonical_annotation(
            annotation,
            author_id=(previous or {}).get("authorId") or actor_id,
            author_name=(previous or {}).get("authorName") or actor_name,
            created_at=(previous or {}).get("createdAt") or utc_now_iso(),
        )
        if annotation.schemaVersion == 2:
            canonical["revision"] = 1
        result.append(canonical)
    return result


def _payload_bytes(payload: LessonSaveRequest, prior_notes: str = "") -> int:
    """Size of the payload exactly as it will be stored."""
    body = {
        "elements": [item.model_dump() for item in payload.elements],
        "equations": [item.model_dump() for item in payload.equations],
        "graphs": payload.graphs,
        "graph_annotations": payload.graph_annotations,
        "notes": payload.notes if "notes" in payload.model_fields_set else prior_notes,
    }
    return len(json.dumps(body, separators=(",", ":"), allow_nan=False).encode("utf-8"))


def _graph_validation_error(errors) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail={
            "code": "INVALID_GRAPH",
            "message": "One or more graphs are not valid.",
            "errors": [error.as_dict() for error in errors],
        },
    )


def validate_payload(
    payload: LessonSaveRequest,
    *,
    stored_graphs: list[dict[str, Any]] | None = None,
    prior_notes: str = "",
) -> None:
    """Bound the payload before anything is written.

    Runs before the row is touched, so a rejected save leaves the previously
    saved board exactly as it was.

    ``stored_graphs`` exists for one rule only: a graph of a kind this build does
    not understand may be carried through a save unchanged, but never introduced.
    """
    if payload.schema_version not in SUPPORTED_LESSON_SCHEMA_VERSIONS:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Unsupported lesson schema_version {payload.schema_version}; "
                "this server stores version "
                f"{CURRENT_LESSON_SCHEMA_VERSION} and accepts versions "
                f"{', '.join(str(version) for version in sorted(SUPPORTED_LESSON_SCHEMA_VERSIONS))}."
            ),
        )

    # A version-1 client cannot have produced graphs, so a non-empty list is a
    # malformed request rather than something to interpret. The same rule applies
    # to annotations below: a client that predates a collection cannot claim to
    # have produced it.
    if payload.schema_version == 1 and payload.graphs:
        raise HTTPException(
            status_code=422,
            detail="Lesson schema_version 1 cannot carry graphs; send version 2.",
        )

    if payload.schema_version < ANNOTATIONS_SCHEMA_VERSION and payload.graph_annotations:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Lesson schema_version {payload.schema_version} cannot carry graph "
                f"annotations; send version {ANNOTATIONS_SCHEMA_VERSION}."
            ),
        )

    if len(payload.elements) > MAX_ELEMENTS:
        raise HTTPException(
            status_code=413,
            detail=f"A lesson may hold at most {MAX_ELEMENTS} elements.",
        )

    if len(payload.equations) > MAX_ELEMENTS:
        raise HTTPException(
            status_code=413,
            detail=f"A lesson may hold at most {MAX_ELEMENTS} equations.",
        )

    graph_errors = validate_graph_collection(payload.graphs, stored=stored_graphs)
    if graph_errors:
        raise _graph_validation_error(graph_errors)

    size = _payload_bytes(payload, prior_notes)
    if size > MAX_PAYLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=(
                f"Lesson payload is {size} bytes; the limit is {MAX_PAYLOAD_BYTES}."
            ),
        )


def _stale_conflict(current_revision: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "STALE_LESSON",
            "message": "This lesson was saved by someone else. Reload before saving.",
            "current_revision": current_revision,
        },
    )


def save_lesson(
    db: Session,
    room: Room,
    user_id: str,
    payload: LessonSaveRequest,
    *,
    default_title: str,
) -> Lesson:
    """Create or replace the room's lesson, guarded by ``base_revision``.

    The guard is the *write itself*, not a read followed by a write: the update
    only matches a row still at ``base_revision``, so two requests that both read
    revision N cannot both advance it. The loser sees ``rowcount == 0`` and gets
    the documented 409 without touching any stored field.

    Creating the first lesson races the same way; the unique index on ``room_id``
    makes the second insert fail, which is reported as the same conflict.
    """
    # Read the stored graphs before validating: a graph kind this build does not
    # understand may only be preserved if it is already stored, unchanged.
    lesson = load_lesson(db, room.id)
    stored_graphs = _json_list(lesson.graphs_json) if lesson is not None else []
    validate_payload(payload, stored_graphs=stored_graphs, prior_notes=lesson.notes if lesson else "")

    board_items = [item.model_dump() for item in payload.elements]
    referenced_file_ids = lesson_files.referenced_file_ids(board_items)

    board_json = _dump_items(payload.elements)
    equations_json = json.dumps([_equation_content(item.model_dump()) for item in payload.equations],
                                separators=(",", ":"), allow_nan=False)
    graphs_json = _dump_graphs(
        canonicalise_graphs(payload.graphs, actor_id=user_id, stored=stored_graphs)
    )
    annotations_json = "[]"
    if payload.schema_version >= ANNOTATIONS_SCHEMA_VERSION:
        actor = db.get(User, user_id)
        live = room_manager.get_graph_annotation_revision(room.id) > 0
        annotations_json = _dump_graphs(canonicalise_annotations(
            room_manager.get_graph_annotations(room.id) if live else payload.graph_annotations,
            actor_id=user_id,
            actor_name=actor.name if actor is not None else "",
            graphs=payload.graphs,
            stored=_json_list(lesson.graph_annotations_json) if lesson is not None else [],
            authoritative=live,
        ))
    now = _utc_now()

    if lesson is None:
        if payload.base_revision != 0:
            raise _stale_conflict(0)
        created = Lesson(
            room_id=room.id,
            title=(payload.title or default_title).strip() or default_title,
            created_by=user_id,
            schema_version=payload.schema_version,
            revision=1,
            board_state_json=board_json,
            equations_json=equations_json,
            graphs_json=graphs_json,
            graph_annotations_json=annotations_json,
            notes=payload.notes,
            updated_at=now,
        )
        db.add(created)
        # Attachment completeness is decided inside the lesson's transaction
        # (B-07): staged files this manifest references become committed with
        # the row, and ids with no stored bytes are reported back instead of
        # being silently accepted as durable.
        try:
            db.flush()
            missing = lesson_files.sync_attachments(db, created.id, referenced_file_ids)
            db.commit()
        except IntegrityError:
            # Another request created the lesson between our read and our insert.
            db.rollback()
            existing = load_lesson(db, room.id)
            raise _stale_conflict(existing.revision if existing is not None else 0)
        db.refresh(created)
        created.missing_file_ids = missing  # type: ignore[attr-defined]
        room_manager.record_durable_board(
            room.id, board_items, equations=_json_list(equations_json),
            graphs=_json_list(graphs_json), annotations=_json_list(annotations_json),
            revision=1, complete=not missing,
        )
        return created

    values: dict[str, Any] = {
        "board_state_json": board_json,
        "equations_json": equations_json,
        # A save from a client that predates a collection cannot see it, so it must
        # not delete it. Each collection is gated on *its own* threshold, never on
        # CURRENT_LESSON_SCHEMA_VERSION: a version-2 client still owns its graphs
        # after a version-3 field is added.
        "graphs_json": graphs_json
        if payload.schema_version >= GRAPHS_SCHEMA_VERSION
        else lesson.graphs_json,
        "graph_annotations_json": annotations_json
        if payload.schema_version >= ANNOTATIONS_SCHEMA_VERSION
        else lesson.graph_annotations_json,
        # Never downgrade the row: if it already holds annotations, it is a
        # version-3 record even when an older client wrote the rest of it.
        "schema_version": max(payload.schema_version, lesson.schema_version),
        "notes": payload.notes if "notes" in payload.model_fields_set else lesson.notes,
        "revision": Lesson.revision + 1,
        "updated_at": now,
    }
    if payload.title is not None:
        values["title"] = payload.title.strip() or lesson.title

    result = db.execute(
        update(Lesson)
        .where(Lesson.id == lesson.id, Lesson.revision == payload.base_revision)
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.rollback()
        current = load_lesson(db, room.id)
        raise _stale_conflict(current.revision if current is not None else 0)

    missing = lesson_files.sync_attachments(db, lesson.id, referenced_file_ids)

    try:
        db.commit()
    except Exception:
        # Never leave the session holding a partial write.
        db.rollback()
        raise
    db.expire_all()
    refreshed = load_lesson(db, room.id)
    assert refreshed is not None
    refreshed.missing_file_ids = missing  # type: ignore[attr-defined]
    # Use the exact committed values (including fields a legacy writer did
    # not replace), not the current live layer or a refreshed later revision.
    room_manager.record_durable_board(
        room.id, board_items, equations=_json_list(equations_json),
        graphs=_json_list(values["graphs_json"]),
        annotations=_json_list(values["graph_annotations_json"]),
        revision=payload.base_revision + 1, complete=not missing,
    )
    return refreshed


def clear_lesson_content(db: Session, room_id: str, owner_id: str) -> int | None:
    """Commit an owner-confirmed clear before any live client sees success.

    The row lock serialises with session ending; the new lesson revision rejects
    stale saves captured before the clear. Keep identity, title, notes and schema.
    Even a never-saved room needs a revision boundary against its first autosave.
    """
    mutable_room = db.execute(
        update(Room)
        .where(Room.id == room_id, Room.owner_id == owner_id,
               Room.active.is_(True), Room.status == room_lifecycle.ACTIVE)
        .values(board_had_content=False)
        .returning(Room.name)
    ).scalar_one_or_none()
    if mutable_room is None:
        return None
    now = _utc_now()
    updated = db.execute(
        update(Lesson)
        .where(Lesson.room_id == room_id)
        .values(
            board_state_json="[]", equations_json="[]", graphs_json="[]",
            graph_annotations_json="[]", revision=Lesson.revision + 1, updated_at=now,
        )
        .returning(Lesson.id, Lesson.revision)
    ).one_or_none()
    if updated is None:
        lesson = Lesson(
            room_id=room_id, title=mutable_room, created_by=owner_id,
            schema_version=CURRENT_LESSON_SCHEMA_VERSION, revision=1,
            board_state_json="[]", equations_json="[]", graphs_json="[]",
            graph_annotations_json="[]", notes="", updated_at=now,
        )
        db.add(lesson)
        db.flush()
        lesson_id, revision = lesson.id, lesson.revision
    else:
        lesson_id, revision = updated
    lesson_files.sync_attachments(db, lesson_id, set())
    db.commit()
    room_manager.record_durable_board(room_id, [], revision=revision)
    return revision


def duplicate_lesson(
    db: Session,
    source_lesson: Lesson,
    source_room: Room,
    user_id: str,
) -> tuple[Room, Lesson]:
    """Copy a lesson into a new classroom owned by the caller.

    A lesson *is* a room in this model (one lesson per room, enforced by a unique
    index), so a duplicate is a new room plus a new lesson — never two rooms
    pointing at one mutable record. The copy gets its own identity, revision and
    timestamps; the original is untouched.

    Deliberately not copied: members, invitations, denials, and any live state
    (board, cursors, hands, sockets). The new classroom starts empty apart from
    its owner, which is what "a separate copy" has to mean — carrying another
    person's access into a new room would be a privilege leak. The join policy is
    not copied either: a copy starts ``OPEN``, because who may enter a room is a
    decision for whoever hosts it.
    """
    # Imported here: the rooms module owns room-code generation, and a module
    # level import would make the two routers depend on each other.
    from app.rooms.router import _generate_unique_room_code

    room = Room(
        room_code=_generate_unique_room_code(db),
        name=f"{source_room.name} (copy)"[:120],
        subject=source_room.subject,
        owner_id=user_id,
        active=True,
    )
    db.add(room)
    db.flush()

    db.add(
        RoomMember(
            room_id=room.id,
            user_id=user_id,
            role="MEMBER",
            admission_status="ADMITTED",
            can_view=True,
            can_write=True,
            can_highlight=True,
        )
    )

    lesson = Lesson(
        room_id=room.id,
        title=f"Copy of {source_lesson.title}"[:160],
        created_by=user_id,
        schema_version=source_lesson.schema_version,
        # Independent revision: the copy is a fresh lesson, not a branch of the
        # original's history.
        revision=1,
        board_state_json=source_lesson.board_state_json,
        equations_json=source_lesson.equations_json,
        graphs_json=source_lesson.graphs_json,
        graph_annotations_json=source_lesson.graph_annotations_json,
        notes=source_lesson.notes,
        archived=False,
        updated_at=_utc_now(),
    )
    db.add(lesson)
    db.flush()

    for source_file in db.scalars(
        select(LessonFile).where(LessonFile.lesson_id == source_lesson.id)
    ).all():
        db.add(
            LessonFile(
                lesson_id=lesson.id,
                file_id=source_file.file_id,
                mime_type=source_file.mime_type,
                byte_size=source_file.byte_size,
                content=source_file.content,
                content_hash=source_file.content_hash,
                committed=source_file.committed,
            )
        )

    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(room)
    db.refresh(lesson)
    return room, lesson


def rename_lesson(db: Session, lesson: Lesson, title: str) -> Lesson:
    lesson.title = title.strip()
    lesson.updated_at = _utc_now()
    db.commit()
    db.refresh(lesson)
    return lesson


def set_archived(db: Session, lesson: Lesson, archived: bool) -> Lesson:
    lesson.archived = archived
    lesson.updated_at = _utc_now()
    db.commit()
    db.refresh(lesson)
    return lesson


def delete_lesson(db: Session, lesson: Lesson) -> None:
    db.delete(lesson)
    db.commit()


def _json_list(raw: str) -> list[dict[str, Any]]:
    """Decode stored JSON defensively; a corrupt row must not 500 the endpoint."""
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return []
    return value if isinstance(value, list) else []


def to_response(lesson: Lesson, room: Room) -> dict[str, Any]:
    return {
        "id": lesson.id,
        "room_id": room.id,
        "room_code": room.room_code,
        "title": lesson.title,
        "schema_version": lesson.schema_version,
        "revision": lesson.revision,
        "archived": lesson.archived,
        "elements": _json_list(lesson.board_state_json),
        "equations": [_equation_content(eq) for eq in _json_list(lesson.equations_json) if isinstance(eq, dict)],
        "graphs": _json_list(lesson.graphs_json),
        "graph_annotations": _json_list(lesson.graph_annotations_json),
        "notes": lesson.notes,
        "created_at": lesson.created_at,
        "updated_at": lesson.updated_at,
        "missing_file_ids": list(getattr(lesson, "missing_file_ids", []) or []),
    }


def to_summary(lesson: Lesson, room: Room) -> dict[str, Any]:
    return {
        "id": lesson.id,
        "room_id": room.id,
        "room_code": room.room_code,
        "title": lesson.title,
        "revision": lesson.revision,
        "archived": lesson.archived,
        "element_count": len(_json_list(lesson.board_state_json)),
        "updated_at": lesson.updated_at,
    }
