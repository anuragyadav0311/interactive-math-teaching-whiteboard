# Pre-M9 consolidated defect register (M8.Q1)

**Baseline:** `6ee3e2635b1aa5a676e67bcd962fdf693933d6c6` (`main`, hosted workflow 49379914888 green)
**Scope:** M8.Q1 — authentication identity, invitation admission, room lifecycle and WebSocket
revocation/readiness. Milestone 9 is not started.
**Environment:** local persistent SQLite for ordinary development, disposable SQLite/PostgreSQL for
tests, local email adapter (`EMAIL_DELIVERY_MODE=console`). Neon, Brevo, managed hosting and final
branding remain deferred.

## 1. Sources reviewed

- `docs/audits/closure/m8-p0…m8-p6-*.md` (in particular `m8-p5-1-reliability-security.md` and
  `m8-p6-final-product-acceptance.md`), `docs/audits/m8-closure-audit.md`, and
  `interactive-math-whiteboard-master-roadmap-v2.md` §4.
- The task brief's owner observations (host tab losing access when an invitation opens in another
  tab; fallback passing a room code/UUID to the invitation endpoint; WebSocket revocation `B-04`;
  authenticated readiness `B-13`; localhost/127.0.0.1 origin confusion).
- Production source at the baseline and the Q1 diff (`ClassroomProvider.tsx`, `api.ts`, `auth.ts`,
  `session.ts`, `websocket.ts`, `ClassroomPage.tsx`, `RoomEntry.tsx`, `classroomStore.ts`,
  `backend/app/auth/*`, `backend/app/rooms/router.py`, `backend/app/websocket/*`).

**Coverage note.** The literal owner-supplied `H-01…H-15`, `A-01…A-15`, `B-01…B-24` lists and the
15 manually recorded observations were not present as a file in the repository or `.mlai/attachments`
at implementation time, and the run's compacted session log is not readable from the tool sandbox.
Only the aliases named in the Q1 brief (`B-04`, `B-13`) and the defects reproduced in code/tests are
recorded below; no unverified claim was copied from an earlier report. Aliases already verified as
closed in M8.P0–P6 are not reopened.

## 2. Register

| ID | Aliases | Severity | Status | Assigned batch | Verification SHA |
| --- | --- | --- | --- | --- | --- |
| Q1-F01 Cross-tab session identity divergence | B-04 (adjacent), manual observation: host loses access after invitation opens in another tab | High | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F02 Generic missing-room fallback / room code submitted as invitation token | manual observations: generic Join Room screen; "invalid or expired invitation" | High | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F03 Failed room-list fetch replaced loaded rooms with `[]` | — | Medium | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F04 Policy update / admission / invitation join races | — | High | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F05 Established sockets not revoked on logout (`B-04`) | B-04 | High | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F06 `connected` reported on `onopen` before authenticated acceptance (`B-13`) | B-13 | Medium | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F07 JWT expiry not enforced on already-connected sockets | related to B-04 | High | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |
| Q1-F08 Localhost vs 127.0.0.1 origin isolation undocumented | — | Low | Fixed | M8.Q1 | 67101b8f2b6b8d19f413328b9da6d92277da5ff2 |

### Q1-F01 — cross-tab session identity divergence (high)

**Evidence.** At the baseline the HTTP layer (`frontend/src/services/api.ts`) read the bearer token
from `localStorage` per request while `auth.ts`, `ClassroomProvider.tsx` and the WebSocket client
kept their own copies. No `storage` event or `BroadcastChannel` synchronised account replacement or
sign-out across tabs, and an in-flight response could write the previous account's data into a
newly signed-in session.
**Reproduction.** Sign in as account A in tab 1; sign in as account B in tab 2 (or sign out in tab
2); return to tab 1 — HTTP requests used B's token while React/WebSocket still held A's identity.
A delayed response from A after B signed in populated B's state.
**Affected code.** `frontend/src/services/session.ts` (new single authority),
`frontend/src/services/api.ts` (`SessionChangedError`, generation capture/check, abort signal),
`frontend/src/services/auth.ts`, `frontend/src/services/websocket.ts`,
`frontend/src/store/ClassroomProvider.tsx`, `frontend/src/store/ClassroomContext.ts`.
**Fix.** One active account per origin/profile, synchronised through `storage` events and
`BroadcastChannel`; each transition bumps a generation and aborts the old request signal. Requests
throw `SessionChangedError` when the generation moved, so stale responses cannot populate the new
session. React clears account-specific state and reloads the new identity; the WebSocket client
closes the old socket and uses the new generation.
**Regression tests.** `frontend/src/services/websocket.test.ts` → `shared session identity`:
- `replaces identity across tabs and rejects an in-flight response from the old account`
- `adopts a storage event from another tab and aborts the old session signal`
- `clears the session on an authenticated 401 but not on a 403`
- `does not erase a newer authentication when an older request fails after replacement`
**Status.** Fixed.

### Q1-F02 — generic missing-room fallback and room code as invitation credential (high)

**Evidence.** `ClassroomPage.tsx` collapsed missing room/member/loading/error into one generic
"Join Room" form; when the owner's tab lost its loaded room it offered that form. `RoomEntry.tsx`
forwarded any typed value to `POST /rooms/join`, so a room code (`MATH-xxxx`), UUID or
`/classroom/...` URL reached the invitation-token endpoint and returned "invalid or expired
invitation".
**Reproduction.** Host creates a room and opens an invitation in another tab (same account or
another profile), or a room fetch fails/session expires: the original host tab renders the generic
join screen; submitting it/its prefill calls the invitation endpoint with the room code.
**Affected code.** `frontend/src/pages/ClassroomPage.tsx`, `frontend/src/pages/RoomEntry.tsx`,
`frontend/src/store/classroomStore.ts` (`isRoomReferenceNotInvitation`, `extractInviteToken`),
`frontend/src/store/inviteToken.test.ts`.
**Fix.** Distinct states in `ClassroomPage`: auth loading, auth expired (sign-in link with `next`),
auth error (retry), signed-out, membership loading, not found, forbidden, retryable request
failure, non-member, admitted host/participant, waiting participant. The guest join form was
removed from the classroom page. `extractInviteToken` rejects room codes/UUIDs/classroom URLs and
only accepts `/join/<token>`; `RoomEntry` distinguishes network, invitation, session, ended-room
and validation failures and preserves the existing "invalid or has expired" wording.
**Regression tests.** `frontend/src/store/inviteToken.test.ts` (room code/UUID/classroom URL
refused); e2e `product-pages.spec.mjs`, `hosting.spec.mjs`, `policy.spec.mjs` invitation flows.
**Status.** Fixed.

