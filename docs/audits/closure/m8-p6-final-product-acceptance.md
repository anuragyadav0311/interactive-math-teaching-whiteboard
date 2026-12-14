# M8.P6 — Independent final product acceptance audit (follow-up)

**Verdict: NO-GO.** What stands between this tree and a GO is finite and named in
§8: the audited revision is not pushed, so no hosted CI can run at it, and the
owner's Safari/trackpad acceptance has never been recorded. No confirmed product
defect blocks M9.

**Audited revision:** `49b5da0d27c5c81aef1d64963b7a7761b555a19b` (`main`, 296
commits, worktree clean at audit start).

**Date:** 2026-12-14. Read-only audit of the product; the only files this batch
writes are this report and the two stale documents named in §9.

## 1. Method and limits

- Gates run on the audited tree with disposable infrastructure: the backend's own
  SQLite test database; a disposable PostgreSQL role `m8p6_audit` (created for this
  audit, `CREATE`/`CONNECT`/`TEMP` on the local `mathclass_test` test database,
  removed afterwards); the Chromium harness's own free ports, throwaway SQLite
  database and throwaway Chrome profile. No existing database was reset, migrated
  or cleaned.
- Suites run **one at a time** on a quiet machine, with scratch logs under the
  git-ignored `.integration-work/p6/` on the T7 volume.
- Reused rather than re-run: the P6 backend SQLite result (`1226 passed, 18
  skipped`, exit 0) from the same revision.
- Not verifiable here: Safari/WebKit (the harness's WebKit runner cannot drive this
  computer), Docker Compose (no daemon), and axe-core (not installed on this
  machine — accessibility rests on the repo's a11y assertions and the harness's
  keyboard/focus checks). These are stated, not hidden.

## 2. Immutability and push state

| Fact | Finding |
| --- | --- |
| Local `main` | `49b5da0d27c5c81aef1d64963b7a7761b555a19b`, 296 commits |
| `origin/main` | 23 commits behind local `main` |
| Hosted CI at the audited revision | **cannot exist** until an authorized push happens |

Blocker **B-1** (§8). Every number in §6 was produced on this exact local SHA.

## 3. Traceability matrix, M1–M8

Legend: **I** implemented · **V** independently verified in this audit · **A**
manually accepted by owner · **D** remaining defect · **X** explicitly deferred.

| Area | Requirement | Status | Evidence in this audit |
| --- | --- | --- | --- |
| M1 | Audit, stabilize, clean baseline | I, V | suites green (§6); historical AUD register carries no per-item status table — see D-05 |
| M2 | Security, authorization, configuration | I, V | backend suites on both engines include auth/permission/CSP coverage |
| M3 | Sessions, invitation links | I, V | Chromium: invitation issuance, one-link enforcement, revocation, expiry, regeneration, sign-in returning to the invitation |
| M4 | Accessible workspace UI | I, V | a11y unit assertions; responsive checks in the harness |
| M5 | Collaborative board: sync, cursors, permissions, reconnect | I, V | Chromium: authoritative-edit checks, write revocation mid-gesture, restart recovery, cursor pacing |
| M6 | Durable lessons, reopen, PDF export | I, V | Chromium: save/reopen/duplicate/filter, PDF scope and metadata checks, 2D ink in the rendered PDF |
| M7 | 2D graphing | I, V | unit suites + Chromium graph checks (restrictions, parameters, placement at board zoom) |
| M8.1–8.8 | 3D graphing: render, edit, sync, share, cross-sections, annotate, export | I, V | Chromium: 3D render/orbit/views, screen vs surface ink, 3D PDF, 3D annotations restored after backend restart |
| M8.C8.2 | Prior independent acceptance | superseded | its blockers are re-audited in §4 |
| M8.R1–R4 | Interaction/visual rework | I | reports read; visual pass in §5 |
| M8.P0 | Main integration, local baseline | I, V (local) | 296-commit history intact; push outstanding (B-1) |
| M8.P1.1–P1.2 | Drawing correctness; placement/navigation | I, V | `frontend/src/graph/cardPlacement.ts` contract; Chromium zoom/placement checks |
| M8.P2–P4 | Workspace design, creation UX, product pages | I, V | page-meta coverage; public-page render pass (§5) |
| M8.P5.1 | Reliability/security repairs | I, V | both backend engines; Chromium conflict/reconnect checks |
| M8.P5.2 | Mathematics, cross-browser, quality | I | math audit suites; WebKit acceptance not drivable here |
| Neon | Managed PostgreSQL | **X** | owner-approved deferral to M11; SQLite + local PostgreSQL verified instead |
| Brevo | Managed SMTP | **X** | owner-approved deferral; development email handling covered by backend suites |
| External deployment | — | **X** | owner-approved deferral to M11 |
| Owner Safari/trackpad acceptance | — | **D (B-2)** | cannot be automated; checklist in §7 |

