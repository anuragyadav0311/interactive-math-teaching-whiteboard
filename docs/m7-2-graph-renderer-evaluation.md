# M7.2 — 2D graphing renderer evaluation

**Outcome:** a **native SVG adapter** (`frontend/src/graph/adapters/nativeSvg.ts`), no
third-party graphing dependency. Recorded in `docs/adr/007-graph-renderer.md`.

**Batch scope:** evaluation only. No production graph editor, no lesson-schema change, no
graph synchronisation, no 3D, and no new math execution mechanism. `frontend/package.json`
is unchanged.

---

## 1. Method

The M7.1 contract decided that **we own sampling**. That decision shaped the whole
evaluation: every candidate was given the same pre-sampled polylines from the same sampler,
so the comparison is about *drawing*, not about whose expression engine wins.

```
GraphSpec ──► our sampler ──► SampleSeries[] ──► candidate adapter ──► pixels
                 (shared)                          (the only difference)
```

The harness was an isolated prototype (a local development artefact, not committed),
separate from `frontend/`, with its own
`package.json`, and not reachable from the production build. It exposes one page per
candidate (`?v=native|jsxgraph|functionplot`), runs the full checklist in sequence, and
writes a JSON report into the DOM so headless Chrome can read it.

Because the sampler is shared, the sampler's own bugs would have been invisible. One was
found and is reported in §9 — it is the most consequential result of this milestone.

**Environment:** Chrome 158 headless (CDP), Node 22.22, macOS. Timings are single-page
measurements repeated three times, not a benchmark suite.

---

## 2. Requirements checklist

Every item from the brief, per candidate. "Native" is the zero-dependency adapter.

| # | Requirement | Native | JSXGraph | function-plot |
| --- | --- | --- | --- | --- |
| 1 | `y = 2x + 3` | pass | pass | pass |
| 2 | `y = x^2` | pass | pass | pass |
| 3 | `y = sin(x)` | pass | pass | pass |
| 4 | Multiple functions, one plane | pass | pass | pass |
| 5 | Parameter update without recreating the app | pass (0.3 ms) | pass (1.5 ms) | pass (0.8 ms) |
| 6 | Change x-domain and y-range | pass | pass | pass |
| 7 | Zoom and pan | pass (wheel + drag) | pass (built in) | pass (d3-zoom) |
| 8 | Axes and grid | pass (ours) | pass (better ticks) | pass |
| 9 | Labels and legend | pass (HTML legend) | pass (after using the real API) | **no legend** for series |
| 10 | Discontinuities | pass | pass | pass |
| 11 | No connection across undefined regions | pass (2 runs for `1/x`, 7 for `tan`) | pass | pass |
| 12 | Responsive resize | pass (1.5 ms) | **export breaks after resize** (§6) | pass (full rebuild) |
| 13 | Destroy and recreate cleanly | pass | pass (`freeBoard`) | **no API**; cache keyed by target id |
| 14 | Export/capture for PDF | pass (standalone SVG) | pass (DOM snapshot, caveats) | pass (DOM snapshot) |
| 15 | No arbitrary `eval` for expressions | pass (shared AST) | n/a (we sample) | **its own path is CSP-blocked** |

Items 10 and 11 pass for *all three* because the sampler decides them, not the library.
That is the strongest argument that the library choice is a drawing decision.

---

## 3. Measured comparison

Same 480 × 360 card, same sampled data, same view.

| Metric | Native | JSXGraph 1.14.3 | function-plot 1.26.0 |
| --- | --- | --- | --- |
| First draw, 3 curves, incl. init (ms) | **0.8 – 0.9** | 6.2 – 10.9 | 1.7 – 5.1 |
| Draw 6 × 960 samples (ms), 3 runs | **1.7 / 1.7 / 1.7** | 11.3 / 11.5 / 11.4 | 6.1 / 6.8 / 7.2 |
| Sampling 5 760 points (ms) | 1.3 | 1.2 – 1.4 | 1.4 |
| Parameter redraw (ms) | **0.3** | 1.5 | 0.8 |
| `setView` (ms) | **0.6** | 3.5 | 1.0 |
| Resize 480→720 (ms) | 1.5 | 5.4 | 1.8 |
| Export bytes @480 px | **42.7 KB** | 137 – 144 KB | 46.8 KB |
| Export has `viewBox` | **yes** | no | no |
| Export has `<foreignObject>` | **no** | yes | no |
| Rasterises at 2× (ink samples) | 297 | 498 | 479 |
| Blank after programmatic resize | **no** | **yes** | no |
| Leak after destroy ×5 | none | none | none |
| Focusable elements inside card | 0 | **42** | 0 |
| `role` on the SVG root | `img` (ours) | none | none |
| Built-in legend | n/a (HTML) | yes, 3 items | no |

