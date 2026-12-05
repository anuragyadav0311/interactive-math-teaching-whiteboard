# M8.1 — 3D renderer comparison

**Outcome:** **Three.js directly.** Recorded in `docs/adr/008-3d-renderer.md`.

**Method:** a real prototype per candidate, driven in headless Chrome, on geometry
this project generated. No marketing numbers, and every cell below is marked
either *measured* (in this batch), *read from source* (verified in the installed
package), or *not tested*.

**Environment:** Chrome 158 headless (`--headless=new --no-sandbox
--enable-unsafe-swiftshader`), Node 22.23, macOS, 480 × 360 canvas. GPU
rasterisation is **software (SwiftShader)**, so absolute frame times are a worst
case; the comparison between candidates is still valid because they ran in the
same environment.

**Prototypes.** The M8.1 harnesses were local and git-ignored; they have since been
consolidated into the **committed** M8.2 harness, which is the reproducible version
of this document:

```
prototypes/graph3d-eval/   three 0.162.0 (both candidates) — see its README.md
```

The M8.1 three harness ran on three 0.187.0; M8.2 pins the shared three to 0.162.0
because MathBox cannot build on anything newer (§1). The Three.js numbers in §3 were
measured on 0.187 and are reproduced within a few percent on 0.162 in
`adr/008-3d-renderer.md`.

---

## 1. The result that decided it

MathBox 2.3.2-rc1 **does not build against a current Three.js**.

```
✘ [ERROR] No matching export in "node_modules/three/build/three.module.js"
          for import "WebGL1Renderer"
    node_modules/threestrap/src/core/renderer.js:1:9
      1 │ import { WebGL1Renderer } from "three";
```

*Measured* — it fails both in Vite's dependency pre-bundling and in a production
build, and it fails hard enough that merely *declaring* `mathbox` next to
`three@0.187` breaks the dev server for code that never imports it.

`WebGL1Renderer` was removed from three in r164. *Measured* by grepping the built
module across versions:

| three | `WebGL1Renderer` exported |
| --- | --- |
| 0.160.0 | yes |
| 0.162.0 | yes |
| 0.164.0 | **no** |
| 0.187.0 (current) | **no** |

So MathBox's real compatibility ceiling is **r162**, which is 25 minor releases
behind current. Its `peerDependencies` say `three: ">=0.118.0"`, which is
technically true and practically misleading: the range is unbounded upward and
the package breaks immediately above r163.

Adopting MathBox therefore means pinning the application's Three.js to a build
from early 2024 — which is not a renderer decision, it is a decision about the
whole 3D stack, taken by a dependency that is itself a release candidate last
published 2023-05-05.

---

## 2. Requirement-by-requirement

| # | Requirement | Three.js 0.187 | MathBox 2.3.2-rc1 | Plotly 4.3.1 |
| --- | --- | --- | --- | --- |
| 1 | Surface `z = f(x,y)` from **our** geometry | **pass** (measured) | not reached | not tested |
| 2 | Parametric curve `x(t),y(t),z(t)` | **pass** (measured) | not reached | not tested |
| 3 | Points `(x,y,z)` | **pass** (measured) | not reached | not tested |
| 4 | Axes and grid planes | **pass** (measured) | not reached | not tested |
| 5 | Camera controls (orbit/pan/dolly) | **pass** (`OrbitControls`) | not reached | not tested |
| 6 | Raycast / point picking | **pass** (measured, 50/50 exact) | not reached | `plotly_click` exists; mesh-hit semantics not verified |
| 7 | Resize | **pass** (3.4 ms) | not reached | not tested |
| 8 | Export to a PDF path | **pass** (measured, non-blank) | not reached | `toImage` (raster) |
| 9 | Accessibility | **0 focusable** — ours to build | not reached | own toolbar, not canvas |
| 10 | React integration | imperative adapter, no reconciler | not reached | imperative only |
| 11 | Bundle (gzip) | **135 KB** (measured) | 146 KB (measured) | **1 484 KB** (measured) |
| 12 | Performance | 0.2 ms/frame median (measured) | not reached | not tested |
| 13 | Maintenance | active, 2026-10 | RC, 2023-05 | active, 2026-11 |
| 14 | Licence | MIT | MIT | MIT |
| 15 | CSP: no `eval` / `new Function` | **clean** (measured) | clean (measured) | **`new Function` present** |
| 16 | Forces its own evaluator | **no** | no, for surfaces | **no** — takes a `z` matrix or `mesh3d` vertices |

