# M8.R1 — Merged experimental baseline and mandatory CI repair

**Batch:** M8.R1 (finalize the merged `experimental` baseline; repair the mandatory CI).
**Baseline:** `6e8d14d4fb31ed9c512040840ec9a222f15714d2` — the reconcile merge with parents
`62d2576bb64ea9e1e391055d51dc48a366e00db7` and `c8c63571d49aa7f16c2009b79eeb87eb3fd744c6`.
Both tips verified as ancestors of `experimental` before any change. The merge was not repeated.
**Result:** PARTIAL — everything in section 1, 2 and 4 is done and verified; the hosted browser
failure in section 3 is diagnosed as far as this environment allows and its remaining repair is
an explicit R2.1 dependency. The full verification set was rerun on `7df644d` with no code change
in between (section 5), so the only red item left is the one outside this environment: CI logs
and the push (section 6).

## 1. Repository and worktree reconciliation

| Item | State found | Verdict | Action |
| --- | --- | --- | --- |
| Uncommitted `frontend/src/pages/Home.tsx` in the original checkout | Byte-identical to the content of `9843726` (verified with `git diff 9843726 -- …` → 0 lines) | Already incorporated | Preserved in a stash across the fast-forward, restored, tree clean |
| `.mlai/` (untracked) | Present | Not mine | Left untouched, still untracked |
| `.integration-work/`, branch `m8u7-integration` | Four commits on top of the baseline: `87d8530` (top-painted label hit-testing), `c582ddc` (reconciliation report), `0fbf8d2` (home → room list link), `9843726` (home wording) | Useful, already reviewed there | Fast-forwarded `experimental` to `9843726`; branch and worktree untouched |
| `/Volumes/T7 Shield/m8u-work`, branch `m8u-experimental` | Branch is an ancestor of `experimental` (no commits missing from it); seven tracked files modified and one new suite uncommitted, on a pre-M8.U base | Useful but stale — it lacks the M8.U work | Not imported wholesale. Each of its four improvements was reproduced on the current tree and re-landed as its own commit (below) |

The scratch worktree's four reported items, each reproduced against the merged implementation
before transfer:

1. **Dashboard header contrast.** Measured on the merged tree before the fix, in the browser at
   1440×900: heading worst **2.58:1**, signed-in line worst **1.25:1** (4,964 and 4,272 of the
   sampled pixels below 4.5:1). Cause: the header sat directly on the decorative page backdrop.
   Fixed by drawing it on `var(--surface)`. After: **17.74:1** and **7.58:1** light theme, dark
   theme worst **6.92:1**, zero pixels below 4.5:1. A new `e2e/contrast.spec.mjs` samples the
   rendered pixels behind six strings in both themes so this cannot regress silently.
2. **Invitation link stability.** Reproduced: reopening the share dialog issued a different token
   (`…Yl2kXq9H_I` → `…P_F7pcIkko`), and issuing an invitation revokes earlier ones, so the link a
   class was already holding stopped working. The dialog now keeps the token it issued while it
   stays mounted and says whether the link is the one already shared or a replacement.
3. **Saved-versus-live PDF labelling.** `ClassroomPage` passed `liveBoard: true` unconditionally,
   so a PDF exported from a saved lesson still claimed it might contain unsaved changes.
   `lessonMatchesSavedCopy` now decides, read at render time.
4. **Responsive fixtures and the auth key.** The suite seeded `mathclass.token`; the application
   reads `math-classroom-auth-token-v1` (`frontend/src/services/api.ts:5`). Every viewport was
   therefore measuring the signed-out landing page — which happens to contain `#room-title`, so
   the wait passed. Reproduced: with the stale key the header reads "Guest". It now seeds the real
   key, measures `/dashboard`, and waits for the session before asserting the account name (the
   header paints before `/me` answers).

## 2. Mathematical CI failures

Reproduced locally on the merged tree, exactly as the hosted frontend job reported:

```
FAIL 2D steep line is continuous through zero — {"runs":1}
FAIL 2D sqrt(x) stays in its intrinsic domain — {"first":{"x":0,"y":0}}
```

Neither was a renderer defect; both assertions were stricter than the mathematics.

