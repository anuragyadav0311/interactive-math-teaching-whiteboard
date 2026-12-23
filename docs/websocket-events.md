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
`HIGHLIGHT_CLEAR_ALL`, `EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`,
`GRAPH_CREATED`, `GRAPH_UPDATED`, `GRAPH_DELETED`, `GRAPH_VIEW_PUSH`.

Audio, video, and WebRTC signalling were removed in Milestone 3: calls happen in
Google Meet, not in this application. The former media event types
(`AUDIO_STATE`, `HOST_MUTE_USER`, `HOST_MUTE_ALL`, `RTC_OFFER`, `RTC_ANSWER`,
`RTC_ICE_CANDIDATE`) are no longer accepted and are answered with
`UNSUPPORTED_EVENT`, leaving the socket open.

Teardown is unconditional. Connection removal, `LEAVE_ROOM`,
and the final `USER_PRESENCE` broadcast run from a shielded `finally` block, so
they execute on clean disconnects, protocol faults, and unexpected exceptions
alike - including when the server cancels the handler because the client
vanished. `LEAVE_ROOM` and the presence update are emitted only once per
departure, even if a host already evicted the participant.

## Events

### Graph events (2D and 3D)

A 3D scene travels in the same `GRAPH_CREATED` / `GRAPH_UPDATED` / `GRAPH_DELETED`
envelope as a 2D graph and is dispatched by `kind` on the server, so one collection
and one revision mechanism cover both. Two camera events exist for 3D only:

| Event | Direction | Stored? |
| --- | --- | --- |
| `GRAPH_CAMERA_PUSH` | host → room | **no** — host-only, relayed and dropped |
| `GRAPH_CAMERA_CHANGED` | server → room | no |

A live camera sample is transient. A host’s settled push stores an independently revisioned teaching pose; private navigation, authoring and graph undo/redo are separate. The classroom teaching protocol below supersedes legacy opt-in-only sharing.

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

**Initial join completion.** Only on the newly admitted socket's own final
presence message, `payload.joinReady` carries the initial `annotationLease`
as `lease` and fresh `recovery` evidence (server epoch, observed lesson and
last Clear revisions, all four content-layer revisions and deletion receipts).
This private field is not broadcast to other sockets, including other tabs of
the same user. The client uses it after replay rather than assuming that an
unchanged native-board counter means no mathematics changed.

### 4. `BOARD_SNAPSHOT` (Server → Client)
Sent immediately upon WebSocket connection and in response to `BOARD_REQUEST`. Includes both Layer 1 (`elements`) and Layer 2 (`highlights` keyed by `userId`).

```json
{
  "type": "BOARD_SNAPSHOT",
  "roomId": "MATH-401",
  "senderId": "server",
  "payload": {
    "elements": [],
    "equations": [],
    "graphs": [],
    "graphRevision": 0,
    "highlights": {},
    "version": 4,
    "onlineUserIds": ["usr_edu", "usr_123"],
    "authority": "server",
    "epoch": "a045bc3f…",
    "stateLost": false
  }
}
```

`graphs` carries the full canonical graph collection and `graphRevision` its
collection counter (see §17). Both are present on every snapshot, including the
empty one sent by a freshly restarted process — the lesson is the durable copy, not
this.

**Snapshot-to-live handoff.** For a new admitted socket the first snapshot has
`joining: true`. A capacity slot is reserved before the board and hand queue
are read on one event-loop turn. The server sends the frozen snapshot, the
frozen hand state, and then only broadcasts made after those reads, in order.
Joining sockets do not count as online until they drain their pending events;
the server then recomputes presence and privately confirms the recovery evidence.
A subsequent explicit board request is an ordinary snapshot, not a second join.

Each joining socket's FIFO is limited to 32 waiting frames or 1,250,000
serialized bytes, with a 12-second initial-delivery deadline. On overflow or
timeout, the server closes that socket with 1013: reconnect for a fresh snapshot
instead of continuing an incomplete stream. Other participants continue
normally. A waiting-room socket neither receives room content nor enters this
queue until admitted.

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
7. Live `BOARD_UPDATE` frames carry the accepted native board revision. The
   origin settles through `BOARD_ACK`; the room snapshot is the fallback
   authority after a reconnect.

