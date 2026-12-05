# M8.C1 — Independent, adversarial closure audit of milestones 1–8

**Audited revision:** `20fafd78b17840b4ff86b0e04d6d0f7d8049ec6a` (`experimental`, equal to
`origin/experimental` at entry; tree clean, no uncommitted changes).
**Audit batch:** M8.C1. **No product code was changed.** The only additions are this
report and the reproducible probes in `docs/audits/diagnostics/`.

> **Provenance note.** A previous audit run committed its own report to this path at
> 20:04 during this batch. It has been preserved verbatim as
> `docs/audits/m8-closure-audit.prior-run.md` rather than overwritten. This document
> is an independent re-audit: every number below was measured in this run, and every
> prior claim that this run could not reproduce is called out in §13. The prior run's
> single most important claim — that PostgreSQL cannot migrate to head — is
> **confirmed**, and §9 gives the root cause it did not state.

---

## 1. Executive verdict

### **NO-GO for M9.**

M9 is "verified AI math assistance". It would build an interpreter on top of the graph
and lesson model. That model currently produces drawings that are, in specific and
reproducible cases, **mathematically false**, and the production database path does not
start at all.

The blocking reasons, in order:

1. **The application cannot start on PostgreSQL.** `alembic` fails on revision
   `0005_email_verification_and_join_policy` — 39 characters written into
   `alembic_version.version_num`, which is `varchar(32)`. SQLite ignores the length, so
   every local and CI run is green; the documented production database fails at first
   boot with the schema left empty. This is a one-line fix, and it is P0 because
   `docker-compose.yml` — the documented deployment — cannot come up. (§9, P0-01)
2. **The graph renderers draw connections the mathematics does not have.** Poles are
   joined when the viewport is tall, surfaces build walls through asymptotes,
   parametric curves never break at a singularity, and level sets are drawn along a
   pole. (§3, P1-02 … P1-06)
3. **The renderers also erase real mathematics.** A finite value inside the visible
   window is discarded by a magnitude rule, a steep surface disappears entirely, and a
   high-frequency function is drawn as a flat line at zero. (§3, P1-01, P2-02)
4. **Durable 2D graph annotations are missing from the PDF export**, and the export
   input type has no field for them — so no wiring fix can be local to the exporter.
   (§5, P1-09)
5. **A plane object accepts a nonlinear expression** and renders it as a flat quad,
   with no warning at save time. (§3, P1-07)

Nothing in M1–M8 is a security compromise: the authorization model is the strongest part
of this codebase, and I could not break it. No P0 data-loss defect was found. The P0
above is availability on the primary deployment path, not confidentiality.

**The suites are green and they are not lying about what they test.** Backend 1037
passed, frontend 1416 passed, browser 94/94 passed. The defects above are not flakes;
they are behaviours nothing asserts. That distinction is the finding.

---

## 2. Audited SHA and environment

| Item | Value |
| --- | --- |
| Repository | `anuragyadav0311/interactive-math-teaching-whiteboard` |
| Branch | `experimental` (only branch used; `abhijai` not recreated; `main` untouched) |
| SHA | `20fafd78b17840b4ff86b0e04d6d0f7d8049ec6a` |
| `origin/experimental` at entry | identical to local HEAD |
| Host | macOS 27.2.1, arm64 |
| Python | 3.13.12 (`backend/.venv`, installed from `requirements.lock`) |
| Node / npm | v22.23.4 / 10.9.9 |
| TypeScript | 7.0.2 |
| Chrome | 158.0.8127.108 (headless) |
| PostgreSQL | 16.15 (Homebrew), throwaway cluster, TCP on `127.0.0.1:55432`, deleted after use |

### Baseline results, measured in this run

| Gate | Command | Result |
| --- | --- | --- |
| Backend | `pytest --basetemp=.pytest-tmp` | **1037 passed**, 6 warnings, 43.6 s |
| Frontend unit | `npx vitest run` | **1416 passed** / 62 files, 3.35 s |
| Type-check | `npx tsc -b` | exit 0 |
| Lint | `npx oxlint` | **1 warning, 0 errors** (React Compiler immutability note, `ClassroomPage.tsx:1167`) |
| Build | `npm run build` | success, 3.15 s; chunk-size advisory only |
| Browser | `node e2e/run.mjs` | **94/94 checks passed** |

**Reproducibility caveats observed.** `pytest` without `--basetemp` produces 317
`FileExistsError` errors in this environment because the sandbox refuses the system temp
directory; the repository documents `--basetemp=.pytest-tmp` for exactly this reason
(`.gitignore:18-20`), so the suite is reproducible as documented but not by bare
`pytest`. The browser suite aborted once at startup with
`SecurityError: Failed to read the 'localStorage' property` and passed on the next run;
I could not reproduce it (P3-09). `pytest.ini` sets no `timeout`, which matters in §10.

---

## 3. Mathematical correctness

All numbers below come from `docs/audits/diagnostics/*.diag.ts`, run with:

```bash
cd frontend && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts
```

### 3.1 What is correct

These are genuinely implemented, and I could not break them:

| Claim | Measurement |
| --- | --- |
| Sampler follows the **viewport**, not the union with the declared domain | `sin(x)` at `[0,1]` and `[1000,1001]`: both **256 points**, identical max step `3.922e-3`, both spanning the full window. `samplingInterval` returns `{min:1000,max:1001}`. |
| Density is stable under pan | `[-10,10]` and `[1000,1020]`: max step `7.843e-2` in both. |
| Coordinate picking is accurate | Click placed on the rendered polyline: `|Δx|` always ≤ one sample step, including at `x = 999 011.7`. Two curves → the nearer one is chosen. Blank paper → `null`. Cost **0.284 ms** per hit test over 5268 segments. |
| Cross-sections reproduce closed forms | `x=0.5` slice of `x²+y²` vs `0.25+y²`: max error **4.15e-7**. `y=-1` of `x+y`: **1.19e-7**. Sphere cap vs `sqrt(4-x²)`: **2.37e-7**. Level set `z=1` of `x²+y²` vs unit circle: max `|r-1|` = **7.91e-5**, correctly labelled `kind: 'marching'`. A slice through a hole stops at the hole. A level set that does not intersect returns nothing. |
| `sqrt(x)`, `ln(x)` stop at their intrinsic domain | `sqrt(x)` first drawn `x = 0.039`, 128 samples dropped; `ln(x)` one run, 128 dropped. |

The viewport-versus-domain contradiction the brief asks about is **already resolved in
code and documented**: `definition.domain` is the authoring interval, the viewport is
what is sampled, and where a curve ends is decided by the function. See §3.7 for the
contract I recommend writing down formally.

### 3.2 P1-01 — A finite value inside the viewport is discarded (2D and 3D)

`magnitudeCut` is `max(1e3, min(1e6, 1e3 × span))` (`sampler.ts:49-52`). For a small
vertical span it collapses to **1000** and throws away values that are the only thing on
screen.

```
[clip2d] y=2000 in view [1999,2000]: runs=0 points=0 dropped=880
[clip2d] y=500  in view [499,500]:   points=880
```

A teacher who zooms to `y ∈ [1999, 2000]` on the constant function `2000` sees an empty
plot. At `500` it draws, which isolates the cut as the cause rather than the expression.

3D is worse, because the whole surface goes:

```
[clip3d] z=100000x, zSpan=1: triangles=0 undefined=256/256
```

`z = 100000x` is continuous and passes through the visible box, yet every vertex exceeds
the clip and the card renders nothing. `evaluate.ts:104-107` uses the same formula.

