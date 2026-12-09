# M8.U5.2 — Interactive 3D calculus regions, volumes and surfaces — closure report

Date: 2026-12-09. Branch: `experimental`. Base: `55b8a1e` (M8.U5.1 + fixes).
Protocol: M8.U. M8.C3.1/M8.C3.2 annotation storage, authority, acknowledged history and
projection work is untouched: no file under annotation storage/authority/history paths was
modified in this batch.

## What shipped

Typed, backward-compatible **scene constructions**: mathematical objects added to a 3D scene
that reference existing scene objects by stable id and carry their own parameters. They are
kept strictly separate from freehand annotations (annotations remain an independent scene
field; constructions never mix with them).

## 1. Architecture / contract

- `frontend/src/graph3d/constructions.ts` — the typed union `SceneConstruction` with kinds:
  - `volume-under` — surface id, x/y bounds, reference plane `z = c`.
  - `volume-between` — two surface ids over a common rectangular domain.
  - `surface-patch` — highlighted bounded patch of one surface.
  - `revolution` — source curve id, axis `x`|`y`, interval `{min,max}`.
  - `tangent-plane` — surface id, point `(x0,y0)`.
  - `parametric-surface` — documented supported family (explicit `z=f(x,y)` height fields,
    revolution surfaces). No arbitrary implicit surfaces, no Boolean solid algebra, no
    symbolic multivariable engine — see Scope boundary below.
- Stable ids: every construction has an id generated at creation; geometry and readouts are
  keyed by it, so edits target the same object across re-renders and sync.
- Validation: client (`validateSceneConstruction` in `constructions.ts`, hooked into
  `spec.ts` scene validation) and backend (`backend/app/graph3d/schemas.py` — camelCase
  discriminated pydantic union `SceneConstruction`; `validate.py` checks referenced ids,
  bound sanity, interval containment, per-scene count
  `GRAPH3D_MAX_CONSTRUCTIONS_PER_SCENE = 6` in `backend/app/core/limits.py`).
  Unknown kinds are refused on both sides (`UNKNOWN_KIND` client-side; pydantic
  discriminator server-side), so a future kind cannot silently half-load.
  A scene stored before constructions existed still validates (tests on both sides).
- Safe evaluation only: constructions reuse the existing safe AST evaluator and the
  corrected sampling pipeline. No `eval`, no new expression machinery.

## 2. Capabilities

- **Volume under a surface** (`calculus3d.ts doubleIntegral`): height field over
  `[a,b]×[c,d]` to a reference plane, with side walls, distinguish **signed double
  integral** from **nonnegative geometric volume** (correct above/below the plane).
  Draggable/adjustable bounds; parameter changes rebuild the geometry and readout.
- **Volume between two surfaces**: common rectangular domain, shading only the valid
  region, handling intersection/order exchange (the integrand is `|f−g|` split by sign for
  the signed part) and undefined parts (cells where either surface is undefined are
  **excluded, not zero-filled**).
- **Cross-sections & patch highlighting**: existing mathematically corrected `x=c`, `y=c`,
  `z=c` slices kept; new selection + emphasis (non-selected slices dim to opacity 0.35 via
  `BuildOptions.emphasisSliceId`), adjustable slice values (`+`/`−`/typed), and a bounded
  highlighted patch of a surface (`surface-patch`).
- **Volumes of revolution**: source 2D curve + axis + interval; disk/washer (x-axis) and
  shell (y-axis) geometry generated as a lathe-like mesh from the actual profile samples,
  not a template. Refuses profiles that fold back along the axis or leave the z=0 plane
  (would double-count volume) and reports partial coverage when part of the profile is
  undefined.
- **Tangent planes**: least-squares 3×3 stencil with adaptive half-width
  (`constructionTangentHalfWidth = 0.15`) around the point; refuses cone tips and undefined
  points, scales the stencil at large coordinates. Partials `f_x`, `f_y` shown when the fit
  is reliable.

## 3. Numerical honesty (approximation semantics and budgets)

All integration is adaptive midpoint quadrature with a fixed budget:

| Limit (frontend `graph3d/limits.ts`, mirrored in `core/limits.py`) | Value |
|---|---|
| `constructionGrid` (max cells/side for geometry + integral) | 36 |
| `constructionIntegralStart` / `constructionIntegralPasses` | 12 / 2 (≤ 12→24→48² grid) |
| `constructionTolerance` (relative) | 1e-6 |
| `constructionRevolutionSamples` / `Theta` | 96 / 48 |
| `constructionTangentHalfWidth` | 0.15 |
| Constructions per scene (backend) | 6 |

