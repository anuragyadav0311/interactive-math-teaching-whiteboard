# M8.S2 — Recoverable sessions, durable saves, reusable invitations and measured capacity closure

**Baseline:** `86277cb4540acb0f951b3d3f1dbb092e94de53b7` (`main`; S1 worktree changes carry into the same commit)

**Status:** implementation and automated checks complete on `main`; follow-up
reconciliation and final bounded convergence evidence are in §8–§11. Hosted CI is
pending (not pushed; Dot owns `main` and hosted CI).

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

### 8.1 Follow-up diagnosis and fixes (2026-12-18)

The earlier table (0/175/1264 missing) was taken before the final merge-contract
fix and the load-test fixes below. On final code the remaining losses were caused
by the load test, not the server merge:

- `backend/loadtest/collaboration.py` cancelled/closes each synthetic client
  before the server drained its final queued frames, and stopped consuming
  incoming broadcasts during the flush. It now drains broadcasts and waits for an
  acknowledgement of each client's final mark before disconnect.
- Each synthetic mark kept its transient `sentAt` only for one send, so replaying
  the scene after merge produced stale echoes that were counted as conflicts and
  inflated latency; marks now keep their creation stamp and latency samples the
  newest stamp of the triggering write.
- The client JSON-parsed every full-scene broadcast, saturating its event loop at
  50 participants; the hot receive path now reads only the compact envelope type
  and newest `sentAt` without decoding the whole elements array.
- The convergence probe read a snapshot immediately after clients stopped; it
  now polls `BOARD_REQUEST` for a bounded 20 s settle window while preserving the
  exact expected-mark threshold (`missing` must be `0`).
- `backend/app/websocket/manager.py` serializes one broadcast frame and sends it
  as text to all WebSocket recipients instead of running `json.dumps` per socket.

Final bounded measurements on final code (`--duration 8 --rate 2 --allow --json`,
isolated disposable PostgreSQL service, sequential runs on the developer Mac):

| Participants | Duration | Join success / errors | Message latency p50 / p95 | Final marks expected / missing | Settle wait (exact) |
| --- | --- | --- | --- | --- | --- |
| 10 | 8 s | 1.0 / none | 66.8 ms / 84.0 ms | 160 / 0 | 15.827541996259242 ms |
| 25 | 8 s | 1.0 / none | 132.9 ms / 312.4 ms | 400 / 0 | 9.394874999998137 ms |
| 50 | 8 s | 1.0 / none | 878.0 ms / 3378.4 ms | 800 / 0 | 10.583124996628612 ms |

Convergence passes all acceptance thresholds: 100% join success, zero protocol
errors and zero missing marks at 10/25/50 participants. The 50-participant p95
delivery latency remains dominated by O(n²) full-scene fan-out (existing
protocol); that is a capacity characteristic recorded for a future incremental
sync batch, not a lost-mark defect.

## 9. Verification performed

- Backend: `backend/.venv/bin/python -m pytest -q` (SQLite) — **1283 passed, 18 skipped**;
  `MATHCLASS_TEST_POSTGRES_URL=postgresql+psycopg://mathclass_ci:local-ci-only@127.0.0.1:5432/mathclass_test backend/.venv/bin/python -m pytest -q --db-engine=postgresql`
  (disposable `mathclass_test`) — **1301 passed**.
- `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` — PASS (CI backend
  regression probe).
- New regression tests appended to existing files:
  - `backend/tests/test_product_accounts_invitations.py` —
    `test_current_invitation_is_reusable_until_regenerated_or_revoked`
  - `backend/tests/test_waiting_room.py` —
    `test_admitted_capacity_is_enforced_on_join_admit_and_admit_all`,
    `test_expired_waiting_entry_is_pruned_and_cannot_be_admitted`
  - `backend/tests/test_log_redaction.py` —
    `test_invitation_credentials_are_redacted_from_page_paths_and_logs`
  - `backend/tests/test_loadtest_guards.py` —
    `test_convergence_missing_ids_reports_only_absent_expected_marks`,
    `test_raw_broadcast_scan_reads_type_and_newest_stamp`
  - `backend/tests/test_broadcast_backpressure.py` —
    `test_broadcast_serializes_one_frame_for_all_text_sockets`
  - `frontend/src/store/lessonPersistence.test.ts` — recovery drafts scope/expiry/cleanup/oversize block
  - `frontend/src/services/lessons.test.ts` — `apiRequest` HTML shell, malformed JSON,
    401/403/409/429/5xx and stalled-request block
