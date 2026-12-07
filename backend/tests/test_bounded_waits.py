"""A wait that never ends is not a test, it is a stuck job.

`receive_json` blocks until a message arrives. Every test that waits for an event
the server will not send used to hang until the CI job's eight-minute wrapper
killed it, and the log said nothing about which expectation was wrong. These
tests pin the replacement: bounded, and explicit about what it was waiting for.
"""

from __future__ import annotations

import threading
import time

from fastapi.testclient import TestClient
import pytest

from api_helpers import create_room, register_account
from ws_helpers import receive_json_within, receive_until_type, room_socket


def _room(client: TestClient) -> tuple[dict, dict]:
    account = register_account(client, name="Bounded", email="bounded@example.com")
    room = create_room(client, account["access_token"], name="Bounded room")
    return account, room


def test_a_missing_message_fails_within_the_deadline(client: TestClient) -> None:
    account, room = _room(client)
    with room_socket(client, room["room_code"], account["access_token"]) as socket:
        receive_until_type(socket, "BOARD_SNAPSHOT", timeout=2.0)

        started = time.perf_counter()
        with pytest.raises(AssertionError) as error:
            receive_until_type(socket, "NEVER_SENT", limit=1, timeout=0.3)
        elapsed = time.perf_counter() - started

    assert elapsed < 3.0, f"the wait took {elapsed:.1f}s, so it is not bounded"
    assert "NEVER_SENT" in str(error.value)


def test_the_failure_names_what_was_actually_seen(client: TestClient) -> None:
    """A bound is only useful if the message says which expectation failed."""
    account, room = _room(client)
    with room_socket(client, room["room_code"], account["access_token"]) as socket:
        with pytest.raises(AssertionError) as error:
            receive_until_type(socket, "EXPECTED_EVENT", limit=2, timeout=2.0)

    message = str(error.value)
    assert "EXPECTED_EVENT" in message
    assert "BOARD_SNAPSHOT" in message, "the message should report what arrived instead"


class _SilentSocket:
    """A socket that never answers — the case a real server produces by omission."""

    def receive_json(self) -> dict:  # pragma: no cover - never returns
        threading.Event().wait()
        return {}


def test_a_single_receive_is_bounded_too() -> None:
    started = time.perf_counter()
    with pytest.raises(AssertionError):
        receive_json_within(_SilentSocket(), timeout=0.2)
    assert time.perf_counter() - started < 2.0


def test_no_test_module_reimplements_an_unbounded_receive() -> None:
    """The ten copies are gone; a new one would reintroduce the hang."""
    from pathlib import Path

    offenders = [
        path.name
        for path in Path(__file__).resolve().parent.glob("test_*.py")
        for line in path.read_text().splitlines()
        if line.startswith("def _receive_until_type")
    ]
    assert offenders == [], f"local receive helpers in: {offenders}"