### Q1-F03 — failed room-list fetch replaced loaded rooms with `[]` (medium)

**Evidence.** Auth restore/login/register paths mapped a failed `fetchMyRooms()` to an empty list,
wiping rooms already loaded and turning a temporary outage into "no rooms".
**Reproduction.** Block or fail `GET /rooms` during session restore or refresh with existing rooms
cached/loaded.
**Affected code.** `frontend/src/store/ClassroomProvider.tsx` (`refreshRooms` generation guard;
restore/login/register keep `prev.rooms` when the request fails; `SessionChangedError` propagates).
**Fix.** A failed room-list fetch preserves the previous loaded list; fetch errors never become
`[]`. `refreshRooms`/`refreshRoom` capture the session generation and throw `SessionChangedError`
instead of writing state after identity change.
**Regression tests.** Covered indirectly by `websocket.test.ts` session-generation tests; no
dedicated component test exists for the room-list preservation path (open, see closure report).
**Status.** Fixed.

### Q1-F04 — policy update / admission / invitation join races (high)

**Evidence.** `update_room_policy`, `admit_room_member`, `deny_room_member`,
`admit_all_waiting_members` and `/rooms/join` read the room/invitation before writing without a
common serialisation point, so a concurrent policy change and admission decision could interleave
on PostgreSQL (and reuse a stale invitation state). Invitation regeneration/revocation version
checks were preserved.
**Reproduction.** Run admission (`DELETE`/`POST admit`) concurrently with a policy `PATCH` on the
same room; on SQLite/PostgreSQL the two operations could race or admit under superseded policy.
Host opening their own invitation, an already admitted member reopening the room, and a genuinely
new member entering the waiting room were verified against the same lock path.
**Affected code.** `backend/app/rooms/router.py` (`_lock_room` takes a room row lock via
`UPDATE rooms SET … RETURNING rooms.id` before `_find_room`; used by policy, admit, deny,
admit-all and join; join re-reads the invitation under the lock and validates revoked/expired/
ended status, keeping the baseline 404 for ended-room invitations).
**Fix.** All room-policy state changes for one room serialise on the same row lock inside the
request transaction. Race-safe admission/policy decisions; prior invitation revocation semantics
unchanged.
**Regression tests.** `backend/tests/test_product_accounts_invitations.py`:
- `test_policy_update_and_admission_are_serialised_against_the_same_room`
- `test_host_own_invite_and_admitted_member_reopen_keep_their_room_access`
- `test_invitation_status_and_concurrent_host_actions` (existing, preserved)
**Status.** Fixed.

### Q1-F05 — established sockets not revoked on logout (`B-04`) (high)

**Evidence.** `POST /auth/logout` incremented `token_version`, invalidating future HTTP/ticket
use, but already-connected admitted/waiting sockets had captured their grant at handshake and the
receive loop never re-checked it, so they kept receiving room broadcasts and sending mutations.
**Reproduction.** Open authenticated host + admitted + waiting sockets; `POST /auth/logout` for
the admitted/waiting account; observe sockets still delivering frames or accepting writes.
**Affected code.** `backend/app/auth/router.py` (`logout` calls
`room_manager.revoke_user_sessions`), `backend/app/websocket/manager.py`
(`revoke_user_sessions` closes and unregisters every admitted/waiting socket for the user),
`backend/app/websocket/router.py` (`_session_is_current` revalidates `token_version` against the
database on frames and grants), `backend/app/auth/ws_tickets.py` (tickets carry the JWT
`session_expires_at`; unused tickets fail the `token_version` check at handshake).
**Fix.** Logout bumps `token_version`, closes all live sockets for that account server-side and
invalidates unused tickets; no reliance on the frontend closing voluntarily. Already-revoked HTTP
tokens return 401.
**Regression tests.** `backend/tests/test_websocket.py`:
- `test_logout_revokes_established_admitted_waiting_and_unused_tickets`
- `test_established_socket_revalidates_token_version_without_logout`
**Status.** Fixed.

### Q1-F06 — `connected` reported before authenticated acceptance (`B-13`) (medium)

**Evidence.** `ClassroomWebSocketClient` reported `connected` as soon as `WebSocket.onopen`
fired, before the server had redeemed the ticket and confirmed membership; callbacks, timers,
reconnect and heartbeat were not guarded against a superseded socket instance, and stale close
events or late ticket responses could mutate current state.
**Reproduction.** Delay the ticket response or reconnect while switching rooms; the client marked
the room connected on raw `onopen`, even when the server later rejected with 1008 or the socket had
already been replaced.
**Affected code.** `frontend/src/services/websocket.ts`.
**Fix.** A `connectionGeneration` plus `ready` flag: `connected` is reported only after the first
authenticated server state frame for the room (`BOARD_SNAPSHOT`, `WAITING_STATUS`, matching
`ADMISSION_DECISION`); all callbacks/timers/heartbeats are generation-guarded; superseded ticket
fetches are aborted; 1008/1000 closes do not reconnect; a 15 s auth-ready timer bounds acceptance.
No new server frame type was introduced (existing first-frame contracts preserved).
**Regression tests.** `frontend/src/services/websocket.test.ts` → `authenticated connection
readiness (B-13)`: readiness on state frame, WAITING_STATUS readiness, delayed ticket/stale close
generation guards, authentication rejection / no retry on 1008.
**Status.** Fixed.

