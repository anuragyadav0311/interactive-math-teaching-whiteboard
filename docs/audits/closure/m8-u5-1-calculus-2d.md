# M8.U5.1 — Interactive 2D calculus and mathematical region visualization

**Starting commit** `4509d5e4dfa9d9aff46e599743d6a170ede6f7f0` on `experimental`.

This milestone adds mathematical constructions to the 2D graph specification. The
annotation storage, the authority model (server-verified write and highlight
permission), the acknowledged annotation history from M8.C3.1 and the mathematical
projection from M8.C3.2 are untouched: no annotation schema, wire format, sequence,
lease or projection code was modified. Constructions are a different object from a
freehand mark and are stored, validated and broadcast on the graph path.

## Audit findings and reproduction

| Finding | Starting evidence | Implemented behaviour |
| --- | --- | --- |
| Calculus had to be approximated by hand | A graph could only carry sampled curves and parameters; demonstrating an integral meant drawing a filled shape next to the plot, with no number attached | Seven typed construction kinds (`integral`, `area-between`, `inequality`, `tangent`, `derivative`, `riemann`, `intersections`) live under `definition.constructions` and reference curves by id |
| Regions had no numerical meaning or certainty | Nothing distinguished "shaded" from "computed", so a divergent or undefined region would have looked like an ordinary one | Every construction carries a status (`ordinary`, `divergent`, `undefined`, `unresolved`, `improper`). Shading and on-plot value labels are drawn **only** for `ordinary`; otherwise the readout explains why and nothing is shaded |
| A drawing toolbar is not an annotation model | The shared toolbar from M8.U4 routes gestures; an integral is not a gesture | Constructions are never inferred from strokes. A compact **Math tools** panel on the selected graph creates, edits, hides and deletes them; freehand marks stay in the annotation history |

## Implementation and compatibility

- **Engine** (`frontend/src/graph/calculus.ts`, pure, no evaluation of untrusted
  input beyond the existing AST): `planInterval` proves an interval enclosure and
  bisects it into cells, classifying a domain edge separately from a pole;
  `integrate` runs adaptive Simpson per cell and returns signed and geometric
  results together; `findRoots`/`intersections` bisect sign changes; `differentiateAst`
  produces a derivative over the supported grammar and returns `null` for `abs`,
  `floor`, `ceil` and variable-to-variable powers; `derivativeAt` also checks
  one-sided slopes so a cusp (or a corner) is `none`, never an ordinary tangent;
  `riemannSum` returns the sum **and** the integral it approximates.
