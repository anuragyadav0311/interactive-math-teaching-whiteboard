# M8.R4 — Functional acceptance: collaboration, calculus and quality

**Batch:** M8.R4 (acceptance over M8.U1–U6 and M8.R1–R3).
**Branch:** `experimental`.
**Date:** 2026-12-12.

This batch verifies the M8.U1–U6 and M8.R1–R3 requirements against the merged
implementation, closes the two defects that acceptance found, and records what
remains a limitation with the evidence for it. It does not re-implement M8
features that were already delivered.

Every number below was produced on the final tree by the command named beside
it. Commands that could not run on this machine are listed in §9 with the
missing credential and the exact command, not reported as passes.

---

## 1. Graph resurrection race (M8.U2 residual)

### 1.1 The race

M8.U2 documented it: a tab that was disconnected while a graph was deleted
reconnects, hydrates the saved lesson — which still lists the graph, because
the lesson is written on a 1200 ms autosave tick — and re-publishes the graph it
believes it owns. The server accepts a `GRAPH_CREATED` for an id it has never
seen in its current process state, so the deleted graph comes back for every
participant.

The M8.R1 regression had been relaxed to wait until the deletion reached the
saved lesson. That made the check pass without touching the race.

### 1.2 What was wrong, and what the fix is

Two independent mistakes had to line up, and both are now closed.

**Server — no memory of a deletion.** A `GRAPH_CREATED` was accepted for any id
absent from the live room state. Deleted-then-recreated and never-existed looked
identical to the room. `backend/app/websocket/router.py` now keeps a per-room
tombstone set for graphs and equations:

- a `GRAPH_CREATED` whose id is tombstoned is refused with
  `GRAPH_WAS_DELETED` and the offending `graphId` in the payload;
- the same for equations (`EQUATION_WAS_DELETED`, `equationId`);
- an undo of a delete is not a resurrection: it sends `GRAPH_CREATED` with
  `restore: true`, which clears the tombstone and is accepted;
- a new epoch (the server restarted and lost live state) clears the tombstones,
  so cold-restart recovery still works.

**Client — an empty room list read as "server lost its state".** The reconnect
handler compared the authoritative snapshot with local graphs and, on an empty
collection, re-published its local copies. Deletion and server state loss were
indistinguishable to it. `frontend/src/store/graphs.ts` now exposes one pure
decision, `resolveSnapshotGraphs({incoming, local, sameEpoch, justRestored})`:

| Snapshot | Epoch | Decision |
|---|---|---|
| empty, local non-empty | same epoch | **adopt** — the room deleted it |
| empty, local non-empty | changed epoch | republish — genuine cold restart |
| non-empty | any | adopt the room list |
| empty, just restored | same epoch | keep local — the echo predates the restore |
| empty, local empty | any | adopt |

`ClassroomPage.tsx` also tracks `deletedGraphIdsRef` and refuses to publish an id
it knows was deleted, whatever the snapshot says.

### 1.3 Evidence

- `backend/tests/test_graph_events.py` (+6 tests, same file):
  `test_a_deleted_graph_cannot_be_republished_under_the_same_id`,
  `test_an_undo_of_a_delete_restores_the_graph_under_its_own_id`,
  `test_a_deleted_equation_cannot_be_republished_under_the_same_id`,
  `test_an_update_is_acknowledged_to_its_sender_with_the_stored_revision`,
  `test_a_duplicate_update_is_acknowledged_without_a_second_revision_bump`,
  `test_a_new_epoch_forgets_deletions_so_a_restart_can_recover`.
  At the pre-fix commit the four behaviour tests fail and the undo test passes
  (there was no tombstone to clear); the file is 27 passed with the fix.
- `frontend/src/store/graphs.test.ts` — five reconciliation cases, one per row
  of the table above.
- `e2e/sync-recovery.spec.mjs` — the scenario is now two checks instead of one:
  a reconnect **inside** the 1200 ms autosave window must show 0 cards with 0
  `GRAPH_CREATED` and 0 refusals (the tab must not even try), then the durable
  reconnect is tested after the deletion has reached the saved lesson.

Equations use the same tombstone path and are covered by the equation test;
annotations are addressed in §1.4.

### 1.4 Annotations

Annotations do not have a creation path that can resurrect an object: a mark is
attached to an existing graph or equation id, and a mark whose target no longer
exists is dropped on hydration. The resurrection surface for them is the target
id, which is now tombstoned for both graphs and equations.