"Not reached" is a factual statement about the prototype, not a judgement: the
M8.1 MathBox probe never got a visible frame (§4). **M8.2 resolved that** — it was
the harness, not MathBox, and MathBox renders fine — so the M8.2 figures supersede
these cells: see `adr/008-3d-renderer.md` §*Prototype evidence*. The build failure
in §1 is unaffected by that correction and remains decisive.

---

## 3. Three.js, measured

`prototypes/graph3d-eval/` (three adapter) — our own sampler, our own scene furniture, three
as a pure drawing dependency. Raw probe: `docs/evidence/m8-1/three-probe.json`.
Screenshot: `docs/evidence/m8-1/three-direct.png`.

### 3.1 Geometry generation (our code, renderer-independent)

| Case | Grid | Triangles | Time |
| --- | --- | --- | --- |
| `sin(x)cos(y)` on `[-6,6]²` | 96 × 96 = 9 216 vertices | 18 050 | **2.5 ms** |
| same, 128 × 128 | 16 384 vertices | 32 258 | **2.2 ms** |
| `1/(xy)` on `[-3,3]²`, 48 × 48 | 2 304 vertices | 4 224 kept | **0.5 ms** |

The pole case: **73 cells dropped, 36 of them by the pole rule.** That is the 3D
equivalent of `1/x` breaking at the axis — the hole is where the function is
undefined, not where a renderer gave up.

### 3.2 Upload and draw

| Operation | Time |
| --- | --- |
| `BufferGeometry` + normals + material, 18 k triangles | **3.4 ms** |
| 600-point parametric curve | **0.2 ms** |
| Frame render (8 consecutive) | min **0.1 ms**, median **0.2 ms**, max **19.7 ms** (first frame, shader compile) |
| Frame render, **pipeline flushed** (M8.2) | median **11.7 ms**, p95 **12.7 ms** |
| Resize 480 × 360 → 720 × 420 | **3.4 ms** (M8.2: 312.9 ms first — buffer realloc — then 3.5 ms) |
| Projection switch, including one render each | **0.3 ms / 0.1 ms** |
| Dispose (geometry, material, context, canvas removal) | **0.2 ms**, 0 canvases left (M8.2: 23.9 ms) |

> **Correction (M8.2).** The 0.2 ms row is *submission* time, not frame time.
> `renderer.render()` returns once the commands are queued; the GPU has not drawn
> anything yet. M8.2 re-measured with a one-pixel `readPixels` after each render to
> force the pipeline to complete, and the honest figure is **11.7 ms median**
> (p95 12.7 ms) for the same 18 k-triangle surface on SwiftShader. `gl.finish()`
> is not a substitute — it is effectively a no-op in Chrome. The 19.7 ms first
> frame is still shader compilation, and it is still real.

### 3.3 Picking

300 rays on a 20 × 15 screen grid:

| Metric | Value |
| --- | --- |
| Hits / misses | **50 / 250** |
| Median cost per ray | **0.7 ms** |
| Max cost per ray | 1.8 ms |
| Total for 300 rays | 138 ms |
| Raw hit vs `f(x,y)` — worst error | **3.38 × 10⁻³** |
| Refined (`z := f(x,y)` at the hit) — worst error | **0** (50/50 exact) |
| Ray into empty background | **`null`** |

Two findings here, both of which shaped the contract:

1. **A ray hit is not a mathematical coordinate.** 3.38 × 10⁻³ is the
   tessellation's error and it moves with `resolution`. Re-evaluating `f` at the
   hit's `(x, y)` makes the reported coordinate exact, which is why the picking
   contract is "the ray decides *whether* and *where*; `f` decides the height".
2. **Empty space returns `null`.** No fallback plane, no nearest-surface
   heuristic — the same rule as `findNearestCurve` in 2D.

Picking cost is linear in triangles (no BVH): 18 k triangles at 0.7 ms per ray is
fine for click-to-inspect, and would not be fine for hover-tracking every frame.
A BVH (`three-mesh-bvh`) is a known, deferred optimisation; it is not needed for
the v1 interaction model.

### 3.4 Export

| Metric | Value |
| --- | --- |
| `toDataURL('image/png')` length | 90 182 chars ≈ **67.6 KB PNG** |
| Blank? | **no** |
| Requires `preserveDrawingBuffer: true` | **yes** |

Without `preserveDrawingBuffer`, the compositor clears the drawing buffer and
`toDataURL` returns a blank image — the same class of silent blank page that
disqualified JSXGraph in M7.2. This is a *measured* trap, not a theory: the first
probe run produced a white 480 × 360 PNG and looked like a rendering bug.

