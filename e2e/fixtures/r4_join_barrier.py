"""Disposable ASGI transport fixture. Never imported by the application entry point."""
import asyncio
import json
import os
from pathlib import Path
import time

from app.main import app as product

async def app(scope, receive, send):
    if scope["type"] != "websocket":
        return await product(scope, receive, send)
    directory = Path(os.environ["INKPLOT_R4_FIXTURE_DIR"])
    arm = directory / "arm"

    async def gated(message):
        if message["type"] == "websocket.send" and arm.exists():
            kind = json.loads(message["text"])["type"]
            if arm.read_text() == kind:
                # Same event loop; claim before yielding. Only the next initial
                # frame matches, never another user's regular activity.
                arm.rename(directory / "claimed")
                (directory / "arrived").write_text(kind)
                deadline = time.monotonic() + 10
                while not (directory / "release").exists():
                    if time.monotonic() >= deadline: raise TimeoutError("Barrier not released by test")
                    await asyncio.sleep(.01)
        await send(message)
    await product(scope, receive, gated)