- `crosses()` required a strictly-below sample *immediately* followed by a strictly-above one. A
  line through the origin sampled at an odd count has a sample exactly on zero, so `10000*x`
  produced one continuous run and was called discontinuous. A sample on the coordinate now
  neither proves nor forbids a crossing; a run that reaches both sides through it still counts,
  so a bridged singularity is still detected.
- The domain check required `x > 0` for both `sqrt(x)` and `ln(x)`. `sqrt(0) = 0`, so the
  endpoint sample was correct and rejected. Each expression now carries its own predicate:
  `x >= 0` for `sqrt`, `x > 0` for `ln`.

Four negative checks were added so the predicates cannot become vacuously true: a run that
bridges a singularity must still read as a crossing, a run that only leaves the coordinate must
not, and each domain predicate must reject its own out-of-domain sample. Result: **23 checks,
0 failures, exit 0**.

## 3. Hosted browser failure — PARTIAL

The failing run is [CI 48559639480](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/48559639480)
at `6e8d14d`. Its jobs: **Browser** failed, **Frontend** failed (the mathematics above), **Backend
(SQLite)**, **Backend (PostgreSQL 16)**, **Fresh Docker Compose startup** and the drift report passed.

Reported step: `Timed out waiting for an exposed plot position for the Pen tool (last: false)`,
thrown by `exposedPlotPoint` in `e2e/annotations.spec.mjs`.

What this environment could establish:

- The hosted job log cannot be read from here: the job-logs endpoint answers **403 "Must have
  admin rights"** and no `GITHUB_TOKEN` is available. The job list and conclusions came from the
  public API. This is a blocked check, not a passing one.
- The failure does **not** reproduce on this Mac. The full browser suite ran four times on the
  current line; the annotations suite — all five tool kinds, including the Pen draw at 35 %/40 %
  of the plot — passed every time (178/178 first run; 225/228 second run with only the responsive
  timing failures since fixed; 228/228 on the deciding run at `11df168`, section 4).
- Ruled out by inspection, not by guesswork: the toolbar control exists and `ensureAnnotating`
  requires `aria-pressed="true"` (a missing or unselected tool fails earlier with a different
  message); `onSelectTool` sets the tool unconditionally, so the second click cannot toggle it
  off; the drawing layer is painted after `.graph-canvas-svg` and its
  `.graph-annotation-svg.is-drawing` rule sets `pointer-events: auto`, so the layer is above the
  plot; the drawing host is the room's teacher, so permissions are not the cause.
- What is left is geometric or obstructive on the hosted runner: either the probe point lands on
  an element painted above the drawing layer there, or the point falls outside the layer's box.
  Both are now reported instead of a bare `(last: false)`.

Changes made, none of which weaken the assertion:

- The probe measured its point from the first graph card in the document while matching the first
  drawing layer. On a board with more than one graph those can be different cards and the wait
  could never be satisfied; it now measures the card that owns the layer.
- On timeout it reports what was actually on top at every candidate point, the layer and card
  boxes, the pressed tool and the viewport.

**R2.1 dependency:** the exact root cause is not established from one job's message. The next
hosted run of this suite will name the element that swallowed the pointer. If it is the shared
toolbar, a label chip or another layer painted above the drawing surface, the repair belongs to
the R2.1 toolbar work rather than to this batch, and the pointer-path change is the R2.1 blocker.

## 4. Verification

All commands run on the final tree, on this machine (macOS arm64, Node 26.7.0, Python 3.9.6,
Chrome headless), with isolated disposable databases and the suite's own backend, frontend and
browser.

