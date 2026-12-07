# M8.C4 — Complete PDF export and guarantee durable lesson fidelity

**Starting commit** `30375b0` on `experimental`, the M8.C3.2 closure. A fetch confirmed the checkout and the remote matched before any work began.

**Implementation commits** `d66cac1`, `4b19ff8`, `cc50b38`, `56f7277`, `fa980be`. The first three arrived from an earlier session with the work finished but uncommitted; every gate in this report was re-run against the committed tree rather than taken on trust. `56f7277` is a defect this closure found and fixed (see the last row of the first table). The report commit's own hash is in the delivery message, because a file cannot contain the commit that adds it.

## Audit findings and reproduction

Each row was reproduced against the starting tree before it was changed, using the audit's own fixture (`docs/audits/m8-pdf-fixture.mjs`) and a rendered page.

| Finding | Starting evidence | Implemented behavior |
| --- | --- | --- |
| **P1-09** — durable 2D annotations absent from the PDF | `LessonExportInput` had no annotation field and `grep annotation services/exportLesson.ts` returned nothing, so no wiring fix could be local | The input carries `graphAnnotations`; data-space marks are drawn inside the same plot clip as the curves, through the same `toLocal` transform the live card uses. Board page 1 measures **1 600** magenta pixels of pen, arrow, rectangle, ellipse and two-line text |
| Durable 3D annotations absent from the PDF | M8.C3.2 closed the lifecycle and left PDF integration to this batch; the exporter had no 3D mark path | `compositeScenes3D` projects view marks through the renderer's own projector at the export viewport, and surface marks by re-evaluating the height field with the export camera. Board page 2 measures **161** surface-mark pixels; the current-view page shows both spaces at once (**427** view, **307** surface) |
| **P2-04** — an orthographic scene captioned "perspective" | The caption read `spec.definition.camera` while the raster used the caller's camera; the audit's fixture sets the spec to perspective and the view to orthographic | One resolved camera per scene feeds the raster, the caption, the named-view description and surface projection. The audit's fixture now prints **"Orthographic · custom view"** over an orthographic picture, and a second scene in the same export prints **"Perspective · custom view"** over a perspective one |
| Captions colliding with each other and with equations | Captions were painted after pagination, at the card's bottom edge, with no reserved space | `planExportContent` reserves every caption block against all other content before pagination. In the fixture a caption that would have started on an equation is pushed clear, leaving the equation legible above it |
| **P3-08** — page count ignored captions and annotations | The estimator summed elements, equations and graph cards only | Estimator and renderer call the same `planExportContent`, so the page count offered to the teacher cannot disagree with the pages produced. Measured: estimate **3**, `pdfinfo` **3**, produced **3** |
| **P3-03** — dead `if (sceneResult.drawn.length > 0) { }` | An empty statement left from an earlier pass | Removed with the caption pass it guarded |
| **P2-15** — no real multi-page export inspected | The only browser check asserted `%PDF-` and `size > 5000`; the `board`, `view` and `pages` exports were byte-identical | Three scopes are exported and rasterised, and a selected page is compared to the matching page of the full export pixel for pixel |
| **Found here:** equations printed *under* graphs, then duplicated into clear space | The pipeline drew equations before graphs. The board does the opposite — `EquationBoardLayer` is a later sibling of `GraphBoardLayer` and carries the higher z-index — so every overlapping card vanished under a graph and was reprinted somewhere the class never saw it | Equations are painted after the graphs, in the board's own order, and the duplicate mechanism is gone. The overlapping card is printed where the board put it; the live-snapshot and skip warnings are unchanged |

## Export data contract

