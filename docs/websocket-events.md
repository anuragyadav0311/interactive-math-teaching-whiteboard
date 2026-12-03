# WebSocket Event Protocol

Endpoint: `/ws/rooms/{room_id}`

## Authentication handshake

**The URL never carries a credential.** A long-lived JWT must not appear in a
request line, because request lines are recorded by access logs, proxies, and
browser tooling. Instead the client exchanges its bearer token for a short-lived,
single-use **ticket** and presents that ticket in the first frame.

1. `POST /auth/ws-ticket` with `Authorization: Bearer <jwt>` returns:

   ```json
   { "ticket": "<opaque random string>", "expires_in": 60 }
   ```

2. Open the socket: `GET /ws/rooms/{room_id}` (no query parameters).
3. Send the ticket as the **first** frame, within 10 seconds:

   ```json
   { "type": "AUTH", "ticket": "<ticket from step 1>" }
   ```

4. The server redeems the ticket exactly once and then sends either
   `BOARD_SNAPSHOT` (admitted member) or `WAITING_STATUS` (waiting room).

Ticket rules:

| Property | Behaviour |
| --- | --- |
| Lifetime | 60 seconds (`ws_tickets.TICKET_TTL_SECONDS`) |
| Reuse | Rejected - redeemed atomically on first presentation |
| Binding | Issued for one user; records the user's `token_version`, so `POST /auth/logout` invalidates unused tickets |
| Failure | Missing, malformed, unknown, expired, reused, or signed-out tickets all close with code `1008` and reason `Unauthorized` |

The close reason is deliberately generic: authentication, room lookup, and
membership failures are indistinguishable, so a socket cannot be used to probe
which classroom codes exist.

**Protocol change:** the previous `?token=<jwt>` query parameter is no longer
read. Clients must use the ticket handshake above. A JWT supplied in the URL is
ignored and the connection is refused.

All messages use a strict JSON envelope:

```json
{
  "type": "BOARD_UPDATE",
  "roomId": "MATH-401",
  "senderId": "usr_123",
  "payload": {}
}
```

## Frame validation and error policy

Every inbound frame is parsed defensively. The documented policy is **tolerant
but strict**: a bad frame produces an `ERROR` event and the socket stays open, so
one malformed message can never tear down presence state.

| Condition | Result |
| --- | --- |
| Not valid JSON | `ERROR` with code `INVALID_MESSAGE`; connection stays open |
| Valid JSON but not an object (array, string, number, `null`) | `ERROR` with code `INVALID_MESSAGE`; connection stays open |
| Object whose `type` is not a supported client event | `ERROR` with code `UNSUPPORTED_EVENT`; connection stays open |
| Waiting-room socket sends anything other than `PING` | `ERROR` with code `WAITING_ADMISSION` |

Supported client → server event types:

`PING`, `BOARD_REQUEST`, `BOARD_UPDATE`, `HIGHLIGHT_UPDATE`,
`HIGHLIGHT_CLEAR_ALL`, `AUDIO_STATE`, `HOST_MUTE_USER`, `HOST_MUTE_ALL`,
`RTC_OFFER`, `RTC_ANSWER`, `RTC_ICE_CANDIDATE`, `EQUATION_CREATED`,
`OBJECT_MOVED`, `OBJECT_DELETED`.