The export is a raster. Upscaling a 480 × 360 frame onto an A4 page at 150 DPI is
visibly soft, so the export path must **re-render at export scale** into a
temporary renderer rather than upscale the on-screen frame. That is a real cost
and is scheduled as its own task (architecture §9.5).

### 3.5 Accessibility

| Metric | Value |
| --- | --- |
| Focusable elements inside the card | **0** |
| `role` on the canvas | none |
| `tabindex` on the canvas | none |

Three.js contributes nothing, which is better than JSXGraph's 42 focusable
elements (a 42-stop tab trap, per M7.2) and worse than nothing at all in the sense
that we must build the whole surface ourselves: keyboard camera control, a text
description of each object, and a way to read a coordinate without a mouse. A
canvas cannot be made screen-reader-spatial; the honest goal is an equivalent
description plus equivalent control, not a spatial equivalent.

---

## 4. MathBox, measured

`prototypes/graph3d-eval/` with `?candidate=mathbox` — MathBox pinned to the newest
three it can build against. Raw probe: `docs/evidence/m8-1/mathbox-probe.json`.

### 4.1 What worked

On three **r162**, MathBox mounts:

```
mathBox()            ok  (<root#1></root>)
cartesian()          ok  (<cartesian#2></cartesian>)
axis(1..3)           ok
area({expr})         ok  (<area#6 />)
area.surface()       ok  (<surface#7 />)
context.render()     ok
context.frame()      ok
renderer.render()    ok
```

### 4.2 What did not

**A normal camera option throws.**

```js
mathBox({ element, width, height, camera: { position: [3, 3, 3] } })
// TypeError: Cannot assign to read only property 'position'
//            of object '#<PerspectiveCamera>'
```

*Read from source*: `threestrap/src/core/camera.js` does

```js
Object.entries(o).forEach(([key]) => {
  if (Object.prototype.hasOwnProperty.call(three.camera, key))
    three.camera[key] = o[key]
})
```

and three defines `Object3D.position` with `Object.defineProperties` as
non-writable. So any camera option that names a read-only property of
`PerspectiveCamera` — `position`, `rotation`, `quaternion`, `scale`, `up` — throws
at mount. The documented way to set a camera is therefore not usable, and the
workaround (mutate `box.camera` after mount) is exactly the kind of thing that
breaks again on the next three release.

**No visible frame — corrected in M8.2.**

| Trigger | Non-white pixels |
| --- | --- |
| `context.render()` | 0 / 172 800 |
| `context.frame()` | 0 / 172 800 |
| `box.frame()` | 0 / 172 800 |
| raw `renderer.render(scene, camera)` | 172 800 / 172 800 (solid fill) |

The scene graph constructs, every call reports success, and nothing appeared. A raw
three render of the same scene painted a solid frame, so the scene existed and
MathBox's compositing pass was not producing output in this harness.

**That conclusion was wrong, and it was the harness at fault.** M8.2 found the three
missing pieces:

1. **The camera was never positioned.** A default camera sits at the origin looking
   at the origin, so a surface around the origin is behind it. Set through
   `box.three.camera` after mount (the documented option throws, above).
2. **The frame is four steps, not one.** `context.update()` → `context.render()` →
   `renderer.render(scene, camera)` → `context.post()`. Skipping `update()` leaves
   the shader attributes unbound; skipping `post()` leaves the composite unpainted.
3. **Data attributes need warm-up.** Eight frames pass before `<array>`-fed geometry
   converges; a single frame draws axes and nothing else.

With those, every one of the seven M8.2 scenarios renders. So *"MathBox cannot
render"* is false, and the rejection rests on what M8.2 measured instead: it does
not build on a current three, it gets a WebGL 1 context, it cannot answer a
`Raycaster` (0/300 rays), it costs 2.11× the payload, and it does not survive
context loss.

**Surface API is narrower than documented.**

```
<surface expr={…}>        → Error: Setting unknown property `expr`
<array data height={32}>  → Error: Setting unknown property `height`
<grid axis={1}>           → Error: Setting unknown property `axis`
```

*Read from source*: `<surface>` binds a data source (`geometry.points`) and does
not accept `expr`; `<area>` does, and *requires a function* —
`model/attributes.js` throws `Expression \`key=>{…}\` is not a function` for
anything else. So the surface path does **not** force its own expression parser in
2.3.x, which is better than expected. Its `<shader>` layer still has its own GLSL
expression language (`shadergraph`), which we would simply not use.

