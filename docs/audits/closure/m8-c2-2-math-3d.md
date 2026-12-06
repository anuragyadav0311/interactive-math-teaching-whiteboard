# M8.C2.2 — 3D geometry and mathematical picking

**Starting SHA** `9b8024be16a399c573c1646c9a18176fa70541ac` on `experimental`, checked against the fetched branch and a clean checkout. M8.C2.1 was already complete.

**Implementation SHA** `183a9ca0114b379f507be0ec33781d9047a8c2f7`. This report is a documentation-only follow-up. Its exact commit and completed GitHub Actions run are recorded in the delivery message.

## Findings and reproduction

The two independent audits grouped the same geometry defects under different IDs. The original reports and diagnostics remain byte-identical.

| Reconciled finding | Starting behavior | Verified behavior |
| --- | --- | --- |
| Triangles bridge reciprocal and shifted poles | The primary audit counted 78 triangles across x=0 for a 40×40 grid. The prior-run diagnostic on 16×16 counted 30 | Zero crossing triangles in the 40×40 index buffers for `1/x`, both axes of `1/(x*y)`, a shifted small-residue pole, and a shifted removable hole. Both sides still contain triangles |
| Large finite heights and narrow regions disappear | A magnitude-and-jump cutoff removed steep continuous geometry. The 16×16 audit fixture produced zero triangles. A radius 0.01 disc fell between regular samples | The 16×16 steep fixture has 450 triangles. A far-away surface at height 500,000 retains its grid. The off-grid disc produces triangles whose indexed points stay inside the valid disc |
| Parametric curves bridge poles and may overflow Float32 | `(t,1/t,t)` and `(t,tan(t),t)` each formed one run. The Float32 buffer held Infinity for finite 1e40 | Two and three runs, respectively, with no segment crossing a tested pole. A shifted pole and an undefined component also split. The steep continuous and helix cases stay connected. A finite coordinate outside the drawing range has a numerical status |
| Cross-sections fabricate intersections | At 32 samples the reciprocal section at y=0 was one run and the zero-level contour had 31 spurious segments. The prior-run 16-sample diagnostic counted 15 | The vertical section has two runs and the level set has no segments. Ordinary parabolas, sphere sections, circular level sets, empty intersections and saddles remain covered |
| Nonlinear planes and false sparse-probe rejection | Four-corner geometry misrepresented `x^2+y^2` and `exp(x)`. The 9×9 probe found zero finite points for real discs centered at (1.3,0.7) | Client and server enforce the same affine contract. Both discs and a narrow curve pass validation. Expressions proven undefined still fail. Previously stored nonlinear plane expressions remain available to convert or edit |
| Mesh picks overstate precision | A real Chrome run returned `(0.372, -0.372, 0.279)` as an unqualified paraboloid coordinate | The same click returns `Surface sample ≈ (0.372, -0.372, 0.277)`. Clicks on all five drawable kinds and on blank space were checked in production WebGL |
| Slices escape scene budgets and 3D edits can miss autosave | A level set used a separate budget. The browser showed new geometry to both clients while the initial local backend lesson GET returned 404 and the board showed “Not saved yet” | A surface consuming 1,024 of 1,050 evaluations leaves exactly 26 for its section. Lesson autosave accounts for the 3D definition and placement. The saved lesson was read back before any reload |

## Implementation and compatibility