- Statuses, in readouts and captions: `ordinary` (settled within tolerance),
  `partial` (some cells/segments undefined — integral reports coverage, geometry skips
  them), `undefined`, `divergent` (value ≥ ~doubles each refinement pass to 1e9 magnitude —
  reported, never drawn as a filled solid), `unsupported` (e.g. folding revolution
  profile), `unresolved` (budget exhausted; the readout says so explicitly, e.g. "did not
  settle by 2304 cells").
- Undefined cells never contribute as zero; they shrink the covered area and are flagged.
- Revolution: trapezoid over the profile with `REVOLUTION_TOLERANCE = 5e-6`; refuses
  overlap instead of counting it twice.

## 4. Required cases → pinning tests

| Required case | Pinned by |
|---|---|
| Volume under z=1 over unit square = 1 | `calculus3d.test.ts` "measures the unit box…"; `buildScene.test.ts` "measures volume under z=1 over the unit square as 1" |
| ∫∫(x+y) over unit square = 1 | `calculus3d.test.ts` "integrates z=x+y over the unit square to 1…" |
| Region between z=2 and z=1 over unit square = 1 | `buildScene.test.ts` "measures the region between z=2 and z=1 over the unit square as 1" |
| Revolution of y=x, 0≤x≤1 about x-axis ≈ π/3 | `calculus3d.test.ts` "gives pi/3 for y=x over [0,1] about the x-axis"; `buildScene.test.ts` "sweeps y=x…into a solid of volume pi/3" |
| Tangent plane to z=x²+y² at (1,1) | `calculus3d.test.ts` "fits z = x²+y² at (1,1) with slopes 2 and 2"; `buildScene.test.ts` "reports the tangent plane and partial derivatives…" |
| Singular / partially undefined surfaces | `calculus3d.test.ts` "reports partial coverage…", "marks a fully undefined field…", "refuses an unbounded integrand…"; revolution "reports partial coverage…" |
| Non-intersecting cross-sections | `buildScene.test.ts` "keeps a non-intersecting cross-section empty without disturbing constructions" |
| Parameter changes & source deletion | `buildScene.test.ts` slice tests ("follows a parameter change…"), "reports a construction whose source object was deleted…"; cascade filter in `ClassroomPage.handleSaveScene3D` |

Backend mirror tests: `backend/tests/test_scene3d_specs.py::TestConstructions` (9 tests:
well-formed acceptance, missing source, wrong-kind source, decreasing bounds,
between needing two surfaces, revolution interval containment, unknown kind, count cap,
pre-constructions scene).

## 5. Integration surfaces

- **Editor & UI**: `SceneMathTools.tsx` panel inside the 3D card (`Graph3DCard.tsx`):
  add/remove each construction kind, per-kind parameter fields, live readout with status
  tone (`ok`/`warn`/`error`), and the slice selection/value controls. Preview vs commit:
  panel edits preview locally; commit bumps the scene revision and goes through the normal
  save path.
- **Persistence**: constructions ride the existing scene-spec save path (same endpoint,
  same validation, same revision/conflict handling as the rest of the scene).
- **Collaboration**: `sendGraphUpdate` carries the scene spec including constructions;
  concurrent edits resolve through the existing acknowledged-history machinery (unchanged).
- **PDF export**: `scene3dRaster.ts` prints each visible construction with its approximate
  value and semantics into the printed caption (cached by spec revision; hidden
  constructions are skipped; NaN never printed).
- **Preserved**: camera interaction, coordinate inspection, annotations and mathematical
  restrictions are untouched.

## 6. Verification (real results, this run)

- Backend: `.venv/bin/python -m pytest -q` → **1209 passed, 18 skipped** (61 s).
- Frontend: `npx vitest run` → **66 files, 1566/1566 passed**; `npx tsc -b` exit 0;
  `npm run build` built in ~1.0 s (pre-existing >500 kB chunk warning only); `npx oxlint`
  0 errors, 3 pre-existing warnings.
- Browser (headless, 1280 px, real preview): sign in → open classroom MATH-4056 → `+ 3D`
  → add surface `z = x^2 + y^2` → **Math tools** → **Volume under surface** → panel shows
  the live readout `∫∫(f − 0) dA ≈ 42.648 · geometric volume ≈ 42.648` with the explicit
  budget note ("did not settle by 2304 cells") — the construction flow works end-to-end in
  the UI.
- Unit-covered only (not driven as a browser gesture): dragging bounds, slice `+`/`−`
  commits; PDF file bytes (caption content is unit-tested; the PDF pipeline itself was
  verified in M8.C4 and is unchanged).

## 7. Scope boundary honoured

No arbitrary implicit surfaces, no solid Boolean algebra, no symbolic multivariable
calculus engine. Supported families are documented above and enforced by validation
(unknown kinds refused on both client and server).