- **Documented budgets and tolerances** — `CALCULUS_LIMITS`: evaluation budget
  20 000, tolerance 1e-9, 512 root cells, at most 200 Riemann rectangles and at most
  12 constructions per graph. Cancellation is detected and reported ("signed ≈ 0 ·
  area ≈ 1"), so a signed result never hides a large geometric area.
- **Statuses are honest.** `1/x` on `[-1, 1]` is `divergent`; `sqrt(x)` on `[-1, 1]`
  is `undefined`; a non-converging cell is `unresolved`; `1/sqrt(x)` on `(0, 1]` is
  `improper` and not evaluated. Intersections are always "resolved numerically,
  completeness unproven" — a finite search is never presented as a proof.
- **Model** (`frontend/src/graph/constructions.ts`): construction colours, labels,
  `createConstruction`, `withoutCurve` (cascades when a referenced curve is
  deleted), `replaceCurveReferences`, `validateConstructions` (duplicate ids,
  reference integrity, bound ordering, Riemann count, construction count) and
  `buildConstructionOverlay`, which turns a spec into polygons, segments, dots,
  labels and one readout per visible construction. `validateGraphSpec` calls it, so
  the same rules guard the editor and the imported file.
- **UI** (`GraphMathTools.tsx`, `GraphCard.tsx`): a **Math** button opens the panel;
  each construction lists a readout with its tone (ok / warn / error) and Hide/Delete;
  the per-kind editor edits curve, bounds, relation, point or count; draggable
  bounds handles on the plot preview locally and commit on release. Constructions
  recompute on every render from the current curves and parameters, so changing a
  curve updates them without a save.
- **Persistence**: `handleCommitGraphConstructions` writes through the same path as
  a curve edit — `sendGraphUpdate` for the live room and a graph-unit history entry
  ("edit math construction") so Undo covers add, edit, hide and delete. The lesson
  autosave picks the change up because `graphSignature` now includes the
  constructions (see the regression note below).
- **PDF**: `graphRaster.ts` draws regions under the curves, the dots and the labels
  into the same SVG the export rasterizes, plus a construction strip (up to four
  lines, each `describeConstruction(...) — readout`) and shrinks the plot to make
  room for it, so the shaded area and its bounds are on the printed page.
- **Backend** (`backend/app/graphs/schemas.py`, `validate.py`, `core/limits.py`): the
  seven kinds are typed models (discriminated union, `from` aliased), `dump_spec`
  round-trips them by alias and drops empty lists, and `_validate_constructions`
  enforces the same kind list, id uniqueness, reference integrity, ordered finite
  bounds and budgets (`GRAPH_MAX_CONSTRUCTIONS = 12`, `GRAPH_MAX_RIEMANN_COUNT = 200`).
  No database migration; no dependency added; nothing new is evaluated on the server.

## Regression notes

Two defects were found and fixed during verification, each pinned by a test:

1. **A construction change did not mark the lesson dirty.** `graphSignature` in
   `frontend/src/store/graphs.ts` built its key from curves, parameters, domain,
   view and placement, so adding, editing or hiding a construction left the pill on
   *Saved* and the autosave never ran; the change vanished on reload. Constructions
   are now part of the signature. Pinned by *registers a mathematical construction
   so the lesson autosaves it* in `frontend/src/store/graphs.test.ts`.
2. **Inequalities read `y ≤ y = x^2`.** Curve labels already carry the `y =` prefix.
   `expressionName` strips it so the label is `y ≤ x^2`, matching the plot. Pinned by
   *labels the inequality with the bare expression* in `frontend/src/graph/spec.test.ts`.

## Verification

Browser pass (`mcp__mlai__browser`) against a local API on a throwaway SQLite
database, signed in as the room host. The classroom loaded at 390 × 844,
768 × 1024 and 1440 × 900 with **no horizontal overflow, no clipped text and no page
errors** (the two console entries are Excalidraw's `unload` permissions-policy
notice, pre-existing). The panel rendered every kind and these readouts:

| Construction | Readout as rendered |
| --- | --- |
| Definite integral, `x²` on `[0, 2]` | `Signed ≈ 2.66667 of y = x^2` · `Geometric area ≈ 2.66667 · 13 evaluations · tolerance 1e-9` |
| Intersections, `x` and `x²` | `2 intersections of y = x and y = x^2: (0, 0), (1, 1)` · `Resolved numerically. Completeness is unproven…` |
| Tangent, `x²` at `x = 2` | `Slope ≈ 4 at x = 2 on y = x^2` |
| Riemann sum, `x²` on `[0, 2]`, n = 8 midpoint | `Σ ≈ 2.65625 (n = 8, midpoint) of y = x^2` · `Definite integral ≈ 2.66667 — the sum is an approximation to it, not equal to it.` |
| Area between `x` and `x²` on `[0, 1]` | `Area ≈ 0.166667 between y = x and y = x^2` · `2 resolved crossings · completeness unproven` |
| Inequality `y ≤ x²` | `y ≤ x^2 on [-0.75, 1.75]` · `Half-plane shading of the supported family; no multivariable inequalities.` |

Persisted geometry: five constructions saved through the lesson endpoint, then an
inequality **added from the menu** — the pill went to *Unsaved changes*, the save
completed, and after a page reload and an API process restart the lesson returned
revision 6 with seven constructions, including the two client-minted ids. The
constructions are rows in the same lesson table as before; no migration was needed
and the developer database was not touched (a throwaway file database was used).

| Gate | Command and result |
| --- | --- |
| Frontend unit tests | From `frontend`, `npx vitest run` — **65 files passed, 1517 tests passed** (baseline 1487) |
| Type check | From `frontend`, `npx tsc -b` — clean |
| Lint | From `frontend`, `npx oxlint` — **0 errors**, 3 pre-existing hooks/ref warnings in `ClassroomPage` |
| Production build | From `frontend`, `npm run build` — built in 831 ms |
| Backend | From `backend`, `.venv/bin/python -m pytest -q` — **1200 passed, 18 skipped** |

Required regressions, each an executable test:

| Regression | Test location | Result |
| --- | --- | --- |
| ∫x² dx on `[0, 2]` ≈ 8/3 | `numericalAudit.test.ts`, `spec.test.ts` | 2.66667 |
| ∫x dx on `[-1, 1]` signed 0, area 1 | `numericalAudit.test.ts` | signed 0 · area 1 |
| Area between `x` and `x²` on `[0, 1]` ≈ 1/6 | `numericalAudit.test.ts` | 0.166667 |
| Derivative of `x²` at 2 ≈ 4 | `numericalAudit.test.ts` | 4 |
| `abs(x)` at 0 has no ordinary derivative | `numericalAudit.test.ts`, `spec.test.ts` | `none` / "No ordinary derivative" |
| Intersections of `x` and `x²` at 0 and 1 | `numericalAudit.test.ts` | (0, 0), (1, 1) |
| `1/x` on `[-1, 1]` has no ordinary finite integral | `numericalAudit.test.ts`, `spec.test.ts`, `exportGraph.test.ts` | `divergent`, nothing shaded |
| Restricted and partially undefined functions | `numericalAudit.test.ts` | `undefined`, never partial |
| Riemann sums converge on a known integral | `numericalAudit.test.ts` | error < 1e-4 at n = 200 |

New coverage was appended to four existing suites rather than added as new files:
`src/graph/numericalAudit.test.ts` (now 33 tests) holds the calculus regressions,
`src/graph/spec.test.ts` (31) the construction model, validation, overlay geometry and
labelling, `src/store/graphs.test.ts` (19) the autosave signature and
`src/services/exportGraph.test.ts` (29) the PDF region, divergent refusal, signed vs
geometric split and the hidden-construction case.

## Open

- The existing `e2e/*.spec.mjs` harness (including `pdf-fidelity.spec.mjs`) was not
  run in this pass; PDF output is covered by the SVG assertions above rather than by
  a rendered-file check.
- Dragging a bounds handle was exercised by the pointer handlers and their unit
  path, not by a real drag gesture in the browser.
- The browser check used a local API started with `CORS_ORIGINS` including
  `http://127.0.0.1:3000` and a throwaway SQLite database; the default config only
  allows the `localhost` origin.
- Inequality support is the documented family `y ≤ f(x)`, `y ≥ f(x)` and the band
  between two supported curves. Arbitrary multivariable inequalities are out of
  scope and the UI says so.