Single-shot timings in headless Chrome vary by up to ~2× (JIT warm-up, board
initialisation), so ranges are given for first draws. The stable measurement is the
repeated 6-curve draw, which is what the comparison should rest on: **1.7 ms vs 11.4 ms vs
6.5 ms**.

Notes on fairness:

- JSXGraph's legend initially rendered garbage because I passed `legenditems`; the real API
  is `colors` + `labels`. The corrected run is what is measured and screenshotted.
- function-plot's draw time is **our** custom graph type doing the drawing, not the
  library — the library only supplied scales and axes. Its 6.1 ms is mostly d3 data joins
  and a full chart rebuild, because it has no incremental update.
- All three redraw the whole plot on parameter change. "Update a parameter without
  recreating the application" is satisfied by all; none of them does a surgical path update.

---

## 4. Bundle impact

Measured from a production build of the prototype, with each candidate forced into its own
chunk so the number is attributable.

| Chunk | Raw | gzip |
| --- | --- | --- |
| JSXGraph (candidate chunk) | 1 003 504 B | **257 831 B** |
| function-plot + d3 + math-codegen + interval-arithmetic | 213 588 B | **65 581 B** |
| Shared core (parser + sampler + 3 adapters + harness) | 15 184 B | 5 898 B |

Baseline: the classroom entry chunk of the current app is
`index-BO9Ove3M.js` = 2 517 043 B raw / **741 721 B gzip**.

| Option | Incremental gzip | % of classroom entry |
| --- | --- | --- |
| JSXGraph | +257.8 KB | **+34.8 %** |
| function-plot | +65.6 KB | +8.8 % |
| Native adapter | ≈ 0 (own code, ~6 KB raw) | +0.3 % |

Lazy-loading a graph adapter (which M7.1 already implies) does not change the per-feature
cost: the first graph a teacher opens would still pull 258 KB with JSXGraph.

JSXGraph's chunk includes its **JessieCode parser**, which uses `eval`
(`node_modules/jsxgraph/src/parser/jessiecode.js`; Vite emits a warning about it during
build). Our adapter never calls it, but it is in the bundle.

---

## 5. Licences

| Package | Version | Licence | Obligation if shipped |
| --- | --- | --- | --- |
| jsxgraph | 1.14.3 | `MIT OR LGPL-3.0-or-later` | Elect MIT → retain copyright notice. LGPL avoided entirely by that election. |
| function-plot | 1.26.0 | MIT | Retain notice |
| d3-selection / d3-scale | 3.0.1 / 4.0.3 | ISC | Retain notice |
| math-codegen | 0.4.3 | MIT | Retain notice |
| interval-arithmetic | 1.1.3 | BSL-1.0 | Retain notice |
| built-in-math-eval | 0.3.2 | MIT | Retain notice |
| native adapter | — | project licence | none |

All candidates are permissive; **licensing is not a differentiator**. The `eval` in
JSXGraph's bundle is a security/audit consideration, not a licence one.

---

## 6. The finding that decided it: export

PDF export is a shipped M6 feature that composites content into A4 pages at 150 DPI. The
adapter must therefore produce something that can be rasterised at export scale.

| | Native | JSXGraph | function-plot |
| --- | --- | --- | --- |
| Export kind | standalone SVG string | serialised live DOM | serialised live DOM |
| `viewBox` | `0 0 480 360` | absent | absent |
| `foreignObject` | no | **yes** | no |
| Size @480 px | 42.7 KB | 137.4 KB | 46.8 KB |
| Rasterise at 2× | ok, 297 ink samples | ok, 498 ink samples | ok, 479 ink samples |
| Rasterise **after a resize** | ok | **blank (0 ink samples)** | ok |

The blank-page result is reproducible and specific: after `resizeContainer()` the SVG root
reported `width="NaN" height="NaN"`, and the 720 × 420 export rasterised to an empty
150 × 300 image (JPEG of 2 479 bytes). The on-screen board still drew correctly — 21 paths
present — so this is a **silent export failure**, not a rendering failure.