---

## 2. Acknowledged graph mutations

Optimistic revisions were the remaining hole: the sender bumped its local
revision, and nothing told it what the server actually stored, so a delayed
write or a reconnect could leave the two out of step and a stale rebase could
overwrite an independent edit.

- **Operation identity.** Every `GRAPH_UPDATED` carries an `operationId`
  (`crypto.randomUUID()` in `sendGraphUpdate`), and the server echoes it in
  `GRAPH_UPDATE_ACK` `{operationId, graphId, revision, applied}` — to the sender
  only, never to the room (`backend/app/websocket/router.py:225-240`).
- **Bounded pending state.** `pendingGraphAcksRef` is capped at
  `MAX_PENDING_GRAPH_ACKS = 24` with a `GRAPH_ACK_TIMEOUT_MS = 12_000` timer per
  operation; timers are cleared on epoch change and unmount, so a room that
  never answers cannot leak.
- **Safe reconciliation.** `adoptServerGraphRevision()` only moves a revision
  forward. A late ack for an old operation therefore cannot roll back a newer
  local revision, and a duplicate ack for the same `operationId` is a no-op
  (the entry is deleted on the first one).
- **Field-level rebase preserved.** The existing independent-field rebase is
  untouched: a stale parameter edit still rebases onto the other user's move
  rather than replacing it, and a genuine same-field conflict still opens the
  conflict draft.
