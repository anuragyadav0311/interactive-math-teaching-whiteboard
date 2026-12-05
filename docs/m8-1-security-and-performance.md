# M8.1 — Security and performance analysis for 3D graphs

**Scope:** what 3D adds to the threat surface, what it costs at runtime, and the
budgets that keep both bounded. Everything measured here comes from the M8.1
prototype (`prototypes/graph3d-eval/`) and from the shipped 2D code it reuses.

---

## 1. Security

### 1.1 The expression path does not change

The 2D control is the parser, not the CSP: `graph/expr.ts` has no `eval`,
`new Function`, template-generated source or dynamic import, and its output is a
plain tree the sampler walks. 3D reuses it verbatim (architecture §2.2). A surface
expression is parsed by the same code that parses `2x + 3`, under the same
`maxExpressionChars` (512), `maxAstNodes` (256) and `maxAstDepth` (32).

**No new execution mechanism is introduced by 3D.** That is the single most
important security property of this design, and it is worth stating explicitly
because 3D renderers usually *do* introduce one.

### 1.2 The rule that must not be broken: never generate GLSL from an expression

Three.js compiles shaders, and the obvious "optimisation" for a surface is to
build the vertex shader from the user's expression so the GPU evaluates `f(x,y)`
directly. That would be:

- a **second evaluator** with different semantics from `expr.ts`, so `log(x)` could
  mean base 10 in the geometry and base *e* on the GPU;
- an **injection surface**: expression text reaching shader source, where a
  crafted string is a program, not a formula;
- **unbounded** — a shader that loops or branches on user input cannot be
  rate-limited the way a 2.5 ms JavaScript loop can.

The architecture forbids it: geometry is generated on the CPU by
`geometry3d.ts`, and the renderer receives positions and indices. Shaders come
from Three.js's own fixed materials and from our own constant template strings.
**No user-supplied text ever reaches a shader, a `Material`, or a DOM attribute.**

This deserves a test, not just a paragraph: M8.2 should assert that the string
`"#version 300 es"` or `"gl_FragColor"` typed into an expression is rejected by the
parser as an unexpected character (it will be — `#` is not in the grammar), and
that no code path passes an expression into `material.onBeforeCompile`.

### 1.3 WebGL-specific surface

| Concern | Assessment |
| --- | --- |
| Untrusted shader source | None: only Three.js materials and our constants |
| Untrusted textures / images | None: no image loading in v1. A future height-colour map must come from a generated `DataTexture`, never a URL. |
| External network at runtime | **None.** Three.js loads nothing; no CDN, no font, no worker. This is a difference from MathBox, whose `splash`/`inspect` inject overlay DOM and a stylesheet. |
| New CSP directives | **None required.** WebGL is not governed by `script-src`; we add no `blob:` worker, no `wasm-unsafe-eval`, no `unsafe-eval`. `csp.ts` needs no change — which is the cleanest possible outcome and one Plotly could not offer (§renderer comparison 5). |
| Context loss | `webglcontextlost` must be handled: `preventDefault()`, show "the 3D view stopped and is reloading", re-create the renderer on `webglcontextrestored`. A silent blank canvas is the failure mode to avoid, and it is the *likely* one on a classroom laptop that sleeps. |
| GPU memory exhaustion | Bounded by the triangle budget (§2.3) before anything is allocated. A spec cannot ask for 512² because validation refuses it. |
| Screenshot / canvas readback | `toDataURL` is same-origin only and the canvas is never tainted: we draw nothing from another origin. |

### 1.4 Payload and abuse limits

| Vector | Control | Value |
| --- | --- | --- |
| Huge expression | existing parser limits | 512 chars, 256 nodes, depth 32 |
| Many objects | `TOO_MANY_OBJECTS` | 8 |
| Many surfaces | `TOO_MANY_SURFACES` | 3 |
| Absurd resolution | `INVALID_RESOLUTION` | 32–192 per axis |
| Triangle bomb | `TRIANGLE_BUDGET_EXCEEDED` | 200 000 per scene |
| Huge event | existing `GRAPH_EVENT_MAX_BYTES` | 16 000 B |
| Update flood | existing graph bucket | 10/s, burst 20 |
| Parameter drag flood | client throttle (recommended) | 1 update / 120 ms |
| Camera abuse | `INVALID_CAMERA` on store; `clampCamera3D` locally | distance ≤ 1e5 |