A responsive graph card will be resized. A silent blank page in a teacher's exported PDF is
the worst failure mode available to this feature, and M6's own documentation already commits
to "nothing claims success early" and "failed or partial export reports it".

The workaround is known and small (set `width`, `height` and `viewBox` on the serialised
root before rasterising). But it is a workaround in the exact code path the PDF exporter
depends on, for a library whose export is already a snapshot rather than a re-render.

---

## 7. Security: the CSP is not advisory

The app ships `script-src 'self' blob: 'wasm-unsafe-eval'` with no `unsafe-eval`, and
`security/csp.ts` states that the bundle contains no `eval(`/`new Function`.
`prototypes/graph-renderer-eval/csp.html` loads a page under that exact policy:

```json
{
  "directNewFunction": "blocked: EvalError",
  "functionPlotFn": "failed: EvalError: Evaluating a string as JavaScript violates the following Content Security Policy directive",
  "functionPlotPoints": "failed: Cannot read properties of undefined (reading 'eval')"
}
```

Three consequences:

1. `function-plot`'s `fn` path is **not usable in production**, regardless of preference.
2. Its `points` path does not avoid the sampler in 1.26 — the `polyline` graph type always
   samples via `d.fn`; only `scatter` consumes `points`, and that draws dots. Feeding it
   polylines required registering a custom graph type: writing the renderer ourselves.
3. Shipping JSXGraph would make the CSP file's "no eval in the bundle" statement false. That
   is a documentation/security regression in a project whose M2 milestone was hardening.

Additional grammar mismatch found in function-plot's engine (measured directly against
`built-in-math-eval`): `log(100)` = 4.605 (natural), `ln` is **undefined**, `^` is power,
`2x` is implicit multiplication. M7.1 §8.3 defines `log` as base 10 and `ln` as natural — so
a teacher's `log(x)` would silently mean a different function.

---

## 8. Integration analysis

Assessed against the actual application, not a greenfield page.

| Concern | Finding |
| --- | --- |
| **React / TypeScript** | All three fit behind the M7.1 adapter (mount → draw → destroy). JSXGraph ships its own `index.d.ts` (large, accurate enough to be useful). function-plot's `dist/index.d.ts` is ~40 lines and does **not** type the `points` data type, so its API is effectively untyped. Native is plain TS with no types to trust. |
| **Classroom layout** | Graph cards are DOM overlays positioned in board coordinates, exactly like `EquationBoardLayer`. No Excalidraw internals touched; no new canvas layer. All three work in that model. |
| **Coordinate model** | The board has pan/zoom of its own. A graph card must not fight it: the card owns its own pointer/wheel events and stops propagation. Native and function-plot needed explicit `wheel`/`pointerdown` handling; JSXGraph attaches its own and would need the same containment. |
| **Multiple graph objects** | Independent adapter instances, one host element each. All three fine. JSXGraph needs a unique container id per board (it derives ids from the element). |
| **Teacher editing / student viewing** | A `readOnly` flag disables pointer handlers and the editor. Identical for all three. |
| **Lesson restoration** | The card is rebuilt from `GraphSpec` + stored view. Nothing rendered is persisted, so restoration is a re-render. All three fine; function-plot must be given a fresh target element (chart cache keyed by id). |
| **PDF export** | See §6. Native is the only candidate whose export is a re-renderable, self-contained document. |
| **Accessibility / keyboard** | JSXGraph adds 42 focusable elements inside the card — a real a11y surface, but also a 42-stop tab trap between the card and the next control. Native and function-plot contribute nothing, so keyboard support is ours to design (arrow-key pan, `+`/`-` zoom, `aria-label` describing the plotted functions). None of the three is accessible out of the box; only one makes it harder. |
| **3D later** | None of these three is a 3D renderer. ADR-005 reserves Plotly for surfaces and Three.js for custom geometry. Choosing a 2D library now does not constrain the 3D choice, provided the `kind` union from M7.1 stays intact. |

---

## 9. What the prototype found in the M7.1 contract

The shared sampler was written to M7.1 §8.6: drop a sample when it is non-finite or when
`|y|` exceeds the magnitude cut. On the first run, **`1/x` produced one run and `tan(x)`
produced one run** — both curves were drawn as a single polyline straight through their
asymptotes.

