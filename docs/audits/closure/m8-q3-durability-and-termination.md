# M8.Q3 — Durable storage, collaborative images and safe room termination closure

**Baseline:** `6ee3e2635b1aa5a676e67bcd962fdf693933d6c6` (`origin/main`, after Q2)
**Code commits:** `5b23ccc` (backend: lifecycle, attachment commit, delivery, GC,
bounded termination), `7bb1a97` (frontend: save-outcome contract, end-session
dialog, viewer image delivery; e2e `q3-durability`)
**Batch:** M8.Q3 only. Milestone 9 is not started.

## 1. Outcome

- **Save acknowledgment and ending (`B-05`/`B-06`):** the room has an explicit
  lifecycle (`ACTIVE`/`ENDING`/`ENDED`). `POST /rooms/{id}/end/prepare` freezes
  participant mutations (REST and WebSocket) and broadcasts `MEETING_ENDING`;
  the host settles pending work (image staging, final autosave) while the room
  is `ENDING`; `POST /end/confirm` saves the authoritative final lesson and
  closes the room atomically, or `POST /end/cancel` reopens it
  (`MEETING_END_CANCELLED`). A resolved `flush()` promise is no longer treated
  as proof of durability: the dialog reads the settled save state, and failed /
  conflicting / image-incomplete finals leave the room `ENDING` with Retry,
  Keep Open, or a separate destructive "Discard unsaved changes" confirmation
  (`discard_unsaved: true`). New WebSocket connections to an ending room are
  refused; existing sockets receive `ROOM_ENDING` protocol errors for further
  mutations. Direct API tests cover failed save, conflicting revision, missing
  image, final mutation, dropped connection and outstanding graph work.
- **Image durability (`B-07`):** image bytes are staged through
  `POST /rooms/{id}/lesson/files` before/independently of the manifest save
  (immutable `file_id`, content hash, `committed` flag). `PUT /rooms/{id}/lesson`
  responds with `revision` and `missing_file_ids`; a save whose board references
  bytes the server does not hold is accepted but flagged `incomplete` on the
  client — the status is never `Saved` — and the hook re-saves the manifest once
  the bytes are staged. Confirm refuses a final lesson with missing attachments
  (`409 MISSING_ATTACHMENTS` with `missing_file_ids`).
- **Collaborative delivery (`B-08`):** `GET /rooms/{id}/lesson/files/{file_id}` is
  room-scoped and permission-aware: host and admitted (view-permitted) members
  can read; outsiders get 403/404; a removed member's future requests fail;
  writers (host or admitted `can_write`) may stage bytes; non-writers cannot
  upload. Late joiners and reconnecting clients fetch bytes when their board
  hydrates (`hydrateLessonFiles` no longer gated on owner-only persistence).
  Bytes are never pushed through WebSocket frames. The durable lesson stays
  owner-managed; per-lesson byte quotas are enforced on staging.
- **GC and quota races (`B-09`/`B-10`):** orphan pruning
  (`prune_orphans`) only removes files unreferenced by the *current committed
  manifest*, and a stale caller (manifest revision moved) is a no-op — a file
  referenced by a newer accepted lesson is never deleted. Duplicate uploads with
  identical bytes are idempotent (no double quota charge); different bytes for an
  already-committed id get 409; a staged row may be replaced. Quota accounting
  and upload are serialized in one transaction (threaded test: one 201, one
  413). Decoded image dimensions are probed from PNG/JPEG/GIF/WEBP headers with
  an 8192 px/16 Mpx cap before pixels are ever decoded; malformed dimension
  headers are refused.
- **Persistence lifecycle (`H-09` + related):** pagehide keepalive still saves;
  boards whose payload exceeds the keepalive cap now raise a `beforeunload`
  warning instead of a false Saved guarantee. `end/confirm`'s final save honors
  the same revision guard, so navigation during pending saves cannot close a
  room over unsaved work silently.