## 4. Owner-reported screenshot problems and carried defect register

| ID | Severity | Item | State at this revision |
| --- | --- | --- | --- |
| S-01 | blocker (then) | Calculus readout on 1/x looked stale or divergent | **closed (P5.2)**: bounded readouts name their interval; a cross-zero interval refuses a finite integral; both cases covered by audit suites |
| S-02 | medium | Graph pen placement wrong at non-default board zoom | **closed**: measured 0.01–0.02 px pointer offsets at 50 %/200 %; Chromium zoom checks assert stored span equals the drag |
| D-01 | blocker | Hosted CI at the exact pushed SHA | **open (B-1)** |
| D-02/D-03 | — | Neon / Brevo staging validation | **X** — owner-approved deferral (M8.P0); not defects |
| D-04 | low | One order-dependent stale-base failure, never reproduced | **open, narrowed**: not reproduced in the runs of this audit |
| D-12 | medium | `scripts/` ignored, so perf/a11y scripts absent from clones | **closed**: both tracked |
| U-01 | medium | Roster could overlay the board at narrow widths | **closed**: not mounted at 390/768 on entry; shrink closes it |
| U-02 | minor | PDF callout contrast | **closed**: ≥ 4.05:1 composited, asserted |
| C1-a | minor | `e2e/README.md` overstated its spec-file count | **closed by this batch** (§9) |
| C1-c | minor | `_as_utc` duplicated | **closed**: single definition, `backend/app/rooms/router.py:41` |
| C1-d | minor | Island buttons hardcode `#e03131` | **closed**: remaining occurrence is test fixture data |
| C1-e | minor | No-lesson room logs a 404 console error on entry | **open** (cosmetic console noise; journey works) |
| C1-f | minor | Focus probe reports `BODY` yet passes | **open** (probe fidelity) |
| F-01 | low | `cssIntegrity.test.ts` "braces are balanced" exceeded its 5 s timeout under default worker concurrency | **closed without touching the test**: full suite passes at reduced concurrency (§6) |
| F-02 | low | Master roadmap claimed the 3D annotation tool was unwired and 3D marks absent from the PDF | **closed by this batch** (§9) |
| F-03 | medium | The full Chromium suite has no clean exit: two runs, 0 failing checks, aborted in different late suites on cross-participant waits | **open** — §6.1; not reproducible, no code changed |
| D-05 | low | The roadmap's §4 prescribes `docs/issue-register.md` as the traceability record; that file does not exist, and no per-item AUD-001…012 status table exists anywhere in the tree | **open** — this report is the current record |

## 5. Visual acceptance

- Rendered and inspected in this audit at phone (390), tablet (768) and desktop
  (1280) in the light theme over the public surface (`/`, `/create`, `/join`,
  `/login`, `/account`): zero horizontal overflow, zero clipped text, zero
  overlapping elements, zero low-contrast samples on every page.
- Signed-in screens (dashboard, account, classroom, dialogs, roster) are covered
  functionally by the Chromium suite, which asserts visible results rather than
  state attributes: rendered dashboard after registration, account settings
  surviving navigation and reload, roster/permission changes taking effect in the
  participant's own page, and board content actually painted.
- Human judgement of the redesigned UI is the owner's pass (§7); no automated
  metric is offered as a substitute.

## 6. Technical acceptance

| Gate | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `backend/.venv/bin/python -m pytest -q` | **1226 passed, 18 skipped, exit 0** (reused, same revision) |
| Backend, PostgreSQL 16 | `pytest -q -rf --db-engine=postgresql` on disposable role `m8p6_audit` | **1242 passed, 2 skipped, exit 0** in 1226 s (20:26) |
| Frontend unit, default workers | `npx vitest run --reporter=dot` | **1713/1714**: F-01 timeout only |
| Frontend unit, `--maxWorkers=2` | `npx vitest run --reporter=dot --maxWorkers=2` | **69 files, 1714/1714 passed, exit 0** |
| Type check | `npx tsc -b` | clean |
| Lint | `npx oxlint` | 0 errors, 36 warnings (pre-existing) |
| Dependencies | `npm audit --omit=dev` | **0 vulnerabilities** |
| Chromium harness | `node e2e/run.mjs` | run 1: **200 checks passed, 0 failed**, then aborted on a cross-participant wait (exit 1); run 2 (clean profile, separate log): **273 checks passed, 0 failed**, aborted at a different wait (exit 1) — F-03, §6.1 |
| Commit history | `git rev-list --count HEAD` | 296 commits preserved |
| Migrations / restart | backend suites on both engines; Chromium restart-recovery checks | covered above |
| Docker Compose | — | not verifiable: no daemon on this computer |
| WebKit / Safari | — | not drivable here; owner pass (§7) |

