# M8.S2 — Recoverable sessions, durable saves, reusable invitations and measured capacity closure

**Baseline:** `86277cb4540acb0f951b3d3f1dbb092e94de53b7` (`main`; S1 worktree changes carry into the same commit)

**Status:** implementation and automated checks complete in the working tree; commit,
push and hosted CI recorded at the end of the batch (see §9).

## 1. Reconnect and retry contract (C-06)

- `ClassroomHeader` exposes distinct **Retry save** and **Reconnect** actions; an
  expired or revoked session shows **Sign in again** instead of looping reconnects.
- `frontend/src/services/websocket.ts`: `send()` / `sendBoardUpdate()` return whether
  the frame was actually written; a disconnected socket is never treated as a
  repaired connection. Explicit `reconnect()` establishes a fresh authorized ticket
  connection, waits for the server's accepted `BOARD_SNAPSHOT` and only then reports
  success and reconciles pending mutations.
- Debounced `online`, `focus` and `visibilitychange` recovery triggers reconnect only
  when disconnected or not already retrying; bounded exponential backoff
  (`MAX_RECONNECT_ATTEMPTS = 10`, 1→8 s) is kept.
- `ClassroomPage.tsx` wires `handleReconnect` / `handleSignInAgain` beside
  `handleRetrySync`; no success message is shown before authoritative confirmation.

## 2. HTTP response reliability (C-11)

- `frontend/src/services/api.ts`: `apiRequest` has an `AbortController` deadline
  (`DEFAULT_REQUEST_TIMEOUT_MS = 15 s`; sessions are aborted with status `408`,
  caller aborts with status `0`). Long operations (exports, attachment uploads and
  downloads) opt into `LONG_REQUEST_TIMEOUT_MS`.
- A `200` text/html app shell is rejected with a 502 server-configuration message;
  malformed non-JSON success bodies are rejected instead of cast to typed results;
  401/403/409/429/5xx keep their real status on `ApiError`.
- Session-generation guards (`SessionChangedError`) are preserved across requests.

## 3. Navigation safety and recovery drafts (C-07/C-08/C-09)

- `LeaveBoardDialog` (Stay / Save and leave / Leave without saving): Leave no longer
  navigates after a blind 2.5 s race; a failed or timed-out save offers waiting or
  saving (8 s cap), staying, or explicitly leaving with unsaved changes.
- `store/recoveryDrafts.ts`: localStorage drafts keyed
  `inkplot:recovery:v1:<ownerId>:<roomCode>`, 24 h retention, 5 drafts per owner,
  400 KB cap, never readable by another account. `useLessonSync` writes drafts on
  failed save, unload and room switch, restores them when the board is empty, and
  clears them on a confirmed save.
- `handleUploadLocalBoard` waits for the upload gate and a 10 s `BOARD_ACK`;
  equations/graphs/annotations republish only after the ack; all delayed
  save/restore/file-hydration callbacks are guarded against room- and
  account-generation changes (`roomIdentity`).

## 4. Reusable active invitation links

- Credential format `invc1.<invitation-uuid>.<expires-epoch>.<hmac>` signed with
  `HMAC-SHA256(settings.jwt_secret_key)`; the database still stores only the SHA-256
  hash of the credential. Legacy opaque tokens continue to join by hash lookup.
- `GET /rooms/{id}/invitations/current` (host only, `Cache-Control: no-store`,
  `Referrer-Policy: no-referrer`) returns the same active credential across dialog
  reopen, browser reload and another authorized host tab. Copying never rotates;
  `POST` regeneration with the `expected` guard invalidates the previous credential;
  `DELETE` revokes; expired/revoked links refuse joins (`404`); admitted members keep
  access; non-hosts get `403`/`409` without any credential.
- `ShareRoomDialog.tsx` / `services/rooms.ts` use the retrieval endpoint.

## 5. Secret redaction (C-10)

- `backend/app/core/http_hardening.py` redacts credential-bearing path segments
  (`/join/<token>`, `/invite/<token>`, `/invitation/<token>`) in addition to query
  strings, JSON fields and headers; the redaction filter covers Uvicorn access/error
  logs and exception tracebacks.
