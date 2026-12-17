"""One slow participant must not become the room's problem.

`broadcast_to_room` used to await each socket in turn with no timeout. A client
whose TCP window had filled — a laptop that slept, a phone on a train, a tab the
browser throttled — turned every other participant's update into a wait on that
one socket, and the room's latency became the slowest client's latency.

These tests hold that open: the broadcast has to finish on its own schedule, the
fast participant has to receive the message, and the slow one has to be dropped
rather than allowed to accumulate an unbounded backlog nobody drains.
"""

from __future__ import annotations

import asyncio
import time

import pytest

from app.websocket.manager import RoomConnectionManager


class FakeSocket:
    """The slice of ``WebSocket`` the manager uses."""

    def __init__(self, *, delay: float = 0.0, fail: bool = False) -> None:
        self.delay = delay
        self.fail = fail
        self.sent: list[dict] = []
        self.closed_with: int | None = None

    async def send_json(self, message: dict) -> None:
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise RuntimeError("socket is gone")
        self.sent.append(message)

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed_with = code


async def _connect(manager: RoomConnectionManager, room: str, user: str, socket) -> None:
    await manager.connect(room, user, socket)


def test_a_slow_participant_does_not_hold_up_the_room() -> None:
    async def scenario() -> tuple[float, FakeSocket, FakeSocket]:
        manager = RoomConnectionManager(send_timeout=0.25)
        fast, slow = FakeSocket(), FakeSocket(delay=30.0)
        await _connect(manager, "room", "fast", fast)
        await _connect(manager, "room", "slow", slow)

        started = time.perf_counter()
        await asyncio.wait_for(
            manager.broadcast_to_room("room", {"type": "BOARD_UPDATE", "n": 1}), timeout=3
        )
        return time.perf_counter() - started, fast, slow

    elapsed, fast, slow = asyncio.run(scenario())
    assert fast.sent == [{"type": "BOARD_UPDATE", "n": 1}]
    assert elapsed < 2, f"the broadcast waited {elapsed:.1f}s for a stalled socket"


def test_a_slow_participant_is_dropped_rather_than_left_to_lag() -> None:
    """Its backlog is unbounded, so it is closed and will resynchronise on reconnect."""

    async def scenario() -> tuple[RoomConnectionManager, FakeSocket]:
        manager = RoomConnectionManager(send_timeout=0.25)
        fast, slow = FakeSocket(), FakeSocket(delay=30.0)
        await _connect(manager, "room", "fast", fast)
        await _connect(manager, "room", "slow", slow)
        await manager.broadcast_to_room("room", {"type": "BOARD_UPDATE"})
        return manager, slow

    manager, slow = asyncio.run(scenario())
    assert slow.closed_with is not None
    assert manager.get_online_user_ids("room") == ["fast"]


def test_a_broken_socket_is_removed_without_failing_the_broadcast() -> None:
    async def scenario() -> tuple[RoomConnectionManager, FakeSocket]:
        manager = RoomConnectionManager(send_timeout=0.25)
        healthy, broken = FakeSocket(), FakeSocket(fail=True)
        await _connect(manager, "room", "healthy", healthy)
        await _connect(manager, "room", "broken", broken)
        await manager.broadcast_to_room("room", {"type": "BOARD_UPDATE"})
        return manager, healthy

    manager, healthy = asyncio.run(scenario())
    assert healthy.sent == [{"type": "BOARD_UPDATE"}]
    assert manager.get_online_user_ids("room") == ["healthy"]


def test_messages_keep_their_order_per_socket() -> None:
    """Concurrent delivery must not let two broadcasts interleave on one socket."""

    async def scenario() -> FakeSocket:
        manager = RoomConnectionManager(send_timeout=0.25)
        socket = FakeSocket(delay=0.01)
        await _connect(manager, "room", "u", socket)
        await asyncio.gather(
            manager.broadcast_to_room("room", {"n": 1}),
            manager.broadcast_to_room("room", {"n": 2}),
            manager.broadcast_to_room("room", {"n": 3}),
        )
        return socket

    socket = asyncio.run(scenario())
    assert socket.sent == [{"n": 1}, {"n": 2}, {"n": 3}]


def test_no_send_locks_are_left_behind() -> None:
    """A per-socket lock is state; a room that churns sockets must not leak it."""

    async def scenario() -> int:
        manager = RoomConnectionManager(send_timeout=0.25)
        for index in range(5):
            socket = FakeSocket()
            await _connect(manager, "room", f"u{index}", socket)
            await manager.broadcast_to_room("room", {"n": index})
            assert manager.disconnect("room", f"u{index}", socket) is True
        return len(manager._send_locks)

    assert asyncio.run(scenario()) == 0


class TextFakeSocket(FakeSocket):
    def __init__(self) -> None:
        super().__init__()
        self.texts: list[str] = []

    async def send_text(self, text: str) -> None:
        self.texts.append(text)


def test_broadcast_serializes_one_frame_for_all_text_sockets(monkeypatch) -> None:
    """Fan-out must encode the scene once, not once per recipient."""
    from app.websocket import manager as manager_module

    calls: list[int] = []
    original_dumps = manager_module.json.dumps

    def counting_dumps(value, *args, **kwargs):
        calls.append(1)
        return original_dumps(value, *args, **kwargs)

    monkeypatch.setattr(manager_module.json, "dumps", counting_dumps)

    async def scenario() -> tuple[TextFakeSocket, TextFakeSocket]:
        manager = RoomConnectionManager(send_timeout=0.25)
        first, second = TextFakeSocket(), TextFakeSocket()
        await _connect(manager, "room", "first", first)
        await _connect(manager, "room", "second", second)
        calls.clear()
        await manager.broadcast_to_room("room", {"type": "BOARD_UPDATE", "n": 1})
        return first, second

    first, second = asyncio.run(scenario())
    assert first.texts == second.texts == ['{"type":"BOARD_UPDATE","n":1}']
    assert len(calls) == 1
