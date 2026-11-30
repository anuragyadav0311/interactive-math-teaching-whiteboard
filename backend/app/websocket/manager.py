from collections import defaultdict
from typing import Any

from fastapi import WebSocket, status


class RoomConnectionManager:
    def __init__(self) -> None:
        # Admitted sockets: room_id -> user_id -> active WebSocket connections
        self._rooms: dict[str, dict[str, set[WebSocket]]] = defaultdict(
            lambda: defaultdict(set)
        )
        # Waiting-room sockets: room_id -> user_id -> active WebSocket connections
        self._waiting: dict[str, dict[str, set[WebSocket]]] = defaultdict(
            lambda: defaultdict(set)
        )
        # Layer 1: room_id -> latest Excalidraw scene elements
        self._snapshots: dict[str, list[dict[str, Any]]] = {}
        self._versions: dict[str, int] = defaultdict(int)
        # Layer 2: room_id -> user_id -> { userId, userName, strokes }
        self._highlights: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
        # Audio state: room_id -> user_id -> mic_enabled
        self._audio_states: dict[str, dict[str, bool]] = defaultdict(dict)
        # Equation objects on board: room_id -> list of EquationObject dicts
        self._equations: dict[str, list[dict[str, Any]]] = defaultdict(list)
        # 3D Graph objects in room: room_id -> list of Graph3DObject dicts
        self._graphs: dict[str, list[dict[str, Any]]] = defaultdict(list)

    async def connect(self, room_id: str, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._rooms[room_id][user_id].add(websocket)

    async def connect_waiting(
        self, room_id: str, user_id: str, websocket: WebSocket
    ) -> None:
        await websocket.accept()
        self._waiting[room_id][user_id].add(websocket)

    def disconnect(self, room_id: str, user_id: str, websocket: WebSocket) -> bool:
        """Remove an admitted socket; return True if user has zero admitted sockets left."""
        return self._remove_socket(self._rooms, room_id, user_id, websocket)

    def disconnect_waiting(
        self, room_id: str, user_id: str, websocket: WebSocket
    ) -> bool:
        return self._remove_socket(self._waiting, room_id, user_id, websocket)

    def _remove_socket(
        self,
        bucket: dict[str, dict[str, set[WebSocket]]],
        room_id: str,
        user_id: str,
        websocket: WebSocket,
    ) -> bool:
        room_users = bucket.get(room_id)
        if not room_users:
            return True
        sockets = room_users.get(user_id)
        if sockets and websocket in sockets:
            sockets.remove(websocket)
        if sockets is not None and len(sockets) == 0:
            room_users.pop(user_id, None)
            if len(room_users) == 0:
                bucket.pop(room_id, None)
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

    def clear_user_highlights(self, room_id: str, user_id: str) -> bool:
        room_hl = self._highlights.get(room_id)
        if not room_hl:
            return False
        return room_hl.pop(user_id, None) is not None

    def get_audio_states(self, room_id: str) -> dict[str, bool]:
        return dict(self._audio_states.get(room_id, {}))

    def get_equations(self, room_id: str) -> list[dict[str, Any]]:
        return [dict(eq) for eq in self._equations.get(room_id, [])]

    def add_equation(self, room_id: str, equation: dict[str, Any]) -> dict[str, Any]:
        items = self._equations[room_id]
        items = [item for item in items if item.get("id") != equation.get("id")]
        items.append(equation)
        self._equations[room_id] = items
        return equation

    def update_equation(
        self,
        room_id: str,
        equation_id: str,
        patch: dict[str, Any],
    ) -> dict[str, Any] | None:
        items = self._equations.get(room_id, [])
        for item in items:
            if item.get("id") == equation_id:
                for key in ("x", "y", "scale", "rotation", "latex"):
                    if key in patch and patch[key] is not None:
                        item[key] = patch[key]
                return dict(item)
        return None

    def delete_equation(self, room_id: str, equation_id: str) -> bool:
        items = self._equations.get(room_id, [])
        next_items = [item for item in items if item.get("id") != equation_id]
        if len(next_items) == len(items):
            return False
        self._equations[room_id] = next_items
        return True

    def get_graphs(self, room_id: str) -> list[dict[str, Any]]:
        return [dict(g) for g in self._graphs.get(room_id, [])]

    def upsert_graph(self, room_id: str, graph: dict[str, Any]) -> dict[str, Any]:
        items = [
            item
            for item in self._graphs.get(room_id, [])
            if item.get("id") != graph.get("id")
        ]
        items.append(graph)
        self._graphs[room_id] = items
        return dict(graph)

    def update_graph(
        self,
        room_id: str,
        graph_id: str,
        patch: dict[str, Any],
    ) -> dict[str, Any] | None:
        items = self._graphs.get(room_id, [])
        for item in items:
            if item.get("id") == graph_id:
                for key, value in patch.items():
                    if value is not None or key in (
                        "selectedPoint",
                        "vectorFieldP",
                        "vectorFieldQ",
                        "camera",
                    ):
                        item[key] = value
                return dict(item)
        return None

    def delete_graph(self, room_id: str, graph_id: str) -> bool:
        items = self._graphs.get(room_id, [])
        next_items = [item for item in items if item.get("id") != graph_id]
        if len(next_items) == len(items):
            return False
        self._graphs[room_id] = next_items
        return True

    def replace_room_content(
        self,
        room_id: str,
        elements: list[dict[str, Any]],
        equations: list[dict[str, Any]],
        graphs: list[dict[str, Any]],
    ) -> int:
        self._snapshots[room_id] = list(elements)
        self._versions[room_id] += 1
        self._equations[room_id] = [dict(eq) for eq in equations]
        self._graphs[room_id] = [dict(g) for g in graphs]
        return self._versions[room_id]

    def set_audio_state(self, room_id: str, user_id: str, mic_enabled: bool) -> None:
        if mic_enabled:
            self._audio_states[room_id][user_id] = True
        else:
            self._audio_states[room_id].pop(user_id, None)

    def mute_all_audio(self, room_id: str, except_user_id: str | None = None) -> list[str]:
        room_audio = self._audio_states.get(room_id)
        if not room_audio:
            return []
        muted_ids = [
            uid
            for uid, enabled in list(room_audio.items())
            if enabled and uid != except_user_id
        ]
        for uid in muted_ids:
            room_audio.pop(uid, None)
        return muted_ids

    async def send_to_admitted_user(
        self,
        room_id: str,
        user_id: str,
        message: dict[str, Any],
    ) -> None:
        room_users = self._rooms.get(room_id)
        if not room_users or user_id not in room_users:
            return
        for ws in list(room_users[user_id]):
            try:
                await ws.send_json(message)
            except Exception:
                self.disconnect(room_id, user_id, ws)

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

    async def send_to_waiting_user(
        self,
        room_id: str,
        user_id: str,
        message: dict[str, Any],
        close_after: bool = False,
    ) -> None:
        room_waiting = self._waiting.get(room_id)
        if not room_waiting:
            return
        sockets = list(room_waiting.get(user_id, ()))
        for ws in sockets:
            try:
                await ws.send_json(message)
                if close_after:
                    await ws.close(code=status.WS_1000_NORMAL_CLOSURE)
            except Exception:
                pass
            if close_after:
                self.disconnect_waiting(room_id, user_id, ws)

    async def remove_user_connections(
        self,
        room_id: str,
        user_id: str,
        message: dict[str, Any],
    ) -> None:
        """Notify and close both admitted and waiting sockets for a removed user."""
        room_users = self._rooms.get(room_id)
        if room_users and user_id in room_users:
            for ws in list(room_users[user_id]):
                try:
                    await ws.send_json(message)
                    await ws.close(code=status.WS_1008_POLICY_VIOLATION, reason="Removed by host")
                except Exception:
                    pass
                self.disconnect(room_id, user_id, ws)

        await self.send_to_waiting_user(room_id, user_id, message, close_after=True)


room_manager = RoomConnectionManager()