### Q1-F07 — JWT expiry not enforced on connected sockets (high)

**Evidence.** Same receive loop as B-04: the ticket grant carried no JWT expiry, and an already
connected socket was never closed when its access token expired.
**Reproduction.** Connect a socket with a short-lived JWT, wait past `exp`, observe the socket
stay open and usable.
**Affected code.** `backend/app/auth/router.py` (ticket issuance records the decoded JWT `exp`),
`backend/app/auth/ws_tickets.py`, `backend/app/websocket/router.py`
(`_receive_text_or_expire` terminates the receive with `_SessionExpired` when remaining session
time elapses; closes with policy violation 1008).
**Fix.** Every socket loop waits on the earlier of an inbound frame and the token's expiry;
grant used at handshake also checks `session_expires_at`; expired sessions are closed server-side.
**Regression tests.** `backend/tests/test_websocket.py`:
`test_established_socket_closes_when_jwt_expires`.
**Status.** Fixed.

### Q1-F08 — localhost vs 127.0.0.1 origin isolation undocumented (low)

**Evidence.** README directed users to `http://localhost:5173` but did not state that
`http://127.0.0.1:5173` is a distinct origin with independent `localStorage`, which looks like an
account change when following an invitation link on the other host.
**Reproduction.** Open the app on `localhost:5173`, then open an invitation link on
`127.0.0.1:5173` (or vice versa): the second origin has no session and a different localStorage.
**Affected code.** `README.md` local development section.
**Fix.** Documented the single canonical local URL `http://localhost:5173`, per-origin/profile
session isolation, ordinary-tab synchronisation, and use of a private window/second profile for a
second account; noted `VITE_INVITE_ORIGIN` for forcing the canonical link origin.
**Regression tests.** Documentation-only; browser journeys use separate browser contexts for two
accounts on the same canonical origin.
**Status.** Fixed.

## M8.Q2 — collaboration integrity additions

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| Q2-F01 (`B-01`, `B-02`) Native board lost updates / optimistic broadcast before acceptance | High | Fixed | M8.Q2 | `8cd06e9`, `c883ddf` |
| Q2-F02 (`B-03`) Native board payload validation and JSON-safety bounds | High | Fixed | M8.Q2 | `8cd06e9`, `c883ddf` |
| Q2-F03 (`B-18`) Protocol event-type and payload-shape validation before dispatch | Medium | Fixed | M8.Q2 | `8cd06e9`, `c883ddf` |
| Q2-F04 (`H-07`, `H-08`, `D-04`, `A-11`) Graph/equation/annotation lifecycle idempotency, ACKs and restore authority | High | Fixed | M8.Q2 | `8cd06e9`, `c883ddf` |
| Q2-F05 (`A-10`) Undo/redo target selection and native undo preservation | Medium | Fixed | M8.Q2 | `c883ddf` |

Evidence is recorded in `docs/audits/closure/m8-q2-collaboration-integrity.md`:
- backend board regressions and three-participant collaboration tests in
  `backend/tests/test_multi_client.py`;
- graph lifecycle/restore and equation operation tests in `backend/tests/test_graph_events.py`;
- annotation operation replay/reuse tests in `backend/tests/test_graph_annotation_events.py`;
- frontend ack-gated controller regressions in
  `frontend/src/components/Whiteboard/snapshotAuthority.test.ts`.

## M8.Q3 — durability and termination additions

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| Q3-F01 (`B-05`, `B-06`) End session acknowledged a resolved flush, not a durable save; no freeze, retry or destructive discard | High | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q3-F02 (`B-07`) Board labelled Saved while referenced image bytes were missing; uploads ran after the save | High | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q3-F03 (`B-08`) Lesson files owner-only: admitted participants could not receive image bytes | High | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q3-F04 (`B-09`) Orphan pruning could race a newer save and delete a referenced file | High | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q3-F05 (`B-10`) Duplicate/interrupted uploads and quota races were non-deterministic; decoded dimensions unchecked | Medium | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q3-F06 (`H-09` + related) Large boards could get a false Saved guarantee at pagehide; no unsaved warning for work keepalive cannot carry | Medium | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q3-F07 (`B-11`, `B-12`) Slow sockets could hold room termination open; abandoned in-memory room content never released | Medium | Fixed | M8.Q3 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |

Evidence is recorded in `docs/audits/closure/m8-q3-durability-and-termination.md`:
- end-session lifecycle (prepare/confirm/cancel, freeze, retry, discard) in
  `backend/tests/test_room_termination_q3.py`;
- attachment commit/delivery/quota/duplicate/restart in
  `backend/tests/test_attachment_delivery_q3.py`;
- decoded-dimension limits, manifest-scoped pruning, staged TTL and legacy
  hashes in `backend/tests/test_attachment_gc_q3.py`;
- bounded termination and eviction safety in `backend/tests/test_room_memory_q3.py`;
- save-outcome contract (`incomplete` state never labelled Saved) in
  `frontend/src/store/lessonPersistence.test.ts`;
- browser restore, delivery access matrix, PDF image presence and the
  end-session dialog in `e2e/q3-durability.spec.mjs`.

## M8.Q4 — stable toolbar and pointer interactions additions

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| Q4-F01 Graph card blocked or stole board pointer input and exposed an interactive canvas to viewers | High | Fixed | M8.Q4 | `cc393539a1c19fa5c4d17266fca6817e23be2475` |
| Q4-F02 Interrupted annotation/highlight gestures were not cancelled on pointer loss, tool change or permission loss | Medium | Fixed | M8.Q4 | `cc393539a1c19fa5c4d17266fca6817e23be2475` |
| Q4-F03 3D surface attachment could stay on an incompatible shape without a usable scene tool or explanation | Medium | Fixed | M8.Q4 | `cc393539a1c19fa5c4d17266fca6817e23be2475` |
| Q4-F04 Highlight erasure lacked host-only peer removal channel and clear role gating | Medium | Fixed | M8.Q4 | `cc393539a1c19fa5c4d17266fca6817e23be2475` |
| Q4-F05 Duplicate vendor laser affordances and divergent rail/shortcut laser state | Medium | Fixed | M8.Q4 | `cc393539a1c19fa5c4d17266fca6817e23be2475` |
| Q4-F06 Narrow-width toolbar lost equation access; inspector/popover styling incomplete | Medium | Fixed | M8.Q4 | `cc393539a1c19fa5c4d17266fca6817e23be2475` |

