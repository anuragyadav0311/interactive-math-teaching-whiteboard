# ADR-008 — 3D graph renderer

**Status:** accepted, integrated (M8.4) and **complete through M8.8** — exported, accessible, and covered by the browser suite. Decided on M8.1 evidence, confirmed by the M8.2 prototype, shipped behind one adapter.
**Date:** 2026-12-05.
**Supersedes:** ADR-005's 3D line — *"Prototype Plotly.js for standard 3D surfaces;
use Three.js only where custom 3D geometry/interaction is required"* — for the 3D
graph case. ADR-007 already superseded ADR-005 for the 2D case.
**Scope:** the 3D graph renderer for Milestone 8. Nothing here changes the 2D
renderer, the 2D contract, or the production dependency tree.

---

## Context

M8.1 fixed the data contract and the geometry boundary before any renderer was
chosen, which is the same ordering that made ADR-007 cheap:

- The canonical object is a `Graph3DSpec v1` — expressions, parameters, domains,
  resolutions, camera, placement. No triangles, no pixels.
- **Geometry belongs to us.** `geometry3d.ts` turns expressions into positions and
  indices; holes and poles are decided by our rules, not by a library's sampler.
- The renderer therefore receives **triangles**, never an expression. It is a
  drawing dependency.
- Picking must return a mathematical coordinate from the *rendered* mesh, so the
  renderer has to expose its geometry for raycasting.
- The app ships a strict CSP with no `unsafe-eval`, and `security/csp.ts` asserts
  the bundle contains no `eval(` or `new Function`.
- Teacher PDF export exists and must keep working.
- The classroom entry chunk is already **780 KB gzip** (measured from `frontend/dist`).

ADR-005 named **Plotly** for 3D and **Three.js** for custom geometry. The brief for
M8.1 named **Three.js directly** and **MathBox**. This ADR evaluates all three,
because silently dropping the standing recommendation would be worse than
overturning it.

---

## Decision

**Use Three.js directly, at a current version, lazy-loaded with the 3D card.**

- Renderer: `three@0.187.0` at implementation time (current minor, MIT). The
  prototype runs on `0.162.0` only because MathBox cannot build on anything newer;
  see below.
- Integration: one imperative adapter class per card
  (`Graph3DCanvas` mount → build → dispose), no `react-three-fiber`.
- Geometry, axes, grid, ticks, picking and camera policy: **ours**, as prototyped in
  `prototypes/graph3d-eval/`.
- `frontend/package.json` is **not** modified by M8.1 or M8.2. The dependency lands
  when the adapter is integrated.

---

## Why

Five measured facts, and one axis that turned out not to discriminate.

1. **MathBox does not build against a current Three.js.** `threestrap` imports
   `WebGL1Renderer`, which three removed in r164. Measured: present in 0.160 and
   0.162, absent in 0.164 and 0.187. Merely declaring `mathbox` beside
   `three@0.187` breaks Vite's dependency pre-bundling for code that never imports
   it. MathBox's real ceiling is r162 — 25 releases behind — so adopting it pins
   the application's Three.js, not just the graph feature.
2. **MathBox's stack is twice the size for less access.** Measured from this
   repository's own prototype build, with chunks split so the cost is attributable:
   `three` **133.74 KB gzip**; `mathbox` **91.02 KB gzip**; its dependency tree
   (`lodash`, `css-select`, …) **56.86 KB gzip**. So MathBox costs **147.88 KB on
   top of a three build — 281.62 KB in total, 2.11× three alone.**