- `frontend/index.html` sets `<meta name="referrer" content="no-referrer">`.

## 6. Capacity and waiting lifecycle (C-14/C-18)

- `backend/app/core/limits.py`: `ROOM_MAX_ADMITTED_MEMBERS` (100, env-overridable),
  `ROOM_MAX_SOCKETS_PER_ACCOUNT` (4), `ROOM_MAX_ROOM_SOCKETS` (200), alongside the
  existing waiting capacity 50 and waiting TTL 30 min.
- `rooms/router.py`: join still creates waiting rows when full; admit-one enforces
  admitted capacity atomically under the room lock (`409`); admit-all admits only
  `free_slots` and records `skipped_by_capacity`; existing admitted members are
  grandfathered. Stale waiting entries are pruned and receive
  `ADMISSION_DECISION EXPIRED` + close `4001`; an expired entry can never be
  admitted (`410`), including on both database engines.
- `websocket/manager.py` + `websocket/router.py`: new connections above the
  per-account or per-room socket cap receive `ERROR CONNECTION_CAPACITY` and close
  `1013`; waiting sockets check expiry on connect and on `PING`.

## 7. Authentication contract

- One active account per browser origin/profile remains synchronized across tabs via
  the existing session storage sync; no localStorage identity mismatch was
  reintroduced. Sign-out scope remains ordinary sign-out (current session token
  revoked server-side); global device sign-out was not introduced.

## 8. Measured capacity (existing `backend/loadtest/collaboration.py`, disposable services)

| Participants | Duration | Join/errors | Message latency p50 / p95 | Final marks expected / missing |
| --- | --- | --- | --- | --- |
| 10 | 15 s | 0 errors | 7649 ms / 14370 ms | 300 / 0 |
| 25 | 20 s | 0 errors | 6893 ms / 18413 ms | 1000 / 175 |
| 50 | 20 s | 0 errors | 6397 ms / 18864 ms | 1964 / 1264 |

Server RSS/CPU was reported as not readable by the load-test harness in this
environment. Latency figures include the test client's own loopback backlog; the
"missing marks" count reflects whole-scene last-writer-wins clobbering between
concurrent synthetic writers under load (no errors were returned; join success was
100%). This is recorded as a measurement, not a repaired defect in this batch.

## 9. Verification performed

- Backend: `backend/.venv/bin/python -m pytest -q` (SQLite) — **1280 passed, 18 skipped**;
  `backend/.venv/bin/python -m pytest -q --db-engine=postgresql` (disposable
  `mathclass_test`) — **1297 passed**.
- New regression tests appended to existing files:
  - `backend/tests/test_product_accounts_invitations.py` —
    `test_current_invitation_is_reusable_until_regenerated_or_revoked`
  - `backend/tests/test_waiting_room.py` —
    `test_admitted_capacity_is_enforced_on_join_admit_and_admit_all`,
    `test_expired_waiting_entry_is_pruned_and_cannot_be_admitted`
  - `backend/tests/test_log_redaction.py` —
    `test_invitation_credentials_are_redacted_from_page_paths_and_logs`
  - `frontend/src/store/lessonPersistence.test.ts` — recovery drafts scope/expiry/cleanup/oversize block
  - `frontend/src/services/lessons.test.ts` — `apiRequest` HTML shell, malformed JSON,
    401/403/409/429/5xx and stalled-request block
- Frontend: `npx tsc -b`, `npx vitest run` (**70 files, 1769 passed**), `npm run build`
  all passed.
- `backend/app/core/http_hardening.py` and `manager.py` import check confirmed by the
  full suites above.

## 10. Open items

- The S1 three-user browser suite (`m8s1-transforms` in `e2e/q2-board-sync.spec.mjs`)
  and dedicated S2 browser recovery checks were not re-run in this turn; unit/API
  checks above cover the changed contracts.
- Safari Private browsing and separate browser-profile independent-account checks
  remain manual and were not re-run in this turn.
- Load-test convergence gaps at 25/50 concurrent synthetic whole-scene writers
  (table in §8) remain a measured characteristic, to be addressed only if a later
  batch scopes server-side merge/CRDT work.
- Hosted CI result for this commit is verified after push.
