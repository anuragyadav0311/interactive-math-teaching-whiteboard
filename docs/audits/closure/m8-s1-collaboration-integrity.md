# M8.S1 — Authoritative collaborative editing and object transformation integrity closure

**Baseline:** `86277cb4540acb0f951b3d3f1dbb092e94de53b7` (`main`)

**Status:** implementation complete; full local verification green on
2026-12-18 (§5, rerun after the final code edit: backend pytest 1280 passed /
18 skipped, frontend `tsc -b` + vitest 70 files / 1771 tests + production build,
register → create → classroom browser flow at 390×844 and 1280×800). The
follow-up changes are committed as one scoped commit on `main` and the untracked
scratch file `.tmp-visual-stack.json` was removed. Push and hosted CI are owned
by the operator ("Dot") per the phase handoff (§6).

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
- Wave-2 defect (found by the three-user suite after the first fixes): the
  controller held **shared references** to the live Excalidraw scene objects.
  Excalidraw mutates elements in place during drags (`mutateElement`), so the
  accepted baseline mutated with the live scene and `scheduleLocalBroadcast`
  fingerprinted identical snapshots, silently dropping the `BOARD_UPDATE` for
  every drag. All baseline stores (`acceptedElements`, `lastObservedElements`,
  `pendingElements`, conflict snapshots, live-reconcile candidates) now clone
  (`cloneElements`) at every assignment, so fingerprints compare value not
  identity.
- Wave-2 defect 2: frames arriving inside the `isApplyingRemote` gate were all
  dropped. Excalidraw can dispatch a pointerup finalize (rotation commit, arrow
  binding) inside that window, and a dropped finalize frame is never re-reported,
  leaving the gesturing client permanently diverged. The gate now drops only
  frames whose fingerprint equals `lastObservedElements` (the echo of the
  `updateScene` write itself); genuine local frames that land before the 0 ms
  gate timer are broadcast normally.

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

## 5. Verification performed (2026-12-18, final)

- Backend pytest suite passed on SQLite — `backend/.venv/bin/python -m pytest -q`:
  **1280 passed, 18 skipped** — and PostgreSQL
  (`MATHCLASS_TEST_POSTGRES_URL=… backend/.venv/bin/python -m pytest -q
  --db-engine=postgresql`): **1298 passed**.
- Frontend: `npx tsc -b` clean; `npx vitest run` **1771 passed (70 files)**;
  `npm run build` succeeded; `npm run lint` (oxlint) **0 errors** (82
  pre-existing warnings); audited numerical diagnostics
  (`npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts`)
  **55 passed**; `node docs/audits/m8-math-regressions.mjs` all probes PASS;
  `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` PASS.
- Three-user real-browser suite (`runM8S1TransformsSuite` in `e2e/q2-board-sync.spec.mjs`,
  registered as `m8s1-transforms` in `e2e/run.mjs`) on a disposable preview stack:
  **all 31 checks PASS**, including writer move/resize/rotate convergence with
  spectator update, bound arrows, group/ungroup, image move/resize, same-account
  second tab, permission revocation, reload/late join, and the host clear-board
  dialog flow with `BOARD_CLEARED` confirmation.
  Suite fixture fixes (test-only, no product behaviour change): arrow-step
  rectangles moved clear of Excalidraw's native properties panel (which overlaps
  scene x≤204 and swallowed the first pointerdown), solid fill set before the
  arrow drag (hachure fill disables full-shape binding hit-testing in Excalidraw
  via `isBindingFallthroughEnabled`), grouping counts scoped to the writer's own
  rectangles, and the image-resize drag starts on the flush south-east handle.
  A unit regression for the in-place-mutation broadcast was added to
  `frontend/src/components/Whiteboard/snapshotAuthority.test.ts` (30 tests in
  the file, all passing).
- Managed-preview browser checks at **390×844 and 1280×800** on fresh sessions:
  register → Dashboard → create room → classroom, menu → "Clear board" →
  confirmation dialog (counts + acknowledgement checkbox) → confirm →
  "Cleared the board for everyone in the room." toast; no horizontal overflow,
  0 clipped text, 0 low-contrast samples at either width (the two "overlaps"
  samples are the canvas layer stack itself, unchanged from baseline).

## 6. Open items

- Push to `origin/main` and hosted CI verification are owned by the operator
  ("Dot") per the phase handoff: "Dot owns push and hosted CI; no push,
  dispatch, release, broad approvals or installs." S2 work already on local
  `main` (`07da95c`, `932a037`, which mixes S1 and S2 files in `07da95c`) is
  untouched and unmodified; the S1 follow-up diff touches only
  `whiteboardSync.ts`, `snapshotAuthority.test.ts`,
  `e2e/q2-board-sync.spec.mjs` and this report, and is separable.
- Static permission-boundary review (no bypass reproduction performed, per the
  phase contract): `BOARD_UPDATE` requires `can_member_write`
  (`backend/app/websocket/router.py:1172`); whole-board replacement additionally
  requires host role, `kind ∈ {reconnect, restore}`, non-empty `operationId` and
  an exact `baseRevision` (`board_sync.py`, `router.py:1237`); `BOARD_CLEAR` is
  host-only with operation id + base revision (`router.py:1578`); the member
  permissions `PATCH` is behind `require_room_host` and rejects changes to host
  write/highlight flags (`backend/app/rooms/router.py:1089`); stale
  authentication yields 401 (`_check_member_in_fresh_session`).
- CI parity note: every `.github/workflows/ci.yml` gate was executed locally
  except the Docker Compose fresh-startup job (Backend SQLite, Backend
  PostgreSQL, Frontend lint/unit/audit/build and the browser suite's S1 subset
  were all run and green); the Docker job runs in hosted CI on push.
