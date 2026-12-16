# M8.Q1 — Authentication identity, invitation admission and room lifecycle closure

**Baseline:** `6ee3e2635b1aa5a676e67bcd962fdf693933d6c6` (`main`, hosted workflow 49379914888 green)
**Batch:** M8.Q1 only. Milestone 9 is not started.
**Databases:** persistent local SQLite for ordinary development, disposable SQLite/PostgreSQL for
tests; local console email adapter. Neon, Brevo, managed hosting and final branding remain
deferred.

## 1. Outcome

All Q1 defects in `docs/audits/pre-m9-defect-register.md` are fixed in this batch:

- one authoritative session identity per browser origin/profile (`session.ts`), synchronised
  across ordinary tabs with `storage` events + `BroadcastChannel`, with generation guards and
  abort signals so stale responses cannot populate a new account;
- explicit classroom room/membership states replace the generic Join Room fallback, and room
  codes/UUIDs/classroom URLs are never submitted as invitation credentials;
- room policy/admission/invitation-join writes serialise on one room lock; existing invitation
  regeneration/revocation semantics and read-only dialog opening are preserved;
- `B-04`: logout increments `token_version`, revokes unused tickets, closes established
  admitted/waiting sockets server-side, and frames revalidate `token_version` against the
  database;
- `B-13`: WebSocket readiness is reported only after the first authenticated server state frame;
  ticket/connection generations guard callbacks, timers and heartbeats;
- JWT expiry is enforced on already-connected sockets server-side;
- `README.md` documents the canonical local URL (`http://localhost:5173`) and
  `localhost` vs `127.0.0.1` origin isolation.

No API response shapes or error shapes changed; the generic join-by-code fallback was replaced
as Q1 required. No new endpoints or migrations were added. The existing PostgreSQL and Docker
Compose CI jobs are unchanged.

## 2. API / contract decisions

- **Session identity:** browser-side contract only; one active account per origin/profile.
  `GET/POST/PATCH` auth endpoints are unchanged. Any request whose session generation changed
  rejects with `SessionChangedError` instead of writing state.
- **Invitation admission:** `POST /rooms/join` still accepts only a real invitation token; a
  room reference is rejected before the request. Unknown/replaced/expired/ended-room
  invitations retain the existing `404` ("invalid or has expired") response so tokens cannot be
  probed.
- **Room lifecycle states:** `ClassroomPage` renders separate states for auth loading, auth
  expired, auth error/retryable, signed-out, membership loading, not found, forbidden, ended
  room, waiting participant, non-member and admitted host/participant. Room-list refresh errors
  preserve the previous list.
- **Policy/admission race safety:** `update_room_policy`, `admit_room_member`,
  `deny_room_member`, `admit_all_waiting_members` and `/rooms/join` serialise on a room-row
  lock (`_lock_room`) inside the request transaction; join re-reads the invitation under that
  lock. No background jobs added; all writes remain synchronous request work.
- **WebSocket revocation/expiry:** `POST /auth/logout` bumps `token_version` and calls
  `room_manager.revoke_user_sessions(user_id)` after commit. The socket registry closes
  every admitted/waiting socket for the user; unused tickets fail the `token_version` check at
  handshake. The receive loop waits on the earlier of the next frame and the JWT expiry
  (`session_expires_at`), closes with 1008, and revalidates `token_version` before processing
  frames.
- **WebSocket readiness:** the client reports `connected` only after the first authenticated
  server state frame for the room (`BOARD_SNAPSHOT`, `WAITING_STATUS`, or matching
  `ADMISSION_DECISION`), never on `onopen`. Existing server first-frame behaviour is unchanged
  (no new frame type). 1008/1000 closes do not auto-reconnect; a 15 s auth-ready timer bounds
  acceptance.

## 3. Verification (local)

