# ADR-007 — 2D graph renderer

**Status:** accepted (2026-12-04). Was *proposed, awaiting sign-off* — item **D8** of the
M7.1 contract — and is accepted on the evidence recorded below, not on the absence of
objections. See **Why accepted** for the reasons and **Reopen conditions, as accepted**
for the triggers that would still flip it.
**Date:** 2026-12-04 (proposed and accepted the same day; the graph feature shipped between
the two).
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

- Renderer: `frontend/src/components/Graph/GraphCanvas.tsx`. **Correction (accepted
  version):** the proposal named `frontend/src/graph/adapters/nativeSvg.ts`, and that file
  never existed in this repository's history — the interface survived, the path did not.
  M7 implemented the renderer directly as the card's canvas component, and the *boundary*
  the decision actually depends on is the one that matters: the renderer receives sampled
  polylines and a `GraphView`, never an expression. That boundary is intact and is what
  makes a swap cheap.
- Version: there is no third-party version to pin. The renderer is versioned with the
  application, and it consumes `GraphSpec v1`.
- License: none required — it is our own code under the project's license.
- Incremental bundle: **0 bytes** of third-party JavaScript.

`frontend/package.json` is unchanged by this milestone. JSXGraph and function-plot were
installed only inside `prototypes/graph-renderer-eval/`, which is not part of the
production build.

## Why accepted

The proposal was conditional on the evidence surviving contact with the feature. It has,
and the reasons are specific rather than "it has not broken yet":

1. **The three load-bearing claims still hold.** No `eval`/`new Function` reached the
   bundle — `frontend/src/security/csp.ts` still asserts it, and the build emits no
   Vite `eval` warning. Export is still a standalone SVG with a `viewBox` and no
   `foreignObject`, which is what lets the existing M6.6 PDF pipeline rasterise it. And
   discontinuity behaviour is still ours: `graph/sampler.ts` decides where `1/x` and
   `tan(x)` break, and the golden tests pin those breaks rather than a library's.
2. **Neither of the two "expensive primitives" conditions has fired.** No glider point,
   integral shading, tangent element or intersection tool has been requested or built;
   axes are still linear, with `GraphView` carrying four bounds and four booleans and no
   scale field. The costs that made JSXGraph tempting are costs we have not had to pay.
3. **The boundary has been tested by the feature itself.** Three later batches — continuous
   navigation, click-to-pin inspection, and durable annotations — each added behaviour to
   the graph without changing what the renderer is given. Annotation marks are stored in
   graph data coordinates and drawn by a *separate* layer above the plot
   (`GraphAnnotationLayer.tsx`), so the renderer did not have to learn about strokes at
   all. A decision whose boundary absorbs three unplanned features without bending is
   accepted on that evidence.
4. **The cost of being wrong is bounded and known.** There is no dependency, no license
   obligation and no pinned version to unwind; replacing the renderer is a change confined
   to one component plus the sampler's output contract, and the mitigations for switching
   to JSXGraph are written down at the end of this document.

## Reopen conditions, as accepted

The proposal listed three. They are now standing review triggers, and each is recorded with
its measured status rather than left to be rediscovered:

| # | Condition | Status at acceptance |
| --- | --- | --- |
| 1 | Phase 10 needs glider points, integral shading, tangent elements or intersection tools | **Not fired.** None requested, none built. |
| 2 | Axes must grow beyond linear: log scales, π-labelled axes, minor ticks | **Not fired.** `GraphView` has no scale field; every axis is linear. |
| 3 | The native adapter passes ~600 lines or needs a second maintainer | **Fired on size, deliberately not acted on** — see the amendment below. |

**Amendment to condition 3.** Measured at acceptance: the drawing surface is 2 762 lines
across five components (`GraphCard` 715, `GraphCanvas` 705, `GraphEditor` 632,
`GraphAnnotationLayer` 471, `GraphBoardLayer` 239), and the sampling/model layer is 2 322
lines of non-test TypeScript under `frontend/src/graph/` (4 267 including tests). The size
half of the condition has therefore fired, several times over. The maintainer half has not:
there is still one owner.

The condition was written when "one file grows large" was a reasonable proxy for "this is
getting expensive to own". It is no longer the right proxy, because the growth has been
*by concern*, not by accretion: sampling, spec/validation, inspection, annotation storage and
scene placement are separate modules with separate test files, and the annotation work
added 447 lines *beside* the renderer rather than inside it. Swapping to a library on a line
count alone would trade a modular 2 739-line surface for a 258 KB dependency that puts `eval`
in the bundle, which is the opposite of the trade this ADR was written to make.

Condition 3 is therefore amended to:

> 3. The drawing surface needs a second maintainer, **or** it grows past ~4 000 lines without
>    a further split by concern.

This is recorded as an amendment, not as a reinterpretation: the original wording is quoted
above so that the change of position is visible to whoever reads this next.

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

**Reopen conditions** as written in the proposal (any one of these flips this decision, and
the adapter boundary is what makes flipping cheap). Their measured status at acceptance, and
the amendment to the third, are in **Reopen conditions, as accepted** above — kept here
verbatim so the original reasoning stays readable:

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

**What the accepted costs look like now.** Two of the four have been retired rather than
carried: keyboard access exists (arrow-key nudge and resize on the card's handles, with the
keys documented in their `aria-label`s), and the plot carries a real `aria-label` and a
textual summary rather than a bare `role="img"`. The axis/grid/tick layout is still ours and
still the part most likely to need work, and the "we own the primitives" cost is unchanged —
it simply has not been called in.

## Evidence

Six screenshots and three raw probe JSON files were captured from the evaluation
prototype, which ran outside the production build.

> **Evidence note.** The evaluation prototype and the screenshots it produced are local development artefacts and are not committed (see `.gitignore`). The measurements and findings below are the record of that evaluation.

---

*This decision is accepted, and reversing it is a documented option rather than a rewrite:
pin `jsxgraph@1.14.3`, elect MIT, set `width`/`height`/`viewBox` on the serialized root
before rasterising, strip `foreignObject` labels or accept them, and document that the
bundle now contains an `eval`-based parser that must never be reachable. Whoever reverses it
should reopen this file first and check the three triggers above.*