**Typing is thin where it matters.** The entry point is
`export function mathBox(options: any): any`, so a TypeScript call site gets no
checking at all, and the primitive props (`expr`, `height`, `axis` above) are
discovered by throwing. The primitive classes do ship `.d.ts` files, but they
describe the objects, not the props you pass to construct them.

### 4.3 Bundle

Measured from a production build with each candidate in its own chunk:

| Chunk | Raw | gzip |
| --- | --- | --- |
| `mathbox` | 344 476 B | **91 109 B** |
| `vendor` (lodash, css-select, …) | 151 576 B | **55 205 B** |
| `three` (r162, required) | 510 873 B | **130 155 B** |
| probe code | 4 458 B | 2 115 B |
| **Total** | 1 011 383 B | **278 584 B** |

Against Three.js alone at **139 025 B gzip** (below), MathBox is **2.0×** the
payload — and it buys a renderer that cannot be built on a current three.

M8.2 re-measured the same split from the committed harness on three 0.162:
`three` 133.74 KB, `mathbox` 91.02 KB, `vendor` 56.86 KB gzip — **281.62 KB against
133.74 KB, 2.11×**. The two measurements agree; the small difference is chunk
contents (the M8.2 build carries both adapters and the full suite).

---

## 5. Plotly, measured

ADR-005 named Plotly as the 3D candidate. It was not prototyped interactively in
this batch, but its two decisive properties are measurable without a browser.

| Metric | Value |
| --- | --- |
| `plotly.js-dist-min@4.3.1` raw | **4 821 291 B** |
| gzip | **1 484 381 B** |
| `new Function` occurrences | **1** |
| `eval(` call sites | 0 |

The `new Function` is webpack's global-object shim:

```js
try { return this || new Function("return this")() } catch (a) { … }
```

It is wrapped in `try/catch` and is *inert* under our CSP — it throws and is
caught. So this is **not** a runtime hazard. It is a documentation hazard:
`frontend/src/security/csp.ts` asserts that *"the bundle contains no `eval(` or
`new Function`"*, and shipping Plotly would make that sentence false. M7.2
rejected JSXGraph partly on exactly this ground, and the reasoning does not change
because the occurrence is benign — the next reader cannot tell a benign one from a
loaded gun without auditing it.

The bundle is the other half: **1.45 MB gzip is 10.4× Three.js** and ~2× the
current classroom entry chunk (780 KB gzip). For one feature.

### 5.1 What Plotly could actually do, stated fairly

Plotly is more capable here than the size alone suggests, and it is worth saying so
because ADR-005 recommended it on merit:

- **It does not force an evaluator.** A `surface` trace takes a `z` matrix, which
  is exactly what our sampler produces — so "we own the mathematics" survives.
- **It can take a triangle list.** A `mesh3d` trace takes `vertices` plus `i/j/k`,
  which is exactly our positions and indices.
- **It has click events.** `plotly_click` fires on 3D traces.

So the honest objection is **not** that Plotly cannot be made to work. It is:

1. **Cost.** 10.4× the payload, for one feature, on top of an entry chunk that is
   already 742 KB gzip.
2. **The CSP assertion.** Not a runtime hazard (§ above), but a stated invariant
   that would become false. M7.2 rejected JSXGraph on the same ground.
3. **The scene is Plotly's.** Camera, render loop, resize and export are its
   internals. Our per-client-camera-plus-owner-push policy (architecture §6.4)
   would have to be re-expressed through its `relayout` API, and its camera model
   is not ours. The export path would be `toImage` at whatever scale Plotly
   chooses, not a re-render we control.
4. **Unverified where it matters.** I did not prototype it, so the precision of a
   `mesh3d` click — whether it reports a point on the triangle or something
   coarser — is unknown. The picking contract depends on that number, and Three.js
   gave it to me in an afternoon (0.7 ms/ray, exact after refinement).

A team that valued Plotly's built-in furniture (colour bars, hover labels, legend
interaction) over 1.35 MB and a camera it does not own could reasonably choose it.
This ADR does not, and the reason is measured rather than aesthetic.

---

## 6. Side-by-side, in the terms the brief asked for

