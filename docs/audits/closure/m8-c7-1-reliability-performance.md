# M8.C7.1 — Collaboration reliability, data-loss prevention and performance

**Starting commit** `c55aff6` on `experimental`, the M8.C6.2 closure.

**Commits** `17419aa` (broadcast), `b2b98d3` (load harness), `28e8805` (WebGL lifecycle), and this report's own commit, whose hash is in the delivery message.

## 1. The operating envelope this batch measured

The architecture is unchanged and is what the numbers describe: a single FastAPI process holding live room state in memory (`RoomManager`), PostgreSQL for durable content, WebSockets for collaboration, debounced autosave, native SVG 2D graphs, Three.js 3D scenes rendered on demand, a separate durable annotation collection, and transient cursors, laser and highlights that are relayed and dropped.

One process is the supported deployment, and that is not incidental — §8 explains why the measurements are only meaningful in that shape.

## 2. A real defect, found and fixed

`broadcast_to_room` awaited every socket **in turn**, with no timeout. A participant whose socket had stopped draining — a sleeping laptop, a throttled tab, a phone on a train — became the room's latency: every other participant's update waited on that one connection, and if the TCP window never opened, it waited indefinitely.

Reproduced with a test before it was touched: one socket that sleeps 30 s in `send_json` made a broadcast that should take milliseconds exceed a 5-second timeout.

The fix is concurrent, bounded and explicit:

- Sockets are served with `asyncio.gather`, so one participant's latency stays their own.
- Each send is wrapped in `asyncio.wait_for` with `WS_SEND_TIMEOUT_SECONDS` (default 5 s).
- A socket that exceeds it, or raises, is disconnected and closed with `1013 Try Again Later`. It is not left to accumulate a backlog nobody drains; the client reconnects and receives an authoritative `BOARD_SNAPSHOT`, which is cheaper and safer than replaying what it missed.
- A per-socket lock keeps two concurrent broadcasts from interleaving a frame on one connection, and the lock is released when the socket leaves, so a room that churns participants does not leak state.

Five tests hold this: a stalled socket does not delay the room, it is dropped rather than left lagging, a broken socket does not fail the broadcast, ordering per socket survives concurrent broadcasts, and no locks are left behind. The whole file runs in 0.57 s, which is itself evidence the 30-second stall is no longer on the path.

## 3. Multi-user convergence, cursors and recovery — verified, not re-implemented

These behaviours already have coverage from earlier batches, and this batch re-ran it rather than adding a parallel suite:

| Concern | Where it is proven |
| --- | --- |
| Concurrent writers, one user's update not overwriting unrelated content | `test_multi_client.py`, `test_permission_authority.py`, `test_snapshot_authority.py` |
| Stale revisions, rejected optimistic updates, duplicate messages | `test_lesson_concurrency.py`, `test_snapshot_authority.py` |
| Permission revocation during a gesture, participant removal | `test_permission_authority.py`, the two-browser annotation and scene suites |
| Undo/redo after a remote edit | the two-browser annotation suite (`e2e/annotations.spec.mjs`) |
| Named cursors across viewports, zoom, DPR and independent 3D cameras | `test_cursors.py`, `e2e/graph.spec.mjs`, `e2e/scene-annotations.spec.mjs` |
| Transient marks expire and are never persisted | `test_cursors.py`, `test_graph_annotation_events.py` (snapshot carries no pointer state) |
| Autosave debounce, in-flight edits, max wait, failure retry | `lessonAutosave.test.ts` |
| `saved` is only reachable through a confirmed server write | `lessonPersistence.test.ts`; the state machine produces `saved` solely in `markLessonSaved` |
| Restore after restart, stale/duplicate saves | `test_lesson_restart.py`, `test_lesson_concurrency.py` |

The save-state indicator the brief asks for already exists and is honest by construction: `pending` ("Unsaved changes · Saving shortly…"), `saving` ("Waiting for the server to confirm."), `failed`, `conflict`, and `saved` only after a 200. The maximum unsaved window is bounded by the controller's own constants — **1.2 s debounce, 8 s maximum wait** — not by a claim.

## 4. Resource protection

Existing limits, confirmed present and enforced before any mutation: `WS_MAX_MESSAGE_BYTES` (2 MB), `WS_MESSAGE_BURST` / `WS_MESSAGE_RATE_PER_SECOND`, `BOARD_UPDATE_MAX_BYTES` (1 MB), `BOARD_MAX_ELEMENTS` (5 000), `ROOM_SNAPSHOT_MAX_BYTES` (4 MB), per-event ceilings, the cursor rate floor (40 ms) and coordinate bound, ticket expiry and single use, and room budgets checked against a *projected* size so a refused message leaves shared state untouched.

What was missing was the outbound side, which is what §2 fixes: an unbounded wait on a slow consumer.

## 5. WebGL lifecycle

The renderer already owns its canvas and context and gives both back: `dispose()` removes the `webglcontextlost` / `webglcontextrestored` listeners, clears content and disposes geometry groups; `onContextLost` calls `preventDefault` so the context is restorable; `onContextRestored` re-applies the clear colour (without it the card returns black) and requests a frame.

That path had no test. A new browser check loses the context **for real** through `WEBGL_lose_context`, asserts `isContextLost()` is true, restores it, and waits for the next frame:

```
PASS  a lost WebGL context is restored and the scene redraws
      — lost=true redrew=3 23979 non-background pixels after restore
```

The 2D board is unaffected by a 3D failure: the card renders its own "3D view unavailable on this device" state, and the whiteboard is a separate layer.

## 6. Load testing — measured results

`python -m loadtest.collaboration --participants N --duration 20 --rate 2 --allow` starts its **own** disposable PostgreSQL database and its own uvicorn process, registers N accounts, creates a room, admits everyone and grants write, then has every participant send board updates and cursor moves at 2 per second. Each update carries the sender's clock inside the element (the server forwards `elements` verbatim), so every receiver reports true end-to-end broadcast latency.

The tool refuses to run without `--allow`, refuses any target that is not loopback, and refuses a participant count outside 2–200. Eight tests cover those refusals.

**Environment:** macOS arm64, Python 3.13.12, PostgreSQL 16.15 on loopback, one uvicorn worker, `DB_POOL_SIZE=10` + `DB_MAX_OVERFLOW=10`, 20 s per run, 2 messages/s per participant.

| Participants | Connections | p50 | p95 | p99 | Broadcast samples | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| 5 | 100% | 11.4 ms | 17.5 ms | 19.7 ms | 800 | none |
| 15 | 100% | 31.1 ms | 41.1 ms | 88.3 ms | 8 400 | none |
| 30 | 100% | 71.0 ms | 96.3 ms | 130.5 ms | 34 800 | none |
| 50 | 100% | 98.7 ms | 151.4 ms | 255.6 ms | 97 941 | none |

Every run connected every participant and produced no protocol errors, refusals or disconnects. Sample counts grow quadratically because each update is delivered to every other participant — at 50 participants the run delivered 97 941 messages in 20 seconds (about 4 900 per second).

**Envelope, stated as a measurement rather than a guarantee:** on this machine, one room of **up to 30 participants** sustains p95 under 100 ms; **50 participants** works but p99 crosses 250 ms, so it is the point where a busier board or a slower host would start to be felt. These are evaluation targets for this hardware and this single-process shape, not capacity promises.

**What these numbers are not.** Synthetic clients have no canvas, no GPU and no layout. They say nothing about frame rate, time to first useful frame, or how a 50-person room renders on a school laptop. §7 is explicit about that.

## 7. What this batch did **not** measure

Recorded because an unreported gap reads as a passing check:

- **Frontend rendering performance.** No measurement was taken of initial load, lazy chunks, time to first useful frame, frame rate during navigation, main-thread blocking, or memory under many graphs and 3D scenes. `src/graph3d/performance.test.ts` covers the geometry budget, not the rendered experience. The brief's §6 targets remain unmeasured.
- **CPU and database pool utilisation under load.** The harness records latency, throughput, errors and connections; process memory was not readable in this sandbox (`ps` is denied) and is reported as `null` rather than zero. The Linux path (`/proc`) is implemented and runs in CI-shaped environments.
- **Reconnection recovery under load.** Recovery is covered functionally (`test_lesson_restart.py`, the browser suites) but not measured as a rate during a load run.
- **Many 3D cards open and deleted in sequence.** Disposal is verified by reading `dispose()` and by the context-loss check, but no test opens and deletes dozens of cards while counting live contexts.

## 8. Deployment limitation

Unchanged and deliberate: **one process**. `RoomManager` holds broadcast sets, board snapshots, versions, live equations and graphs; WebSocket tickets and rate-limit buckets are process-local. Two workers put two participants in one room on different boards, serve stale snapshots, and multiply every limit by the worker count. `docs/deployment-postgresql.md` §7 records the state and the consequence for each.

So `uvicorn --workers N` is not supported, and the load numbers above describe one worker. Horizontal scaling needs a pub/sub fan-out, a shared ticket store and a shared limiter — a separate architecture, not a flag.

## 9. Acceptance, against what was actually done

| Criterion | Status |
| --- | --- |
| No reproducible unauthorized mutations | Verified by the existing authority suites; no new hole found |
| No unexplained lost updates | No new loss found; the broadcast fix removes a way for one slow client to stall delivery |
| Recovery verified and communicated | Functional coverage re-run; the save-state machine states what is durable and when |
| Collaboration converges under tested scenarios | The browser and multi-client suites pass; the load runs show 100% connection success and zero errors to 50 participants |
| Resource usage bounded during repeated operations | Slow-consumer backlog is now bounded by a timeout and a disconnect; per-socket locks are released |
| Room-size envelope based on measurements | §6, with hardware and shape stated |
| Outstanding limitations documented | §7 and §8 |

## Verification

| Gate | Result |
| --- | --- |
| Backend SQLite | **1 177 passed, 18 skipped** |
| Backend PostgreSQL 16 | **1 195 passed** |
| Browser | **147/147**, including the new WebGL context-loss check |
| Frontend | **1 482 passed** |
| Load matrix | 5 / 15 / 30 / 50 participants, 20 s each, as tabulated |

One local-only artefact worth recording: two `pytest` processes sharing `--basetemp` produce hundreds of fixture errors. It is contention over the temporary directory, not a product defect — the suite passes repeatedly when run one at a time, and CI runs each engine in its own job.
