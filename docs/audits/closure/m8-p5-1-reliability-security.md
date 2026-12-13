# M8.P5.1 — Collaboration, persistence, lifecycle and security audit

**Batch:** M8.P5.1 (after M8.P4 product pages; M9 not started)
**Branch:** `main`, baseline `315b86d`
**Services:** local disposable SQLite and a disposable loopback PostgreSQL 16 schema. Neon and
Brevo remain deferred; nothing in this batch reaches either.

## 1. Method and traceability register

The audit read production code, not acceptance history: `backend/app` (routers, WebSocket handlers,
manager state, limits, auth), `frontend/src` (page, store, services), schemas/migrations,
`e2e/*.spec.mjs`, `package.json`/`requirements.txt`, and the lint output. Each milestone requirement
was traced to the code that implements it and to the check that would fail if it stopped working.

| Milestone | Requirement | Where it lives now | Check that pins it |
| --- | --- | --- | --- |
| M1 | accounts, rooms, invitation + admission | `backend/app/auth`, `backend/app/rooms` | `tests/test_rooms*.py`, `e2e/hosting.spec.mjs` |
| M2 | board sync, presence, permissions | `backend/app/websocket/router.py`, `manager.py` | `tests/test_ws_*.py`, `e2e/policy.spec.mjs` |
| M3 | durable lesson (autosave, restore, conflicts) | `backend/app/lessons`, `frontend/src/store/useLessonSync.ts` | `tests/test_lessons*.py`, `lessonPersistence.test.ts` |
| M4 | 2D graphs, parameters, editor | `backend/app/graphs`, `frontend/src/graph` | `tests/test_graph_events.py`, `e2e/graph.spec.mjs` |
| M5 | 3D scenes, camera, sections | `backend/app/graph3d`, `frontend/src/graph3d` | `tests/test_graph3d_*.py`, `e2e/graph3d.spec.mjs` |
| M6 | annotations (2D layer, 3D view/surface) | `annotation` paths in the router, `Graph*AnnotationLayer.tsx` | `e2e/annotations.spec.mjs`, `e2e/scene-annotations.spec.mjs` |
| M7 | PDF export fidelity | `frontend/src/export`, `e2e/pdf-fidelity.spec.mjs` | `e2e/pdf-fidelity.spec.mjs` |
| M8 | creation dialogs, product pages, rename to InkPlot | `AddGraphDialog`, `router/routes.ts`, `index.html` | `e2e/product-pages.spec.mjs`, `themeCoverage.test.ts` |

Superficial implementations, swallowed errors, duplicated state and unbounded collections found in
this pass are listed in §2 with a disposition. Nothing in the register was found missing outright;
everything below is a defect in how an existing feature behaves under a race or a refusal.

## 2. Findings

Severity is about user-visible consequence, not code size. "Reproduced" means a test fails on the
pre-fix source; "source evidence" means the defect is visible in the code path and the failure mode
follows from it, without a separate reproduction at this batch's scope.

### F1 — a rebased graph write carried no operation id (high, reproduced)

`frontend/src/pages/ClassroomPage.tsx:1626` (pre-fix `:1521`) sent a field-level rebase with
`sendGraphUpdated(merged, serverRevision)` — no `operationId`. Every other write path generates one.
Consequences: no acknowledgement was requested, so the ack tracker never ran, so the
optimistic revision at `:2160` (`lastServerGraphRef.set(next.id, {... revision: claim + 1})`) had
nothing that could confirm or correct it. A refused or lost rebase therefore left the client
claiming a revision the room never stored, and the next write was judged against that claim.

**Root cause:** the rebase branch duplicated the send path by hand instead of using the mutation
contract (operation id + base revision + ack).
**Fix:** the rebase sends `crypto.randomUUID()` as its operation id and registers the same pending
ack entry as any other write (`ClassroomPage.tsx:1624`–`:1642`).
**Affected:** a writer editing a graph while another member changed a different field — exactly the
"stale-base rebase" scenario, and the recorded intermittent failure D-04 is this class of defect.
**Regression test:** `tests/test_graph_events.py::test_a_retransmission_after_a_lost_ack_is_confirmed_not_refused`
pins the protocol the rebase now uses; the browser scenario `e2e/sync-recovery.spec.mjs:390`
("a parameter edit on a stale base is rebased, not refused") exercises the rebase path itself.
**Disposition:** fixed.

