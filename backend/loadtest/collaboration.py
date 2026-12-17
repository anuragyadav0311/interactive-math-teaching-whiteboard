"""Bounded collaboration load test against an isolated application instance.

    python -m loadtest.collaboration --participants 15 --duration 20

What it measures is the thing the product actually does: N participants in one
room, each sending board updates and cursor moves at a fixed rate, every message
carrying the sender's send time so each receiver can report end-to-end broadcast
latency. It is not a GPU benchmark and says nothing about rendering — synthetic
clients have no canvas.

Safety, because a load test that damages something is worse than no load test:

* It refuses to run unless ``--allow`` is passed, and it refuses outright if
  ``--base-url`` points anywhere that is not loopback.
* By default it starts its own disposable PostgreSQL database
  (``loadtest_<hex>``) and its own uvicorn process, and drops both afterwards.
  Nothing it touches is shared with development or production.

The numbers it prints are reproducible: same participants, same duration, same
machine, and the scenario is deterministic in its pacing.
"""

from __future__ import annotations

import argparse
import asyncio
from collections import Counter
import re
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import time
from uuid import uuid4

import httpx
import websockets

BACKEND_DIR = Path(__file__).resolve().parents[1]
PASSWORD = "LoadTest!23"


def _percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, int(round(fraction * (len(ordered) - 1)))))
    return ordered[index]


_SENT_AT_PATTERN = re.compile(r'"sentAt":([0-9]+(?:\.[0-9]+)?)')


def _message_kind(raw: str) -> str:
    """Read the server's compact envelope type without decoding a whole scene."""
    if raw.startswith('{"type":"'):
        end = raw.find('"', 9)
        if end > 9:
            return raw[9:end]
    return str(json.loads(raw).get("type", "?"))


def _newest_sent_at_text(raw: str) -> float | None:
    """Newest correlation stamp in the raw frame, avoiding full scene decoding.

    Fan-out broadcasts carry every element's stamp; parsing the whole elements
    array in the load generator saturates its event loop at 50 participants.
    """
    newest: float | None = None
    for match in _SENT_AT_PATTERN.finditer(raw):
        value = float(match.group(1))
        if newest is None or value > newest:
            newest = value
    return newest


def _missing_element_ids(expected: set[str], snapshot: dict) -> list[str]:
    present = {
        element.get("id")
        for element in (snapshot.get("payload") or {}).get("elements") or []
        if isinstance(element, dict)
    }
    return [element_id for element_id in sorted(expected) if element_id not in present]


def _free_port() -> int:
    import socket

    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _rss_megabytes(pid: int) -> float | None:
    """Resident memory of the server process, or None when it cannot be read.

    Linux reads ``/proc``. macOS needs ``ps``, which some sandboxes refuse; that
    is reported as "not measured" rather than as zero, because a zero would look
    like a server using no memory.
    """
    try:
        if sys.platform == "darwin":
            result = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)],
                                    capture_output=True, text=True, timeout=10)
            if result.returncode != 0 or not result.stdout.strip():
                return None
            return int(result.stdout.strip()) / 1024
        with open(f"/proc/{pid}/status") as handle:
            for line in handle:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return None