Evidence is recorded in `docs/audits/closure/m8-q4-toolbar-and-pointer.md`:
- host highlight removal and `FORBIDDEN_ACTION` guards in
  `backend/tests/test_highlights.py`;
- 2D/3D eraser role matrix, gesture cancellation hooks, Pen-mode graph chrome,
  compatible 3D attachment fallback and inspector state in
  `frontend/src/components/Graph/graphIsolation.test.ts`;
- single visible laser affordance CSS contract in
  `frontend/src/components/Whiteboard/highlightSurface.test.ts`;
- toolbar island/overflow contract and 18 prior Vitest failure classifications in
  the closure report.

## M8.Q5 — equation editor and modal interaction additions

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| Q5-F01 MathLive virtual keyboard mounted at document body behind the native modal dialog; clicking a key closed the editor while leaving the keyboard visible | High | Fixed | M8.Q5 | `90a8bc165e71b053d196ad9f5194242438362add` |
| Q5-F02 First virtual key after raw LaTeX focus was dropped, and WebKit coarse-pointer mode kept the focused field chrome non-clickable | High | Fixed | M8.Q5 | `90a8bc165e71b053d196ad9f5194242438362add` |
| Q5-F03 Dialog exits lacked one dirty-draft contract and reliable keyboard cleanup (Close button missing, Escape/backdrop/Back paths diverging, keyboard cleanup only on some paths) | Medium | Fixed | M8.Q5 | `90a8bc165e71b053d196ad9f5194242438362add` |
| Q5-F04 Global shortcuts could fire inside equation input/IME and permission loss could leave async equation submit able to commit without write access | Medium | Fixed | M8.Q5 | `90a8bc165e71b053d196ad9f5194242438362add` |
| Q5-F05 `test_established_socket_closes_when_jwt_expires` minted its short JWT before room setup, causing a full-suite timing failure | Low | Fixed | M8.Q5 | `885edf53f27a00d9250547b250d84c3f731c8990` |

Evidence is recorded in `docs/audits/closure/m8-q5-equation-interactions.md`:
- Chromium/WebKit dirty-exit, keyboard cleanup, keycap/first-key, touch 390×640
  and edit/save checks (64/64 checks, 32 per engine) on disposable services;
- source regression guards in `frontend/src/components/Graph/graphIsolation.test.ts`
  and the timing-safe websocket expiry test in `backend/tests/test_websocket.py`.

## M8.Q6 — canvas-first workspace, inspector and board menu

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| Q6-F01 (`A-03`) Stale native Excalidraw selection suppressed a legitimately selected graph/equation/annotation inspector | Medium | Fixed | M8.Q6 | see `docs/audits/closure/m8-q6-workspace-design.md` |
| Q6-F02 (`A-04`) Admitted read-only participants lost contextual graph/3D inspection and pan/zoom navigation | Medium | Fixed | M8.Q6 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q6-F03 (`B-16`) WebGL 3D plot furniture and 2D plot surface stayed light in dark theme | Medium | Fixed | M8.Q6 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q6-F04 Native Excalidraw menu exposed external links, Save to, Open/Reset and native Export image over custom graph/equation layers; roster carried a duplicate export entry | Medium | Fixed | M8.Q6 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q6-F05 Board clear lacked a single authorized, confirmed lifecycle covering native elements, equations, graphs, annotations, highlights and collaborators | High | Fixed | M8.Q6 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q6-F06 People panel forced itself open on wide viewports and after resize | Low | Fixed | M8.Q6 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q6-F07 Export dialog duplicated requests were possible and the PDF was not labelled non-editable | Low | Fixed | M8.Q6 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |

Evidence is recorded in `docs/audits/closure/m8-q6-workspace-design.md`:
- frontend typecheck, lint, 1751/1751 Vitest, production build; backend 1270 passed / 18 skipped;
  math regressions 23 PASS / 0 FAIL;
- regression guards in existing test files `graphIsolation.test.ts`,
  `exportWorkflow.test.ts`, `graphA11y.test.ts`, `graphRendering.test.ts`,
  `classroomChrome.test.ts` and `productPolish.test.ts`.

## M8.Q7 — product-page refinement and safe room management additions

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| Q7-F01 Signed-out `/create` rendered a duplicated ProductHero login form instead of routing to the central sign-in/register page, with no safe continuation back to the intended workflow (same for invitation joins) | High | Fixed | M8.Q7 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q7-F02 Dashboard room rows had no per-room owner actions (open, share invitation, room access, end session, delete permanently); deletion did not state the B-17 consequence that the room, its saved lesson and stored image files are removed, and active rooms could not be ended safely first | High | Fixed | M8.Q7 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q7-F03 Synchronous history updates from `navigateTo` lost mount-time redirects (a fresh signed-out `/create` stayed on the room form); the popstate dispatch is now deferred to a task | Medium | Fixed | M8.Q7 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q7-F04 The Login already-authenticated effect could override a just-completed continuation navigation, replacing the target URL with `/dashboard` | Medium | Fixed | M8.Q7 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q7-F05 Working-page mathematical backdrop was too intense; home hero, dashboard header/rows, account settings, destructive dialogs and copy carried developer-facing or inconsistent labels ("local development console", "invite students") | Medium | Fixed | M8.Q7 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |
| Q7-F06 Stale e2e selectors (row "Share link" clicks, classroom "Share Invite Link" button, old verification copy) encoded the pre-Q7 journey | Low | Fixed | M8.Q7 | `0562124`; see `docs/audits/closure/m8-q7-product-refinement.md` |