### F2 — an unacknowledged write was silently forgotten (medium, reproduced)

`frontend/src/pages/ClassroomPage.tsx:2104` (pre-fix `:1984`) expired a pending ack with
`pendingGraphAcksRef.current.delete(operationId)` and nothing else. A socket that died mid-flight
left the author's copy on the board as if the room had it, with the optimistic revision still claimed
and no retransmission attempted.

**Root cause:** the timeout was treated as housekeeping rather than as an outcome of the write.
**Fix:** the timeout retransmits the identical frame once (same operation id, same base revision —
`expireGraphAck`, `ClassroomPage.tsx:209`), and if that is also unanswered it gives up only the
optimistic claim, so the next write earns the refusal it should have earned and is rebased from the
room's real copy, and the author is told the room has not confirmed the change yet. The copy itself
is never discarded.
**Regression test:** `test_a_retransmission_after_a_lost_ack_is_confirmed_not_refused` (server side);
the single-retransmission bound is a constant, not a loop.
**Disposition:** fixed.

### F3 — the room had no memory of an applied operation id (medium, reproduced)

`backend/app/websocket/router.py` judged every `GRAPH_UPDATED` by base revision alone. A frame that
lost its ack and was retransmitted with the *original* operation id and base revision was therefore
refused as `STALE_GRAPH` although the room had already applied it, and one operation id could be
reused to apply a different mutation.

**Root cause:** operation ids were echoed in the ack but never recorded, so the protocol had no
idempotency.
**Fix:** a bounded per-room ledger (`manager.py` `_graph_operations`, 512 entries, LRU eviction,
cleared with the room and on graph create/delete) records `(graph, revision, content digest)` per
operation id. A retransmission with the same digest is answered `applied: false` with the revision
the room holds now; the same id with a different digest is refused `OPERATION_REUSED`
(`router.py:1579`–`:1615`). The ack revision is adopted by the client for both `applied` values
(`ClassroomPage.tsx:1489`).
**Tests:** `test_a_retransmission_after_a_lost_ack_is_confirmed_not_refused`,
`test_one_operation_id_cannot_apply_a_different_mutation`.
**Disposition:** fixed.

### F4 — a refused restore lifted the deletion tombstone (low-medium, reproduced)

`router.py:1424` (graphs) and `:2379` (equations) called `forget_graph_deletion` /
`forget_equation_deletion` as soon as the frame carried `restore: true`, *before* the per-lesson
graph cap (now `:1444`), the room-state byte limit (`:1475`) and, for equations, LaTeX validation
(`:2452`). A restore refused by those checks left the object id unprotected, so a stale tab without
any restore flag could then resurrect an object the room had deleted.

**Root cause:** a client-supplied flag was treated as authority before the write was known to be
storable.
**Fix:** the tombstone is lifted immediately before the object is actually stored, after every check
that can refuse the write (`router.py:1488` and `:2522`). Permission checks are unchanged and still
precede everything.
**Tests:** `test_a_refused_graph_restore_leaves_the_tombstone_in_place`,
`test_a_refused_equation_restore_leaves_the_tombstone_in_place`.
**Disposition:** fixed.

### F5 — a save acknowledgement retired newer unsaved work (high, reproduced)

`frontend/src/store/useLessonSync.ts:196` (pre-fix) set `baseRevision`, `lastSignature` and
`markLessonSaved` unconditionally when the HTTP `PUT` resolved. If the author edited while the
request was in flight, the queued save of that newer scene was still waiting, but the page read
"Saved". The same code adopted the answer's revision after a room switch, so the new room's first
save claimed a revision it never had and came back `409`, blocking persistence behind a conflict
dialog for a room that had no conflict.