### F-01, resolved

`src/cssIntegrity.test.ts > selectors are well formed > braces are balanced` walks
the whole stylesheet with one `expect` per character; under the default worker
count on this 8-CPU machine with the repository on an external volume it exceeded
the 5 s per-test default and failed with `TestTimeoutError`. At
`--maxWorkers=2` the entire suite passes (1714/1714, exit 0) and the check itself
finishes in a few seconds. The test was **not** weakened or changed: the effect is
machine load, and the reproducible command is the fix.

### Chromium harness, F-03 (open, not reproducible)

Two full runs from clean profiles, on a quiet machine, one at a time:

| Run | Checks passed | Checks failed | Ended |
| --- | --- | --- | --- |
| 1 (18:13–18:45) | 200 | 0 | aborted: `Timed out waiting for the classroom board (last: false)` |
| 2 (18:50–19:41) | 273 | 0 | aborted: `Timed out waiting for the peer 3D card (last: false)` |

Both reached the end of the suites that precede the failure and then waited on a
UI element that another page's socket update should have produced; the failing
wait differs between runs. Run 1's abort left the host page polling `/auth/me`
and `/rooms` — the dashboard — after creating its room, so that page never reached
its classroom route; run 2's abort was on the *other* participant's 3D card, a
peer-driven element. Every check that printed before each abort passed, including
the whole PDF-fidelity, contrast, sync-recovery and navigation groups.

No code was changed: a failure that moves between runs is not a confirmed
defect, and the assertions were left exactly as they are. Ranked causes, for
whoever picks this up: (1) a socket-driven update that is missed when a page is
in the background, (2) a page-session resource that degrades late in a long run,
(3) a dev-server restart/HMR window. The suite has yet to produce a clean exit in
this audit, so a clean full-suite exit stays an open requirement (§8).

## 7. Owner manual acceptance checklist (Safari, physical trackpad)

1. Draw a stroke with one finger; ink lands under the cursor in the chosen colour
   and width; change both mid-board and draw again.
2. Laser follows the pointer and fades without persisting; highlighter composes
   over existing ink.
3. Create a 2D graph; drag it by its header, resize it, pan and zoom inside it.
4. Create a 3D scene; orbit with the trackpad; annotate the view; confirm screen
   marks stay put while orbiting and surface marks reproject.
5. Integrate over a bounded interval (finite value) and over an interval crossing
   zero (refused with a stated reason).
6. Undo and redo several steps of each kind (ink, graph edit, annotation).
7. Two windows in one room: edits appear in both; revoke write access and confirm
   the other side loses the pen within a second.
8. Reload mid-lesson; work returns. Export the PDF and compare it with the board,
   including a 3D scene.
9. Repeat once with natural scrolling off and once with a mouse.

## 8. What a GO needs

| ID | Severity | Blocker | Owner of the step |
| --- | --- | --- | --- |
| B-1 | blocker | Authorized push of local `main` (`49b5da0…`), then mandatory hosted jobs green at that exact SHA | needs owner authorization |
| B-2 | blocker | Owner completes §7 on Safari with a physical trackpad and accepts the redesigned UI | owner |
| B-3 | blocker | The full Chromium suite must finish a run with exit 0; both runs of this audit stopped on F-03 with zero failing checks | M9 prep |
| D-04 | low | One unexplained order-dependent failure stays on record; no code change | — |
| D-05 | low | Restore or retire the `docs/issue-register.md` the roadmap prescribes | M9 backlog |
| C1-e, C1-f | minor | Console noise on an empty room; focus probe fidelity | M9 backlog |

**Future external deployment work (owner-approved, outside M8):** Neon migration,
Brevo production email, hosted deployment configuration — M11.

## 9. Documentation corrected in this commit

- This report.
- `interactive-math-whiteboard-master-roadmap-v2.md` M8 status row (F-02): the 3D
  annotation drawing tool is wired to the annotation model and 3D marks are
  composited into the exported PDF (`compositeScenes3D` in
  `frontend/src/services/exportLesson.ts:359`, asserted by
  `e2e/pdf-fidelity.spec.mjs`).
- `e2e/README.md` (C1-a): spec-file count and check count brought in line with the
  harness as it is.
