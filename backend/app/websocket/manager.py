import asyncio
from collections import OrderedDict, defaultdict, deque
from dataclasses import dataclass, field
from collections.abc import Callable
from datetime import datetime, timezone
import hashlib
import json
import os
from threading import Lock
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect, status

from app.core import limits

# How long one socket may take to accept a message before it is treated as a slow
# consumer. Long enough for a real client on a poor connection, short enough that
# a stalled one cannot become the room's latency.
DEFAULT_SEND_TIMEOUT_SECONDS = 5.0

# How long room termination may wait for one socket to accept MEETING_ENDED and
# the close frame. A stalled or disconnected participant must not hold the whole
# room open, so the notify+close of every socket runs under this per-socket
# bound and the whole teardown under one overall bound (M8.Q3 / B-11).
DEFAULT_CLOSE_TIMEOUT_SECONDS = 2.0
# How long an abandoned room's in-memory state stays resident before the idle
# sweep considers it. Eviction additionally requires that a durable lesson copy
# matches the live board, so unsaved work is never dropped (M8.Q3 / B-12).
DEFAULT_IDLE_EVICTION_TTL_SECONDS = 300.0

# Deleted object ids remembered per room, so a stale tab cannot create an object
# the room already deleted. A real room holds far fewer objects than this; the cap
# only bounds a session that deletes for hours.
_MAX_DELETION_TOMBSTONES = 256

# Applied graph operations remembered per room, so a retransmission after a lost
# acknowledgement is answered instead of re-judged. A retransmission arrives with
# the original operation id and the original base revision; by then the room has
# moved on, so without this ledger the frame would be refused as stale. The cap
# bounds the ledger by count; the newest operations are the ones a lost ack can
# still retransmit.
_MAX_GRAPH_OPERATIONS = 512
_MAX_BOARD_OPERATIONS = 512
_MAX_OBJECT_OPERATIONS = 512
_MAX_ANNOTATION_OPERATIONS = 512


def _send_timeout_seconds() -> float:
    raw = os.getenv("WS_SEND_TIMEOUT_SECONDS")
    if raw is None or not raw.strip():
        return DEFAULT_SEND_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError:
        return DEFAULT_SEND_TIMEOUT_SECONDS
    return value if value > 0 else DEFAULT_SEND_TIMEOUT_SECONDS


def _utc_iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class _Joining:
    """One capacity slot and a bounded FIFO, owned by the room event loop."""
    user_id: str
    frames: deque[str] = field(default_factory=deque)
    bytes: int = 0
    delivery: asyncio.Task | None = None
    aborted: bool = False
    closing_elsewhere: bool = False