- Frontend: `npm run lint` (82 warnings, 0 errors), `npx tsc -b`, `npx vitest run`
  (**70 files, 1771 passed**), `npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts`
  (**6 files, 55 passed**), `node docs/audits/m8-math-regressions.mjs` (PASS), `npm run build`
  all passed.
- `backend/app/core/http_hardening.py` and `manager.py` import check confirmed by the
  full suites above.

## 10. Open items

- Browser-level click-throughs for the ordinary sign-in return/create, classroom
  return, dashboard and registration flows are NOT RUN in this follow-up (the
  installed/managed browser checker was explicitly excluded, and the existing
  port-3000 process/credentials were untouched). Non-browser HTTP reconciliation
  passed 11/11 on a disposable T7 preview (see §11).
- The S1 three-user browser suite (`m8s1-transforms` in `e2e/q2-board-sync.spec.mjs`)
  and dedicated S2 browser recovery checks were not re-run in this turn; unit/API
  checks above cover the changed contracts.
- Safari Private browsing and separate browser-profile independent-account checks
  remain manual and were NOT RUN.
- Hosted CI is pending: no push or dispatch was performed (Dot owns `main` and
  hosted CI). Local commit is on `main`; exact SHA is recorded in the handoff reply.
- 50-participant p95 delivery latency remains high due to O(n²) full-scene
  fan-out; convergence is fixed (0 missing marks), and incremental sync remains a
  future capacity optimization.

## 11. M8.S2 final-code follow-up reconciliation

Isolated disposable preview on T7 (`e2e/lib/stack.mjs` preview mode, throwaway
SQLite database and build directory under `.tmp-s2-verify`, removed after use):
11/11 non-browser checks passed.

- Registration: `POST /auth/register` returned `201` with a token and issued a
  synthetic fixture account.
- Sign-in return/create: `POST /auth/login` returned a token, `GET /auth/me`
  matched the account, `GET /login?next=%2Fcreate` served the built page
  (`Sign In | InkPlot`, HTTP 200), `POST /rooms` created a room, and `/create`
  served its built document.
- Classroom return: `GET /rooms/{code}` returned the created room, the
  `/classroom/{code}` URL served the built app shell (HTTP 200), and
  `/login?next=%2Fclassroom%2F{code}` served the built login document.
- Dashboard: `GET /rooms` listed the created room and `/dashboard` served the
  built dashboard document.
- These results reconcile the continuation preview claims against the QA failure
  list at the HTTP/document level; actual browser DOM interactions remain NOT RUN.

### CI job mapping (final code)

