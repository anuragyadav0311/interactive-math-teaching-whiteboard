# M8.C8.2 — Independent final acceptance audit (follow-up)

**Verdict: NO-GO.**

**Audited revision:** `ec852ed` on `experimental`; this report is its own later
commit and every verdict below applies to the tree at `ec852ed`. It sits on three
code commits — `a56ae68` (tracked measurement harnesses), `6cc62fe` (roster
closes when the window shrinks) and `ec852ed` (callout halo chosen against the
ink, durable mark asserted before its copy) — plus `b441280` (the accepted write
grant before the touch gesture). `b441280` is on the remote and its hosted run
**48966354995 failed the Browser job**; `a4cb108`'s run **48960881525** failed the
same job on a null geometry access. Both are recorded in §2.1 and §6, with what
could and could not be observed.

Three blockers remain, and the acceptance rule ("the exact final SHA has passing
required CI jobs") is not satisfied:

- **D-01 — the hosted Browser gate is red, and the fix is not pushed.** Run
  48966354995 on `b441280` passed Backend (SQLite), Backend (PostgreSQL 16),
  Fresh Docker Compose startup and Frontend, and failed Browser, which aborted at
  `Timed out waiting for participant mark acknowledged (last: false)` after the
  transient ink and laser checks passed. `ec852ed` changes the same spec so the
  drawing browser's own durable mark is asserted before the second browser's
  copy, but it **cannot be validated hosted from this session**: job logs answer
  `403` without a token, the unauthenticated API is intermittently rate limited,
  and `git push origin experimental` fails with
  `fatal: could not read Username for 'https://github.com'`. "Passing required CI
  at this SHA" is **unverified, not refuted**.
- **D-02 / D-03 — Neon and Brevo neither closed nor accepted (open).** Unchanged:
  no credentials (only `.env.example`) and no written owner acceptance in the
  repository. Kept open deliberately; real staging validation needs the owner's
  separate approval, and no secret was requested here.
- **D-04 — one browser scenario is order-dependent (low, open).** Three
  full-suite passes gave 241/244, 247/248 and **247/247**: the second failure was
  my own roster handler shifting the board and is fixed in `6cc62fe`; the first
  (stale-base rebase) never recurred and its suite alone passes 20/20 twice, so
  its cause is recorded as unexplained rather than fixed (§6).

`D-10` (performance evidence for this tree) stays **closed**; `D-12`, `U-01` and
`U-02` are **closed** in this revision with the evidence in §2, §4 and §6.

---

## 1. Changes since the parent audit

| Commit | Change |
| --- | --- |
| `4e2a44f` | `frontend/src/App.css`: a closed `<details>` body no longer paints outside its box (slice rows were under the sticky Save bar, so no pointer reached them) |
| `a4cb108` | closure documentation for the R4 follow-up |
| `b441280` | `e2e/scene-annotations.spec.mjs`: waits for the write grant to be live before the touch gesture (hosted browser failure) |
| `a56ae68` | `.gitignore` + `scripts/m8u6-a11y.mjs`, `scripts/m8u6-perf.mjs`: the two measurement harnesses the closure reports cite are tracked (D-12) |
| `6cc62fe` | `ClassroomPage.tsx`: a window shrunk below the 901 px docked breakpoint closes the roster, and it is never forced open (U-01) · `e2e/responsive.spec.mjs`: asserts the roster does not cover the board on entry and closes on shrink |
| `ec852ed` | `frontend/src/services/annotationRaster.ts`: the export halo is chosen against the ink, so a light pen colour gets a dark halo instead of white (U-02) · `frontend/src/graph/annotations.test.ts`: four assertions pin the halo rule · `e2e/scene-annotations.spec.mjs`: asserts the drawing browser's own durable mark before the second browser's copy |

`546579a..ec852ed` touches no dependency manifest and no backend file. Behavioural
results recorded by the parent audit for criteria 4–10 therefore still describe
this tree; the gates that could move (browser, PDF, accessibility, performance)
were re-run here (§2).

## 2. Gates at `ec852ed`

Run in this working copy of the SHA (clean tree, preview build), except the two
measurement harnesses, which ran from a clean worktree of `a56ae68` where they were
first tracked. Both are unchanged since, and the three later commits touch the
roster handler, the export rasteriser and two spec files — none of them on a
measured path.

| Gate | Command | Result |
| --- | --- | --- |
| Frontend unit | `npx vitest run` (in `frontend/`) | 69 files, **1664 passed** (4 new callout-contrast assertions) |
| Type check | `npx tsc -b` | exit 0 |
| Lint | `npm run lint` (oxlint) | **0 errors**, 27 pre-existing warnings |
| Build | `npm run build` (`tsc -b && vite build`) | exit 0 |
| Backend SQLite | `backend/.venv/bin/python -m pytest -q --db-engine=sqlite` from `backend/` | **1218 passed, 18 skipped** |
| Mathematical probes | `node docs/audits/m8-math-regressions.mjs` | exit 0, all PASS |
| Browser, two participants | `node e2e/run.mjs` | **247/247 checks passed, exit 0** (three full-suite passes: 241/244, 247/248, then 247/247 — §6 D-04) |
| PDF fidelity | `runPdfFidelitySuite` (harness, dev build) | **10/10 checks**, five PDFs written; callout re-measured at native scale (§4) |
| Accessibility | `node scripts/m8u6-a11y.mjs`, clean worktree | all checks passed, exit 0; axe `[]` on `/login`, `/dashboard`, `/classroom`, both themes, 390 and 1440 |
| Performance | `node scripts/m8u6-perf.mjs`, clean worktree | exit 0, every budget met (§3) |
| Backend PostgreSQL 16 | `--db-engine=postgresql` | **not re-run here** — needs `MATHCLASS_TEST_POSTGRES_URL` for the owner's instance (unset); backend Python files are byte-identical to `546579a`, where this gate measured 1236 passed |
| Docker Compose | — | not runnable on this machine (no Docker daemon); the CI job "Fresh Docker Compose startup" is the only evidence, and it passed at `b441280` (§2.1) |
| Dependency security | `npm audit`, `pip check` | carried over from `546579a` (0 vulnerabilities, no broken requirements): `frontend/package-lock.json`, `backend/requirements*.txt` and `pyproject.toml` are unchanged across `546579a..a56ae68` |

Build and the mathematical probes were re-run once more on the report commit
`5496b90` itself (`npm run build` → `BUILD_EXIT=0`, `✓ built in 1.07s`;
`node docs/audits/m8-math-regressions.mjs` → `AUDIT_EXIT=0`), so the two gates that
read this document's own directory are green on the tree that ships the report and
not only on its parent.

### 2.1 The hosted runs, as far as they could be read

| Run | SHA | Required jobs | Browser job |
| --- | --- | --- | --- |
| 48960881525 | `a4cb108` | Backend SQLite, Backend PostgreSQL 16, Docker Compose, Frontend passed | **failed** on a null geometry access after the keyboard drawing check |
| 48966354995 | `b441280` | Backend SQLite, Backend PostgreSQL 16, Docker Compose, Frontend passed | **failed**, ~2m36s in, at `Timed out waiting for participant mark acknowledged (last: false)`, after the transient ink and laser checks passed |
| 48985978145 | `e519b95` | Backend SQLite, Backend PostgreSQL 16, Docker Compose, Frontend passed | **failed** in the scene-annotation suite: the write grant and the armed pen / live layer waits passed, and the run stopped before the participant's own browser had its two `scene-screen` marks (§8) |

Job *logs* answer `403` here (they need a token; the unauthenticated API is also
intermittently rate limited), so the failing step's own output could not be read —
only the job list and the step names the check reported. `ec852ed` is not pushed,
so it has no run at all.

The timeout's cause was pursued for three hours with disposable stacks and is
**not reproduced** (§7.8): the scene-annotation suite passed four runs under 8×
CPU load, including one instrumented run that read the participant's own marks,
the layer's `is-active`, the armed tool and the persisted lesson. Permissions,
gesture targeting and the acknowledgement path were each excluded by evidence.
**Update (§8, `e519b95` run 48985978145):** the hosted failure moved to the
participant's own durable-touch step and the cause was measured locally — touch
emulation re-lays the classroom out (the scene layer moved +63 / −58 px at
1440×900) asynchronously while the gesture was measured and delivered in the
mouse layout. The spec now emulates first, measures in the delivered layout and
keeps emulation until the stroke exists, with a named assertion on the delivered
pointer events. That is a stricter assertion, not a wider timeout.

## 3. Performance: independent numbers vs the R4 report

Same script, same app code. The last column is a run from a clean worktree of
`a56ae68` (`git worktree add --detach`, installed dependency trees symlinked),
using the harness exactly as tracked, so the numbers come from committed files
and not from a local copy (D-12).

| Probe | Budget | R4 report (`a4cb108`) | Audit at `b441280` | **`a56ae68`, clean worktree** |
| --- | --- | --- | --- | --- |
| Cold load | < 3000 ms | — | 325 ms | **238 ms** |
| First useful graph frame | < 1500 ms | — | 821 ms | **346 ms** |
| 2D wheel/zoom handler p95 | < 50 ms | 0.1 ms (rAF p95 67 ms / 47 frames) | 0.2 ms (rAF p95 133 ms / 45 frames) | **0.1 ms (rAF p95 50 ms / 47 frames)** |
| 3D orbit handler p95 | < 50 ms | 1 ms (rAF 83 ms) | 1.3 ms (rAF p95 117 ms) | **1.1 ms (rAF p95 117 ms / 37 frames)** |
| WebGL contexts after 10 create/delete cycles | within browser limit | — | 2 → 2 | **2 → 2** |
| Heap growth after 10 cycles | < 100 MB | — | +3 MB | **+6 MB** |
| Main-thread long tasks | recorded, not gated | — | 2099 ms across 31 tasks | **1322 ms across 21 tasks** |

Every budget the script enforces passes. The gated metric is the event-handler
p95, at 0.1–1.3 ms against a 50 ms budget; the rAF p95 (50–133 ms between runs
here) is printed as context and moves with machine load — the same code measured
1.6–2× slower in the `b441280` pass than in the `a4cb108` report. Treat the R4
figures and these as separate measurements; neither substitutes for the other,
and none of them is a hosted-runner measurement.

## 4. Manual inspection

Screenshots were captured in this audit (disposable stack, `preview` build) and
read directly, and the PDF suite's output was rasterised with `pdftoppm` and read
page by page.

- **`/` at 1280** — header, hero card, "Create a Room" / "Join a Room" panels;
  hierarchy and spacing clean, no overflow, the domain-restriction option is
  visibly disabled with its reason stated.
- **`/login` at 1280** — single card, labelled fields, no clipping.
- **Classroom at 1280** — one toolbar row (select, hand, shapes, connector,
  text, image, eraser, laser, library) with the maths island bottom-left and the
  roster/session panel right; empty-state copy centred; nothing overlaps.
- **Classroom at 390** — document width equals the viewport
  (`scrollWidth = clientWidth = 390`, no horizontal overflow) and no text
  overlaps. **On a fresh 390 px entry the roster is not mounted at all**, so it
  cannot cover the board: this draft's earlier "roster covers three quarters of
  the canvas" reading came from a page whose viewport was changed after load,
  which is the case the new `matchMedia` handler now closes. Both are pinned by
  `e2e/responsive.spec.mjs`: the roster must not intersect the board's box on
  entry at 390/768/1440, and a window shrunk below the 901 px breakpoint must
  close the roster rather than leave it over the board (**U-01 closed**; both
  assertions pass in the browser gate in §2).
- **PDF export (3 pages, `pdftoppm -r 90` and a native-scale pass)** — header,
  running footer "Page 2 of 3", vector 2D plot, 3D surface with axes and
  orientation cards, the equation, and an annotation card with long text wrapped;
  page 2 is the board page and the suite's pixel comparison against the real
  board page passes. **The "Surface anchor" callout now carries a dark halo (U-02
  closed):** the same pixels measured **1.91:1** against the old white halo and
  **4.05:1** against the dark halo as rendered at native raster scale (the pure
  ink/halo pair is 5.85:1 by the WCAG formula; the composited figure includes
  antialiased edge pixels, so the smallest text is legible but not at 4.5:1 on
  every edge pixel). `annotationRaster.ts` now chooses the halo against the ink,
  and four new assertions in `frontend/src/graph/annotations.test.ts` pin it.

## 5. Traceability matrix

| # | Criterion | Evidence at `ec852ed` | State |
| --- | --- | --- | --- |
| 1 | Both original experimental histories preserved | merge `6e8d14d` has parents `62d2576` and `c8c6357`; single root; linear since | **MET** |
| 2 | Committed tree holds every intended fix; no unreviewed dependence on uncommitted files | clean tree; the two measurement harnesses are now tracked (`git ls-files scripts` lists exactly `m8u6-a11y.mjs` and `m8u6-perf.mjs`) and ran from a clean worktree of this SHA (§3) | **MET** (D-12 closed) |
| 3 | Every mandatory gate passes | §2: vitest 1664, lint 0 errors, tsc 0, build 0, SQLite 1218, math audit, PDF 10/10, a11y, perf, browser 247/247; PostgreSQL and Docker not re-run here (unchanged code / no daemon); the hosted Browser job was **red at the parent SHA and unobserved here** (D-01) | **NOT MET — hosted CI unverified (D-01)** |
| 4 | One native-style toolbar; every tool acts; no native feature lost | carried over from the parent audit (island-only toolbar driven live through `Add graph`), plus the browser gate above exercises tool selection, laser, highlighter, eraser, undo/redo in two browsers | **MET** |
| 5 | Graph movement and laser match the approved feel | carried over: orbit `0.01`, wheel `1.12`, exponential pan bounded by the on-screen frustum, laser trail decays; covered by the 3D and navigation suites | **MET** |
| 6 | Annotation controls do not permanently obstruct mathematics | carried over: the layer arms only on tool selection; slice rows reachable after `4e2a44f`; asserted by the pointer-drag check in the 3D suite | **MET** |
| 7 | Redesigned editors understandable and polished | carried over from the parent audit's keyboard/axe passes; §4 screenshots at 1280 look finished, and at 390 the board is no longer blocked (U-01 closed) | **MET** |
| 8 | 2D/3D navigation, hover/pin, restrictions, calculus correct | carried over: math audit probes pass here; suite assertions unchanged | **MET** |
| 9 | Conflicts keep both drafts, acks converge, deleted graphs cannot resurrect | carried over from the parent audit (R4 sync batch); the five graph-event tests are inside the 1218 and the sync suites inside the 247; the rebase scenario also passed in passes 2 and 3 | **MET** |
| 10 | Persistence, permissions, PDF fidelity | the browser run includes persistence/reload/PDF checks; PDF read page by page in §4, callout contrast measured before and after the fix | **MET** |
| 11 | A11y, performance, dependency security, deployment evidence current | a11y and perf re-run from a clean worktree (§2, §3); dependencies unchanged since the audited run; deployment: CI job only, unread here (D-01) | **MET for a11y/perf/deps; deployment open via D-01** |
| 12 | Neon and Brevo closed or explicitly accepted | nothing in the repo; no credentials | **NOT MET (D-02/D-03)** |

## 6. Defect register

| ID | Severity | Defect | State |
| --- | --- | --- | --- |
| D-01 | blocker | Required CI at the exact pushed SHA cannot be shown. Run 48966354995 (`b441280`) failed **Browser**; run 48960881525 (`a4cb108`) failed it on a null geometry access. `ec852ed` carries a stricter assertion for that scenario but is **not pushed** (no credential here: `git push` asks for a username) and job logs are 403 without a token | open |
| D-02/D-03 | blocker | Neon / Brevo staging validation neither closed nor accepted by the owner | open, by instruction |
| D-04 | low | The browser suite carries order-dependent checks: pass 1 (before the roster handler) failed the stale-base rebase scenario 3/3 assertions, while that suite alone passed 20/20 twice on the same tree; pass 2 failed the 2D annotation-editor check, which was traced to the first roster handler forcing the roster open when a window grew and shifting the board mid-gesture (fixed in `6cc62fe`); pass 3 is 247/247. The rebase scenario never failed again, so its cause stays unexplained rather than "fixed" — recorded, not masked, and no wait was widened | open (low) |
| D-10 | — | Performance evidence predated R1–R4 | closed by §3 |
| **D-12** | medium | `scripts/` was git-ignored, so `m8u6-perf.mjs` and `m8u6-a11y.mjs` were absent from every clone | **closed**: `.gitignore` now tracks exactly those two files, and both were re-run from a clean worktree of `a56ae68` (§3: a11y all pass, perf every budget met) |
| **U-01** | medium | The roster could sit over the board at narrow widths | **closed**: on entry the roster is not mounted at 390/768, and a window shrunk below the 901 px docked breakpoint now closes it instead of leaving the overlay over the board (`ClassroomPage.tsx` `matchMedia` handler, asserted in `e2e/responsive.spec.mjs`). Growing the window deliberately does **not** re-open it: forcing it open shifted the board under a stroke and broke the 2D annotation-editor check on the first attempt |
| **U-02** | minor | PDF callout contrast | **closed**: measured 1.91:1 (white halo) → 4.05:1 composited against a dark halo at native raster scale, 5.85:1 for the ink/halo pair; halo chosen by ink luminance in `annotationRaster.ts`, four assertions in `annotations.test.ts` |
| C1 minors | minor | carried over unchanged: `e2e/README.md:11` still says "eight spec files" (12 exist); 14 test files assert on component source; `_as_utc` duplicated (`rooms/router.py:41`, `email/verification.py:44`); island buttons bypass `Icon.tsx` and hardcode `#e03131` (`BoardMathToolbar.tsx:142`); a no-lesson room logs a 404 console error on entry; the focus probe reports `BODY` yet passes | open |

## 7. Claims this audit did not verify

Written as unverified rather than assumed:

1. **Any hosted CI conclusion for `ec852ed`** — it is not pushed, and even the
   pushed parent SHA's job logs are 403 without a token (D-01). What is known is
   the job list: Browser failed at `b441280` and at `a4cb108`.
2. **PostgreSQL at this SHA** — carried over; needs
   `MATHCLASS_TEST_POSTGRES_URL` and a disposable database.
3. **Docker Compose startup** — no daemon on this machine.
4. **Neon and Brevo** — no credentials, no owner acceptance (D-02/D-03).
5. **WebKit/Safari, iOS and Android devices** — untouched by any gate here; the
   390 px screenshots use Chromium's device metrics, not a real phone.
6. **A clean-checkout run of every gate** — the a11y and perf harnesses were
   re-run from a clean worktree of this SHA; the Vite build, vitest, backend and
   browser runs happened in the working copy, with dependency trees symlinked in
   the worktree rather than reinstalled.
7. **The owner's live two-device session** — the browser gate covers two
   participants in one browser, not two physical devices.
8. **The cause of the hosted Browser timeout** — three hours of local work did not
   reproduce it: the scene suite passed 4 runs under 8× CPU load and inside the
   full suite. Permissions are excluded (the transient ink and laser checks pass
   on the same grant), gesture targeting is excluded (the spec waits for the pen
   to be armed and the layer active, and the same gesture draws every time here),
   and the acknowledgement path works locally (the mark reaches
   `GET /rooms/:id/lesson` and the second browser renders it). What remains is a
   hosted-only timing difference on the durable publication path, which the new
   participant-side assertion will identify precisely on its next hosted run.

## 8. Hosted follow-up — the participant's durable touch check

`e519b95` (run **48985978145**) kept Backend SQLite, Backend PostgreSQL 16,
Frontend and Docker Compose green and failed Browser again, now inside the
scene-annotation suite: the write grant and the armed pen / live layer waits both
passed, and the run stopped before the participant's own browser had its two
`scene-screen` marks. The job log is not readable from this workspace (the Actions
API answers `403` without a token), so the cause was traced with disposable local
stacks instead — the same approach §7.8 recorded.

### 8.1 Measured cause

`e2e/scene-annotations.spec.mjs` measured both touch points **before** enabling
touch emulation and dispatched them straight afterwards. Emulation flips
`(pointer: coarse)`, and the app answers that media query with 44 px touch targets
(`frontend/src/App.css:966`, `:2502`, `:3499`, `:4559`; the 3D card's own controls
grow from 26 px, `App.css:3466`). At 1440×900 the scene layer therefore moved from
`top 294, height 338` to `top 357, height 280` — **+63 / −58 px** — and that
relayout is applied asynchronously, after the DevTools command resolves. The
gesture measured in the mouse layout arrived at 0.68 of the layer's height instead
of 0.75, and all three `Input.dispatchTouchEvent` calls were delivered while the
renderer was still adopting the emulation. The up-handler and the mark's render
also still run after the touch sequence returns, so emulation was dropped
(`setTouchEmulationEnabled false`) before the stroke was known to exist.

### 8.2 What did not reproduce here

- A viewport sweep (900/820/760/720/680 px) showed the card is a fixed 420 px
  board object and the coarse shift is constant, so the stale point never left the
  layer: "the point fell outside the layer" is **not** the local failure mode.
- Under `Emulation.setCPUThrottlingRate 12`, twelve alternating gestures (the
  spec's order, then emulate-first) each delivered `pointerdown/pointermove/
  pointerup` with `pointerType: touch` on the layer and each produced a durable
  `scene-screen` mark. Speed alone does not reproduce the hosted stop on this
  machine, so §8.3 removes the dependency instead of retrying a timing.

### 8.3 Fix (no assertion weakened)

`e2e/scene-annotations.spec.mjs`:

1. `Emulation.setTouchEmulationEnabled {enabled: true, maxTouchPoints: 1}` first,
   then wait for `matchMedia('(pointer: coarse)')` and for the layer to be
   `is-active` with a non-zero height in that layout.
2. Measure the two points **there**, so they are exactly 0.55/0.75 and 0.68/0.84
   of the layer that receives them.
3. Record the layer's own `pointerdown/pointermove/pointerup` and fail with
   "the touch reaches the 3D layer as real touch pointer events" when the gesture
   is dropped, so a lost gesture and a lost mutation no longer look alike.
4. Keep emulation on until the participant's own `scene-screen` mark exists, then
   drop it.
5. End the touch with the released point (`touchEnd` carrying `touchTo`) instead
   of an empty `touchPoints` array, so the sequence no longer depends on the
   browser remembering the earlier points.

The pre-existing assertions are unchanged: the drawing browser's own durable mark
first, then the host's copy, then the authoritative `GET /rooms/:id/lesson`
readback, with write revocation still preventing a durable mark.

### 8.4 Verified here, not hosted

- `e2e/scene-annotations.spec.mjs` in an isolated throwaway stack (own backend,
  own vite, throwaway SQLite): **17/17**, including "a write-enabled participant
  can draw a durable mark with touch". Observed before the change on the same
  machine: the same suite **17/17**, which is why §8.2 could not reproduce the
  hosted stop.
- `node e2e/run.mjs` on this tree: **247/247 checks passed**, exit 0.
- `npx vitest run` (`frontend/`): 69 files, **1664 passed**.
- `npx oxlint`: **0 errors**, 27 pre-existing warnings.

**Not verified:** the hosted Browser job on the commit carrying this fix. The
branch's commits are local (no git credentials in this workspace) and the Actions
log needs a token, so D-01 stays **open** until a green required-CI run exists on a
pushed SHA.

## 9. Acceptance

Criteria 1, 2, 4–11 hold on `ec852ed` with the defects registered in §6; D-12,
U-01 and U-02 are closed in this revision. Criterion 3 does not hold — the
required hosted CI is red at the last pushed SHA (`e519b95`, run 48985978145, §8)
and unobserved for the fix in §8.3 — and criterion 12 (Neon/Brevo) is untouched.
**NO-GO.**

Closing it needs two things this session cannot do: the owner's
`git push origin experimental` followed by a green required-CI run on that exact
SHA (`gh run list --branch experimental -L 3` then
`gh run view <run-id> --log-failed`), and the owner's explicit
accept-or-remediate decision on Neon/Brevo. If the next hosted Browser run fails
again, the scene-annotation gesture is now watched at three separate points — the
touch reaching the layer as real pointer events, the drawing browser's own durable
stroke, and the second browser's copy — so the failing message names which half is
losing the mark instead of one opaque timeout.