Pending, kept out of the fixed list:
- Hosted CI (GitHub Actions) results are not verified from this workspace (no token) and
  remain pending; Safari manual checks remain manual.
- Final product naming is awaiting teacher approval; InkPlot branding and the existing
  landing-page preview image are unchanged in this batch.

## M8.S2 — recoverable sessions, durable saves, reusable invitations and measured capacity

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| S2-C06 | After ten reconnect attempts a disconnected board offered no working recovery: Retry save re-sent over the dead socket; explicit Reconnect now opens a fresh authorized socket, waits for accepted room state and reconciles pending mutations; online/focus/visibility triggers are debounced and auth expiry routes to sign-in | High | Fixed | M8.S2 | `docs/audits/closure/m8-s2-recovery-invitations-capacity.md` §1 |
| S2-C11 | API requests had no deadline, accepted HTML app shells or malformed JSON as typed data; `apiRequest` now aborts at 15 s (408), long operations opt in, and 401/403/409/429/5xx keep status on `ApiError` | High | Fixed | M8.S2 | Closure §2; `frontend/src/services/lessons.test.ts` |
| S2-C07/08/09 | Leave navigated after 2.5 s regardless of save outcome; Upload my board reported success on queued frames; recovery now uses LeaveBoardDialog (stay/save/leave), 10 s BOARD_ACK gate for uploads, room+account generation guards and owner/room-scoped 24 h recovery drafts | High | Fixed | M8.S2 | Closure §3; `frontend/src/store/lessonPersistence.test.ts` |
| S2-C10 | FastAPI-served `/join/<token>` page routes exposed invitation credentials to logs; host-only `GET /rooms/{id}/invitations/current` returns the same signed `invc1` credential (hash still stored server-side), path segments are redacted and `Referrer-Policy: no-referrer` is set | High | Fixed | M8.S2 | Closure §4–5; `test_product_accounts_invitations.py`, `test_log_redaction.py` |
| S2-INVITE-UI | Hosted Browser run 50286381519 exposed the legacy join-form format check and dotted-token URL truncation, along with a stale unrecoverable-link expectation and regeneration race in the browser fixture. The shared frontend format check preserves issued links, and the fixture tests confirmed reuse, replacement, revocation and expiry. | High | Local checks pass — Pending CI | M8.S2 follow-up | Closure §12; `inviteToken.test.ts`; `product-pages.spec.mjs` |
| S2-C14/C18 | Waiting entries could age out without notice and no admitted-member or socket cap existed; waiting expiry now sends `ADMISSION_DECISION EXPIRED`/close 4001 and blocks admission (410); `ROOM_MAX_ADMITTED_MEMBERS` (100) enforced atomically on admit-one/admit-all, socket caps (4/account, 200/room) close with `CONNECTION_CAPACITY`/1013; existing members grandfathered | High | Fixed | M8.S2 | Closure §6, §8; `test_waiting_room.py` |
| S2-CAP | Measured collaboration load at 10/25/50 participants: 0 errors, p50 6.4–7.6 s, convergence gaps 0/175/1264 missing marks from whole-scene last-writer-wins under synthetic load (recorded, not repaired here) | Low | Measured | M8.S2 | Closure §8 |

## M8.S3 — transient drawing, shared laser and graph layering semantics

| ID | Summary | Severity | Status | Batch | Verification |
| --- | --- | --- | --- | --- | --- |
| S3-TOOL-01 | Highlighter on a blank board fell back to native Hand (graph attachment gate disabled the board overlay) and the parked native Hand radio read as a second selected tool; the board highlighter is no longer attachment-gated, the parked echo is neutralised with `.native-tool-echo`, explicit Hand clicks are adopted, and the whiteboard carries one `data-active-tool` | High | Local checks pass — Pending CI | M8.S3 | Closure §2, §10–11 |
| S3-TOOL-02 | Closing the tool inspector with Escape also reached Excalidraw's Escape reset, changing the active tool; a capture-phase guard now closes the inspector without letting the event reach the canvas | Medium | Local checks pass — Pending CI | M8.S3 | Closure §2, §10–11 |
| S3-HL-01 | Highlighter strokes vanished under rapid consecutive strokes (stale whole-list replacement) and long strokes lost their tail after 499 points; commits and eligible erasures are per-stroke operations, and long strokes collapse interior samples up to 4096 points. 3D view highlights last for the session. | High | Local checks pass — Pending CI | M8.S3 | Closure §3, §10–11; `highlightSurface.test.ts` |
| S3-LASER-21 | Laser was local-only; validated and rate-limited `LASER_POINTS` now carry board-scene, 2D graph-data or normalized 3D screen coordinates with server-derived sender. Expanded and ordinary graph views share the collaboration context; hide-others applies only to highlights. | High | Local checks pass — 32 directed Chromium/WebKit visual cases; Pending CI | M8.S3 | Closure §10–11 |
| S3-C05 | Highlight and laser mutations had no server-side payload validation; a new `highlight_validation.py` enforces structure, finite bounded coordinates, unique ids, width/colour, graph identity, ownership and per-user/room budgets, rejects atomically, allows self-erase and host moderation, and blocks highlight-only users from durable/native state | High | Local SQLite checks pass — Pending CI | M8.S3 | Closure §5, §10–11; `test_highlights.py` |
| S3-LAYER-25 | Every board stroke was re-projected above every graph, so moved graphs looked transparent over old ink. Explicit placement metadata limits projection to strokes intentionally drawn at the matching graph placement; legacy ink stays behind, crossing strokes are clipped and PDF uses the same rule. | High | Chromium/WebKit occlusion and export unit evidence pass — Pending CI | M8.S3 | Closure §10–11 |
| S3-FOLLOW-UP | Repaired the failing highlight fixtures, frontend pointer-mode assertion, additive event type and C-05 budget bypass; implemented expanded-view laser routing, session-lifetime 3D highlights, operation erasure and explicit graph placement. | High | Local acceptance evidence recorded — Pending CI | M8.S3 | Closure §9–11 |

