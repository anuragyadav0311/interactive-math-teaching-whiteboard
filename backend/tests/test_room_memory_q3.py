"""M8.Q3 section 6 — room-memory lifecycle: bounded teardown and safe eviction.

Uses the same bare-socket style as ``test_broadcast_backpressure`` so the
manager is exercised without a server: the contract is about ordering, bounds
and what may be forgotten when a room is empty.
"""

from __future__ import annotations

import asyncio
import time

import pytest

from app.websocket.manager import RoomConnectionManager


class FakeSocket:
    def __init__(self, *, delay: float = 0.0, fail: bool = False) -> None:
        self.delay = delay
        self.fail = fail
        self.events: list[tuple[str, object]] = []
        self.closed_with: int | None = None

    async def send_json(self, message: dict) -> None:
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise RuntimeError("socket is gone")
        self.events.append(("send", message["type"]))

    async def close(self, code: int = 1000, reason: str = "") -> None:
        if self.delay:
            await asyncio.sleep(self.delay)
        self.closed_with = code
        self.events.append(("close", code))


def test_room_termination_is_bounded_and_one_slow_socket_cannot_hold_it_open() -> None:
    manager = RoomConnectionManager(close_timeout=0.1)

    async def scenario() -> tuple[float, FakeSocket, FakeSocket]:
        fast = FakeSocket()
        slow = FakeSocket(delay=30.0)
        await manager.connect("room-1", "fast", fast)
        await manager.connect("room-1", "slow", slow)
        manager.update_snapshot("room-1", [{"id": "a"}])

        started = time.perf_counter()
        await asyncio.wait_for(
            manager.close_room("room-1", {"type": "MEETING_ENDED"}), timeout=2.0
        )
        return time.perf_counter() - started, fast, slow

    elapsed, fast, slow = asyncio.run(scenario())
    assert elapsed < 1.5
    # The healthy participant got the notice strictly before the close frame.
    assert fast.events == [
        ("send", "MEETING_ENDED"),
        ("close", 1000),
    ]
    # The stalled participant was detached/cancelled despite never finishing.
    assert slow.events == []
    assert slow.closed_with is None


def test_room_state_and_lifecycle_registry_are_released_on_teardown() -> None:
    async def scenario() -> None:
        manager = RoomConnectionManager(close_timeout=0.1)
        socket = FakeSocket()
        await manager.connect("room-2", "u1", socket)
        manager.update_snapshot("room-2", [{"id": "a"}])
        manager.mark_room_closed("room-2", "ENDED")
        manager.record_durable_board("room-2", [{"id": "a"}])

        await manager.close_room("room-2", {"type": "MEETING_ENDED"})

        assert manager.get_snapshot("room-2") == ([], 0)
        assert manager.room_closed_state("room-2") is None
        assert manager.durable_board_signature("room-2") is None
        # Nothing left for a broadcast to deliver.
        await manager.broadcast_to_room("room-2", {"type": "BOARD_UPDATE"})
        assert socket.events == [("send", "MEETING_ENDED"), ("close", 1000)]

    asyncio.run(scenario())


def test_eviction_requires_a_durable_copy_matching_the_live_board() -> None:
    async def scenario() -> None:
        manager = RoomConnectionManager()
        socket = FakeSocket()
        await manager.connect("room-3", "u1", socket)
        manager.update_snapshot("room-3", [{"id": "unsaved"}])
        manager.disconnect("room-3", "u1", socket)
        clock = time.monotonic()

        # Abandoned long ago, but live board has no durable copy: never drop it.
        assert manager.evict_abandoned_rooms(now=clock + 10_000, ttl=1) == []
        assert manager.get_snapshot("room-3")[0] == [{"id": "unsaved"}]

        # A durable copy of a *different* board still does not make it safe.
        manager.record_durable_board("room-3", [{"id": "older"}])
        assert manager.evict_abandoned_rooms(now=clock + 20_000, ttl=1) == []
        assert manager.get_snapshot("room-3")[0] == [{"id": "unsaved"}]

        # Once the accepted save matches the live board, eviction is safe.
        manager.record_durable_board("room-3", [{"id": "unsaved"}])
        evicted = manager.evict_abandoned_rooms(now=clock + 30_000, ttl=1)
        assert evicted == ["room-3"]
        assert manager.get_snapshot("room-3") == ([], 0)

    asyncio.run(scenario())


@pytest.mark.parametrize("layer", ["equations", "graphs", "annotations"])
def test_eviction_requires_unsaved_math_layers_to_be_durable(layer: str) -> None:
    async def scenario() -> None:
        manager = RoomConnectionManager()
        room_id = "abandoned-math"
        socket = FakeSocket()
        native = [{"id": "drawing"}]
        earlier = {"id": "math", "label": "saved"}
        latest = {"id": "math", "label": "not saved yet"}
        await manager.connect(room_id, "writer", socket)
        manager.update_snapshot(room_id, native)
        update = {
            "equations": lambda value: manager.add_equation(room_id, value),
            "graphs": lambda value: manager.put_graph(room_id, value, created=False),
            "annotations": lambda value: manager.add_graph_annotation(room_id, value),
        }[layer]
        update(earlier)
        manager.record_durable_board(room_id, native, **{layer: [earlier]})

        update(latest)
        manager.disconnect(room_id, "writer", socket)
        clock = time.monotonic()
        assert manager.evict_abandoned_rooms(now=clock + 10_000, ttl=1) == []
        manager.record_durable_board(room_id, native, **{layer: [latest]})
        assert manager.evict_abandoned_rooms(now=clock + 20_000, ttl=1) == [room_id]

    asyncio.run(scenario())


