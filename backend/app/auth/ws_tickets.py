"""Short-lived, single-use tickets for WebSocket authentication.

A long-lived JWT must never travel in a WebSocket URL: request lines end up in
access logs, proxy logs, and browser tooling. Instead the client exchanges its
bearer token for an opaque ticket over authenticated HTTP, then presents that
ticket in the first frame of the socket, where it is not part of the URL.

Tickets are:

* **opaque** - random, carrying no user data a client could tamper with;
* **short-lived** - a few seconds is enough for one connect attempt;
* **single-use** - consumed on first presentation, so a replay fails;
* **session-bound** - they record the user's ``token_version`` at issue time, so
  signing out invalidates tickets that were already handed out.
"""

from dataclasses import dataclass
import secrets
import threading
import time

# One connect attempt. Long enough to survive a slow round trip, short enough
# that a leaked ticket is worthless by the time anyone could reuse it.
TICKET_TTL_SECONDS = 60

# Bound memory if a client requests tickets without ever connecting.
_MAX_OUTSTANDING_TICKETS = 10_000


@dataclass(frozen=True)
class TicketGrant:
    user_id: str
    token_version: int
    expires_at: float
    session_expires_at: float


class TicketStore:
    """In-process ticket store.

    Tickets live for seconds and are only meaningful to the process that issued
    them, so they are intentionally not persisted. (This is the same
    single-process constraint documented for room state.)
    """

    def __init__(self) -> None:
        self._tickets: dict[str, TicketGrant] = {}
        self._lock = threading.Lock()

    def issue(
        self, user_id: str, token_version: int, session_expires_at: float
    ) -> tuple[str, int]:
        ticket = secrets.token_urlsafe(32)
        now = time.monotonic()
        grant = TicketGrant(
            user_id=user_id,
            token_version=token_version,
            expires_at=now + TICKET_TTL_SECONDS,
            session_expires_at=session_expires_at,
        )
        with self._lock:
            self._prune_locked(now)
            if len(self._tickets) >= _MAX_OUTSTANDING_TICKETS:
                raise TicketCapacityError(
                    "Too many outstanding WebSocket tickets; try again shortly."
                )
            self._tickets[ticket] = grant
        return ticket, TICKET_TTL_SECONDS

    def consume(self, ticket: str) -> TicketGrant | None:
        """Redeem a ticket exactly once. Returns None if unknown, used, or expired."""
        now = time.monotonic()
        with self._lock:
            # pop() makes redemption atomic, so two concurrent handshakes cannot
            # both succeed with the same ticket.
            grant = self._tickets.pop(ticket, None)
            self._prune_locked(now)
        if grant is None or grant.expires_at <= now:
            return None
        return grant

    def clear(self) -> None:
        with self._lock:
            self._tickets.clear()

    def _prune_locked(self, now: float) -> None:
        for stale in [t for t, g in self._tickets.items() if g.expires_at <= now]:
            self._tickets.pop(stale, None)


class TicketCapacityError(RuntimeError):
    """Raised when too many tickets are outstanding."""


ticket_store = TicketStore()