**Durable versus live.** [Saved lessons](lessons.md) survive process loss; an
unsaved live edit does not. If it still exists in the open browser, a host can
choose **Upload my board**. An empty snapshot must not replace locally held
equations, graphs or marks before that decision, even when there were no
native drawings. A `BOARD_REQUEST` can carry a bounded `operationId`, echoed
by its own `BOARD_SNAPSHOT` so a recovery receipt is not confused with a push
or reconnect snapshot. The client checks the captured drawings and math
against that receipt. It does not reattribute another person's marks or
overwrite a different already-live math object. A partial receipt leaves
the local copy visible and warns the host to save or export it.

`BOARD_CLEAR` is host-only and revision-checked. A successful clear creates
or advances a durable lesson revision (preserving its title and notes) before
clearing the live collections. `BOARD_CLEARED` and its matching `BOARD_ACK`
carry `lessonRevision`; clients abandon superseded pending saves. A storage
failure rejects the clear without announcing that the room was cleared.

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

The server then closes every admitted and waiting socket in the room (code `1000`) and releases the room's in-memory board, equations, and highlights. The session cannot be rejoined.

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

### 13. Mathematical Equations (`EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`)
Synchronizes movable, scalable LaTeX equation objects (`id`, `type: "equation"`, `latex`, `x`, `y`, `scale`, `rotation`) across admitted room members and `BOARD_SNAPSHOT.equations`. Every equation mutation requires `can_write` (`FORBIDDEN_WRITE` if unauthorized) and passes server LaTeX validation.

### 14. Hand raise / access request (`RAISE_HAND`, `LOWER_HAND`, `RESOLVE_HAND`, `HAND_STATE`)

A student can ask the educator for help or board access. **A raise is a signal, never a
permission change** — only the educator's explicit action moves `can_write` /
`can_highlight`.

| Direction | Event | Payload | Who |
| --- | --- | --- | --- |
| Client → Server | `RAISE_HAND` | `{}` | Admitted student (owner rejected) |
| Client → Server | `LOWER_HAND` | `{}` | Admitted student (own request only) |
| Client → Server | `RESOLVE_HAND` | `{ "userId": "<id>" }` | Room owner only |
| Server → Room | `HAND_STATE` | `{ "requests": [{ "userId", "userName", "requestedAt" }] }` | Admitted sockets only |

Rules:

- **Ownership only.** `RESOLVE_HAND` re-checks membership in a fresh session and requires
  `Room.owner_id == user.id`; anyone else gets `FORBIDDEN_ACTION`. A malformed `userId`
  gets `INVALID_PAYLOAD`.
- **Idempotent.** Repeated `RAISE_HAND` frames collapse to one entry and keep the original
  `requestedAt`.
- **Ephemeral.** Requests live in the room manager beside presence and highlights. They are
  never written to the database, and they disappear on process restart.
- **Cleared automatically** when the student disconnects, is removed, or the session ends,
  and whenever the educator changes that student's permissions (a grant answers the request).
- **Converged on connect.** `HAND_STATE` is sent right after `BOARD_SNAPSHOT`, so a
  reconnecting student still sees their pending request and a reloading educator still sees
  the queue.
- **Waiting-room privacy.** `HAND_STATE` goes through `broadcast_to_room`, which targets the
  admitted bucket only. A waiting socket never learns that a request exists or who raised it,
  and cannot raise one.

### 15. Named cursors (`CURSOR_MOVE`, `CURSOR_UPDATE`)

Live pointer positions for admitted participants. A cursor is a signal, never
state: it is relayed, rendered, and dropped. It is never stored, never included in
a snapshot, and never written to the database.

| Direction | Event | Payload |
| --- | --- | --- |
| Client → Server | `CURSOR_MOVE` | `{ "x": <number>, "y": <number> }` — **scene** coordinates |
| Server → Room | `CURSOR_UPDATE` | `{ "userId", "userName", "x", "y" }` |

Rules:

- **Identity is server-derived.** `userId` and `userName` are taken from the
  authenticated socket; any `userId`/`userName` in the client payload is ignored,
  so a client cannot impersonate another participant.
- **Admitted only.** The relay uses `broadcast_to_room`, so waiting-room sockets
  never receive a cursor. A waiting socket cannot send one either — its handler
  answers `WAITING_ADMISSION`.
