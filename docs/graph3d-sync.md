# 3D scenes: synchronisation, permissions and persistence

How a `scene-3d` behaves in a room: what is stored, what travels on the socket, who
may change it, and what happens when two people disagree or a socket drops.

This is the companion to `docs/graph3d-expressions.md` (the mathematics) and
`docs/adr/008-3d-renderer.md` (the renderer). This one is only about collaboration.

---

## 1. What is stored

A scene lives in the lesson's existing `graphs` list, beside 2D graphs, dispatched by
kind. The stored object is the **specification**: expressions, domains, parameters,
range, camera default, axes flags and placement.

It is **not** geometry. No positions, no indices, no PNG, no screenshot. The server
never receives triangles from a client and never stores them, so a scene cannot be
"a picture of a surface" that no longer matches its expression — the mathematics is
the only representation there is, and every client derives the mesh itself.

`docs/graph3d-expressions.md` §4 has the field list; the short version is that a
stored scene is small (three surfaces at maximum resolution measure about 1.5 KB of
JSON) because it is mathematics, not pixels.

### Older clients

A client that does not understand `scene-3d` treats it as **opaque**: it can carry the
scene through a save unchanged, but it may not introduce or modify one. That rule
lives in `validate_graph_collection` and predates 3D — it is the same mechanism that
protects a future graph kind from an older build.

---

## 2. Events

| Event | Direction | Carries | Stored? |
| --- | --- | --- | --- |
| `GRAPH_CREATED` | client → room | the scene | yes, revision 1 |
| `GRAPH_UPDATED` | client → room | the scene + `baseRevision` | yes, revision + 1 |
| `GRAPH_DELETED` | client → room | `graphId` + `baseRevision` | removed |
| `GRAPH_CAMERA_PUSH` | host → room | `graphId` + camera; optional `remember` | only a changed settled presentation pose |
| `GRAPH_CAMERA_CHANGED` | server → room | live pose; settled changes also carry a revision | stored only when settled |
| `GRAPH_ANNOTATION_ADDED` / `_REMOVED` | client → room | a mark | yes |

Three properties worth stating because each is easy to get wrong:

- Content edits have explicit acknowledgements; settled teaching poses include the owner's receipt. Transient samples are broadcast to peers, not stored.
- Every event is validated by its matching graph-kind schema. Only the room host can publish the classroom view, regardless of other members’ edit grants.
- Intermediate camera frames are bounded and ephemeral. Only a changed settled teacher pose updates the graph's `presentationCamera` and independent `presentationRevision`, never its editable content revision. Other content updates preserve this server-owned field.

### Payload and rate limits

A scene is judged against `GRAPH3D_EVENT_MAX_BYTES` (64 000) rather than the 2D
`GRAPH_EVENT_MAX_BYTES` (16 000), because it carries a range, a camera and up to eight
objects with their own domains. Graph events share one token bucket per
`(room, user)` — `GRAPH_UPDATE_BURST` / `GRAPH_UPDATE_RATE_PER_SECOND` — so a slider
drag cannot exhaust the budget for board updates on the same connection.

---

## 3. Permissions

The account model stays role-neutral: nothing in the database, the JWT or the UI
decides who may edit a scene.

- **The host is the room owner.** `Room.owner_id`.
- **`can_write` governs editing a shared scene.** Without it, `GRAPH_CREATED`,
  `GRAPH_UPDATED` and `GRAPH_DELETED` are refused with `FORBIDDEN_WRITE`.
- **`can_highlight` governs laser and highlights.** Fresh admission grants neither; writing and highlighting are separate host grants.
- **A camera push is host-only** even for a participant who holds `can_write`. Sharing
  a camera is a teaching action: a participant who could move everyone's camera could
  take the room's attention away from the board. Refused with `FORBIDDEN_ACTION`.

**Annotating is not writing.** A participant may hold `can_highlight` and mark a
graph without being able to change its expression. The two are separate permissions
and the server enforces them separately — the frontend hiding a button is a
convenience, not the control.

---

## 4. Conflicts

Revisions, not merges. Every mutation carries the revision the client based on, and
the server refuses anything stale with `STALE_GRAPH`, returning the current scene so
the client can rebase without a second round trip.

| Situation | What happens |
| --- | --- |
| Two users edit **different** graphs | both succeed; revisions are per graph |
| Two users edit **the same** graph | the first wins; the second gets `STALE_GRAPH` and the newer scene |
| A stale update arrives | refused, never silently applied |
| An update arrives during reconnection | the socket is not yet admitted; the snapshot decides the truth |
| A camera update arrives out of order | live previews are socket-scoped; settled poses use an independent presentation revision, guarded by graph lifetime |
| Annotations from several participants | append-only per mark, so they do not conflict; removal is by id |

The rule the brief asks for — *never silently overwrite a newer server state* — is
enforced in one place, the revision check before every `put_graph`, and it is the
same code for both kinds.

### The sender must advance its own copy

Because the server does not echo an update to its sender, the sender has to move its
own `meta.revision` forward or its *next* edit carries a stale base revision. For 2D
graphs `applyLocalPatch` does this; the 3D commit path originally did not, and the
result was a card that could be resized once and not twice — the second commit was
refused as `STALE_GRAPH` and the client reverted to the server's older width.

`withNextRevision` in `graph3d/editorModel.ts` is that rule, named and tested. It
takes the base revision rather than reading the local one, so two commits in the same
tick both produce `base + 1` instead of drifting to `base + 2`.

---

## 5. Reconnection and recovery

A newly connected client receives a `BOARD_SNAPSHOT` containing every graph and a
`viewer` block describing what **that connection** may do. Both are needed: a
participant whose `can_write` was granted while they were offline never saw a
`PERMISSION_CHANGED` frame, so the snapshot is the only thing that can tell them.

The snapshot is sent *before* the socket joins the broadcast set, so a client cannot
miss an event between the snapshot and the first broadcast.

---

## 6. Restart and restoration

| Survives | How |
| --- | --- |
| Browser reload | the room snapshot on reconnect |
| Backend restart | the same room state store the 2D graphs use |
| Parameters and ranges | they are part of the stored spec |
| Annotations | durable marks are stored separately and keyed by graph id; transient pointers are not persisted |
| Existing 2D graphs | untouched: the 2D contract did not change |

**The class presentation survives a reload.** A new or reconnecting participant takes the settled `presentationCamera`, or the authored default when none exists. Deliberate private navigation stays local; **Follow class** returns to the teaching view. A privately detached camera does not reinterpret screen-fixed marks as if they still aligned. Surface-attached marks continue to project from their world coordinates.

---

## 7. Where the code lives

| Concern | File |
| --- | --- |
| Kind dispatch for events and storage | `backend/app/graphs/validate.py` |
| Socket handlers | `backend/app/websocket/router.py` |
| Camera validation | `backend/app/websocket/router.py` `_validated_camera` |
| Client event types and senders | `frontend/src/services/websocket.ts` |
| Incoming camera handling | `frontend/src/pages/ClassroomPage.tsx` |
| Follow-until-detached | `frontend/src/components/Graph3D/Graph3DCard.tsx` |
