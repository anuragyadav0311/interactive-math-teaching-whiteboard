from collections import defaultdict
from typing import Any

from fastapi import WebSocket


class RoomConnectionManager:
    def __init__(self) -> None:
        # room_id -> user_id -> active WebSocket connections
        self._rooms: dict[str, dict[str, set[WebSocket]]] = defaultdict(
            lambda: defaultdict(set)
        )
        # Layer 1: room_id -> latest Excalidraw scene elements
        self._snapshots: dict[str, list[dict[str, Any]]] = {}
        self._versions: dict[str, int] = defaultdict(int)
        # Layer 2: room_id -> user_id -> { userId, userName, strokes }
        self._highlights: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)

    async def connect(self, room_id: str, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._rooms[room_id][user_id].add(websocket)

    def disconnect(self, room_id: str, user_id: str, websocket: WebSocket) -> bool:
        """Remove a socket and return True if the user now has zero sockets in the room."""
        room_users = self._rooms.get(room_id)
        if not room_users:
            return True
        sockets = room_users.get(user_id)
        if sockets and websocket in sockets:
            sockets.remove(websocket)
        if sockets is not None and len(sockets) == 0:
            room_users.pop(user_id, None)
            if len(room_users) == 0:
                self._rooms.pop(room_id, None)
            return True
        return False

    def get_online_user_ids(self, room_id: str) -> list[str]:
        room_users = self._rooms.get(room_id)
        if not room_users:
            return []
        return sorted(user_id for user_id, sockets in room_users.items() if sockets)

    def get_snapshot(self, room_id: str) -> tuple[list[dict[str, Any]], int]:
        return list(self._snapshots.get(room_id, [])), self._versions.get(room_id, 0)

    def update_snapshot(self, room_id: str, elements: list[dict[str, Any]]) -> int:
        self._snapshots[room_id] = elements
        self._versions[room_id] += 1
        return self._versions[room_id]

    def get_highlights(self, room_id: str) -> dict[str, dict[str, Any]]:
        return dict(self._highlights.get(room_id, {}))

    def set_user_highlights(
        self,
        room_id: str,
        user_id: str,
        user_name: str,
        strokes: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if len(strokes) == 0:
            self._highlights[room_id].pop(user_id, None)
            return {"userId": user_id, "userName": user_name, "strokes": []}
        entry = {
            "userId": user_id,
            "userName": user_name,
            "strokes": strokes,
        }
        self._highlights[room_id][user_id] = entry
        return entry

    def clear_all_highlights(self, room_id: str) -> None:
        self._highlights.pop(room_id, None)

    async def broadcast_to_room(
        self,
        room_id: str,
        message: dict[str, Any],
        exclude_websocket: WebSocket | None = None,
    ) -> None:
        room_users = self._rooms.get(room_id)
        if not room_users:
            return

        targets: list[tuple[str, WebSocket]] = [
            (uid, ws)
            for uid, sockets in room_users.items()
            for ws in list(sockets)
            if ws is not exclude_websocket
        ]

        for uid, ws in targets:
            try:
                await ws.send_json(message)
            except Exception:
                self.disconnect(room_id, uid, ws)


room_manager = RoomConnectionManager()
