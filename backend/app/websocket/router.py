import asyncio
import hashlib
import json
import logging
import math
import re
import time
import uuid
from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, NamedTuple

import anyio
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status
from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth.ws_tickets import TicketGrant, ticket_store
from app.core import limits
from app.database.models import Lesson, Room, RoomMember, User
from app.database.session import get_db
from app.equations.router import validate_latex_expression
from app.rooms import lifecycle as room_lifecycle
from app.graphs.annotations import (
    ScenePointer,
    annotation_target_error,
    canonical_annotation,
    parse_annotation,
    total_points,
    validate_annotation,
)
from app.graphs.grammar import GraphError
from app.websocket.board_sync import (
    BOARD_KINDS,
    BOARD_MODES,
    BoardSyncError,
    board_operation_digest,
    merge_board_elements,
    parse_strict_json,
    validate_board_elements,
    validate_changed_element_ids,
)
from app.graph3d.camera import camera_geometry_issue
from app.graph3d.schemas import SCENE_3D_KIND
from app.graphs.schemas import CARTESIAN_2D_KIND, GraphSpec, GraphView, spec_envelope
from app.graphs.validate import (
    build_meta,
    canonical_spec,
    clamp_view,
    spec_matches,
    utc_now_iso,
    validate_any_graph,
    graph_model,
    canonical_graph,
    graph_event_max_bytes,
    legacy_notation_fields,
)
from app.permissions.service import (
    can_member_highlight,
    can_member_write,
    get_room_member,
)
from app.rooms import policy as room_policy
from app.websocket.annotation_commands import AnnotationConflict, apply_annotation_command
from app.websocket.highlight_validation import (
    HighlightValidationError,
    validate_highlight_budget,
    validate_highlight_list,
    validate_highlight_stroke,
    validate_laser_payload,
)
from app.websocket.manager import room_manager

router = APIRouter(tags=["websocket"])

_protocol_logger = logging.getLogger("mathclass.protocol")

# Stroke and gesture ids are client-generated but must stay short, printable
# and collision-safe inside in-memory dictionaries.
_HIGHLIGHT_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")

# Identifies this server process. A client that sees the epoch change knows the
# server restarted and that any in-memory board state is gone.
SERVER_EPOCH = uuid.uuid4().hex


def _restore_virgin_lesson_layers(db: Session, room: Room) -> None:
    """An admitted peer can arrive first after restart. Restore one coherent
    canonical collection before sending its snapshot. Never hydrate a touched
    layer, including an intentionally empty one; never broadcast a local draft.
    """
    from app.lessons.service import load_lesson, to_response

    room_id = room.id
    evidence = room_manager.lesson_recovery_evidence(room_id)
    revisions = evidence["revisions"]
    if evidence["lastClearRevision"] is not None or all(revisions.values()):
        return
    revision = db.scalar(select(Lesson.revision).where(Lesson.room_id == room_id))
    if not revision or room_manager.hydrated_lesson_revision(room_id) == revision:
        return
    lesson = load_lesson(db, room_id)
    if lesson is None or lesson.revision == 0:
        return
    saved = to_response(lesson, room)
    current_native, _ = room_manager.get_snapshot(room_id)
    restored = {
        "elements": current_native if revisions["elements"] else saved["elements"],
        "equations": room_manager.get_equations(room_id) if revisions["equations"] else saved["equations"],
        "graphs": room_manager.get_graphs(room_id) if revisions["graphs"] else saved["graphs"],
        "graph_annotations": room_manager.get_graph_annotations(room_id) if revisions["graphAnnotations"] else saved["graph_annotations"],
    }
    ids = {g["id"]: g for g in restored["graphs"] if isinstance(g, dict) and isinstance(g.get("id"), str)}
    marks = [raw for raw in restored["graph_annotations"] if isinstance(raw, dict)
             and not validate_annotation(raw)
             and annotation_target_error(parse_annotation(raw), ids.get(raw.get("graphId"))) is None]
    restored["graph_annotations"] = marks
    if room_manager.serialized_size(restored) + room_manager.serialized_size(room_manager.get_highlights(room_id)) > limits.ROOM_SNAPSHOT_MAX_BYTES:
        return  # Retain the durable copy; the room's live-state budget is still enforced.
    if not revisions["elements"] and restored["elements"]:
        room_manager.update_snapshot(room_id, restored["elements"])
    if not revisions["equations"]:
        for equation in restored["equations"]:
            room_manager.add_equation(room_id, equation)
    if not revisions["graphs"]:
        for graph in ids.values():
            room_manager.put_graph(room_id, graph, created=True)
    if not revisions["graphAnnotations"] and marks:
        room_manager.set_graph_annotations(room_id, marks)
    room_manager.mark_lesson_hydrated(room_id, lesson.revision)


def _lesson_recovery_evidence(websocket: WebSocket, room_id: str) -> dict[str, Any]:
    # A revision, not a copy of a private lesson or its notes. The live snapshot
    # is constructed on this event-loop turn; no await separates its layers.
    with _open_db(websocket) as db:
        revision = db.scalar(select(Lesson.revision).where(Lesson.room_id == room_id))
    return {"epoch": SERVER_EPOCH, "observedRevision": revision or 0,
            **room_manager.lesson_recovery_evidence(room_id)}


def _snapshot_metadata(had_content: bool, elements: list[Any]) -> dict[str, Any]:
    """Authority metadata attached to every snapshot.

    ``stateLost`` is the honest signal: the room previously held content
    (recorded in the database) but this process has none, so the board was lost
    with the previous process. Clients must surface this, not paper over it.
    """
    return {
        "authority": "server",
        "epoch": SERVER_EPOCH,
        "stateLost": bool(had_content) and len(elements) == 0,
    }


@contextmanager
def _open_db(websocket: WebSocket) -> Generator[Session, None, None]:
    provider = websocket.app.dependency_overrides.get(get_db, get_db)
    gen = provider()
    db = next(gen)
    try:
        yield db
    finally:
        try:
            next(gen)
        except StopIteration:
            pass


# How long a freshly accepted socket may wait for its AUTH frame. A client that
# connects and says nothing must not hold a slot indefinitely.
AUTH_FRAME_TIMEOUT_SECONDS = 10.0

# Client -> server events we accept on an admitted classroom socket. Anything
# else is answered with a protocol error instead of being silently ignored.
SUPPORTED_CLIENT_EVENTS = frozenset(
    {
        "PING",
        "BOARD_REQUEST",
        "BOARD_UPDATE",
        "BOARD_CLEAR",
        "HIGHLIGHT_UPDATE",
        "SCENE_POINTER",
        "HIGHLIGHT_REMOVE",
        "HIGHLIGHT_CLEAR_ALL",
        "HIGHLIGHT_STROKE_ADD",
        "LASER_POINTS",
        "EQUATION_CREATED",
        "OBJECT_MOVED",
        "OBJECT_DELETED",
        "GRAPH_CREATED",
        "GRAPH_UPDATED",
        "GRAPH_DELETED",
        "GRAPH_VIEW_PUSH",
        "GRAPH_PLACEMENT_PREVIEW",
        "GRAPH_INSPECTION",
        "CLASS_PRESENTATION",
        "GRAPH_ANNOTATION_PREVIEW",
        "GRAPH_CAMERA_PUSH",
        "GRAPH_ANNOTATION_COMMAND",
        "GRAPH_ANNOTATION_ADDED",
        "GRAPH_ANNOTATION_REMOVED",
        "RAISE_HAND",
        "LOWER_HAND",
        "RESOLVE_HAND",
        "CURSOR_MOVE",
    }
)

# Cursors are a live signal, not data: they are relayed and dropped, never stored
# and never included in a snapshot. This floor stops one client from turning the
# room socket into a broadcast amplifier; the client throttles well above it.
CURSOR_MIN_INTERVAL_SECONDS = 0.04
_cursor_monotonic = time.monotonic

# Scene coordinates are unbounded, so a hostile value could produce absurd SVG
# geometry on every other client. Anything beyond this is rejected outright.
CURSOR_MAX_ABS_COORDINATE = 1_000_000.0


async def _read_auth_ticket(websocket: WebSocket) -> str | None:
    """Read the first frame and return its ticket, or None if it is not valid AUTH.

    The ticket arrives here rather than in the URL so it never lands in an access
    log or proxy record.
    """
    try:
        raw_text = await asyncio.wait_for(
            websocket.receive_text(), timeout=AUTH_FRAME_TIMEOUT_SECONDS
        )
    except (asyncio.TimeoutError, WebSocketDisconnect, RuntimeError):
        return None

    try:
        message = json.loads(raw_text)
    except (TypeError, ValueError):
        return None

    if not isinstance(message, dict) or message.get("type") != "AUTH":
        return None
    ticket = message.get("ticket")
    if not isinstance(ticket, str) or not ticket:
        return None
    return ticket


class _SessionExpired(Exception):
    pass


async def _receive_text_or_expire(websocket: WebSocket, grant: TicketGrant) -> str:
    remaining = grant.session_expires_at - time.time()
    if remaining <= 0:
        raise _SessionExpired()
    try:
        return await asyncio.wait_for(websocket.receive_text(), timeout=remaining)
    except asyncio.TimeoutError:
        raise _SessionExpired() from None


async def _close_revoked_connection(websocket: WebSocket) -> None:
    try:
        await websocket.close(
            code=status.WS_1008_POLICY_VIOLATION, reason="Session revoked or expired"
        )
    except Exception:
        pass


def _session_is_current(websocket: WebSocket, user_id: str, db: Session | None = None) -> bool:
    grant = getattr(websocket.state, "session_grant", None)
    if not isinstance(grant, TicketGrant):
        return False
    if grant.user_id != user_id or time.time() >= grant.session_expires_at:
        return False
    if db is not None:
        user = db.get(User, user_id)
        return user is not None and user.token_version == grant.token_version
    with _open_db(websocket) as fresh_db:
        user = fresh_db.get(User, user_id)
        return user is not None and user.token_version == grant.token_version


async def _reject_connection(websocket: WebSocket) -> None:
    """Close without disclosing which check failed.

    Authentication, room lookup, and membership all produce the same reason so a
    socket cannot be used to probe which classroom codes exist.
    """
    try:
        await websocket.close(
            code=status.WS_1008_POLICY_VIOLATION, reason="Unauthorized"
        )
    except Exception:
        pass