Reason: with an even sample count, `x = 0` is never sampled exactly, so `1/x` yields
`-96` then `+96`. The magnitude cut (10⁴ for a 20-unit viewport) never fires. `tan(π/2)` in
IEEE is `1.6e16`, but the neighbouring sample is `~96`, which is also under the cut.

The fix, now in the prototype and recorded as a correction to M7.1, is a **pole-straddle
rule** on top of the magnitude cut: break when two adjacent samples have opposite signs,
both sit outside a quarter of the visible height, and the jump exceeds half the visible
height. A monotone steep function (`x^5`) has no sign flip and is never cut; `floor(x)` has
a small jump and is not cut; `1/x` and `tan(x)` break exactly at the pole. After the fix:
`1/x` → 2 runs, `tan(x)` → 7 runs, and every candidate honours them (paths == runs).

This is the clearest argument for owning the sampler: the same defect would have been
attributed to the library, and would have differed per library.

---

## 10. Integration risks

| Risk | Severity | Mitigation |
| --- | --- | --- |
| Native renderer needs features JSXGraph gives free (log axes, π labels, minor ticks, tangent/integral elements) | Medium | ADR-007 lists explicit reopen conditions; the adapter boundary makes a swap a file replacement, not a data migration |
| Hand-written tick/label layout is subtly wrong at some sizes | Low–Medium | Unit-test `niceStep` over spans from 1e-3 to 1e6; compare against the captured screenshots |
| Export scale differs from on-screen scale | Low | `viewBox` makes scaling explicit; the export path rasterises at the page's pixel density |
| Board pan/zoom stealing graph gestures (or vice versa) | Medium | Card-level `wheel`/`pointer` handlers with `stopPropagation`, tested in M7.6 |
| Keyboard access inside a graph card | Medium | Design in M7.7: focusable card, arrow-key pan, `aria-label` summarising curves; not inherited from a library |
| A future maintainer "just adds JSXGraph" for a feature | Low | ADR-007 records why it was rejected and what would reopen it |

---

## 11. Recommendation

**Ship the native SVG adapter.** Pin nothing; there is no third-party version.

- Adapter: `frontend/src/graph/adapters/nativeSvg.ts` (from the prototype's
  `src/adapters/nativeSvg.ts`, ~200 lines).
- Interface: `GraphRendererAdapter@1` as defined in M7.1 §12.2.
- Contract: `GraphSpec v1`, unchanged.
- Licence: project licence; no attribution requirement introduced.
- Bundle: no third-party bytes.

Why this is not "invented here": the two things a library would buy — expression handling
and sampling — are precisely what M7.1 forbids it to do. What remains is axes, ticks, grid,
labels, polylines and an export format, and the prototype demonstrates all of them at ~200
lines with the fastest draw and the only export that survives a resize.

**If the team prefers JSXGraph** (a legitimate call — it is more capable for Phase 10
interactions), the required mitigations are: pin `jsxgraph@1.14.3`, elect MIT, set
`width`/`height`/`viewBox` on the serialised root before rasterising, decide what to do
about `foreignObject` labels, and amend `security/csp.ts`'s "no eval in the bundle" claim.
Budget +258 KB gzip and ~6.6× the draw time.

---

## 12. Reproduction

```bash
cd <evaluation prototype>   # local development artefact, not committed
npm install            # not part of the production build
npx vite --port 5199

# probe JSON (per candidate)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --disable-gpu --virtual-time-budget=8000 \
  --dump-dom "http://localhost:5199/?v=jsxgraph"

# screenshots
... --window-size=560,520 --screenshot=out.png "http://localhost:5199/?v=native&final=disc"

# CSP claim
... --dump-dom "http://localhost:5199/csp.html"
```

Screenshots captured during the evaluation: `native-multi.png`, `native-disc.png`,
`jsxgraph-multi.png`, `jsxgraph-disc.png`, `functionplot-multi.png`,
`functionplot-disc.png`, and the three raw `probe-*.json` files.

---

## 13. Not done in this batch

- No production graph editor, no `GraphPanel`, no toolbar entry.
- No lesson-schema change, no graph persistence, no `GRAPH_*` WebSocket events.
- No 3D, no polar/parametric, no tracing.
- No new math execution mechanism: the prototype parser is a throwaway subset and is
  **not** the M7.3 expression core (no normalisation table, no limits, no error positions).