class Instance:
    """A disposable API process plus the database it owns."""

    def __init__(self, *, database_url: str | None, reuse: bool) -> None:
        self.database_url = database_url
        self.reuse = reuse
        self.database_name: str | None = None
        self.process: subprocess.Popen[bytes] | None = None
        self.port = _free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.ws_url = f"ws://127.0.0.1:{self.port}"

    def __enter__(self) -> "Instance":
        if not self.reuse:
            self._create_database()
            env = {
                **os.environ,
                "DATABASE_URL": self.database_url or "",
                "JWT_SECRET_KEY": uuid4().hex + uuid4().hex,
                "APP_ENV": "development",
                "DB_AUTO_MIGRATE": "true",
                "REGISTER_ATTEMPTS_PER_WINDOW": os.getenv(
                    "LOADTEST_REGISTER_ATTEMPTS", "1000"),
                "DB_POOL_SIZE": os.getenv("LOADTEST_POOL_SIZE", "10"),
                "DB_MAX_OVERFLOW": os.getenv("LOADTEST_MAX_OVERFLOW", "10"),
            }
            self.process = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "app.main:app",
                 "--host", "127.0.0.1", "--port", str(self.port), "--log-level", "warning"],
                cwd=BACKEND_DIR, env=env,
            )
            self._wait_for_health()
        return self

    def __exit__(self, *_: object) -> None:
        if self.process is not None:
            self.process.terminate()
            try:
                self.process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.process.kill()
        if self.database_name:
            subprocess.run(["dropdb", "--if-exists", self.database_name],
                           capture_output=True, timeout=30)

    def _create_database(self) -> None:
        from sqlalchemy.engine import make_url

        name = f"loadtest_{uuid4().hex[:10]}"
        template = os.getenv(
            "LOADTEST_DATABASE_TEMPLATE",
            "postgresql+psycopg://mathclass_ci:local-ci-only@127.0.0.1:5432/{db}",
        ).format(db=name)
        owner = make_url(template).username
        # The owner matters: `createdb` as the shell user produces a database the
        # application's role cannot create tables in, and the failure looks like a
        # migration error rather than a permission one.
        created = subprocess.run(
            ["createdb", "--owner", owner or "", name],
            capture_output=True, text=True, timeout=30,
        )
        if created.returncode != 0:
            raise SystemExit(
                "Could not create a disposable database. The load test refuses to run "
                f"against anything else. createdb said: {created.stderr.strip()}"
            )
        self.database_name = name
        self.database_url = template

    def _wait_for_health(self) -> None:
        deadline = time.time() + 60
        while time.time() < deadline:
            try:
                if httpx.get(f"{self.base_url}/health", timeout=1).status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.2)
        raise SystemExit("the API did not become healthy within 60 seconds")


async def _register(client: httpx.AsyncClient, base_url: str, index: int) -> dict:
    response = await client.post(f"{base_url}/auth/register", json={
        "name": f"Load {index}", "email": f"load{index}@example.com", "password": PASSWORD,
    })
    response.raise_for_status()
    return response.json()


async def _ticket(client: httpx.AsyncClient, base_url: str, token: str) -> str:
    response = await client.post(f"{base_url}/auth/ws-ticket", headers={"Authorization": f"Bearer {token}"})
    response.raise_for_status()
    return response.json()["ticket"]