## M8.S4 — unified canvas-first workspace and contextual properties

| ID | Defect / closure | Severity | Status | Batch | Evidence |
| --- | --- | --- | --- | --- | --- |
| S4-TOOLBAR | Native and mathematics tool groups were positioned separately; the native editor now uses a centered adjacent group and the participant rail adapts directly to independent permissions. Native-only modes participate in shared selection. | High | Hosted CI passed — Pending owner visual acceptance | M8.S4 | `docs/audits/closure/m8-s4-workspace-design.md` §1–2 |
| S4-PROPERTIES | Manual exclusive palette and native controls competed; the responsive dock now hosts native properties and independently collapsible Drawing/object sections, preserving expanded graph access. | High | Hosted CI passed — Pending owner visual acceptance | M8.S4 | Closure §2 and §4 |
| S4-GRAPH | Graph headers exposed Share/camera projection; View now contains explicit sync/follow and projection, and new cards clear the properties area. | Medium | Hosted CI passed — Pending owner visual acceptance | M8.S4 | Closure §2 |
| S4-BOARD | The product board menu lacked find, fullscreen, shortcuts and settings; these are implemented alongside existing consolidated PDF export and host-confirmed Clear. | Medium | Hosted CI passed — Pending owner visual acceptance | M8.S4 | Closure §2 |
| S4-PEOPLE | Header controls and roster rows were crowded; participant menus could lose to the resizer or board hit areas. Compact header, direct permissions, portalled menus and finite resize target address the issue. | Medium | Hosted CI passed — Pending owner visual acceptance | M8.S4 | Closure §2 and §4 |
| S4-THEME | Dark destructive action styling and graph selection emphasis needed correction. Semantic tokens, restrained borders, and foreground-only changes preserve the approved light and mathematical background. | Medium | Hosted CI passed — Pending owner visual acceptance | M8.S4 | Closure §2 |
| S4-S3-CI | Hosted run 50295852678 failed on a 3D reload navigation after the shared-camera check. The fixture now waits for an actual confirmed save before the reload, preserving the durability guard and the test's reload assertion. | High | Hosted CI passed — Pending owner visual acceptance | M8.S4 regression reconciliation | Closure §3 |

## M8.S5 — professional mathematical editors and modal-aware controls

| ID | Defect / closure | Severity | Status | Batch | Evidence |
| --- | --- | --- | --- | --- | --- |
| S5-MODAL | Curve menus were body-portalled outside the native modal top layer and could not receive pointer input. Shared anchored controls now use the active modal or body, handle scroll and viewport boundaries, and dismiss nested overlays before the editor. | High | Implemented — local and hosted verification tracked in closure | M8.S5 | `docs/audits/closure/m8-s5-mathematical-editors.md` §1–2 |
| S5-KEYBOARD | The equation keyboard was narrow, the preview could be clipped, MathLive's first-key connection and context menu focus needed correction. The adaptive editor retains all four MathLive layouts, explicit visibility, actual preview and accessible actions. | High | Implemented — local and hosted verification tracked in closure | M8.S5 | Closure §3 |
| S5-2D | Function rows repeated lengthy syntax hints and separated the expression from its primary controls. A compact expression row, shared help, explicit empty-expression error, contextual operations and appearance disclosures preserve the six-curve limit. | Medium | Implemented — local and hosted verification tracked in closure | M8.S5 | Closure §4 |
| S5-3D | Inline action and colour controls crowded the object header. The editor shares the modal-aware controls, type-specific fields, confirmed type replacement and bounded object/surface operations. | Medium | Implemented — local and hosted verification tracked in closure | M8.S5 | Closure §4 |
| S5-PERM | A still-open graph editor could present an apparently enabled Save after loss of write permission. It now disables submission with an explanation, retains the graph draft for regrant, and preserves the existing equation dismissal and underlying permission checks. | High | Implemented — local and hosted verification tracked in closure | M8.S5 | Closure §5 |

## M8.S6 — native Cartesian function orientations

| ID | Defect or requirement | Severity | Status | Batch | Evidence |
| --- | --- | --- | --- | --- | --- |
| S6-MODEL | The 2D model assumed x as the independent variable. Per-curve orientation now governs validation, sampling, restrictions, framing, coordinate probing and equation labels while retaining existing schema-version-1 data. | High | Implemented — verification tracked in closure | M8.S6 | `docs/audits/closure/m8-s6-cartesian-orientations.md` §1–2 |
| S6-MATH | Calculus and intersection controls assumed vertical measurements and x bounds. The numerical kernels and construction geometry now support horizontal measurements and mixed-orientation crossings; incompatible between-curve regions are explicitly disabled. | High | Implemented — verification tracked in closure | M8.S6 | Closure §2–3 |
| S6-PERSIST | Sideways geometry and variable identity must survive graph edits, shared revisions, lesson copying, restart and PDF export. The shared fixtures, event regression and two-browser acceptance exercise those paths. | High | Implemented — verification tracked in closure | M8.S6 | Closure §4–5 |

## M8.S7 — product pages and room management

| ID | Defect or requirement | Severity | Status | Evidence |
| --- | --- | --- | --- | --- |
| S7-HOME | Replace the stale workspace illustration and large hero shell, without dimming the accepted mathematical backdrop or shipping a classroom on initial load. | High | Implemented; final owner visual sign-off pending | [S7 closure](closure/m8-s7-product-pages.md), Home and initial load |
| S7-ROOM | Open must be directly visible on eligible active rooms; management stays host-only; saved boards and waiting/ended states remain distinguishable. | High | Implemented; disposable browser fixtures | [S7 closure](closure/m8-s7-product-pages.md), room actions |
| S7-DELETE | Permanent deletion was visually ambiguous in dark mode; preserve consent, unsaved-board handling, busy state and light appearance. | High | Implemented; directed dark-state and room-management checks | [S7 closure](closure/m8-s7-product-pages.md), room actions |
| S7-INVITE | Show the existing copyable link, distinguish replacement/revocation, and explain loopback addresses. | High | Implemented using S2's read-only active-link retrieval | [S7 closure](closure/m8-s7-product-pages.md), invitations and journeys |
| S7-NAV | Unify top-level navigation and clarify browser-session sign-out and recovery language without changing access rights. | Medium | Implemented; evidence captured | [S7 closure](closure/m8-s7-product-pages.md), invitations and journeys |