- Reused the M8.C2.1 safe AST range inspector with named variable intervals. Whole-domain continuity and numerical checks provide a fast path for ordinary surfaces. Uncertain cells split within bounded work. A cell that can span a pole contributes no triangles across it. Parametric geometry and vertical sections use the same bounded path builder.
- Removed the height-based topology heuristic. Three.js clips drawable triangles and segments to the scene box. Expression-derived geometry is bounded to ±1e9 per coordinate, which leaves headroom for Float32 arithmetic, independently of the mathematical domain and the camera. Undefined samples and numerical-range failures have distinct meanings. The renderer-independent model and lazy Three.js import remain in place.
- Horizontal sections classify cells with the same AST checks, refine bracketed edge intersections by evaluating the expression, and evaluate the centre in saddle cases. The panel identifies directly evaluated section samples and approximate grid contours. Its two-point contour segments are per-cell contributions.
- Checked affine structure instead of attempting to infer it from four corners. Parameter-only subexpressions can define coefficients. The two validators use conservative proofs for selected arithmetic and make no empty-domain claim when that proof is inconclusive. Existing nonlinear planes are omitted from the geometry and can be explicitly converted to surfaces. The server carries forward a historical plane only when its ID, expression and domain match the authoritative prior record. New nonlinear plane content is refused.
- Picking begins with the rendered primitive and checks clipping and screen proximity. Surface and plane picks re-evaluate z at the hit's approximate x and y. Point picks read the actual vertex. Curve and section readouts use the closest drawn segment for that object before comparing objects by depth. No rendering-specific expression evaluator was added.
- All scene geometry and slice work share the evaluation and output limits. Adaptive geometry has an eight-level depth cap. A scene is limited to 2,000,000 expression evaluations, 300,000 AST interval inspections, 100,000 vertices and 200,000 triangles. While a slider moves, the card samples at half resolution; the committed value restores full resolution. Camera movement draws on demand and does not resample.
- No schema version or database migration was needed. The existing server authorization, payload limits, graph transport, and opaque graph preservation remain in effect. The 3D autosave signature excludes server metadata and tracks only the saved definition and placement. A graph-only draft can queue its initial save.

## Before and after

- The first promoted numerical run failed **16 of 16** on the starting code, and all 16 passed once repaired. The ordinary numerical sweep grew to **18** checks with sampled-pole and steep-parametric coverage.
- The first backend run failed **three** targeted cases for narrow surfaces, a narrow curve and nonlinear planes. The final **15-case shared validation corpus** passed in both languages, including a parameterized affine plane, a horizontal plane and an undefined coefficient.
- The two original 3D Vitest diagnostics ran **12 passed, 4 failed** at the start and **16 passed, 0 failed** after. The original standalone mathematics diagnostic now passes **8 of 8 3D checks**. Its two remaining assertions are older 2D diagnostic expectations outside this batch. The original Python probe still records zero finite grid points in the two off-grid disc cases and the validator now admits both.
- The baseline full browser run passed **96 of 97**, with the new qualified-surface-pick check failing as expected. Separate red runs confirmed the 3D autosave signature and shared slice budget defects. The dual-database suites and full browser suite were rerun after the fixes.

## Measured scene work

Node 26.7.0 on arm64. Each case used 20 warmups and 80 measurements of scene construction, including evaluation, topology and slices. Timings are observed medians and 95th percentiles in ms. Work counts include section evaluations on both implementations.

| Probe | Evaluations before → after | Median before → after | p95 before → after |
| --- | ---: | ---: | ---: |
| Paraboloid, 96×96 | 9,216 → 9,216 | 0.63 → 1.87 | 3.56 → 12.68 |
| Steep plane represented as a surface, 40×40 | 1,600 → 1,600 | 0.06 → 0.20 | 0.10 → 0.59 |
| Reciprocal surface and section | 1,680 → 1,695 | 0.12 → 0.87 | 0.93 → 2.60 |
| Off-grid disc | 1,600 → 1,734 | 0.24 → 2.25 | 0.58 → 9.91 |
| Mixed scene during parameter changes, full detail | 19,824 → 22,680 | 1.65 → 4.11 | 12.98 → 11.69 |
| Same mixed scene at preview resolution | 12,312 → 6,720 | 0.97 → 1.22 | 2.69 → 6.45 |

## Verification

| Gate | Command and result |
| --- | --- |
| SQLite | `python -m pytest --db-engine=sqlite -q`, **1,074 passed**, 3 PostgreSQL-specific skips, 6 warnings |
| PostgreSQL | `python -m pytest --db-engine=postgresql -q`, **1,077 passed** on disposable PostgreSQL 16.15, 6 warnings |
| Frontend unit | `npm test`, **1,477 passed** in 64 files |
| Type-check, lint, production | `npm run lint` and `npm run build` (includes `tsc -b`), both passed. Existing lint and bundle-size warnings |
| Frontend/backend lockfiles | `npm ci --prefer-offline` succeeded in a clean directory. `uv pip sync --offline --dry-run --require-hashes` matched all 37 installed packages. Both tracked locks are unchanged |
| Focused backend contracts | `python -m pytest --db-engine=sqlite -q tests/test_scene3d_specs.py tests/test_scene3d_collection.py tests/test_scene3d_expressions.py tests/test_scene3d_fuzz.py tests/test_scene3d_events.py`, **529 passed**, 1 warning |
| Full browser | `node e2e/run.mjs`, **104 of 104 checks passed** in Chrome against the real backend, including 7 new 3D checks |