- **Validated.** Non-finite, missing, or absurd coordinates (beyond ±1e6) are
  rejected with `INVALID_PAYLOAD` rather than reaching the room.
- **Paced.** Frames arriving faster than 40 ms are dropped server-side; the client
  throttles to 80 ms.
- **Ephemeral.** The sender is excluded from the broadcast, and no cursor state
  survives the connection. Clients drop a cursor after 5 s of silence and when the
  participant leaves presence.
- **Scene coordinates** mean the position survives zoom and pan on every client.

### 17. Graphs (`GRAPH_CREATED`, `GRAPH_UPDATED`, `GRAPH_DELETED`, `GRAPH_VIEW_PUSH`)

A graph is durable mathematical data, not a live signal: it is validated and stored,
and it appears in every snapshot. The canonical shape, the expression grammar and the
limits are in `docs/graphs.md`.

| Direction | Event | Payload |
| --- | --- | --- |
| C→S | `GRAPH_CREATED` | `{ "graph": <spec> }` |
| S→Room | `GRAPH_CREATED` | `{ "graph": <spec>, "graphRevision": n }` |
| C→S | `GRAPH_UPDATED` | `{ "graph": <spec>, "baseRevision": n }` |
| S→Room | `GRAPH_UPDATED` | `{ "graph": <spec>, "graphRevision": n }` |
| C→S | `GRAPH_DELETED` | `{ "graphId": "grf_…", "baseRevision": n }` |
| S→Room | `GRAPH_DELETED` | `{ "graphId": "…", "revision": n, "graphRevision": n }` |
| C→S | `GRAPH_VIEW_PUSH` | `{ "graphId": "…", "view": <view> }` |
| S→Room | `GRAPH_VIEW_CHANGED` | `{ "graphId", "view", "revision", "graphRevision" }` |

Rules:

- **Identity is server-derived.** `meta.createdBy`, `meta.updatedBy`,
  `meta.revision` and the timestamps are written by the server from the
  authenticated socket. A client-supplied `meta` is ignored, not trusted.
- **Write permission.** Every mutation requires `can_write` (re-read from the
  database on each frame). A read-only student gets `FORBIDDEN_WRITE` and the room
  is untouched. A laser is not a graph edit path.
- **`GRAPH_VIEW_PUSH` is owner-only**, even for a student who may edit graphs:
  sharing the class's viewport is a teaching action.
- **Full replace, not a patch.** A patch language would be a second contract to
  version, and a partial update cannot be validated as a whole.
- **`baseRevision` is mandatory** on update and delete. A mismatch is `STALE_GRAPH`,
  which returns `{ graphId, currentRevision, graph }` so the client can rebase
  without another round trip. A refused Cartesian update with an `operationId`
  echoes that ID. The server never merges a full spec: the client may rebase
  non-overlapping edits against this returned revision and submit a **new**
  operation ID. Overlap or failed validation keeps the edit private for an
  explicit choice. A retransmission of the original write keeps its original ID.
- **Idempotent.** An update identical to the stored spec is a no-op — no broadcast,
  no revision bump — so a retried frame cannot fork the state. A retried frame with
  a recognized operation ID is acknowledged without applying it again. A new
  operation with an older `baseRevision` is `STALE_GRAPH`, not a second write.
- **Graph history restores attached marks as a room change.** An acknowledged graph
  deletion retains the accepted graph and its live durable marks for this room
  process only (at most 50 deletes and one room-snapshot byte budget). It does
  not retain ephemeral highlights, laser trails, or marks erased before the
  delete. The modern client passes the acknowledged delete's operation ID as
  `restoreDeletionId` on `GRAPH_CREATED` with `restore: true`. The server uses
  its canonical history, not client-supplied content, while keeping normal
  admitted write/ownership and room-size rules. The originating acknowledgement
  and peer event carry `restoredAnnotations` and `graphAnnotationRevision` with
  the graph. The normal lesson save commits the graph and marks together.
- **Redo is conditional.** `GRAPH_DELETED` may carry
  `baseGraphAnnotationRevision`, the collection revision acknowledged by Undo.
  A changed collection results in `GRAPH_HISTORY_MARK_CONFLICT` instead of
  erasing intervening graph marks. A refused replay does not change the board.
  History is local to the active tab and room epoch. A clear, restart, idle room
  eviction, or aged-out receipt does not resurrect graph or mark data:
  `GRAPH_HISTORY_EXPIRED` is an actionable refusal, not a partial restore.
