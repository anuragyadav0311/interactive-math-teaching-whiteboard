# M8.C8.2 — Independent final acceptance audit (follow-up)

**Verdict: NO-GO.**

**Audited revision:** `b44128037cb1ce9449e7ecd0e3eba299344ebbcb` on `experimental`
(working tree clean: 0 modified, 0 untracked). Parent audit: `546579a`. The
report you are reading is its own later commit; every verdict below applies to
the code revision `b441280`, which differs from it only by this document.

Two blockers remain, and the acceptance rule ("the exact final SHA has passing
required CI jobs") is still not satisfied because no hosted run exists for this
SHA: the commit **is not pushed** — `git push origin experimental` fails with
`fatal: could not read Username for 'https://github.com'` (no `GITHUB_TOKEN` in
this session, `gh`'s config is hidden by the sandbox, and running it outside the
sandbox needs a per-command approval that did not arrive). `origin/experimental`
still reads `a4cb10839613a2f23c65e4e1ff272725f8267b15`.

**Blockers**

- **D-01 — required CI unverified at the exact SHA (open).** The code cause of the
  run-79 failure at `546579a` is diagnosed and fixed (`b441280`, §"Changes since
  the parent audit"), and the browser gate passes 244/244 here, but a *hosted*
  green run at a pushed SHA is the acceptance requirement, and none exists. Hosted
  job logs are HTTP 403 without a token. The exact commands for the owner:
  `git push origin experimental` then
  `gh run list --branch experimental -L 3 --json databaseId,headSha,conclusion,workflowName`.
- **D-02 / D-03 — Neon and Brevo neither closed nor accepted (open).** Unchanged
  from the parent audit: no credentials (only `.env.example`) and no written owner
  acceptance in the repository. Kept open deliberately; real staging validation
  needs the owner's separate approval, and no secret was requested here.

`D-10` (performance evidence for this tree) is **closed** by this audit.

---

## 1. Changes since the parent audit

| Commit | Change |
| --- | --- |
| `4e2a44f` | `frontend/src/App.css`: a closed `<details>` body no longer paints outside its box (slice rows were under the sticky Save bar, so no pointer reached them) |
| `a4cb108` | closure documentation for the R4 follow-up |
| `b441280` | `e2e/scene-annotations.spec.mjs`: waits for the write grant to be live before the touch gesture (hosted browser failure) |

`546579a..b441280` touches no product logic beyond the `App.css` layout rule, no
dependency manifest and no backend file. Behavioural results recorded by the
parent audit for criteria 4–10 therefore still describe this tree, and the gates
that could move (browser, PDF, a11y, perf) were re-run here (§2).

## 2. Gates at `b441280`

Run independently in this working copy. The tree is the SHA (clean), the app is
the preview build of this tree.

| Gate | Command | Result |
| --- | --- | --- |
| Frontend unit | `npx vitest run` (in `frontend/`) | 69 files, **1660 passed** |
| Type check | `npx tsc -b` | exit 0 |
| Lint | `npm run lint` (oxlint) | **0 errors**, 27 pre-existing warnings |
| Build | `npm run build` | exit 0 |
| Backend SQLite | `backend/.venv/bin/python -m pytest -q --db-engine=sqlite` from `backend/` | **1218 passed, 18 skipped** |
| Mathematical probes | `node docs/audits/m8-math-regressions.mjs` | exit 0, all PASS |
| Browser, two participants | `node e2e/run.mjs` | **244/244 checks passed** |
| Accessibility | `node scripts/m8u6-a11y.mjs` | all checks passed, exit 0; axe `[]` on `/login`, `/dashboard`, `/classroom`, both themes, 390 and 1440; dialog trap, Escape, tab order pass |
| Performance | `node scripts/m8u6-perf.mjs` | exit 0, every budget met (§3) |
| Backend PostgreSQL 16 | `--db-engine=postgresql` | **not re-run here** — needs `MATHCLASS_TEST_POSTGRES_URL` for the owner's instance (unset); backend Python files are byte-identical to `546579a`, where this gate measured 1236 passed |
| Docker Compose | — | not runnable on this machine (no Docker daemon); the CI job "Fresh Docker Compose startup" is the only evidence, and it is unavailable for this SHA (D-01) |
| Dependency security | `npm audit`, `pip check` | carried over from `546579a` (0 vulnerabilities, no broken requirements): `frontend/package-lock.json`, `backend/requirements*.txt` and `pyproject.toml` are unchanged across `546579a..HEAD` |

## 3. Performance: independent numbers vs the R4 report

Same script, same app code; run now on this tree (8-core Apple silicon, software
rasteriser), with the R4 report's own figures beside it so the two are not
conflated.

| Probe | Budget | R4 report (`a4cb108`) | **This audit (`b441280`)** |
| --- | --- | --- | --- |
| Cold load | < 3000 ms | — | **325 ms** |
| First useful graph frame | < 1500 ms | — | **821 ms** |
| 2D wheel/zoom handler p95 | < 50 ms | 0.1 ms (rAF p95 67 ms / 47 frames) | **0.2 ms (rAF p95 133 ms / 45 frames)** |
| 3D orbit handler p95 | < 50 ms | 1 ms (rAF 83 ms) | **1.3 ms (rAF p95 117 ms)** |
| WebGL contexts after 10 create/delete cycles | within browser limit | — | **2 → 2** |
| Heap growth after 10 cycles | < 100 MB | — | **+3 MB** |
| Main-thread long tasks | recorded, not gated | — | **2099 ms across 31 tasks per 2 s window** |

Every budget the script enforces passes. The gated metric is the event-handler
p95; the rAF p95 is printed as context and is **1.6–2× worse here than in the R4
report** on identical code — machine load during measurement, not a regression.
Treat the R4 figures and these as two separate measurements; neither is a
substitute for the other.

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
  overlaps, **but the Room Roster opens over the board on entry and covers about
  three quarters of the canvas**, leaving a sliver of the toolbar (U-01).
- **PDF export (3 pages, `pdftoppm -r 90`)** — header, running footer
  "Page 2 of 3", vector 2D plot, 3D surface with axes and orientation cards, the
  equation, and an annotation card with long text wrapped; page 2 is the board
  page and the suite's pixel comparison against the real board page passes. One
  blemish: the "Surface anchor" callout sits on top of the 2D plot fill in green
  on green/blue, legible but low contrast (U-02).

## 5. Traceability matrix

| # | Criterion | Evidence at `b441280` | State |
| --- | --- | --- | --- |
| 1 | Both original experimental histories preserved | merge `6e8d14d` has parents `62d2576` and `c8c6357`; single root; linear since | **MET** |
| 2 | Committed tree holds every intended fix; no unreviewed dependence on uncommitted files | clean tree, all four R-batch fixes present by `git log`/`git diff`; **but** the measurement harnesses live in git-ignored `scripts/` (D-12) | **MET with defect D-12** |
| 3 | Every mandatory gate passes | §2: frontend, SQLite, math, browser 244/244, PDF, a11y, perf all pass here; PostgreSQL and Docker not re-run here (unchanged code / no daemon) and no hosted run exists for this SHA | **MET locally, unverified hosted (D-01)** |
| 4 | One native-style toolbar; every tool acts; no native feature lost | carried over from the parent audit (island-only toolbar driven live through `Add graph`), plus the browser gate above exercises tool selection, laser, highlighter, eraser, undo/redo in two browsers | **MET** |
| 5 | Graph movement and laser match the approved feel | carried over: orbit `0.01`, wheel `1.12`, exponential pan bounded by the on-screen frustum, laser trail decays; covered by the 3D and navigation suites inside 244/244 | **MET** |
| 6 | Annotation controls do not permanently obstruct mathematics | carried over: the layer arms only on tool selection; slice rows reachable after `4e2a44f`; asserted by the pointer-drag check in the 3D suite | **MET** |
| 7 | Redesigned editors understandable and polished | carried over from the parent audit's keyboard/axe passes; §4 screenshots at 1280 look finished, at 390 the board is blocked by the roster (U-01, not an editor defect) | **MET, U-01 open** |
| 8 | 2D/3D navigation, hover/pin, restrictions, calculus correct | carried over: math audit 23 probes pass here; suite assertions unchanged | **MET** |
| 9 | Conflicts keep both drafts, acks converge, deleted graphs cannot resurrect | carried over from the parent audit (R4 sync batch); the five graph-event tests and the sync suites are inside the 1218 and 244/244 above | **MET** |
| 10 | Persistence, permissions, PDF fidelity | 244/244 includes persistence/reload/PDF checks; PDF read page by page in §4 | **MET** |
| 11 | A11y, performance, dependency security, deployment evidence current | a11y and perf re-run here (§2, §3); dependencies unchanged since the audited run; deployment: CI job only, unavailable at this SHA | **MET for a11y/perf/deps; deployment open via D-01** |
| 12 | Neon and Brevo closed or explicitly accepted | nothing in the repo; no credentials | **NOT MET (D-02/D-03)** |

## 6. Defect register

| ID | Severity | Defect | State |
| --- | --- | --- | --- |
| D-01 | blocker | Required CI at the exact pushed SHA cannot be shown: SHA unpushed, hosted logs 403 | open |
| D-02/D-03 | blocker | Neon / Brevo staging validation neither closed nor accepted by the owner | open, by instruction |
| D-10 | — | Performance evidence predated R1–R4 | **closed** by §3 |
| **D-12** | medium | `scripts/` **and** `docs/evidence/` are git-ignored (`.gitignore:34`–`35`, comment "never commit"), so `m8u6-perf.mjs` and `m8u6-a11y.mjs` are absent from every clone: criteria 11's evidence cannot be reproduced from the SHA, and CI never runs those gates. The parent audit's claim "every gate asset is tracked" was wrong. Fix: move the two measurement scripts under `e2e/` or `tools/` and un-ignore them, or run them in CI from a tracked path | open |
| **U-01** | medium | At 390 px the Room Roster opens over the board on entry and covers ~76 % of the canvas; the drawing toolbar is reduced to two visible controls until the panel is closed. No overflow or text overlap; `scrollWidth = clientWidth = 390` | open |
| **U-02** | minor | PDF page 2: the "Surface anchor" callout is green on the 2D plot fill, legible but low contrast | open |
| C1 minors | minor | carried over unchanged: `e2e/README.md:11` still says "eight spec files" (12 exist); 14 test files assert on component source; `_as_utc` duplicated (`rooms/router.py:41`, `email/verification.py:44`); island buttons bypass `Icon.tsx` and hardcode `#e03131` (`BoardMathToolbar.tsx:142`); a no-lesson room logs a 404 console error on entry; the focus probe reports `BODY` yet passes | open |

## 7. Claims this audit did not verify

Written as unverified rather than assumed:

1. **Any hosted CI conclusion for this SHA** — no run exists, and job logs need a
   token (D-01).
2. **PostgreSQL at this SHA** — carried over; needs
   `MATHCLASS_TEST_POSTGRES_URL` and a disposable database.
3. **Docker Compose startup** — no daemon on this machine.
4. **Neon and Brevo** — no credentials, no owner acceptance (D-02/D-03).
5. **WebKit/Safari, iOS and Android devices** — untouched by any gate here; the
   390 px screenshots use Chromium's device metrics, not a real phone.
6. **A clean-checkout run of the gates** — everything above ran in this working
   copy at the SHA with a clean tree; `scripts/` would be missing after a fresh
   clone (D-12).
7. **The owner's live two-device session** — the browser gate covers two
   participants in one browser, not two physical devices.

## 8. Acceptance

Criteria 1, 4–11 hold on this tree with the defects registered in §6. Criteria 12
(D-02/D-03) and the acceptance rule (D-01) do not. **NO-GO**: closing it needs the
push plus a green required-CI run at that SHA, and the owner's explicit
accept-or-remediate decision on Neon/Brevo. D-12, U-01 and U-02 are defects to
schedule; none of them blocks the two blockers above.
