# ADR-007 — 2D graph renderer

**Status:** proposed, awaiting sign-off (this is item **D8** of the M7.1 contract).
**Date:** 2026-12-04
**Supersedes:** the open renderer question in ADR-005 ("prototype JSXGraph") for the 2D case only.
**Scope:** the 2D Cartesian renderer for Milestone 7. 3D is explicitly not decided here.

---

## Context

M7.1 fixed the data contract before any renderer was chosen, and that ordering is what
makes this decision cheap:

- The canonical graph is a `GraphSpec` (expressions, parameters, domain, view, placement).
- **Sampling belongs to us**, not to a renderer: `1/x` and `tan(x)` must break where our
  rules say, not where a library's internal sampler happens to produce `NaN`.
- The renderer is therefore a *drawing* dependency that receives polylines. It is not
  allowed to parse an expression.
- The app ships a strict CSP with **no `unsafe-eval`**
  (`frontend/src/security/csp.ts`), and the file's own comment asserts the bundle
  contains no `eval(`/`new Function`.
- Teacher PDF export is already built (M6.6) and composites SVG into a canvas page.
- The classroom entry chunk is already **742 KB gzip** (2.52 MB raw).

ADR-005 named JSXGraph as the 2D candidate and required a spike before adoption. This is
that spike.

## Decision

**Use a native SVG adapter written in this repository, with no third-party graphing
dependency.**

- Adapter: `frontend/src/graph/adapters/nativeSvg.ts`, implementing the
  `GraphRendererAdapter` interface from M7.1 §12.2.
- Version: there is no third-party version to pin. The adapter is versioned with the
  application, and it implements `GraphRendererAdapter@1` against `GraphSpec v1`.
- License: none required — it is our own code under the project's license.
- Incremental bundle: **0 bytes** of third-party JavaScript.

`frontend/package.json` is unchanged by this milestone. JSXGraph and function-plot were
installed only inside `prototypes/graph-renderer-eval/`, which is not part of the
production build.

## Alternatives considered

### A. JSXGraph 1.14.3 — rejected for M7, not condemned

MIT OR LGPL-3.0-or-later (elect MIT). Mature, purpose-built, and it genuinely works: the
prototype draws all required cases, the legend element renders correctly once given the
right options (`colors`/`labels`, not `legenditems`), axes/grid/ticks are better than
ours, and `freeBoard()` cleans up with no leak.

Measured reasons it is not the choice for M7:

| Reason | Measurement |
| --- | --- |
| Cost is paid for features we cannot use | 258 KB gzip, and its expression engine (JessieCode) is both forbidden by M7.1 and unusable under our CSP |
| Its only export path is a live-DOM snapshot | 137–144 KB for a 480 px card, contains `<foreignObject>`, and the root carries **no `viewBox`** |
| That export path fails silently after a resize | after `resizeContainer()` the root reported `width="NaN" height="NaN"`; the export rasterised **blank** (0 ink samples) while the on-screen board still drew correctly — exactly the "page 3 is blank" failure mode the PDF exporter must never have |
| It puts `eval` into our bundle | `node_modules/jsxgraph/src/parser/jessiecode.js` uses `eval`; Vite warns on it at build time. Shipping it makes the CSP file's "no eval in the bundle" comment false, in a project whose M2 was a security-hardening milestone |
| Draw cost | 11.3–11.5 ms vs 1.7 ms for 6 curves × 960 samples, repeated 3× (still inside the 50 ms budget, but ~6.6×) |

**Reopen conditions** (any one of these flips this decision, and the adapter boundary is
what makes flipping cheap):

1. Phase 10 interaction work needs glider points, integral shading, tangent elements or
   intersection tools — JSXGraph provides these as elements, and rebuilding them is the
   expensive part of a native renderer.
2. Axis requirements grow beyond linear: log scales, π-labelled axes, minor ticks.
3. The native adapter passes ~600 lines or needs a second maintainer.