- **Room-memory lifecycle (`B-11`/`B-12`):** `close_room` detaches and notifies
  every socket (waiting included) under a per-socket send/close timeout (2 s
  default), then releases the room state even if a consumer is slow; termination
  can no longer be held open indefinitely. In-memory room content is evicted
  only when the room is empty of sockets *and* a durable copy with a matching
  board signature exists (recorded on each complete save) — unsaved live work is
  never evicted; TTL sweep, many-room, reconnecting-writer and waiting-socket
  cases are unit-tested.

## 2. Verification (exact commands, this task, final code `7bb1a97`)

- Backend, SQLite (disposable file DB):
  `backend/.venv/bin/python -m pytest -q` → **1269 passed, 18 skipped, 0 failed**
  (includes new `test_room_termination_q3.py` (7), `test_attachment_delivery_q3.py` (8,
  incl. restart durability), `test_attachment_gc_q3.py` (4),
  `test_room_memory_q3.py` (6)).
- Backend, PostgreSQL 16.15 (disposable loopback cluster in `/tmp`, database
  `mathclass_test`, `--db-engine=postgresql` with `MATHCLASS_TEST_POSTGRES_URL`):
  **1287 passed, 0 failed**. First PG run exposed a real bug — migration 0008
  declared `committed BOOLEAN DEFAULT 1`, invalid on PostgreSQL (SQLite's inline
  migrator accepted it) — fixed to `server_default=sa.true()`; both engines
  re-ran clean afterwards.
- Frontend: `npx tsc -b` exit 0; `npm run lint` 0 errors (41 pre-existing
  warnings); `npx vitest run` **69 files, 1729/1729 passed** (new save-outcome
  tests: incomplete state never labelled Saved, becomes Saved only on a
  complete re-save); `npm run build` exit 0 (pre-existing chunk-size warning).
- Browser e2e, disposable stack (throwaway SQLite backend + Vite + headless
  Chrome): `M8_E2E_ONLY=q3-durability node e2e/run.mjs` → **10/10 PASS**, exit 0,
  run twice (also on the pre-commit tree). Checks: host stages image; save
  reports complete attachments; admitted viewer receives exact bytes; outsider
  refused; removed member loses access after removal; host board renders the
  restored image (magenta pixel count on canvas); viewer board renders it;
  `pdftoppm`-rasterised page 1 of the lesson PDF contains the image (pixel
  count, `pdf.missingImages === 0`); host ends the session through the dialog
  (prepare → confirm) and the room reports `status: "ENDED"`, `active: false`;
  the participant sees the ended state.
- Full browser regression: `node e2e/run.mjs` (all suites) was started on the
  committed tree and reached 131 PASS / 0 FAIL before the turn ended (the
  background run stops with the task); it is not a completed full-suite result.
  The focused Q3 result above is the exact-SHA evidence.
- Math regressions untouched: `node docs/audits/m8-math-regressions.mjs` (not
  rerun; no math-path code changed in Q3).

## 3. curl examples (new/changed endpoints)

```bash
# Freeze the room before the final save (host token; broadcasts MEETING_ENDING)
curl -X POST https://api.example.com/rooms/$ROOM_ID/end/prepare \
  -H "Authorization: Bearer $HOST_TOKEN"

# Close with the authoritative final lesson (saved atomically with the close)
curl -X POST https://api.example.com/rooms/$ROOM_ID/end/confirm \
  -H "Authorization: Bearer $HOST_TOKEN" -H "Content-Type: application/json" \
  -d '{"final_lesson":{"elements":[],"equations":[],"graphs":[],"graph_annotations":[],"notes":"","schema_version":3,"base_revision":3},"discard_unsaved":false}'

# Or reopen a prepared end after a failed final save
curl -X POST https://api.example.com/rooms/$ROOM_ID/end/cancel \
  -H "Authorization: Bearer $HOST_TOKEN"

# Save with attachment outcome: response carries revision + missing_file_ids
curl -X PUT https://api.example.com/rooms/$ROOM_CODE/lesson \
  -H "Authorization: Bearer $HOST_TOKEN" -H "Content-Type: application/json" \
  -d '{"elements":[],"equations":[],"graphs":[],"graph_annotations":[],"notes":"","schema_version":3,"base_revision":2}'

# Stage image bytes (writers) / fetch them (admitted members)
curl -X POST https://api.example.com/rooms/$ROOM_CODE/lesson/files \
  -H "Authorization: Bearer $WRITER_TOKEN" -H "Content-Type: application/json" \
  -d '{"file_id":"img-1","data_url":"data:image/png;base64,…"}'
curl -O https://api.example.com/rooms/$ROOM_CODE/lesson/files/img-1 \
  -H "Authorization: Bearer $MEMBER_TOKEN"
```