At the other end the cap is also wrong: a view spanning `[-2e6, 2e6]` gives a cut of
`1e6`, so a visible horizontal line at `1.5e6` renders nothing (`points=0`,
`empty=true`) while `9e5` draws.

**Acceptance:** a sample is dropped only when it is non-finite, or when it lies outside
the visible range by more than a renderer-side margin that scales with the range — never
by an absolute constant. Regression: `y=2000` in `[1999,2000]` yields ≥ 1 run;
`z=100000x` at `zSpan=1` yields > 0 triangles; `y=1.5e6` in `[-2e6,2e6]` yields ≥ 1 run.

### 3.3 P1-02 — Pole detection is relative to the viewport, so poles get joined

`straddlesPole` (`sampler.ts:54-62`) requires `min(|y₋|,|y₊|) > 0.25 × span` **and**
`|Δy| > 0.5 × span`. Both tests scale with the window, so zooming out vertically
switches pole detection off:

```
[pole] 1/x    default view (span 20):   runs=2  (correct)
[pole] tan(x) default view (span 20):   runs=7  (correct)
[pole] 1/x    tall view (span 2000):    runs=1  (pole joined)
[pole] tan(x) tall view (span 2000):    runs=1  (all six poles joined)
[pole] tan(x) x ∈ [-30,30]:             runs=15 (at least six poles joined)
```

The same failure reaches ordinary cases where the pole is small in amplitude:

```
[pole2d] 1/(x-0.12345)      x ∈ [-1,1]: runs=2  (correct)
[pole2d] 1e-6/(x-0.12345)   x ∈ [-1,1]: runs=1  (pole joined)
```

`1e-6/(x-0.12345)` is drawn as a continuous nearly-flat line across a vertical
asymptote. That is the exact failure mode the module header claims to prevent.

**Acceptance:** break on evidence that the function is unbounded between two samples —
evaluate the midpoint (or a bracketed bisection) and break when it is non-finite or grows
without bound — not on a comparison against the window height. Regression: `tan(x)` at
`y ∈ [-1000,1000]` yields ≥ 7 runs; `1e-6/(x-0.12345)` yields 2.

### 3.4 P1-03 — The pole rule breaks continuous functions (the `10000*x` report)

The brief asks me to reproduce the `10000*x` discontinuity. It reproduces:

```
[10000x] runs=2 points=52 dropped=205 x from -2 to 2
[steep]  1000*(x-0.003) y ∈ [-5,5]: runs=2 points=255 dropped=2
```

`10000*x` is drawn as **two** runs: a straight line with a spurious break at the origin,
because the sample grid does not land on `x = 0`, so the two neighbours sit on opposite
sides with values far from zero and the rule fires. The line is also truncated at
`x = ±2` by the magnitude cut, though the window runs to `±10`.

The existing test named for this — `sampler.test.ts:55`,
"does not cut a steep but continuous function" — passes because it uses `x^5` at
`y ∈ [-1000,1000]`, where both neighbours of the root are ≈ `9e-6` and the
`min > 0.25 × span` guard cannot fire. It does not test the case its name describes.

**Acceptance:** a continuous function is one run. Regression: `10000*x` on `[-10,10]`
yields 1 run; `1000*(x-0.003)` at `y ∈ [-5,5]` yields 1 run.

### 3.5 P1-04 / P1-05 / P1-06 — 3D: walls through poles, curves that never break

**Surfaces bridge poles.** `sampleSurface` (`evaluate.ts:193-202`) drops a cell only when
a corner is undefined or when `max−min > clip`. A pole between grid lines leaves all four
corners finite, so the cell is drawn:

```
[surface] 1/x      res=40, [-2,2]: holes=0 poles=0 triangles=3042 axis-straddling-triangles=78
[surface] 1/(x*y)  res=40, [-2,2]: holes=0 poles=0 triangles=3042 axis-straddling-triangles=78
[surface] 1/x      off-grid pole:  holes=0 poles=0
```

78 triangles have corners on both sides of `x = 0` — a wall through the asymptote, on
every row of the grid. The `poles` counter never increments, so the header's claim
"A pole is a break, not a wall" is not what the code does.

**Parametric curves never break at a singularity.** `sampleCurve`
(`evaluate.ts:277-296`) breaks only on a non-finite component:

```
[curve] (t, 1/t, t)   [-2,2]: runs=1 points=400 undefined=0
[curve] (t, tan(t), t)[-2,2]: runs=1 points=400 undefined=0
```

Both are single polylines straight through their poles. `(t, 1/t, t)` is the case the
brief names.

**Cross-sections inherit both faults.**

```
[slice-pole]  y=0 of 1/x: runs=1 kind=exact        (should be 2)
[slice-level] z=0 of 1/x: runs=31                  (1/x never equals 0)
```

The exact slice has no pole rule at all. The level set is worse: marching squares cannot
distinguish a sign change *through the level* from a sign change *through a pole*, so
`z = 0` of `1/x` draws a contour along the asymptote — a curve that is not part of the
mathematics.

**Acceptance:** surfaces, curves and slices break at a pole detected by interval
subdivision, not by corner values. Regressions: `1/x` surface has 0 axis-straddling
triangles; `(t,1/t,t)` yields 2 runs; `y=0` slice of `1/x` yields 2 runs; `z=0` level set
of `1/x` yields 0 runs.

### 3.6 P1-07 — A plane silently renders a nonlinear expression as flat

`planeGeometry` (`evaluate.ts:354-376`) evaluates **four corners** and emits a quad. The
validator never checks linearity, and `probe_plane` (`geometry.py:141-161`) also samples
only four corners, so a nonlinear expression is accepted and drawn as a plane:

```
plane z=x^2 + y^2      validator=['accepted'] corner mean=200  true z(0,0)=0    error=200
plane z=sin(x)*cos(y)  validator=['accepted'] corner mean=0    true z(0,0)=0    error=0
plane z=exp(x)         validator=['accepted'] corner mean=1.1e4 true z(0,0)=1   error=1.1e4
```

`z = x²+y²` is drawn as the flat quad at `z ≈ 200`, while the surface it claims to
represent is a paraboloid passing through the origin. The docstring's premise — "a plane
is the one object that does not need a grid: `z = ax+by+c` is flat" — is an assumption
the code never enforces.

**Acceptance:** either refuse a nonlinear expression on `kind: "plane"` with a specific
error code, or drop the `plane` kind and let `surface` cover it. Regressions:
`planeGeometry('x^2+y^2')` is `null`, or the object kind is gone.

### 3.7 P2-01 / P2-02 — Silent emptiness and aliasing

```
[island] sqrt(1e-8-(x-0.12345)^2) in a 2-unit window: runs=0 points=0 dropped=880
[island] same arc in a 0.01-wide window:               runs=1 points=18
[alias]  sin(1758*pi*x) over [0,1]: sampled peak=1.423e-12 (true peak 1), samples=880
[alias]  sin(20*pi*x)  over [0,1]: sampled peak=1.0000
```

The narrow arc is real, is inside the window, and renders nothing with no message. The
high-frequency case is worse than empty: it draws a flat line at `y ≈ 0`, which is a
positive claim that the function is zero. `sin(20πx)` — resolvable — is correct, so this
is aliasing, not a scaling bug.

**Acceptance:** an aliasing check (compare each sample against the midpoint of its
neighbours) either refines the grid or reports "this function varies faster than this
view can show". A curve that produced no samples must be reported, not silently omitted.

### 3.8 P2-03 — Float32 buffers receive `Infinity`

`sampleCurve` checks `Number.isFinite` on the double, then stores into `Float32Array`.
A finite double above `3.4e38` becomes `Infinity` in the buffer:

```
[f32] (t, 10^40, t): runs=1 points=64 non-finite in buffer=64 first y=Infinity
```