class RoomConnectionManager:
    def __init__(
        self,
        *,
        send_timeout: float | None = None,
        close_timeout: float | None = None,
        join_timeout: float = 12.0,
        join_max_frames: int = 32,
        join_max_bytes: int = 1_250_000,
    ) -> None:
        # One lock per socket, so two broadcasts cannot interleave a half-written
        # frame on the same connection. Removed when the socket is.
        self._joining: dict[str, dict[WebSocket, _Joining]] = {}
        self._join_max_frames = join_max_frames
        self._join_max_bytes = join_max_bytes
        self._join_timeout = join_timeout
        self._send_locks: dict[WebSocket, asyncio.Lock] = {}
        self._revoked_websockets: set[WebSocket] = set()
        self._send_timeout = send_timeout if send_timeout is not None else _send_timeout_seconds()
        # Lifecycle mirror written by the rooms router (M8.Q3): room_id ->
        # "ENDING" | "ENDED". A frame from a socket admitted before the host
        # ended the session is refused against this registry; the database row
        # is the cold-start authority and is checked on every connection.
        self._closed_rooms: dict[str, str] = {}
        self._close_timeout = (
            close_timeout if close_timeout is not None else DEFAULT_CLOSE_TIMEOUT_SECONDS
        )
        # Durable-recovery bookkeeping: the latest persisted lesson revision
        # and its full scene fingerprint (None if files are missing). REST saves
        # can finish out of order on different worker threads.
        self._durable_boards: dict[str, tuple[int, str | None]] = {}
        self._durable_boards_lock = Lock()
        self._unreconciled_layers: dict[str, list[str]] = {}
        self._hydrated_revision: dict[str, int] = {}
        self._abandoned_since: dict[str, float] = {}
        self._sweep_task: asyncio.Task | None = None
        self.idle_eviction_ttl = DEFAULT_IDLE_EVICTION_TTL_SECONDS
        # Admitted sockets: room_id -> user_id -> active WebSocket connections
        self._rooms: dict[str, dict[str, set[WebSocket]]] = defaultdict(
            lambda: defaultdict(set)
        )
        # Waiting-room sockets: room_id -> user_id -> active WebSocket connections
        self._waiting: dict[str, dict[str, set[WebSocket]]] = defaultdict(
            lambda: defaultdict(set)
        )
        # Layer 1: room_id -> latest Excalidraw scene elements
        self._snapshots: dict[str, list[dict[str, Any]]] = {}
        self._versions: dict[str, int] = defaultdict(int)
        # Layer 2: room_id -> user_id -> { userId, userName, strokes }
        self._highlights: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
        # Equation objects on board: room_id -> list of EquationObject dicts
        self._equation_revisions: dict[str, int] = defaultdict(int)
        self._last_clear_revision: dict[str, int] = {}
        self._equations: dict[str, list[dict[str, Any]]] = defaultdict(list)
        # Graph specifications: room_id -> list of canonical GraphSpec dicts.
        # Canonical means server-authored metadata (revision, updatedBy, ...) is
        # already applied; nothing else in the process may write to these dicts.
        self._graphs: dict[str, list[dict[str, Any]]] = defaultdict(list)
        # Live, room-scoped teaching options, never included in lessons.
        self._presentation: dict[str, dict[str, Any]] = {}
        # Collection revision, distinct from each graph's own revision. It moves
        # on create and delete, so a reconnecting client can tell whether its
        # collection is stale without diffing every spec.
        self._graph_revisions: dict[str, int] = defaultdict(int)
        # Deleted ids in this process epoch, oldest first. A reconnecting tab can
        # still hold a graph or equation the room deleted while it was away, and
        # a restore from a lesson saved before the deletion republishes it. The
        # tombstone is what makes the delete win: a create for a tombstoned id is
        # refused instead of accepted as a new object. Cleared with the process,
        # so a genuine restart may still recover the object from a saved lesson.
        self._deleted_graph_ids: dict[str, list[str]] = defaultdict(list)
        # One bounded, server-owned copy of each accepted delete's graph and
        # attached *durable* marks, kept only for this room lifetime.
        self._deleted_graph_contents: dict[str, OrderedDict[str, tuple[int, dict[str, Any]]]] = defaultdict(OrderedDict)
        self._deleted_equation_ids: dict[str, list[str]] = defaultdict(list)
        # Who deleted each tombstoned object, so a restore is an explicit undo
        # by the deleter (or the host), not a client-supplied resurrection flag.
        self._deleted_graph_by: dict[str, dict[str, str]] = defaultdict(dict)
        self._deleted_equation_by: dict[str, dict[str, str]] = defaultdict(dict)
        # Applied GRAPH_UPDATED operations: room_id -> OrderedDict of
        # operation_id -> (graph_id, revision the room stored, content digest).
        # Ordered oldest-first so the cap evicts the least recently used. The
        # digest is what tells an identical retransmission apart from a client
        # that reused one operation id for a different mutation.
        self._graph_operations: dict[str, OrderedDict[str, tuple[str, int, str]]] = (
            defaultdict(OrderedDict)
        )
        # Digests of legacy expression fields from prior accepted graph
        # revisions, for exact undo of an explicit notation conversion.
        # This volatile history uses the existing graph operation cap.
        self._legacy_graph_fields: dict[str, OrderedDict[str, str]] = defaultdict(OrderedDict)
        # Applied board operations: room_id -> OrderedDict of operation_id ->
        # record (content digest, original revision, applied/conflict result).
        # Bounded oldest-first so a room's memory does not grow without limit.
        self._board_operations: dict[str, OrderedDict[str, dict[str, Any]]] = (
            defaultdict(OrderedDict)
        )
        # Bounded idempotency ledgers for graph/equation lifecycle frames and
        # annotation commands: operation_id -> {event, objectId, digest, result}.
        self._object_operations: dict[str, OrderedDict[str, dict[str, Any]]] = (
            defaultdict(OrderedDict)
        )
        self._annotation_operations: dict[str, OrderedDict[str, dict[str, Any]]] = (
            defaultdict(OrderedDict)
        )
        # Graph annotations: room_id -> list of canonical annotation dicts, in the
        # order they were added. A separate collection from `_graphs` on purpose:
        # adding a mark is append-only, so it never contends with a spec's
        # `baseRevision` (see app/graphs/annotations.py).
        self._removed_graph_annotations: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
        self._graph_annotations: dict[str, list[dict[str, Any]]] = defaultdict(list)
        self._graph_annotation_revisions: dict[str, int] = defaultdict(int)
        # Hand raises: room_id -> user_id -> { userId, userName, requestedAt }
        # Ephemeral like presence: a request is a live signal to the teacher, not
        # a record. Nothing here survives a process restart, and nothing is
        # written to the database.
        self._hands: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
        # Laser rate limiter: room_id -> user_id -> (window start, count). The
        # laser is never stored, only relayed; this only bounds how fast one
        # participant may relay batches.
        self._laser_buckets: dict[str, dict[str, tuple[float, int]]] = defaultdict(dict)

    async def connect(self, room_id: str, user_id: str, websocket: WebSocket) -> None:
        """Register an already-accepted socket.

        The route accepts the connection first so it can read the AUTH frame that
        carries the ticket; accepting again here would raise.
        """
        self._revoked_websockets.discard(websocket)
        self._rooms[room_id][user_id].add(websocket)
        self._abandoned_since.pop(room_id, None)

    def reserve_join(self, room_id: str, user_id: str, websocket: WebSocket) -> tuple[_Joining | None, str | None]:
        """Check and enroll with no await before the router captures the snapshot."""
        refusal = self.connection_refusal_reason(room_id, user_id)
        if refusal:
            return None, refusal
        entry = _Joining(user_id)
        self._joining.setdefault(room_id, {})[websocket] = entry
        self._abandoned_since.pop(room_id, None)
        return entry, None

    def join_reserved(self, room_id: str, websocket: WebSocket, entry: _Joining) -> bool:
        return self._joining.get(room_id, {}).get(websocket) is entry

    def _release_join(self, room_id: str, websocket: WebSocket, entry: _Joining) -> None:
        joins = self._joining.get(room_id)
        if joins is not None and joins.get(websocket) is entry:
            del joins[websocket]
            if not joins:
                del self._joining[room_id]
            self._note_room_emptied(room_id)
        entry.frames.clear()
        entry.bytes = 0

    def abort_join(self, room_id: str, websocket: WebSocket, entry: _Joining, *, closing_elsewhere: bool = False) -> None:
        entry.aborted = True
        entry.closing_elsewhere |= closing_elsewhere
        self._release_join(room_id, websocket, entry)
        if entry.delivery is not None and not entry.delivery.done():
            entry.delivery.cancel()

    async def finish_join(self, room_id: str, websocket: WebSocket, entry: _Joining, initial: tuple[dict, dict]) -> bool:
        # Freeze both reads together before yielding. Mutating an object still in
        # an initial frame must not change the snapshot/queue boundary.
        frozen = tuple(json.dumps(message, separators=(",", ":")) for message in initial)

        async def pump() -> bool:
            for frame in frozen:
                if entry.aborted:
                    return False
                await websocket.send_text(frame)
            while entry.frames and not entry.aborted:
                frame = entry.frames.popleft()
                entry.bytes -= len(frame)
                await websocket.send_text(frame)
            if entry.aborted or self.room_closed_state(room_id):
                return False
            # No await between an empty FIFO and switching to regular fan-out.
            self._rooms[room_id][entry.user_id].add(websocket)
            self._release_join(room_id, websocket, entry)
            return True

        try:
            entry.delivery = asyncio.create_task(pump())
            if await asyncio.wait_for(entry.delivery, timeout=self._join_timeout):
                return True
        except asyncio.CancelledError:
            # External handler cancellation is not a controlled overflow/remove.
            if not entry.aborted or asyncio.current_task().cancelling():
                raise
        except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect):
            pass
        finally:
            self._release_join(room_id, websocket, entry)
        if not entry.closing_elsewhere:
            try:
                await asyncio.wait_for(websocket.close(code=1013, reason="Please reconnect for a fresh board."), self._close_timeout)
            except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect):
                pass
        return False

    # --- Capacity -----------------------------------------------------------
    #
    # Resource-based limits (M8.S2 C-14/C-18). They gate new connections only:
    # nothing here evicts an admitted participant, and lowering a limit leaves
    # existing sockets alone.

    def room_socket_count(self, room_id: str) -> int:
        admitted = sum(
            len(sockets) for sockets in self._rooms.get(room_id, {}).values()
        )
        waiting = sum(
            len(sockets) for sockets in self._waiting.get(room_id, {}).values()
        )
        return admitted + waiting + len(self._joining.get(room_id, {}))

    def account_socket_count(self, room_id: str, user_id: str) -> int:
        joining = sum(entry.user_id == user_id for entry in self._joining.get(room_id, {}).values())
        return joining + len(self._rooms.get(room_id, {}).get(user_id, ())) + len(
            self._waiting.get(room_id, {}).get(user_id, ())
        )

    def connection_refusal_reason(self, room_id: str, user_id: str) -> str | None:
        if (
            limits.ROOM_MAX_SOCKETS_PER_ACCOUNT > 0
            and self.account_socket_count(room_id, user_id)
            >= limits.ROOM_MAX_SOCKETS_PER_ACCOUNT
        ):
            return "Too many simultaneous connections for this account."
        if (
            limits.ROOM_MAX_ROOM_SOCKETS > 0
            and self.room_socket_count(room_id) >= limits.ROOM_MAX_ROOM_SOCKETS
        ):
            return "The classroom is at connection capacity. Try again shortly."
        return None

    async def connect_waiting(
        self, room_id: str, user_id: str, websocket: WebSocket
    ) -> None:
        self._revoked_websockets.discard(websocket)
        self._waiting[room_id][user_id].add(websocket)
        self._abandoned_since.pop(room_id, None)

    def disconnect(self, room_id: str, user_id: str, websocket: WebSocket) -> bool:
        """Remove an admitted socket; return True if user has zero admitted sockets left."""
        offline = self._remove_socket(self._rooms, room_id, user_id, websocket)
        if offline:
            self.forget_laser_bucket(room_id, user_id)
            from app.assistance.state import assistance_store
            assistance_store.retire_offline_ink(room_id,user_id)
        return offline

    def disconnect_waiting(
        self, room_id: str, user_id: str, websocket: WebSocket
    ) -> bool:
        return self._remove_socket(self._waiting, room_id, user_id, websocket)

    def _remove_socket(
        self,
        bucket: dict[str, dict[str, set[WebSocket]]],
        room_id: str,
        user_id: str,
        websocket: WebSocket,
    ) -> bool:
        """Return True only when this call removed the user's last socket.

        Returning False for an already-removed socket keeps cleanup idempotent:
        a host-initiated removal followed by the handler's own teardown must not
        broadcast LEAVE_ROOM twice.
        """
        room_users = bucket.get(room_id)
        if not room_users:
            return False
        sockets = room_users.get(user_id)
        if not sockets or websocket not in sockets:
            return False
        sockets.remove(websocket)
        self._send_locks.pop(websocket, None)
        self._revoked_websockets.discard(websocket)
        if len(sockets) == 0:
            room_users.pop(user_id, None)
            if len(room_users) == 0:
                bucket.pop(room_id, None)
                self._note_room_emptied(room_id)
            return True
        return False

    def _note_room_emptied(self, room_id: str) -> None:
        """Start the idle clock once a room has no admitted or waiting socket."""
        if self._rooms.get(room_id) or self._waiting.get(room_id) or self._joining.get(room_id):
            return
        self._abandoned_since.setdefault(room_id, time.monotonic())
        self._schedule_eviction_sweep()

    def _schedule_eviction_sweep(self) -> None:
        if self.idle_eviction_ttl <= 0:
            return
        if self._sweep_task is not None and not self._sweep_task.done():
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._sweep_task = loop.create_task(self._run_eviction_sweep())

    async def _run_eviction_sweep(self) -> None:
        try:
            while self._abandoned_since:
                earliest = min(self._abandoned_since.values())
                delay = max(0.0, earliest + self.idle_eviction_ttl - time.monotonic())
                await asyncio.sleep(delay)
                self.evict_abandoned_rooms()
        except asyncio.CancelledError:
            raise

    def mark_room_closed(self, room_id: str, state: str) -> None:
        self._closed_rooms[room_id] = state
        # Retire private work on a committed End/freeze, even if later reopened.
        from app.assistance.state import assistance_store
        assistance_store.retire_room(room_id)

    def reopen_room(self, room_id: str) -> None:
        self._closed_rooms.pop(room_id, None)

    def room_closed_state(self, room_id: str) -> str | None:
        return self._closed_rooms.get(room_id)

    @staticmethod
    def _scene_fingerprint(
        elements: list[dict[str, Any]],
        equations: list[dict[str, Any]],
        graphs: list[dict[str, Any]],
        annotations: list[dict[str, Any]],
    ) -> str:
        canonical = json.dumps(
            [elements, equations, graphs, annotations],
            sort_keys=True, separators=(",", ":"), allow_nan=False,
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def record_durable_board(
        self,
        room_id: str,
        elements: list[dict[str, Any]],
        *,
        equations: list[dict[str, Any]] | None = None,
        graphs: list[dict[str, Any]] | None = None,
        annotations: list[dict[str, Any]] | None = None,
        revision: int = 0,
        complete: bool = True,
    ) -> None:
        signature = (
            self._scene_fingerprint(elements, equations or [], graphs or [], annotations or [])
            if complete else None
        )
        with self._durable_boards_lock:
            current = self._durable_boards.get(room_id)
            if current is None or current[0] <= revision:
                self._durable_boards[room_id] = (revision, signature)
                # A different durable write that races a modified live layer
                # establishes no causal order for that layer. Keep a receipt,
                # not another copy of the board. A matching save clears it.
                self._unreconciled_layers[room_id] = [
                    name for name, touched, live, disk in (
                        ("elements", self.get_board_revision(room_id), self._snapshots.get(room_id, []), elements),
                        ("equations", self._equation_revisions.get(room_id, 0), self._equations.get(room_id, []), equations or []),
                        ("graphs", self.get_graph_revision(room_id), self._graphs.get(room_id, []), graphs or []),
                        ("graphAnnotations", self.get_graph_annotation_revision(room_id), self._graph_annotations.get(room_id, []), annotations or []),
                    ) if touched and live != disk
                ]

    def durable_board_signature(self, room_id: str) -> str | None:
        with self._durable_boards_lock:
            receipt = self._durable_boards.get(room_id)
            return receipt[1] if receipt is not None else None

    def has_live_work(self, room_id: str) -> bool:
        """Is there substantive work outside the durable store? Ignore transient marks."""
        return bool(
            any(not element.get("isDeleted") for element in self._snapshots.get(room_id, []))
            or self._equations.get(room_id)
            or self._graphs.get(room_id)
            or self._graph_annotations.get(room_id)
        )

    def room_can_be_evicted(self, room_id: str) -> bool:
        """Drop an empty room only if its entire scene is recoverable."""
        if self._rooms.get(room_id) or self._waiting.get(room_id) or self._joining.get(room_id):
            return False
        layers = (
            self._snapshots.get(room_id) or [],
            self._equations.get(room_id) or [],
            self._graphs.get(room_id) or [],
            self._graph_annotations.get(room_id) or [],
        )
        with self._durable_boards_lock:
            receipt = self._durable_boards.get(room_id)
        if receipt is None:
            return not any(layers)
        # If a newer save has missing attachment bytes, an older matching copy
        # can no longer prove the live state is recoverable.
        return receipt[1] is not None and receipt[1] == self._scene_fingerprint(*layers)

    def evict_abandoned_rooms(
        self, *, now: float | None = None, ttl: float | None = None
    ) -> list[str]:
        """Drop in-memory state of rooms abandoned for at least ``ttl`` seconds.

        Rooms holding unsaved work are kept and re-checked after another TTL;
        memory pressure never overrides durable recovery.
        """
        current = time.monotonic() if now is None else now
        window = self.idle_eviction_ttl if ttl is None else ttl
        evicted: list[str] = []
        for room_id, since in list(self._abandoned_since.items()):
            if current - since < window:
                continue
            if not self.room_can_be_evicted(room_id):
                self._abandoned_since[room_id] = current
                continue
            self.clear_room(room_id)
            evicted.append(room_id)
        return evicted

    def get_online_user_ids(self, room_id: str) -> list[str]:
        room_users = self._rooms.get(room_id)
        if not room_users:
            return []
        return sorted(user_id for user_id, sockets in room_users.items() if sockets)

    def get_snapshot(self, room_id: str) -> tuple[list[dict[str, Any]], int]:
        return list(self._snapshots.get(room_id, [])), self._versions.get(room_id, 0)

    def get_board_revision(self, room_id: str) -> int:
        return self._versions.get(room_id, 0)

    def get_board_operation(self, room_id: str, operation_id: str) -> dict[str, Any] | None:
        record = self._board_operations.get(room_id, {}).get(operation_id)
        return dict(record) if record is not None else None

    def remember_board_operation(
        self, room_id: str, operation_id: str, record: dict[str, Any]
    ) -> None:
        ledger = self._board_operations[room_id]
        ledger[operation_id] = dict(record)
        ledger.move_to_end(operation_id)
        while len(ledger) > _MAX_BOARD_OPERATIONS:
            ledger.popitem(last=False)

    def merge_snapshot(
        self, room_id: str, incoming: list[dict[str, Any]]
    ) -> tuple[Any, int]:
        """Merge one incremental update and return (outcome, board revision)."""
        from app.websocket.board_sync import merge_board_elements

        current = self._snapshots.get(room_id, [])
        outcome = merge_board_elements(current, incoming)
        if outcome.changed_ids:
            self._snapshots[room_id] = outcome.elements
            self._versions[room_id] = self._versions.get(room_id, 0) + 1
        return outcome, self._versions.get(room_id, 0)

    def update_snapshot(self, room_id: str, elements: list[dict[str, Any]]) -> int:
        self._snapshots[room_id] = elements
        self._versions[room_id] += 1
        return self._versions[room_id]

    def get_highlights(self, room_id: str) -> dict[str, dict[str, Any]]:
        return dict(self._highlights.get(room_id, {}))

    def set_user_highlights(
        self,
        room_id: str,
        user_id: str,
        user_name: str,
        strokes: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if len(strokes) == 0:
            self._highlights[room_id].pop(user_id, None)
            return {"userId": user_id, "userName": user_name, "strokes": []}
        entry = {
            "userId": user_id,
            "userName": user_name,
            "strokes": strokes,
        }
        self._highlights[room_id][user_id] = entry
        return entry

    def allow_laser_batch(
        self,
        room_id: str,
        user_id: str,
        *,
        max_events: int = 40,
        window_seconds: float = 1.0,
    ) -> bool:
        """True when this participant may relay another laser batch now."""
        now = time.monotonic()
        bucket = self._laser_buckets[room_id].get(user_id)
        if bucket is None or now - bucket[0] >= window_seconds:
            self._laser_buckets[room_id][user_id] = (now, 1)
            return True
        _start, count = bucket
        if count >= max_events:
            return False
        self._laser_buckets[room_id][user_id] = (bucket[0], count + 1)
        return True

    def forget_laser_bucket(self, room_id: str, user_id: str) -> None:
        self._laser_buckets.get(room_id, {}).pop(user_id, None)
        if room_id in self._laser_buckets and not self._laser_buckets[room_id]:
            self._laser_buckets.pop(room_id, None)

    def clear_all_highlights(self, room_id: str) -> None:
        self._highlights.pop(room_id, None)

    def remove_highlight(
        self, room_id: str, user_id: str, stroke_id: str
    ) -> dict[str, Any] | None:
        """Remove one stroke from a participant's highlights (host moderation)."""
        room_hl = self._highlights.get(room_id)
        if not room_hl:
            return None
        entry = room_hl.get(user_id)
        if entry is None:
            return None
        original = entry.get("strokes", [])
        kept = [
            stroke
            for stroke in original
            if not (isinstance(stroke, dict) and stroke.get("id") == stroke_id)
        ]
        if len(kept) == len(original):
            return None
        user_name = entry.get("userName", "")
        self.set_user_highlights(room_id, user_id, user_name, kept)
        return {
            "userId": user_id,
            "userName": user_name,
            "strokeId": stroke_id,
            "strokes": kept,
        }

    def clear_user_highlights(self, room_id: str, user_id: str) -> bool:
        room_hl = self._highlights.get(room_id)
        if not room_hl:
            return False
        return room_hl.pop(user_id, None) is not None

    # --- Hand raises -------------------------------------------------------
    #
    # A hand raise is a request for attention, never a permission. Nothing in
    # this section touches authorization: only the teacher's explicit action
    # (the permissions endpoint) can change what a student may do.

    def raise_hand(self, room_id: str, user_id: str, user_name: str) -> dict[str, Any]:
        """Record a pending request. Idempotent: a repeat keeps the original time."""
        existing = self._hands[room_id].get(user_id)
        if existing is not None:
            return dict(existing)
        entry = {
            "userId": user_id,
            "userName": user_name,
            "requestedAt": _utc_iso_now(),
        }
        self._hands[room_id][user_id] = entry
        return dict(entry)

    def clear_hand(self, room_id: str, user_id: str) -> bool:
        room_hands = self._hands.get(room_id)
        if not room_hands:
            return False
        return room_hands.pop(user_id, None) is not None

    def get_hands(self, room_id: str) -> list[dict[str, Any]]:
        """Pending requests, oldest first, so the teacher sees them in order."""
        entries = self._hands.get(room_id) or {}
        return [dict(entry) for entry in sorted(entries.values(), key=lambda e: e["requestedAt"])]

    async def broadcast_hand_state(
        self,
        room_id: str,
        room_code: str,
        *,
        actor_id: str,
    ) -> None:
        """Publish the pending-request list to admitted sockets only.

        ``broadcast_to_room`` targets the admitted bucket, so a waiting-room
        socket never learns that a request exists or who raised it.
        """
        await self.broadcast_to_room(
            room_id,
            {
                "type": "HAND_STATE",
                "roomId": room_code,
                "senderId": actor_id,
                "payload": {"requests": self.get_hands(room_id)},
            },
        )

    def get_equations(self, room_id: str) -> list[dict[str, Any]]:
        return [dict(eq) for eq in self._equations.get(room_id, [])]

    def hydrated_lesson_revision(self, room_id: str) -> int | None:
        return self._hydrated_revision.get(room_id)

    def mark_lesson_hydrated(self, room_id: str, revision: int) -> None:
        self._hydrated_revision[room_id] = revision

    def lesson_recovery_evidence(self, room_id: str) -> dict[str, Any]:
        """Per-process mutation receipts. Zero means this layer has not been written."""
        return {
            "revisions": {
                "elements": self.get_board_revision(room_id),
                "equations": self._equation_revisions.get(room_id, 0),
                "graphs": self.get_graph_revision(room_id),
                "graphAnnotations": self.get_graph_annotation_revision(room_id),
            },
            "lastClearRevision": self._last_clear_revision.get(room_id),
            "uncertainLayers": list(self._unreconciled_layers.get(room_id, [])),
            "deleted": {
                "equations": list(self._deleted_equation_ids.get(room_id, [])),
                "graphs": list(self._deleted_graph_ids.get(room_id, [])),
                "graphAnnotations": list(self._removed_graph_annotations.get(room_id, {})),
            },
        }

    def add_equation(self, room_id: str, equation: dict[str, Any]) -> dict[str, Any]:
        items = self._equations[room_id]
        items = [item for item in items if item.get("id") != equation.get("id")]
        items.append(equation)
        self._equations[room_id] = items
        self._equation_revisions[room_id] += 1
        return equation

    def update_equation(
        self,
        room_id: str,
        equation_id: str,
        patch: dict[str, Any],
    ) -> dict[str, Any] | None:
        items = self._equations.get(room_id, [])
        for item in items:
            if item.get("id") == equation_id:
                for key in ("x", "y", "scale", "rotation", "latex"):
                    if key in patch and patch[key] is not None:
                        item[key] = patch[key]
                self._equation_revisions[room_id] += 1
                return dict(item)
        return None

    def delete_equation(
        self, room_id: str, equation_id: str, *, actor_id: str | None = None
    ) -> bool:
        items = self._equations.get(room_id, [])
        next_items = [item for item in items if item.get("id") != equation_id]
        if len(next_items) == len(items):
            return False
        self._equation_revisions[room_id] += 1
        self._equations[room_id] = next_items
        self._remember_deletion(self._deleted_equation_ids, room_id, equation_id)
        if actor_id is not None:
            self._deleted_equation_by[room_id][equation_id] = actor_id
        return True

    def equation_deleted_by(self, room_id: str, equation_id: str) -> str | None:
        return self._deleted_equation_by.get(room_id, {}).get(equation_id)

    # --- Graphs ------------------------------------------------------------
    #
    # A graph is durable mathematical data, not a live signal: it is validated
    # before it reaches this class, and these methods only store and look up.
    # The manager never parses an expression and never assigns a revision - the
    # caller does that, because only the caller knows the actor.

    def get_graphs(self, room_id: str) -> list[dict[str, Any]]:
        """Defensive copies: a caller mutating a spec must not corrupt the room."""
        return [dict(graph) for graph in self._graphs.get(room_id, [])]

    def get_graph_revision(self, room_id: str) -> int:
        return self._graph_revisions.get(room_id, 0)

    def find_graph(self, room_id: str, graph_id: str) -> dict[str, Any] | None:
        for graph in self._graphs.get(room_id, []):
            if graph.get("id") == graph_id:
                return dict(graph)
        return None

    def put_graph(self, room_id: str, graph: dict[str, Any], *, created: bool) -> int:
        """Insert or replace one graph; return the new collection revision.

        Replacement is by id, so an update can never duplicate a spec.
        """
        # Clients replace an accepted card in its existing slot. Appending an
        # edited card here would make an ordinary move look like a different
        # saved layer on the next join. Stacking is explicit in placement.
        items = list(self._graphs.get(room_id, []))
        for index, item in enumerate(items):
            if item.get("id") == graph.get("id"):
                items[index] = graph
                break
        else:
            items.append(graph)
        self._graphs[room_id] = items
        if created:
            self._graph_revisions[room_id] = self._graph_revisions.get(room_id, 0) + 1
        return self._graph_revisions.get(room_id, 0)

    def classroom_presentation(self, room_id: str) -> dict[str, Any]:
        state=dict(self._presentation.get(room_id, {
            "hideParticipantCursors": False, "expandedGraphId": None, "revision": 0,
        }))
        if state["expandedGraphId"] is not None and self.find_graph(room_id,state["expandedGraphId"]) is None:
            state["expandedGraphId"]=None
            state["revision"]+=1
            self._presentation[room_id]=state
        return dict(state)

    def update_classroom_presentation(self, room_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        current = self.classroom_presentation(room_id)
        if all(current[key] == value for key, value in patch.items()):
            return None
        current.update(patch)
        current["revision"] += 1
        self._presentation[room_id] = current
        return dict(current)

    def delete_graph(
        self, room_id: str, graph_id: str, *, actor_id: str | None = None
    ) -> int:
        items = self._graphs.get(room_id, [])
        next_items = [item for item in items if item.get("id") != graph_id]
        if len(next_items) == len(items):
            return self._graph_revisions.get(room_id, 0)
        self._graphs[room_id] = next_items
        if self.classroom_presentation(room_id)["expandedGraphId"] == graph_id:
            self.update_classroom_presentation(room_id, {"expandedGraphId": None})
        # Graph-attached highlights end with their target. Board-space ink
        # retains its geometry but no longer references a removed placement.
        for owner_id, layer in self.get_highlights(room_id).items():
            strokes = []
            for stroke in layer["strokes"]:
                if stroke.get("graphId") == graph_id:
                    continue
                if "aboveGraphs" in stroke:
                    stroke = {**stroke, "aboveGraphs": [entry for entry in stroke["aboveGraphs"] if entry["graphId"] != graph_id]}
                strokes.append(stroke)
            self.set_user_highlights(room_id, owner_id, layer["userName"], strokes)
        self._graph_revisions[room_id] = self._graph_revisions.get(room_id, 0) + 1
        self._remember_deletion(self._deleted_graph_ids, room_id, graph_id)
        if actor_id is not None:
            self._deleted_graph_by[room_id][graph_id] = actor_id
        return self._graph_revisions[room_id]

    def remember_deleted_graph_contents(
        self, room_id: str, graph: dict[str, Any], operation_id: str | None,
    ) -> None:
        receipt = {
            "graph": graph,
            "marks": [
                dict(mark) for mark in self._graph_annotations.get(room_id, [])
                if mark["graphId"] == graph["id"]
            ],
            "operationId": operation_id,
        }
        cache = self._deleted_graph_contents[room_id]
        cache[graph["id"]] = (self.serialized_size(receipt), receipt)
        cache.move_to_end(graph["id"])
        total = sum(size for size, _ in cache.values())
        # Bound both object count and bytes. An expired receipt cannot be used
        # to bring back a graph without its marks.
        while len(cache) > 50 or total > limits.ROOM_SNAPSHOT_MAX_BYTES:
            _, (size, _) = cache.popitem(last=False)
            total -= size

    def deleted_graph_contents(self, room_id: str, graph_id: str) -> dict[str, Any] | None:
        stored = self._deleted_graph_contents.get(room_id, {}).get(graph_id)
        return stored[1] if stored is not None else None

    def restore_deleted_graph(
        self, room_id: str, graph: dict[str, Any], marks: list[dict[str, Any]],
    ) -> tuple[int, int]:
        # Callers validate both layers together, then commit without yielding
        # so snapshots cannot observe a restored graph without its marks.
        self.forget_graph_deletion(room_id, graph["id"])
        graph_revision = self.put_graph(room_id, graph, created=True)
        for mark in marks:
            self.forget_removed_annotation(room_id, mark["id"])
        if marks:
            self._graph_annotations[room_id] = [*self._graph_annotations.get(room_id, []), *marks]
            self._graph_annotation_revisions[room_id] = self.get_graph_annotation_revision(room_id) + 1
        return graph_revision, self.get_graph_annotation_revision(room_id)

    def graph_deleted_by(self, room_id: str, graph_id: str) -> str | None:
        return self._deleted_graph_by.get(room_id, {}).get(graph_id)

    def graph_was_deleted(self, room_id: str, graph_id: str) -> bool:
        return graph_id in self._deleted_graph_ids.get(room_id, [])

    def forget_graph_deletion(self, room_id: str, graph_id: str) -> None:
        """Lift a tombstone: a local undo is bringing the graph back on purpose."""
        ids = self._deleted_graph_ids.get(room_id)
        if ids and graph_id in ids:
            ids.remove(graph_id)
        self._deleted_graph_by.get(room_id, {}).pop(graph_id, None)
        self._deleted_graph_contents.get(room_id, {}).pop(graph_id, None)

    def equation_was_deleted(self, room_id: str, equation_id: str) -> bool:
        return equation_id in self._deleted_equation_ids.get(room_id, [])

    def forget_equation_deletion(self, room_id: str, equation_id: str) -> None:
        ids = self._deleted_equation_ids.get(room_id)
        if ids and equation_id in ids:
            ids.remove(equation_id)
        self._deleted_equation_by.get(room_id, {}).pop(equation_id, None)

    # --- Bounded lifecycle and annotation operation ledgers ---------------

    def object_operation(
        self, room_id: str, operation_id: str
    ) -> dict[str, Any] | None:
        record = self._object_operations.get(room_id, {}).get(operation_id)
        return dict(record) if record is not None else None

    def remember_object_operation(
        self,
        room_id: str,
        operation_id: str,
        *,
        event: str,
        object_id: str,
        digest: str,
        result: dict[str, Any],
    ) -> None:
        ledger = self._object_operations[room_id]
        ledger[operation_id] = {
            "event": event,
            "objectId": object_id,
            "digest": digest,
            "result": dict(result),
        }
        ledger.move_to_end(operation_id)
        while len(ledger) > _MAX_OBJECT_OPERATIONS:
            ledger.popitem(last=False)

    def annotation_operation(
        self, room_id: str, operation_id: str
    ) -> dict[str, Any] | None:
        record = self._annotation_operations.get(room_id, {}).get(operation_id)
        return dict(record) if record is not None else None

    def remember_annotation_operation(
        self,
        room_id: str,
        operation_id: str,
        *,
        event: str,
        object_id: str,
        digest: str,
        result: dict[str, Any],
    ) -> None:
        ledger = self._annotation_operations[room_id]
        ledger[operation_id] = {
            "event": event,
            "objectId": object_id,
            "digest": digest,
            "result": dict(result),
        }
        ledger.move_to_end(operation_id)
        while len(ledger) > _MAX_ANNOTATION_OPERATIONS:
            ledger.popitem(last=False)

    def graph_operation(
        self, room_id: str, operation_id: str
    ) -> tuple[str, int, str] | None:
        """What this room already did for one operation id, if anything."""
        return self._graph_operations.get(room_id, {}).get(operation_id)

    def prior_legacy_graph_fields(self, room_id: str, graph_id: str) -> set[str]:
        return {key for key,value in self._legacy_graph_fields.get(room_id, {}).items() if value==graph_id}

    def remember_legacy_graph_fields(self, room_id: str, graph_id: str, digests) -> None:
        if not digests:return
        ledger=self._legacy_graph_fields[room_id]
        for digest in digests:
            ledger[digest]=graph_id
            ledger.move_to_end(digest)
        while len(ledger)>_MAX_GRAPH_OPERATIONS:ledger.popitem(last=False)

    def remember_graph_operation(
        self,
        room_id: str,
        operation_id: str,
        *,
        graph_id: str,
        revision: int,
        digest: str,
    ) -> None:
        """Record an applied write so its retransmission is answered, not re-judged."""
        ledger = self._graph_operations[room_id]
        ledger[operation_id] = (graph_id, revision, digest)
        ledger.move_to_end(operation_id)
        while len(ledger) > _MAX_GRAPH_OPERATIONS:
            ledger.popitem(last=False)

    def forget_graph_operations(self, room_id: str, graph_id: str) -> None:
        """Drop the ledger entries for one graph.

        Called when the graph is created or deleted, so an operation id is only
        ever matched against the same graph lifetime. Without this, a
        retransmission from before a delete-and-restore would be answered as a
        duplicate of a write whose effects that graph no longer has.
        """
        legacy=self._legacy_graph_fields.get(room_id, {})
        for key in [key for key,value in legacy.items() if value==graph_id]:del legacy[key]
        ledger = self._graph_operations.get(room_id)
        if not ledger:
            return
        for operation_id in [k for k, v in ledger.items() if v[0] == graph_id]:
            del ledger[operation_id]

    def _remember_deletion(
        self,
        bucket: dict[str, list[str]],
        room_id: str,
        object_id: str,
    ) -> None:
        """Keep the newest deletions only, so a long session cannot grow without bound."""
        ids = bucket[room_id]
        if object_id in ids:
            return
        ids.append(object_id)
        overflow = len(ids) - _MAX_DELETION_TOMBSTONES
        if overflow > 0:
            del ids[:overflow]

    # --- Graph annotations -------------------------------------------------
    #
    # Append/remove only, in the order added. Like the graph methods above these
    # store and look up; validation and authorship happen in the caller, which is
    # the only place that knows who the actor is.

    def get_graph_annotations(self, room_id: str) -> list[dict[str, Any]]:
        return [dict(annotation) for annotation in self._graph_annotations.get(room_id, [])]

    def get_graph_annotation_revision(self, room_id: str) -> int:
        return self._graph_annotation_revisions.get(room_id, 0)

    def find_graph_annotation(
        self, room_id: str, annotation_id: str
    ) -> dict[str, Any] | None:
        for annotation in self._graph_annotations.get(room_id, []):
            if annotation.get("id") == annotation_id:
                return dict(annotation)
        return None

    def add_graph_annotation(
        self, room_id: str, annotation: dict[str, Any]
    ) -> int:
        """Append one annotation; return the new collection revision.

        Idempotent on id: re-sending the same frame (a retry, a reconnect) must not
        duplicate a stroke, so an existing id replaces in place and does not bump
        the revision.
        """
        items = self._graph_annotations.get(room_id, [])
        for index, existing in enumerate(items):
            if existing.get("id") == annotation.get("id"):
                items[index] = annotation
                self._graph_annotations[room_id] = items
                return self._graph_annotation_revisions.get(room_id, 0)
        self._graph_annotations[room_id] = [*items, annotation]
        self._graph_annotation_revisions[room_id] = (
            self._graph_annotation_revisions.get(room_id, 0) + 1
        )
        return self._graph_annotation_revisions[room_id]

    def find_removed_annotation(self, room_id: str, annotation_id: str) -> dict[str, Any] | None:
        return self._removed_graph_annotations.get(room_id, {}).get(annotation_id)

    def remember_removed_annotation(self, room_id: str, annotation: dict[str, Any]) -> None:
        removed = self._removed_graph_annotations[room_id]
        removed[annotation["id"]] = annotation
        if len(removed) > 128:
            del removed[next(iter(removed))]

    def forget_removed_annotation(self, room_id: str, annotation_id: str) -> None:
        self._removed_graph_annotations.get(room_id, {}).pop(annotation_id, None)

    def upsert_graph_annotation(self, room_id: str, annotation: dict[str, Any]) -> int:
        previous = self.find_graph_annotation(room_id, annotation["id"])
        revision = self.add_graph_annotation(room_id, annotation)
        if previous is not None:
            revision += 1
            self._graph_annotation_revisions[room_id] = revision
        return revision

    def remove_graph_annotation(self, room_id: str, annotation_id: str) -> int:
        items = self._graph_annotations.get(room_id, [])
        next_items = [item for item in items if item.get("id") != annotation_id]
        if len(next_items) == len(items):
            return self._graph_annotation_revisions.get(room_id, 0)
        self._graph_annotations[room_id] = next_items
        self._graph_annotation_revisions[room_id] = (
            self._graph_annotation_revisions.get(room_id, 0) + 1
        )
        return self._graph_annotation_revisions[room_id]

    def remove_annotations_for_missing_surfaces(
        self, room_id: str, scene_id: str, surface_ids: set[str],
    ) -> list[dict[str, Any]]:
        def orphan(mark: dict[str, Any]) -> bool:
            return (mark["graphId"] == scene_id and mark.get("coordinateSpace") == "scene-surface"
                    and mark.get("surfaceId") not in surface_ids)

        tombstones = self._removed_graph_annotations.get(room_id, {})
        for identifier in [key for key, mark in tombstones.items() if orphan(mark)]:
            del tombstones[identifier]
        items = self._graph_annotations.get(room_id, [])
        removed = [mark for mark in items if orphan(mark)]
        if removed:
            self._graph_annotations[room_id] = [mark for mark in items if not orphan(mark)]
            self._graph_annotation_revisions[room_id] = self.get_graph_annotation_revision(room_id) + 1
        return [{"annotationId": mark["id"], "revision": (mark.get("revision") or 0) + 1} for mark in removed]

    def remove_annotations_for_graph(self, room_id: str, graph_id: str) -> int:
        """Drop every annotation belonging to one graph.

        Called when a graph is deleted. There is no foreign key to cascade from (the
        collection is JSON), so this is the cascade. An annotation whose graph is
        gone can never be drawn again, so keeping it would be a leak that the room
        budget eventually reports as "too many annotations".
        """
        removed = self._removed_graph_annotations.get(room_id, {})
        for identifier, mark in list(removed.items()):
            if mark["graphId"] == graph_id:
                del removed[identifier]
        items = self._graph_annotations.get(room_id, [])
        next_items = [item for item in items if item.get("graphId") != graph_id]
        if len(next_items) == len(items):
            return self._graph_annotation_revisions.get(room_id, 0)
        self._graph_annotations[room_id] = next_items
        self._graph_annotation_revisions[room_id] = (
            self._graph_annotation_revisions.get(room_id, 0) + 1
        )
        return self._graph_annotation_revisions[room_id]

    def set_graph_annotations(
        self, room_id: str, annotations: list[dict[str, Any]]
    ) -> int:
        """Replace the whole collection, for a lesson load."""
        self._graph_annotations[room_id] = [dict(item) for item in annotations]
        self._graph_annotation_revisions[room_id] = (
            self._graph_annotation_revisions.get(room_id, 0) + 1
        )
        return self._graph_annotation_revisions[room_id]

    def clear_collaboration_state(self, room_id: str, *, lesson_revision: int | None = None) -> dict[str, int]:
        """Host-authoritative clear of every collaboration layer for one room.

        The board revision advances once so the clear has a well-defined
        revision boundary; graph and annotation collection revisions advance so
        clients that reconnect see the cleared collection as newer. The board
        operation ledger is kept so a retransmitted clear stays idempotent.
        """
        # This is the post-durable-clear boundary. No private data enters a
        # room frame; the private store just retires jobs scoped to the room.
        from app.assistance.state import assistance_store
        assistance_store.retire_room(room_id)
        self._snapshots[room_id] = []
        self._versions[room_id] = self._versions.get(room_id, 0) + 1
        self._equation_revisions[room_id] += 1
        if lesson_revision is not None:
            self._last_clear_revision[room_id] = lesson_revision
        self._equations[room_id] = []
        self._graphs[room_id] = []
        self.update_classroom_presentation(room_id, {"expandedGraphId": None})
        self._graph_revisions[room_id] = self._graph_revisions.get(room_id, 0) + 1
        self._deleted_graph_ids.pop(room_id, None)
        self._deleted_graph_contents.pop(room_id, None)
        self._deleted_equation_ids.pop(room_id, None)
        self._deleted_graph_by.pop(room_id, None)
        self._deleted_equation_by.pop(room_id, None)
        self._graph_operations.pop(room_id, None)
        self._legacy_graph_fields.pop(room_id, None)
        self._object_operations.pop(room_id, None)
        self._graph_annotations[room_id] = []
        self._removed_graph_annotations.pop(room_id, None)
        self._graph_annotation_revisions[room_id] = (
            self._graph_annotation_revisions.get(room_id, 0) + 1
        )
        self._annotation_operations.pop(room_id, None)
        self._highlights.pop(room_id, None)
        self._laser_buckets.pop(room_id, None)
        return {
            "boardRevision": self._versions[room_id],
            "graphRevision": self._graph_revisions[room_id],
            "annotationRevision": self._graph_annotation_revisions[room_id],
        }

    def clear_room(self, room_id: str) -> None:
        """Drop in-memory state for a room.

        Mirrors what a process restart does to a room's board, equations,
        graphs, highlights, and waiting entries. Used by ``close_room`` when a
        session ends and by tests to exercise the state-loss path honestly.

        Sockets are *not* detached here: callers that still hold connections
        must close them first (``close_room`` does), otherwise presence
        bookkeeping would be dropped while the sockets stay open.
        """
        from app.assistance.state import assistance_store
        assistance_store.retire_room(room_id)
        self._snapshots.pop(room_id, None)
        self._versions.pop(room_id, None)
        self._equations.pop(room_id, None)
        self._equation_revisions.pop(room_id, None)
        self._last_clear_revision.pop(room_id, None)
        self._graphs.pop(room_id, None)
        self._presentation.pop(room_id, None)
        self._graph_revisions.pop(room_id, None)
        self._deleted_graph_ids.pop(room_id, None)
        self._deleted_graph_contents.pop(room_id, None)
        self._deleted_equation_ids.pop(room_id, None)
        self._deleted_graph_by.pop(room_id, None)
        self._deleted_equation_by.pop(room_id, None)
        self._graph_operations.pop(room_id, None)
        self._legacy_graph_fields.pop(room_id, None)
        self._board_operations.pop(room_id, None)
        self._object_operations.pop(room_id, None)
        self._annotation_operations.pop(room_id, None)
        self._graph_annotations.pop(room_id, None)
        self._removed_graph_annotations.pop(room_id, None)
        self._graph_annotation_revisions.pop(room_id, None)
        self._highlights.pop(room_id, None)
        self._laser_buckets.pop(room_id, None)
        self._waiting.pop(room_id, None)
        self._hands.pop(room_id, None)
        # Mirrors a restart exactly, including the lifecycle memory and the
        # recovery bookkeeping: nothing in-process survives ``clear_room``.
        with self._durable_boards_lock:
            self._durable_boards.pop(room_id, None)
            self._unreconciled_layers.pop(room_id, None)
        self._hydrated_revision.pop(room_id, None)
        self._abandoned_since.pop(room_id, None)
        self._closed_rooms.pop(room_id, None)

    async def close_room(
        self,
        room_id: str,
        message: dict[str, Any],
        *,
        timeout: float | None = None,
    ) -> None:
        """Notify and close every socket in a room, then release its state.

        Ending a session used to leave the board, equations, and highlights
        resident for the lifetime of the process, and left sockets
        open against a room that could no longer be joined. Both are fixed here:
        the room is torn down once, in one place.

        Bounded (M8.Q3 / B-11): each socket gets a per-send timeout and one
        gather step for accept+close; a slow or disconnected participant is
        cancelled and detached rather than allowed to hold the room open
        indefinitely. Sends to different sockets run concurrently so the
        ordering (message before close) holds for every socket without one slow
        consumer delaying the rest.
        """
        bound = self._close_timeout if timeout is None else timeout
        targets: list[tuple[str, WebSocket, bool]] = []
        for ws, entry in list(self._joining.get(room_id, {}).items()):
            targets.append((entry.user_id, ws, False))
            self.abort_join(room_id, ws, entry, closing_elsewhere=True)

        for bucket, is_waiting in ((self._rooms, False), (self._waiting, True)):
            for user_id, sockets in list((bucket.get(room_id) or {}).items()):
                for websocket in list(sockets):
                    targets.append((user_id, websocket, is_waiting))
        # Detach from the broadcast sets before notifying: no other broadcast can
        # interleave after MEETING_ENDED, and a slow consumer no longer receives
        # room traffic while its final frame is pending.
        for user_id, websocket, is_waiting in targets:
            if is_waiting:
                self.disconnect_waiting(room_id, user_id, websocket)
            else:
                self.disconnect(room_id, user_id, websocket)

        async def _notify(websocket: WebSocket) -> None:
            try:
                await asyncio.wait_for(
                    self._locked_send(websocket, message), timeout=bound
                )
            except Exception:
                pass
            try:
                await asyncio.wait_for(
                    websocket.close(code=status.WS_1000_NORMAL_CLOSURE), timeout=bound
                )
            except Exception:
                pass

        if targets:
            tasks = {
                asyncio.create_task(_notify(websocket))
                for _user_id, websocket, _is_waiting in targets
            }
            _done, pending = await asyncio.wait(tasks, timeout=bound * 2 + 1)
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)

        for _, ws, _ in targets:
            self._send_locks.pop(ws, None)
        self.clear_room(room_id)

    async def _locked_send(self, websocket: WebSocket, message: dict[str, Any]) -> None:
        lock = self._send_locks.setdefault(websocket, asyncio.Lock())
        async with lock:
            await websocket.send_json(message)

    @staticmethod
    def serialized_size(value: Any) -> int:
        """Size of a value as it would be stored, in bytes.

        Used to enforce room budgets. Compact separators keep the estimate close
        to what a client actually sends.
        """
        return len(json.dumps(value, separators=(",", ":"), default=str))

    def projected_state_bytes(
        self,
        room_id: str,
        *,
        board: list[Any] | None = None,
        extra_equation: dict[str, Any] | None = None,
        highlight_for: tuple[str, dict[str, Any] | None] | None = None,
        extra_graph: dict[str, Any] | None = None,
        drop_graph_id: str | None = None,
        extra_annotation: dict[str, Any] | None = None,
        restored_annotations: list[dict[str, Any]] | None = None,
        drop_annotation_id: str | None = None,
    ) -> int:
        """Size the room *would* have after the proposed change.

        Callers check this against the aggregate budget **before** mutating, so a
        rejected message leaves shared state untouched. Each argument describes a
        replacement, not an addition, mirroring how the handlers behave.
        """
        total = 0

        if board is not None:
            total += self.serialized_size(board)
        else:
            total += self.serialized_size(self._snapshots.get(room_id, []))

        equations = list(self._equations.get(room_id, []))
        if extra_equation is not None:
            equations = [
                eq for eq in equations if eq.get("id") != extra_equation.get("id")
            ]
            equations.append(extra_equation)
        total += self.serialized_size(equations)

        graphs = list(self._graphs.get(room_id, []))
        if extra_graph is not None:
            graphs = [
                graph for graph in graphs if graph.get("id") != extra_graph.get("id")
            ]
            graphs.append(extra_graph)
        if drop_graph_id is not None:
            graphs = [graph for graph in graphs if graph.get("id") != drop_graph_id]
        total += self.serialized_size(graphs)

        annotations = list(self._graph_annotations.get(room_id, []))
        if extra_annotation is not None:
            annotations = [
                item
                for item in annotations
                if item.get("id") != extra_annotation.get("id")
            ]
            annotations.append(extra_annotation)
        if drop_annotation_id is not None:
            annotations = [
                item for item in annotations if item.get("id") != drop_annotation_id
            ]
        if drop_graph_id is not None:
            # Deleting a graph takes its annotations with it, so the projection has
            # to model that or the budget would be checked against a size the room
            # will never reach.
            annotations = [
                item for item in annotations if item.get("graphId") != drop_graph_id
            ]
        if restored_annotations:
            annotations.extend(restored_annotations)
        total += self.serialized_size(annotations)

        highlights = dict(self._highlights.get(room_id, {}))
        if highlight_for is not None:
            user_id, layer = highlight_for
            if layer is None:
                highlights.pop(user_id, None)
            else:
                highlights[user_id] = layer
        total += self.serialized_size(highlights)

        return total

    async def _deliver(
        self,
        websocket: WebSocket,
        message: dict[str, Any],
        on_failure: Callable[[], None],
        *,
        serialized: str | None = None,
    ) -> None:
        """Send one message, bounded, and drop the socket if it cannot keep up.

        A socket that has stopped draining is not a participant any more: its
        backlog grows without limit, its queue is nobody's to read, and waiting on
        it turns every other participant's update into a wait on the slowest
        client. Closing it is the explicit rejection — the client reconnects and
        receives an authoritative BOARD_SNAPSHOT, which is cheaper and safer than
        replaying the messages it missed.
        """
        if websocket in self._revoked_websockets:
            on_failure()
            return
        lock = self._send_locks.setdefault(websocket, asyncio.Lock())
        try:
            async with lock:
                if websocket in self._revoked_websockets:
                    on_failure()
                    return
                if serialized is not None and hasattr(websocket, "send_text"):
                    await asyncio.wait_for(
                        websocket.send_text(serialized), timeout=self._send_timeout
                    )
                else:
                    await asyncio.wait_for(
                        websocket.send_json(message), timeout=self._send_timeout
                    )
        except Exception:
            on_failure()
            try:
                await asyncio.wait_for(websocket.close(
                    code=status.WS_1013_TRY_AGAIN_LATER, reason="Slow consumer"
                ), self._close_timeout)
            except Exception:
                # The socket is already gone; nothing left to close.
                pass

    async def send_join_receipt(self, room_id: str, user_id: str, websocket: WebSocket, message: dict[str, Any]) -> bool:
        """A private completion receipt, serialized with all regular live output."""
        if websocket not in self._rooms.get(room_id, {}).get(user_id, ()):
            return False
        failed = False

        def mark_failed() -> None:
            nonlocal failed
            failed = True

        await self._deliver(websocket, message, mark_failed)
        return not failed and websocket in self._rooms.get(room_id, {}).get(user_id, ())

    async def broadcast_to_room(
        self,
        room_id: str,
        message: dict[str, Any],
        exclude_websocket: WebSocket | None = None,
        *, include_joining: bool = True, shield_delivery: bool = False,
    ) -> None:
        """Fan out concurrently, so one participant's latency stays their own."""
        room_users = self._rooms.get(room_id, {})
        joining = self._joining.get(room_id, {}) if include_joining else {}
        targets = [(uid, ws) for uid, sockets in room_users.items() for ws in sockets if ws is not exclude_websocket]
        if not targets and not joining:
            return
        serialized = json.dumps(message, separators=(",", ":"))
        # ensure_ascii is the default, so len(serialized) is the UTF-8 byte size.
        # Append in invocation order before the first await; share immutable
        # strings. A stalled join never blocks an already-live peer.
        for ws, entry in list(joining.items()):
            if ws is exclude_websocket:
                continue
            if len(entry.frames) >= self._join_max_frames or entry.bytes + len(serialized) > self._join_max_bytes:
                self.abort_join(room_id, ws, entry)
            else:
                entry.frames.append(serialized)
                entry.bytes += len(serialized)
        if not targets:
            return
        delivery=asyncio.gather(
            *(
                self._deliver(
                    ws,
                    message,
                    lambda uid=uid, ws=ws: self.disconnect(room_id, uid, ws),
                    serialized=serialized,
                )
                for uid, ws in targets
            )
        )
        # A separately confirmed HTTP mutation is accepted before its actual
        # broadcast, so queue it in ordinary invocation order synchronously
        # and shield only the delivery wait against caller disconnect.
        if shield_delivery:
            await asyncio.shield(delivery)
        else:
            await delivery


    async def send_to_waiting_user(
        self,
        room_id: str,
        user_id: str,
        message: dict[str, Any],
        close_after: bool = False,
    ) -> None:
        room_waiting = self._waiting.get(room_id)
        if not room_waiting:
            return
        sockets = list(room_waiting.get(user_id, ()))
        for ws in sockets:
            # A waiting socket that will not drain must not hold up the host's
            # action, so the same bound applies here.
            await self._deliver(
                ws,
                message,
                lambda ws=ws: self.disconnect_waiting(room_id, user_id, ws),
            )
            if close_after:
                try:
                    await ws.close(code=status.WS_1000_NORMAL_CLOSURE)
                except Exception:
                    pass
                self.disconnect_waiting(room_id, user_id, ws)

    async def revoke_user_sessions(self, user_id: str) -> int:
        """Close and unregister every admitted and waiting socket for a user.

        The socket is removed before it is closed so a broadcast racing the
        logout cannot still deliver a room update; the revoked marker also stops
        an in-flight ``_deliver`` from writing to it.
        """
        from app.assistance.state import assistance_store
        assistance_store.retire_user(user_id)
        revoked: list[WebSocket] = []
        for room_id, joins in list(self._joining.items()):
            for ws, entry in list(joins.items()):
                if entry.user_id == user_id:
                    self.abort_join(room_id, ws, entry, closing_elsewhere=True)
                    revoked.append(ws)

        for bucket in (self._rooms, self._waiting):
            for room_id in list(bucket.keys()):
                room_users = bucket.get(room_id)
                if not room_users:
                    continue
                sockets = room_users.pop(user_id, None)
                if not sockets:
                    continue
                for websocket in list(sockets):
                    self._revoked_websockets.add(websocket)
                    self._send_locks.pop(websocket, None)
                    revoked.append(websocket)
                if not room_users:
                    bucket.pop(room_id, None)
        for websocket in revoked:
            try:
                await asyncio.wait_for(websocket.close(
                    code=status.WS_1008_POLICY_VIOLATION, reason="Session revoked"
                ), self._close_timeout)
            except Exception:
                pass
        return len(revoked)

    async def remove_user_connections(
        self,
        room_id: str,
        user_id: str,
        message: dict[str, Any],
    ) -> None:
        """Notify and close both admitted and waiting sockets for a removed user."""
        for ws, entry in list(self._joining.get(room_id, {}).items()):
            if entry.user_id != user_id:
                continue
            self.abort_join(room_id, ws, entry, closing_elsewhere=True)
            try:
                await asyncio.wait_for(ws.close(code=1008, reason="Removed by host"), self._close_timeout)
            except (RuntimeError, TimeoutError, OSError, WebSocketDisconnect):
                pass
        room_users = self._rooms.get(room_id)
        if room_users and user_id in room_users:
            for ws in list(room_users[user_id]):
                if ws in self._revoked_websockets:
                    self.disconnect(room_id, user_id, ws)
                    continue
                await self._deliver(
                    ws, message, lambda ws=ws: self.disconnect(room_id, user_id, ws)
                )
                try:
                    await ws.close(code=status.WS_1008_POLICY_VIOLATION, reason="Removed by host")
                except Exception:
                    pass
                self.disconnect(room_id, user_id, ws)

        await self.send_to_waiting_user(room_id, user_id, message, close_after=True)


room_manager = RoomConnectionManager()
