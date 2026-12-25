"""Bounded async process supervisor. No math evaluation in FastAPI."""
from __future__ import annotations

import asyncio
import json
import signal
import sys

from app.assistance.isolation import MEMORY_BYTES, clean_env, mac_rss, worker_command

WALL_SECONDS=4
MAX_INPUT=32*1024
MAX_OUTPUT=32*1024
MAX_IN_FLIGHT=4  # one child and at most three waiting jobs
POLL_SECONDS=0.05


class QueueFull(Exception):
    pass


async def run_subprocess(command, payload: bytes, *, deadline: float, active):
    """Run a single exact trusted command with deadline, finite pipe and reap."""
    if len(payload)>MAX_INPUT:return {"status":"unsupported","reason":"LIMIT_INPUT"}
    proc=None
    io=None
    try:
        if not active():return {"status":"cancelled"}
        async with asyncio.timeout_at(deadline):
            proc=await asyncio.create_subprocess_exec(
                *command,env=clean_env(),cwd="/",stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL,
                close_fds=True,start_new_session=True,limit=MAX_OUTPUT+1)
            async def transfer():
                assert proc.stdin is not None and proc.stdout is not None
                try:
                    proc.stdin.write(payload)
                    await proc.stdin.drain()
                except (BrokenPipeError,ConnectionResetError):
                    pass
                finally:proc.stdin.close()
                buf=bytearray()
                while chunk:=await proc.stdout.read(min(4096,MAX_OUTPUT+1-len(buf))):
                    buf.extend(chunk)
                    if len(buf)>MAX_OUTPUT:return {"status":"unsupported","reason":"LIMIT_OUTPUT"}
                code=await proc.wait()
                if code in (-signal.SIGXCPU,-signal.SIGKILL):
                    return {"status":"timeout"}
                if code!=0:
                    return {"status":"error"}
                out=json.loads(buf)
                if not isinstance(out,dict):return {"status":"error"}
                if out.get("status") in ("unsupported","unresolved","conflicting_checks","clarification_needed") and set(out)=={"status","reason"} and isinstance(out["reason"],str):
                    return out
                if out.get("status")=="prepared" and set(out)=={"status","prepared"} and isinstance(out["prepared"],dict):
                    return out
                if out.get("status")=="checked" and set(out)=={"status","checked"} and isinstance(out["checked"],dict):
                    return out
                if out.get("status")=="recheck_complete" and set(out)=={"status","version","review"} and isinstance(out["version"],str) and isinstance(out["review"],dict):
                    return out
                if (out.get("status")=="plot_complete" and set(out)=={"status","prepared","proposal","checked_claims"} and
                    isinstance(out["prepared"],dict) and isinstance(out["proposal"],dict) and
                    (out["checked_claims"] is None or isinstance(out["checked_claims"],list))):
                    return out
                return {"status":"error"}
            io=asyncio.create_task(transfer())
            missing_rss=0
            while not io.done():
                if not active():return {"status":"cancelled"}
                if sys.platform=="darwin" and proc.returncode is None:
                    rss=mac_rss(proc.pid)
                    if rss is None:
                        missing_rss+=1
                        if missing_rss>3:return {"status":"error"}
                    else:
                        missing_rss=0
                        if rss>MEMORY_BYTES:return {"status":"unsupported","reason":"LIMIT_MEMORY"}
                await asyncio.wait((io,),timeout=POLL_SECONDS)
            if not active():return {"status":"cancelled"}
            return io.result()
    except TimeoutError:
        return {"status":"timeout"}
    except (OSError,ValueError,RuntimeError,UnicodeError,RecursionError):
        return {"status":"error"}
    finally:
        # Kill only the exact process we spawned, never a name-based match.
        # Child sandbox disallows grandchildren. Reap even on task cancellation.
        if proc is not None and proc.returncode is None:
            try:proc.kill()
            except ProcessLookupError:pass
        if io is not None:
            if not io.done():io.cancel()
            await asyncio.gather(io,return_exceptions=True)
        if proc is not None:
            # The process is terminated; drain only the residual bounded pipe
            # buffer so a paused StreamReader transport cannot delay wait().
            try:
                if proc.stdout is not None:
                    while await proc.stdout.read(4096):
                        pass
            except (OSError,RuntimeError):
                pass
            await proc.wait()


class SymbolicExecutor:
    """Per app lifespan, no background workers while disabled/unrequested."""
    def __init__(self):
        self._slot=asyncio.Lock()
        self._tasks=set()
        self._closed=False

    @property
    def count(self):return len(self._tasks)

    def available(self):return not self._closed and self.count<MAX_IN_FLIGHT

    def submit(self,payload,active,complete):
        if not self.available():raise QueueFull()
        deadline=asyncio.get_running_loop().time()+WALL_SECONDS
        raw=json.dumps(payload,separators=(",",":"),ensure_ascii=True).encode("ascii")
        async def job():
            result={"status":"timeout"}
            try:
                # Waiting consumes the same wall budget as process execution.
                async with asyncio.timeout_at(deadline):
                    while active():
                        try:
                            await asyncio.wait_for(self._slot.acquire(),timeout=POLL_SECONDS)
                            break
                        except TimeoutError:
                            continue
                    else:
                        return
                    try:
                        if not active():return
                        result=await run_subprocess(worker_command(),raw,deadline=deadline,active=active)
                    finally:
                        self._slot.release()
            except TimeoutError:
                pass
            except Exception:
                result={"status":"error"}
            if active():
                await complete(result)
        task=asyncio.create_task(job())
        self._tasks.add(task)
        def done(t):
            self._tasks.discard(t)
            if not t.cancelled():
                # Do not report raw errors (possibly private text) to logs.
                t.exception()
        task.add_done_callback(done)

    async def close(self):
        self._closed=True
        for task in tuple(self._tasks):task.cancel()
        await asyncio.gather(*self._tasks,return_exceptions=True)
        self._tasks.clear()