async def _participant(
    index: int,
    *,
    base_url: str,
    ws_url: str,
    room_code: str,
    token: str,
    tickets: list[str],
    duration: float,
    rate: float,
    latencies: list[float],
    errors: Counter,
    received: Counter,
    connected: asyncio.Event,
    reconnects: int,
    recovery_times: list[float],
    board_state: dict,
) -> None:
    """One synthetic participant: connect, then send on a fixed cadence.

    With `reconnects` > 0 the participant drops and re-establishes its socket
    mid-run like a flaky client would, and the time from the drop to the next
    authoritative BOARD_SNAPSHOT is recorded as reconnection recovery.
    """
    url = f"{ws_url}/ws/rooms/{room_code}"
    cycles = reconnects + 1
    reconnect_started: float | None = None
    try:
        for cycle in range(cycles):
            async with websockets.connect(url, open_timeout=15, max_queue=None) as socket:
                await socket.send(json.dumps({"type": "AUTH", "ticket": tickets.pop()}))
                first = json.loads(await asyncio.wait_for(socket.recv(), timeout=15))
                if first.get("type") != "BOARD_SNAPSHOT":
                    errors[f"handshake:{first.get('type')}"] += 1
                    return
                if reconnect_started is not None:
                    recovery_times.append(time.perf_counter() - reconnect_started)
                connected.set()

                stop = time.perf_counter() + duration / cycles
                interval = 1.0 / rate
                mine = board_state.setdefault((room_code, index), [])
                last_acked = {"id": None}

                def _note_own_ack(raw_frame: str) -> None:
                    if mine and f'"{mine[-1]["id"]}"' in raw_frame:
                        last_acked["id"] = mine[-1]["id"]

                async def _await_final_ack(timeout: float) -> bool:
                    deadline = time.perf_counter() + timeout
                    while mine:
                        final_id = mine[-1]["id"]
                        if last_acked["id"] == final_id:
                            return True
                        if time.perf_counter() >= deadline:
                            return False
                        await asyncio.sleep(0.05)
                    return True

                sender = asyncio.create_task(
                    _send_loop(socket, index, stop, interval, errors, room_code, board_state)
                )
                dropped = False
                try:
                    while time.perf_counter() < stop:
                        try:
                            raw = await asyncio.wait_for(socket.recv(), timeout=stop - time.perf_counter() + 1)
                        except asyncio.TimeoutError:
                            break
                        if isinstance(raw, bytes):
                            raw = raw.decode()
                        _note_own_ack(raw)
                        kind = _message_kind(raw)
                        received[kind] += 1
                        if kind == "ERROR":
                            message = json.loads(raw)
                            code = (message.get("payload") or {}).get("code", "?")
                            errors[f"server:{code}"] += 1
                        # The correlation stamp rides inside the element, because the
                        # server forwards `elements` verbatim and rebuilds the rest of
                        # the envelope. A stamp in the envelope would be dropped and
                        # every latency would read as zero.
                        if kind in {"BOARD_UPDATE", "BOARD_ACK"}:
                            newest_sent_at = _newest_sent_at_text(raw)
                            if newest_sent_at is not None:
                                latencies.append((time.perf_counter() - newest_sent_at) * 1000)
                    if cycle < cycles - 1:
                        dropped = True
                finally:
                    # Let the final tick finish AND wait for its authoritative
                    # acknowledgement while consuming broadcasts. Closing before
                    # the server drains would discard frames still queued in the
                    # socket under heavy fan-out backpressure.
                    async def _discard_incoming() -> None:
                        try:
                            while True:
                                raw_frame = await socket.recv()
                                if isinstance(raw_frame, bytes):
                                    raw_frame = raw_frame.decode()
                                _note_own_ack(raw_frame)
                        except Exception:  # noqa: BLE001
                            return

                    drainer = asyncio.create_task(_discard_incoming())
                    sender_ok = True
                    try:
                        await asyncio.wait_for(asyncio.shield(sender), timeout=20.0)
                    except asyncio.TimeoutError:
                        sender_ok = False
                        errors["sendDrainTimeout"] += 1
                        sender.cancel()
                        await asyncio.gather(sender, return_exceptions=True)
                    except Exception as error:  # noqa: BLE001
                        sender_ok = False
                        errors[type(error).__name__] += 1
                    if sender_ok and mine:
                        if not await _await_final_ack(timeout=20.0):
                            errors["finalAckTimeout"] += 1
                    drainer.cancel()
                    await asyncio.gather(drainer, return_exceptions=True)
            if dropped:
                # Simulated flake: the socket closed on us mid-session.
                reconnect_started = time.perf_counter()
                await asyncio.sleep(0.3)
    except Exception as error:  # noqa: BLE001 - a load client reports, never raises
        errors[f"{type(error).__name__}: {str(error)[:70]}"] += 1


async def _send_loop(
    socket, index: int, stop: float, interval: float, errors: Counter,
    room_code: str, board_state: dict,
) -> None:
    """Send full-scene updates like a real client.

    Legacy BOARD_UPDATE frames merge element-by-element into the authoritative
    board instead of replacing it. Each participant still accumulates its own
    elements into a per-room scene and resends the whole array, matching older
    clients and exercising the merge path on every change.
    """
    key = (room_code, index)
    mine = board_state.setdefault(key, [])
    sequence = len(mine)
    while time.perf_counter() < stop:
        sequence += 1
        # Every mark keeps its creation stamp so replayed scene elements match
        # the authoritative copy byte-for-byte; stale echo conflicts otherwise
        # flood ACKs and trigger needless canonical comparisons at scale. The
        # newest stamp in a broadcast belongs to the write that triggered it.
        new_element = {
            "id": f"{room_code}-e{index}-{sequence}", "type": "rectangle",
            "x": sequence, "y": index, "width": 10, "height": 10,
            "version": 1, "versionNonce": sequence,
            "sentAt": time.perf_counter(),
        }
        mine.append(new_element)
        merged = [
            element for peer in board_state.values() for element in peer
            if element["id"] not in {m["id"] for m in mine}
        ] + mine
        try:
            await socket.send(json.dumps({
                "type": "BOARD_UPDATE",
                "payload": {"elements": merged},
            }))
            await socket.send(json.dumps({
                "type": "CURSOR_MOVE",
                "payload": {"x": sequence, "y": index},
            }))
        except Exception as error:  # noqa: BLE001
            errors[type(error).__name__] += 1
            return
        await asyncio.sleep(interval)


