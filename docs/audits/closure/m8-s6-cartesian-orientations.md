# M8.S6 — Native Cartesian function orientations

Scope is S6, based on S5 commit `c09178615537ed1a92f199533d462e9af8b0802c`. S5 hosted CI run [50517744609](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50517744609) passed all six jobs. This report concerns the 2D Cartesian contract, math, editor and surrounding graph paths.

## 1. Model and compatibility

The optional `GraphCurve.independentVariable` accepts `x` or `y`, defaulting to `x`. A graph may combine both orientations within the existing six-curve limit. The definition-level `independentVariable: "x"` remains the historical schema constant. Schema version 1 is extended additively, with explicit `y` persisted through the existing JSON graph revisions and the default `x` omitted from canonical server payloads. No database schema migration is needed. Existing ids, parameters, style, placements, annotations and legacy y=f(x) data retain their meaning. Clients editing sideways curves need the S6-compatible graph model.

The frontend and backend validators pass the selected variable to the established restricted parser. Undeclared symbols and invalid orientations are refused, parameter and expression complexity limits are retained, and a legacy x-oriented graph may still use a declared parameter named `y`. A graph with any y-oriented curve reserves `y` to avoid ambiguity. The expression query accepts the optional independent-variable field. The editor's orientation selector preserves user expression text and shows inline errors until the user corrects the variable or explicitly chooses a template.

## 2. Rendering and probing

Sampling uses the visible interval and pixel dimensions of the independent axis. The scalar numerical sampler evaluates the existing AST, preserving domain and discontinuity safeguards, then emits the actual (x,y) points. Fit, clipping, scene generation, live legend and PDF share Cartesian geometry. A restriction is an independent-axis interval. The point inspector tests actual rendered segments and pins by curve id, independent coordinate and variable; it resolves the dependent coordinate after changes and reports unavailable points outside the view, restriction or resolved geometry.

The analytical fixture `backend/tests/fixtures/cartesian-orientations.json` is consumed by both languages. It includes x=3, x=y, x=2y+3, x=y², x=sin(y), x=1/y (including its undefined point), parameters and legacy y=x². Independent-axis restrictions, mixed plots, discontinuity runs, pinned coordinates, empty-space refusal and orientated PDF geometry are separately asserted.

## 3. Mathematical constructions

For x=f(y), the integral and Riemann sum measure signed horizontal area relative to the y-axis. Bounds and handle direction follow y, with `dy` in the integral label. The tangent and secant distinguish dx/dy and Δx/Δy, while y=f(x) uses dy/dx and Δy/Δx. A zero dx/dy gives a vertical line and a zero dy/dx gives a horizontal line. Undefined, one-sided and numerically unresolved derivatives retain the existing diagnostic rather than inventing a finite tangent. Derivative curves, inequality regions, same-orientation area between curves and their coordinate transformations are computed by the original scalar kernels.

Mixed intersections solve the composition residual in the first curve's independent coordinate, respecting both restrictions and emitting actual Cartesian coordinates in either curve order. The finite search does not establish completeness; coincident or numerically unresolved overlap has no asserted discrete intersection list. Unlike-orientation area-between and between-inequality regions are disabled explicitly; an existing incompatible construction is retained with a warning and no shaded region so it can be corrected or removed. Arbitrary implicit, polar and general parametric 2D graphing remain outside S6.

## 4. Collaboration, persistence and acceptance evidence

`e2e/s6-cartesian-orientations.mjs` starts an isolated stack, runs real Chromium and WebKit input with separate host and admitted writer contexts, and captures screenshots. In each browser it:

- Creates a vertical line and horizontal line on shared axes; switching orientation retains an invalid draft and reports the affected input until corrected.
- Physically picks both curves and tests blank space at 50%, 100% and 200% board zoom.
- Edits the sideways curve as the writer, sees the actual parabola on the host, checks the saved spec and duplicates it, restarts the backend and picks the recovered curve.
- Reorders and hides the sideways row, deletes it and uses the graph-specific undo operations to restore it; changes a parameter through the inspector and picks the changed geometry on both clients before reload; verifies a restriction excludes a point.
- Checks that mixed-orientation area-between is disabled and intersections are available. Creates an actual horizontal integral over y ∈ [0,1] of x=5y², verifies approximately 1.66667, and downloads a valid mixed-orientation PDF in each browser.

The concurrent two-socket revision test checks that a stale writer receives `STALE_GRAPH` with the winning sideways definition and cannot replace it. Unit PDF coverage checks vertical path geometry, restriction, the horizontal integral and `dy` label. Both actual downloaded PDFs were rasterized using `pdftoppm -f 1 -singlefile -r 100 -png` and visually inspected: the restricted sideways parabola, horizontal line, shaded region, parameter value, equation legend and `dy` readout match the live construction. Raster files are `scratch/{chromium,webkit}-cartesian-print.png`. Existing graph annotation coordinates are actual Cartesian data coordinates; they remain independent of curve orientation. The broader graph and 3D test suites exercise compatibility, existing note/ink attachments, undo and export.

Evidence is generated from the actual browser at `docs/evidence/m8-s6/{chromium,webkit}-cartesian-{50,100,200}.png`. Raw logs and downloaded PDFs are local under the ignored `docs/evidence/m8-s6/scratch/` directory. PDFs from the final directed run are 76,894 bytes (Chromium) and 119,289 bytes (WebKit).

## 5. Verification

The local browser acceptance and full CI-equivalent suites are recorded below. Commands run with scratch data under `docs/evidence/m8-s6/scratch/` on T7. The full preview-mode attempt reached existing policy tests then aborted on a development-only `/@id/@excalidraw/excalidraw` import; the ordinary CI browser harness runs against the Vite development server. The failure is retained in `browser-full.log` and the correct-mode result is recorded separately.

| Command | Result |
| --- | --- |
| `cd frontend && npm test -- --reporter=dot` | PASS — 71 files, 1,799 tests |
| `cd frontend && npm run lint && npm run build` | PASS |
| `cd frontend && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts --reporter=dot` | PASS — 6 files, 55 tests |
| `node docs/audits/m8-math-regressions.mjs` | PASS |
| `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | PASS |
| `backend/.venv/bin/python -m pytest -q --db-engine=sqlite` | PASS — 1,298 passed, 18 skipped |
| `backend/.venv/bin/python -m pytest -q --db-engine=postgresql` (disposable PostgreSQL 16 / UTF-8) | PASS — 1,316 tests |
| `node e2e/s6-cartesian-orientations.mjs` | PASS — 12 directed groups across Chromium and WebKit, trace `browser-s6-verified.log` |
| `node e2e/run.mjs` | PASS — 406/406 browser checks, normal CI dev mode |
| Fresh Docker Compose job | Hosted CI gate, local Docker daemon unavailable |
| Hosted `CI` workflow | Tracked by the workflow run for this commit; local validation precedes the first push. |

The user-facing current feature inventory is updated in `README.md`, the schema reference is updated in `docs/m7-1-graph-contract-design.md`, and the math and compatibility contract is updated in `docs/graphs.md`.