| Check | Command | Result |
| --- | --- | --- |
| Backend full suite | `cd backend && .venv/bin/python -m pytest -q` | 1231 passed, 18 skipped |
| Backend touched suites | `pytest -q tests/test_websocket.py tests/test_product_accounts_invitations.py` | 10 passed |
| Backend regression probe | `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | passed |
| Frontend unit tests | `cd frontend && npx vitest run` | 69 files, 1723 passed |
| Audited diagnostics | `npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts` | 6 files, 55 passed |
| Type-check | `cd frontend && npx tsc -b` | 0 errors |
| Lint | `cd frontend && npm run lint` | 0 errors, 38 pre-existing warnings |
| Production build | `cd frontend && npm run build` | passed |
| Math regressions | `node docs/audits/m8-math-regressions.mjs` | all probes passed |
| Browser e2e suite | `node e2e/run.mjs` | see §5 |

### Regressions pinning the fixes

- `backend/tests/test_websocket.py`:
  - `test_logout_revokes_established_admitted_waiting_and_unused_tickets`
  - `test_established_socket_revalidates_token_version_without_logout`
  - `test_established_socket_closes_when_jwt_expires`
- `backend/tests/test_product_accounts_invitations.py`:
  - `test_policy_update_and_admission_are_serialised_against_the_same_room`
  - `test_host_own_invite_and_admitted_member_reopen_keep_their_room_access`
- `frontend/src/services/websocket.test.ts`:
  - authenticated readiness (`B-13`) tests, delayed-ticket/stale-close generation guards,
    1008 no-retry
  - shared session identity tests: cross-tab replacement + in-flight rejection, storage-event
    adoption + abort, 401 clears / 403 does not, stale failure does not erase newer auth
- `frontend/src/store/inviteToken.test.ts`: room codes/UUIDs/classroom URLs refused as invite
  tokens.
- Existing backend invitation tests preserve: dialog/read-only opening (reopen returns same
  link), concurrent host actions, revocation/regeneration, domain restriction exact matching,
  admission/denial wording, already-admitted members unaffected by policy changes.

### curl examples for touched endpoints

```bash
# Logout invalidates tokens, unused tickets and established sockets
curl -sS -X POST http://localhost:8000/auth/logout -H "Authorization: Bearer $TOKEN"

# Join only with a real invitation token (404 invalid or expired otherwise)
curl -sS -X POST http://localhost:8000/rooms/join \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"token":"<invitation token>"}'

# Policy update is serialised with admission decisions for the same room
curl -sS -X PATCH http://localhost:8000/rooms/$ROOM_ID/policy \
  -H "Authorization: Bearer $HOST_TOKEN" -H "Content-Type: application/json" \
  -d '{"join_domain_policy":"EMAIL_DOMAIN","allowed_domains":["school.example"]}'

# Short-lived WebSocket ticket (JWT never in the URL)
curl -sS -X POST http://localhost:8000/auth/ws-ticket \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"roomId":"MATH-1234"}'
```

## 4. Known gaps / open items

- The owner-supplied `H-01…H-15`, `A-01…A-15`, `B-01…B-24` lists and 15 manual observations were
  not stored in the repository or `.mlai/attachments`; the defect register records the verified
  Q1 defects and named aliases (`B-04`, `B-13`) instead of inventing unmatched IDs.
- No dedicated component test exists for the room-list-preservation branch in
  `ClassroomProvider` (covered by source review and session-generation tests); no separate
  RoomEntry unit test exists for network-vs-invitation error kinds (covered by e2e invalid-link
  checks and tsc).
- Neon, Brevo, managed hosting, final branding and Milestone 9 remain deferred as instructed.
- PostgreSQL/Docker gates were preserved in `.github/workflows/ci.yml`; verification of the
  hosted PostgreSQL job depends on the pushed SHA (§5).

## 5. Browser suite and hosted CI

- **Full Chromium gate (`node e2e/run.mjs`, default dev frontend):** `Browser suite: 309/309
  checks passed`, exit 0, ~18.7 minutes. Covers two-account journeys (room creation, invitation
  link, waiting room, admission, permission grant/revoke, shared drawing, reopening), policy
  flows, sync recovery, graph/navigation checks, and responsive checks at 390 px phone, 768 px
  tablet and 1440 px desktop (`390px content in 390px`, `768px content in 768px`, `1440px
  content in 1440px`, every classroom control inside the viewport).
- **First attempt note:** the earlier run with `M8_E2E_FRONTEND=preview` passed its initial 20
  hosting/policy checks then aborted with a dev-server Vite dependency-optimisation fetch error
  for `@excalidraw/excalidraw`; the clean default-mode rerun above completed all 309 checks.
- **Hosted CI:** recorded below once the commit is pushed to
  `https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard.git`.