async def _run(args: argparse.Namespace, instance: Instance) -> dict:
    latencies: list[float] = []
    errors: Counter = Counter()
    received: Counter = Counter()
    started = time.perf_counter()

    async with httpx.AsyncClient(timeout=30) as client:
        accounts = [await _register(client, instance.base_url, i) for i in range(args.participants)]
        host = accounts[0]
        rooms = []
        for _ in range(args.rooms):
            room = (await client.post(
                f"{instance.base_url}/rooms",
                json={"name": "Load room", "subject": "Mathematics"},
                headers={"Authorization": f"Bearer {host['access_token']}"},
            )).json()
            for account in accounts[1:]:
                invitation = (await client.post(
                    f"{instance.base_url}/rooms/{room['id']}/invitations",
                    json={}, headers={"Authorization": f"Bearer {host['access_token']}"},
                )).json()
                await client.post(f"{instance.base_url}/rooms/join",
                                  json={"token": invitation["token"]},
                                  headers={"Authorization": f"Bearer {account['access_token']}"})
                await client.post(
                    f"{instance.base_url}/rooms/{room['id']}/members/{account['user']['id']}/admit",
                    json={}, headers={"Authorization": f"Bearer {host['access_token']}"},
                )
                # Admission grants the laser, not the pen: without this every
                # participant's board update is refused, correctly, and the run
                # measures rejections instead of collaboration.
                await client.patch(
                    f"{instance.base_url}/rooms/{room['id']}/members/{account['user']['id']}/permissions",
                    json={"can_write": True},
                    headers={"Authorization": f"Bearer {host['access_token']}"},
                )
            rooms.append(room)
        # WS tickets are single-use: every reconnect cycle needs its own.
        tickets = [
            [await _ticket(client, instance.base_url, a["access_token"])
             for _ in range(args.reconnects + 1)]
            for a in accounts
        ]

        connected = asyncio.Event()
        board_state: dict = {}
        recovery_times: list[float] = []
        tasks = [
            _participant(
                index, base_url=instance.base_url, ws_url=instance.ws_url,
                room_code=rooms[index % args.rooms]["room_code"],
                token=accounts[index]["access_token"],
                tickets=tickets[index], duration=args.duration, rate=args.rate,
                latencies=latencies, errors=errors, received=received, connected=connected,
                reconnects=args.reconnects, recovery_times=recovery_times, board_state=board_state,
            )
            for index in range(args.participants)
        ]
        memory_samples: list[float] = []
        watcher = asyncio.create_task(_sample_memory(instance, memory_samples, args.duration))
        await asyncio.gather(*tasks)
        watcher.cancel()

        # Authoritative convergence: join each room with a fresh client and
        # require the BOARD_SNAPSHOT to contain every participant's final write.
        # Final frames can still be queued behind broadcast fan-out when the
        # sender tasks finish, so poll BOARD_REQUEST for a bounded settle window
        # before declaring a mark missing.
        convergence = {
            "roomsChecked": 0,
            "expectedMarks": 0,
            "missingElements": [],
            "settleWaitMs": 0.0,
        }
        for room in rooms:
            code = room["room_code"]
            expected = {
                element["id"]
                for (room_code, _), mine in board_state.items() if room_code == code
                for element in mine
            }
            if not expected:
                continue
            probe_started = time.perf_counter()
            socket_url = f"{instance.ws_url}/ws/rooms/{code}"
            probe_ticket = await _ticket(client, instance.base_url, host["access_token"])
            async with websockets.connect(socket_url, open_timeout=15, max_queue=None) as socket:
                await socket.send(json.dumps({"type": "AUTH", "ticket": probe_ticket}))
                snapshot = json.loads(await asyncio.wait_for(socket.recv(), timeout=15))
                if snapshot.get("type") != "BOARD_SNAPSHOT":
                    errors["convergenceHandshake"] += 1
                    continue
                deadline = probe_started + 20.0
                while _missing_element_ids(expected, snapshot) and time.perf_counter() < deadline:
                    await asyncio.sleep(0.2)
                    await socket.send(json.dumps({"type": "BOARD_REQUEST", "payload": {}}))
                    while True:
                        raw_reply = await asyncio.wait_for(socket.recv(), timeout=15)
                        if isinstance(raw_reply, bytes):
                            raw_reply = raw_reply.decode()
                        if _message_kind(raw_reply) == "BOARD_SNAPSHOT":
                            snapshot = json.loads(raw_reply)
                            break
            convergence["settleWaitMs"] = max(
                convergence["settleWaitMs"],
                (time.perf_counter() - probe_started) * 1000,
            )
            convergence["roomsChecked"] += 1
            convergence["expectedMarks"] += len(expected)
            convergence["missingElements"].extend(
                _missing_element_ids(expected, snapshot)
            )

    elapsed = time.perf_counter() - started
    sent = args.participants * args.rate * args.duration
    return {
        "participants": args.participants,
        "rooms": args.rooms,
        "reconnectsPerClient": args.reconnects,
        "durationSeconds": round(elapsed, 2),
        "connectionSuccessRate": round(
            (args.participants - sum(v for k, v in errors.items() if k.startswith("handshake")))
            / args.participants, 3),
        "messagesPerSecondPerClient": args.rate,
        "broadcastSamples": len(latencies),
        "latencyMs": {
            "p50": round(_percentile(latencies, 0.50), 1),
            "p95": round(_percentile(latencies, 0.95), 1),
            "p99": round(_percentile(latencies, 0.99), 1),
            "max": round(max(latencies), 1) if latencies else 0.0,
        },
        "reconnectRecoveryMs": {
            "samples": len(recovery_times),
            "p50": round(_percentile(recovery_times, 0.50), 1) if recovery_times else None,
            "max": round(max(recovery_times) * 1000, 1) if recovery_times else None,
        } if recovery_times else None,
        "convergence": {
            "roomsChecked": convergence["roomsChecked"],
            "expectedMarks": convergence["expectedMarks"],
            "missing": len(convergence["missingElements"]),
            "missingElementIds": convergence["missingElements"][:5],
            "settleWaitMs": convergence["settleWaitMs"],
        },
        "errors": dict(errors),
        "receivedByType": dict(received),
        "serverRssMb": {
            "start": round(memory_samples[0], 1) if memory_samples else None,
            "end": round(memory_samples[-1], 1) if memory_samples else None,
            "peak": round(max(memory_samples), 1) if memory_samples else None,
            "note": None if memory_samples else "process memory not readable in this environment",
        },
        "intendedSends": sent,
    }