- **Deleted graphs stay deleted.** An update for a removed id is `GRAPH_NOT_FOUND`,
  and the collection in the snapshot never re-adds it.
- **Bounded.** 16 KB per event and 10 updates/s (burst 20) on a bucket separate from
  the general frame limiter, so a slider drag cannot exhaust the board's budget.
- **Ordering.** Per-connection order comes from the transport; cross-client order is
  resolved by `baseRevision`, never by arrival time.
- **Restart.** The in-memory collection is lost with the process, exactly like the
  board and equations. The lesson restores it; `graphRevision` resets with the epoch.

Rejections:

| Code | Meaning |
| --- | --- |
| `INVALID_GRAPH` | Validation failed; `errors[]` carries code, message, path and span |
| `STALE_GRAPH` | `baseRevision` did not match the stored revision |
| `GRAPH_NOT_FOUND` | Update or delete for an id no longer in the room |
| `GRAPH_EXISTS` | Create with an id already present |
| `GRAPH_LIMIT_EXCEEDED` | Graph count or event size exceeded |
| `UNSUPPORTED_GRAPH_KIND` | A kind or version this build cannot validate |

### 18. `ERROR` (Server → Client)Sent to a client when an action is rejected (for example `FORBIDDEN_WRITE` when a read-only student attempts `BOARD_UPDATE`, or `FORBIDDEN_HIGHLIGHT` when a student with `can_highlight = false` attempts `HIGHLIGHT_UPDATE`).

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
| `ROOM_STATE_LIMIT_EXCEEDED` | Room aggregate state (board + equations + graphs + highlights) is at its ceiling |
| `WAITING_ADMISSION` | Waiting-room socket attempted anything other than `PING` |
| `CONNECTION_CAPACITY` | Room or per-account concurrent socket cap reached (M8.S2); followed by close `1013` |
| `INVALID_GRAPH` | A graph spec or expression failed validation; `errors[]` carries the detail |
| `STALE_GRAPH` | `baseRevision` did not match; carries `graphId`, `currentRevision`, `graph`; refused 2D updates echo their `operationId` when supplied |
| `GRAPH_NOT_FOUND` | Update or delete for a graph id no longer in the room |
| `GRAPH_EXISTS` | Create with a graph id already in the room |
| `GRAPH_LIMIT_EXCEEDED` | Graph count or 16 KB graph-event size exceeded |
| `UNSUPPORTED_GRAPH_KIND` | A graph kind or schemaVersion this build cannot validate |

### Connection health and reconnection

The server answers `PING` with `PONG` on both admitted and waiting sockets. The
client uses that as a liveness probe:

| Parameter | Value | Meaning |
| --- | --- | --- |
| `PING_INTERVAL_MS` | 25 s | How often a connected client probes the server |
| `PONG_TIMEOUT_MS` | 60 s | How long an unanswered probe is tolerated |
| `MAX_RECONNECT_ATTEMPTS` | 10 | Hard cap before the client stops retrying |
| `MAX_RECONNECT_DELAY_MS` | 8 s | Backoff ceiling (1, 2, 4, 8, 8, …) |

Behaviour:

- A **half-open socket** keeps `readyState === OPEN`, so it cannot be detected from
  the socket state alone. If a probe goes unanswered past the tolerance the client
  abandons the socket and reconnects; without this the UI reported "Live Sync"
  while nothing was being delivered.
- Reconnection is **bounded**: at most 10 attempts (≈63 s of backoff), then the
  client settles on `disconnected` instead of retrying forever in the background.
- Only **one** retry timer may be pending at a time, so a late close event after a
  heartbeat drop cannot queue a duplicate attempt.
- Every attempt fetches a **fresh single-use ticket**; a ticket is never replayed.
- On reconnect the server sends a full `BOARD_SNAPSHOT`, and the client applies it
  only if it is not older than the last version it applied (see
  `frontend/src/components/Whiteboard/snapshotAuthority.ts`). An older snapshot is
  discarded rather than overwriting newer content.