An `Infinity` in a position buffer breaks the renderer's bounding sphere and can blank the
whole card. Note the asymmetry: surfaces are protected by the magnitude cut, parametric
curves have no magnitude check at all.

**Acceptance:** a coordinate that overflows Float32 is treated as undefined before it
enters the buffer. Regression: every value in every returned run is finite.

### 3.9 The domain / viewport / restriction contract I recommend

The brief asks for a backward-compatible contract separating four things that are
currently one `domain` field plus one `view` object. Proposed, additive, no migration:

| Concept | Where it lives today | Proposed |
| --- | --- | --- |
| **Initial range** — the window a new card opens with, and what "Fit" uses | `definition.domain` | keep as-is; rename in docs only |
| **Viewport** — what is on screen, and therefore what is sampled | `view` | keep; state that it alone decides sampling |
| **Explicit mathematical restriction** — "this curve exists only on `[0, 2π]`" | *does not exist* | new optional `definition.restriction: GraphInterval \| null`, default `null`; when present, the sampler intersects the viewport with it and the curve ends there by authorial intent |
| **Numerical safety bounds** — the renderer's refusal to draw absurd magnitudes | hard-coded `magnitudeCut` | keep, but make it a function of the viewport *and* the restriction, and never drop a value that is inside the visible range |

`restriction` is additive and defaults to `null`, so every stored lesson keeps its current
meaning. It is also the honest answer to the contradiction in `docs/graphs.md`: today a
teacher cannot say "this is the interval the graph is about" in a way that clips, because
`domain` deliberately does not clip.

---

## 4. Graph annotation and drawing

### 4.1 What works (verified in a real browser, 94/94)

Layering and pointer routing are correct and well tested:

- A pen stroke is drawn **above** the graph; the laser draws above it and is not stored
  (trail 1 → 0 after fading, marks 1 → 1).
- Line, arrow, rectangle, ellipse and text all draw; a text mark carries its label.
- Marks stay attached through pan, zoom, move and resize (6/6 marks follow the geometry).
- A participant sees the host's marks; a participant cannot create durable marks
  (`annotateToggle:false, toolstrip:0, editable:false`).
- A participant highlighter is anchored to the graph, not hidden behind it.
- Marks are stored in **graph data coordinates**, so moving the card does not rewrite
  them (6 stored marks, all points within ±37.5).
- Reload restores them: 6 marks, ids match.
- Coordinate inspection works from the keyboard alone (`tabindex 0`, pin `(0,0)`).
- Native board pen, participant highlighter and laser over 2D graphs behave correctly.

The reason annotations live in a separate collection — revision contention and cost per
stroke — is documented in `backend/app/graphs/annotations.py:1-20` and is the right call.

### 4.2 P2-16 — 3D annotations: model only, no product path

`frontend/src/graph3d/annotations3d.ts` (150 lines) defines `laser`, `screen` and
`world` marks, with `(u, v)` surface parameters and a re-projection contract, and it is
covered by `annotations3d.test.ts` (164 lines). **Nothing imports it.** A grep for the
module outside its own test returns nothing, and no component renders it.

Storage is not merely missing, it is structurally impossible today: the annotation model
is keyed by `graphId` with `GRAPH_ID_PATTERN = ^grf_…`
(`backend/app/graphs/schemas.py:22`, `annotations.py:67`), while a 3D card is `scn_…`
(`graph3d/schemas.py:29`). A `scn_` id cannot be annotated, so there is no author
attribution, no synchronization, no deletion and no restoration to audit — those
requirements are unimplemented rather than broken.

This is **disclosed**, not concealed: the roadmap status table already says "the 3D
annotation *drawing* tool is not wired to the model". It is recorded here as a requirement
gap, not a regression. The screen-versus-surface distinction the brief asks me not to
falsely claim is handled correctly *in the model* — the two are different types with no
conversion — but there is no UI that could make the claim either way.

**Acceptance for M8.C2:** a 3D annotation is drawn, stored, attributed, synchronized,
deleted and restored; `world` marks re-project on orbit and skip a deleted object.

### 4.3 Not verified

Overlapping graph cards and equations, erasing during a multi-user gesture, and a
permission change *mid-stroke* were not driven in a browser. Undo/redo after a remote edit
is covered only by unit tests (`graphHistory.test.ts`). Listed in §13.

---

## 5. Lesson persistence and PDF export

### 5.1 Persistence survives everything tested

| Scenario | Evidence |
| --- | --- |
| Save and reopen | browser: "reloading the saved lesson restores the annotations — 6 marks restored; ids match" |
| Backend restart | `test_lesson_restart.py`, `test_lessons.py`; browser: "restart the backend and restore the graph" |
| Stale revision | server answers `STALE_GRAPH`; the card shows a conflict strip (browser, deterministic drop of `GRAPH_UPDATED`) |
| Concurrent saves | `test_lesson_concurrency.py`: two simultaneous first saves, stale update refused, revision never regresses |
| Participant reconnect | snapshot sent before the socket joins the broadcast set, so a missed `PERMISSION_CHANGED` recovers |
| Export does not mutate | browser: revision 1 → 1, 2 cards still present |

### 5.2 P1-09 — Durable 2D graph annotations are absent from the PDF

This is not a bug in the drawing code; the exporter is never given the marks.

- `LessonExportInput` (`exportLesson.ts:54-81`) has fields for `elements`, `appState`,
  `files`, `equations`, `graphs`, `sceneCameras` — and **no annotations field**.
- `compositeGraphs` / `compositeScenes3D` / `compositeEquations` are the whole drawing
  pipeline; a grep for `annotation` across `services/exportLesson.ts`, `services/pdf.ts`,
  `services/graphRaster.ts` and `ExportLessonButton.tsx` returns **zero matches**.
- The call site (`ClassroomPage.tsx:1880-1902`) has the annotation store in scope and does
  not pass it.
- The page-count estimator (`ClassroomPage.tsx:2434-2447`) also ignores annotations.

So a teacher annotates a curve, exports, and the marks are gone — silently, with a status
line that says the export succeeded. The roadmap's PDF acceptance criteria require
"supported graph objects rendered legibly" and do not mention annotations, so this gap is
undisclosed.

**Acceptance:** a lesson with 6 marks exports a PDF in which the 6 marks are visible at
the same graph coordinates, in both board and current-view scope, and across a page
boundary. The check must inspect pixels, not file size.

### 5.3 P2-04 — The caption's projection tag can contradict the picture

`buildSceneCaption` prints
`spec.definition.camera.projection` (`scene3dRaster.ts:133`), while the raster is
drawn from the caller's live camera (`compositeScenes3D(..., input.sceneCameras)`). The
camera is deliberately **per-client view state and never written to the spec**, and
`Graph3DCard.tsx:322` toggles projection through `controls.current?.setProjection(...)`,
which changes the live camera only. A user who switches to orthographic and exports gets
an orthographic picture captioned "perspective".

**Acceptance:** the caption's projection comes from the same camera object used to
render.

### 5.4 P2-05 — A 3D pick reports a mesh point as an exact coordinate

`Graph3DCanvas.tsx:201-216` shows `(${x}, ${y}, ${z})` from `hit.point`, the ray/triangle
intersection. The reported `z` is the bilinear interpolant of four cell corners, not
`f(x,y)`. Measured worst case at a cell centre:

```
[mesh] x^2+y^2 res=  8: max |mesh - truth| = 1.633e-1
[mesh] x^2+y^2 res= 16: 3.556e-2
[mesh] x^2+y^2 res= 32: 8.325e-3
[mesh] x^2+y^2 res= 64: 2.016e-3
[mesh] x^2+y^2 res=192: 2.193e-4
```