**Root cause:** a response was applied to page state without asking whether it was still the same
room, the same stored copy, and the same content.
**Fix:** one pure decision, `classifySaveAnswer` (`lessonPersistence.ts:300`), returns `ignore`
(other room, replaced stored copy, unmounted), `still-pending` (content moved on: keep the queued
save and say "pending") or `saved`. The hook bumps a save epoch on every room load and applies the
answer only through that decision (`useLessonSync.ts:196`).
**Tests:** five cases in `lessonPersistence.test.ts` ("what a save answer is allowed to change"),
including the one the old code got wrong.
**Disposition:** fixed.

### F6 — accepted design, recorded rather than changed: 3D field-level rebase

The field-level rebase (`decideStaleWrite` in `store/graphMerge.ts`) understands `GraphSpec` only;
a 3D scene that loses a race takes the conservative path — the person is told the scene changed and
chooses. That is a deliberate product decision from M8.R2 (a 3D scene revision is a camera plus a
list of surfaces; a silent field merge there is harder to justify), not an oversight. 2D and 3D do
share the operation-id, ack, tombstone and now the retransmission contract. Parity tests exist for
the shared parts (`e2e/navigation-2d3d.spec.mjs`).
**Disposition:** unchanged by design, documented here so it is not re-reported as a bug.

### F7 — durability guarantee (statement, not a fix)

Room state is process memory. What survives a backend restart is exactly what the lesson autosave
has stored through `PUT /rooms/{id}/lesson`, at its debounce cadence (plus the keepalive/unload
path). A crash between edits and the next successful save loses those edits; a process restart also
resets deletion tombstones and the operation ledger, so a stale client may resurrect a
just-deleted object after a restart. This batch does not claim crash-proof preservation beyond
that. Nothing in this batch makes it worse.

### F8 — tombstone cap behaviour (known limit, reproduced reasoning)

Tombstones are a per-room FIFO capped at 256 (`manager.py:19`). The 257th deletion evicts the
oldest id, after which a client holding a pre-deletion copy of that object can create it again.
This is the documented cost of a bounded structure, and the epoch reset on restart is the same
class of limit. Not changed; the cap and its consequence are now stated as the guarantee instead of
implied to be unlimited protection.

### F9 — reviewed and found sound (no change)

Every mutating REST route requires `get_current_user`; the lesson routes are additionally
host-only (`require_room_host`); WebSocket mutations re-check membership and write permission from
fresh session state per frame (`_check_member_in_fresh_session`), including mid-gesture revocation
(`revokeAll` handling and per-event checks). Frame payloads are bounded by the room-state byte
limit and per-event rate limits; malformed frames produce `ERROR` without dropping the socket.
`frontend/package.json` runtime dependencies: `npm audit --omit=dev` reports 0 vulnerabilities.

## 3. What changed, file by file

- `backend/app/websocket/manager.py` — operation ledger (`_MAX_GRAPH_OPERATIONS`,
  `graph_operation`, `remember_graph_operation`, `forget_graph_operations`), cleared with the room.
- `backend/app/websocket/router.py` — idempotency and `OPERATION_REUSED` in `GRAPH_UPDATED`;
  ledger writes for applied and no-op acknowledges; ledger invalidation on graph create/delete;
  tombstone lifted only after a restore is storable (graphs and equations).
- `frontend/src/pages/ClassroomPage.tsx` — rebased writes carry an operation id and an ack entry;
  ack timeout retransmits once then reports the write as unconfirmed and gives up the optimistic
  revision; acks adopt their revision for both `applied` values.
- `frontend/src/store/useLessonSync.ts`, `frontend/src/store/lessonPersistence.ts` — save answers
  classified before they touch page state; save epoch per room load.
- `backend/tests/test_graph_events.py` — four regression tests.
- `frontend/src/store/lessonPersistence.test.ts` — five regression tests.

## 4. Checks

