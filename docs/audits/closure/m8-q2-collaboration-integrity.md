# M8.Q2 — Authoritative native-board, graph, equation and annotation synchronization closure

**Baseline:** `6ee3e2635b1aa5a676e67bcd962fdf693933d6c6` (`main`)
**Code commits:** `8cd06e9` (backend board contract, validation, lifecycle ledgers),
`c883ddf` (frontend ack-gated sync, undo rebase, graph retransmission)
**Batch:** M8.Q2 only. Milestone 9 is not started.
**Hosted CI:** not run in this turn because the push was blocked locally (`GITHUB_TOKEN` unset
and the sandbox hides the `gh` credential helper; the outside-sandbox push approval was not
granted). Local verification below is complete; push and exact-SHA hosted results remain open.

## 1. Outcome

- **Native board (B-01/B-02):** `BOARD_UPDATE` now supports acknowledged, idempotent merge
  mutations: optional `operationId`, `baseRevision`, `mode` (`merge`/`replace`), `kind`
  (`edit`/`reconnect`/`restore`). The server merges per element id using
  `(version, -versionNonce)` with deterministic ordering, reports `conflictIds` for stale or
  divergent same-element edits without erasing the winner, keeps unrelated elements and
  deletion tombstones (`isDeleted`), and returns `BOARD_ACK`. Legacy frames without operation
  metadata retain replace semantics.
- **Server authority / conflicts:** merge mutations preserve independent concurrent work;
  stale writers cannot resurrect deleted elements; same-element conflicts return
  `applied: false` and the server copy while the client retains explicit pending/conflict
  state (`BoardSyncConflict`) with `keepLocal`, `acceptServer`, or reload recovery. The
  client no longer treats a fired debounce timer as acceptance: it remains pending/in-flight
  until `BOARD_ACK`, and retransmits the same operation id on reconnect.
- **Payload validation (B-03):** `validate_board_elements` enforces bounded ids, supported
  Excalidraw types, finite JSON numbers, non-negative geometry, bounded nesting (12),
  node/string/point/collection budgets, duplicate-id rejection, and frame byte limits. A
  rejected frame leaves authoritative state unchanged.
- **Graph/equation/annotation operations (H-07/H-08/D-04/A-11):** graph creation/deletion,
  equation creation/move/deletion and annotation commands accept optional operation ids with
  bounded per-room ledgers (512 entries) and digest checks: duplicate ids replay the stored
  acknowledgement (`duplicate: true`) without state change, same id with a different payload
  returns `OPERATION_REUSED`. Existing `GRAPH_UPDATED` revision/ACK/retransmit behavior is
  preserved. Client-supplied `restore` flags are authorized only for the deleter or host and
  only while the bounded deletion tombstone exists (256 entries/room); unauthorized stale
  restores return `*_WAS_DELETED`.
- **Protocol robustness (B-18):** event type must be a supported string; non-object payloads
  and malformed JSON receive bounded `UNSUPPORTED_EVENT` / `INVALID_PAYLOAD` /
  `INVALID_MESSAGE` errors before dispatch; duplicate JSON object keys are rejected.
- **Undo/redo (A-10):** native Excalidraw undo states that differ from the accepted element
  are rebased to a newer version before merging, so a local undo is not discarded by the
  per-element version merge; graph undo history remains scoped and is dropped on foreign
  graph mutations so undo cannot revert another participant's work; annotation undo remains
  author- and revision-guarded.

## 2. Protocol and transport decisions

- **Transport:** existing WebSocket room channel (no new transport); durable writes remain
  HTTP/lesson save. Local disposable SQLite/PostgreSQL services only.
- **Delivery guarantees:** at-least-once client retransmission with server-side idempotency;
  the same operation id and payload returns the original result with `duplicate: true`.
  Broadcasts exclude the sender; the sender receives an explicit ACK frame.
- **Message schema/versioning:** additive optional fields only (`operationId`, `baseRevision`,
  `mode`, `kind`, `boardRevision`, `changedIds`, `conflictIds`, `acknowledged`, `duplicate`).
  Legacy frames without these fields keep existing behavior. `BOARD_ACK` is the board
  acknowledgement; graph lifecycle is acknowledged on `GRAPH_CREATED`/`GRAPH_DELETED`; equation
  lifecycle on the original event type; annotation commands use the original result event
  with `duplicate`/operationId; rejections use existing `ERROR`/`GRAPH_ANNOTATION_REJECTED`.
- **Authority model:** server-authoritative merge for board elements; deterministic winner
  `(version, -versionNonce)`. Clients render optimistic state and reconcile on ACK/snapshot;
  no general-purpose CRDT added. Whole-board replacement (`mode: replace` or legacy no-op-id
  frames) is distinct and requires the current revision.
- **Scale-out/fan-out:** existing in-process room manager; each room's ledgers and
  tombstones are bounded and cleared with the room (backend restart clears in-memory
  ledgers/tombstones; saved lesson/snapshot state remains the durable source). No new
  cross-node fan-out introduced.

## 3. Recovery contract bounds

- Operation ledgers: 512 entries per room for board, graph/equation lifecycle and annotation
  commands, evicting oldest first. Deletion tombstones: 256 entries per room. After eviction
  or a backend restart, a retransmission is no longer recognized as a duplicate and must be
  reconciled from the authoritative snapshot; an untombstoned id is treated as a fresh
  lifecycle object subject to existing limits. Unlimited historical recovery is not promised.