| Criterion | Three.js | MathBox | Plotly |
| --- | --- | --- | --- |
| **Surface rendering** | Mesh + material we control; holes and poles are ours | Renders (M8.2); `<area>` takes a function, geometry fed via `<array>` | High-level `surface` trace |
| **Parametric curves** | `Line` with a polyline we sampled | `<line>`, works | `scatter3d` |
| **Axes and grids** | Built by us; `niceStep` reused from 2D | `<axis>`, `<grid>`; props differ from docs | Automatic, not configurable enough |
| **Camera controls** | `OrbitControls`, replaceable | threestrap plugins; breaks on read-only props | Built in, not extensible |
| **Raycasting / picking** | `Raycaster` on our mesh; **70/300 hits, 0 error, 0.8 ms** | **0/300** — drawables are not `THREE.Mesh` | `plotly_click` on 3D traces; mesh-hit precision unverified |
| **Resize** | 312.9 ms first, 3.5 ms steady | 966.6 ms first, 4.0 ms steady | Automatic |
| **Export** | `toDataURL`; measured non-blank, 306 KB at 1440×1080 | Works; 827 KB at the same size | `toImage` (raster) |
| **Accessibility** | Nothing; ours to build | Nothing | Own toolbar, canvas still opaque |
| **React** | Imperative adapter, ~400 lines | Imperative; entry point is `any` | Imperative; entry point is `any` |
| **Bundle** | **133.74 KB gzip** | **281.62 KB total** (91.02 + 56.86 + three) = 2.11× | **1 484 KB gzip** |
| **Performance** | **11.7 ms** median orbit frame | 22.5 ms median orbit frame (1.9×) | Not tested |
| **Context loss** | Recovers | **Does not recover** | Not tested |
| **WebGL** | 2.0 | 1.0 (`threestrap` asks for `"webgl"`) | 2.0 |
| **Maintenance** | Active (2026-10), MIT | RC from 2023-05, MIT | Active (2026-11), MIT |
| **CSP** | Clean | Clean | `new Function` present |
| **Own evaluator forced** | No | No (surfaces take a function) | No (takes data) |

Bold cells are M8.2 measurements from the committed harness; the rest are M8.1. Where
the two disagree, M8.2 wins — it measured both candidates through one suite on one
three build.

---

## 7. Licensing

All three are MIT. There is no licence differentiator, and no copyleft obligation
is introduced by any candidate. Attribution for Three.js is a single notice; for
MathBox it would be MathBox + threestrap + shadergraph + lodash + css-select.

---

## 8. Reproduction

The M8.1 harnesses were two throwaway Vite apps. They have been replaced by the
committed M8.2 harness, which measures both candidates through one suite and is the
supported way to reproduce anything in this document:

```bash
cd prototypes/graph3d-eval
npm install
npm run dev                                     # http://localhost:5179

node probe.mjs "http://localhost:5179/?candidate=three"   /tmp/three.json   --screenshot /tmp/three.png
node probe.mjs "http://localhost:5179/?candidate=mathbox" /tmp/mathbox.json --screenshot /tmp/mathbox.png

# bundle attribution (chunks are split by candidate in vite.config.ts)
npm run build

# the CSP claim
grep -c "new Function" dist/assets/*.js
```

Full instructions, flags and caveats: `prototypes/graph3d-eval/README.md`.

Three harness notes worth keeping if this is ever re-run:

1. **Headless Chrome needs `--no-sandbox`** on this machine or the GPU process
   dies at startup with `GPU process isn't usable. Goodbye.` — the same finding
   already recorded in `e2e/lib/stack.mjs`.
2. **`--screenshot` under a virtual-time budget captures the canvas before the
   WebGL frame lands.** Capture through CDP (`Page.captureScreenshot`) after the
   probe finishes instead, which is what `probe.mjs` does.
3. **Do not dispose the renderer before the screenshot.** The first attempt
   disposed the view at the end of the probe, which removed the canvas from the
   DOM and produced a blank 1.3 KB PNG.

---

## 9. What this comparison does not establish

- **MathBox's visual quality — no longer open.** M8.2 rendered all seven scenes. Its
  default material is genuinely attractive and its grid is thinner and fainter than
  ours; the scene it produces is not obviously worse. Its shading, text and grid were
  judged on real frames, and they are not the reason it was rejected.
- **Plotly's runtime behaviour.** Only bundle size and `new Function` were
  measured; its 3D performance and its export fidelity were not.
- **Real-GPU performance.** All timings are SwiftShader. Ratios are meaningful;
  absolute milliseconds are pessimistic.
- **Large-scene behaviour.** One surface, one curve, one point. Three surfaces at
  192² each (219 k triangles) was refused by the budget before it was tested,
  which is the point of the budget, but it does mean the limit is a design
  decision rather than a measured cliff.