Small at the default resolution, 0.16 units at the minimum — and in no case is the
readout qualified. The brief asks to distinguish exact evaluation from approximate mesh
intersection; today the UI does not.

**Acceptance:** either evaluate the expression at the picked `(x, y)` and report that
(exact), or label the readout as approximate and state the resolution.

### 5.5 What I inspected in a rendered PDF

I produced a real export from the browser suite and rendered it to an image. Page 1 shows:
title "Graph acceptance", "Room MATH-6057 · exported 2026-12-05 14:51 UTC", the graph card
with `sin(x)` correctly plotted, axis labels `-10 … 10` legible, legend `y = sin(x)`,
parameters `a = 3 b = 0`, footer `Page 1 of 1`. No clipping, no overlap, no missing
glyphs.

The suite's own check is weaker than that and I am reporting the gap: `exportPdf`
(`e2e/graph.spec.mjs:422-424`) asserts only `%PDF-` magic and `size > 5000`. **File size
and a successful download are not proof of a correct export**, exactly as the brief warns.
The `board`, `view` and `pages` exports were byte-identical (58 430 bytes each), which is
consistent with the documented behaviour that the range control exports the whole
one-page board — but it also means the "page-range" check proves nothing about ranges.

### 5.6 P2-15 — Multi-page export is not covered end to end

The roadmap requires automated coverage of "multi-page content". `exportLayout.test.ts`
(21 tests) covers the tiling arithmetic, and `e2e/README.md` states plainly that a strict
subset of a multi-page board is not covered because the fixture would need content
thousands of units apart. Arithmetic-only coverage of pagination is not the same as an
exported multi-page PDF, and the byte-identical `pages.pdf` above shows the browser check
does not distinguish them.

---

## 6. Authentication and authorization

This is the strongest part of the codebase. I tried to break it and could not.

### 6.1 The single-authority invariant holds

`app/rooms/policy.py` is the only place that decides entry, and every entry path calls it:

| Path | Enforcement |
| --- | --- |
| `POST /rooms/join` | `require_room_policy` (`rooms/router.py:458`) before `RoomMember` at `:470` |
| Admit | `require_room_policy` (`rooms/router.py:706`) |
| Admit-all | `policy_denial_reason` (`rooms/router.py:760`) |
| WebSocket connect / reconnect | `policy_denial_reason` (`websocket/router.py:665`), re-checked only for a non-admitted participant |
| Owner's own membership | `rooms/router.py:285` — host is exempt by construction |
| Lesson duplication | `lessons/service.py:408` — creates a membership in a **new room owned by the caller**, so the host exemption applies; the source room's policy is correctly not consulted |

There is no second implementation and no bypass. The product requirements are all met in
code: role-neutral accounts (`users.role` and `room_members.role` are legacy and read
nowhere), any account may host, open rooms by default, `EMAIL_DOMAIN` optional per room,
host exempt, already-admitted participants never ejected
(`member_policy_mismatch` reports and never removes), laser on by default with writing
separate and off.

**Mutation check.** Disabling the policy (`policy_denial_reason` returns `None` for a
restricted room) fails **8 tests** across `test_access_policy`, `test_room_domain_policy`
and `test_email_verification`. The invariant is genuinely tested.

### 6.2 Boundary checks I verified by reading

- **Ticket replay:** `TicketStore.consume` uses `dict.pop` under a lock, so redemption is
  atomic. Mutation (pop → get) fails 2 tests. Correct.
- **Snapshot ordering:** the snapshot is sent *before* the socket joins the broadcast set,
  so a late `PERMISSION_CHANGED` always wins. Correct, and the reasoning is in the code.
- **Authorship:** `authorId`/`authorName` come from the session, never the payload.
- **JWT in query string** no longer authenticates (single-use ticket instead).
- **Forged sender / room id** rejected; a non-member cannot read or write; 404-not-403 for
  a stranger so a write does not confirm a room exists.
- **CSP:** API responses `default-src 'none'; frame-ancestors 'none'`; the relaxed policy
  with `'unsafe-inline'` is scoped to `/docs` only. No `unsafe-eval`.
- **XSS:** the single `dangerouslySetInnerHTML` is KaTeX output rendered with
  `trust: false` (`EquationRenderer.tsx:20-25`), so `\href`/`\htmlClass` are escaped.

### 6.3 P2-11 — A broken write-authorization hangs the suite instead of failing it

This is a test-quality defect with a security consequence. Mutating
`can_member_write` to `return True` does **not** produce a red test — it produces a hang.
`_receive` (`test_permission_authority.py:43-48`) loops on `ws.receive_json()` with no
timeout; when the expected `FORBIDDEN_WRITE` frame never arrives, the socket blocks
forever. `pytest.ini` sets no `timeout`, so a CI job would run to the runner's limit.

The clean run of that file is 10 passed in 1.76 s; the mutated run had to be killed. The
guard is real (the assertion is right) but the failure signal is a hang.

**Acceptance:** `pytest-timeout` with a per-test ceiling, and a receive helper that raises
after a bounded wall-clock wait.

---

## 7. SMTP

### 7.1 P1-10 — TLS and STARTTLS can both be disabled

```python
use_tls = _flag("SMTP_USE_TLS", False)
use_starttls = _flag("SMTP_USE_STARTTLS", not use_tls)
if use_tls and use_starttls:  # mutually exclusive check only
```

Nothing requires *one of them*. With `SMTP_USE_TLS` unset and `SMTP_USE_STARTTLS=0`,
`send_verification_email` takes the `smtplib.SMTP(...)` branch with no `starttls()`
(`delivery.py:262-267`) and sends the verification link — a bearer credential — in
cleartext, logging in with credentials over the same channel. There is no production
guard, and `APP_ENV=production` does not tighten it.

**Acceptance:** in production, refuse to start when neither TLS mode is enabled. Outside
production, log a loud warning. Regression: a config with both flags false raises
`EmailConfigurationError` under `APP_ENV=production`.

### 7.2 P2-06 — A failed delivery invalidates the previous link

`issue_token` **deletes the old token and commits** (`verification.py:67-78`), and only
then does the router attempt delivery (`auth/router.py:183-198`). On failure the endpoint
returns 503 — but the previous, still-valid link has already been destroyed and the new
one was never delivered. A user whose first link was working loses it because a *later*
resend failed.

**Acceptance:** issue the token, attempt delivery, and commit only on success — or keep
the previous token until the new one is confirmed handed to the relay.

### 7.3 P2-07 — "One live token" is not enforced by the data

`email_verification_tokens.user_id` is indexed but **not unique**
(`models.py:326-328`). The guarantee rests on delete-then-insert, which is not atomic
across two concurrent requests: both can delete nothing and insert different rows, leaving
two live links. SQLite's write serialisation makes this hard to hit locally; on PostgreSQL
with two workers it is a plain race.

I am classifying this **structural, not reproduced** — I did not manage to race it. The
consequence is bounded (both tokens prove the same mailbox), but "requesting a new link
revokes the old one" stops being true, which matters if a link leaked.

**Acceptance:** a unique constraint on `user_id`, or a single-row upsert.

### 7.4 P2-08 / P2-09 / P2-10 — Configuration

- **Variables missing from the documented deployment.** `.env.example` lists
  `DATABASE_URL`, `JWT_SECRET_KEY`, `JWT_EXPIRE_MINUTES`, `CORS_ORIGINS`,
  `VITE_API_URL` — **no `EMAIL_*` or `SMTP_*` at all**. `docker-compose.yml` forwards no
  SMTP variable to the backend. A deployment that follows the documentation cannot
  configure email, so `EMAIL_DOMAIN` rooms are unreachable in the shipped container.