async def _sample_memory(instance: Instance, samples: list[float], duration: float) -> None:
    end = time.perf_counter() + duration + 5
    while time.perf_counter() < end:
        if instance.process is not None:
            value = _rss_megabytes(instance.process.pid)
            if value is not None:
                samples.append(value)
        await asyncio.sleep(0.5)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m loadtest.collaboration")
    parser.add_argument("--participants", type=int, default=15)
    parser.add_argument("--rooms", type=int, default=1, help="concurrent rooms; participants are spread across them")
    parser.add_argument("--reconnects", type=int, default=0, help="controlled drop/reconnect cycles per client")
    parser.add_argument("--duration", type=float, default=20.0)
    parser.add_argument("--rate", type=float, default=2.0, help="messages per second per client")
    parser.add_argument("--base-url", help="Reuse a running instance instead of starting one")
    parser.add_argument("--allow", action="store_true", help="Required: acknowledges what this does")
    parser.add_argument("--json", action="store_true", help="Print one JSON object")
    args = parser.parse_args(argv)

    if not args.allow:
        print("Refusing to run without --allow. This creates accounts and a room, and "
              "drives real traffic against an isolated instance.")
        return 2
    if args.base_url and not args.base_url.startswith(("http://127.0.0.1", "http://localhost")):
        print("Refusing to run against anything that is not loopback.")
        return 2
    if args.participants < 2 or args.participants > 200:
        print("Participants must be between 2 and 200; this is a bounded test, not a stress test.")
        return 2

    if args.base_url:
        instance = Instance(database_url=None, reuse=True)
        instance.base_url = args.base_url
        instance.ws_url = args.base_url.replace("http://", "ws://")
    else:
        instance = Instance(database_url=None, reuse=False)

    with instance:
        result = asyncio.run(_run(args, instance))

    if args.json:
        print(json.dumps(result, indent=2))
    else:
        print(f"participants      {result['participants']}")
        print(f"connection ok     {result['connectionSuccessRate'] * 100:.0f}%")
        print(f"broadcast latency p50 {result['latencyMs']['p50']} ms · "
              f"p95 {result['latencyMs']['p95']} ms · p99 {result['latencyMs']['p99']} ms")
        print(f"server RSS        {result['serverRssMb']['start']} → "
              f"{result['serverRssMb']['end']} MB (peak {result['serverRssMb']['peak']})")
        print(f"errors            {result['errors'] or 'none'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