## M8.S8 — technical hardening

| Alias | Current disposition | Evidence |
| --- | --- | --- |
| B-14 / B-15 | Renderer capacity, offscreen disposal, texture eviction and recovery implemented. A hardware GPU memory slope is not measured. | [S8 report](closure/m8-s8-technical-hardening.md), §2 |
| B-19 / B-20 / C-13 | Measured cold product-page payload, cached immutable accepted fingerprint and grouped stable highlights; owned process cleanup verified. Multi-user browser suites remain the behavior gate rather than the synthetic profile. | S8 report §3 |
| B-22 / B-23 | Independent quadrature, explicit unresolved/partial/divergent/range states, actual tolerance at Simpson depth limits. Arbitrary hidden structure cannot be mathematically certified by finite sampling. | S8 report §1 |
| B-24 | Finite camera limits and consistent basis calculations. Older exact top views are repaired in use without weakening stored result validation. | S8 report §2 |
| C-10 / C-11 / C-12 / C-15 | Production mount and configuration reviewed; test/production do not import development-only settings; normal storage/revocation/cancellation/HTTP coverage retained. Defensive review only. | S8 report §4 |
| C-19 | Separate required production-bundle browser test now covers the real FastAPI-served app, with exact hosted verification in delivery. | S8 report §4 and §6 |
| S8-INVENTORY | Visible actions, handler ownership, permission and test mapping consolidated; two unused production modules and dedicated legacy CSS removed. Original audit claims not silently rewritten. | [Current inventory](../current-feature-inventory.md) |

## Earlier-batch review before S9

The original Q/S requirements and legacy P/C/U/R prerequisites were traced
against the current handlers and tests. See the
[prior-batch repair report](closure/m8-prior-batch-review.md) for exact baseline,
crosswalk and outstanding acceptance limits. This supplements the historical
status tables rather than making their old “Pending CI” results retroactive.
The pass reopens and repairs narrow faults in Q1-F03 (visible cached rooms), Q3
(B-06/B-11 and incomplete attachment receipts), S1 C-04 (durable clear), Q2
graph-only history, and S2 C-06/C-07/C-08/C-09 (reconnect, leave, verified
recovery, and stale saved-copy responses). Independent S9 is still separate.

## M8.S9 — independent acceptance, audited main `e440de4`

**NO-GO** on the audited application. Its [hosted CI](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50587049197) passed **7/7**. That closes old “pending CI” statements for this SHA, not product or hardware sign-off. The [independent report](closure/m8-s9-final-acceptance.md) contains the 115-alias crosswalk, runtime evidence, finite blocker list and repair criteria. Preliminary S2 convergence counts above are historical; the final S2 trial observed zero missing of 800 marks at 50 peers but p95 delivery was ~3.38 s.

| ID | Disposition on this SHA | Required next step |
|---|---|---|
| S9-01 | Deleting the restored last graph and eight durable marks leaves no Undo entry | See measured actor/peer/durable result and history evidence in the report. |
| S9-02 | Wrong volume above a nonzero reference plane | Offset both signed and absolute integrands; verify below/above/crossing. |
| S9-03 | False convergence at zero on two finite peaks with unit integral | Bounded independent sampling/refinement and an honest unresolved result when needed. |
| S9-04 | Finite large surfaces called undefined | Distinguish mathematical domain from renderer coordinate range. |
| S9-05 | Graph can obscure Board menu and properties | Fix overlay stacking without changing native/graph drawing semantics; real hit test over a nearby graph. |
| S9-06 | Standalone golden PDF check accepts a duplicated Euler identity | Use real classroom styling and assert exactly one visible equation line; signed-in product export tested correctly. |
| OWNER | Explicit workspace/Home acceptance, actual Safari and physical trackpad not recorded | Owner walkthrough on repaired SHA; managed WebKit is not a substitute. |

No production change or Milestone 9 implementation is part of this audit.

### Independent Ultra recheck (same e440de4 application)

The [second S9 audit](closure/m8-s9-ultra-audit.md) keeps **NO-GO**. S9-01 is not confined to a missing button: after a reload, an offered Undo restored the graph but not its durable mark (1 → 0 → 0). S9-05 can hide additional menu items depending on card position. No new signed-in formula duplication was observed.

| ID | Open finding | Required verification |
| --- | --- | --- |
| S9-U-01 | Y-axis revolution counts the same shells twice on −1…1 | Physical unit cylinder must yield π, or explicitly refuse unsupported overlap; retain one-sided annulus. |
| S9-U-02 | Revolution refinement reports a confidently wrong volume for smooth periodic radii | Signed oscillation and strictly positive ripple must settle correctly or say unresolved. |
| S9-U-03 | Y-axis cylinder mesh is flat although its readout reports positive volume | Verify baseline and upper face, outer/inner boundaries and nonzero occupied height against the formula. |
| S9-U-04 | Always-separated surfaces described as changing order | Distinguish negative difference everywhere from a real sign change; verify both explanations. |

**S9-01 repair:** [Confirmed locally in the built-product browser gate](closure/m8-s9-repair-01-graph-history.md). Hosted verification is pending publication; the overall pre-M9 verdict remains NO-GO. The report also records a separate warm production reload issue.

**Warm FastAPI shell reload:** [Repair 02](closure/m8-s9-repair-02-warm-reload.md) verified locally. Actual cached Home, classroom and invite navigations retain their document policy; the prior graph-history gate now passes with normal caching. Exact-commit hosted CI remains pending.

