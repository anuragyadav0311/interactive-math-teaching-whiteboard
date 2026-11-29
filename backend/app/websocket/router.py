from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status
import jwt
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.security import decode_access_token
from app.database.models import Room, RoomMember, User
from app.database.session import get_db
from app.permissions.service import can_member_write, get_room_member
from app.websocket.manager import room_manager

router = APIRouter(tags=["websocket"])


@contextmanager
def _open_db(websocket: WebSocket) -> Generator[Session, None, None]:
    provider = websocket.app.dependency_overrides.get(get_db, get_db)
    gen = provider()
    db = next(gen)
    try:
        yield db
    finally:
        try:
            next(gen)
        except StopIteration:
            pass


def _authenticate_ws_user(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        user_id = payload.get("sub")
        if not isinstance(user_id, str):
            return None
    except jwt.PyJWTError:
        return None
    return db.get(User, user_id)


def _find_ws_room(db: Session, room_identifier: str) -> Room | None:
    normalized = room_identifier.strip().upper()
    return db.scalar(
        select(Room).where(
            or_(
                Room.id == room_identifier.strip(),
                Room.room_code == normalized,
            )
        )
    )


def _check_member_in_fresh_session(
    websocket: WebSocket,
    room_id: str,
    user_id: str,
) -> RoomMember | None:
    with _open_db(websocket) as db:
        return get_room_member(db, room_id, user_id)


@router.websocket("/ws/rooms/{room_id}")
async def room_websocket(
    websocket: WebSocket,
    room_id: str,
    token: str | None = Query(default=None),
) -> None:
    with _open_db(websocket) as db:
        user = _authenticate_ws_user(db, token)
        if user is None:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Unauthorized")
            return

        room = _find_ws_room(db, room_id)
        if room is None or not room.active:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Room not found")
            return

        member = get_room_member(db, room.id, user.id)
        if member is None:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Forbidden")
            return

        canonical_room_id = room.id
        room_code = room.room_code
        user_id = user.id

    await room_manager.connect(canonical_room_id, user_id, websocket)
    online_ids = room_manager.get_online_user_ids(canonical_room_id)

    snapshot_elements, snapshot_version = room_manager.get_snapshot(canonical_room_id)
    await websocket.send_json(
        {
            "type": "BOARD_SNAPSHOT",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "elements": snapshot_elements,
                "version": snapshot_version,
                "onlineUserIds": online_ids,
            },
        }
    )

    await room_manager.broadcast_to_room(
        canonical_room_id,
        {
            "type": "JOIN_ROOM",
            "roomId": room_code,
            "senderId": user_id,
            "payload": {
                "userId": user_id,
                "onlineUserIds": online_ids,
            },
        },
        exclude_websocket=websocket,
    )
    await room_manager.broadcast_to_room(
        canonical_room_id,
        {
            "type": "USER_PRESENCE",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": online_ids,
                "refreshMembers": False,
            },
        },
    )

    try:
        while True:
            raw_message: Any = await websocket.receive_json()
            if not isinstance(raw_message, dict):
                continue

            event_type = raw_message.get("type")
            payload = raw_message.get("payload")
            if not isinstance(payload, dict):
                payload = {}

            if event_type == "PING":
                await websocket.send_json(
                    {
                        "type": "PONG",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {},
                    }
                )
                continue

            if event_type == "BOARD_REQUEST":
                elements, version = room_manager.get_snapshot(canonical_room_id)
                await websocket.send_json(
                    {
                        "type": "BOARD_SNAPSHOT",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {
                            "elements": elements,
                            "version": version,
                            "onlineUserIds": room_manager.get_online_user_ids(canonical_room_id),
                        },
                    }
                )
                continue

            if event_type == "BOARD_UPDATE":
                # Always re-verify membership & write permission against DB
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to edit this board.",
                            },
                        }
                    )
                    continue

                elements = payload.get("elements")
                if not isinstance(elements, list):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_PAYLOAD",
                                "message": "BOARD_UPDATE requires an elements list.",
                            },
                        }
                    )
                    continue

                version = room_manager.update_snapshot(canonical_room_id, elements)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "BOARD_UPDATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "elements": elements,
                            "version": version,
                        },
                    },
                    exclude_websocket=websocket,
                )

    except WebSocketDisconnect:
        fully_offline = room_manager.disconnect(canonical_room_id, user_id, websocket)
        if fully_offline:
            remaining_ids = room_manager.get_online_user_ids(canonical_room_id)
            await room_manager.broadcast_to_room(
                canonical_room_id,
                {
                    "type": "LEAVE_ROOM",
                    "roomId": room_code,
                    "senderId": user_id,
                    "payload": {
                        "userId": user_id,
                        "onlineUserIds": remaining_ids,
                    },
                },
            )
            await room_manager.broadcast_to_room(
                canonical_room_id,
                {
                    "type": "USER_PRESENCE",
                    "roomId": room_code,
                    "senderId": "server",
                    "payload": {
                        "onlineUserIds": remaining_ids,
                        "refreshMembers": False,
                    },
                },
            )