- A rejected or disconnected board mutation is retained as explicit pending/conflict state
  in the client and can be resolved by keeping local (rebase as a new merge), accepting the
  server copy, or reloading from the server snapshot.

## 4. Verification (local, this turn)

| Check | Command | Result |
| --- | --- | --- |
| Backend full suite | `backend/.venv/bin/python -m pytest -q backend/tests` | 1243 passed, 18 skipped, 8 warnings |
| Backend targeted (board/graph/equation/annotation/ws) | `pytest -q backend/tests/test_multi_client.py backend/tests/test_graph_events.py backend/tests/test_graph_annotation_events.py backend/tests/test_equations.py` | 67 passed |
| Frontend unit tests | `cd frontend && npx vitest run` | 69 files, 1727 passed |
| Type check | `cd frontend && npx tsc -b` | 0 errors |
| Lint | `cd frontend && npm run lint` | 0 errors, 38 warnings |
| Production build | `cd frontend && npm run build` | passed |
| Math regressions | `node docs/audits/m8-math-regressions.mjs` | all probes passed |
| Browser preview check | `mcp__mlai__browser` on `http://127.0.0.1:3000` at 390px and 1280px, plus `/dashboard` | passed, no overflow/clipping/overlap/contrast issues or console errors |
| Browser e2e suite | `node e2e/run.mjs` | not run in this turn (push/hosted CI pending) |

### Regressions pinning the fixes

- `backend/tests/test_multi_client.py`: concurrent independent elements, same-element
  conflict, stale-writer deletion protection, operation-id idempotency/reuse, board payload
  validation, protocol event/payload rejection, reconnect retransmission with changed
  `kind`, and the three-participant simultaneous-edit/delete/reconnect/replay scenario.
- `backend/tests/test_graph_events.py`: graph create/delete operation-id replay and reuse,
  restore authorized only for deleter/host, equation operation-id replay/reuse and restore
  authority.
- `backend/tests/test_graph_annotation_events.py`: annotation command operation-id replay
  and `OPERATION_REUSED`.
- `frontend/src/components/Whiteboard/snapshotAuthority.test.ts`: debounce timer does not
  mark acceptance; reconnect retransmits the same operation id/base revision; conflict ACK
  retains explicit conflict state; unknown ACK is ignored.

## 5. Open items

- Push `main` to origin (not attempted in this follow-up by instruction; blocked in sandbox).
- Hosted CI for the exact SHA remains unverified; Safari manual verification remains separate.
- Full `node e2e/run.mjs` was not rerun; only the focused suites below were run on the
  current source.

## 6. Browser verification follow-up (2026-12-17)

Source under test: `c24c8ff040e8eed6212fdae9c05ea4a7b66511f0` (on top of Q2
`8cd06e9`/`c883ddf` and the Q1 follow-up `bf4c9c4`). Two ordinary accounts registered
through the real form on the disposable stack, one room joined by invite, admitted and
granted write; no production data or servers reused.

| Check | Command | Result |
| --- | --- | --- |
| Focused classroom sync spec | `M8_E2E_ONLY=q2-board-sync node e2e/run.mjs` | 11/11 PASS, exit 0 (`e2e/q2-board-sync.spec.mjs`) |
| Existing annotation sync suite | `M8_E2E_ONLY=annotations node e2e/run.mjs` | 44/44 PASS, exit 0 |
| Backend full suite (after fix) | `backend/.venv/bin/python -m pytest -q` | 1244 passed, 18 skipped, 8 warnings |
| New regression test before fix | `backend/.venv/bin/python -m pytest -q backend/tests/test_multi_client.py -k excalidraw` | 1 failed (server rejected the real element) |
| New regression test after fix | `backend/.venv/bin/python -m pytest -q backend/tests/test_multi_client.py` | 13 passed |

The focused spec exercises, in a real browser: a participant native-board stroke synced
to the host and acked with an `operationId`; a host native-board stroke synced to the
participant; a graph added and edited in the UI (`GRAPH_CREATED`, `GRAPH_UPDATED`); an
equation inserted in the UI (`EQUATION_CREATED`) rendered on the participant; a graph
annotation drawn by the participant (`GRAPH_ANNOTATION_ADDED`) seen by the host; and an
ordinary reconnect (participant socket closed with code 4000, its classroom reconnect
temporarily refused while the host made offline edits, then the app's own retry timer
reconnected). The reconnect snapshot carried all three strokes and both equations,
showed the offline stroke on the participant, kept the participant's own stroke and
annotation, and converged in place with no page reload.

**Confirmed functional gap fixed in this follow-up.** Real Excalidraw elements carry
`boundElements: null` until they are bound; the Q2 validator in
`backend/app/websocket/board_sync.py` accepted only a list, so every real native-board
edit was rejected with `INVALID_PAYLOAD` even though backend fixtures (built with
`boundElements: []`) passed. The validator now accepts `null` (and still rejects
malformed lists); `test_board_update_accepts_excalidraw_null_bound_elements` in
`backend/tests/test_multi_client.py` pins the bug (fails before, passes after).

Dashboard navigation is covered by the Q1 follow-up (`e2e/q1-error-paths.spec.mjs` and
`docs/audits/closure/m8-q1-auth-room-lifecycle.md` §6) and was not re-run here.
Frontend source was not changed in this follow-up, so the Q2 frontend unit/tsc/lint/build
evidence at `709859f` carries over.