## 4. Environment notes

- PostgreSQL evidence used a disposable local cluster (`initdb` in `/tmp`,
  loopback 127.0.0.1:54329, database `mathclass_test`, trust auth), matching
  `backend/tests/conftest.py`'s requirements. The owner's live databases were
  not touched; Neon and Brevo were not configured.
- Owner authorization paths (`_require_owner`) and the SQLite/PostgreSQL
  migration checks (`test_migrations.py`, `test_database_startup.py`,
  `test_database_migrate_cli.py`) are preserved; head expectations were updated
  to `0008_room_lifecycle_and_file_commit`.

## 5. Remaining (explicit)

- **Hosted CI at the exact SHA:** the push of `5b23ccc`/`7bb1a97` was attempted
  from this workspace; if the sandbox blocks the credential helper again, push
  and the CI run at `7bb1a97` remain pending — local verification above is
  complete on that tree.
- **Safari manual check:** unchanged from Q1/Q2, still pending (out of Q3's
  automated scope).
- Full-suite e2e regression was not completed in this turn (partial log
  `/tmp/q3-e2e-full.log`: 131 PASS, 0 FAIL when the turn ended); see §2 for the
  exact-SHA focused result.

## 6. Q3 closure follow-up — invite return and final classroom acceptance

- **Code SHA:** `38603ad` (`docs(q7): record commit SHA in Q7 closure report and defect register`); no application code changed in this follow-up. The working tree also carries pre-existing uncommitted Q7 helper edits in `frontend/src/services/api.ts`, `frontend/src/services/rooms.ts` and `frontend/src/components/Classroom/DeleteRoomDialog.tsx`; they were preserved untouched and the checks below ran on that tree.
- **Invite return (signed-out invite → sign-in → invite):**
  - `cd frontend && npx vitest run src/router/authJourney.test.ts src/permissionMenu.test.ts` → 2 files, 23/23 passed (includes the static "returns to the invite after authenticating" test).
  - `M8_E2E_FRONTEND=preview M8_E2E_ONLY=q7-product-refinement node e2e/run.mjs` → **26/26 PASS**, exit 0, disposable stack (throwaway SQLite backend, built preview frontend, headless Chrome). Two checks were added to `e2e/q7-product-refinement.spec.mjs`: a signed-out visit to an active `/join/<token>` names the invitation in `?next=` before sign-in; signing in with the existing disposable `GUEST` account returns to the invitation with the token preserved, and `Join Room` enters the classroom lobby. The registration path (`after registration the invitation context is restored`) also passed.
- **Q3 saved image, PDF and safe session-end on the current tree:**
  - `M8_E2E_ONLY=q3-durability node e2e/run.mjs` (dev stack, its intended mode) → **10/10 PASS**, exit 0. Saved/staged image bytes, admitted viewer delivery, restored board render, PDF export containing the image (`pdftoppm` pixel check), host end-session through prepare → confirm, ended state for host/participant all passed.
  - The end-session step in `e2e/q3-durability.spec.mjs` was updated to the owner-approved Q7 journey (dashboard room action menu → `End session` → confirm dialog), because Q7 moved that action off the classroom page. Preview-mode note: the Q3 spec imports `/src/services/lessons.ts` directly in the browser, so it is dev-mode-only; this is a spec constraint, not an app failure.
- **Remaining, reported separately:** hosted CI at this SHA has not run (no push in this follow-up); Safari manual acceptance has not run.