- **Configured ≠ reachable.** `email_delivery_available()` checks the config object, never
  the relay. A wrong host or a blocked port looks healthy until the first user tries to
  verify. There is no startup probe, no retry, and no backoff.
- **Partial credentials are silently accepted.** Only `SMTP_HOST` and `SMTP_FROM` are
  required. `_authenticate_and_send` calls `login()` only `if username and password`, so a
  username without a password is accepted at startup and then silently unauthenticated at
  send time.

**Acceptance:** document every variable in `.env.example` and forward them in compose;
refuse to start when exactly one credential is present; add a bounded retry and a
startup reachability check that reports failure without blocking boot.

### 7.5 What is correct

Redaction is right and deliberately not weakened: SMTP errors are re-raised as
`type(exc).__name__` only, because a banner can echo credentials; `redacted_summary`
never prints the password; the console mode writes to **stdout**, not the logger, and is
refused under `APP_ENV=production`. Rate limiting and TTL are enforced. The design is
provider-neutral and Brevo will drop in without code change — only environment values.

---

## 8. Test quality

### 8.1 No skipped tests

Zero `pytest.mark.skip`, `xfail`, `it.skip` or `describe.skip` in either suite. That is
worth stating plainly because it is unusual.

### 8.2 P3-01 — Seven tests are silently shadowed

Python rebinds a duplicate `def` name at import time, so the earlier definition never runs:

| File | `def test_` | collected | dead |
| --- | --- | --- | --- |
| `tests/test_scene3d_events.py` | 22 | **17** | 5 |
| `tests/test_lessons.py` | 12 | **10** | 2 |

I compared the bodies: all seven pairs are **byte-identical**, so no coverage is actually
lost — but the reported total of 1037 overstates by seven, and a future edit to the first
copy of any pair would silently do nothing. The dead ones include
`test_a_student_cannot_overwrite_the_teacher_lesson` and
`test_a_stranger_cannot_probe_a_lesson_by_writing`.

**Acceptance:** delete the duplicates; add a collection-count assertion to CI.

### 8.3 P3-04 — Twenty test files assert on source text

`readFileSync` on production source, then `toContain`:

```js
expect(ruleOf('.graph-board-layer')).toContain('pointer-events: none')
expect(wrapper).toContain('<GraphBoardLayer')
expect(card).toContain('event.stopPropagation()')
```

`graphIsolation.test.ts` (27 tests), `productPolish.test.ts` (13), `classroomChrome.test.ts`
(6), `boardToolbar.test.ts` (10), `themeCoverage.test.ts` (13) and others. Some are
defensible structural guards (no `__excalidraw`, no `eval` in the CSP module), but a
substring test passes on a comment and fails on a harmless refactor. These should be
paired with, not substituted for, behavioural assertions.

### 8.4 Mutation results — the security tests do their job

| Mutation | Outcome |
| --- | --- |
| `straddlesPole` → `return false` | **2 failed** — the pole tests are real |
| `policy_denial_reason` → always `None` | **8 failed** — the policy tests are real |
| `TicketStore.consume` pop → get | **2 failed** — single-use is real |
| `can_member_write` → `return True` | **hang** (see P2-11) — the guard is right, the signal is not |

### 8.5 P2-12 — No test runs against PostgreSQL

**Zero.** `grep -rln postgres backend/tests/` returns nothing. `conftest.py:15-18` points
`DATABASE_URL` at SQLite, and every `client` fixture builds a SQLite engine
(`conftest.py:42-43`). CI has no `postgres` service. `psycopg` and the compose service
exist; nothing exercises them.

This is precisely why P0-01 survived eight milestones: the production engine has never
been started.

---

## 9. PostgreSQL compatibility

### 9.1 P0-01 — The application cannot start on PostgreSQL

Reproduced on a throwaway PostgreSQL 16.15 cluster (Unix socket and TCP, no production
data, cluster deleted afterwards):

```
Running upgrade 0004_role_neutral_accounts -> 0005_email_verification_and_join_policy
sqlalchemy.exc.DataError: (psycopg.errors.StringDataRightTruncation)
  value too long for type character varying(32)
[SQL: UPDATE alembic_version SET version_num='0005_email_verification_and_join_policy' ...]
```

**Root cause.** Alembic's `alembic_version.version_num` is `VARCHAR(32)`. Revision ids
are hand-written and one of them is longer:

| Revision | Length | |
| --- | --- | --- |
| `0001_pre_m6` | 11 | ok |
| `0002_lessons_durable` | 20 | ok |
| `0003_lesson_files` | 17 | ok |
| `0004_role_neutral_accounts` | 26 | ok |
| `0005_email_verification_and_join_policy` | **39** | **over** |
| `0006_graph_annotations` | 22 | ok |

SQLite ignores `VARCHAR` length, so the whole suite and every local run are green.
PostgreSQL enforces it. DDL is transactional, so the upgrade rolls back **entirely**: the
database is left with no tables and `alembic_version` does not exist.

The same failure reaches the application entry point, because `init_db()` runs the same
migrations on startup:

```
APP STARTUP FAILED: DataError
(psycopg.errors.StringDataRightTruncation) value too long for type character varying(32)
```

Every PostgreSQL deployment — including `docker-compose.yml` — fails at first boot.

**Severity.** P0: "application-wide failure". It is not a security compromise and not
data loss; SQLite deployments are unaffected. But the documented production path cannot
come up at all.

**Fix and acceptance.** One of: shorten the revision id to ≤ 32 characters (a new revision
that renames, or a one-off `UPDATE alembic_version`), or widen the column in `env.py` with
`version_table_pk` / a custom `VARCHAR(64)`. Then: `alembic upgrade head` succeeds against
a fresh PostgreSQL, and `init_db()` completes.

### 9.2 Everything else is PostgreSQL-compatible

I proved this rather than assumed it. After widening `alembic_version.version_num` to
`varchar(64)` on the throwaway cluster, **all six migrations ran to head**, and a smoke
test against the real app passed:

```
register          201
create room       201  MATH-1432
save lesson       200  revision 1   (base_revision 0)
read lesson       200  1 element
```

So the migration defect is isolated, not the first of a series. Specifically verified as
portable:

- Migrations use `op.batch_alter_table` and `server_default=sa.text("false")` — correct on
  both dialects.
- Every timestamp column is `DateTime(timezone=True)` with `datetime.now(timezone.utc)`,
  and **every comparison site normalises with `_as_utc`** (`rooms/router.py:85,417,578,582`;
  `verification.py:110`). This is the classic SQLite-works/PostgreSQL-crashes trap and it
  is handled correctly.
- Foreign keys are enforced in SQLite via `PRAGMA foreign_keys=ON` (`session.py:19-25`), so
  cascade tests are meaningful rather than vacuous.
- `psycopg` is pinned in `requirements.lock` with hashes.

### 9.3 P2-14 — No pooling or liveness configuration

`build_engine` passes only `check_same_thread` for SQLite. For PostgreSQL there is no
`pool_pre_ping`, no `pool_size`/`max_overflow`, no `pool_recycle`, no `statement_timeout`.
A database restart leaves stale connections that raise `OperationalError` on first use —
which is exactly the "reconnect after server restart" requirement in §11.

### 9.4 Plan for a real PostgreSQL CI suite and Neon

1. **P0-01 first**, or the suite cannot even start.
2. Add a `postgres:16` service to `.github/workflows/ci.yml` with a health check, and run
   the whole backend suite twice: `DATABASE_URL=sqlite:///…` and
   `postgresql+psycopg://…`. Parameterise `conftest.py`'s `client` fixture on
   `DATABASE_URL` instead of hard-coding `sqlite:///`.