3. **Plotly is 11× the bundle and breaks a documented invariant.** Measured:
   **1 484 KB gzip** — 1.9× the classroom entry chunk — and one `new Function` in
   the bundle (webpack's global shim). That shim is inert under our CSP: it throws
   and is caught. But it makes `csp.ts`'s "no `new Function`" sentence false, which
   is the same ground M7.2 used to reject JSXGraph.
4. **Picking is measured on one candidate, and it works.** Three.js hands us the
   `BufferGeometry` and a `Raycaster`: 300 sample rays, 70 hits, **every hit exactly
   on the surface** after re-evaluating `f` at the intersection, median **0.8 ms**
   per ray. MathBox returns **nothing**: its drawables are not `THREE.Mesh` with our
   metadata, so `Raycaster` finds no intersection at all (0/300).
5. **Neither alternative wants to own the mathematics, which is to both their
   credit.** MathBox's surface path takes a *function*; Plotly's `surface` takes a
   `z` matrix and its `mesh3d` takes vertices. So this is not a reason to reject
   them — it is a reason the decision could not be made on that axis at all, and
   had to be made on build compatibility, size, picking and CSP instead.

The decision is not "Three.js is the nicest". It is: one candidate does not build
on a current three, one costs 11× the bundle and falsifies a security assertion, and
the third is smaller, current, exposes exactly the three things the contract needs —
mesh, raycaster, canvas — and was the one I could measure end to end.

---

## Prototype evidence (M8.2)

`prototypes/graph3d-eval/` runs **one test suite against both candidates**, written
against a single `Renderer3D` interface, so neither candidate can be measured on
easier work. Both run on the same three build (0.162.0), the same parser, the same
geometry and the same overlay canvas. Seven scenes: paraboloid, `sin·cos`, saddle,
parametric helix with a point, a plane cutting a surface, a singular surface
(`1/(x·y)`), and multiple objects.

Environment: headless Chrome 158, 480×360 canvas, DPR 1, 8 cores, WebGL through
**SwiftShader** (software rasterisation). Both runs: **0 console errors, 0 page
errors**.

| Measurement | Three.js | MathBox | Note |
| --- | --- | --- | --- |
| WebGL context obtained | **2.0** | **1.0** | `threestrap/core/fallback.js` calls `canvas.getContext("webgl")` explicitly |
| Surface upload, paraboloid | **5.4 ms** | 26.1 ms | positions + indices into a buffer |
| Warm-up frames required | **none** | 91.2 ms (8 frames) | data attributes do not settle in one frame |
| First frame after upload | 25.8 ms | 0.4 ms | MathBox's figure excludes its warm-up |
| **Total to first correct frame** | **31.2 ms** | 117.7 ms | the comparable number: upload + warm-up + first frame |
| Orbit, median frame | **11.7 ms** | 22.5 ms | 1-pixel `readPixels` flush each frame |
| Orbit, p95 frame | **12.7 ms** | 25.7 ms | |
| Zoom, median frame | **11.7 ms** | 22.9 ms | |
| Resolution 192 (72 962 triangles) | **38.3 ms** | 52.5 ms | |
| Three surfaces at once (54 150 triangles) | **32.9 ms** | 61.7 ms | |
| Surface picking, 300 rays | **70 hits, 0 error** | 0 hits | MathBox reports unsupported, with a reason |
| Picking latency, median | **0.8 ms** | — | max 1.9 ms |
| Named views (top/front/side/iso) | **orthographic + perspective** | perspective only | MathBox has no orthographic path here |
| Resize, first (buffer realloc) | **312.9 ms** | 966.6 ms | |
| Resize, steady state | **3.5 ms** | 4.0 ms | |
| Export 1440×1080, PNG | **305 664 B**, 296.5 ms | 826 641 B, 242.8 ms | both re-render at scale; size differs by material and grid style |
| WebGL context loss → restore | **recovered** (43 034 ink) | **not recovered** (223 of 124 544) | |
| `dispose()` | **23.9 ms**, canvas removed | 190.3 ms, canvas removed | |

What the suite also established, and what it did not:

- **Annotation model.** Screen strokes keep their pixels while the mathematics moves
  out from under them (drift 0 px against 25.2 px of surface movement). World strokes
  store surface parameters and are re-projected every frame, moving 31.67 px with the
  surface, and re-picking at the stroke's new screen position returns the original
  parameters to within **0.00152** — the only non-tautological test in that section,
  because it goes out through the renderer and back in.
- **Export.** Capture at scale 1/2/3 is a re-render, not an upscale, and composites
  onto an A4 canvas at 150 dpi the same way `compositeGraphs` does. Both candidates
  can do it; Three.js produces a third of the bytes because its surface is flat-shaded
  against a white background rather than a shaded gradient with a dotted grid.
- **Cleanup.** Both release the canvas and the context. A leaked context is capped at
  ~16 per page, so this had to be measured rather than assumed.
- **Not measured:** real GPU performance. SwiftShader is a software rasteriser, so
  every frame figure here is a lower bound for real hardware and is **not**
  transferable. The comparison between candidates holds because both ran on the same
  rasteriser.

---

## What the prototype changed about this decision

Three corrections, recorded because the M8.1 document was wrong and a reader is
entitled to know which parts of it survived:

1. **M8.1 said MathBox "constructs without error but no frame reached the canvas".**
   That was wrong, and it was my harness at fault, not MathBox: the camera had never
   been positioned, and MathBox needs a four-step frame —
   `context.update()` → `context.render()` → `renderer.render(scene, camera)` →
   `context.post()` — plus warm-up frames before its data attributes converge.
   Corrected here and in `m8-1-renderer-comparison.md`. MathBox renders fine.
2. **M8.1's picking claim rested on one candidate.** Now it is 70/300 hits at 0.8 ms
   with zero error against 0/300, so the picking contract has a measured answer on
   both sides rather than an assumption on one.
3. **The MathBox bundle figure was stated two ways** ("146 KB on top of three" and
   "2.0×"). It is **147.88 KB on top of three; 281.62 KB total; 2.11×** — measured
   from this directory's build, which anyone can reproduce.

None of the three changes the decision. The first two make the rejection of MathBox
*fairer* (it is a capable renderer that renders) and the third sharpens a number that
was already decisive. What survives is: it does not build on a current three, it costs
2.11× the bundle, it cannot be picked, and it does not survive context loss.

---

## Integration (M8.4)

The renderer is now in the product. What that added, and what it cost:

| | Measured from `frontend/dist` after the M8.4 build |
| --- | --- |
| Entry chunk, before | 780 183 B gzip |
| Entry chunk, after | 786 302 B gzip (+6 KB: the card, the camera maths, the scene builder) |
| `three` in the entry chunk | **0 bytes** — verified by grepping the chunk for `WebGLRenderer` |
| `threeScene` chunk, lazy | **137 110 B gzip**, loaded on the first 3D card |
| `new Function` in the bundle | still **zero** |

The lazy split is not a claim, it is a build output: `threeScene-*.js` is a separate
chunk and the entry chunk contains none of it. A lesson with no 3D card downloads
nothing new.

**Where the pieces went.**

- `graph3d/camera.ts` — orbit, pan, zoom, the four presets, fit-to-range. Pure maths,
  no renderer, tested without a GPU.
- `graph3d/buildScene.ts` — a stored scene plus parameter values into positions and
  indices. Renderer-free, so it runs in a test.
- `graph3d/threeScene.ts` — **the only file that imports Three.js.** A test asserts
  that, because the moment a second file imports it the mathematics has moved into a
  drawing dependency.
- `components/Graph3D/` — the card and the imperative canvas. The card reuses
  `.graph-card`, the drag handle and the resize handle, so a 3D card moves and resizes
  through the same store path as a 2D one.

**Three decisions worth recording.**

1. **Storage: one collection, two kinds.** A `scene-3d` lives in the same `graphs`
   list as a 2D graph, dispatched by kind at every boundary. Placement, revisions,
   conflict detection, undo and the socket envelope then work without a second
   implementation. `isGraphSpec` still narrows to 2D, so every existing 2D code path
   ignores 3D rather than mishandling it. The cost of that choice showed up once:
   `graphById` narrowed to 2D and made a 3D card silently undeletable until it was
   split into a kind-agnostic lookup.
2. **The camera is per-client and local.** It is component state, not spec state.
   Writing it on every orbit frame would spam the socket and rewrite a shared scene
   that two people are looking at from different angles.
3. **It renders on demand.** There is no permanent `requestAnimationFrame` loop;
   `requestRender()` schedules exactly one frame. The browser suite asserts an idle
   card draws **≤2 frames in 700 ms**, which is what "does not block the main
   whiteboard" means in a room where Excalidraw already owns a loop.

**The editor landed in M8.5.** `Graph3DEditor` covers every object kind, the visible
range, the axes, parameters and display style, with per-field errors and a preview
that is the same component the card uses. Parameter sliders live on the card and
preview without a revision bump.

**Synchronisation landed in M8.6** — `docs/graph3d-sync.md`. The batch found one
real defect that no client-side test could have caught: the socket path validated
every graph with the **2D** validator, so a scene update was refused with
`UNSUPPORTED_GRAPH_KIND` while the sender had already applied it optimistically. The
UI looked correct; the server had rejected every 3D edit. The event path now
dispatches by kind for validation, parsing, canonicalisation and the payload ceiling.

Camera sharing was added as a host-only, unstored relay: a camera has no revision, so
it cannot conflict, and writing it into the scene would rewrite a scene two people
may be looking at from different angles.

**Viewing tools landed in M8.7** — `docs/graph3d-views.md`. Cross-sections are
computed, not drawn: `x = c` and `y = c` are exact parametric slices, and `z = c` is a
marching-squares level set that reports itself as an approximation rather than claiming
exactness. The annotation model separates screen-space marks from surface-attached
ones in the type system, so a screen stroke cannot be described as attached.

**Export landed in M8.8.** A scene is re-rendered at print resolution into the lesson
PDF — from its spec and the exporting user's own camera — with the equation, parameter
values and range printed beneath it, and each scene's context disposed before the next
one starts so a long lesson never holds more than one WebGL context.

**Still not done, and deliberately:** a pen tool wired to the annotation model (the
model itself is implemented and tested; there is no way to draw one from the UI yet),
3D annotations in the PDF, and transparency or intersection highlighting beyond what
the surface material already does.

---

## Dependencies and licences

The decision adds **one** runtime dependency. Everything else is already in the tree
or is our own code.

| Package | Version | Licence | Role |
| --- | --- | --- | --- |
| `three` | 0.187.0 (production), 0.162.0 (prototype) | **MIT** | renderer, `BufferGeometry`, `Raycaster` |
| — | — | — | nothing else is added |

For the record, the rejected alternative's tree, as installed in the prototype:

| Package | Version | Licence |
| --- | --- | --- |
| `mathbox` | 2.3.2-rc1 | MIT |
| `threestrap` | 0.5.1 | MIT |
| `shadergraph` | 2.1.3 | MIT |
| `lodash` | 4.x | MIT |
| `css-select` | 4.3.0 | **BSD-2-Clause** |

All permissive, no copyleft, no attribution stack. Licence was not a factor in the
decision; it is recorded because a future reader will ask.

---

## Known limitations

Accepted, and each one is work we own rather than a defect we inherited:

1. **We own the furniture.** Axes, grid planes, tick placement, labels, legend,
   camera policy, keyboard access. The Three.js adapter is 395 lines; the harness is
   2 918. The tick and label layout is the part most likely to need iteration, exactly
   as it was in 2D.
2. **A fixed camera does not fit the scene.** In the prototype both candidates clip a
   tall paraboloid at the top of the frame because the camera is a constant. A
   production camera must fit the visible range, which is new code and the first thing
   integration needs.
3. **We own accessibility**, and a canvas cannot be made screen-reader-spatial. The
   honest deliverable is an equivalent description plus equivalent keyboard control,
   not a spatial equivalent.
4. **WebGL lifecycle is our problem.** Context loss, disposal, and the ~16-context cap
   per page. Measured: recovery works once the clear colour is re-applied after
   `webglcontextrestored`; without that the card comes back black.
5. **Export needs a second render path** at export scale — new code in
   `graphRaster.ts`, measured at 296.5 ms for 1440×1080.
6. **A 135 KB dependency appears in the tree** where the 2D feature added zero. That
   is the real cost of 3D, and it is accepted rather than avoided.
7. **Picking is per-ray, not per-hover.** 0.8 ms per ray is fine for a click; a
   hover-tracking pick at 60 Hz with a 73 k-triangle mesh is not measured and will
   likely need `three-mesh-bvh`. Reopen condition 4.
8. **No transparency, no intersection highlighting, no lighting model beyond the
   flat material.** All deferred; see `m8-1-feature-scope.md`.

---

## Integration plan

Ordered so that each step is independently reviewable and the 2D path is never at
risk:

1. **Contract first.** `Graph3DSpec v1` types in `frontend/src/graph3d/spec.ts`, with
   the same validation discipline as `graph/spec.ts` and a versioned discriminator
   (`kind: "scene-3d"`). No renderer yet.
2. **Geometry, renderer-free.** `geometry3d.ts` — expressions to positions/indices,
   holes and poles by our rules. Tested headlessly; no Three.js import in this file.
3. **Camera and views.** Orbit/pan/zoom, the four named views, orthographic and
   perspective, reset, and fit-to-bounds (limitation 2). Pure math over the camera
   state, tested without a canvas.
4. **The adapter.** `Graph3DCanvas` — mount, build, render, dispose, context-loss
   recovery. This is the first commit that imports `three`, and it is lazy-loaded so
   a lesson without 3D pays nothing.
5. **Picking.** Ray decides whether and where; re-evaluating `f` at the hit decides
   height. The prototype's split, which is why the coordinate is exact.
6. **Annotations.** Screen strokes and world strokes, as prototyped. The laser needs
   no renderer support at all — it is our overlay.
7. **Export.** A second render path at export scale, composited into the existing PDF
   pipeline.
8. **Board placement and sync.** `scene-3d` as a card kind, with the per-client camera
   and owner-push policy from the M8.1 contract.

Steps 1–3 add no dependency and no pixels, so if the renderer decision is ever
reopened, they survive it. That is deliberate.

---

## Reopen conditions

This decision should be revisited, not defended, if any of these becomes true:

1. **MathBox ships a stable release that builds against current three**, with a
   bounded peer range, a working camera API and a WebGL 2 context. The compatibility
   failure is the whole objection; fix it and the objection is gone.
2. **We need declarative 3D scene composition** (hundreds of objects, animation,
   reactive props) badly enough that an imperative adapter is the bottleneck.
   `react-three-fiber` would then be the candidate, not MathBox.
3. **The 134 KB gzip becomes unacceptable** and a smaller, mesh-exposing renderer
   appears. The bar: under 60 KB gzip, exposes geometry, no `eval`.
4. **Picking moves to hover-tracking**, which needs a BVH and may change the
   performance calculus (`three-mesh-bvh` is the likely answer, not a new renderer).
5. **Accessibility requirements harden** to the point where a canvas is not acceptable
   at all. That would not be a renderer swap; it would be a different feature (an SVG
   projection or a text-first view).

---

## Alternatives considered

### A. MathBox 2.3.2-rc1 — rejected

*Measured, and this is the corrected version of what M8.1 recorded:*

- **It renders.** With the camera set through `box.three.camera` (the documented
  `camera: { position }` option throws — `Cannot assign to read only property
  'position'`, because threestrap assigns option keys onto `PerspectiveCamera` and
  three defines `position` as non-writable), a four-step frame sequence, and 8 warm-up
  frames, the scene appears. All seven scenarios produce non-blank frames.
- **It cannot build on a current three.** Ceiling r162; `WebGL1Renderer` removed in
  r164.
- **It costs 2.11×** — 281.62 KB gzip against 133.74 KB.
- **It gets a WebGL 1 context**, because `threestrap/core/fallback.js` asks for
  `"webgl"` explicitly. Three.js alone negotiates WebGL 2.
- **It cannot be picked.** Its drawables are not `THREE.Mesh` with our metadata, so
  `Raycaster` returns nothing for 300/300 sample rays. A picker would have to read
  MathBox's data buffers directly — that is code we would write, and it would be
  identical for any candidate.
- **It does not survive context loss** (223 ink against 124 544 after restore).
- **It has no orthographic path** in this adapter, so three of the five named views
  lose their projection.
- **It is slower to first frame** (117.7 ms against 31.2 ms) and roughly 2× per frame.

*Fairly noted:* its surface path takes a function, so it does **not** force its own
expression evaluator in 2.3.x — the one place where it beats Plotly. Its `<shader>`
layer has its own GLSL expression language, which we would not use. Its default
material is genuinely attractive, and the scene it produces is not obviously worse
than ours; it is a real renderer, not a toy.

It is a release candidate last published 2023-05-05 that cannot be built on a current
Three.js and cannot answer a ray, which is disqualifying for a feature that must
survive several more milestones and whose central interaction is "click the surface,
get the coordinate".

### B. Plotly.js 4.3.1 — rejected

*Measured:* 4 821 291 B raw / 1 484 381 B gzip; one `new Function`.

To be fair to ADR-005, Plotly is more capable here than the size suggests. It does
**not** force an evaluator (`surface` takes a `z` matrix), it **can** take a triangle
list (`mesh3d` with `vertices` + `i/j/k`), and `plotly_click` fires on 3D traces. So it
could be made to satisfy the contract.

It is rejected on three grounds, in order of weight:

1. **1.45 MB gzip is 11× Three.js** and ~2× the current classroom entry chunk, for one
   feature.
2. **It falsifies `csp.ts`.** The `new Function` is webpack's inert global shim, but
   the file's sentence — "the bundle contains no `eval(` or `new Function`" — would
   become untrue. M7.2 rejected JSXGraph on the same ground.
3. **The scene is Plotly's.** Camera, render loop, resize and export are its internals.
   Our per-client camera plus owner-push policy would have to be re-expressed through
   `relayout`, and export would be `toImage` at a scale it chooses rather than a
   re-render we control.

And one gap: I did not prototype it, so the precision of a `mesh3d` click is unknown —
which is precisely the number the picking contract turns on.

### C. react-three-fiber — not evaluated, not rejected

It is a reconciler over Three.js, not an alternative to it: same bundle plus a React
renderer. The prototype is imperative and ~400 lines, and the card has one mount point
and no reactive scene graph, so the reconciler buys nothing today. Reopen condition 2
covers the case where that changes.

### D. A native SVG 3D projection (no WebGL)

Consistent with ADR-007's spirit, and rejected for now: painter's-algorithm triangle
sorting in SVG is O(n log n) per frame with 18 k triangles, and every frame would be a
full DOM rebuild. The measured WebGL path is 11.7 ms per frame; the SVG path would not
be interactive. Worth revisiting only for a print-first/accessibility-first variant.

---

## Consequences

**Positive**

- Smallest viable payload: **133.74 KB gzip**, lazy-loaded, so a lesson without 3D
  costs nothing.
- No new CSP directive, no `eval`, no external runtime fetch — `csp.ts` needs no
  change, which no other candidate could claim.
- Direct access to the mesh makes the picking contract implementable as specified
  (measured 70/300 hits, 0 error, 0.8 ms/ray).
- Export is a canvas readback we control, at whatever scale we choose (measured
  296.5 ms at 1440×1080).
- Context loss is survivable, and the fix is four lines.
- MIT, actively maintained, no attribution stack.

**Negative / accepted costs**

- **We own the furniture**, the accessibility story, the WebGL lifecycle and the export
  path. See *Known limitations* above; every item there is work, not a hidden cost.
- **A 134 KB dependency appears in the tree** where the 2D feature added zero.

---

## Evidence

| Artefact | Location |
| --- | --- |
| Reproducible prototype (committed) | `prototypes/graph3d-eval/` — see its `README.md` |
| M8.1 probe, Three.js (raw JSON) | `docs/evidence/m8-1/three-probe.json` |
| M8.1 probe, MathBox (raw JSON) | `docs/evidence/m8-1/mathbox-probe.json` |
| M8.1 rendered surface | `docs/evidence/m8-1/three-direct.png` |
| M8.2 suite, Three.js (raw JSON + PNG) | `docs/evidence/m8-2/three.json`, `three.png` |
| M8.2 suite, MathBox (raw JSON + PNG) | `docs/evidence/m8-2/mathbox.json`, `mathbox.png` |
| M8.2 single-scene screenshots | `docs/evidence/m8-2/three-paraboloid.png`, `mathbox-paraboloid.png` |
| Reproduction steps | `prototypes/graph3d-eval/README.md` |

> **Evidence note.** The prototype **source** is committed, because the brief asked
> for a reproducible prototype and a comparison nobody can re-run is not evidence.
> Its `node_modules/` and `dist/` are not. The raw probe JSON and screenshots remain
> local (`docs/evidence/` is git-ignored, as for M7.x); the numbers they contain are
> quoted in the table above, and every one of them can be regenerated with the two
> commands in the prototype's README.

---

*Reversing this is a documented option rather than a rewrite: the renderer sits behind
one adapter class that receives positions, indices and a view, so a swap is a file
replacement. Whoever reverses it should reopen this file first and check the five
triggers above — in particular that the replacement builds on the three version in
`frontend/package.json`, which is the failure that decided this one.*