Teardown is unconditional. Connection removal, audio-state reset, `LEAVE_ROOM`,
and the final `USER_PRESENCE` broadcast run from a shielded `finally` block, so
they execute on clean disconnects, protocol faults, and unexpected exceptions
alike - including when the server cancels the handler because the client
vanished. `LEAVE_ROOM` and the presence update are emitted only once per
departure, even if a host already evicted the participant.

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
    "onlineUserIds": ["usr_edu", "usr_123"],
    "authority": "server",
    "epoch": "a045bc3f…",
    "stateLost": false
  }
}
```

**Authority metadata.** Board state is held in memory only, so every snapshot
declares how much it can be trusted:

| Field | Meaning |
| --- | --- |
| `authority` | Always `"server"`. The server's snapshot wins over local state. |
| `epoch` | Random identifier for the current server process. It changes on every restart, which resets the `version` counter. |
| `stateLost` | `true` when the database records that this room once held a board but the current process has none — i.e. the content was lost with a previous process. |

Clients must apply these rules:

1. `version` is only comparable **within one `epoch`**. After an epoch change the
   incoming snapshot is authoritative regardless of its version number;
   comparing across epochs would mark every post-restart snapshot stale and
   freeze the client on outdated content.
2. Empty snapshot + local content + `stateLost` or a new epoch → report **state
   loss**. Never imply the content was recovered.
3. Empty snapshot + local content, same epoch → **conflict**: ask the user which
   copy to keep.
4. New epoch + different content + local content → **conflict**, not a silent
   overwrite.
5. An unresolved conflict keeps the previous version baseline, so later snapshots
   stay classified as conflicts instead of being quietly reclassified as stale.
6. Order by the server's `version` field, **not** by Excalidraw's scene version.
   The scene version is a hash that drops when elements are deleted, so ordering
   on it mis-classified legitimate snapshots as stale. Use the scene version only
   to test whether two boards have identical content.
7. Live `BOARD_UPDATE` frames carry no server version and arrive in socket order;
   apply them as received so the client stays converged.

**Temporary behaviour.** Durable lesson storage is not implemented. A restart
genuinely loses the board; `stateLost` exists to say so honestly. When Milestone 6
adds persistence, snapshots will be restored from the `lessons` table and
`stateLost` should become false for rooms with a stored lesson. `Room.board_had_content`
and the `lessons` table are the integration points.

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

The server then closes every admitted and waiting socket in the room (code `1000`) and releases the room's in-memory board, equations, highlights, and audio flags. The session cannot be rejoined.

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

### 16. `ERROR` (Server → Client)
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

Error codes currently emitted:

| Code | Meaning |
| --- | --- |
| `FORBIDDEN_WRITE` | Caller lacks `can_write` for a board or equation mutation |
| `FORBIDDEN_HIGHLIGHT` | Caller lacks `can_highlight` |
| `FORBIDDEN_ACTION` | Caller is not the classroom owner for a host-only action |
| `INVALID_EQUATION` | LaTeX failed server-side validation |
| `INVALID_MESSAGE` | Frame was not valid JSON, or not a JSON object |
| `UNSUPPORTED_EVENT` | `type` is not a supported client event |
| `MESSAGE_TOO_LARGE` | Frame exceeded `WS_MAX_MESSAGE_BYTES` (default 2 MB) |
| `RATE_LIMITED` | Per-connection message budget exhausted |
| `INVALID_PAYLOAD` | Payload shape was wrong (e.g. `elements` is not a list of objects), or a numeric field (`x`, `y`, `scale`, `rotation`) was missing a finite number |
| `BOARD_LIMIT_EXCEEDED` | Board update exceeded the per-update byte or element budget |
| `ROOM_STATE_LIMIT_EXCEEDED` | Room aggregate state (board + equations + highlights) is at its ceiling |
| `WAITING_ADMISSION` | Waiting-room socket attempted anything other than `PING` |

### Resource limits

Every limit is non-fatal at the WebSocket layer: the offending frame is discarded,
an `ERROR` is sent, and the socket stays open. A participant is never dropped for
one bad frame, and **a rejected frame never partially mutates shared state** — the
budget is checked before the manager is touched.

| Limit | Default | Configured by |
| --- | --- | --- |
| Maximum frame size | 2,000,000 bytes | `WS_MAX_MESSAGE_BYTES` |
| Maximum board update | 1,000,000 bytes | `BOARD_UPDATE_MAX_BYTES` |
| Maximum board elements | 5,000 | `BOARD_MAX_ELEMENTS` |
| Maximum aggregate room state | 4,000,000 bytes | `ROOM_SNAPSHOT_MAX_BYTES` |
| Sustained message rate | 30 per second | `WS_MESSAGE_RATE_PER_SECOND` |
| Burst allowance | 60 messages | `WS_MESSAGE_BURST` |

Board budgets were chosen from measured payloads rather than guesswork: a typical
100-element board is ~57 KB, a heavy lesson board (606 elements including six
freehand strokes) is ~363 KB, and an extreme 1,510-element board is ~890 KB. The
1 MB per-update budget sits ~12% above that extreme case, and the 2 MB frame
budget guarantees a legal board update always fits in one frame.

The aggregate ceiling covers everything a room holds in memory — board, equations,
and per-student highlight layers — so a stream of individually valid messages
cannot grow a room without bound.

Rejections are logged to `mathclass.protocol` with the code, event type, measured
size, and identifiers only. Payloads are never logged.

**Single-process limitation:** every counter and every budget check runs against
in-process state. This is correct for the current single-worker deployment. With
`uvicorn --workers N`, each worker keeps its own buckets, so effective limits
become roughly N times larger and room state is partitioned. Multi-worker scaling
requires a shared store and must be revisited before scaling out.

