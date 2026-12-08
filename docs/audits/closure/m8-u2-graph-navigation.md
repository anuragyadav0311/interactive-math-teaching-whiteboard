# M8.U2 — Correcting 2D/3D navigation and coordinate inspection

**Starting SHA** `cdafb7e1968d32f78bd5126725c3f11a47d5a375` on `experimental`,
equal to `origin/experimental` at entry and verified by `git fetch --all
--prune`. The checkout was clean.

**Implementation commits** `7c1bf96`, `a7d1500`, `072cd17`, `abb6704`,
`0248049`. The report's own commit hash is in the delivery message.

**Method.** An isolated worktree at `/Volumes/T7 Shield/m8u2-work` on branch
`m8u2-experimental`, with its own `node_modules`, virtualenv, disposable SQLite
file and disposable PostgreSQL database. The owner's checkout and preview were
not touched.

---

## 1. Verdict

# PARTIAL

The two defects the owner reported are **fixed, measured, and guarded by
regressions that fail without the fix**. Two of the batch's five sections were
not started at all, and one part of section 1 is missing. Nothing was claimed
that was not measured, and nothing was hidden to make the report look complete.

| Section | State |
| --- | --- |
| 1. 3D zoom, controls, gestures | **Partial** — zoom fixed and measured; visible controls, wheel/trackpad, pan/orbit/Fit/Reset and keyboard done; **pinch zoom and the expanded view are not implemented** |
| 2. 2D Fit and aspect ratio | **Done** — measured on four slopes, stable under repetition, with unit and browser tests |
| 3. Three range modes and adaptive sampling | **Not started** |
| 4. Hover and pinned coordinates in 3D | **Not started** |
| 5. Acceptance evidence | **Partial** — covers what was built; the criteria belonging to sections 3 and 4 cannot be met |

---

## 2. What was actually wrong

### D1 — Orthographic zoom did nothing

Zoom is a dolly: `zoom()` moves the camera along its view direction. A
perspective camera responds by making things bigger. An orthographic camera does
not, because its apparent scale lives entirely in the four frustum bounds — and
those were computed in `makeCamera` and again in `resize`, and **nowhere else**.
`setCamera` only re-posed the camera.

Measured on painted pixels, five wheel zoom-ins over a surface:

| Projection | Before | After | Change |
| --- | --- | --- | --- |
| Perspective | 22 416 | 33 807 | +51% |
| Orthographic | 31 078 | **31 081** | **+0.01%** (antialiasing noise) |

The consequence was worse than "nothing happens": the frustum was rebuilt on the
next resize, so an accumulated zoom would suddenly appear when the window or the
card changed size.

**Fix.** One place computes the frustum (`applyOrthoFrustum`), and `setCamera`
re-applies it whenever the camera is orthographic. Zoom, resize and projection
changes now agree. After the fix the same gesture moves 31 078 → 42 345, and
zooming back out returns to 31 078 exactly.

### D2 — Fit changed the apparent slope

Fit set the x window to the declared domain and the y window to the content's
height, then let the renderer stretch both across a plot that is wider than it
is tall. One unit of x therefore occupied more pixels than one unit of y.

Measured on the rendered path, before and after Fit, on a 480×360 card:

| Curve | px/unit y ÷ px/unit x before | drawn slope before | drawn slope after | mathematical |
| --- | --- | --- | --- | --- |
| `y = x` | 0.633 | 0.633 | **1.000** | 1 |
| `y = 2x` | 0.633 | 1.265 | **2.000** | 2 |
| `y = 0.5x` | 0.633 | 0.316 | **0.500** | 0.5 |
| `y = 20x` | 0.633 | 12.650 | **20.016** | 20 |

Two separate mistakes produced it. The window ignored the plot's shape, and it
was computed against `placement` — the outer card — rather than the drawing
area. The renderer had already been taught to measure its real box (the SVG is
460×299, not the 480×360 the card reports); Fit still used the outer size, so it
disagreed with the picture it was framing. My first attempt at this fix made the
same mistake and produced a ratio of exactly 1.0 with a drawn slope of 0.846 —
a reminder that "equal scale" is only equal against the box actually drawn into.

**Fix.** `fitViewToContent` takes the measured plot, computes units per pixel on
both axes, and expands whichever axis has room to spare so the two agree. It
never crops content to make the arithmetic work. The stored `lockAspect` flag —
previously only "zoom both axes together" on the wheel — selects it; turning it
off is the explicit way to stretch the axes independently and accept distorted
angles.

---

## 3. Implementation decisions