3. Add a migration-only job that runs `alembic upgrade head` **and** `alembic downgrade
   base` **and** `upgrade head` again on a fresh PostgreSQL, so a revision id that is too
   long, a destructive `ALTER`, or a non-reversible downgrade fails in CI.
4. Keep SQLite for the fast local loop; make PostgreSQL the gate that must pass.
5. Neon: same dialect, so once (2) is green the code is ready. Remaining work is
   operational, not code — connection pooling (Neon's pooler endpoint), `pool_pre_ping`,
   TLS in the URL, and a migration run as a deploy step rather than at boot. Do not run
   migrations from every replica.
6. Add a schema-drift check: `alembic check` against a migrated database, so a model change
   without a migration fails.

---

## 10. M1–M8 requirement traceability

`Complete` means the exit gate ran **and I re-verified it in this batch**. `Partial` means
it works for the stated cases with the named gap. Nothing is marked complete on the
strength of a document or a data type.

| ID | Requirement | Implementation | Enforcement / tests | Browser | Status |
| --- | --- | --- | --- | --- | --- |
| M1.1 | Reproducible baseline, locks, CI | `requirements.lock`, `package-lock.json`, `ci.yml` (hashes, `npm ci`) | 1037 / 1416 / 94 green here | yes | **Complete** |
| M1.2 | Issue register resolved | `docs/security.md` §known limitations | — | — | **Partial** — P0-01 shows the register missed the production engine |
| M2.1 | Registration, login, scrypt, role-neutral | `auth/router.py`, `auth/security.py` | `test_auth`, `test_auth_hardening` | register + host | **Complete** |
| M2.2 | JWT expiry, logout, ticket validation | `get_current_user`, `TicketStore.consume` | `test_ws_handshake` (mutation-caught) | yes | **Complete** |
| M2.3 | Safe config, CSP, limits, redaction | `core/config.py`, `http_hardening.py`, `security/csp.ts` | `test_security_hardening`, `test_log_redaction` | app runs | **Complete** |
| M2.4 | Migration hygiene | `alembic/versions/*` | `test_migrations` (SQLite only) | — | **Incorrect** — P0-01 |
| M3.1 | Host controls invitation/admission | `rooms/router.py` | `test_access_policy` | hosting suite | **Complete** |
| M3.2 | Invitations expire/rotate, denial states | `revoke_invitations`, `deny_room_member` | `test_waiting_room` | waiting → admitted | **Complete** |
| M3.3 | Role independence at rest | `Room.owner_id`, migration 0004 | `test_role_neutral_hosting` | ownership badge | **Complete** (SQLite) |
| M3.4 | Open default, optional verified domain | `rooms/policy.py` — single authority | `test_room_domain_policy` (mutation-caught, 8) | policy suite | **Partial** — SMTP gaps (§7) |
| M3.5 | Media signalling removed | WS event switch, permissions policy | `test_media_removal` | — | **Complete** |
| M4.1 | Accessible classroom chrome | `ClassroomPage`, skip link, roving focus | `classroomChrome`, `a11y` | keyboard pin | **Complete** |
| M4.2 | Keyboard, contrast, responsive | `graphA11y`, `contrast`, `themeCoverage` | unit | keyboard checks | **Partial** — no device sweep; 3D has no annotation alternative |
| M5.1 | Draw and sync, server-authorized writes | `RoomManager`, `BOARD_UPDATE` | `test_multi_client`, `test_snapshot_authority` | graph sync | **Complete** |
| M5.2 | Named cursors in board coordinates | `CursorLayer`, `cursors.ts` | `test_cursors` | — | **Partial** — no two-viewport check |
| M5.3 | Equations create/edit/move/delete | `equations/router.py`, `EquationBoardLayer` | `test_equations` | PDF | **Complete** |
| M5.4 | Highlights and laser | `HighlightOverlay` | `test_highlights` | participant laser | **Complete** |
| M6.1 | Durable lessons, revision, reopen | `lessons/service.py` | `test_lessons`, `test_lesson_concurrency` | save + reopen | **Complete** |
| M6.2 | Restart and reconnect recovery | `BOARD_SNAPSHOT` + epoch | `test_lesson_restart`, `test_snapshot_authority` | restart check | **Complete** |
| M6.3 | PDF export | `exportLesson.ts` | `exportLayout`, `exportGraph` | 94/94 incl. export | **Partial** — P1-09, P2-15 |
| M6.4 | Files with bounds | `lessons/files.py` | `test_lesson_files` | — | **Complete** |
| M7.1 | 2D contract, viewport sampling | `sampler.ts`, `spec.ts` | `sampler.test.ts` | pan/zoom checks | **Complete** |
| M7.2 | Renderer, axes, legend, labels | `GraphCanvas`, `scene.ts` | `graphRendering` | yes | **Complete** |
| M7.3 | Editor, parameters, validation | `GraphEditor`, `validate.py` | `test_graph_validate_api` | parameter check | **Complete** |
| M7.4 | Click-to-pin inspection | `inspect.ts` | `inspect.test.ts` | pin survives pan | **Complete** — picking measured accurate |
| M7.5 | Durable graph annotations | `graphs/annotations.py`, `GraphAnnotationLayer` | `test_graph_annotations` | 6 marks round-trip | **Partial** — P1-09 (not in PDF) |
| M7.6 | Mathematical honesty of 2D curves | `sampler.ts` pole/magnitude rules | `sampler.test.ts` | — | **Incorrect** — P1-01/02/03, P2-01/02 |
| M8.1 | 3D contract and storage | `graph3d/spec.ts`, shared `graphs` collection | `test_scene3d_collection` | 3D card on board | **Complete** |
| M8.2 | Three.js renderer, on-demand frames | `threeScene.ts` | `performance.test.ts`, frame counter | participant renders own canvas | **Complete** |
| M8.3 | Editor, sliders, validation | `Graph3DEditor`, `validate.py` | `test_scene3d_specs` | editor check | **Complete** |
| M8.4 | Sync, revision, camera sharing | `graph3d/events.py` | `test_scene3d_events` | two-browser camera | **Complete** |
| M8.5 | Cross-sections with a flat view | `crossSection.ts`, `CrossSectionPanel` | `crossSection.test.ts` | — | **Partial** — P1-06 (no pole break; spurious level sets) |
| M8.6 | 3D annotation model | `annotations3d.ts` | `annotations3d.test.ts` | **none** | **Missing in product** — P2-16 |
| M8.7 | 3D in the PDF | `scene3dRaster.ts` | `scene3dRaster.test.ts` | export includes scene | **Partial** — P2-04 caption |
| M8.8 | Mathematical honesty of 3D | `evaluate.ts`, `geometry.py` | `scene3d` suites | — | **Incorrect** — P1-01/04/05/07, P1-08 |

---

## 11. Findings

Severity per the brief: P0 security compromise / unrecoverable data loss / application-wide
failure; P1 broken core requirement, incorrect mathematics, authorization bypass, major
collaboration failure; P2 significant usability, reliability, accessibility, performance or
export defect; P3 maintainability.

### P0

| ID | Finding | Evidence | Acceptance |
| --- | --- | --- | --- |
| **P0-01** | PostgreSQL cannot migrate or start: revision `0005_email_verification_and_join_policy` (39 chars) exceeds `alembic_version.version_num` `varchar(32)`. DDL rolls back; database left empty; `init_db()` raises. | §9.1; reproduced on PG 16.15; `APP STARTUP FAILED: DataError` | `alembic upgrade head` and `init_db()` succeed on fresh PostgreSQL; CI runs the suite against both engines |

### P1

| ID | Finding | Evidence | Acceptance |
| --- | --- | --- | --- |
| **P1-01** | Magnitude cut discards finite values inside the viewport: `y=2000` in `[1999,2000]` → 0 points; `z=100000x` at `zSpan=1` → 0 triangles; `y=1.5e6` in `[-2e6,2e6]` → 0 points | §3.2, `edgeCases.diag.ts` | in-view finite samples always drawn |
| **P1-02** | Pole detection scales with the window: `1/x` tall view → 1 run; `tan(x)` tall view → 1 run; `tan(x)` on `[-30,30]` → 15 of 21; `1e-6/(x-0.12345)` → 1 run | §3.3, `sampler.diag.ts` | break by subdivision, not window comparison |
| **P1-03** | Pole rule breaks continuous functions: `10000*x` → 2 runs; `1000*(x-0.003)` → 2 runs. The test named for this case does not exercise it | §3.4, `sampler.test.ts:55` | continuous function is one run |
| **P1-04** | 3D surfaces build walls through poles: `1/x` → 78 axis-straddling triangles, `holes=0 poles=0` | §3.5 | 0 straddling triangles |
| **P1-05** | 3D parametric curves never break at a singularity: `(t,1/t,t)` → 1 run; `(t,tan(t),t)` → 1 run | §3.5 | 2 and 3 runs respectively |
| **P1-06** | Cross-sections: exact slices have no pole rule (`y=0` of `1/x` → 1 run); level sets are drawn through poles (`z=0` of `1/x` → 31 runs) | §3.5 | 2 runs; 0 runs |
| **P1-07** | `plane` accepts nonlinear expressions and renders a flat quad: `z=x²+y²` accepted, corner mean 200 vs true 0 | §3.6 | refuse, or remove the kind |
| **P1-08** | `EMPTY_SURFACE` false rejection: a disc of radius 0.5 at (1.3, 0.7) on `[-10,10]` is refused because the 9×9 probe misses it | §3.6, `graph3d_backend.py` | probe refines until it finds a defined point, or the error is advisory |
| **P1-09** | Durable 2D graph annotations absent from the PDF: `LessonExportInput` has no field; zero `annotation` references in the export pipeline; caller has them in scope | §5.2 | marks visible in the exported PDF, verified in pixels |
| **P1-10** | SMTP can run with neither TLS nor STARTTLS, sending links and credentials in cleartext, with no production guard | §7.1 | refuse to start in production when both are off |

### P2

| ID | Finding | Evidence | Acceptance |
| --- | --- | --- | --- |
| **P2-01** | Narrow valid interval renders nothing silently: arc 2e-4 wide in a 2-unit window → 0 runs | §3.7 | a curve with no samples is reported, not silently omitted |
| **P2-02** | High-frequency function drawn as a flat line at zero: `sin(1758πx)` sampled peak `1.4e-12` | §3.7 | aliasing detected; the curve is refined or the view reports it cannot resolve the function |
| **P2-03** | `Float32` position buffers receive `Infinity`: `(t,10^40,t)` → 64 of 64 non-finite | §3.8 | every value in every returned run is finite |
| **P2-04** | PDF caption projection read from the stored spec while the raster uses the live camera | §5.3 | the caption's projection comes from the camera used to render |
| **P2-05** | 3D pick reports a mesh intersection as an exact coordinate; deviation 0.16 at res 8 | §5.4 | the readout is the exact `f(x,y)`, or is labelled approximate with its resolution |
| **P2-06** | A failed delivery invalidates the previously issued verification link (token committed before send) | §7.2 | a failed send leaves the previously issued link valid |
| **P2-07** | No unique constraint on `email_verification_tokens.user_id`; "one live token" is not enforced under concurrency (structural, not reproduced) | §7.3 | a unique constraint on `user_id`; concurrent issuance leaves exactly one row |
| **P2-08** | No `EMAIL_*`/`SMTP_*` in `.env.example` or `docker-compose.yml`; the feature is unreachable in the documented deployment | §7.4 | every variable documented in `.env.example` and forwarded by compose |
| **P2-09** | SMTP availability checks configuration, not connectivity; no retry or backoff | §7.4 | bounded retry plus a startup reachability report that does not block boot |
| **P2-10** | A username without a password is accepted at startup and silently unauthenticated at send time | §7.4 | exactly one credential present → `EmailConfigurationError` at startup |
| **P2-11** | A broken write-authorization hangs the suite instead of failing it (no receive timeout, no `pytest` timeout) | §6.3 | mutating `can_member_write` fails in < 60 s instead of hanging |
| **P2-12** | Zero tests run against PostgreSQL; no CI service — the reason P0-01 survived | §8.5 | the backend suite passes against SQLite **and** PostgreSQL in CI |
| **P2-13** | 12 production dependency advisories, all transitive via `@excalidraw/excalidraw`: `nanoid` 3.3.3 (nested), `lodash-es` 4.17.21 (`_.template` injection, CVSS 8.1), `katex` 0.16.47 (nested under `mermaid`; top-level is 0.19.1 and unaffected). **Reachability not demonstrated** — the app uses no mermaid and no `_.template`. Fix requires downgrading Excalidraw, which the brief forbids in an audit batch | §12 | a recorded decision: upgrade Excalidraw in a dedicated batch, or document acceptance |
| **P2-14** | No `pool_pre_ping`, pool sizing or `statement_timeout` for PostgreSQL; a database restart surfaces as `OperationalError` | §9.3 | `pool_pre_ping` on, pools sized, a statement timeout set; a database restart recovers |
| **P2-15** | Multi-page export covered only by tiling arithmetic; the browser check cannot distinguish a range from the whole board | §5.6 | a real two-page export inspected, not only the tiling arithmetic |
| **P2-16** | 3D annotations: model and tests exist, no UI, and storage is structurally impossible (`scn_` id vs `grf_` annotation key). Disclosed in the roadmap | §4.2 | a 3D mark is drawn, stored, attributed, synced, deleted and restored |

### P3

| ID | Finding |
| --- | --- |
| **P3-01** | Seven tests shadowed by duplicate names (22→17, 12→10); bodies identical so no coverage lost, but counts are inflated and edits to the first copy are dead |
| **P3-02** | `e2e/README.md` says "twenty-six checks (fourteen graph, twelve hosting)"; the suite runs **94** across five files |
| **P3-03** | Empty statement in `exportLesson.ts:517-518`: `if (sceneResult.drawn.length > 0) { }` |
| **P3-04** | Twenty test files assert on production source text rather than behaviour |
| **P3-05** | `_as_utc` duplicated in `rooms/router.py:41` and `email/verification.py:42` |
| **P3-06** | `SliceCurve` documents "a run boundary is a discontinuity", but marching level sets emit one two-point run per cell (320 runs for one circle) |
| **P3-07** | `sqrt(x)` first drawn sample is at `x = 0.039`, not `0`, because the grid misses the boundary |
| **P3-08** | The export page-count estimator ignores annotations |
| **P3-09** | The browser suite aborted once at startup with a `localStorage` `SecurityError` and passed on retry; not reproduced |

### Suspected, not confirmed

Kept separate as the brief requires:

- **P2-07** (concurrent token issuance) is reasoned from the schema, not raced.
- **P2-13** advisories are confirmed *present* and confirmed *not reachable by any code
  path I could find*; exploitability is unproven either way.
- Multi-worker deployment is unsupported (`RoomManager`, `TicketStore` and `RateLimiter`
  are all process-local). This is **disclosed and accepted** in `docs/security.md:476`
  with a target of M11, so it is a limitation, not a finding. The repository does not
  claim distributed support and I am not claiming it either.

---

## 12. Security, accessibility and dependency review

**Confirmed vulnerabilities:** none reachable. The authorization model withstood direct
mutation; KaTeX runs with `trust: false`; the API CSP is `default-src 'none'` with the
relaxed policy scoped to `/docs`; no `unsafe-eval`; SMTP error text is redacted to the
exception type.

**Confirmed configuration weaknesses:** P1-10 (cleartext SMTP possible), P2-08 (variables
undocumented), P2-09 (no connectivity check), P2-10 (partial credentials).

**Dependency findings (P2-13):** 12 advisories, 0 critical, 9 high, all transitive through
`@excalidraw/excalidraw@0.18.1`. Verified installed versions: `nanoid` 3.3.20 top-level
(not affected, `>=3.3.8`) but **3.3.3 nested under excalidraw** (affected); `lodash-es`
4.17.21 (affected, range `<=4.17.23`); `katex` 0.19.1 top-level (not affected) but
**0.16.47 nested under mermaid** (affected). The app renders no mermaid and calls no
`_.template`. `pip check` reports no broken requirements; the backend lock is
hash-pinned.

**Accessibility:** measured contrast and keyboard paths are tested (`contrast.test.ts` 16,
`graphA11y.test.ts` 16, `a11y.test.ts` 7) and the browser suite drives keyboard-only graph
placement and coordinate pinning. Not verified: a real device sweep, focus order under a
screen reader, and any 3D annotation alternative — there is no 3D annotation UI to make
accessible.

---

## 13. Limitations of this audit

What I could not verify, stated plainly:

1. **No multi-page PDF was produced.** The board fits one page, so `pages.pdf` is
   byte-identical to `board.pdf`. Pagination is covered only by arithmetic tests (P2-15).
2. **No PDF of an *annotated* lesson was inspected.** P1-09 rests on the type having no
   annotation field and zero references in the export pipeline — conclusive, but not a
   pixel comparison.
3. **Two-worker and multi-process behaviour was not exercised.** Everything ran in one
   process, matching the documented single-process deployment.
4. **The `email_verification_tokens` race was not reproduced** (P2-07), only reasoned from
   the absence of a unique constraint.
5. **No real SMTP relay was contacted.** Brevo was not configured; §7 is from configuration
   reading plus the code path, not from a live send.
6. **PostgreSQL was tested for migration and a REST smoke path only** — not the WebSocket
   path, not concurrency, not the full suite. That is the point of P2-12.
7. **Some collaboration scenarios were not driven:** overlapping cards and equations,
   erasing mid-gesture, a permission change during a stroke, undo/redo after a remote edit,
   room closure during autosave, and out-of-order/duplicate events.
8. **Performance at classroom scale was not measured.** No multi-participant load, no
   WebGL context exhaustion test, no measurement of many complex 2D and 3D cards. One
   number is recorded: a 3D hit test scans 5268 segments in 0.284 ms.
9. **The `EMPTY_CURVE` analogue of P1-08 was not probed** separately; the surface case is
   demonstrated and the curve probe uses the same 9-per-axis idea.
10. **The prior run's report** (`m8-closure-audit.prior-run.md`) contains claims from a
    different environment (Node 26.7.0, npm 11.19.0). I confirmed its P0/P1-01 claim and
    did not audit the rest of its matrix line by line; where its numbers and mine differ,
    mine are the measured ones in this environment.

---

## 14. Proposed implementation batches M8.C2 – M8.C8

Revised against what this audit actually found. Ordered so that each batch can be verified
without the next one.

| Batch | Scope | Exit gate |
| --- | --- | --- |
| **M8.C2 — Make PostgreSQL real** | P0-01 (shorten `0005` id or widen `alembic_version`); P2-12 (PG service in CI, parameterise `conftest`); P2-14 (`pool_pre_ping`, pool sizing, `statement_timeout`); add `alembic upgrade/downgrade/upgrade` on fresh PG | Suite green on **both** engines; fresh PG reaches head; downgrade round-trips |
| **M8.C3 — Make the 2D renderer honest** | P1-01 magnitude rule rewritten as "in-view or dropped"; P1-02 pole detection by interval subdivision; P1-03 false-positive gone; P2-01 report an empty curve; P2-02 aliasing detection; P3-07 boundary sampling. Formalise the four-way contract in §3.9 | New regressions in §3 pass; `sampler.test.ts` strengthened so its name matches its case; mutation of the pole rule still fails the suite |
| **M8.C4 — Make the 3D renderer honest** | P1-04 surface pole break; P1-05 parametric curve break; P1-06 slice pole break and no level set through a pole; P1-07 refuse nonlinear planes; P1-08 probe refines before refusing; P2-03 Float32 overflow guard; P3-06 `SliceCurve` wording | 0 straddling triangles; `(t,1/t,t)` splits; `z=0` of `1/x` empty; the disc of radius 0.5 saves |
| **M8.C5 — Finish the export** | P1-09 annotations in `LessonExportInput` and the pipeline (2D, and 3D once C6 lands); P2-04 caption from the render camera; P2-15 a real multi-page fixture; P3-03 dead `if`; P3-08 page count | A PDF of an annotated lesson, inspected in pixels, marks present; a 2-page export inspected |
| **M8.C6 — 3D annotations end to end** | P2-16: drawing UI, `scn_`-keyed storage with author attribution, sync, delete, restore; `world` re-projection; screen vs surface kept distinct | Two browsers see each other's 3D marks; a reload restores them; an orbit moves a `world` mark and not a `screen` mark |
| **M8.C7 — Email that can be deployed** | P1-10 production TLS requirement; P2-06 commit after send; P2-07 unique constraint; P2-08 env/compose; P2-09 retry + startup probe; P2-10 partial credentials | Brevo configured from `.env.example` alone; a failed send leaves the old link valid; concurrent issuance leaves one token |
| **M8.C8 — Harden the harness** | P2-11 receive timeout + `pytest-timeout`; P3-01 duplicate tests; P3-04 behavioural replacements for the weakest source-text assertions; P3-02 README counts; P3-09 startup flake | Mutating `can_member_write` fails in < 60 s instead of hanging; collected count equals authored count |

**Not in scope for any batch above, deliberately:** P2-13 dependency upgrades (needs a
dedicated Excalidraw decision, and the brief forbids major upgrades during an audit), and
multi-worker deployment (M11, per `docs/security.md:476`).

---

## 15. How to reproduce this audit

```bash
# baseline
cd backend  && .venv/bin/python -m pytest --basetemp=.pytest-tmp
cd frontend && npx vitest run && npx tsc -b && npx oxlint && npm run build
cd ..       && node e2e/run.mjs

# diagnostics (this report's numbers)
cd frontend && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts
cd backend  && .venv/bin/python ../docs/audits/diagnostics/graph3d_backend.py

# PostgreSQL (P0-01), throwaway cluster
initdb -D /tmp/pg -U postgres --auth=trust
pg_ctl -D /tmp/pg -l /tmp/pg.log -o "-p 55432 -c listen_addresses=127.0.0.1" start
createdb -h 127.0.0.1 -p 55432 -U postgres mathclass
cd backend && DATABASE_URL="postgresql+psycopg://postgres@127.0.0.1:55432/mathclass" \
  JWT_SECRET_KEY=$(python3 -c 'import secrets;print(secrets.token_urlsafe(48))') \
  .venv/bin/alembic upgrade head      # fails with StringDataRightTruncation
```

The probes in `docs/audits/diagnostics/` are excluded from `npm test` on purpose: several
of them **assert the correct behaviour and therefore fail**, which is the point. They are
the acceptance tests for M8.C3 and M8.C4.