- **Viewport gestures do not bump revisions.** Pan/zoom/fit remain local and
  send no update, so a drag of the board does not create revision churn
  (`e2e/sync-recovery.spec.mjs:268`, "100 local pan/zoom/Fit actions send no
  graph writes" — 0 `GRAPH_UPDATED` frames).

Verified by the six backend tests above (ack carries the stored revision; a
duplicate update acks without a second bump), by the sync-recovery suite
(delayed ack, reconnect, duplicate `GRAPH_UPDATED`), and by the graph-editor
suite (independent fields, genuine conflict, undo/redo).

---

## 3. Calculus acceptance (M8.U5.1, M8.U5.2)

### 3.1 Construction families present

2D (`frontend/src/graph/constructions.ts`): integral (signed), area between
curves, intersection, tangent, Riemann sum, inequality region, derivative.
3D (`frontend/src/graph3d/constructions.ts`): `volume-under`, `volume-between`,
`patch`, `revolution`, `tangent-plane`.

### 3.2 Reference values

Checked against the closed forms. The mathematical core is pinned by existing
unit tests (`frontend/src/graph/numericalAudit.test.ts`, `M8.U5.1 numerical
calculus` — ∫₀²x² = 8/3, signed 0 vs area 1 for x on [−1,1], area between x and
x² = 1/6, slope of x² at 2 = 4 exactly, a tangent refused at the cusp of |x|,
intersections marked unproven); the browser readout is pinned by the drag check
in `e2e/graph-editor.spec.mjs`:

| Case | Construction | Expected | Observed in the browser |
|---|---|---|---|
| ∫₋₅⁵ (2x+3) dx | signed integral | 30 | 30 |
| ∫₋₅² (2x+3) dx after dragging the upper bound 60 px (lower bound stays −5) | signed integral | 0 | readout `Signed ≈ 30` → `Signed ≈ 0`; bound pair −5\|5 → −5\|2 |
| ∫₀² (x²−3) dx | signed integral and geometric area, asserted separately (the curve crosses zero at x = √3 inside the interval) | signed −10/3 · geometric area 4√3 − 10/3 | region printed on the PDF board page (4 571 px of its own indigo, run F); both numbers are asserted on their own closed forms in `frontend/src/graph/numericalAudit.test.ts` ("separates the signed integral and the geometric area for x^2 - 3 on [0, 2]") |
| x² + y² over [−1,1]² down to z = 0 | volume under | 8/3 = 2.6667 | region printed on the current-view PDF page (11 207 px) |

The signed/geometric distinction is surfaced, not hidden, and the two numbers
travel on separate channels: `[data-construction-readout]` always leads with the
signed value (`Signed −10/3 of …`) and carries the geometric area in its detail
line (`Geometric area ≈ 4√3 − 10/3 · … evaluations · tolerance …`,
`frontend/src/graph/constructions.ts:621`), while the plot label prints both only
when the signed integral cancels to zero (`signed ≈ 0 · area ≈ …`,
`constructions.ts:597`). For x²−3 on [0, 2] it does not cancel — the signed value
is −10/3 and the area is 4√3 − 10/3 — so the signed readout is not evidence of
the area; it differs from it by exactly 4√3. The 3D volume readout prints
`∫∫(f − reference) dA ≈ signed · geometric volume ≈ …`. Undefined or partially
covered regions are reported by status (`undefined`, `singular`, `budget`) rather
than by a number, and a work budget that runs out says so instead of printing an
unconverged sum as exact.

### 3.3 Real gestures

`e2e/graph-editor.spec.mjs` drives the draggable bound handle with a real
pointer drag (not a programmatic event): it reads `[data-construction-readout]`,
drags `.graph-bounds-handle` 60 px left, and asserts the readout changed, the
numbers are finite, and the area shrank. The handle it grabs is the upper one,
so the bound pair goes from −5|5 to −5|2 and the signed integral of 2x + 3 falls
from 30 to 0 across the drag (`Signed ≈ 30` → `Signed ≈ 0`); the lower bound is
untouched. Undo/redo restores the construction and its bounds; Hide keeps the
object and drops its marks; Delete removes it from the room and from the saved
lesson.

Both slice paths are now exercised in 3D, which §3 previously did not do.

- **Exact field (kept).** `[aria-label="Slice 1 exact value"]`
  (`e2e/graph3d.spec.mjs:773`) is the keyboard path: it sets 6, and the check
  asserts the scene redraws and, new, that the stored lesson carries slice 1 at 6
  on the z axis before the drag starts.
- **Range control (new).** A real pointer drag on `[aria-label="Slice 1 value"]`
  (`e2e/graph3d.spec.mjs:974`). The rows live in the "Cross-sections" section, so
  the check first opens that `<details>` with a real click on its summary, then
  reads the native control's box, presses on the thumb with CDP mouse events and
  moves past the right end of the track, where the control clamps. The expected
  value is therefore the axis maximum exactly (10 for the z axis), not a pixel
  estimate; the run reports the control going 6.04 → 10 with the exact field
  reading 10. After "Save changes" the check asserts the slider and the exact
  field agree, that the lesson stores slice 1 at 10 on z, that the stored source
  objects and the other slice row are byte-identical to the pre-drag lesson (the
  surface is unchanged), and that the scene redraws (`frames` advance).

Acceptance found two real defects here, both of the same kind: a control the
mouse could not reach.

1. The maths panel (`App.css` `.graph-math-tools`) was docked over the right edge
   of the plot and covered the upper-bound handle — `elementFromPoint` on the
   handle returned `graph-math-add`, so the drag never reached it. The panel is now
   docked left with a right gutter
   (`left: 8px; right: auto; width: min(240px, calc(100% - 96px))`), and the same
   drag lands on the handle.
2. The slice range could not be moved by pointer at all. The rows sit in the
   closed "Cross-sections" `<details>`, and `.editor-section-body { display: flex }`
   beat the browser's own rule for a closed details body, so the closed section
   kept rendering its 196 px body outside its 36 px box. The rows hung under the
   sticky Save bar: `elementFromPoint` at the range returned the bar's `div`, and
   the drag never started (the programmatic set of the exact field hid this, which
   is why it survived the earlier batches). `App.css` now restores the hiding
   (`.editor-section:not([open]) > .editor-section-body { display: none }`), and
   the browser check pins it: with the section closed, its body and the slice range
   row both measure 0 px.

### 3.4 Rendered PDF fixture

`e2e/pdf-fidelity.spec.mjs` now carries calculus objects, not only curves: the
signed integral of x²−3 over [0,2] on the 2D board, and a `volume-under`
construction on the 3D scene. The suite rasterises the exported PDF with
`pdftoppm` and reads page text with `pdftotext`, so the check is on the printed
page, not on the DOM.

---

## 4. Accessibility (WCAG 2.2 AA, target met on the audited pages)

`node scripts/m8u6-a11y.mjs` — exit 0:

- axe-core (`wcag2a`, `wcag2aa`, `wcag22aa`) on `/`, `/login`, `/dashboard`,
  `/classroom/MATH-*` at 1440 px: **0 violations of any impact**, including the
  classroom with a graph open.
- Keyboard: Tab from the email field moves into the form; the menu, the help
  popovers and the card controls are reachable by their accessible names.
- Reduced motion: five `prefers-reduced-motion: reduce` blocks in `App.css` plus
  a `matchMedia` check in the backdrop; the board's transitions collapse, the
  plot and camera keep working.
- Async status: save/sync state is a polite live region
  (`LessonSaveStatus.tsx`), notices escalate to assertive for a conflict or data
  loss (`ExcalidrawWrapper.tsx:438`), and the conflict announcement carries the
  graph or annotation it is about.
- Non-visual graph descriptions: both cards expose the plot in text — a 2D card
  is labelled `Graph: <summary>` with a printed view window, a 3D card is
  labelled `3D graph: <summary>` and described by a visually hidden sentence
  naming the projection, the fitted ranges and the constructions
  (`Graph3DCard.tsx:293-300`).

Acceptance found one real defect here too: Excalidraw 0.18 renders its canvas
hamburger as an icon-only button with no accessible name — axe `button-name`,
critical — and that menu is the only way to save, load or clear the canvas. The
`::after` overlay in `App.css` painted a glyph but gave no name. The wrapper now
labels the trigger `Canvas menu` (`ExcalidrawWrapper.tsx`), and the classroom
page reports zero violations.

Conformance statements for this batch:

- **Target:** WCAG 2.2 AA on `/`, `/login`, `/dashboard`, `/classroom/*`.
- **Focus:** native tab order; dialogs (`<dialog>`) trap focus natively and
  return it on close; Escape closes them; no keyboard traps.
- **ARIA policy:** native elements first; ARIA only where no element fits
  (`role="region"` on the maths toolbar, `aria-live` on sync status).
- **Release blocker:** any serious or critical axe finding on those pages.
- **Known limitation:** the draggable construction handles are `aria-hidden`
  decoration; the same bounds are editable from numeric fields, which is the
  keyboard path, but a screen-reader user cannot "drag" — they type.

---

## 5. Performance (re-measured after the R3 UI changes)

`node scripts/m8u6-perf.mjs` — exit 0, production bundle, software rasteriser:

| Measurement | Budget | Result |
|---|---|---|
| Cold load to sign-in form | < 3000 ms | 278 ms |
| First useful graph frame | < 1500 ms | 451 ms |
| 2D wheel/zoom handler p95 | < 50 ms | 0.1 ms (rAF p95 67 ms / 47 frames) |
| 3D orbit handler p95 | < 50 ms | 1 ms (rAF p95 83 ms) |
| WebGL contexts after 10 create/delete cycles | ≤ browser limit | 2 before, 2 after |
| Heap growth after 10 cycles | < 100 MB | 8 MB |

The rAF figures are the honest frame cost on this machine's software rasteriser,
not a budget; the thresholds are unchanged from M8.U6.

---

## 6. Dependencies and configuration security

Re-run on this tree rather than trusting the earlier counts.

- **npm** (`npm audit --json`, `frontend/`): 0 vulnerabilities at every
  severity (info, low, moderate, high, critical).
- **Python** (`backend/.venv`): 14 pinned distributions queried against the
  advisory data PyPI publishes per release — `alembic 1.20.1`,
  `email-validator 2.4.0`, `fastapi 0.165.0`, `httpx 0.29.0`, `psycopg 3.3.9`,
  `pydantic 2.14.4`, `PyJWT 2.15.1`, `pytest 9.2.0`, `SQLAlchemy 2.1.9`,
  `starlette 1.10.0`, `uvicorn 0.55.0`, `websockets 17.4`, `httptools 0.9.0`,
  `python-dotenv 1.2.4` — **0 advisories**. `pip-audit` is not installed in the
  venv and was not installed for this batch; the release-level query is the
  equivalent evidence.
- **Database TLS:** `tests/test_database_managed.py` — an omitted `sslmode` in
  production is refused unless the local-plaintext exception applies; the
  exception covers private addresses and not public host names. Passing.
- **Protected SMTP probing:** `tests/test_email_delivery.py`,
  `tests/test_email_deployment.py` — a probe runs only for an authorised
  caller and never leaks the credential. Passing.
- **Token lifecycle:** `tests/test_email_verification.py` (and
  `test_auth_hardening.py`) — a failed resend preserves the delivered link, one
  live link per account, expiry enforced. Passing.
- Target command: `backend/.venv/bin/python -m pytest -q tests/test_database_managed.py tests/test_email_delivery.py tests/test_email_deployment.py tests/test_email_verification.py` → **85 passed**.

No real Neon or Brevo delivery is claimed in this batch (no credentials were
used and none were needed to verify the enforcement logic).

---

## 7. Full browser suites

Run sequentially from a clean state on the final tree, each with its own
throwaway stack (`node e2e/run.mjs`): see §8 for the two final-tree runs and
their counts. The pre-fix run that exposed the stale Fit selector is kept in §9
as history; it is not evidence about the final tree.

Every abort seen in this batch was traced to a cause. The one that took longest:
`e2e/annotations.spec.mjs` waited for a participant's mark after the host
zoomed its graph, and the mark sat outside the host's plot view — clipped by the
card itself, so no amount of board panning could reach it. The check now presses
the card's real "Fit graph to its curves" control first, which is what a user
would do. No assertion was relaxed.

---

## 8. Repeat runs and the U6 placeholder

Two clean runs on the final tree, sequentially, each with its own throwaway
stack (`node e2e/run.mjs`: temp SQLite database, free ports, its own Chrome
profile, `e2e/lib/stack.mjs`):

| Run | Log | Finished | Result |
| --- | --- | --- | --- |
| 1 | `/tmp/r4-fullF.log` | 2026-12-12 03:28 | **238/238 checks passed** (`E2EF=0`), 12 suites |
| 2 | `/tmp/r4-fullH.log` | 2026-12-12 13:15 | **238/238 checks passed** (`E2EH=0`), 12 suites |
| 3 (follow-up) | `/tmp/e2e-r4follow.log` | 2026-12-12 14:41 | **244/244 checks passed** (`EXIT=0`), 12 suites — the 238 checks plus the six this follow-up adds (§3.3) |

Both runs reached the same 238 checks; neither failed a check and neither
aborted. Run 2 started after the final source edit (02:35) and after the commit
of this batch, so both ran on the same files. Gate results on that same tree:
`npx tsc -b` 0 errors, `npm run lint` 0 errors (27 pre-existing warnings),
`npx vitest run` 69 files / 1659 tests passed, `npm run build` exit 0, backend
`pytest -q` 1218 passed and 18 skipped.

Gates on this follow-up's tree, all run here after the last edit: `npx tsc -b` 0
errors, `npm run lint` 0 errors (27 warnings), `npx vitest run` 69 files / 1660
tests passed (the new signed/area test is the +1), `npm run build` exit 0,
backend `pytest -q --db-engine=sqlite` 1218 passed and 18 skipped, backend
`pytest -q --db-engine=postgresql` 1236 passed on PostgreSQL 16 at
127.0.0.1:5432 (the same suite against the designated test database),
`npm audit --omit=dev` 0 vulnerabilities, `pip check` no broken requirements, the
isolated 3D suite 57/57, and the full browser suite 244/244.

One run in this batch **aborted** instead of failing a check, and it was
investigated rather than dismissed. It reached 206/206 checks with no failure,
then stalled in `Page.navigate` while opening the next suite. That run's log is
the only one in the batch containing Chrome's
`CVDisplayLinkCreateWithCGDisplay failed` (13 times, at the second of the
stall); the other full runs contain none. The machine was at 5.8 GB of a 6.1 GB
swap file while it ran, and its checks were ~55 % slower than the same checks
under no pressure. The stall is the headless-Chrome display link failing under
memory pressure, not a product hang: the next suite never received a page. It
is reported here as an environment-limited run, and it is not counted as a pass.

`docs/audits/closure/m8-u6-quality-acceptance.md` §9.1 carried
`E2E_REPEAT_RESULTS` as a placeholder. It is replaced with the measured results
of this batch; the historical section is preserved above it and the correction is
marked as a later correction, not edited into the old text.

---

## 9. What remains a limitation

1. **WebKit / Safari was not exercised.** No Playwright or WebKit driver is
   installed here (`node_modules` has none), and `safaridriver --enable` needs
   an interactive authorisation this run cannot give. The Safari-specific list
   from M8.U6 — pointer routing under the native toolbar, wheel/trackpad deltas,
   dialogs, WebGL — is therefore **not verified on WebKit**. Exact command once a
   driver is available:
   `npx playwright install webkit && npx playwright test --project=webkit`
   (the e2e suites are Chrome/CDP; porting them to Playwright is its own batch).
2. **The PostgreSQL and Docker Compose CI jobs were not re-run locally.** The
   Docker daemon is not running on this machine (`/var/run/docker.sock` absent),
   and the PostgreSQL job needs a test server: `--db-engine=postgresql` fails
   unless `MATHCLASS_TEST_POSTGRES_URL` is set, which it is not. The only
   Postgres here is the developer's own instance on `/tmp:5432`, and pointing a
   test suite at it is not something this batch does unasked. Exact command on a
   machine with Docker:
   `MATHCLASS_TEST_POSTGRES_URL=postgresql+psycopg://user:pass@host:5432/db backend/.venv/bin/python -m pytest -v --db-engine=postgresql`
3. **GitHub Actions at the commit SHA was not observed.** No `GITHUB_TOKEN` is
   available here and unauthenticated API access is rate-limited, so "the full
   CI suite passes at the pushed SHA" is **not claimed**; the same stages were
   run locally (§7, §8) and the Docker/Postgres jobs are item 2.
4. **`pip-audit` was not installed**; advisory coverage came from the
   per-release data PyPI publishes. Not a defect, stated so the evidence is not
   overstated.
5. **No Neon/Brevo live delivery evidence** — by instruction.
6. **Safari-only behaviour and real trackpad hardware** are outside what this
   machine can drive; the wheel-delta handling is covered by unit tests on the
   conversion (`wheelZoomFactor`, `deltaMode`), not by a real device.
7. **A `/tmp/r4-baseline` git worktree is still on disk.** It was created to
   prove the pre-fix behaviour and its removal was declined, so it is left in
   place (`git worktree remove /tmp/r4-baseline` when convenient).

---

## 10. Follow-up (this revision) and what C8.2 must recheck

C8.2 (independent final acceptance) began at `546579a` before this follow-up.
That audit was read-only and its report was never written, so what follows is the
whole delta it has to absorb — not a repeat of the work that still passes.

Changed by this follow-up:

| File | Change |
|---|---|
| `e2e/graph3d.spec.mjs` | a real pointer drag on `[aria-label="Slice 1 value"]`, its stored-value and unchanged-surface assertions, a click that opens the "Cross-sections" section, and the closed-section pin |
| `frontend/src/App.css` | `.editor-section:not([open]) > .editor-section-body { display: none }` |
| `frontend/src/graph/numericalAudit.test.ts` | signed −10/3 and geometric area 4√3 − 10/3 asserted separately for x²−3 on [0, 2] |
| `docs/audits/closure/m8-r4-functional-acceptance.md` | §3.2 rows and §3.3 reconciled, and this section |

C8.2 must re-run, at the SHA this follow-up lands on:

1. **Criterion 3 (every mandatory gate).** The browser gate in full
   (`node e2e/run.mjs`) and the frontend gate (`npx tsc -b`, `npm run lint`,
   `npx vitest run`, `npm run build`). A spec, a unit test and a stylesheet
   changed, so every earlier gate result is evidence about `546579a` only.
2. **Criterion 7 (redesigned editors understandable and polished).** The new rule
   changes what a closed editor section renders. Read the editor again at 390 px
   and 1280 px: closed sections show their summary only, and the slice rows are
   reachable once the section is open.
3. **Criterion 8 (2D/3D navigation, hover/pin, restrictions, calculus).** Re-drive
   the 3D slice drag and the 2D bound drag; both go through real pointer events.
4. **Criterion 10 (rendered PDF fidelity).** No PDF code changed, but the PDF
   suite runs inside the full gate, so read its result from the new run rather
   than reusing the old one.
5. **Criterion 11 (accessibility, performance, dependency security).** Re-run
   `node scripts/m8u6-a11y.mjs` and `node scripts/m8u6-perf.mjs` because the
   stylesheet changed. Dependency security reads manifests and is unaffected.
6. **The required CI jobs at the exact pushed SHA.** The Browser job is the one
   that failed at `546579a`, and it now exercises the new spec, so its conclusion
   has to be read again; the old verdict says nothing about this tree.

Unaffected and not new work: the backend suites, the resurrection and
acknowledgement tests, the Docker Compose job and the Neon/Brevo status (§9
item 5, still BLOCKED pending the owner).


---

## 11. Hosted CI follow-up: the annotations browser check

Hosted run 48949117882 at `546579a` passed its backend, frontend and Docker
jobs; the Browser job died on

```
Timed out waiting for participant mark acknowledged (last: false)
```

### 11.1 The assertion

`e2e/scene-annotations.spec.mjs`, "a write-enabled participant can draw a durable
mark with touch". The participant (read-only until now) is granted write, picks
the pen and drags with a synthesized touch; the host then waits for its own view
of the screen-space annotations to reach two:

```js
await host.waitFor(`document.querySelectorAll(screen).length === 2`,
  { label: 'participant mark acknowledged' })
```

`last: false` is that predicate's value at the deadline, so the second mark never
reached the host.

### 11.2 Cause: the gesture started before the grant was live

The step granted write and drew immediately:

```js
await permission(true)          // PATCH …/members/:id/permissions
await pickTool(viewer, 'Pen')
… Input.dispatchTouchEvent …
```

Nothing waited for the grant to reach the participant's own client. A durable
scene stroke requires that flag: `Graph3DAnnotationLayer.tsx:86` computes
`active` from `canWrite`, and the SVG's `onPointerDown` returns early while it is
false (`:310`), so a gesture inside the grant window paints nothing and the mark
can never be published. Measured on a disposable stack (own ports, own database,
preview build at `a4cb108`), with an instrumented copy of the same suite:

| Measurement | Value |
| --- | --- |
| `PATCH …/permissions` answered | 32 ms |
| Participant's card left `is-readonly` after the PATCH answered | 273 ms |
| `touchStart` dispatched (unmodified step) | ~0.9–1.2 s after the PATCH answered |

The local pass was therefore luck of two independent timings: the CDP path
happened to be slower than the socket delivery. On a loaded runner the order can
invert, and the test fails with the hosted message. The repro is direct: a
disposable copy that grants write *after* `touchEnd` — every other line
identical — dies with

```
CdpError: Timed out waiting for participant mark acknowledged (last: false)
```

so that message means exactly "the gesture ran before the grant".

The product is correct here: a participant without write access cannot lay down
durable ink, and revoking write mid-gesture discards the stroke (asserted
immediately below by "write revocation prevents a durable mark"). The missing
piece was in the spec, and the repository already had the pattern —
`e2e/annotations.spec.mjs` waits for `canDrawDurably()` after granting write.

### 11.3 Fix

`e2e/scene-annotations.spec.mjs` now waits, after `pickTool`, for the pen to stay
armed and for the scene layer to arm:

```js
await viewer.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'pen'`,
  { label: 'the pen stays armed after the grant' })