The input now carries everything authoritative about the lesson: board elements, referenced files, equations, 2D graph specs, 3D scene specs, durable 2D marks, durable 3D marks, effective cameras, cross-sections (inside each scene's definition) and the stacking index. `sceneViewportAspects` carries the shape each live card is drawn at.

`snapshotLessonExport` deep-clones the input before the first image or font await, and keeps only the two `appState` fields the export reads. The browser check asserts the input is byte-identical after export (`immutable: true` in the evidence record), so an export cannot mutate the lesson or its revision.

Unsaved state is never presented as the saved lesson. `ClassroomPage` passes `liveBoard: true`, and the page then prints `Live board snapshot (may include unsaved changes)` in its metadata line — asserted by a check that also proves a durable export does *not* carry it.

Temporary laser and highlighter signals are excluded by construction: only the durable annotation collection is passed, and the relay never persists.

## Annotations

- **2D** marks are stored in graph-data coordinates and re-projected with `toLocal` against the spec's view and plot, then drawn inside `clip-path` of the plot, so a stroke that leaves the axes is cut exactly as the card cuts it. Pen, line, arrow, rectangle, ellipse and text all use the shared `annotationSvg`, so colour, width, line caps and multi-line text match the card.
- **3D** view marks are normalized to `[0, 1]` and scaled to the export viewport — they are never reinterpreted as surface marks. Surface marks keep `(u, v)` parameters on a named height field, are re-evaluated per object, and are clipped to the viewport and drawn above occluders, which is the documented behaviour of the live layer.
- A mark that cannot be projected — a deleted surface, an undefined height, a stroke that crosses a gap — is counted in `annotationsUnavailable` and reported to the teacher, never silently dropped.

## Camera and cross-section fidelity

`compositeScenes3D` resolves one camera per scene and hands that same object to `renderer.setCamera`, to `sceneSupplement` (which produces the caption's projection and named-view text) and to the surface projector. An orthographic export cannot be labelled perspective because there is no second source for the label.

Cross-sections are printed as panels, not as a sentence. Each visible slice gets a plot drawn from `sliceToPlane` and `sliceBounds` — the same functions the live `CrossSectionPanel` calls — and carries the live panel's own distinction: `expression samples` for an exact section, `approximate grid contour` for a marching-squares one. The caption above them lists object definitions, parameter values, the mathematical range and each slice.

## Layout, layering and pagination

One plan decides geometry: element bounds, measured equation cards (rotation-aware, using the rotated rectangle's true extent), graph cards, and a reserved block for every 3D caption with its section panels. `reserve` walks a candidate caption down past every occupied rectangle with a 12-unit gap, so a caption cannot land on an equation, a graph or another caption.

Graphs are painted in `placement.zIndex` order, 2D and 3D interleaved, which is how the board stacks them; equations follow, above both. Composition happens on one whole-board raster *before* pagination, so content crossing a page boundary is cut at the same seam as everything else instead of being duplicated or reflowed per page.

The fixture covers negative board coordinates, a large card and a small one, rotated elements, two graphs, three equations, a deliberately long legend label (truncated with an ellipsis), multi-line annotation text, content across a page seam, and the board/current-view/page-range scopes. A limit that fires is reported: `nativeRasterReduced` and `reducedResolution` produce one combined warning, and `graphsSkipped`, `equationsSkipped`, `missingImages` and `annotationsUnavailable` are all surfaced.

## Export quality and resource usage

Graphs are re-derived from their specs at export scale, not upscaled from a card screenshot, so axis labels stay sharp; each card rasterises into its own bounded SVG (capped at 4096 px) rather than one scene-sized SVG, which is what lets a large board keep full scale. Native ink is rendered once by Excalidraw at the export scale and placed by its own element bounds.

Caps: 8 192 px longest edge and 40 000 000 px area per raster (`DEFAULT_MAX_RASTER_EDGE`, `DEFAULT_MAX_RASTER_AREA`), with the 3D scene additionally capped at 4096 px. Temporary canvases are zeroed in `finally` blocks, the WebGL renderer is disposed per scene, and images are data URLs so no object URL can leak. A scene or graph that fails is reported as skipped; nothing is claimed as exported that was not drawn.

## Visual PDF regression testing

`e2e/pdf-fidelity.spec.mjs` builds one lesson containing board ink, three equations, two 2D graphs, all six 2D annotation kinds, two 3D scenes, screen and surface 3D marks, two cross-sections, a live orthographic camera, a long caption and a long legend, deliberately overlapping content, and a three-page board. It exports board, current-view and page-range PDFs plus two controls for stacking, then reads the pages back with poppler as pixels and text.

Eight checks run. They assert page-count agreement across scopes, that 2D ink and rotated native shapes are painted, that both 3D spaces survive, that the selected page equals the matching page of the full export, that a live export says so and a durable one does not, and that the input was not mutated.

The stacking check is the one that needed proving rather than asserting. With equations drawn after graphs, the equation's ink measures **851 px** under a graph card and **3 774 px** with nothing over it. Reverting the order — the exact defect — takes the overlapped figure to **0 px**, because an opaque graph card erases it. The check fails on the defect and passes on the fix; that mutation was run and reverted before this report.

Evidence lives in two places by the repository's own rule. `.gitignore` forbids committing captured images (`docs/evidence/`), so the rendered pages stay local and `node docs/audits/m8-c4-evidence.mjs` regenerates them from the same fixture the suite asserts against — imported, not copied. The measurements the report quotes are committed at `docs/audits/closure/m8-c4-evidence.json`.

## Verification

| Gate | Command and result |
| --- | --- |
| Frontend unit | `npx vitest run` returned **1 482 passed** across 65 files |
| Type checking | `npx tsc -b` returned 0 errors |
| Lint | `npx oxlint` returned **0 errors, 1 warning** — the pre-existing `wsClientRef` immutability note in `ClassroomPage.tsx` |
| Production build | `npm run build` passed; the existing bundle-size warnings remain |
| Browser | `node e2e/run.mjs` against disposable services returned **146/146**, including all eight PDF checks |
| Backend SQLite | CI `python -m pytest --db-engine=sqlite` returned **1 083 passed, 3 skipped** (PostgreSQL-specific), 6 warnings |
| Backend PostgreSQL 16 | CI returned **1 086 passed**, 6 warnings |
| Docker Compose | CI's fresh PostgreSQL 16 startup job passed |
| Mutation control | Reverting the stacking fix drove the overlapping equation's ink to **0 px** and failed two checks; restored, both pass |

No backend file changed in this batch; the database suites are reported because the brief requires them green, and CI ran them on the same tree.

## Commits and files

- `d66cac1` `feat(export): print annotations, cross-sections and scaled scenes`
- `4b19ff8` `feat(ui): export the live board and explain what changed`
- `cc50b38` `test(e2e): compare exported PDF pages against the board itself`
- `56f7277` `fix(export): print equations above graphs, as the board does`
- `fa980be` `test(export): prove equation stacking and live-snapshot labelling`
- `docs(export): record M8.C4 rendered-PDF evidence and closure`

- `.github/workflows/ci.yml`
- `docs/audits/closure/m8-c4-evidence.json`
- `docs/audits/closure/m8-c4-export-fidelity.md`
- `docs/audits/m8-c4-evidence.mjs`
- `e2e/pdf-fidelity.spec.mjs`
- `e2e/run.mjs`
- `frontend/src/components/Classroom/ExportLessonButton.tsx`
- `frontend/src/components/Classroom/exportWorkflow.test.ts`
- `frontend/src/graph3d/threeScene.ts`
- `frontend/src/pages/ClassroomPage.tsx`
- `frontend/src/services/annotationRaster.ts`
- `frontend/src/services/equationRaster.ts`
- `frontend/src/services/exportContent.ts`
- `frontend/src/services/exportGraph.test.ts`
- `frontend/src/services/exportLesson.ts`
- `frontend/src/services/graphRaster.ts`
- `frontend/src/services/scene3dRaster.test.ts`
- `frontend/src/services/scene3dRaster.ts`
