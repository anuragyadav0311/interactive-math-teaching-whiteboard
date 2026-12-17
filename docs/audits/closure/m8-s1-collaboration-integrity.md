# M8.S1 — Authoritative collaborative editing and object transformation integrity closure

**Baseline:** `86277cb4540acb0f951b3d3f1dbb092e94de53b7` (`main`)

**Status:** implementation complete in the working tree; browser regression run and
commit/push pending (see §6 Open items).

## 1. Change contract (whiteboardSync)

- `sceneFingerprint` / `elementFingerprint` replace the aggregate `getSceneVersion()`
  comparison in `scheduleLocalBroadcast`, `flushPending`, queued ACK processing and
  reconcile paths: geometry (`x`, `y`, `width`, `height`, `angle`), text, style
  (`strokeColor`, `backgroundColor`, `fillStyle`, `opacity`, stroke width/style),
  grouping, bindings, ordering and deletion are hashed per element, so a transformed
  existing object is never mistaken for "nothing changed".
- Remote scene application is guarded by `isApplyingRemote`, so applying a server
  scene does not feed back into an outgoing local mutation.
- `reconcileWithLibrary` / `rebaseLocalOverAccepted` keep the accepted server version
  for untouched elements and promote only elements that carry a local mutation, so a
  stale local element cannot overwrite another writer's accepted newer version
  (C-02). Deliberate local undo of a locally changed element is preserved while
  unrelated remote work stays intact.

## 2. Server BOARD_UPDATE contract (C-01)

- `BOARD_UPDATE` without an operation id / base revision is no longer treated as an
  unguarded whole-board replacement in `backend/app/websocket/board_sync.py` and
  `backend/app/websocket/router.py`.
- Modern merge/ACK contract is enforced for ordinary edits; any whole-board
  replacement/recovery path requires explicit authorization, a valid authoritative
  base revision and an operation identity.
- Legitimate reconnect and cold-start restoration continues through the snapshot /
  ack-gated paths.

## 3. Same-account multi-tab collaboration (C-03)

- Client filtering of `BOARD_UPDATE` by `event.senderId === currentUser.id` was
  removed / replaced by connection/operation identity handling so two tabs signed in
  to the same account receive each other's accepted board changes.
- The same review was applied to equations, graphs, annotations, cursors, highlights
  and presence in `ClassroomPage.tsx` / `services/websocket.ts`.
- Q1 authentication synchronization across ordinary tabs is unchanged.

## 4. Clear board (C-04)

- `BOARD_CLEAR` is a single authoritative server operation (`backend/app/websocket/router.py`,
  `manager.py`): host-only, acknowledged with an authoritative revision boundary,
  clearing native elements, equations, 2D/3D graphs, durable annotations, transient
  highlights and the durable lesson state without touching unrelated rooms.
- Client flow (`ClearBoardDialog` wired from `ExcalidrawWrapper` / `ClassroomPage`)
  asks for explicit acknowledgment, shows what will be removed, waits for server
  confirmation, and only then reports success.

## 5. Verification performed

- Backend pytest suite passed on SQLite (`backend/.venv/bin/python -m pytest -q`) and
  PostgreSQL (`--db-engine=postgresql` against the local disposable test database).
- Frontend type check (`npx tsc -b`) passed; frontend unit tests (`npx vitest run`)
  passed; production build (`npm run build`) passed.
- Regression coverage added to existing test files: `backend/tests/test_multi_client.py`,
  `backend/tests/test_websocket.py`, `frontend/src/components/Whiteboard/snapshotAuthority.test.ts`,
  `frontend/src/components/Graph/graphIsolation.test.ts`.
- Three-user real-browser suite (`runM8S1TransformsSuite` in `e2e/q2-board-sync.spec.mjs`,
  registered as `m8s1-transforms` in `e2e/run.mjs`) covers host/writer/viewer
  creation, move, resize/rotate, colour/fill/opacity, in-place text edit, freehand
  stroke move, bound arrows, group/ungroup, reorder, image move/resize, delete/undo,
  same-account second tab, permission revocation, reload/late join and host-only
  clear board with dialog, server confirmation and lesson check.

## 6. Open items

- The `m8s1-transforms` browser suite was last executed before the canvas-origin
  coordinate fix and failed at the writer-move step because the test hardcoded a
  56 px canvas top offset while the participant's canvas sits at 85 px; gestures now
  convert scene coordinates through each page's live canvas rect. The suite has not
  been re-run yet.
- Commit, push to `origin/main` and hosted CI verification are pending.
