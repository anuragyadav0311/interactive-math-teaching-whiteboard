"""Deterministic scheduling and life-cycle contracts on disposable socket doubles."""
import asyncio
import json
import time

import pytest

from app.core import limits
from app.websocket.manager import RoomConnectionManager


class Socket:
    def __init__(self, *holds):
        self.seen = []
        self.closed = []
        self.entered = {key: asyncio.Event() for key in holds}
        self.release = {key: asyncio.Event() for key in holds}

    async def send_text(self, raw):
        msg = json.loads(raw)
        name = msg["type"]
        if name in self.entered:
            self.entered[name].set()
            await self.release[name].wait()
        self.seen.append(msg)

    async def send_json(self, msg):
        await self.send_text(json.dumps(msg))

    async def close(self, code=1000, reason=""):
        self.closed.append(code)


def started(manager, socket, user="viewer", seed=0):
    entry, reason = manager.reserve_join("room", user, socket)
    assert entry is not None and reason is None
    task = asyncio.create_task(manager.finish_join("room", socket, entry, (
        {"type": "snapshot", "version": seed}, {"type": "hands"})))
    return entry, task


def test_fifo_while_draining_does_not_delay_an_active_peer():
    async def scenario():
        manager = RoomConnectionManager()
        fast = Socket()
        await manager.connect("room", "host", fast)
        slow = Socket("snapshot", "first")
        _, task = started(manager, slow)
        await asyncio.wait_for(slow.entered["snapshot"].wait(), 1)
        assert manager.get_online_user_ids("room") == ["host"]
        began = time.monotonic()
        for kind in ("first", "second"):
            await manager.broadcast_to_room("room", {"type": kind})
        assert [m["type"] for m in fast.seen] == ["first", "second"]
        assert time.monotonic() - began < .25
        slow.release["snapshot"].set()
        await asyncio.wait_for(slow.entered["first"].wait(), 1)
        await manager.broadcast_to_room("room", {"type": "third"})
        assert fast.seen[-1]["type"] == "third"
        slow.release["first"].set()
        assert await asyncio.wait_for(task, 1)
        assert [m["type"] for m in slow.seen] == ["snapshot", "hands", "first", "second", "third"]
        assert manager.room_socket_count("room") == 2
        assert manager.disconnect("room", "viewer", slow)
        assert manager.disconnect("room", "host", fast)
        assert not manager._send_locks and not manager._joining
    asyncio.run(scenario())


@pytest.mark.parametrize("case", ["frame-overflow", "byte-overflow", "timeout", "cancel", "end", "remove", "revoke"])
def test_abandoned_handshake_cleans_up_and_allows_fresh_subscription(case):
    async def scenario():
        manager = RoomConnectionManager(join_max_frames=1, join_max_bytes=128,
                                        join_timeout=.035 if case=="timeout" else 2, close_timeout=.1)
        ws = Socket("snapshot")
        entry, task = started(manager, ws)
        await asyncio.wait_for(ws.entered["snapshot"].wait(), 1)
        if case=="frame-overflow":
            for i in range(2): await manager.broadcast_to_room("room", {"type": "regular", "n": i})
        elif case=="byte-overflow":
            await manager.broadcast_to_room("room", {"type": "regular", "value": "x"*128})
        elif case=="cancel": task.cancel()
        elif case=="end":
            manager.mark_room_closed("room", "ENDING")
            await manager.close_room("room", {"type": "MEETING_ENDED"})
        elif case=="remove":
            await manager.remove_user_connections("room", "viewer", {"type": "MEMBER_REMOVED"})
        elif case=="revoke":
            assert await manager.revoke_user_sessions("viewer")==1
        if case=="cancel":
            with pytest.raises(asyncio.CancelledError): await task
        else:
            assert not await asyncio.wait_for(task, 1)
        assert manager.room_socket_count("room")==0
        assert manager.account_socket_count("room", "viewer")==0
        assert not manager.get_online_user_ids("room") and not manager._joining
        assert not manager._send_locks and not entry.frames and entry.bytes==0
        if case in ("timeout","byte-overflow","frame-overflow"):assert ws.closed==[1013]
        if case=="end":assert ws.closed==[1000] and ws.seen==[{"type":"MEETING_ENDED"}]
        if case in ("remove","revoke"):assert ws.closed==[1008]
        # A new authorized route after an interrupted session starts at the latest version,
        # not the abandoned FIFO. Closed/removed sessions instead stop at admission/authorization.
        if case not in ("end","remove","revoke"):
            fresh = Socket(); _, again = started(manager, fresh, seed=7)
            assert await again
            assert fresh.seen==[{"type":"snapshot","version":7},{"type":"hands"}]
            assert manager.room_socket_count("room")==1
            manager.disconnect("room", "viewer", fresh)
    asyncio.run(scenario())


def test_capacity_counts_waiting_admitted_and_joining_once_and_deduplicates_presence(monkeypatch):
    monkeypatch.setattr(limits, "ROOM_MAX_SOCKETS_PER_ACCOUNT", 4)
    monkeypatch.setattr(limits, "ROOM_MAX_ROOM_SOCKETS", 5)
    async def scenario():
        m = RoomConnectionManager()
        tabs = [Socket() for _ in range(4)]
        await m.connect("room","same",tabs[0])
        await m.connect_waiting("room","same",tabs[1])
        entry, reason=m.reserve_join("room","same",tabs[2])
        assert not reason
        last, reason=m.reserve_join("room","same",tabs[3])
        assert not reason and m.account_socket_count("room","same")==4
        assert "this account" in m.reserve_join("room","same",Socket())[1]
        other=Socket()
        extra, reason=m.reserve_join("room","other",other)
        assert not reason and m.room_socket_count("room")==5
        assert "capacity" in m.reserve_join("room","third",Socket())[1]
        assert await m.finish_join("room",tabs[2],entry,({"type":"snapshot"},{"type":"hands"}))
        assert m.account_socket_count("room","same")==4 and m.get_online_user_ids("room")==["same"]
        m.abort_join("room",tabs[3],last);m.abort_join("room",other,extra)
        assert not m.disconnect("room","same",tabs[0])
        assert m.get_online_user_ids("room")==["same"]
        assert m.disconnect("room","same",tabs[2])
        assert m.disconnect_waiting("room","same",tabs[1])
        assert m.room_socket_count("room")==0 and not m._joining
    asyncio.run(scenario())