def test_later_incomplete_save_removes_eviction_receipt() -> None:
    manager = RoomConnectionManager()
    drawing = [{"id": "image", "fileId": "stored-image"}]
    manager.update_snapshot("with-image", drawing)
    manager.record_durable_board("with-image", drawing, revision=1)
    assert manager.room_can_be_evicted("with-image")
    manager.record_durable_board("with-image", drawing, revision=2, complete=False)
    manager.record_durable_board("with-image", drawing, revision=1)
    assert not manager.room_can_be_evicted("with-image")



def test_active_room_and_reconnecting_writer_are_never_evicted() -> None:
    async def scenario() -> None:
        manager = RoomConnectionManager()
        socket = FakeSocket()
        await manager.connect("room-4", "u1", socket)
        manager.update_snapshot("room-4", [{"id": "live"}])
        manager.record_durable_board("room-4", [{"id": "live"}])

        # Connected room: not abandoned at all.
        assert manager.evict_abandoned_rooms(now=time.monotonic() + 10_000, ttl=1) == []
        assert manager.get_snapshot("room-4")[0] == [{"id": "live"}]

        manager.disconnect("room-4", "u1", socket)
        # A reconnecting participant clears the idle clock.
        await manager.connect("room-4", "u2", FakeSocket())
        assert manager.evict_abandoned_rooms(now=time.monotonic() + 10_000, ttl=1) == []

    asyncio.run(scenario())


def test_many_rooms_evict_only_abandoned_and_safe_ones() -> None:
    async def scenario() -> None:
        manager = RoomConnectionManager()
        live_rooms: list[str] = []
        for index in range(40):
            room_id = f"room-many-{index}"
            socket = FakeSocket()
            await manager.connect(room_id, "u", socket)
            manager.update_snapshot(room_id, [{"id": f"el-{index}"}])
            if index % 2 == 0:
                # Abandoned and durably saved.
                manager.record_durable_board(room_id, [{"id": f"el-{index}"}])
                manager.disconnect(room_id, "u", socket)
            elif index % 4 == 1:
                # Abandoned but unsaved: must stay resident.
                manager.disconnect(room_id, "u", socket)
            else:
                live_rooms.append(room_id)

        evicted = manager.evict_abandoned_rooms(now=time.monotonic() + 10_000, ttl=1)
        expected = {
            f"room-many-{i}" for i in range(40) if i % 2 == 0
        }
        assert set(evicted) == expected

        for room_id in live_rooms:
            assert manager.get_snapshot(room_id)[0] != []
        for index in range(40):
            room_id = f"room-many-{index}"
            if index % 4 == 1:
                assert manager.get_snapshot(room_id)[0] == [{"id": f"el-{index}"}]
            elif index % 2 == 0:
                assert manager.get_snapshot(room_id) == ([], 0)
        # A second sweep evicts nothing: already-evicted rooms are gone, and
        # the abandoned-but-unsaved rooms still hold work that exists nowhere
        # else, so they stay resident however long they sit.
        assert manager.evict_abandoned_rooms(now=time.monotonic() + 20_000, ttl=1) == []
        for index in (1, 5, 9):
            assert manager.get_snapshot(f"room-many-{index}")[0] == [
                {"id": f"el-{index}"}
            ]

    asyncio.run(scenario())


def test_ended_room_with_waiting_sockets_is_cleaned_too() -> None:
    async def scenario() -> None:
        manager = RoomConnectionManager(close_timeout=0.1)
        waiting = FakeSocket()
        await manager.connect_waiting("room-w", "u1", waiting)
        await manager.close_room("room-w", {"type": "MEETING_ENDED"})
        assert waiting.events == [("send", "MEETING_ENDED"), ("close", 1000)]
        assert not manager._waiting.get("room-w")
        assert not manager._rooms.get("room-w")

    asyncio.run(scenario())


def test_editing_one_graph_keeps_the_saved_order_and_an_honest_recovery_receipt() -> None:
    manager = RoomConnectionManager()
    room = "two-cards"
    first = {"id": "2d", "kind": "cartesian", "placement": {"x": 100, "zIndex": 10}}
    second = {"id": "3d", "kind": "scene3d", "placement": {"x": 300, "zIndex": 11}}
    assert manager.put_graph(room, first, created=True) == 1
    assert manager.put_graph(room, second, created=True) == 2
    # Move the first card and explicitly put it in front. Stack position is a
    # persisted value, not permission to reorder the room's collection.
    moved = {**first, "placement": {"x": 175, "zIndex": 13}}
    assert manager.put_graph(room, moved, created=False) == 2
    assert manager.get_graphs(room) == [moved, second]
    manager.record_durable_board(room, [], graphs=[moved, second], revision=1)
    assert manager.lesson_recovery_evidence(room)["uncertainLayers"] == []
    # Do not conceal a genuinely different saved order or stale geometry.
    for revision, other in enumerate(([second, moved], [first, second]), start=2):
        manager.record_durable_board(room, [], graphs=other, revision=revision)
        assert manager.lesson_recovery_evidence(room)["uncertainLayers"] == ["graphs"]
    manager.delete_graph(room, moved["id"])
    assert manager.put_graph(room, moved, created=True) == 4
    assert manager.get_graphs(room) == [second, moved]
    manager.record_durable_board(room, [], graphs=[second, moved], revision=4)
    assert manager.lesson_recovery_evidence(room)["uncertainLayers"] == []