| CI job | Equivalent safe local check | Result |
| --- | --- | --- |
| Backend (SQLite) | `backend/.venv/bin/python -m pytest -q` | PASS — 1283 passed, 18 skipped |
| Backend regression probe | `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | PASS |
| Backend (PostgreSQL 16) | `MATHCLASS_TEST_POSTGRES_URL=... mathclass_test backend/.venv/bin/python -m pytest -q --db-engine=postgresql` | PASS — 1301 passed |
| Frontend (npm ci, lint, type-check, build) | `npm run lint`, `npx tsc -b`, `npx vitest run`, audit diagnostics, `node docs/audits/m8-math-regressions.mjs`, `npm run build` | PASS |
| Browser (graph scenarios) | Browser checker excluded by instruction; non-browser disposable preview HTTP checks in §11 | NOT RUN (browser); PASS (HTTP 11/11) |
| Fresh Docker Compose startup | No compose files changed; stack not started on this Mac | NOT RUN |
| Dependency drift report | Not run (non-blocking, no dependency changes) | NOT RUN |

### Authorization review

Static review only; no vulnerability or authorization-bypass tests were run or
expanded. The changes keep existing host/writer/viewer membership checks intact:
`broadcast_to_room` still sends only to admitted authorized recipients, board
updates still pass membership and permission checks before merge/apply, and the
load-test changes use only accepted synthetic member accounts and the ordinary
authorized protocol.

## 12. M8.S1–S3 hosted CI invitation follow-up

**Status: Pending CI.** The handoff reported GitHub run `50286381519` for
`fe529c7bd434e08f1db279ef4be0d90c08e67caf` passed five of six jobs, including
PostgreSQL and fresh Docker startup. Browser job `155105282291` failed its
product-page invitation checks. The run was not retrieved or dispatched in
this follow-up.

Three causes were found by comparing the UI, fixture and server contract:

- The browser fixture expected the old active-but-unrecoverable link status after
  classroom navigation. S2 requires the authorized host to recover the same
  active URL without rotating it. `ShareRoomDialog` already retrieves it from
  the host-only current-invitation endpoint. The fixture now asserts the same
  copyable URL and zero invitation writes after navigation.
- Immediately after confirmation the fixture returned the previous textarea's
  value while regeneration was still pending. It now asserts that confirmation
  precedes any write, waits for a different URL with Active status and an enabled
  Copy control, and requires exactly one regeneration write. It also checks that
  the replacement opens the original classroom and that the second authorized
  host context retrieves that same replacement before revoking it.
- The join page retained the legacy undotted token validation and the pasted-URL
  extractor stopped at the first period. Both blocked the issued `invc1` format
  before the server could return its expired/revoked-link response. The shared
  `extractInviteToken` and `isInvitationToken` functions now preserve the complete
  case-sensitive URL segment and accept the two supported formats. The form and
  authenticated store use the same format check. Tests cover raw/pasted links,
  legacy tokens, ordinary invalid input and the sign-in continuation. The
  expiration fixture also requires exactly one expired invitation row and waits
  for the join page before submitting. The rejection assertions are retained.

The backend was unchanged. Static review confirms that host authorization,
expected invitation versions, signature and hash matching, revocation,
expiration, admission and email-domain checks remain server-side. Existing
ordinary invitation, waiting-room and domain-policy functional tests were run.

### Final local checks

All temporary and cache paths were on the T7 checkout. Commands below use
`rtk env TMPDIR="$scratch/tmp" XDG_CACHE_HOME="$scratch/cache" NPM_CONFIG_CACHE="$scratch/npm-cache"`
as their common prefix, where `scratch` is
`/Volumes/T7 Shield/interactive-math-teaching-whiteboard/docs/evidence/m8-s3/invitation-ci-followup`.
The frontend commands ran in `frontend/`; the other commands ran at the repository root.

| Command after common prefix | Result |
| --- | --- |
| `npm test` | PASS — 70 files, 1785 tests |
| `npm run lint` | PASS — exit 0; existing warnings |
| `npm run build` | PASS — TypeScript and production bundle; existing bundle-size warning |
| `npx --no-install vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts` | PASS — 6 files, 55 tests |
| `node docs/audits/m8-math-regressions.mjs` | PASS — 23 probes |
| `PYTHONDONTWRITEBYTECODE=1 backend/.venv/bin/python -m pytest -q --db-engine=sqlite backend/tests/test_product_accounts_invitations.py backend/tests/test_room_domain_policy.py backend/tests/test_waiting_room.py --basetemp="$scratch/pytest" -o cache_dir="$scratch/pytest-cache"` | PASS — 29 tests |
| `node --check e2e/product-pages.spec.mjs` | PASS — changed Browser fixture syntax |
| `node e2e/run.mjs` | NOT RUN — this handoff excluded browser launch and managed browser checks |
| Full backend SQLite/PostgreSQL, fresh Docker, `npm ci`, dependency drift | NOT RUN for this frontend-only follow-up; no credential access, installs or infrastructure changes |

`rtk git diff --check` passed. Pending CI includes the actual rendered Browser
job and the other hosted gates on the new commit. No push or workflow dispatch
was performed; the existing review/CI workflow owns those actions.