The triangle budget is the only genuinely new denial-of-service control, and it
exists because resolution is a *stored* number: without it, one 192 × 192 × 3
surface is 219 k triangles and a lesson could hold three of them plus eight
curves, which is enough to stall a weak GPU on every participant at once.

### 1.5 Persistence and sync

- A stored 3D spec is **data**. Nothing in the render path executes it; the
  parser reads strings and the generator reads numbers.
- Identity is server-authored, as in 2D: `meta.createdBy/updatedBy/revision` come
  from the authenticated socket, and a client-supplied `meta` is overwritten.
- `GRAPH_VIEW_PUSH` stays **owner-only**. A participant cannot move the class's
  camera, which is both a teaching decision (architecture §6.4) and a small
  anti-abuse property.
- Forward compatibility cuts both ways and is already handled: an unknown kind is
  preserved opaquely and never rendered, so a malicious or future payload cannot
  reach a renderer that does not understand it.

### 1.6 Export

- The PDF path rasterises from a canvas we rendered, at a size we chose. No
  external fetch, no user-controlled URL, no `foreignObject`.
- Export must not inherit the *on-screen* buffer: a 480 × 360 frame upscaled to A4
  at 150 DPI is both soft and a place where a stale frame could be exported
  silently. Re-render at export scale into a temporary renderer, and report a
  failed graph rather than shipping a blank card — the rule `graphRaster.ts`
  already follows (`failed[]`, "a partial export never claims to be complete").

---

## 2. Performance

### 2.1 Cost model, measured

All numbers: Chrome 158 headless, **SwiftShader (software) rasterisation**,
480 × 360, so they are a pessimistic bound. Real GPU is faster; the ratios hold.

| Stage | Cost | Scales with |
| --- | --- | --- |
| Geometry generation, 96² | **2.5 ms** | vertices (linear) |
| Geometry generation, 128² | **2.2 ms** | vertices (linear, JIT warm) |
| Upload to GPU (geometry + normals + material) | **3.4 ms** | triangles |
| Frame render | **0.2 ms** median — *submission only; see the correction below* | triangles + pixels |
| Frame render, pipeline flushed (M8.2) | **11.7 ms** median, 12.7 ms p95 | triangles + pixels |
| First frame of a card | **19.7 ms** | shader compilation, once |
| Picking, per ray | **0.7 ms** median, 1.8 ms max (M8.2: 0.8 ms median, 1.9 ms max) | triangles (linear, no BVH) |
| Resize 480 × 360 → 720 × 420 | **3.4 ms** (M8.2: 312.9 ms first, 3.5 ms steady) | pixels |
| Dispose | **0.2 ms** (M8.2: 23.9 ms) | objects |

> **Correction (M8.2).** `renderer.render()` returns after *submitting* commands, so
> the 0.2 ms row measures the call, not the frame. With a one-pixel `readPixels`
> flush after each render — `gl.finish()` is a no-op in Chrome — the same surface
> costs **11.7 ms median**. Use 11.7 ms, not 0.2 ms, for any budget that includes
> drawing.

Two consequences:

- **A parameter drag re-generates geometry on every frame of the drag.** At 2.5 ms
  per rebuild for 96², a 60 fps drag has 16.7 ms of budget and spends 15 % of it —
  fine. At 192² (≈ 9 ms) it spends more than half, which is why the Interactive
  LOD tier exists (architecture §4.2) and why `resolution` is capped at 192 rather
  than 512.
- **Picking is not free at scale.** 0.7 ms per ray is invisible for a click and
  fatal for hover-tracking at 60 Hz with several surfaces. v1 picks on click and
  on pointer-up only. If hover inspection is ever wanted, it needs a BVH and a
  throttle, and that is a separate decision.

### 2.2 Memory

Per surface, CPU + GPU:

| Resolution | Vertices | Triangles | Positions | Indices | Normals | Total |
| --- | --- | --- | --- | --- | --- | --- |
| 96 × 96 | 9 216 | 18 050 | 110 KB | 217 KB | 110 KB | **≈ 437 KB** |
| 128 × 128 | 16 384 | 32 258 | 197 KB | 387 KB | 197 KB | **≈ 781 KB** |
| 192 × 192 | 36 864 | 73 000 | 442 KB | 876 KB | 442 KB | **≈ 1.76 MB** |

A legal maximum scene (3 × 192²) is ≈ 5.3 MB of buffers, which is acceptable; the
same scene at 512² would be ≈ 37 MB and would also blow the triangle budget. The
budget is what makes the memory bound true, so it must be enforced at validation
and not discovered at allocation.

Disposal is explicit and measured: 0.2 ms, geometry and material disposed, canvas
removed, 0 canvases left behind. A card that unmounts without disposing leaks a
WebGL context, and browsers cap contexts at ~16 — a board with 20 graph cards
would then start losing the oldest. **Every mount must have a matching dispose,
and M8.2 needs a test that mounts and unmounts 20 cards and asserts the context
count returns to baseline.**

### 2.3 Budgets

| Budget | Value | Enforcement |
| --- | --- | --- |
| Triangles per scene | 200 000 | validation (`TRIANGLE_BUDGET_EXCEEDED`) |
| Resolution per axis | 192 | validation |
| Curve samples | 5 000 | validation |
| Frame | 16.7 ms | Interactive/Recovery LOD, client-side |
| Geometry rebuild | 8 ms | Interactive LOD |
| Update rate | 1 / 120 ms per graph | client throttle |
| Event size | 16 KB | existing server limit |

### 2.4 Bundle impact

Measured from a production build with chunks attributed:

| Chunk | Raw | gzip |
| --- | --- | --- |
| `three` | 547 425 B | **134 808 B** |
| our adapter + generator + probe | 10 427 B | 4 217 B |

Against the current classroom entry chunk of **780 183 B gzip**
(`frontend/dist/assets/index-Djte0Zmq.js`, measured):

| Option | Incremental gzip | % of classroom entry |
| --- | --- | --- |
| Three.js, in the initial bundle | +135 KB | **+17.3 %** |
| Three.js, lazy-loaded with the card | +0 (initial) | +0 % |
| MathBox stack | +279 KB | +35.7 % |
| Plotly | +1 484 KB | +190 % |

M8.2 re-measured the same two options from the committed prototype harness on three
0.162: `three` **133 740 B gzip** (+17.1 %), MathBox **147.88 KB** on top of three
(**281.62 KB** total, 2.11× three alone). The two builds agree to within a few hundred
bytes; the difference is the three minor version.

**Recommendation: lazy-load the 3D card.** `Graph3DCanvas` is reached only when a
`scene-3d` graph is opened, so `import()` costs nothing for a lesson with no 3D and
135 KB gzip for the first 3D card. M7.2 already accepted this shape for graph
adapters ("lazy-loading a graph adapter does not change the per-feature cost"),
and the per-feature cost here is 135 KB — 17 % of the entry chunk for a feature
most lessons will not use.

Two costs that are easy to miss:

- **`OrbitControls` is an extra module** (~10 KB raw) from `three/examples`. It is
  imported by the card chunk, not the entry, so it lands in the same lazy load.
- **Vite will warn about a >500 KB chunk.** That warning is expected and should be
  silenced for this chunk explicitly rather than by raising the global limit, so a
  future genuinely-too-big chunk still warns.

### 2.5 What was not measured

- **Real GPU.** Every timing here is software rasterisation.
- **Three surfaces at maximum resolution.** Refused by budget, so the cliff is a
  design decision, not a measurement.
- **Mobile.** A classroom tablet is the likely worst case and was not tested.
- **Sustained interaction.** A 30-second orbit with a live parameter drag was not
  profiled; the per-operation numbers suggest it is fine, but "suggest" is not
  "measured".
- **Memory over a long lesson.** The 437 KB/surface figure is a static estimate;
  whether disposing and recreating cards leaks over an hour of teaching is exactly
  the sort of thing that needs the 20-cycle test above, not a calculation.