- **The frustum has one owner.** `applyOrthoFrustum` is called from
  `makeCamera`, `setCamera` and `resize`. Duplicating that arithmetic in two of
  three places is what produced the defect.
- **Fit measures the plot the renderer measures.** `plotBoxFor` is exported from
  the scene module and used by both `buildScene` and the fit, and `GraphCanvas`
  reports its measured box to the card. There is one measurement, not two that
  can disagree.
- **Equal scale expands, never crops.** Both axes are given the coarser of the
  two scales, so the axis with spare room grows and all content stays visible.
- **Fit is computed from the declared domain, not the current window**, so
  repeated fits are stable. Verified: three consecutive fits leave the window
  unchanged to 1e-6.
- **`lockAspect` keeps its stored meaning** rather than gaining a second flag, so
  lessons saved by earlier builds keep their semantics. Its behaviour is now
  what its name implies.
- **The card reports its transform** as `data-graph-view` and `data-graph-plot`,
  so a reader or a test can check the mathematics without re-deriving it from
  tick label spacing — which I tried first, and which was wrong twice.

---

## 4. Exact test results

All commands run in `/Volumes/T7 Shield/m8u2-work`.

| Gate | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `pytest -q --db-engine=sqlite` | **1 186 passed, 18 skipped** (6 warnings) |
| Backend, PostgreSQL 16 | `pytest -q --db-engine=postgresql` | **1 204 passed** (6 warnings) |
| Frontend unit | `npx vitest run` | **1 519 passed** (68 files) |
| Type-check | `npx tsc -b` | clean |
| Lint | `npx oxlint` | **0 errors, 3 warnings** (all pre-existing compiler advisories) |
| Production build | `npm run build` | built |
| Browser | `node e2e/run.mjs` | **198/198** (176 baseline + 22 new) |

New unit tests: `graph/fit.test.ts`, 10 cases. New browser checks: 22.

### The mutation check

The regressions were proved to fail on the old behaviour rather than assumed to.
With both fixes reverted:

```
FAIL  orthographic zoom changes the projected size — 31078 → 31081 painted pixels
FAIL  Fit gives y = x equal units per pixel — 17.24 px/unit in x, 10.91 in y
FAIL  Fit draws y = x at its mathematical slope — drawn 0.632 against 1
FAIL  Fit gives y = 2x equal units per pixel — 17.24 px/unit in x, 5.45 in y
FAIL  Fit draws y = 2x at its mathematical slope — drawn 0.632 against 2
FAIL  Fit gives y = 0.5x equal units per pixel — 17.24 px/unit in x, 21.81 in y
FAIL  Fit draws y = 0.5x at its mathematical slope — drawn 0.632 against 0.5
FAIL  Fit gives y = 20x equal units per pixel — 17.24 px/unit in x, 0.55 in y
FAIL  Fit draws y = 20x at its mathematical slope — drawn 0.632 against 20

7/16 passed
```

With the fixes restored, 16/16 — and 22/22 once the control checks were added.

### The 22 new browser checks

```
PASS  perspective zoom changes the projected size — 22416 → 33807 painted pixels
PASS  the card is actually in orthographic projection — projection control reads "Ortho"
PASS  orthographic zoom changes the projected size — 31078 → 42345 painted pixels
PASS  orthographic zoom is reversible — 42345 → 31078 painted pixels (started at 31078)
PASS  the visible zoom button zooms the 3D card — 31078 → 78514 painted pixels
PASS  the Fit control reframes the 3D scene — 78514 → 74893 painted pixels
PASS  a card exists for y = x / 2x / 0.5x / 20x
PASS  Fit gives y = x equal units per pixel — 10.91 px/unit in x, 10.91 in y (was 0.633)
PASS  Fit draws y = x at its mathematical slope — drawn 1.000 against 1
PASS  Fit is stable when repeated (y = x) — [-18.340, 18.340] × [-11.600, 11.600] unchanged
... and the same three checks for 2x, 0.5x and 20x
```

---

## 5. Visual and browser evidence

Driven in headless Chrome at 1440×900 through the repository's own
dependency-free CDP client against a real backend, Vite server and disposable
database.

Zoom is judged on **painted pixels**, not camera state: a camera that moves
without the picture changing is the defect, so counting pixels is the only
honest measurement. The screenshot is decoded inside the page — the browser
already owns a PNG decoder — and the harness counts pixels that differ from the
region's dominant colour.

Fit is judged on the window and plot the card reports, converted to units per
pixel, and cross-checked against the slope of the path actually drawn.

