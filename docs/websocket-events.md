# WebSocket Event Protocol

Endpoint: `/ws/rooms/{room_id}?token=<jwt>`

All messages use a strict JSON envelope:

```json
{
  "type": "BOARD_UPDATE",
  "roomId": "MATH-401",
  "senderId": "usr_123",
  "payload": {}
}
```

## Events

### 1. `JOIN_ROOM` (Server → Room)
Broadcast when a member connects to a room WebSocket.

```json
{
  "type": "JOIN_ROOM",
  "roomId": "MATH-401",
  "senderId": "usr_123",
  "payload": {
    "userId": "usr_123",
    "onlineUserIds": ["usr_edu", "usr_123"]
  }
}
```

### 2. `LEAVE_ROOM` (Server → Room)
Broadcast when a member's last active socket disconnects from the room.

```json
{
  "type": "LEAVE_ROOM",
  "roomId": "MATH-401",
  "senderId": "usr_123",
  "payload": {
    "userId": "usr_123",
    "onlineUserIds": ["usr_edu"]
  }
}
```

### 3. `USER_PRESENCE` (Server → Room)
Synchronizes the list of currently online `userId`s (and optionally triggers roster refresh when membership changes).

```json
{
  "type": "USER_PRESENCE",
  "roomId": "MATH-401",
  "senderId": "server",
  "payload": {
    "onlineUserIds": ["usr_edu", "usr_123"],
    "refreshMembers": false
  }
}
```

### 4. `BOARD_SNAPSHOT` (Server → Client)
Sent immediately upon WebSocket connection and in response to `BOARD_REQUEST`. Includes both Layer 1 (`elements`) and Layer 2 (`highlights` keyed by `userId`).

```json
{
  "type": "BOARD_SNAPSHOT",
  "roomId": "MATH-401",
  "senderId": "server",
  "payload": {
    "elements": [],
    "highlights": {},
    "version": 4,
    "onlineUserIds": ["usr_edu", "usr_123"]
  }
}
```

### 5. `BOARD_UPDATE` (Client → Server → Other Room Clients)
Sent by an authorized writer (`EDUCATOR` or `STUDENT` with `can_write = true`) when the Excalidraw scene changes. The backend verifies room membership and `can_write` in the database on every message before updating the snapshot or broadcasting.

```json
{
  "type": "BOARD_UPDATE",
  "roomId": "MATH-401",
  "senderId": "usr_edu",
  "payload": {
    "elements": [],
    "version": 5
  }
}
```

### 6. `BOARD_REQUEST` (Client → Server)
Requests the latest `BOARD_SNAPSHOT` from the server.

### 7. `PERMISSION_CHANGED` (Server → Room)
Broadcast whenever the educator updates student permissions via `PATCH /rooms/{room_id}/members/{user_id}/permissions` or `POST /rooms/{room_id}/permissions/revoke-all`.

```json
{
  "type": "PERMISSION_CHANGED",
  "roomId": "MATH-401",
  "senderId": "usr_edu",
  "payload": {
    "userId": "usr_123",
    "canWrite": true,
    "canHighlight": true,
    "revokeAll": false
  }
}
```

### 8. `HIGHLIGHT_UPDATE` (Client → Server → Room)
Updates Layer 2 (personal non-destructive highlight overlay) for the sending user without modifying Layer 1 Excalidraw elements. The backend verifies `can_highlight` in the database on every event.

```json
{
  "type": "HIGHLIGHT_UPDATE",
  "roomId": "MATH-401",
  "senderId": "usr_123",
  "payload": {
    "userId": "usr_123",
    "userName": "Aarav Patel",
    "strokes": [
      {
        "id": "hl_001",
        "color": "#f59e0b",
        "width": 14,
        "points": [{ "x": 120, "y": 240 }, { "x": 260, "y": 245 }]
      }
    ]
  }
}
```

### 9. `HIGHLIGHT_CLEAR_ALL` (Educator Client → Server → Room)
Clears all Layer 2 highlights across the room (educator-only).

### 10. `MEETING_ENDED` (Server → Room & Waiting)
Broadcast when the host/educator ends the classroom via `POST /rooms/{room_id}/end`. Connected clients should stop reconnecting and display a meeting-ended state.

```json
{
  "type": "MEETING_ENDED",
  "roomId": "MATH-401",
  "senderId": "usr_edu",
  "payload": {
    "endedBy": "Dr. Priya Nair"
  }
}
```

### 11. `WAITING_STATUS` & `ADMISSION_DECISION` (Server → Waiting Client)
Sent to users in the quarantined waiting-room connection bucket before they are admitted to the classroom.

### 12. `MEMBER_REMOVED` (Server → Removed Client)
Sent to a participant when removed or declined from the waiting room by the host (`DELETE /rooms/{room_id}/members/{user_id}`), immediately closing their room/waiting socket. Removing deletes the membership row so they can request to join again through the waiting room.

### 13. `AUDIO_STATE` & Host Mute Events (`HOST_MUTE_USER`, `HOST_MUTE_ALL`, `HOST_MUTED`)
Broadcasts whether an admitted participant's microphone is active (`{ userId, micEnabled }`), included in `BOARD_SNAPSHOT.audioStates`. Educators can also mute individual students or all students via `HOST_MUTE_USER` / `HOST_MUTE_ALL`.

### 14. WebRTC Audio Signaling (`RTC_OFFER`, `RTC_ANSWER`, `RTC_ICE_CANDIDATE`)
Relayed strictly between admitted online members in the same room using `payload.targetUserId` so peer-to-peer WebRTC audio connections can be negotiated without exposing waiting-room users.

### 15. Mathematical Equations (`EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`)
Synchronizes movable, scalable LaTeX equation objects (`id`, `type: "equation"`, `latex`, `x`, `y`, `scale`, `rotation`) across admitted room members and `BOARD_SNAPSHOT.equations`. Every equation mutation requires `can_write` (`FORBIDDEN_WRITE` if unauthorized) and passes server LaTeX validation.

### 16. 3D Graphs & Calculus Synchronization (`GRAPH_3D_CREATED`, `GRAPH_TRANSFORM`, `GRAPH_3D_DELETED`)
Synchronizes Three.js 3D graph state (`id`, `equation`, `domain`, `scale`, `position`, `rotation`, `visible`, `showAxes`, `showGrid`, `wireframe`, `selectedPoint`, `showTangentPlane`, `showGradient`, `showDoubleIntegral`, `showVectorField`, `vectorFieldP`, `vectorFieldQ`, `camera`) across admitted room members and `BOARD_SNAPSHOT.graphs`. Every mutation requires `can_write` (`FORBIDDEN_WRITE` if unauthorized) and passes SymPy parser validation (`INVALID_GRAPH` on invalid formulas).

### 17. `ERROR` (Server → Client)
Sent to a client when an action is rejected (for example `FORBIDDEN_WRITE` when a read-only student attempts `BOARD_UPDATE`, or `FORBIDDEN_HIGHLIGHT` when a student with `can_highlight = false` attempts `HIGHLIGHT_UPDATE`).

```json
{
  "type": "ERROR",
  "roomId": "MATH-401",
  "senderId": "server",
  "payload": {
    "code": "FORBIDDEN_WRITE",
    "message": "Write permission is required to edit this board."
  }
}
```