### B. function-plot 1.26.0 — rejected

MIT; 66 KB gzip (with d3 and `math-codegen`).

Its headline feature is `data: [{ fn: 'x^2' }]` — the library parses and samples the
expression string itself, compiling generated JavaScript through `math-codegen`'s
`new Function`. Measured under a CSP identical to production:

```
direct new Function  → blocked: EvalError
function-plot fn     → failed: EvalError: Evaluating a string as JavaScript violates
                       the following Content Security Policy directive
```

So its only supported path cannot run in this application. The fallback — feed it
pre-sampled points — does not work either: in 1.26 the `polyline` graph type *always*
samples via `d.fn`, and the `points` data type is only consumed by `scatter`
(`data: [{ points, graphType: 'scatter' }]` → `Cannot read properties of undefined`).
Making it draw our polylines required registering a custom graph type and writing the
path renderer by hand — i.e. writing the native adapter, with 66 KB of d3 attached.

Additional defects found: no `destroy()` (charts are cached by the target element's id,
so a re-render silently reuses stale scales); the package exports a *copy* of
`graphTypes` while the renderer reads `globals.graphTypes`, so the documented extension
point silently no-ops; `log()` means natural log and `ln()` is undefined — the opposite
of M7.1 §8.3.

### C. Plotly.js — rejected for 2D, reserved for 3D

MIT, ~1.1 MB gzip for the basic bundle. It is a general scientific plotting system whose
2D story is heavier than JSXGraph's, and ADR-005 already scopes it to 3D surfaces. Choosing
it for 2D would couple the 2D and 3D decisions that M7.1 deliberately separated.

### D. mafs 0.21.0 — rejected

MIT. A React component library for math visualisation with a pleasant declarative API, but
it owns its own coordinate system and rendering, offers no vector/SVG export, and would
invert the M7.1 adapter relationship (the component would want the spec, not polylines).
Recorded for completeness; not prototyped.

## Consequences

**Positive**

- No new production dependency, no license obligation, no `eval` in the bundle, no
  supply-chain surface for the graphing feature.
- Export is a genuine standalone SVG with `viewBox` and no `foreignObject`: it can be
  rasterised at any scale for the existing PDF pipeline without mutating the live board.
- Fastest measured draw (1.7 ms for 6 × 960 samples) and the only candidate whose export
  survived a resize.
- Total control over discontinuity rendering, which is the pedagogically important part.

**Negative / accepted costs**

- We own axis, grid, tick, label and legend layout (~300 lines, already written and
  visible in the prototype). Tick selection is the part most likely to need later work:
  the prototype's `niceStep` picks 5-unit steps at a 480 px width, which is sparser than
  JSXGraph's output.
- No free zoom/pan inertia, touch pinch, or keyboard navigation. The prototype implements
  wheel-zoom and drag-pan; keyboard access is ours to add in M7.7.
- Accessibility is our responsibility: the prototype sets `role="img"` but no
  `aria-label` and no `<title>`. JSXGraph gave 42 focusable elements for free — which is
  also a 42-stop tab trap inside a card, so "free" is arguable.
- If Phase 10 needs rich interaction primitives, we will re-implement them or swap the
  adapter. This is the real cost of the decision, and it is deferred rather than avoided.

## Evidence

Six screenshots and three raw probe JSON files were captured from the evaluation
prototype, which ran outside the production build.

> **Evidence note.** The evaluation prototype and the screenshots it produced are local development artefacts and are not committed (see `.gitignore`). The measurements and findings below are the record of that evaluation.

---

*If the team prefers JSXGraph, the mitigations are known and bounded: pin `jsxgraph@1.14.3`,
elect MIT, set `width`/`height`/`viewBox` on the serialized root before rasterising, strip
`foreignObject` labels or accept them, and document that the bundle now contains an
`eval`-based parser that must never be reachable.*