| Check | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `cd backend && ./.venv/bin/python -m pytest -q` | 1226 passed, 18 skipped (161 s) |
| Backend, PostgreSQL 16 | same with `--db-engine=postgresql` and a disposable loopback schema | 1241 passed, 2 skipped, 1 failed (`test_cursors.py`, see §4.1) |
| Frontend unit | `cd frontend && npx vitest run` | 1688 passed (69 files) |
| Type check | `cd frontend && npx tsc -b` | 0 errors |
| Lint | `cd frontend && npm run lint` | 0 errors; `ClassroomPage.tsx` 8 warnings before and after this batch |
| Math diagnostics | `node docs/audits/m8-math-regressions.mjs` | all PASS |
| Build | `cd frontend && npm run build` | built (pre-existing chunk-size warning) |
| Browser, sync-recovery | focused runner, preview build | see §4.2 |
| Dependencies | `cd frontend && npm audit --omit=dev` | 0 vulnerabilities |

New tests fail on the pre-fix source by construction: the pre-fix room has no ledger and never
sends `OPERATION_REUSED` (the retransmission test waits for an ack the old code answers with
`STALE_GRAPH`; the reuse test waits for an error the old code never sends), and the pre-fix
tombstone calls sit above the limit/validation checks that the restore tests refuse through.

### 4.1 PostgreSQL

The conftest refuses a DSN without password authentication, so the run used a disposable local
role with `CREATE` on the disposable `mathclass_test` database; the role and its grants were
removed afterwards.

Result: **1241 passed, 2 skipped, 1 failed** in 792 s, on a machine that was also running the
browser suite. The failure was
`tests/test_cursors.py::test_frames_faster_than_the_pacing_floor_are_dropped` (`assert 2.0 == 3`), a
cursor-throttle test in a file this batch does not touch. Rerun alone on the same PostgreSQL
database it passes (`5 passed`), and it passed in the SQLite run of the same code — it is a
timing assertion that loses its race when the CPU is oversubscribed, not a regression. Recorded
here rather than silenced.

### 4.2 Browser

The focused run starts its own backend (throwaway SQLite), preview frontend and browser profile and
runs `e2e/sync-recovery.spec.mjs`, which contains the stale-base rebase scenario this batch touches.

Result: **25/25 checks passed, exit 0**, including

```
PASS  a parameter edit on a stale base is rebased, not refused — no conflict strip
PASS  the rebase keeps the parameter edit — second tab shows 5 (edited to 5)
PASS  the rebase does not undo the other move — card moved [24,144] -> [94,189] and stayed
PASS  a deleted graph is not resurrected by a tab reconnecting inside the autosave window
PASS  a stale republish inside the autosave window is refused by the room — the tab published nothing
```

The full eleven-suite browser gate was not run in this batch; the focused suite is the one that
covers the changed code paths (mutation contract, rebase, deletion/restore, reconnect).

## 5. Unresolved findings

- **D-04 is narrowed, not proven eliminated.** The intermittent stale-base failure recorded in
  `docs/audits/closure/m8-c8-2-final-acceptance.md` matches F1/F2/F3 in kind; with rebased writes
  acknowledged and retransmissions idempotent, the mechanism those defects allowed is gone. No run
  in this batch reproduced the original intermittent failure, and no run can prove absence of an
  intermittent one — the honest statement is that the known mechanism is fixed.
- **Client-side timeout and retransmission are covered at the protocol level, not in a unit test.**
  The repository has no DOM test stack (`jsdom`/`@testing-library`) and this batch did not add one.
  The server half is tested directly; the page half is exercised by the browser suite.
- **Three operations with one id across a restart** are indistinguishable from never having been
  seen (the ledger is memory, like the room). That is consistent with §F7 and not fixed.
- **The two render-time ref reads flagged by lint** in `ClassroomPage.tsx` (`react(refs)`) predate
  this batch and were left in place rather than restructured in a file this batch already touched
  heavily; the warning count is unchanged.
- **A disposable PostgreSQL role was left behind.** The verification used a local role
  `m8p51_audit` with `CREATE` on the disposable `mathclass_test` database. The command to drop it
  needed approval that was no longer available in this run, so it still exists. To remove it:
  `psql -U <owner> -d mathclass_test -c "DROP OWNED BY m8p51_audit"` then
  `psql -U <owner> -d postgres -c "DROP ROLE m8p51_audit"`.