**S9-05 repair:** [Board menu and inspector precedence](closure/m8-s9-repair-03-board-menu.md) is locally verified using real graph overlap and matching desktop/phone captures in both themes. Production and focused browser tests passed; hosted verification awaits publication.


**S9-02/03/04 repair:** [3D double-integral reference, sampling and range](closure/m8-s9-repair-04-double-integrals.md) verified locally in the actual product and standalone mathematical tests. Hosted CI is pending; the known full-frontend baseline assertion is noted in the repair report.

**Board-clear graph revision follow-up:** [repair 05](closure/m8-s9-repair-05-board-clear-order.md) restores the full frontend gate and tests the live Clear revision reset across host acknowledgement and peer broadcast. Pre-clear graph mutations no longer apply to the emptied collection.

**S9-U-01/02/03 repair:** [Volume-of-revolution shell union, independent refinement and physical mesh](closure/m8-s9-repair-06-revolution.md) verified locally. The original fast-wave examples report insufficient resolution rather than false values. S9-U-04 remains separate; no hosted verification yet.

**Separate 3D revision follow-up:** [unchanged field and acknowledgement repair](closure/m8-s9-repair-07-3d-noop-revision.md) verified locally. An untouched bound no longer uses a revision, and two successive real edits receive consecutive server acknowledgements.

**S9-U-04 repair:** [Surface-order wording](closure/m8-s9-repair-08-surface-order.md) verified locally. Net negative height is no longer confused with cancellation, and mixed sampled signs do not claim a geometric intersection. Numeric and drawing logic is unchanged; hosted verification is pending.

**S9-06 verification repair:** [PDF equation fidelity](closure/m8-s9-repair-09-pdf-fidelity.md) now uses the signed-in classroom's real typography and rejects the prior two-baseline false pass. The actual production classroom exports one properly typeset Euler line; no product renderer change was needed. Hosted verification is pending publication.

**Owner workspace-rail refinement:** [In-flow Board menu and contextual properties](closure/m8-s9-repair-10-workspace-rail.md) resolves the separate menu-over-sidebar overlap without changing graph stacking, toolbar permissions, native styling, or canvas persistence. Matched evidence covers light and dark across four widths.

**Owner equation/Highlighter report:** [Writable equation actions in Highlighter mode](closure/m8-s9-repair-11-equation-highlighter.md) restores exact button hit targets while retaining draw-through on the formula. Native pointer mode no longer exposes equation editing controls to a participant without write permission.

## Latest exact-SHA follow-up: proxy deploy and room entry

Audit baseline: `e7202b74a4ce49f428aee70e546db7eee83ec3f5`. See the [focused hardening report](closure/pre-m9-proxy-and-room-entry.md). This is not M9 and does not replace historical S9 receipts.

| ID | Priority | Disposition |
| --- | --- | --- |
| PM9-01 | High, deployment path | Edge logs now use fixed categories and cannot include URL/query/referrer; application uses redacted diagnostics. Hosted proxy gate and deployment-specific ingress logging acceptance are separate. |
| PM9-02 | High, deployment path | FastAPI owns production browser security headers on the exact same bundle through either ingress; no new CSP allowances. |
| PM9-03 | Medium/high, deployment path | Uvicorn trusts only the Nginx peer on a private link. Nginx overwrites forwarding headers and accepts outer TLS client addresses only from an explicit exact peer. A disposable proxy gate tests two legitimate client addresses with a one-registration budget. |
| PM9-04 | Medium | New hosted full production Compose smoke gate exercises migration, registration, real invitation/deep link, WebSocket, MathLive and durable reload. Exact candidate run pending until published. |
| PM9-05 | Medium | Completed Create/Join cannot navigate after the user leaves the form; legitimately created rooms remain available. |
| PM9-06 | Medium, harness | Managed WebKit launch/setup and browser-close failures now clean up the runner's owned services rather than leaving listeners. |
| PM9-07 | Acceptance blocker | Installed Safari with real trackpad and owner visual approval still unverified; managed WebKit is not a substitute. Consider readiness with latest exact hosted CI, intended ingress/HTTPS/SMTP, and the prior room-capacity policy. |


## Addendum · 2026-12-22 repair candidate

The eleven newly reported issues A1–A11 (distinct from the historical A-01–A-15 labels) are individually mapped to source changes and regression checks in the [final repair audit](closure/m8-r8-final-gate.md). Previous findings and evidence remain historical. Pending exact-candidate hosted production ingress and real owner Safari/trackpad acceptance must not be inferred from earlier runs or managed WebKit.

**2026-12-22, R8 normal reload:** updating a card incorrectly reordered the server collection and produced a false recovery conflict for a single host. Slot-preserving replacement restores agreement without forgiving real order/placement differences. The ordered saved IDs, actual reload and gesture gates are in [the R8 report](closure/m8-r8-final-gate.md#saved-graph-order-on-ordinary-reload).

**2026-12-22, R8 live reconnect follow-up.** A confirmed drawing could leave an obsolete private-draft modal on screen even when no record remained. The visible comparison is now reconciled against complete authoritative saves, without dropping different private drafts. See the [R8 evidence and remaining gates](closure/m8-r8-final-gate.md); historical findings above remain unchanged.

**2026-12-22, R8 phone autosave:** a normal status change moved the classroom canvas by 58 CSS pixels during a real, uninterrupted highlight. The compact header now holds the board still and preserves the manual Save now action. See the [matched local/remote touch and paint checks](closure/m8-r8-final-gate.md#a-phone-save-must-not-move-the-board-under-a-drawing-finger).


### R8 physical Safari follow-up (candidate, not physical acceptance)

The owner’s rehearsal on `d840b028` found cursor coverage/captured drag, shared graph presentation, live card placement, role-dependent equation geometry, actual PDF composition and theme issues. See `closure/m8-r8-safari.md`, current feature inventory and `e2e/r8-class-teaching.mjs` for separate source, rendered PDF and physical gates. Older proof on the prior tree does not close these findings; no new Safari PASS or production-proxy GO is asserted.
