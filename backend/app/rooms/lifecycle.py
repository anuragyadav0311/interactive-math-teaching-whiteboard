"""Room lifecycle states and the server-side mutation boundary.

A room moves ``ACTIVE -> ENDING -> ENDED``. ``ENDING`` exists because ending a
session is not one atomic client action: the host freezes the room, settles
pending saves/uploads, persists the final board and only then closes it. During
``ENDING`` every mutation surface (lesson writes, file uploads, WebSocket frames
that change room state) refuses new work, while reads stay available so the host
can reconcile and retry. ``ENDED`` is terminal.

``Room.active`` stays and keeps its historical meaning, "not ENDED"; a row whose
two fields disagree (``active=False``) is treated as ``ENDED``.
"""

from fastapi import HTTPException, status as http_status

ACTIVE = "ACTIVE"
ENDING = "ENDING"
ENDED = "ENDED"


def room_status(room) -> str:
    value = getattr(room, "status", None) or ACTIVE
    if value == ACTIVE and not room.active:
        return ENDED
    return value


def room_is_writable(room) -> bool:
    return bool(room.active) and room_status(room) == ACTIVE


def lifecycle_error(room) -> HTTPException | None:
    state = room_status(room)
    if state == ACTIVE:
        return None
    if state == ENDING:
        return HTTPException(
            status_code=http_status.HTTP_409_CONFLICT,
            detail={"code": "ROOM_ENDING", "message": "This session is ending."},
        )
    return HTTPException(
        status_code=http_status.HTTP_409_CONFLICT,
        detail={"code": "ROOM_ENDED", "message": "This session has ended."},
    )


def require_room_writable(room) -> None:
    """Refuse a mutation when the room is ending or ended."""
    error = lifecycle_error(room)
    if error is not None:
        raise error