The 1440×900 host capture shows the actual orthographic WebGL scene and the flat x=-1.5 section. The cross-section readout was `≈ (-1.5, 1.648, 1.977)` and the plotted section was labeled “expression samples.” An independent 1280×800 participant context received the new slice paths. The host's lesson endpoint returned all four object specs and the exact slice value. After conversion the same endpoint returned the plane's replacement as a surface. Browser coverage also verifies an empty-space miss, idle rendering, camera interaction, room permissions, and a nonempty 3D PDF export.

## Commits and files

- `35f40cf` `fix(graph3d): enforce affine planes and admit uncertain domains` updates the server graph validator, legacy scene dispatch for lesson and socket updates, shared corpus and backend tests.
- `aab4c46` `fix(graph3d): preserve continuous geometry and qualify mathematical picks` updates the shared interval inspector, 3D geometry, cross-sections, scene builder and limits accounting, renderer picking, editor/card/panel, unit suites and 3D documentation.
- `183a9ca` `fix(lessons): persist 3D scene edits and verify browser geometry` updates the graph signature, initial lesson save path and 3D browser scenarios.
- `docs(audit): record M8.C2.2 3D rendering closure evidence` adds this report.

### Implementation files

- `backend/app/graph3d/validate.py`
- `backend/app/graph3d/validation_math.py`
- `backend/app/graphs/validate.py`
- `backend/app/websocket/router.py`
- `backend/tests/fixtures/scene3d-validation.json`
- `backend/tests/test_scene3d_collection.py`
- `backend/tests/test_scene3d_specs.py`
- `docs/graph3d-expressions.md`
- `docs/graph3d-views.md`
- `e2e/graph3d.spec.mjs`
- `frontend/src/App.css`
- `frontend/src/components/Graph3D/CrossSectionPanel.tsx`
- `frontend/src/components/Graph3D/Graph3DCanvas.tsx`
- `frontend/src/components/Graph3D/Graph3DCard.tsx`
- `frontend/src/components/Graph3D/Graph3DEditor.tsx`
- `frontend/src/graph/interval.ts`
- `frontend/src/graph3d/buildScene.test.ts`
- `frontend/src/graph3d/buildScene.ts`
- `frontend/src/graph3d/crossSection.test.ts`
- `frontend/src/graph3d/crossSection.ts`
- `frontend/src/graph3d/editorModel.ts`
- `frontend/src/graph3d/evaluate.test.ts`
- `frontend/src/graph3d/evaluate.ts`
- `frontend/src/graph3d/numericalAudit.test.ts`
- `frontend/src/graph3d/renderTypes.ts`
- `frontend/src/graph3d/spec.test.ts`
- `frontend/src/graph3d/spec.ts`
- `frontend/src/graph3d/threeScene.ts`
- `frontend/src/graph3d/validationMath.ts`
- `frontend/src/store/graphs.test.ts`
- `frontend/src/store/graphs.ts`
- `frontend/src/store/useLessonSync.ts`

## Remaining limits and verdict

Topology and representation are bounded. Interval dependency can conservatively omit cells where continuity cannot be established. Arbitrarily narrow regions, isolated solutions and features beyond Float32 spatial precision can be unresolved. Plane validity uses structural affinity, so nonlinear syntax with an algebraically cancelling term may need rewriting. Picks and sampled contours remain numerical approximations. Room-wide GPU capacity, accessibility beyond the existing controls, 3D annotation lifecycle and unrelated PDF layout defects remain outside this batch.

**PASS for M8.C2.2.** All six jobs passed on the implementation SHA, including both real database modes and the fresh PostgreSQL Compose startup. Hosted counts match the local runs. [Implementation GitHub Actions run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47677784697).