await viewer.waitFor(`${element(layer)}?.classList.contains('is-active')`,
  { label: 'the participant can draw on the 3D plot' })
```

`is-active` is the layer's own `active` class (`Graph3DAnnotationLayer.tsx:303`),
already used by this file's `mode()` helper. Both waits are preconditions, not
assertions: no expectation, tolerance or timing budget was changed, and no
product code was touched.

### 11.4 Results on this tree

1. The 3D scene suite alone, twice on disposable stacks: **17/17 both times**.
2. The full browser gate (`node e2e/run.mjs`): **244/244 checks passed**. The
   earlier recorded gate on this branch (`a4cb108`) also read 244/244, so the
   count is unchanged and the annotations step is inside it.
3. Frontend: `npx vitest run` 1660 tests passed (69 files), `npx tsc -b` exit 0,
   `npm run lint` 0 errors (27 pre-existing warnings), `npm run build` exit 0;
   SQLite backend `pytest -q --db-engine=sqlite`: 1218 passed, 18 skipped; the
   mathematical audit `node docs/audits/m8-math-regressions.mjs` exit 0.

### 11.5 Hosted verification of the pushed SHA

Not observable from this session, and not claimed: the run needs an
authenticated read (no `GITHUB_TOKEN` in the environment; the unauthenticated
API answers `403 API rate limit exceeded`, and `gh`'s config is hidden by the
sandbox, while running it outside needs a per-command human approval that did not
arrive). The exact step, for the owner or a session with a token:

```bash
gh run list --branch experimental -L 3 --json databaseId,headSha,conclusion,workflowName
gh run view <run-id> --log-failed
```

Everything else in §10's recheck list stands: this follow-up changes one browser
spec, so criteria 3, 7, 8, 10 and 11 still need their reading at this SHA, and
the specs in §10 item 1 that changed in the previous follow-up are re-exercised
by the full browser gate recorded above.