- Close codes `1000` (normal) and `1008` (policy/auth) stop retrying immediately.
- **Explicit Reconnect (M8.S2 C-06).** When the bounded attempts are exhausted the
  UI offers a real **Reconnect** action: it opens a fresh authorized connection,
  waits for the server's accepted `BOARD_SNAPSHOT` (room state) and only then
  reports success and reconciles pending mutations. Retry save and Reconnect are
  distinct actions. An expired/revoked session shows an authentication recovery
  action instead of looping reconnects. Debounced `online`, `visibilitychange`
  and `focus` triggers perform the same fresh reconnect when not already
  connected or retrying.
- Waiting rooms: an entry past `WAITING_ENTRY_TTL_MINUTES` receives
  `ADMISSION_DECISION` with outcome `EXPIRED` and close `4001`; it is never
  admitted from stale state. Capacity refusal closes with `1013` after an
  `ERROR CONNECTION_CAPACITY`.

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
| Maximum graph event | 16,000 bytes | `GRAPH_EVENT_MAX_BYTES` |
| Graph updates | 10/s, burst 20 | `GRAPH_UPDATE_RATE_PER_SECOND`, `GRAPH_UPDATE_BURST` |
| Admitted members per room | 100 | `ROOM_MAX_ADMITTED_MEMBERS` |
| Concurrent sockets per account | 4 | `ROOM_MAX_SOCKETS_PER_ACCOUNT` |
| Concurrent sockets per room | 200 | `ROOM_MAX_ROOM_SOCKETS` |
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


### Shared teaching and held placements (M8 Safari follow-up)

- A fresh admitted participant has view permission only. Host grants to write and
  to highlight/point are separate. Existing explicit grants survive reconnects.
- Host-only `GRAPH_VIEW_PUSH` with `preview: true` sends bounded transient
  `GRAPH_VIEW_PREVIEW` bounds. The end of the gesture uses the normal durable
  `GRAPH_VIEW_CHANGED`. Host-only `GRAPH_CAMERA_PUSH` without `remember` is
  transient; with `remember: true` it stores the settled presentation pose,
  not a change to the scene's authored camera. The response includes the independent `presentationRevision`, graph lifecycle and unchanged editable-content revision. Settled 2D presentation is stored in `presentationView` and settled 3D in `presentationCamera`. Ordinary edits cannot forge or clear these fields. A duplicate or delayed pose must not invalidate a content edit or undo/redo.
- `GRAPH_PLACEMENT_PREVIEW` carries graph ID, current base revision, operation ID
  and four bounded numbers (x/y/width/height), or a null box on cancellation.
  It requires current write permission and never enters saved content or Undo.
  The final `GRAPH_UPDATED` remains revision checked. Clients discard previews
  on authoritative updates, removal, revocation, reconnect, expiry or cancellation.
  Participant camera exploration is local: it never broadcasts a teacher view.


### Classroom inspection and follower presentation

A host may point at the existing 2D curve hover or 3D surface/curve/section
readout. `GRAPH_INSPECTION` travels on the admitted host socket as
`{graphId, revision, point}`; a point contains its visible object ID and finite
world coordinates (`kind: "curve", x, y` or `kind: "scene", x, y, z`).
Null clears it. The server checks host authority, exact graph content revision,
visible object, coordinates and its own bounded inspection bucket. It relays
without persistence or a content/presentation receipt. The follower projects
the point through its actual view; privately exploring participants do not
display it or send theirs. Pointer leave, tool/scene retirement, hidden browser,
disconnect and an expiring two-second receiver sample prevent lingering
markers. A stationary pointer maintains a bounded heartbeat. Invalid samples,
wrong rooms, unauthorized participants and stale graph revisions cannot
publish a marker.

The classroom viewport/camera follows the host by default. View-only pupils
choose Explore privately to enable Fit, zoom and camera controls. Fit frames
the current curves (not a content edit); Follow class immediately restores the
host's current view. Reconnecting resumes the class camera rather than an old
private one. Follower-only visual graph placement/camera/viewport animation
interpolates the latest received preview for at most 145 ms, with no extra
messages, no extrapolation and exact authoritative finals. It respects reduced
motion and cancels on object/room/permission retirement. A camera projection
change or singular/opposed basis jumps to the valid target instead of
interpolating through invalid geometry.