async def _send_protocol_error(
    websocket: WebSocket,
    room_code: str,
    code: str,
    message: str,
    *,
    annotation_id: str | None = None,
    graph_id: str | None = None,
    equation_id: str | None = None,
    operation_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Report a protocol problem without breaking the connection.

    Documented policy: malformed or unsupported frames get an ERROR event and the
    socket stays open, so a single bad message cannot tear down presence state.

    ``annotation_id`` is echoed only when a refusal concerns one annotation. The
    sender is excluded from the broadcast of its own mark, so without this the
    client has no way to know *which* optimistic mark to take back — it would
    keep a mark the room never accepted. ``graph_id`` does the same for a refused
    graph create: the client must know which of its copies the room deleted.
    """
    payload: dict[str, Any] = {"code": code, "message": message}
    if annotation_id is not None:
        payload["annotationId"] = annotation_id
    if graph_id is not None:
        payload["graphId"] = graph_id
    if equation_id is not None:
        payload["equationId"] = equation_id
    if operation_id is not None:
        payload["operationId"] = operation_id
    if details:
        for key, value in details.items():
            payload.setdefault(key, value)
    try:
        await websocket.send_json(
            {
                "type": "ERROR",
                "roomId": room_code,
                "senderId": "server",
                "payload": payload,
            }
        )
    except Exception:
        pass


def _graph_operation_digest(raw_graph: Any) -> str:
    """A stable identity for the mutation an operation id names.

    Two frames with the same operation id and the same digest are the same
    mutation, so the second is a retransmission. A different digest under one
    operation id is a client bug that must never apply as a second write.
    """
    # Only the host presentation event writes these fields. Content retries
    # may carry an updated copy of the class view without changing the edit.
    content = {k: v for k, v in raw_graph.items() if k not in
               ("presentationView", "presentationCamera", "presentationRevision")} if isinstance(raw_graph, dict) else raw_graph
    encoded = json.dumps(
        content, sort_keys=True, separators=(",", ":"), default=str
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def _parse_operation_id(payload: dict[str, Any]) -> tuple[bool, str | None]:
    """Return (valid, operationId); absent or null means an unacknowledged frame."""
    raw = payload.get("operationId")
    if raw is None:
        return True, None
    if (
        not isinstance(raw, str)
        or not raw.strip()
        or len(raw) > 128
        or any(ord(char) < 32 or ord(char) == 127 for char in raw)
    ):
        return False, None
    return True, raw


def _lifecycle_digest(event: str, body: Any) -> str:
    encoded = json.dumps(
        {"event": event, "body": body},
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


async def _send_graph_update_ack(
    websocket: WebSocket,
    room_code: str,
    payload: dict[str, Any],
    *,
    graph_id: str,
    revision: int,
    applied: bool,
) -> None:
    """Confirm one named GRAPH_UPDATED to its sender only.

    The room never echoes a sender's own broadcast back, so without this ack the
    writer only ever learns its write landed by guessing from other users'
    frames. The operationId is the write's identity; the revision is the
    authoritative number the room stored.
    """
    operation_id = payload.get("operationId")
    if not isinstance(operation_id, str) or not operation_id:
        return
    await websocket.send_json(
        {
            "type": "GRAPH_UPDATE_ACK",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "operationId": operation_id[:128],
                "graphId": graph_id,
                "revision": revision,
                "applied": applied,
            },
        }
    )


async def _reject_event(
    websocket: WebSocket,
    room_code: str,
    *,
    code: str,
    message: str,
    event: str,
    user_id: str,
    room_id: str,
    size_bytes: int | None = None,
    annotation_id: str | None = None,
    graph_id: str | None = None,
    equation_id: str | None = None,
    operation_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Reject a frame and record safe metadata only.

    Logs the event type, measured size, and identifiers - never the payload, which
    can contain student work or an entire board scene.
    """
    _protocol_logger.info(
        "ws_event_rejected code=%s event=%s bytes=%s user_id=%s room_id=%s",
        code,
        event,
        size_bytes if size_bytes is not None else "-",
        user_id,
        room_id,
    )
    await _send_protocol_error(
        websocket,
        room_code,
        code,
        message,
        annotation_id=annotation_id,
        graph_id=graph_id,
        equation_id=equation_id,
        operation_id=operation_id,
        details=details,
    )


async def _send_graph_errors(
    websocket: WebSocket,
    room_code: str,
    *,
    code: str,
    message: str,
    errors: list[GraphError],
) -> None:
    """Answer with the structured error list the editor underlines."""
    try:
        await websocket.send_json(
            {
                "type": "ERROR",
                "roomId": room_code,
                "senderId": "server",
                "payload": {
                    "code": code,
                    "message": message,
                    "errors": [error.as_dict() for error in errors],
                },
            }
        )
    except Exception:
        pass


async def _admit_graph_event(
    websocket: WebSocket,
    room_code: str,
    room_id: str,
    user_id: str,
    event: str,
    payload: dict[str, Any],
    max_bytes: int | None = None,
    *, bucket: str = "wsgraph",
) -> bool:
    """Per-event size ceiling and a rate limit of its own.

    Graph edits are throttled on a dedicated bucket so a slider drag cannot
    exhaust the budget for ``BOARD_UPDATE`` on the same connection.

    The ceiling depends on the kind: a 3D scene carries a range, a camera and up to
    eight objects with their own domains, so it is judged against the 3D budget
    rather than being refused by the 2D one.
    """
    ceiling = max_bytes if max_bytes is not None else limits.GRAPH_EVENT_MAX_BYTES
    size = room_manager.serialized_size(payload)
    if size > ceiling:
        await _reject_event(
            websocket,
            room_code,
            code="GRAPH_LIMIT_EXCEEDED",
            message=(
                f"A graph event may be at most {ceiling} bytes."
            ),
            event=event,
            user_id=user_id,
            room_id=room_id,
            size_bytes=size,
        )
        return False

    if not limits.limiter.check(
        f"{bucket}:{room_id}:{user_id}",
        capacity=limits.GRAPH_UPDATE_BURST,
        refill_per_second=limits.GRAPH_UPDATE_RATE_PER_SECOND,
    ):
        await _reject_event(
            websocket,
            room_code,
            code="RATE_LIMITED",
            message="Too many graph updates; slow down.",
            event=event,
            user_id=user_id,
            room_id=room_id,
            size_bytes=size,
        )
        return False

    return True


async def _admit_inbound_frame(    websocket: WebSocket,
    room_code: str,
    limit_key: str,
    raw_text: str,
) -> bool:
    """Apply the payload ceiling and per-connection rate limit.

    Returns False when the frame was rejected and the caller should skip it. Both
    checks are non-fatal by design: a single oversized or rapid frame must not
    drop a participant's session, so the socket stays open and only the offending
    frame is discarded.
    """
    if len(raw_text.encode("utf-8")) > limits.WS_MAX_MESSAGE_BYTES:
        _protocol_logger.info(
            "ws_frame_rejected code=MESSAGE_TOO_LARGE scope=%s", limit_key
        )
        await _send_protocol_error(
            websocket,
            room_code,
            "MESSAGE_TOO_LARGE",
            "Message exceeds the maximum allowed size.",
        )
        return False

    if not limits.limiter.check(
        limit_key,
        capacity=limits.WS_MESSAGE_BURST,
        refill_per_second=limits.WS_MESSAGE_RATE_PER_SECOND,
    ):
        _protocol_logger.info("ws_frame_rejected code=RATE_LIMITED scope=%s", limit_key)
        await _send_protocol_error(
            websocket,
            room_code,
            "RATE_LIMITED",
            "Too many messages; slow down.",
        )
        return False

    return True


async def _cleanup_admitted_connection(
    room_id: str,
    room_code: str,
    user_id: str,
    websocket: WebSocket,
) -> None:
    """Remove the socket and announce departure exactly once.

    Runs from a ``finally`` block, so it executes for disconnects, protocol
    faults, and unexpected exceptions alike. ``disconnect`` returns True only
    when this call removed the user's last socket, which keeps the broadcasts
    idempotent when a host has already evicted the participant.
    """
    fully_offline = room_manager.disconnect(room_id, user_id, websocket)
    if not fully_offline:
        return

    remaining_ids = room_manager.get_online_user_ids(room_id)
    await room_manager.broadcast_to_room(
        room_id,
        {
            "type": "LEAVE_ROOM",
            "roomId": room_code,
            "senderId": user_id,
            "payload": {"userId": user_id, "onlineUserIds": remaining_ids},
        },
    )
    await room_manager.broadcast_to_room(
        room_id,
        {
            "type": "USER_PRESENCE",
            "roomId": room_code,
            "senderId": "server",
            "payload": {"onlineUserIds": remaining_ids, "refreshMembers": False},
        },
    )

    # A student who has gone offline cannot be waiting for help. Drop the request
    # so the teacher's queue does not accumulate ghosts.
    if room_manager.clear_hand(room_id, user_id):
        await room_manager.broadcast_hand_state(room_id, room_code, actor_id="server")


def _finite_float(value: Any, default: float) -> float | None:
    """Coerce a client-supplied number, rejecting anything not finite.

    ``float("abc")`` raises, and JSON permits ``NaN``/``Infinity``, which Python
    parses happily but cannot serialise back to strict JSON. Both used to reach
    the broadcast path, where a bad value either tore the sender's socket down or
    poisoned every other client's state. Returning ``None`` lets the caller
    answer with a protocol error instead.
    """
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    return number


def _find_ws_room(db: Session, room_identifier: str) -> Room | None:
    normalized = room_identifier.strip().upper()
    return db.scalar(
        select(Room).where(
            or_(
                Room.id == room_identifier.strip(),
                Room.room_code == normalized,
            )
        )
    )


def _room_had_content(websocket: WebSocket, room_id: str) -> bool:
    """Read the persisted "this room once had a board" marker."""
    with _open_db(websocket) as db:
        room = db.get(Room, room_id)
        return bool(room.board_had_content) if room is not None else False


def _mark_room_had_content(websocket: WebSocket, room_id: str) -> None:
    """Persist the marker once, so a later restart is recognisable as a loss."""
    with _open_db(websocket) as db:
        room = db.get(Room, room_id)
        if room is not None and not room.board_had_content:
            room.board_had_content = True
            db.commit()


class _FreshMember(NamedTuple):
    """A membership re-read from the database, together with its room.

    The room travels with the membership because whether someone may write or
    highlight is a question about ownership of *that room*, not a property of the
    person. Both rows are loaded in one session so the check costs one round trip.
    The room is detached afterwards but only its already-loaded ``owner_id`` is
    read, so no lazy load is triggered.
    """

    member: RoomMember
    room: Room


def _validated_camera(raw: Any) -> dict[str, Any] | None:
    """A camera payload the client may trust, or None.

    The server does not render, so this is not a geometry check — it is a check that
    the numbers a participant will be moved to are finite and form a usable camera.
    A NaN position would blank every screen in the room at once, which is a much
    worse failure than a refused frame.
    """
    if not isinstance(raw, dict):
        return None
    position = raw.get("position")
    target = raw.get("target")
    up = raw.get("up", [0, 0, 1])
    projection = raw.get("projection", "perspective")
    fov = raw.get("fov", 45)

    def triple(value: Any) -> tuple[float, float, float] | None:
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            return None
        if not all(isinstance(item, (int, float)) and not isinstance(item, bool) for item in value):
            return None
        numbers = tuple(float(item) for item in value)
        if not all(math.isfinite(item) for item in numbers):
            return None
        if any(abs(item) > limits.GRAPH3D_MAX_ABS_COORDINATE for item in numbers):
            return None
        return numbers  # type: ignore[return-value]

    position_tuple = triple(position)
    target_tuple = triple(target)
    up_tuple = triple(up)
    if position_tuple is None or target_tuple is None or up_tuple is None:
        return None
    issue = camera_geometry_issue(position_tuple, target_tuple, up_tuple)
    if issue == "up":
        # Live top views may use an older exact z-axis pose. Normalize the
        # basis to the least parallel axis, matching the local renderer.
        axis = min(range(3), key=lambda i: abs(position_tuple[i] - target_tuple[i]))
        up_tuple = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))[axis]
        issue = camera_geometry_issue(position_tuple, target_tuple, up_tuple)
    if issue:
        return None
    if projection not in ("perspective", "orthographic"):
        return None
    if not isinstance(fov, (int, float)) or isinstance(fov, bool):
        return None
    if not math.isfinite(float(fov)) or not 1 <= float(fov) <= 120:
        return None
    return {
        "position": list(position_tuple),
        "target": list(target_tuple),
        "up": list(up_tuple),
        "projection": projection,
        "fov": float(fov),
    }


def _check_member_in_fresh_session(
    websocket: WebSocket,
    room_id: str,
    user_id: str,
) -> _FreshMember | None:
    """Re-read the caller's membership on every privileged event.

    Permissions can change mid-session, so nothing about the connection handshake
    is trusted here.
    """
    with _open_db(websocket) as db:
        if not _session_is_current(websocket, user_id, db):
            return None
        member = get_room_member(db, room_id, user_id)
        if member is None:
            return None
        room = db.get(Room, room_id)
        if room is None:
            return None
        return _FreshMember(member=member, room=room)


def _waiting_entry_expired(websocket: WebSocket, room_id: str, user_id: str) -> bool:
    """Drop a stale waiting row and report whether it was expired/missing."""
    cutoff = datetime.now(timezone.utc) - timedelta(
        minutes=limits.WAITING_ENTRY_TTL_MINUTES
    )
    with _open_db(websocket) as db:
        member = db.scalar(
            select(RoomMember).where(
                RoomMember.room_id == room_id,
                RoomMember.user_id == user_id,
                RoomMember.admission_status == "WAITING",
            )
        )
        if member is None:
            return True
        joined_at = member.joined_at
        if joined_at.tzinfo is None:
            joined_at = joined_at.replace(tzinfo=timezone.utc)
        if joined_at >= cutoff:
            return False
        db.delete(member)
        db.commit()
        return True


async def _send_waiting_expired(websocket: WebSocket, room_code: str) -> None:
    await websocket.send_json(
        {
            "type": "ADMISSION_DECISION",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "status": "EXPIRED",
                "code": "WAITING_EXPIRED",
                "message": (
                    f"Your waiting-room request expired after "
                    f"{limits.WAITING_ENTRY_TTL_MINUTES} minutes. Join the room again."
                ),
            },
        }
    )
    await websocket.close(code=4001, reason="Waiting request expired.")


async def _handle_waiting_socket(
    websocket: WebSocket,
    canonical_room_id: str,
    room_code: str,
    user_id: str,
) -> None:
    grant = websocket.state.session_grant
    if _waiting_entry_expired(websocket, canonical_room_id, user_id):
        await _send_waiting_expired(websocket, room_code)
        return
    refusal = room_manager.connection_refusal_reason(canonical_room_id, user_id)
    if refusal:
        await websocket.send_json(
            {
                "type": "ERROR",
                "roomId": room_code,
                "senderId": "server",
                "payload": {"code": "CONNECTION_CAPACITY", "message": refusal},
            }
        )
        await websocket.close(code=1013, reason=refusal[:120])
        return
    await room_manager.connect_waiting(canonical_room_id, user_id, websocket)
    try:
        await websocket.send_json(
            {
                "type": "WAITING_STATUS",
                "roomId": room_code,
                "senderId": "server",
                "payload": {"status": "WAITING"},
            }
        )

        while True:
            try:
                raw_text = await _receive_text_or_expire(websocket, grant)
            except _SessionExpired:
                await _close_revoked_connection(websocket)
                break
            if not _session_is_current(websocket, user_id):
                await _close_revoked_connection(websocket)
                break
            if not await _admit_inbound_frame(
                websocket, room_code, f"ws-wait:{canonical_room_id}:{user_id}", raw_text
            ):
                continue
            try:
                raw_message = json.loads(raw_text)
            except (TypeError, ValueError):
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "INVALID_MESSAGE",
                    "Message must be valid JSON.",
                )
                continue
            if not isinstance(raw_message, dict):
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "INVALID_MESSAGE",
                    "Message must be a JSON object.",
                )
                continue
            if raw_message.get("type") == "PING":
                if _waiting_entry_expired(websocket, canonical_room_id, user_id):
                    await _send_waiting_expired(websocket, room_code)
                    break
                await websocket.send_json(
                    {
                        "type": "PONG",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {},
                    }
                )
                continue
            # Waiting-room sockets remain restricted: anything other than PING is
            # refused, so an unadmitted participant cannot read board state.
            await _send_protocol_error(
                websocket,
                room_code,
                "WAITING_ADMISSION",
                "Waiting for the host to admit you to the classroom.",
            )
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        # Same rule as the admitted loop: a malformed frame must never escape and
        # leave the socket registered, but the fault must be visible in logs.
        _protocol_logger.warning(
            "ws_waiting_fault error=%s user_id=%s room_id=%s",
            type(exc).__name__,
            user_id,
            canonical_room_id,
        )
    finally:
        room_manager.disconnect_waiting(canonical_room_id, user_id, websocket)


