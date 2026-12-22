# Closing the snapshot-to-live gap

**Scope:** admitted-room WebSocket handoff, not a new synchronization protocol. Baseline `5e57cce358df` on the isolated local repair branch. No production accounts or external services used.

## What actually failed

On the ordinary WebSocket route, a slow initial send left an admitted socket neither registered nor receiving updates. In a disposable three-account room a writer made one ordinary stroke. The host got it; the late viewer never did. The failure was reproduced separately **before the initial snapshot send** and **during initial hand-state send**. An explicit later board request or reconnect could obtain current state, but the old normal join did not request one automatically; an unchanged native version alone would not detect mathematics-only edits. The two targeted baseline regressions failed in 0.66 seconds. A synthetic sequence that explicitly snapshots, awaits and only then calls bare `connect` continues to model the old order, not the new application route.

## Handoff and bounds

- Admit once, reserve one capacity slot, capture and freeze both state frames without yielding. Broadcasts occurring after subscription enter the joiner's FIFO even before its first frame has reached the network. The joining user isn't reported as online to peers until promotion.
- Deliver frozen board snapshot, frozen hand queue, then ordered pending broadcasts. An empty queue and promotion to regular fan-out happen on the same event-loop turn. No global lock is held during socket I/O. Active peers receive ordinary traffic while the joiner is blocked.
- Count joining, waiting and active sockets together for capacity, without double-counting promotion. A new socket may send its first normal frame early: retain only that frame and process it once through existing validation and session checks after promotion.
- 32 FIFO frames / 1,250,000 serialized bytes per joining socket, plus at most one frame already being sent; normal existing board size limits remain. The initial delivery/drain deadline is 12s. On overflow or timeout a fresh connection is required, not a partial board. A failed handshake, disconnect, end, member removal, logout, or cancellation releases the reservation and queue.
- After promotion, recompute presence. Only the new socket receives the private completion receipt (its lease, exact epoch, observed lesson revision, layer revisions, tombstones and Clear information). The frontend waits for this receipt before comparing live and durable scenes. Ordinary explicitly requested snapshots and older server snapshots still work.

## Verification map

| Requirement | Exercised evidence |
|---|---|
| Concurrent ordinary edits, no later edit needed | `backend/tests/test_join_snapshot_handoff.py`: two real ASGI write barriers × native, equation, graph, graph mark, removal of equation/graph/mark, hand raise, permission change and Clear. The actual witness and the joining client receive precisely one identical event; both initial frames are in order. Collection revision, deletion/Clear evidence, lease and actual online membership are checked against authority. |
| Interrupted/removed viewer, early inbound action | The actual route releases a held disconnected viewer's slot, reconnects with fresh authority, and takes an early ordinary raise-hand once only. A host removing the viewer during delivery closes it and a new invitation returns to waiting, not live. |
| FIFO, bounded failures and four-socket accounting | `backend/tests/test_join_handoff_limits.py`: queued during snapshot **and** drain; a stalled viewer does not stall a live peer; frame count and byte overflow, timeout, cancellation, ended room, removed member and account revocation; fresh reconnect, empty registries, mixed waiting/active/join capacity and same-account tabs. Existing backpressure and waiting-room suites are controls. 41 combined focused tests passed (7.06s). |
| Real product host/writer/viewer | `node e2e/r4-production-join-handoff.mjs`: real locally built bundle served by FastAPI; separate Chrome contexts; server-side test fixture holds one real transport send. Writer creates a graph through the visible editor; host renders it before the barrier releases. No further gesture or second snapshot. After 850ms of silence all three DOMs hold the same exact graph IDs; viewer's frame/record and collection revisions match the host's. |
| Measured runs | At `BOARD_SNAPSHOT`: `grf_5890d000-aec9-40e4-819b-7394979c28db`, record 1 / collection 1 / native 0; while held, writer action → rendered host 200ms. At `HAND_STATE`: `grf_91105f78-b2ad-4121-9d8a-742175f01d5a`, record 1 / collection 2 / native 0; 116ms. Both included fresh three-user presence and zero page exceptions. Single local observations, not a network SLA. |

## Exact final gates and limits

The frontend control suite initially found one obsolete assertion tied to the literal spelling of a state setter (1,956 passed, 1 failed). It was replaced with tests of the actual per-socket recovery decision: matching and early receipts, other leases, duplicate receipts, and ordinary/legacy snapshots. The page uses this same gate, after applying snapshot data. No backend code changed after its full verification.

| Final local gate | Result |
|---|---|
| Full backend, SQLite | 1,347 passed; 18 PostgreSQL-only cases skipped; 12 warnings (76.24s). |
| Full backend, disposable PostgreSQL 16 | 1,365 passed; 12 warnings (87.89s). Authenticated loopback-only cluster was shut down after the suite. |
| Frontend unit tests and TypeScript | 1,958 passed / 82 files, one worker (9.64s); `tsc -b` exited 0. |
| Lint | 0 errors, 81 warnings; exact per-file/per-rule counts match the R3 baseline. |
| Final exact browser rerun | Graph `grf_2c1f4993-97f5-4106-b66b-ee11434e6dd6` at collection 1 with initial snapshot held; graph `grf_17590d03-ff6c-4b82-bbdc-17c9b4bdc9f8` at collection 2 with hand-state held. Both record revisions 1, native revision still 0. Writer action to host render: 258ms / 112ms. Three identical rendered boards after silence; zero page errors. |
| Prior recovery browser control | All eleven checks passed against the newly built bundle: delayed snapshot, autosave/manual save, real crash/restart, isolated tab drafts, real missing-image PDF/repair, Leave/End and cross-tab account transition. No data was shared before confirmed recovery. |

**Local R4 verdict:** pass. Does not establish hosted CI, physical Safari, large-room latency, or the final M8 verdict; no other milestone work or deployment. The fixed handoff assumes the existing room manager's single event-loop/single process architecture; it does not add a cross-process pub/sub service. Exact timestamps are local lab samples, not remote-network benchmarks.
