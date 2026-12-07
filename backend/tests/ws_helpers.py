"""Shared helpers for the ticket-based WebSocket handshake.

The socket URL no longer carries a credential, so every test that opens a
classroom socket must first exchange its token for a ticket and send the AUTH
frame. These helpers keep that boilerplate in one place.

Receiving is bounded. ``WebSocketTestSession.receive_json`` blocks until a
message arrives, so a test waiting for an event the server never sends does not
fail — it hangs, and the whole job dies at the CI timeout with no indication of
which expectation was wrong. Every wait here has a deadline and names what it was
waiting for.
"""

from collections.abc import Iterator
from contextlib import contextmanager
import threading

from fastapi.testclient import TestClient

DEFAULT_RECEIVE_TIMEOUT_SECONDS = 5.0


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def issue_ticket(client: TestClient, token: str) -> str:
    response = client.post("/auth/ws-ticket", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()["ticket"]


@contextmanager
def room_socket(client: TestClient, room_code: str, token: str) -> Iterator:
    """Open a classroom socket and complete the AUTH handshake."""
    ticket = issue_ticket(client, token)
    with client.websocket_connect(f"/ws/rooms/{room_code}") as websocket:
        websocket.send_json({"type": "AUTH", "ticket": ticket})
        yield websocket


def receive_json_within(websocket, timeout: float = DEFAULT_RECEIVE_TIMEOUT_SECONDS) -> dict:
    """One message, or a failure naming the deadline.

    The read happens on a worker thread because the test client's receive has no
    timeout of its own. A thread that never returns is abandoned as a daemon: the
    test has already failed, and the alternative — waiting forever — turns one
    wrong expectation into a dead CI job.
    """
    outcome: dict = {}

    def read() -> None:
        try:
            outcome["message"] = websocket.receive_json()
        except BaseException as error:  # noqa: BLE001 - re-raised on the test thread
            outcome["error"] = error

    worker = threading.Thread(target=read, daemon=True)
    worker.start()
    worker.join(timeout)
    if worker.is_alive():
        raise AssertionError(
            f"no WebSocket message within {timeout:.1f}s; the server did not send "
            "what this test expects"
        )
    if "error" in outcome:
        raise outcome["error"]
    return outcome["message"]


def receive_until_type(
    websocket,
    target_type: str,
    *,
    limit: int = 20,
    timeout: float = DEFAULT_RECEIVE_TIMEOUT_SECONDS,
) -> dict:
    """Read messages until one has ``type == target_type``.

    Bounded in both directions: by ``limit`` messages and by a wall-clock
    deadline, so a server that sends unrelated events forever cannot keep a test
    waiting either.
    """
    seen: list[str] = []
    for _ in range(limit):
        message = receive_json_within(websocket, timeout=timeout)
        kind = message.get("type")
        if kind == target_type:
            return message
        seen.append(str(kind))
    raise AssertionError(
        f"did not receive {target_type!r} within {limit} messages; saw {seen}"
    )