| Check | Command | Result |
| --- | --- | --- |
| Locked install | `npm ci` in `frontend/` | 305 packages, exit 0 (a first attempt failed on the out-of-sandbox npm cache and left `node_modules` empty; rerun from a temp cache succeeded) |
| Lint | `npm run lint` | 0 errors, 21 warnings, exit 0 |
| Type-check and build | `npm run build` (`tsc -b && vite build`) | exit 0; the existing >500 kB chunk warning only |
| Frontend units | `npx vitest run` | 69 files, **1638 passed**, exit 0 |
| Audited diagnostics | `npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts` | 6 files, **55 passed**, exit 0 |
| Mathematical regressions | `node docs/audits/m8-math-regressions.mjs` | **23 passed**, 0 failed, exit 0 |
| Backend, SQLite | `pytest -q` | **1212 passed**, 18 skipped |
| Backend, PostgreSQL 16 | `pytest --db-engine=postgresql` against a disposable loopback cluster (`initdb` into a temp dir, port 55439, database `mathclass_test`) | **1230 passed** |
| Backend regressions | `python docs/audits/m8-backend-regressions.py` | **5 passed**, exit 0 |
| Browser suite | `node e2e/run.mjs` | **228/228 checks, 0 failed, exit 0** on `11df168`, with the suite's own disposable SQLite backend, its own frontend and headless Chrome |
| Route integrity | preview at 390/768/1440 px | `/`, `/login`, `/dashboard`, `/verify-email`, `/classroom/:id`, `/join/:id` all render with no page error, no failed request, no 404 and no horizontal overflow. Every internal link target in `frontend/src` (`/`, `/login`, `/dashboard`) is declared in `ROUTE_DEFINITIONS` (`frontend/src/router/routes.ts`) |

Three earlier runs produced no product failure but were not clean evidence: a suite run that
aborted on `Timed out calling Page.navigate` (browser navigation hang, macOS display-link errors in
the log), a run with three responsive timing failures that are fixed by `11df168`, and a partial
re-verification of those fixtures. The complete run above supersedes all three.

**Re-verification on `7df644d`.** No source file changed after `11df168` (that commit and `7df644d`
touch only `docs/audits/closure/`), so the set was rerun on the merged tree to confirm it: lint
0 errors / 21 warnings; `tsc -b` exit 0; `npm run build` exit 0; `npx vitest run` 69 files,
**1638 passed**; diagnostics 6 files, **55 passed**; `node docs/audits/m8-math-regressions.mjs`
**23 passed, 0 failed**; `pytest -q` **1212 passed, 18 skipped** (88.3 s); `node e2e/run.mjs`
**228/228 checks, exit 0** (631 s, its own disposable SQLite backend, frontend and Chrome). The
preview at `http://127.0.0.1:3000` was opened on `/` and `/login` at 1440 px and `/dashboard` at
390 px: each renders, no page error, no failed request, no horizontal overflow. The PostgreSQL
16 variant was not rerun this round — the disposable cluster's launch was not approved — so the
1230-passed figure above still comes from `11df168`, where the code was identical.

Compose was not run here: no Docker daemon is reachable on this machine and Docker Desktop is not
installed. The CI job **Fresh Docker Compose startup (PostgreSQL 16)** passed at `6e8d14d`.

## 5. Commits on `experimental`

- `f107edb` fix(classroom): keep the issued invitation link across share-dialog reopens
- `80013a3` fix(export): label a PDF from the saved lesson as saved
- `6d35dbe` fix(a11y): draw the dashboard header on a surface
- `fdbf9d0` test(e2e): sign the responsive fixtures in with the key the app reads
- `a2db8a0` fix(audit): accept samples on the boundary in the math regressions
- `76bb65a` test(e2e): probe the pen against the card that holds the drawing layer
- `11df168` test(e2e): wait for the session before measuring the dashboard header
- reached by fast-forward before those: `87d8530`, `c582ddc`, `0fbf8d2`, `9843726`

## 6. What is open

- The `/dashboard` link reported as pointing at a missing page: **not a defect**. The route is
  declared in `ROUTE_DEFINITIONS` and renders at every width in the preview (section 4), so no
  link was changed.
- A smoke check that asserts the text `InkPlot` on `/`: **not a defect**. `InkPlot` appears
  nowhere in the repository (`git grep InkPlot` → no matches); it is the ML AI Code project title
  ("InkPlot - Math Interactive Whiteboard"), not the product's name. The on-screen name has been
  `Mathematics Classroom` since the first frontend commit `7587158` (`frontend/index.html`,
  `frontend/src/components/Classroom/SiteHeader.tsx`, `frontend/src/pages/Home.tsx`). The page
  renders in the preview and asserts its real strings (section 4). Renaming the product is the
  owner's decision, so no branding was changed.
- The hosted browser failure (section 3) — PARTIAL, awaiting the element named by the next run.
- The push to `origin/experimental` from this shell: credentials are not available here (`git
  push --dry-run` fails; `GITHUB_TOKEN` unset), so the commits above are local until a token is
  provided.