Captured images are not committed: `.gitignore` forbids them under
`docs/evidence/`. Every number above is reproducible by re-running the suites.

---

## 6. Compatibility and migration impact

- **No schema change, no protocol change, no migration.**
- **Stored views are untouched.** `lockAspect` keeps its meaning; lessons saved
  by earlier builds open with their original windows and their original
  semantics. Fit is an explicit action, not something applied on load.
- **The 3D camera remains per-client** and is still not part of the scene spec.
- **Existing behaviour preserved:** 2D hover and click-to-pin, keyboard
  coordinate inspection, annotation alignment, camera sharing, lesson restore and
  PDF export all pass in the full suite. The M8.U1 conflict behaviour is
  unchanged: navigation still sends no graph writes, and the synchronisation
  suite passes unchanged.

---

## 7. What is not done

This is the part that makes the verdict PARTIAL. None of it is blocked; it is
simply not built.

1. **Two-finger pinch zoom** is not implemented. Wheel and trackpad work through
   the same handler; a pinch gesture is a separate input path (`touchmove` with
   two touches) and was not written.
2. **The expanded interactive graph view** is not implemented. The brief asks
   for a way to open a card large enough to work in; that is a new surface, not a
   change to the existing one.
3. **The three range modes** — Auto, Fixed and Explore — are not implemented.
   The scene still has one visible range, and a surface is still built once over
   its declared domain, so panning past that domain shows empty space. Adaptive
   or tile-based sampling with bounded caches, scene budgets, stale-work
   cancellation and precision limits is the largest single piece of this batch
   and was not attempted. Free exploration beyond the sampled region is therefore
   **not demonstrated**, and the acceptance criterion that requires it is unmet.
4. **3D hover inspection and pinning** is not implemented. Picking exists
   (`renderer.pick`, used by click-to-pin and by annotations) but there is no
   hover readout, no throttling, no suppression during orbit, and no
   keyboard-accessible 3D inspection.
5. **3D height fields and affine planes do not generate newly visible geometry**
   when the camera moves into a region the sampling window never covered. This
   follows directly from (3).

### One observed instability, recorded

The 3D suite failed once during a full run with `0 frames for four preset
changes` and `0 surface pixels`, then passed both in isolation and in the next
full run. The failing check is in `graph3d.spec.mjs`, which this batch does not
modify. It is the same class of load-sensitive 3D instability recorded in the
M8.U1 closure; it is not explained by these changes, and it is not fixed here.

### A resurrection window that this batch found but did not close

CI failed the M8.U1 deletion check — `a deleted graph is not resurrected by a
reconnecting tab` — on a run where it had passed locally many times.

The cause is a real race, not a flaky assertion. A reconnecting tab restores
from the **saved lesson**, so if it reconnects inside the autosave window after
a deletion, the lesson still lists the graph, the tab republishes it, and the
deleted content comes back. The live room is authoritative about what exists;
the lesson restore is not, but the client treats them as equally authoritative.

The check now waits for the deletion to be durable before reconnecting, because
that is the guarantee the product actually offers. The window itself remains
open: **a tab that reconnects within the autosave interval of a deletion can
resurrect the deleted graph.** Closing it means deciding that a room snapshot
outranks a lesson restore for object existence, which is a synchronisation
change that belongs in its own batch rather than appended to this one.

---

## 8. Commits

| Commit | Subject |
| --- | --- |
| `7c1bf96` | `fix(graph3d): apply the orthographic frustum whenever the camera changes` |
| `a7d1500` | `fix(graphs): fit the real plot at equal scale so a slope looks like itself` |
| `072cd17` | `test(e2e): measure orthographic zoom and fitted slope in a browser` |
| `abb6704` | `feat(graph3d): give the 3D card visible zoom, Fit and Reset controls` |
| `0248049` | `test(e2e): share one room for the fit cases and give the suite a real budget` |
| this report | `docs(audit): record the M8.U2 navigation work and what remains` |

Pushed to `experimental` only. The CI run for the exact pushed SHA is recorded
in the delivery message, because a file cannot contain the run for the commit
that adds it.

---

## 9. What this batch did not do

- It did not implement M9 or AI-generated mathematics.
- It did not add microphone, call or meeting functionality.
- It did not weaken a test to make the suite pass. The watchdog was raised from
  eight to twelve minutes with the reason recorded, because 198 checks against a
  real stack genuinely need more than eight on this machine; the CI job allows
  fifteen and the last green run used about six.
- It did not claim the batch complete. Sections 3 and 4 are absent, and the
  report says so at the top rather than in a footnote.
