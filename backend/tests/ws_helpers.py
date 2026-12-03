"""Shared helpers for the ticket-based WebSocket handshake.

The socket URL no longer carries a credential, so every test that opens a
classroom socket must first exchange its token for a ticket and send the AUTH
frame. These helpers keep that boilerplate in one place.
"""

from collections.abc import Iterator
from contextlib import contextmanager

from fastapi.testclient import TestClient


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