@router.websocket("/ws/rooms/{room_id}")
async def room_websocket(websocket: WebSocket, room_id: str) -> None:
    """Open a classroom socket.

    Handshake (breaking change from the old ``?token=<jwt>`` form):

    1. The server accepts the connection.
    2. The client must send ``{"type": "AUTH", "ticket": "<ticket>"}`` as its very
       first frame, within ``AUTH_FRAME_TIMEOUT_SECONDS``.
    3. The ticket is redeemed once; unknown, expired, reused, or signed-out
       tickets are rejected with a generic 1008 close.

    No credential appears in the request URL, so nothing sensitive is written to
    access logs.
    """
    await websocket.accept()

    ticket = await _read_auth_ticket(websocket)
    grant = ticket_store.consume(ticket) if ticket else None
    if grant is None or grant.session_expires_at <= time.time():
        await _reject_connection(websocket)
        return
    websocket.state.session_grant = grant

    with _open_db(websocket) as db:
        user = db.get(User, grant.user_id)
        if user is None or user.token_version != grant.token_version:
            # The session was signed out after the ticket was issued.
            await _reject_connection(websocket)
            return

        room = _find_ws_room(db, room_id)
        if (
            room is None
            or not room.active
            or room_lifecycle.room_status(room) != room_lifecycle.ACTIVE
        ):
            await _reject_connection(websocket)
            return

        member = get_room_member(db, room.id, user.id)
        if member is None:
            await _reject_connection(websocket)
            return

        canonical_room_id = room.id
        room_code = room.room_code
        user_id = user.id
        user_name = user.name
        admission_status = member.admission_status
        # Host-only actions are authorized by ownership, never by the member's
        # role label. Ownership is immutable in this application.
        is_host = room.owner_id == user.id
        # The caller's *effective* permissions, ownership included. These travel
        # with the snapshot because a client that reconnects may have missed a
        # PERMISSION_CHANGED frame while it had no socket. Without them the badge
        # would stay stale until some unrelated presence frame refreshed the
        # roster.
        viewer_can_write = can_member_write(room, member)
        viewer_can_highlight = can_member_highlight(room, member)
        had_content = bool(room.board_had_content)
        if admission_status == "ADMITTED":
            _restore_virgin_lesson_layers(db, room)
        # Re-checked on every (re)connection, but only for someone who is not
        # already admitted. An admitted participant keeps their access when the
        # host changes the policy - a setting change must not end a lesson - while
        # a waiting participant whose address no longer satisfies the room must
        # not sit in a queue that can never admit them.
        policy_denied = (
            admission_status != "ADMITTED"
            and room_policy.policy_denial_reason(room, user) is not None
        )

    if policy_denied:
        await _reject_connection(websocket)
        return

    if admission_status != "ADMITTED":
        await _handle_waiting_socket(websocket, canonical_room_id, room_code, user_id)
        return

    joining, refusal = room_manager.reserve_join(canonical_room_id, user_id, websocket)
    if refusal:
        await websocket.send_json(
            {
                "type": "ERROR",
                "roomId": room_code,
                "senderId": "server",
                "payload": {"code": "CONNECTION_CAPACITY", "message": refusal},
            }
        )
        await websocket.close(code=1013, reason=refusal[:120])
        return

    assert joining is not None
    # Reservation, state capture and frozen serialization have no intervening
    # await. All later room broadcasts enter that socket’s ordered FIFO.
    prefetched: asyncio.Task[str] | None = None

    async def release_first_read() -> None:
        if prefetched is not None:
            prefetched.cancel()
            await asyncio.gather(prefetched, return_exceptions=True)

    # Listen for a disconnected peer while a transport stalls. If it sends a
    # normal first frame instead, retain at most that one frame and process it
    # after enrollment through the usual auth, pacing and validation path.
    def early_input(done: asyncio.Task[str]) -> None:
        if not done.cancelled() and done.exception() is not None and room_manager.join_reserved(canonical_room_id, websocket, joining):
            room_manager.abort_join(canonical_room_id, websocket, joining,
                                    closing_elsewhere=isinstance(done.exception(), (WebSocketDisconnect, _SessionExpired)))

    try:
        annotation_lease = uuid.uuid4().hex
        last_annotation_sequence = 0
        snapshot_elements, snapshot_version = room_manager.get_snapshot(canonical_room_id)
        online_ids = sorted({*room_manager.get_online_user_ids(canonical_room_id), user_id})
        snapshot = {
            "type": "BOARD_SNAPSHOT",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "elements": snapshot_elements,
                "highlights": room_manager.get_highlights(canonical_room_id),
                "equations": room_manager.get_equations(canonical_room_id),
                "graphs": room_manager.get_graphs(canonical_room_id),
                "graphRevision": room_manager.get_graph_revision(canonical_room_id),
                "annotationLease": annotation_lease,
                "joining": True,
                "graphAnnotations": room_manager.get_graph_annotations(canonical_room_id),
                "graphAnnotationRevision": room_manager.get_graph_annotation_revision(
                    canonical_room_id
                ),
                "version": snapshot_version,
                "onlineUserIds": online_ids,
                "viewer": {
                    "userId": user_id,
                    "isHost": is_host,
                    "canWrite": viewer_can_write,
                    "canHighlight": viewer_can_highlight,
                },
                "recovery": _lesson_recovery_evidence(websocket, canonical_room_id),
                **_snapshot_metadata(had_content, snapshot_elements),
            },
        }

        hands = {
            "type": "HAND_STATE",
            "roomId": room_code,
            "senderId": "server",
            "payload": {"requests": room_manager.get_hands(canonical_room_id)},
        }

        prefetched = asyncio.create_task(_receive_text_or_expire(websocket, grant))
        prefetched.add_done_callback(early_input)
        if not await room_manager.finish_join(canonical_room_id, websocket, joining, (snapshot, hands)):
            if prefetched.done() and not prefetched.cancelled() and isinstance(prefetched.exception(), _SessionExpired):
                await _close_revoked_connection(websocket)
            await release_first_read()
            return
    except BaseException:
        room_manager.abort_join(canonical_room_id, websocket, joining)
        # Cancellation can land exactly as the delivery task moves to active.
        with anyio.CancelScope(shield=True):
            await release_first_read()
            await _cleanup_admitted_connection(canonical_room_id, room_code, user_id, websocket)
        raise

    try:
        online_ids = room_manager.get_online_user_ids(canonical_room_id)
        await room_manager.broadcast_to_room(
            canonical_room_id,
            {
                "type": "JOIN_ROOM",
                "roomId": room_code,
                "senderId": user_id,
                "payload": {
                    "userId": user_id,
                    "onlineUserIds": online_ids,
                },
            },
            exclude_websocket=websocket,
        )
        def presence(**extra: Any) -> dict[str, Any]:
            return {"type": "USER_PRESENCE", "roomId": room_code, "senderId": "server",
                    "payload": {"onlineUserIds": room_manager.get_online_user_ids(canonical_room_id),
                                "refreshMembers": False, **extra}}

        await room_manager.broadcast_to_room(canonical_room_id, presence(), exclude_websocket=websocket)
        # Keep lease-specific state private to this socket. The last receipt
        # includes equation/annotation/deletion-only progress even if the
        # native board version did not move during the handshake.
        ready = {"lease": annotation_lease, "recovery": _lesson_recovery_evidence(websocket, canonical_room_id)}
        if not await room_manager.send_join_receipt(canonical_room_id, user_id, websocket, presence(joinReady=ready, presentation=room_manager.classroom_presentation(canonical_room_id))):
            return

        # Per-socket cursor pacing. Cursors are ephemeral, so this is the only
        # state the relay keeps, and it dies with the connection.
        last_cursor_at = 0.0
        last_mark_preview_at = 0.0
        grant = websocket.state.session_grant
        while True:
            try:
                if prefetched is not None:
                    raw_text = await prefetched
                    prefetched = None
                else:
                    raw_text = await _receive_text_or_expire(websocket, grant)
            except _SessionExpired:
                await _close_revoked_connection(websocket)
                break
            if not _session_is_current(websocket, user_id):
                await _close_revoked_connection(websocket)
                break
            if not await _admit_inbound_frame(
                websocket,
                room_code,
                f"ws:{canonical_room_id}:{user_id}",
                raw_text,
            ):
                continue
            try:
                raw_message = parse_strict_json(raw_text)
            except (TypeError, ValueError, RecursionError):
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "INVALID_MESSAGE",
                    "Message must be valid JSON.",
                )
                continue
            if not isinstance(raw_message, dict):
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "INVALID_MESSAGE",
                    "Message must be a JSON object.",
                )
                continue

            event_type = raw_message.get("type")
            if not isinstance(event_type, str) or event_type not in SUPPORTED_CLIENT_EVENTS:
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "UNSUPPORTED_EVENT",
                    "Unsupported event type.",
                )
                continue
            raw_payload = raw_message.get("payload", {})
            if raw_payload is None:
                raw_payload = {}
            if not isinstance(raw_payload, dict):
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "INVALID_PAYLOAD",
                    "Message payload must be a JSON object.",
                )
                continue
            payload = raw_payload

            if event_type == "PING":
                await websocket.send_json(
                    {
                        "type": "PONG",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {},
                    }
                )
                continue

            # Lifecycle boundary (M8.Q3 / B-06): once the host has prepared to
            # end the session, no connected client may change room state.
            # BOARD_REQUEST stays readable so a late viewer can see what is
            # frozen; everything else is refused before any handler runs.
            closed_state = room_manager.room_closed_state(canonical_room_id)
            if closed_state is not None and event_type != "BOARD_REQUEST":
                ending = closed_state == room_lifecycle.ENDING
                await _send_protocol_error(
                    websocket,
                    room_code,
                    "ROOM_ENDING" if ending else "ROOM_ENDED",
                    (
                        "This session is ending."
                        if ending
                        else "This session has ended."
                    ),
                )
                continue

            if event_type == "BOARD_REQUEST":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or checked.member.admission_status != "ADMITTED":
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Classroom admission is required.",
                            },
                        }
                    )
                    continue
                valid_request, operation_id = _parse_operation_id(payload)
                if not valid_request:
                    await _send_protocol_error(
                        websocket, room_code, "INVALID_PAYLOAD", "Invalid snapshot request id.",
                    )
                    continue
                elements, version = room_manager.get_snapshot(canonical_room_id)
                await websocket.send_json(
                    {
                        "type": "BOARD_SNAPSHOT",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {
                            "elements": elements,
                            **({"operationId": operation_id} if operation_id else {}),
                            "highlights": room_manager.get_highlights(canonical_room_id),
                            "equations": room_manager.get_equations(canonical_room_id),
                            "graphs": room_manager.get_graphs(canonical_room_id),
                            "graphRevision": room_manager.get_graph_revision(
                                canonical_room_id
                            ),
                            "annotationLease": annotation_lease,
                            "graphAnnotations": room_manager.get_graph_annotations(
                                canonical_room_id
                            ),
                            "graphAnnotationRevision": (
                                room_manager.get_graph_annotation_revision(
                                    canonical_room_id
                                )
                            ),
                            "version": version,
                            "onlineUserIds": room_manager.get_online_user_ids(canonical_room_id),
                            "recovery": _lesson_recovery_evidence(websocket, canonical_room_id),
                            **_snapshot_metadata(
                                _room_had_content(websocket, canonical_room_id), elements
                            ),
                        },
                    }
                )
                continue

            if event_type == "BOARD_UPDATE":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to edit this board.",
                            },
                        }
                    )
                    continue

                raw_operation_id = payload.get("operationId")
                if raw_operation_id is None:
                    operation_id = None
                elif (
                    isinstance(raw_operation_id, str)
                    and raw_operation_id.strip()
                    and len(raw_operation_id) <= limits.BOARD_MAX_ID_CHARS
                    and not any(ord(char) < 32 for char in raw_operation_id)
                ):
                    operation_id = raw_operation_id
                else:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a bounded, non-empty string.",
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                raw_base_revision = payload.get("baseRevision")
                if raw_base_revision is None:
                    base_revision = None
                elif (
                    isinstance(raw_base_revision, int)
                    and not isinstance(raw_base_revision, bool)
                    and raw_base_revision >= 0
                ):
                    base_revision = raw_base_revision
                else:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="baseRevision must be a non-negative integer.",
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                legacy_metadata = operation_id is None or base_revision is None
                if legacy_metadata:
                    if payload.get("mode") == "replace":
                        await _reject_event(
                            websocket,
                            room_code,
                            code="INVALID_PAYLOAD",
                            message=(
                                "Whole-board replacement requires an operationId "
                                "and baseRevision."
                            ),
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                        )
                        continue
                    # C-01: a frame that omits operation metadata is treated
                    # only as an ordinary merge with a server-assigned
                    # operation id and the ACK contract. It can never request
                    # whole-board replacement, and replace mode below still
                    # requires host authority, a recovery kind and the exact
                    # authoritative base revision.
                    operation_id = f"legacy-{uuid.uuid4()}"
                    base_revision = room_manager.get_board_revision(canonical_room_id)

                raw_mode = payload.get("mode")
                if raw_mode is None:
                    mode = "merge"
                else:
                    if not isinstance(raw_mode, str) or raw_mode not in BOARD_MODES:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="INVALID_PAYLOAD",
                            message="mode must be 'merge' or 'replace'.",
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                        )
                        continue
                    mode = raw_mode

                raw_kind = payload.get("kind")
                if raw_kind is not None and (
                    not isinstance(raw_kind, str) or raw_kind not in BOARD_KINDS
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="kind must be edit, reconnect or restore.",
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                unknown_fields = set(payload) - {
                    "elements",
                    "operationId",
                    "baseRevision",
                    "mode",
                    "kind",
                    "changedElementIds",
                }
                if unknown_fields:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="BOARD_UPDATE contains an unsupported field.",
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                elements = payload.get("elements")
                # Structural validation before any mutation: a malformed frame
                # never changes the authoritative board.
                try:
                    validate_board_elements(elements)
                    declared_changed_ids = validate_changed_element_ids(
                        payload.get("changedElementIds"), elements
                    )
                except BoardSyncError as error:
                    await _reject_event(
                        websocket,
                        room_code,
                        code=error.code,
                        message=error.message,
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        operation_id=operation_id,
                        details={"boardRevision": room_manager.get_board_revision(canonical_room_id)},
                    )
                    continue

                board_bytes = room_manager.serialized_size(elements)
                if board_bytes > limits.BOARD_UPDATE_MAX_BYTES:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="BOARD_LIMIT_EXCEEDED",
                        message="Board update exceeds the maximum payload size.",
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        size_bytes=board_bytes,
                        operation_id=operation_id,
                    )
                    continue

                current_revision = room_manager.get_board_revision(canonical_room_id)
                digest = board_operation_digest(
                    elements,
                    mode=mode,
                    base_revision=base_revision,
                    kind=raw_kind,
                )
                if operation_id is not None:
                    previous = room_manager.get_board_operation(
                        canonical_room_id, operation_id
                    )
                    if previous is not None:
                        if previous.get("digest") != digest:
                            await _reject_event(
                                websocket,
                                room_code,
                                code="OPERATION_REUSED",
                                message="operationId was already used for a different board update.",
                                event="BOARD_UPDATE",
                                user_id=user_id,
                                room_id=canonical_room_id,
                                operation_id=operation_id,
                                details={"boardRevision": current_revision},
                            )
                            continue
                        authoritative_elements, current_version = room_manager.get_snapshot(
                            canonical_room_id
                        )
                        await websocket.send_json(
                            {
                                "type": "BOARD_ACK",
                                "roomId": room_code,
                                "senderId": "server",
                                "payload": {
                                    "operationId": operation_id,
                                    "boardRevision": current_version,
                                    "version": current_version,
                                    "applied": bool(previous.get("applied", True)),
                                    "duplicate": True,
                                    "mode": previous.get("mode", mode),
                                    "changedIds": [],
                                    "conflictIds": list(previous.get("conflictIds", [])),
                                    "elements": authoritative_elements,
                                },
                            }
                        )
                        continue

                if base_revision is not None and base_revision > current_revision:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="STALE_BOARD",
                        message="baseRevision is ahead of the authoritative board.",
                        event="BOARD_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        operation_id=operation_id,
                        details={"boardRevision": current_revision},
                    )
                    continue
                if mode == "replace":
                    # C-01: whole-board replacement is an explicit recovery
                    # operation: host authority, a recovery identity, an
                    # operation id and the exact authoritative base revision.
                    if checked.room.owner_id != user_id or raw_kind not in ("reconnect", "restore"):
                        await _reject_event(
                            websocket,
                            room_code,
                            code="FORBIDDEN_ACTION",
                            message=(
                                "Whole-board replacement requires host authority and a "
                                "reconnect or restore operation."
                            ),
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            operation_id=operation_id,
                            details={"boardRevision": current_revision},
                        )
                        continue
                    if base_revision != current_revision:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="STALE_BOARD",
                            message="The board changed since baseRevision; refresh before replacing it.",
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            operation_id=operation_id,
                            details={"boardRevision": current_revision},
                        )
                        continue

                changed_ids: list[str] = []
                conflict_ids: list[str] = []
                if mode == "merge":
                    current_elements, current_version = room_manager.get_snapshot(
                        canonical_room_id
                    )
                    outcome = merge_board_elements(
                        current_elements, elements, declared_changed_ids
                    )
                    if len(outcome.elements) > limits.BOARD_MAX_ELEMENTS:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="BOARD_LIMIT_EXCEEDED",
                            message=(
                                f"Board exceeds the {limits.BOARD_MAX_ELEMENTS} element limit."
                            ),
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            operation_id=operation_id,
                            details={"boardRevision": current_version},
                        )
                        continue
                    prospective_bytes = room_manager.projected_state_bytes(
                        canonical_room_id, board=outcome.elements
                    )
                    if prospective_bytes > limits.ROOM_SNAPSHOT_MAX_BYTES:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="ROOM_STATE_LIMIT_EXCEEDED",
                            message="Room state limit reached. Remove some content to continue.",
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            size_bytes=prospective_bytes,
                            operation_id=operation_id,
                            details={"boardRevision": current_version},
                        )
                        continue
                    changed_ids = list(outcome.changed_ids)
                    conflict_ids = list(outcome.conflict_ids)
                    if changed_ids:
                        version = room_manager.update_snapshot(
                            canonical_room_id, outcome.elements
                        )
                    else:
                        version = current_version
                    authoritative_elements = (
                        outcome.elements if changed_ids else current_elements
                    )
                    applied = not conflict_ids
                else:
                    prospective_bytes = room_manager.projected_state_bytes(
                        canonical_room_id, board=elements
                    )
                    if prospective_bytes > limits.ROOM_SNAPSHOT_MAX_BYTES:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="ROOM_STATE_LIMIT_EXCEEDED",
                            message="Room state limit reached. Remove some content to continue.",
                            event="BOARD_UPDATE",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            size_bytes=prospective_bytes,
                            operation_id=operation_id,
                            details={"boardRevision": current_revision},
                        )
                        continue
                    version = room_manager.update_snapshot(canonical_room_id, elements)
                    authoritative_elements = elements
                    changed_ids = [element["id"] for element in elements]
                    applied = True

                if operation_id is not None:
                    room_manager.remember_board_operation(
                        canonical_room_id,
                        operation_id,
                        {
                            "digest": digest,
                            "revision": version,
                            "applied": applied,
                            "mode": mode,
                            "changedIds": changed_ids,
                            "conflictIds": conflict_ids,
                        },
                    )

                if authoritative_elements and not had_content:
                    # Record once that this room has held content, so a later
                    # restart reports a loss instead of "legitimately empty".
                    _mark_room_had_content(websocket, canonical_room_id)
                    had_content = True

                should_broadcast = mode == "replace" or bool(changed_ids)
                if should_broadcast:
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "BOARD_UPDATE",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {
                                "elements": authoritative_elements,
                                "version": version,
                                "boardRevision": version,
                                "operationId": operation_id,
                                "mode": mode,
                                "changedIds": changed_ids,
                            },
                        },
                        exclude_websocket=websocket,
                    )

                await websocket.send_json(
                    {
                        "type": "BOARD_ACK",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {
                            "operationId": operation_id,
                            "boardRevision": version,
                            "version": version,
                            "applied": applied,
                            "duplicate": False,
                            "mode": mode,
                            "changedIds": changed_ids,
                            "conflictIds": conflict_ids,
                            "elements": authoritative_elements,
                        },
                    }
                )
                continue

            if event_type == "BOARD_CLEAR":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or checked.room.owner_id != user_id:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="FORBIDDEN_ACTION",
                        message="Only the host can clear the board.",
                        event="BOARD_CLEAR",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                raw_operation_id = payload.get("operationId")
                if not (
                    isinstance(raw_operation_id, str)
                    and raw_operation_id.strip()
                    and len(raw_operation_id) <= limits.BOARD_MAX_ID_CHARS
                    and not any(ord(char) < 32 for char in raw_operation_id)
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a bounded, non-empty string.",
                        event="BOARD_CLEAR",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue
                operation_id = raw_operation_id
                raw_base_revision = payload.get("baseRevision")
                if not (
                    isinstance(raw_base_revision, int)
                    and not isinstance(raw_base_revision, bool)
                    and raw_base_revision >= 0
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="baseRevision must be a non-negative integer.",
                        event="BOARD_CLEAR",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        operation_id=operation_id,
                    )
                    continue
                base_revision = raw_base_revision
                unknown_fields = set(payload) - {"operationId", "baseRevision"}
                if unknown_fields:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="BOARD_CLEAR contains an unsupported field.",
                        event="BOARD_CLEAR",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        operation_id=operation_id,
                    )
                    continue

                current_revision = room_manager.get_board_revision(canonical_room_id)
                digest = board_operation_digest(
                    [],
                    mode="clear",
                    base_revision=base_revision,
                    kind="clear",
                )
                previous = room_manager.get_board_operation(canonical_room_id, operation_id)
                if previous is not None:
                    if previous.get("digest") != digest:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="OPERATION_REUSED",
                            message="operationId was already used for a different board operation.",
                            event="BOARD_CLEAR",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            operation_id=operation_id,
                            details={"boardRevision": current_revision},
                        )
                        continue
                    authoritative_elements, current_version = room_manager.get_snapshot(
                        canonical_room_id
                    )
                    await websocket.send_json(
                        {
                            "type": "BOARD_ACK",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "operationId": operation_id,
                                "boardRevision": current_version,
                                "version": current_version,
                                "applied": bool(previous.get("applied", True)),
                                "duplicate": True,
                                "mode": "clear",
                                "lessonRevision": previous.get("lessonRevision"),
                                "changedIds": [],
                                "conflictIds": [],
                                "elements": authoritative_elements,
                                "graphRevision": room_manager.get_graph_revision(
                                    canonical_room_id
                                ),
                                "annotationRevision": room_manager.get_graph_annotation_revision(
                                    canonical_room_id
                                ),
                            },
                        }
                    )
                    continue

                if base_revision != current_revision:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="STALE_BOARD",
                        message="The board changed since baseRevision; clear again after refreshing.",
                        event="BOARD_CLEAR",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        operation_id=operation_id,
                        details={"boardRevision": current_revision},
                    )
                    continue

                from app.lessons.service import clear_lesson_content

                try:
                    with _open_db(websocket) as db:
                        lesson_revision = clear_lesson_content(db, canonical_room_id, user_id)
                except SQLAlchemyError:
                    await _reject_event(
                        websocket, room_code, code="CLEAR_NOT_SAVED",
                        message="Could not clear the saved board. Nothing was cleared. Try again.",
                        event="BOARD_CLEAR", user_id=user_id, room_id=canonical_room_id,
                        operation_id=operation_id,
                    )
                    continue
                if lesson_revision is None:
                    await _reject_event(
                        websocket, room_code, code="ROOM_ENDING",
                        message="This session is no longer open for editing.",
                        event="BOARD_CLEAR", user_id=user_id, room_id=canonical_room_id,
                        operation_id=operation_id,
                    )
                    continue

                cleared = room_manager.clear_collaboration_state(canonical_room_id, lesson_revision=lesson_revision)
                version = cleared["boardRevision"]
                room_manager.remember_board_operation(
                    canonical_room_id,
                    operation_id,
                    {
                        "digest": digest,
                        "revision": version,
                        "applied": True,
                        "mode": "clear",
                        "lessonRevision": lesson_revision,
                        "changedIds": [],
                        "conflictIds": [],
                    },
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "BOARD_CLEARED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "operationId": operation_id,
                            "elements": [],
                            "version": version,
                            "boardRevision": version,
                            "graphRevision": cleared["graphRevision"],
                            "lessonRevision": lesson_revision,
                            "annotationRevision": cleared["annotationRevision"],
                        },
                    },
                    exclude_websocket=websocket,
                )
                await websocket.send_json(
                    {
                        "type": "BOARD_ACK",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {
                            "operationId": operation_id,
                            "boardRevision": version,
                            "version": version,
                            "applied": True,
                            "duplicate": False,
                            "mode": "clear",
                            "changedIds": [],
                            "conflictIds": [],
                            "elements": [],
                            "graphRevision": cleared["graphRevision"],
                            "lessonRevision": lesson_revision,
                            "annotationRevision": cleared["annotationRevision"],
                        },
                    }
                )
                continue

            if event_type == "SCENE_POINTER":
                checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                if checked is None or not can_member_highlight(checked.room, checked.member):
                    await _send_protocol_error(websocket, room_code, "FORBIDDEN_HIGHLIGHT", "Highlight permission is disabled for your account.")
                    continue
                try:
                    pointer = ScenePointer.model_validate(payload)
                except ValueError:
                    await _send_protocol_error(websocket, room_code, "INVALID_PAYLOAD", "Invalid scene pointer.")
                    continue
                target = room_manager.find_graph(canonical_room_id, pointer.sceneId)
                if target is None or target.get("kind") != "scene-3d":
                    await _send_protocol_error(websocket, room_code, "GRAPH_NOT_FOUND", "The pointer target is not a scene in this room.")
                    continue
                if not room_manager.allow_laser_batch(canonical_room_id, user_id):
                    await _send_protocol_error(websocket, room_code, "RATE_LIMITED", "Scene pointer updates are arriving too quickly.")
                    continue
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {"type": "SCENE_POINTER", "roomId": room_code, "senderId": user_id,
                     "payload": pointer.model_dump(mode="json")},
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "HIGHLIGHT_UPDATE":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_highlight(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_HIGHLIGHT",
                                "message": "Highlight permission is disabled for your account.",
                            },
                        }
                    )
                    continue

                strokes = payload.get("strokes")
                if set(payload) != {"strokes"} or not isinstance(strokes, list):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="HIGHLIGHT_UPDATE requires a strokes list.",
                        event="HIGHLIGHT_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                # C-05: validate the whole payload before anything is stored.
                # A malformed stroke must reject the entire mutation, never a
                # silent partial accept.
                def _graph_kind(graph_id: str) -> str | None:
                    graph = room_manager.find_graph(canonical_room_id, graph_id)
                    return graph.get("kind") if graph else None

                try:
                    strokes = validate_highlight_list(
                        strokes,
                        user_id=user_id,
                        existing_layers=room_manager.get_highlights(canonical_room_id),
                        now_ms=int(time.time() * 1000),
                        graph_kind=_graph_kind,
                    )
                except HighlightValidationError as exc:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message=f"Invalid highlight payload: {exc}",
                        event="HIGHLIGHT_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                prospective_layer = (
                    {"userId": user_id, "userName": user_name, "strokes": strokes}
                    if strokes
                    else None
                )
                if (
                    room_manager.projected_state_bytes(
                        canonical_room_id,
                        highlight_for=(user_id, prospective_layer),
                    )
                    > limits.ROOM_SNAPSHOT_MAX_BYTES
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ROOM_STATE_LIMIT_EXCEEDED",
                        message="Room state limit reached. Clear some highlights to continue.",
                        event="HIGHLIGHT_UPDATE",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        size_bytes=room_manager.serialized_size(strokes),
                    )
                    continue

                entry = room_manager.set_user_highlights(
                    canonical_room_id,
                    user_id,
                    user_name,
                    strokes,
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "HIGHLIGHT_UPDATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": entry,
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "HIGHLIGHT_REMOVE":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                target_user = payload.get("userId")
                stroke_id = payload.get("strokeId")
                # Host moderation may remove any peer highlight; a participant
                # may remove a stroke from their own layer only. Highlight-only
                # participants therefore stay away from native ink, which is
                # never addressable through this channel at all.
                self_erase = (
                    isinstance(target_user, str)
                    and target_user == user_id
                    and can_member_highlight(checked.room, checked.member)
                    if checked is not None
                    else False
                )
                if (
                    checked is None
                    or checked.member.admission_status != "ADMITTED"
                    or (not is_host and not self_erase)
                    or not isinstance(target_user, str)
                    or not isinstance(stroke_id, str)
                    or not _HIGHLIGHT_ID_PATTERN.fullmatch(stroke_id)
                    or set(payload) != {"userId", "strokeId"}
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can remove another participant's highlight.",
                            },
                        }
                    )
                    continue

                removed = room_manager.remove_highlight(
                    canonical_room_id, target_user, stroke_id
                )
                if removed is None:
                    continue
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "HIGHLIGHT_REMOVE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": removed,
                    },
                )
                continue

            if event_type == "HIGHLIGHT_CLEAR_ALL":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if (
                    checked is None
                    or checked.member.admission_status != "ADMITTED"
                    or not is_host
                    or payload
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can clear all class highlights.",
                            },
                        }
                    )
                    continue

                room_manager.clear_all_highlights(canonical_room_id)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "HIGHLIGHT_CLEAR_ALL",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {},
                    },
                )
                continue

            if event_type == "HIGHLIGHT_STROKE_ADD":
                # Operation-based highlight contract: one stroke upserted by
                # id. Concurrent quick strokes never overwrite each other the
                # way whole-list replacement did, and the server still derives
                # the author from the authenticated socket.
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_highlight(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_HIGHLIGHT",
                                "message": "Highlight permission is disabled for your account.",
                            },
                        }
                    )
                    continue

                stroke_payload = payload.get("stroke")
                try:
                    if set(payload) != {"stroke"}:
                        raise HighlightValidationError("Highlight add requires only a stroke.")
                    stroke = validate_highlight_stroke(
                        stroke_payload,
                        now_ms=int(time.time() * 1000),
                        graph_kind=lambda graph_id: (room_manager.find_graph(canonical_room_id, graph_id) or {}).get("kind"),
                    )
                except HighlightValidationError as exc:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message=f"Invalid highlight payload: {exc}",
                        event="HIGHLIGHT_STROKE_ADD",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                existing_layers = room_manager.get_highlights(canonical_room_id)
                existing_layer = existing_layers.get(user_id, {})
                by_id = {item["id"]: item for item in existing_layer.get("strokes", [])}
                by_id[stroke["id"]] = stroke
                strokes = list(by_id.values())
                prospective_layer = {"userId": user_id, "userName": user_name, "strokes": strokes}
                try:
                    validate_highlight_budget(strokes, user_id=user_id, existing_layers=existing_layers)
                    if room_manager.projected_state_bytes(
                        canonical_room_id, highlight_for=(user_id, prospective_layer)
                    ) > limits.ROOM_SNAPSHOT_MAX_BYTES:
                        raise HighlightValidationError("Room snapshot byte budget reached.")
                except HighlightValidationError:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ROOM_STATE_LIMIT_EXCEEDED",
                        message="Room state limit reached. Clear some highlights to continue.",
                        event="HIGHLIGHT_STROKE_ADD",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue
                room_manager.set_user_highlights(canonical_room_id, user_id, user_name, strokes)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "HIGHLIGHT_STROKE_ADD",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "userId": user_id,
                            "userName": user_name,
                            "stroke": stroke,
                        },
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "LASER_POINTS":
                # Owner issue 21: a shared transient laser. Batches are small,
                # rate-limited per participant, validated, never stored, and
                # the author is always the authenticated socket's identity.
                checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                if checked is None or not can_member_highlight(checked.room, checked.member):
                    await _send_protocol_error(websocket, room_code, "FORBIDDEN_HIGHLIGHT", "Highlight permission is disabled for your account.")
                    continue
                if not room_manager.allow_laser_batch(canonical_room_id, user_id):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="RATE_LIMITED",
                        message="Laser updates are arriving too quickly.",
                        event="LASER_POINTS",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue
                try:
                    def graph_matches(graph_id: str, space: str) -> bool:
                        graph = room_manager.find_graph(canonical_room_id, graph_id)
                        expected = "scene-3d" if space == "scene-view" else CARTESIAN_2D_KIND
                        return graph is not None and graph.get("kind") == expected

                    laser = validate_laser_payload(
                        payload,
                        graph_matches=graph_matches,
                    )
                except HighlightValidationError as exc:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message=f"Invalid laser payload: {exc}",
                        event="LASER_POINTS",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "LASER_POINTS",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": laser,
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type in {"RAISE_HAND", "LOWER_HAND"}:
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                # Students only: the owner has nothing to request, and a member
                # who is no longer admitted must not be able to signal at all.
                if (
                    checked is None
                    or checked.member.admission_status != "ADMITTED"
                    or is_host
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only an admitted participant can raise or lower a hand.",
                            },
                        }
                    )
                    continue

                if event_type == "RAISE_HAND":
                    room_manager.raise_hand(canonical_room_id, user_id, user_name)
                else:
                    room_manager.clear_hand(canonical_room_id, user_id)

                # Raising a hand never changes permissions: this only republishes
                # the queue so the teacher can act on it explicitly.
                await room_manager.broadcast_hand_state(
                    canonical_room_id,
                    room_code,
                    actor_id=user_id,
                )
                continue

            if event_type == "RESOLVE_HAND":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if (
                    checked is None
                    or checked.member.admission_status != "ADMITTED"
                    or not is_host
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can resolve a request.",
                            },
                        }
                    )
                    continue

                target_id = payload.get("userId")
                if not isinstance(target_id, str) or not target_id:
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_PAYLOAD",
                                "message": "RESOLVE_HAND requires a userId string.",
                            },
                        }
                    )
                    continue

                room_manager.clear_hand(canonical_room_id, target_id)
                await room_manager.broadcast_hand_state(
                    canonical_room_id,
                    room_code,
                    actor_id=user_id,
                )
                continue

            if event_type == "CLASS_PRESENTATION":
                checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                if checked is None or checked.member.admission_status != "ADMITTED" or checked.room.owner_id != user_id:
                    await _reject_event(websocket, room_code, code="FORBIDDEN_ACTION",
                        message="Only the host can change classroom presentation.", event=event_type,
                        user_id=user_id, room_id=canonical_room_id)
                    continue
                if not await _admit_graph_event(websocket, room_code, canonical_room_id,
                        user_id, event_type, payload, 512, bucket="wspresentation"):
                    continue
                if set(payload) == {"hideParticipantCursors"} and type(payload["hideParticipantCursors"]) is bool:
                    patch = payload
                elif set(payload) == {"expandedGraphId"} and (
                    payload["expandedGraphId"] is None or (
                        isinstance(payload["expandedGraphId"], str) and 0 < len(payload["expandedGraphId"]) <= 128
                        and room_manager.find_graph(canonical_room_id, payload["expandedGraphId"]) is not None)):
                    patch = payload
                else:
                    continue
                presentation = room_manager.update_classroom_presentation(canonical_room_id, patch)
                if presentation is not None:
                    await room_manager.broadcast_to_room(canonical_room_id, {
                        "type": event_type, "roomId": room_code, "senderId": "server", "payload": presentation})
                continue

            if event_type == "CURSOR_MOVE":
                if not is_host and room_manager.classroom_presentation(canonical_room_id)["hideParticipantCursors"]:
                    continue
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or checked.member.admission_status != "ADMITTED":
                    # Waiting sockets cannot even reach this loop, but a member
                    # can be un-admitted mid-session.
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only admitted participants can share a cursor.",
                            },
                        }
                    )
                    continue

                graph_id = payload.get("graphId")
                if graph_id is not None and (not isinstance(graph_id, str) or not 0 < len(graph_id) <= 128
                        or room_manager.find_graph(canonical_room_id, graph_id) is None):
                    continue
                # The ordinary named pointer is available to every admitted
                # viewer. Representation of a *held eraser* is only visual
                # feedback for a currently authorized writing/highlight tool;
                # it never authorizes an erasure or changes board contents.
                erasing = payload.get("erasing") is True and (
                    can_member_write(checked.room, checked.member)
                    or can_member_highlight(checked.room, checked.member)
                )
                raw_x = payload.get("x")
                raw_y = payload.get("y")
                x = None if raw_x is None else _finite_float(raw_x, 0.0)
                y = None if raw_y is None else _finite_float(raw_y, 0.0)
                if (
                    x is None
                    or y is None
                    or abs(x) > CURSOR_MAX_ABS_COORDINATE
                    or abs(y) > CURSOR_MAX_ABS_COORDINATE
                    or (graph_id is not None and not (0 <= x <= 1 and 0 <= y <= 1))
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_PAYLOAD",
                                "message": "CURSOR_MOVE requires finite x and y coordinates.",
                            },
                        }
                    )
                    continue

                # Drop frames that arrive faster than a human pointer can move.
                now_monotonic = _cursor_monotonic()
                if now_monotonic - last_cursor_at < CURSOR_MIN_INTERVAL_SECONDS:
                    continue
                last_cursor_at = now_monotonic

                # Identity comes from the authenticated socket, never the payload,
                # and the sender does not need its own cursor echoed back.
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "CURSOR_UPDATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "userId": user_id,
                            "userName": user_name,
                            "x": x,
                            "y": y,
                            **({"graphId": graph_id} if graph_id is not None else {}),
                            **({"erasing": True} if erasing else {}),
                        },
                    },
                    exclude_websocket=websocket, include_joining=False,
                )
                continue

            if event_type == "GRAPH_CREATED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    _, operation_id = _parse_operation_id(payload)
                    await _reject_event(
                        websocket, room_code, code="FORBIDDEN_WRITE",
                        message="Write permission is required to add graphs.", event="GRAPH_CREATED",
                        user_id=user_id, room_id=canonical_room_id, operation_id=operation_id,
                    )
                    continue

                if not await _admit_graph_event(
                    websocket,
                    room_code,
                    canonical_room_id,
                    user_id,
                    "GRAPH_CREATED",
                    payload,
                    graph_event_max_bytes(payload.get("graph")),
                ):
                    continue

                raw_graph = payload.get("graph")
                errors = validate_any_graph(raw_graph, prefix="graph")
                if errors:
                    await _send_graph_errors(
                        websocket,
                        room_code,
                        code="INVALID_GRAPH",
                        message="This graph is not valid.",
                        errors=errors,
                    )
                    continue
                spec = graph_model(raw_graph)
                restore = payload.get("restore") is True
                restore_deletion_id = payload.get("restoreDeletionId")
                op_valid, operation_id = _parse_operation_id(payload)
                if not op_valid:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a short string without control characters.",
                        event="GRAPH_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        graph_id=spec.id,
                    )
                    continue
                digest = _lifecycle_digest(
                    "GRAPH_CREATED", {
                        "graph": raw_graph, "restore": restore, "restoreDeletionId": restore_deletion_id,
                    }
                )
                if operation_id is not None:
                    prior = room_manager.object_operation(
                        canonical_room_id, operation_id
                    )
                    if prior is not None:
                        if prior["event"] != "GRAPH_CREATED" or prior["digest"] != digest:
                            await _reject_event(
                                websocket,
                                room_code,
                                code="OPERATION_REUSED",
                                message="This operation id was already used for a different change.",
                                event="GRAPH_CREATED",
                                user_id=user_id,
                                room_id=canonical_room_id,
                                graph_id=spec.id,
                                operation_id=operation_id,
                            )
                            continue
                        stored = room_manager.find_graph(canonical_room_id, spec.id)
                        if restore and stored is None:
                            await _reject_event(
                                websocket, room_code, code="GRAPH_HISTORY_EXPIRED",
                                message="That restored graph was deleted again.", event="GRAPH_CREATED",
                                user_id=user_id, room_id=canonical_room_id, graph_id=spec.id,
                                operation_id=operation_id,
                            )
                            continue
                        ack_graph = stored if stored is not None else prior["result"]["graph"]
                        restore_fields = {}
                        if restore:
                            restore_fields = {
                                "restoredAnnotations": [
                                    mark for mark in room_manager.get_graph_annotations(canonical_room_id)
                                    if mark["graphId"] == spec.id
                                ],
                                # Guard Redo from newer graph/mark edits even when its
                                # originating acknowledgement was lost and retried.
                                "graphAnnotationRevision": prior["result"]["graphAnnotationRevision"],
                                "restoredGraphObjectRevision": prior["result"]["graph"]["meta"]["revision"],
                            }
                        await websocket.send_json(
                            {
                                "type": "GRAPH_CREATED",
                                "roomId": room_code,
                                "senderId": user_id,
                                "payload": {
                                    "graph": ack_graph,
                                    **restore_fields,
                                    "graphRevision": room_manager.get_graph_revision(
                                        canonical_room_id
                                    ),
                                    "acknowledged": True,
                                    "duplicate": True,
                                    "operationId": operation_id,
                                },
                            }
                        )
                        continue

                if room_manager.find_graph(canonical_room_id, spec.id) is not None:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_EXISTS",
                        message="A graph with this id already exists in this room.",
                        event="GRAPH_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        graph_id=spec.id,
                        operation_id=operation_id,
                    )
                    continue

                if room_manager.graph_was_deleted(canonical_room_id, spec.id):
                    # The room deleted this id in this epoch; a stale tab (or a
                    # hydrate from a lesson saved before the deletion) must not
                    # resurrect it. An explicit `restore` is only the local undo
                    # of the delete for its deleter (or the host); a client flag
                    # alone is never resurrection authority.
                    deleter = room_manager.graph_deleted_by(
                        canonical_room_id, spec.id
                    )
                    restore_allowed = restore and (
                        is_host or deleter is None or deleter == user_id
                    )
                    if not restore_allowed:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="GRAPH_WAS_DELETED",
                            message=(
                                "This graph was deleted from the room while you "
                                "were away. Your copy was removed too."
                            ),
                            event="GRAPH_CREATED",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            graph_id=spec.id,
                            operation_id=operation_id,
                        )
                        continue

                receipt = None
                if restore:
                    receipt = room_manager.deleted_graph_contents(canonical_room_id, spec.id)
                    if (
                        not room_manager.graph_was_deleted(canonical_room_id, spec.id)
                        or receipt is None
                        or receipt["operationId"] != restore_deletion_id
                    ):
                        await _reject_event(
                            websocket, room_code, code="GRAPH_HISTORY_EXPIRED",
                            message="This graph change can no longer be undone. The board was not changed.",
                            event="GRAPH_CREATED", user_id=user_id, room_id=canonical_room_id,
                            graph_id=spec.id, operation_id=operation_id,
                        )
                        continue

                # An exact authoritative restore retains the old authored
                # graph; the client cannot create new ambiguous notation.
                if receipt is None:
                    notation_errors=list(legacy_notation_fields(raw_graph).values())
                    if notation_errors:
                        await _send_graph_errors(websocket,room_code,code="INVALID_GRAPH",
                            message="Use explicit mathematical notation.",errors=notation_errors)
                        continue

                if (
                    len(room_manager.get_graphs(canonical_room_id))
                    >= limits.GRAPH_MAX_PER_LESSON
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_LIMIT_EXCEEDED",
                        message=(
                            "This lesson already holds "
                            f"{limits.GRAPH_MAX_PER_LESSON} graphs."
                        ),
                        event="GRAPH_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        graph_id=spec.id,
                        operation_id=operation_id,
                    )
                    continue

                now = utc_now_iso()
                canonical = canonical_graph(
                    spec,
                    meta=build_meta(
                        created_by=user_id,
                        created_at=now,
                        updated_by=None,
                        updated_at=None,
                        revision=1,
                    ),
                )
                # Teaching state is authored only by a validated host view push.
                for key in ("presentationView", "presentationCamera", "presentationRevision"):
                    canonical.pop(key, None)
                restored_marks = []
                if receipt is not None:
                    graph_before = receipt["graph"]
                    graph_meta = graph_before["meta"]
                    # Do not take old content or authorship from the client.
                    canonical = {
                        **graph_before,
                        "meta": {
                            **graph_meta, "revision": int(graph_meta["revision"]) + 2,
                            "updatedBy": user_id, "updatedAt": now,
                        },
                    }
                    restored_marks = [
                        {**mark, "revision": int(mark.get("revision") or 0) + 1}
                        for mark in receipt["marks"]
                    ]
                    existing_marks = room_manager.get_graph_annotations(canonical_room_id)
                    existing_ids = {mark["id"] for mark in existing_marks}
                    if (
                        len(existing_marks) + len(restored_marks) > limits.GRAPH_ANNOTATION_MAX_PER_ROOM
                        or any(mark["id"] in existing_ids for mark in restored_marks)
                    ):
                        await _reject_event(
                            websocket, room_code, code="GRAPH_HISTORY_MARK_CONFLICT",
                            message="This graph and its marks cannot be restored together. The board was not changed.",
                            event="GRAPH_CREATED", user_id=user_id, room_id=canonical_room_id,
                            graph_id=spec.id, operation_id=operation_id,
                        )
                        continue
                if (
                    room_manager.projected_state_bytes(
                        canonical_room_id, extra_graph=canonical, restored_annotations=restored_marks,
                    )
                    > limits.ROOM_SNAPSHOT_MAX_BYTES
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ROOM_STATE_LIMIT_EXCEEDED",
                        message="Room state limit reached. Remove some graphs to continue.",
                        event="GRAPH_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        size_bytes=room_manager.serialized_size(canonical),
                        graph_id=spec.id,
                        operation_id=operation_id,
                    )
                    continue

                restore_fields = {}
                if receipt is not None:
                    graph_revision, annotation_revision = room_manager.restore_deleted_graph(
                        canonical_room_id, canonical, restored_marks,
                    )
                    restore_fields = {
                        "restoredAnnotations": restored_marks,
                        "graphAnnotationRevision": annotation_revision,
                        "restoredGraphObjectRevision": canonical["meta"]["revision"],
                    }
                else:
                    graph_revision = room_manager.put_graph(canonical_room_id, canonical, created=True)
                room_manager.forget_graph_operations(canonical_room_id, spec.id)
                ack_payload: dict[str, Any] = {
                    "graph": canonical,
                    "graphRevision": graph_revision,
                    **restore_fields,
                    "acknowledged": True,
                }
                if operation_id is not None:
                    room_manager.remember_object_operation(
                        canonical_room_id,
                        operation_id,
                        event="GRAPH_CREATED",
                        object_id=spec.id,
                        digest=digest,
                        result={
                            "graph": canonical,
                            "graphRevision": graph_revision,
                            "graphAnnotationRevision": restore_fields.get("graphAnnotationRevision"),
                        },
                    )
                    ack_payload["operationId"] = operation_id
                await websocket.send_json(
                    {
                        "type": "GRAPH_CREATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": ack_payload,
                    }
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "GRAPH_CREATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "graph": canonical,
                            "graphRevision": graph_revision,
                            **restore_fields,
                        },
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "GRAPH_ANNOTATION_PREVIEW":
                if not await _admit_graph_event(websocket, room_code, canonical_room_id,
                    user_id, event_type, payload, 8192, bucket="wsmarkpreview"):
                    continue
                graph_id, raw = payload.get("graphId"), payload.get("preview")
                if set(payload) != {"graphId","preview"} or not isinstance(graph_id,str) or not 0 < len(graph_id) <= 128:
                    continue
                # Clear only this socket author's preview; never a durable operation.
                if raw is not None:
                    now = _cursor_monotonic()
                    if now-last_mark_preview_at < .09:
                        continue
                    last_mark_preview_at = now
                    if not isinstance(raw,dict) or raw.get("graphId") != graph_id or raw.get("kind") not in ("pen","line","arrow","rectangle","ellipse","highlight"):
                        continue
                    checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                    if checked is None or not (can_member_highlight(checked.room,checked.member)
                        if raw["kind"]=="highlight" else can_member_write(checked.room,checked.member)):
                        continue
                    points=raw.get("points")
                    if not isinstance(points,list) or not 2 <= len(points) <= 64:
                        continue
                    raw={**raw,"authorId":user_id,"authorName":user_name,"createdAt":datetime.now(timezone.utc).isoformat()}
                    if validate_annotation(raw,prefix="preview"):
                        continue
                    mark=parse_annotation(raw)
                    if annotation_target_error(mark,room_manager.find_graph(canonical_room_id,graph_id)):
                        continue
                    raw=mark.model_dump(exclude_none=True)
                await room_manager.broadcast_to_room(canonical_room_id,
                    {"type":event_type,"roomId":room_code,"senderId":user_id,
                     "payload":{"graphId":graph_id,"preview":raw}},exclude_websocket=websocket,include_joining=False)
                continue

            if event_type == "GRAPH_INSPECTION":
                # Teaching-only world-coordinate hover. No board revision, save,
                # ownership change or replay on reconnect; bounded by the
                # existing graph message budget, with coalesced host sampling.
                checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                if checked is None or checked.member.admission_status != "ADMITTED" or not is_host:
                    await _reject_event(websocket, room_code, code="FORBIDDEN_ACTION",
                        message="Only the host can share an inspection.", event=event_type,
                        user_id=user_id, room_id=canonical_room_id)
                    continue
                if not await _admit_graph_event(websocket, room_code, canonical_room_id,
                      user_id, event_type, payload, 512, bucket="wsinspection"):
                    continue
                graph_id, revision, point = payload.get("graphId"), payload.get("revision"), payload.get("point")
                if "pinned" in payload and type(payload["pinned"]) is not bool:
                    continue
                if not isinstance(graph_id, str) or not 0 < len(graph_id) <= 128 or type(revision) is not int or revision < 0 or "point" not in payload:
                    continue
                stored = room_manager.find_graph(canonical_room_id, graph_id)
                if stored is None or int((stored.get("meta") or {}).get("revision", 0)) != revision:
                    continue
                if point is not None:
                    if not isinstance(point, dict):
                        continue
                    kind = point.get("kind")
                    coords = ("x", "y", "z") if kind == "scene" else ("x", "y")
                    objid = point.get("objectId")
                    if kind not in ("curve","scene") or set(point) != {"kind","objectId",*coords} or not isinstance(objid,str) or not 0 < len(objid) <= 128:
                        continue
                    if not all(type(point[k]) in (int,float) and -1_000_000 <= point[k] <= 1_000_000 for k in coords):
                        continue
                    definition = stored.get("definition") or {}
                    if kind == "curve" and stored.get("kind") == "cartesian-function-2d":
                        items = definition.get("curves") or []
                    elif kind == "scene" and stored.get("kind") == "scene-3d":
                        items = definition.get("objects") or []
                    else:
                        continue
                    visible = any(item.get("id")==objid and item.get("visible") is True for item in items)
                    if not visible and kind == "scene" and objid.startswith("slice:"):
                        visible = any(f"slice:{item.get('id')}:{sl.get('id')}" == objid
                            for item in items if item.get("visible") is True
                            for sl in definition.get("slices") or [] if sl.get("visible") is True)
                    if not visible:
                        continue
                await room_manager.broadcast_to_room(canonical_room_id,
                    {"type":event_type,"roomId":room_code,"senderId":user_id,
                     "payload":{"graphId":graph_id,"revision":revision,"point":point,
                                **({"pinned":True} if payload.get("pinned") is True else {})}},
                    exclude_websocket=websocket, include_joining=False)
                continue

            if event_type == "GRAPH_PLACEMENT_PREVIEW":
                # Non-durable classroom presentation, never part of a save or Undo.
                if not await _admit_graph_event(websocket, room_code, canonical_room_id,
                                                user_id, event_type, payload, 768):
                    continue
                checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                if checked is None or not can_member_write(checked.room, checked.member):
                    await _reject_event(websocket, room_code, code="FORBIDDEN_WRITE",
                                        message="Write permission is required to move a graph.",
                                        event=event_type, user_id=user_id, room_id=canonical_room_id)
                    continue
                graph_id, base, box = payload.get("graphId"), payload.get("baseRevision"), payload.get("box")
                valid_operation, gesture = _parse_operation_id(payload)
                if not (isinstance(graph_id, str) and 0 < len(graph_id) <= 128 and
                        type(base) is int and base >= 0 and valid_operation and gesture and "box" in payload):
                    continue
                stored = room_manager.find_graph(canonical_room_id, graph_id)
                if stored is None or int((stored.get("meta") or {}).get("revision", 0)) != base:
                    continue
                ranges = {"x": (-1_000_000, 1_000_000), "y": (-1_000_000, 1_000_000),
                          "width": (240, 4000), "height": (180, 4000)}
                if box is not None and not (isinstance(box, dict) and box.keys() == ranges.keys()
                        and all(type(box[k]) in (int, float) and lo <= box[k] <= hi
                                for k, (lo, hi) in ranges.items())):
                    continue
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {"type": event_type, "roomId": room_code, "senderId": user_id,
                     "payload": {"graphId": graph_id, "baseRevision": base, "operationId": gesture, "box": box}},
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "GRAPH_UPDATED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to edit graphs.",
                            },
                        }
                    )
                    continue

                if not await _admit_graph_event(
                    websocket,
                    room_code,
                    canonical_room_id,
                    user_id,
                    "GRAPH_UPDATED",
                    payload,
                    graph_event_max_bytes(payload.get("graph")),
                ):
                    continue

                raw_graph = payload.get("graph")
                base_revision = payload.get("baseRevision")
                identifier, _, _ = spec_envelope(raw_graph)
                if identifier is None or not isinstance(base_revision, int) or isinstance(
                    base_revision, bool
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="GRAPH_UPDATED requires graph.id and an integer baseRevision.",
                        event="GRAPH_UPDATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                stored = room_manager.find_graph(canonical_room_id, identifier)
                if stored is None:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_NOT_FOUND",
                        message="That graph is no longer in this room.",
                        event="GRAPH_UPDATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                stored_meta = stored.get("meta") or {}
                current_revision = int(stored_meta.get("revision", 0))
                operation_id = payload.get("operationId")
                if not isinstance(operation_id, str) or not operation_id:
                    operation_id = None
                else:
                    operation_id = operation_id[:128]
                digest = _graph_operation_digest(raw_graph) if operation_id else ""
                if operation_id is not None:
                    seen = room_manager.graph_operation(canonical_room_id, operation_id)
                    if seen is not None:
                        seen_graph_id, _, seen_digest = seen
                        if seen_graph_id == identifier and seen_digest == digest:
                            # The same mutation again: the first copy either
                            # applied or was a no-op, and this frame is the
                            # retransmission of a lost acknowledgement. Confirm
                            # against the revision the room holds now, without
                            # re-judging it as stale and without writing twice.
                            await _send_graph_update_ack(
                                websocket,
                                room_code,
                                payload,
                                graph_id=identifier,
                                revision=current_revision,
                                applied=False,
                            )
                            continue
                        await _reject_event(
                            websocket,
                            room_code,
                            code="OPERATION_REUSED",
                            message=(
                                "That operation id was already used for a different "
                                "change. Reload the graph and try again."
                            ),
                            event="GRAPH_UPDATED",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            graph_id=identifier,
                        )
                        continue
                if base_revision != current_revision:
                    # Hand back the current spec so the client can rebase without
                    # a second round trip. There is no merge, by design.
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "STALE_GRAPH",
                                "message": (
                                    "This graph changed while you were editing it. "
                                    "Reload it before saving."
                                ),
                                "graphId": identifier,
                                **(
                                    {"operationId": operation_id}
                                    if operation_id and stored.get("kind") == "cartesian-function-2d"
                                    else {}
                                ),
                                "currentRevision": current_revision,
                                "graph": stored,
                            },
                        }
                    )
                    continue

                # Teaching is independent of content. Never let an editor's stale
                # payload reset, forge or move the host's shared presentation.
                raw_graph = {**raw_graph}
                for key in ("presentationView", "presentationCamera", "presentationRevision"):
                    raw_graph.pop(key, None)
                    if key in stored:
                        raw_graph[key] = stored[key]

                errors = validate_any_graph(raw_graph, prefix="graph", stored=stored)
                if errors:
                    await _send_graph_errors(
                        websocket,
                        room_code,
                        code="INVALID_GRAPH",
                        message="This graph is not valid.",
                        errors=errors,
                    )
                    continue
                spec = graph_model(raw_graph)

                old_notation=legacy_notation_fields(stored)
                prior_notation=room_manager.prior_legacy_graph_fields(canonical_room_id,identifier)
                notation_errors=[error for digest,error in legacy_notation_fields(raw_graph).items()
                                 if digest not in old_notation and digest not in prior_notation]
                if notation_errors:
                    await _send_graph_errors(websocket,room_code,code="INVALID_GRAPH",
                        message="Use explicit mathematical notation.",errors=notation_errors)
                    continue

                # A retry of the exact same content is a no-op: no broadcast and
                # no revision bump, so a duplicated frame cannot fork the state.
                if spec_matches(spec, stored):
                    if operation_id is not None:
                        room_manager.remember_graph_operation(
                            canonical_room_id,
                            operation_id,
                            graph_id=identifier,
                            revision=current_revision,
                            digest=digest,
                        )
                    await _send_graph_update_ack(
                        websocket,
                        room_code,
                        payload,
                        graph_id=str(stored.get("id", "")),
                        revision=current_revision,
                        applied=False,
                    )
                    continue

                now = utc_now_iso()
                canonical = canonical_graph(
                    spec,
                    meta=build_meta(
                        created_by=str(stored_meta.get("createdBy", user_id)),
                        created_at=str(stored_meta.get("createdAt", now)),
                        updated_by=user_id,
                        updated_at=now,
                        revision=current_revision + 1,
                    ),
                )
                if (
                    room_manager.projected_state_bytes(
                        canonical_room_id, extra_graph=canonical
                    )
                    > limits.ROOM_SNAPSHOT_MAX_BYTES
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ROOM_STATE_LIMIT_EXCEEDED",
                        message="Room state limit reached. Remove some graphs to continue.",
                        event="GRAPH_UPDATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        size_bytes=room_manager.serialized_size(canonical),
                    )
                    continue

                graph_revision = room_manager.put_graph(
                    canonical_room_id, canonical, created=False
                )
                room_manager.remember_legacy_graph_fields(canonical_room_id,identifier,old_notation)
                removed_annotations = []
                if canonical.get("kind") == "scene-3d":
                    surfaces = {obj["id"] for obj in canonical["definition"]["objects"] if obj["kind"] == "surface"}
                    removed_annotations = room_manager.remove_annotations_for_missing_surfaces(
                        canonical_room_id, canonical["id"], surfaces,
                    )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "GRAPH_UPDATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "graph": canonical,
                            "graphRevision": graph_revision,
                        },
                    },
                    exclude_websocket=websocket,
                )
                if removed_annotations:
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {"type": "SCENE_ANNOTATIONS_PRUNED", "roomId": room_code, "senderId": "server",
                         "payload": {"marks": removed_annotations}},
                    )
                # The sender never sees its own broadcast, so the revision it
                # holds is a claim. This ack is the authority: it names the
                # operation and the revision the room stored.
                if operation_id is not None:
                    room_manager.remember_graph_operation(
                        canonical_room_id,
                        operation_id,
                        graph_id=str(canonical.get("id", "")),
                        revision=current_revision + 1,
                        digest=digest,
                    )
                await _send_graph_update_ack(
                    websocket,
                    room_code,
                    payload,
                    graph_id=str(canonical.get("id", "")),
                    revision=current_revision + 1,
                    applied=True,
                )
                continue

            if event_type == "GRAPH_DELETED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    _, operation_id = _parse_operation_id(payload)
                    await _reject_event(
                        websocket, room_code, code="FORBIDDEN_WRITE",
                        message="Write permission is required to delete graphs.", event="GRAPH_DELETED",
                        user_id=user_id, room_id=canonical_room_id, operation_id=operation_id,
                    )
                    continue

                if not await _admit_graph_event(
                    websocket,
                    room_code,
                    canonical_room_id,
                    user_id,
                    "GRAPH_DELETED",
                    payload,
                ):
                    continue

                graph_id = payload.get("graphId")
                base_revision = payload.get("baseRevision")
                if (
                    not isinstance(graph_id, str)
                    or not graph_id
                    or not isinstance(base_revision, int)
                    or isinstance(base_revision, bool)
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="GRAPH_DELETED requires graphId and an integer baseRevision.",
                        event="GRAPH_DELETED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                op_valid, operation_id = _parse_operation_id(payload)
                if not op_valid:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a short string without control characters.",
                        event="GRAPH_DELETED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        graph_id=graph_id,
                        operation_id=None,
                    )
                    continue
                annotation_guard = payload.get("baseGraphAnnotationRevision")
                digest = _lifecycle_digest(
                    "GRAPH_DELETED",
                    {
                        "graphId": graph_id, "baseRevision": base_revision,
                        "baseGraphAnnotationRevision": annotation_guard,
                    },
                )
                if operation_id is not None:
                    prior = room_manager.object_operation(
                        canonical_room_id, operation_id
                    )
                    if prior is not None:
                        if prior["event"] != "GRAPH_DELETED" or prior["digest"] != digest:
                            await _reject_event(
                                websocket,
                                room_code,
                                code="OPERATION_REUSED",
                                message="This operation id was already used for a different change.",
                                event="GRAPH_DELETED",
                                user_id=user_id,
                                room_id=canonical_room_id,
                                graph_id=graph_id,
                                operation_id=operation_id,
                            )
                            continue
                        await websocket.send_json(
                            {
                                "type": "GRAPH_DELETED",
                                "roomId": room_code,
                                "senderId": user_id,
                                "payload": {
                                    **prior["result"],
                                    "acknowledged": True,
                                    "duplicate": True,
                                    "operationId": operation_id,
                                },
                            }
                        )
                        continue

                stored = room_manager.find_graph(canonical_room_id, graph_id)
                if stored is None:
                    prior_delete = room_manager.object_operation(
                        canonical_room_id,
                        operation_id or "",
                    )
                    if prior_delete is not None and prior_delete["event"] == "GRAPH_DELETED":
                        await websocket.send_json(
                            {
                                "type": "GRAPH_DELETED",
                                "roomId": room_code,
                                "senderId": user_id,
                                "payload": {
                                    **prior_delete["result"],
                                    "acknowledged": True,
                                    "duplicate": True,
                                    **(
                                        {"operationId": operation_id}
                                        if operation_id is not None
                                        else {}
                                    ),
                                },
                            }
                        )
                        continue
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_NOT_FOUND",
                        message="That graph is no longer in this room.",
                        event="GRAPH_DELETED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        graph_id=graph_id,
                        operation_id=operation_id,
                    )
                    continue

                current_revision = int((stored.get("meta") or {}).get("revision", 0))
                if base_revision != current_revision:
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "STALE_GRAPH",
                                "message": (
                                    "This graph changed while you were editing it. "
                                    "Reload it before deleting."
                                ),
                                "graphId": graph_id,
                                "currentRevision": current_revision,
                                "graph": stored,
                                **(
                                    {"operationId": operation_id}
                                    if operation_id is not None
                                    else {}
                                ),
                            },
                        }
                    )
                    continue

                if annotation_guard is not None and (
                    type(annotation_guard) is not int
                    or annotation_guard != room_manager.get_graph_annotation_revision(canonical_room_id)
                ):
                    await _reject_event(
                        websocket, room_code, code="GRAPH_HISTORY_MARK_CONFLICT",
                        message="Graph marks changed since Undo, so Redo did not delete the graph. Review the board before deleting it again.",
                        event="GRAPH_DELETED", user_id=user_id, room_id=canonical_room_id,
                        graph_id=graph_id, operation_id=operation_id,
                    )
                    continue

                room_manager.remember_deleted_graph_contents(canonical_room_id, stored, operation_id)
                graph_revision = room_manager.delete_graph(
                    canonical_room_id, graph_id, actor_id=user_id
                )
                room_manager.forget_graph_operations(canonical_room_id, graph_id)
                # An annotation whose graph is gone can never be drawn again, so
                # the delete cascades. There is no foreign key to do it: the
                # collection is JSON in the lesson row.
                annotation_revision = room_manager.remove_annotations_for_graph(
                    canonical_room_id, graph_id
                )
                deleted_payload: dict[str, Any] = {
                    "graphId": graph_id,
                    "graphRevision": graph_revision,
                    "revision": current_revision + 1,
                    "graphAnnotationRevision": annotation_revision,
                }
                if operation_id is not None:
                    room_manager.remember_object_operation(
                        canonical_room_id,
                        operation_id,
                        event="GRAPH_DELETED",
                        object_id=graph_id,
                        digest=digest,
                        result=deleted_payload,
                    )
                deleted_graph = {
                    "type": "GRAPH_DELETED",
                    "roomId": room_code,
                    "senderId": user_id,
                    "payload": deleted_payload,
                }
                await websocket.send_json({
                    **deleted_graph,
                    "payload": {
                        **deleted_graph["payload"],
                        "acknowledged": True,
                        **(
                            {"operationId": operation_id}
                            if operation_id is not None
                            else {}
                        ),
                    },
                })
                await room_manager.broadcast_to_room(
                    canonical_room_id, deleted_graph, exclude_websocket=websocket,
                )
                continue

            if event_type == "GRAPH_VIEW_PUSH":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                # Sharing a view is a teaching action, not a board edit: it is
                # owner-only even when a student holds write permission.
                if (
                    checked is None
                    or checked.member.admission_status != "ADMITTED"
                    or not is_host
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can share a graph view.",
                            },
                        }
                    )
                    continue

                if not await _admit_graph_event(
                    websocket,
                    room_code,
                    canonical_room_id,
                    user_id,
                    "GRAPH_VIEW_PUSH",
                    payload,
                ):
                    continue

                graph_id = payload.get("graphId")
                raw_view = payload.get("view")
                if not isinstance(graph_id, str) or not graph_id:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="GRAPH_VIEW_PUSH requires a graphId string.",
                        event="GRAPH_VIEW_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                stored = room_manager.find_graph(canonical_room_id, graph_id)
                if stored is None:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_NOT_FOUND",
                        message="That graph is no longer in this room.",
                        event="GRAPH_VIEW_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                try:
                    view = GraphView.model_validate(raw_view)
                except Exception:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_GRAPH",
                        message="GRAPH_VIEW_PUSH requires a valid view object.",
                        event="GRAPH_VIEW_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                if not (
                    all(
                        math.isfinite(value)
                        for value in (view.xMin, view.xMax, view.yMin, view.yMax)
                    )
                    and view.xMin < view.xMax
                    and view.yMin < view.yMax
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_GRAPH",
                        message="View bounds must be finite and satisfy min < max.",
                        event="GRAPH_VIEW_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                if spec_envelope(stored)[2] != CARTESIAN_2D_KIND:
                    continue
                previous = GraphSpec.model_validate(stored)
                spec = clamp_view(previous.model_copy(update={"view": view}))
                view = spec.view
                if view.xMin >= view.xMax or view.yMin >= view.yMax:
                    continue
                if payload.get("preview") is True:
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {"type": "GRAPH_VIEW_PREVIEW", "roomId": room_code, "senderId": user_id,
                         "payload": {"graphId": graph_id, "view": view.model_dump(mode="json", exclude_none=True),
                                     "graphRevision": room_manager.get_graph_revision(canonical_room_id),
                                     "presentationBase": int(stored.get("presentationRevision") or 0)}},
                        exclude_websocket=websocket,
                    )
                    continue

                stored_meta = stored.get("meta") or {}
                current_revision = int(stored_meta.get("revision", 0))
                teaching = payload.get("receipt") is True
                pose_revision = int(stored.get("presentationRevision") or 0)
                if teaching:
                    # Content revision guards graph edits/undo. A camera/viewport
                    # has its own clock and must never invalidate an editor.
                    pose = view.model_dump(mode="json", exclude_none=True)
                    changed = stored.get("presentationView") != pose
                    if changed:
                        pose_revision += 1
                    canonical = {**stored, "presentationView": pose, "presentationRevision": pose_revision}
                else:
                    # Existing explicit GraphViewPush clients authored the 2D view.
                    # Retain that protocol and its graph-content receipt semantics.
                    now = utc_now_iso()
                    canonical = canonical_spec(spec, meta=build_meta(
                        created_by=str(stored_meta.get("createdBy", user_id)),
                        created_at=str(stored_meta.get("createdAt", now)),
                        updated_by=user_id, updated_at=now, revision=current_revision + 1,
                    ))
                    changed = True
                if room_manager.projected_state_bytes(canonical_room_id, extra_graph=canonical) > limits.ROOM_SNAPSHOT_MAX_BYTES:
                    await _reject_event(websocket, room_code, code="ROOM_STATE_LIMIT_EXCEEDED",
                                        message="The board is too large to save this view.", event=event_type,
                                        user_id=user_id, room_id=canonical_room_id)
                    continue
                graph_revision = (room_manager.put_graph(canonical_room_id, canonical, created=False)
                                  if changed else room_manager.get_graph_revision(canonical_room_id))
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "GRAPH_VIEW_CHANGED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "graphId": graph_id,
                            "view": canonical["presentationView" if teaching else "view"],
                            **({"presentationRevision": pose_revision} if teaching else {}),
                            "revision": canonical["meta"]["revision"],
                            "graphRevision": graph_revision,
                        },
                    },
                    exclude_websocket=None if payload.get("receipt") is True else websocket,
                )
                continue

            if event_type == "GRAPH_CAMERA_PUSH":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                # Sharing a camera is a teaching action, like sharing a view: it is
                # owner-only even when a participant holds write permission. A
                # participant who could move everyone's camera would be able to take
                # the room's attention away from the board.
                if (
                    checked is None
                    or checked.member.admission_status != "ADMITTED"
                    or not is_host
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the host can share a 3D camera.",
                            },
                        }
                    )
                    continue

                if not await _admit_graph_event(
                    websocket,
                    room_code,
                    canonical_room_id,
                    user_id,
                    "GRAPH_CAMERA_PUSH",
                    payload,
                ):
                    continue

                graph_id = payload.get("graphId")
                raw_camera = payload.get("camera")
                stored = (
                    room_manager.find_graph(canonical_room_id, graph_id)
                    if isinstance(graph_id, str) and graph_id
                    else None
                )
                if stored is None:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_NOT_FOUND",
                        message="That graph is no longer in this room.",
                        event="GRAPH_CAMERA_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue
                if spec_envelope(stored)[2] != SCENE_3D_KIND:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="WRONG_GRAPH_KIND",
                        message="Only a 3D scene has a camera to share.",
                        event="GRAPH_CAMERA_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                camera = _validated_camera(raw_camera)
                if camera is None:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message=(
                            "GRAPH_CAMERA_PUSH needs a camera with a finite position, "
                            "a finite target that differs from it, and a projection of "
                            "'perspective' or 'orthographic'."
                        ),
                        event="GRAPH_CAMERA_PUSH",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                # Ordinary preview frames are ephemeral. Only a settled,
                # explicitly marked teaching pose becomes the reopening default;
                # the authored camera and all contemporary edits are untouched.
                remember = payload.get("remember") is True
                receipt = {
                    "graphRevision": room_manager.get_graph_revision(canonical_room_id),
                    "presentationBase": int(stored.get("presentationRevision") or 0),
                } if payload.get("preview") is True else {}
                if remember:
                    rev = int((stored.get("meta") or {}).get("revision", 0))
                    pose_revision = int(stored.get("presentationRevision") or 0)
                    if stored.get("presentationCamera") != camera:
                        pose_revision += 1
                        record = {**stored, "presentationCamera": camera, "presentationRevision": pose_revision}
                        if room_manager.projected_state_bytes(canonical_room_id, extra_graph=record) > limits.ROOM_SNAPSHOT_MAX_BYTES:
                            await _reject_event(websocket, room_code, code="ROOM_STATE_LIMIT_EXCEEDED",
                                                message="The board is too large to save this view.", event=event_type,
                                                user_id=user_id, room_id=canonical_room_id)
                            continue
                        collection = room_manager.put_graph(canonical_room_id, record, created=False)
                    else:
                        collection = room_manager.get_graph_revision(canonical_room_id)
                    receipt = {"revision": rev, "presentationRevision": pose_revision, "graphRevision": collection}
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {"type": "GRAPH_CAMERA_CHANGED", "roomId": room_code, "senderId": user_id,
                     "payload": {"graphId": graph_id, "camera": camera, **receipt}},
                    exclude_websocket=None if remember else websocket,
                )
                continue

            if event_type == "GRAPH_ANNOTATION_COMMAND":
                sequence = payload.get("sequence")
                if type(sequence) is not int or not 0 < sequence <= 2_147_483_647:
                    await _send_protocol_error(websocket, room_code, "INVALID_ANNOTATION", "Invalid annotation sequence.")
                    continue
                op_valid, operation_id = _parse_operation_id(payload)
                if not op_valid:
                    await _send_protocol_error(
                        websocket,
                        room_code,
                        "INVALID_PAYLOAD",
                        "operationId must be a short string without control characters.",
                    )
                    continue
                annotation_target_id = payload.get("annotationId")
                if not isinstance(annotation_target_id, str):
                    raw_annotation = payload.get("annotation")
                    annotation_target_id = (
                        raw_annotation.get("id")
                        if isinstance(raw_annotation, dict)
                        and isinstance(raw_annotation.get("id"), str)
                        else ""
                    )
                digest = _lifecycle_digest(
                    "GRAPH_ANNOTATION_COMMAND",
                    {
                        key: value
                        for key, value in payload.items()
                        if key not in ("operationId", "sequence", "lease")
                    },
                )
                try:
                    checked = _check_member_in_fresh_session(websocket, canonical_room_id, user_id)
                    if checked is None or not can_member_write(checked.room, checked.member):
                        raise AnnotationConflict("FORBIDDEN_WRITE", "Write permission is required to change annotations.")
                    if payload.get("lease") != annotation_lease:
                        raise AnnotationConflict("STALE_ANNOTATION", "This annotation action has expired.")
                    if operation_id is not None:
                        prior = room_manager.annotation_operation(
                            canonical_room_id, operation_id
                        )
                        if prior is not None:
                            if prior["digest"] != digest or prior["event"] not in (
                                "GRAPH_ANNOTATION_ADDED",
                                "GRAPH_ANNOTATION_REMOVED",
                            ):
                                raise AnnotationConflict(
                                    "OPERATION_REUSED",
                                    "This operation id was already used for a different change.",
                                )
                            last_annotation_sequence = max(
                                last_annotation_sequence, sequence
                            )
                            await websocket.send_json(
                                {
                                    "type": prior["event"],
                                    "roomId": room_code,
                                    "senderId": user_id,
                                    "payload": {
                                        **prior["result"],
                                        "sequence": sequence,
                                        "duplicate": True,
                                        "operationId": operation_id,
                                    },
                                }
                            )
                            continue
                    if sequence <= last_annotation_sequence:
                        raise AnnotationConflict("STALE_ANNOTATION", "This annotation action has expired.")
                    last_annotation_sequence = sequence
                    result_type, result = apply_annotation_command(
                        room_manager, canonical_room_id, payload,
                        actor_id=user_id, actor_name=user_name, is_host=checked.room.owner_id == user_id,
                    )
                except AnnotationConflict as error:
                    await websocket.send_json({
                        "type": "GRAPH_ANNOTATION_REJECTED", "roomId": room_code, "senderId": "server",
                        "payload": {
                            "sequence": sequence,
                            "code": error.code,
                            "message": str(error),
                            **(
                                {"operationId": operation_id}
                                if operation_id is not None
                                else {}
                            ),
                        },
                    })
                else:
                    if operation_id is not None:
                        room_manager.remember_annotation_operation(
                            canonical_room_id,
                            operation_id,
                            event=result_type,
                            object_id=annotation_target_id,
                            digest=digest,
                            result=result,
                        )
                    event = {
                        "type": result_type, "roomId": room_code, "senderId": user_id, "payload": result,
                    }
                    await websocket.send_json({
                        **event, "payload": {
                            **result,
                            "sequence": sequence,
                            **(
                                {"operationId": operation_id}
                                if operation_id is not None
                                else {}
                            ),
                        },
                    })
                    await room_manager.broadcast_to_room(canonical_room_id, event, exclude_websocket=websocket)
                continue

            if event_type == "GRAPH_ANNOTATION_ADDED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                # Read before the permission check: every refusal below echoes the
                # id so the sender can take back exactly the mark that was
                # refused. It is excluded from the broadcast of its own
                # annotation, so it would otherwise never learn its fate and would
                # keep a mark the room never accepted.
                raw_annotation = payload.get("annotation")
                raw_annotation_id = (
                    raw_annotation.get("id") if isinstance(raw_annotation, dict) else None
                )
                if not isinstance(raw_annotation_id, str):
                    raw_annotation_id = None
                # A durable mark on a graph is board content, so it needs the same
                # permission the graph itself needs. The *ephemeral* pointing a
                # `can_highlight` participant gets travels on HIGHLIGHT_UPDATE with
                # a `graphId`, which keeps that permission exactly as it was.
                if checked is None or not can_member_write(checked.room, checked.member):
                    await _send_protocol_error(
                        websocket,
                        room_code,
                        "FORBIDDEN_WRITE",
                        "Write permission is required to annotate graphs.",
                        annotation_id=raw_annotation_id,
                    )
                    continue

                errors = validate_annotation(raw_annotation, prefix="annotation")
                if errors:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_ANNOTATION",
                        message=errors[0],
                        event="GRAPH_ANNOTATION_ADDED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        annotation_id=raw_annotation_id,
                    )
                    continue
                annotation = parse_annotation(raw_annotation)

                if annotation.schemaVersion != 1:
                    await _send_protocol_error(
                        websocket, room_code, "INVALID_ANNOTATION",
                        "Use an annotation command for version 2 marks.",
                        annotation_id=annotation.id,
                    )
                    continue

                target = room_manager.find_graph(canonical_room_id, annotation.graphId)
                target_error = annotation_target_error(annotation, target)
                if target_error:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="GRAPH_NOT_FOUND" if target is None else "INVALID_ANNOTATION_TARGET",
                        message=target_error,
                        event="GRAPH_ANNOTATION_ADDED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        annotation_id=annotation.id,
                    )
                    continue

                existing = room_manager.find_graph_annotation(
                    canonical_room_id, annotation.id
                )
                if room_manager.find_removed_annotation(canonical_room_id, annotation.id) is not None:
                    await _send_protocol_error(
                        websocket, room_code, "STALE_ANNOTATION", "This annotation was removed.",
                        annotation_id=annotation.id,
                    )
                    continue
                if existing is not None:
                    existing_mark = parse_annotation(existing)
                    same_draft = annotation.model_dump(exclude={"authorId", "authorName", "createdAt", "revision"}) == existing_mark.model_dump(
                        exclude={"authorId", "authorName", "createdAt", "revision"}
                    )
                    if existing.get("authorId") != user_id or not same_draft:
                        await _send_protocol_error(
                            websocket, room_code, "ANNOTATION_EXISTS",
                            "This annotation ID already belongs to a saved mark.",
                            annotation_id=annotation.id,
                        )
                    # An exact duplicate has no effect, including on the saved author and timestamp.
                    continue
                if existing is None and (
                    len(room_manager.get_graph_annotations(canonical_room_id))
                    >= limits.GRAPH_ANNOTATION_MAX_PER_ROOM
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ANNOTATION_LIMIT_EXCEEDED",
                        message=(
                            "This lesson already holds "
                            f"{limits.GRAPH_ANNOTATION_MAX_PER_ROOM} annotations. "
                            "Erase some to continue."
                        ),
                        event="GRAPH_ANNOTATION_ADDED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        annotation_id=annotation.id,
                    )
                    continue

                canonical_annotation_payload = canonical_annotation(
                    annotation,
                    author_id=user_id,
                    author_name=user_name,
                    created_at=utc_now_iso(),
                )
                if (
                    room_manager.serialized_size(canonical_annotation_payload)
                    > limits.GRAPH_ANNOTATION_EVENT_MAX_BYTES
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ANNOTATION_LIMIT_EXCEEDED",
                        message="This annotation is too large to share.",
                        event="GRAPH_ANNOTATION_ADDED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        size_bytes=room_manager.serialized_size(
                            canonical_annotation_payload
                        ),
                        annotation_id=annotation.id,
                    )
                    continue

                projected = room_manager.get_graph_annotations(canonical_room_id)
                projected = [
                    item
                    for item in projected
                    if item.get("id") != canonical_annotation_payload["id"]
                ]
                projected.append(canonical_annotation_payload)
                if (
                    limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS
                    and total_points(projected) > limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ANNOTATION_LIMIT_EXCEEDED",
                        message="This lesson holds too many drawn points. Erase some to continue.",
                        event="GRAPH_ANNOTATION_ADDED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        annotation_id=annotation.id,
                    )
                    continue

                if (
                    room_manager.projected_state_bytes(
                        canonical_room_id, extra_annotation=canonical_annotation_payload
                    )
                    > limits.ROOM_SNAPSHOT_MAX_BYTES
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ROOM_STATE_LIMIT_EXCEEDED",
                        message="Room state limit reached. Erase some annotations to continue.",
                        event="GRAPH_ANNOTATION_ADDED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        annotation_id=annotation.id,
                    )
                    continue

                annotation_revision = room_manager.add_graph_annotation(
                    canonical_room_id, canonical_annotation_payload
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "GRAPH_ANNOTATION_ADDED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "annotation": canonical_annotation_payload,
                            "graphAnnotationRevision": annotation_revision,
                        },
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "GRAPH_ANNOTATION_REMOVED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or checked.member.admission_status != "ADMITTED":
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "You are not admitted to this room.",
                            },
                        }
                    )
                    continue

                if not can_member_write(checked.room, checked.member):
                    await _send_protocol_error(
                        websocket, room_code, "FORBIDDEN_WRITE",
                        "Write permission is required to remove annotations.",
                    )
                    continue

                annotation_id = payload.get("annotationId")
                if not isinstance(annotation_id, str) or not annotation_id.strip():
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="GRAPH_ANNOTATION_REMOVED requires an annotationId string.",
                        event="GRAPH_ANNOTATION_REMOVED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                existing = room_manager.find_graph_annotation(
                    canonical_room_id, annotation_id
                )
                if existing is None:
                    # Already gone: a retried frame is not an error, and answering
                    # with one would make a client retry harder.
                    continue

                # The author may take back their own mark; the host may clear
                # anyone's, which is what "erase the board before the next class"
                # requires. A writer who is neither cannot remove another person's
                # work.
                if existing.get("authorId") != user_id and not is_host:
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "You can only erase annotations you drew.",
                            },
                        }
                    )
                    continue

                if existing.get("schemaVersion") == 2:
                    await _send_protocol_error(
                        websocket, room_code, "STALE_ANNOTATION",
                        "Reload the board before removing this mark.",
                        annotation_id=annotation_id,
                    )
                    continue
                room_manager.remember_removed_annotation(canonical_room_id, {
                    **existing, "schemaVersion": 2, "coordinateSpace": "graph-data", "revision": 1,
                })
                annotation_revision = room_manager.remove_graph_annotation(
                    canonical_room_id, annotation_id
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "GRAPH_ANNOTATION_REMOVED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "annotationId": annotation_id,
                            "graphAnnotationRevision": annotation_revision,
                        },
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "EQUATION_CREATED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to add equations.",
                            },
                        }
                    )
                    continue

                raw_eq = payload.get("equation")
                if not isinstance(raw_eq, dict) or not isinstance(raw_eq.get("id"), str):
                    continue
                eq_id = raw_eq["id"]
                restore = bool(payload.get("restore"))
                op_valid, operation_id = _parse_operation_id(payload)
                if not op_valid:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a short string without control characters.",
                        event="EQUATION_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        equation_id=eq_id,
                    )
                    continue
                digest = _lifecycle_digest(
                    "EQUATION_CREATED", {"equation": raw_eq, "restore": restore}
                )
                if operation_id is not None:
                    prior = room_manager.object_operation(
                        canonical_room_id, operation_id
                    )
                    if prior is not None:
                        if prior["event"] != "EQUATION_CREATED" or prior["digest"] != digest:
                            await _reject_event(
                                websocket,
                                room_code,
                                code="OPERATION_REUSED",
                                message="This operation id was already used for a different change.",
                                event="EQUATION_CREATED",
                                user_id=user_id,
                                room_id=canonical_room_id,
                                equation_id=eq_id,
                                operation_id=operation_id,
                            )
                            continue
                        current_eq = next(
                            (
                                item
                                for item in room_manager.get_equations(canonical_room_id)
                                if item.get("id") == eq_id
                            ),
                            prior["result"]["equation"],
                        )
                        await websocket.send_json(
                            {
                                "type": "EQUATION_CREATED",
                                "roomId": room_code,
                                "senderId": user_id,
                                "payload": {
                                    "equation": current_eq,
                                    "acknowledged": True,
                                    "duplicate": True,
                                    "operationId": operation_id,
                                },
                            }
                        )
                        continue
                if room_manager.equation_was_deleted(canonical_room_id, eq_id):
                    # Same tombstone rule as graphs: a stale tab (or a hydrate
                    # from a lesson saved before the deletion) must not bring an
                    # equation the room deleted back into this epoch. `restore`
                    # is only the deleter's (or host's) local undo.
                    deleter = room_manager.equation_deleted_by(
                        canonical_room_id, eq_id
                    )
                    restore_allowed = restore and (
                        is_host or deleter is None or deleter == user_id
                    )
                    if not restore_allowed:
                        await _reject_event(
                            websocket,
                            room_code,
                            code="EQUATION_WAS_DELETED",
                            message=(
                                "This equation was deleted from the room while you "
                                "were away. Your copy was removed too."
                            ),
                            event="EQUATION_CREATED",
                            user_id=user_id,
                            room_id=canonical_room_id,
                            equation_id=eq_id,
                            operation_id=operation_id,
                        )
                        continue

                valid, normalized_latex, error_msg = validate_latex_expression(
                    str(raw_eq.get("latex", ""))
                )
                if not valid:
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_EQUATION",
                                "message": error_msg or "Invalid equation.",
                            },
                        }
                    )
                    continue

                equation_obj = {
                    "id": raw_eq["id"],
                    "type": "equation",
                    "latex": normalized_latex,
                }
                x = _finite_float(raw_eq.get("x"), 200.0)
                y = _finite_float(raw_eq.get("y"), 200.0)
                scale = _finite_float(raw_eq.get("scale"), 1.1)
                rotation = _finite_float(raw_eq.get("rotation"), 0.0)
                if x is None or y is None or scale is None or rotation is None:
                    # Documented policy: a bad payload gets an ERROR and the
                    # socket stays open. Coercing inline raised ValueError, which
                    # escaped to the connection handler and dropped the sender.
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="Equation position, scale, and rotation must be finite numbers.",
                        event="EQUATION_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                    )
                    continue

                equation_obj.update(
                    {
                        "x": x,
                        "y": y,
                        "scale": max(0.6, min(3.0, scale)),
                        "rotation": rotation,
                    }
                )
                if (
                    room_manager.projected_state_bytes(
                        canonical_room_id, extra_equation=equation_obj
                    )
                    > limits.ROOM_SNAPSHOT_MAX_BYTES
                ):
                    await _reject_event(
                        websocket,
                        room_code,
                        code="ROOM_STATE_LIMIT_EXCEEDED",
                        message="Room state limit reached. Remove some equations to continue.",
                        event="EQUATION_CREATED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        size_bytes=room_manager.serialized_size(equation_obj),
                    )
                    continue

                if restore:
                    # Lifted only now: an invalid LaTeX expression or a full room
                    # is refused above, and neither may weaken the tombstone.
                    room_manager.forget_equation_deletion(canonical_room_id, eq_id)
                room_manager.add_equation(canonical_room_id, equation_obj)
                equation_ack: dict[str, Any] = {
                    "equation": equation_obj,
                    "acknowledged": True,
                }
                if operation_id is not None:
                    room_manager.remember_object_operation(
                        canonical_room_id,
                        operation_id,
                        event="EQUATION_CREATED",
                        object_id=eq_id,
                        digest=digest,
                        result={"equation": equation_obj},
                    )
                    equation_ack["operationId"] = operation_id
                await websocket.send_json(
                    {
                        "type": "EQUATION_CREATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": equation_ack,
                    }
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "EQUATION_CREATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {"equation": equation_obj},
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "OBJECT_MOVED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to move or edit equations.",
                            },
                        }
                    )
                    continue

                eq_id = payload.get("id")
                if not isinstance(eq_id, str) or not eq_id:
                    continue
                op_valid, operation_id = _parse_operation_id(payload)
                if not op_valid:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a short string without control characters.",
                        event="OBJECT_MOVED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        equation_id=eq_id,
                    )
                    continue
                move_digest = _lifecycle_digest(
                    "OBJECT_MOVED",
                    {k: v for k, v in payload.items() if k != "operationId"},
                )
                if operation_id is not None:
                    prior = room_manager.object_operation(
                        canonical_room_id, operation_id
                    )
                    if prior is not None:
                        if prior["event"] != "OBJECT_MOVED" or prior["digest"] != move_digest:
                            await _reject_event(
                                websocket,
                                room_code,
                                code="OPERATION_REUSED",
                                message="This operation id was already used for a different change.",
                                event="OBJECT_MOVED",
                                user_id=user_id,
                                room_id=canonical_room_id,
                                equation_id=eq_id,
                                operation_id=operation_id,
                            )
                            continue
                        await websocket.send_json(
                            {
                                "type": "OBJECT_MOVED",
                                "roomId": room_code,
                                "senderId": user_id,
                                "payload": {
                                    **prior["result"],
                                    "acknowledged": True,
                                    "duplicate": True,
                                    "operationId": operation_id,
                                },
                            }
                        )
                        continue
                patch: dict[str, Any] = {}
                invalid_numeric = False
                for coord in ("x", "y", "rotation"):
                    if coord not in payload:
                        continue
                    number = _finite_float(payload[coord], 0.0)
                    if number is None:
                        invalid_numeric = True
                        break
                    patch[coord] = number
                if "scale" in payload and not invalid_numeric:
                    scale = _finite_float(payload["scale"], 1.0)
                    if scale is None:
                        invalid_numeric = True
                    else:
                        patch["scale"] = max(0.6, min(3.0, scale))
                if invalid_numeric:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="Object position, scale, and rotation must be finite numbers.",
                        event="OBJECT_MOVED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        equation_id=eq_id,
                        operation_id=operation_id,
                    )
                    continue
                if "latex" in payload and isinstance(payload["latex"], str):
                    valid, normalized_latex, error_msg = validate_latex_expression(
                        payload["latex"]
                    )
                    if not valid:
                        await websocket.send_json(
                            {
                                "type": "ERROR",
                                "roomId": room_code,
                                "senderId": "server",
                                "payload": {
                                    "code": "INVALID_EQUATION",
                                    "message": error_msg or "Invalid equation.",
                                },
                            }
                        )
                        continue
                    patch["latex"] = normalized_latex

                updated = room_manager.update_equation(canonical_room_id, eq_id, patch)
                if updated is not None:
                    move_ack = dict(updated)
                    if operation_id is not None:
                        room_manager.remember_object_operation(
                            canonical_room_id,
                            operation_id,
                            event="OBJECT_MOVED",
                            object_id=eq_id,
                            digest=move_digest,
                            result=updated,
                        )
                        move_ack["operationId"] = operation_id
                    await websocket.send_json(
                        {
                            "type": "OBJECT_MOVED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {**move_ack, "acknowledged": True},
                        }
                    )
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "OBJECT_MOVED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": updated,
                        },
                        exclude_websocket=websocket,
                    )
                continue

            if event_type == "OBJECT_DELETED":
                checked = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if checked is None or not can_member_write(checked.room, checked.member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to delete equations.",
                            },
                        }
                    )
                    continue

                eq_id = payload.get("id")
                if not isinstance(eq_id, str) or not eq_id:
                    continue
                op_valid, operation_id = _parse_operation_id(payload)
                if not op_valid:
                    await _reject_event(
                        websocket,
                        room_code,
                        code="INVALID_PAYLOAD",
                        message="operationId must be a short string without control characters.",
                        event="OBJECT_DELETED",
                        user_id=user_id,
                        room_id=canonical_room_id,
                        equation_id=eq_id,
                    )
                    continue
                delete_digest = _lifecycle_digest("OBJECT_DELETED", {"id": eq_id})
                if operation_id is not None:
                    prior = room_manager.object_operation(
                        canonical_room_id, operation_id
                    )
                    if prior is not None:
                        if prior["event"] != "OBJECT_DELETED" or prior["digest"] != delete_digest:
                            await _reject_event(
                                websocket,
                                room_code,
                                code="OPERATION_REUSED",
                                message="This operation id was already used for a different change.",
                                event="OBJECT_DELETED",
                                user_id=user_id,
                                room_id=canonical_room_id,
                                equation_id=eq_id,
                                operation_id=operation_id,
                            )
                            continue
                        await websocket.send_json(
                            {
                                "type": "OBJECT_DELETED",
                                "roomId": room_code,
                                "senderId": user_id,
                                "payload": {
                                    "id": eq_id,
                                    "acknowledged": True,
                                    "duplicate": True,
                                    "operationId": operation_id,
                                },
                            }
                        )
                        continue
                if room_manager.delete_equation(
                    canonical_room_id, eq_id, actor_id=user_id
                ):
                    delete_payload: dict[str, Any] = {"id": eq_id}
                    if operation_id is not None:
                        room_manager.remember_object_operation(
                            canonical_room_id,
                            operation_id,
                            event="OBJECT_DELETED",
                            object_id=eq_id,
                            digest=delete_digest,
                            result=delete_payload,
                        )
                    await websocket.send_json(
                        {
                            "type": "OBJECT_DELETED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {
                                **delete_payload,
                                "acknowledged": True,
                                **(
                                    {"operationId": operation_id}
                                    if operation_id is not None
                                    else {}
                                ),
                            },
                        }
                    )
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "OBJECT_DELETED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {"id": eq_id},
                        },
                        exclude_websocket=websocket,
                    )
                elif operation_id is not None:
                    # The equation was already gone; still acknowledge the
                    # operation so a client retrying after a lost ack can stop.
                    await websocket.send_json(
                        {
                            "type": "OBJECT_DELETED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {
                                "id": eq_id,
                                "acknowledged": True,
                                "missing": True,
                                "operationId": operation_id,
                            },
                        }
                    )

    except WebSocketDisconnect:
        pass
    except Exception as exc:
        # A defect on a single connection must not propagate into the server
        # loop. It must not vanish either: this handler used to `pass` silently,
        # so a dropped participant left no trace anywhere. Log the exception
        # *type* and identifiers only - never the frame or its payload.
        _protocol_logger.warning(
            "ws_connection_fault error=%s user_id=%s room_id=%s",
            type(exc).__name__,
            user_id,
            canonical_room_id,
        )
    finally:
        # Unconditional: covers clean disconnects, protocol faults, and crashes.
        # The shield matters: when a client vanishes, the server cancels this
        # task, and an unshielded await here would be aborted mid-cleanup,
        # leaving the user permanently "online" and never sending LEAVE_ROOM.
        with anyio.CancelScope(shield=True):
            await release_first_read()
            await _cleanup_admitted_connection(
                canonical_room_id, room_code, user_id, websocket
            )
