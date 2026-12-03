"""Guards on the room connection manager's outbound API surface.

`send_to_admitted_user` was a per-user unicast helper left over from the media
feature: it had no call sites anywhere in the application or tests, so it was
removed rather than kept as speculative API. This test pins the supported
outbound paths so the dead helper is not quietly reintroduced.
"""

from app.websocket.manager import RoomConnectionManager


def test_per_user_send_helper_is_not_reintroduced() -> None:
    assert not hasattr(RoomConnectionManager, "send_to_admitted_user")


def test_supported_outbound_paths_still_exist() -> None:
    """The removal above must not have taken a live path with it."""
    for name in (
        "broadcast_to_room",
        "send_to_waiting_user",
        "remove_user_connections",
        "close_room",
    ):
        assert callable(getattr(RoomConnectionManager, name)), name
