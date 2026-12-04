# The graph editor (M7.4)

The frontend half of M7: a teacher creates, edits and shares 2D function graphs as
first-class board objects.

Contract: `docs/graphs.md`. Renderer decision: `docs/adr/007-graph-renderer.md`.
Backend: `backend/app/graphs/`.

---

## 1. What was built

| Concern | Where |
| --- | --- |
| Expression grammar, evaluation | `src/graph/expr.ts` |
| Sampling, discontinuities | `src/graph/sampler.ts` |
| Scene building (SVG primitives) | `src/graph/scene.ts` |
| Spec validation, factories, templates | `src/graph/spec.ts` |
| Revision and collection rules | `src/store/graphs.ts` |
| Rendering | `components/Graph/GraphCanvas.tsx` |
| Card chrome, drag, resize, sliders | `components/Graph/GraphCard.tsx` |
| Board overlay, positioning | `components/Graph/GraphBoardLayer.tsx` |
| Create/edit dialog | `components/Graph/GraphEditor.tsx` |

No third-party graphing dependency: `frontend/package.json` is unchanged, as
ADR-007 decided. The graph code adds **~26 KB gzip** to the classroom entry chunk
(742 → 767 KB).

## 2. The rendering pipeline

```
GraphSpec ──► sampler ──► SampleRun[] ──► buildScene ──► SVG primitives ──► React
              (ours)      (polylines)     (pure)          (lines/paths/text)
```

Three deliberate properties:

1. **The renderer never sees an expression.** It receives polylines, so it cannot
   re-sample and cannot disagree with the discontinuity rules.
2. **`buildScene` is pure and DOM-free**, so "does `1/x` break at the axis" is a
   unit test, not a screenshot review.
3. **Sampling does not depend on board zoom.** The sample count comes from the
   card's width in *scene* units, so panning or zooming the canvas never re-samples
   and the curve never shimmers.

### Discontinuities

Two rules, both in `sampler.ts` (see `docs/graphs.md` §2 and the M7.2 report):

- **magnitude cut** — drop a sample that is non-finite or absurdly far outside the
  viewport;
- **pole straddle** — break when two adjacent samples have opposite signs, both sit
  outside a quarter of the visible height, and the jump exceeds half of it.

Measured result, observed in a headless browser during M7.4 verification:
`1/x` renders as 2 branches, `tan(x)` as 7, and `x^5` (steep but monotone) is never
cut.

## 3. The card

A graph is a board object with scene-coordinate placement, like an equation card:

| Element | Behaviour |
| --- | --- |
| Header | Summary (`y = 2x + 3`, `3 functions`) doubles as the **move handle** |
| Reset | Restores the default window |
| Edit | Opens the dialog |
| ✕ | Deletes (with the graph's current revision) |
| Plot | Wheel zooms, drag pans, both local to the card |
| Legend | One entry per visible curve |
| Sliders | One per parameter — only when the spec declares `min`/`max` |
| Corner | Resize, clamped to 240×180 … 4000×4000 |

**Parameter controls never invent a range.** If a parameter has no `min`/`max`, the
control is a number input, because a slider needs bounds the spec did not provide.

**A viewer's card is inert.** `.graph-card.is-readonly` sets `pointer-events: none`
so a student can draw and pan underneath it, and it renders no buttons, no sliders
and no resize handle.

## 4. Why graph controls cannot start a drawing action

The layer is `pointer-events: none`; only cards are hit-testable. Inside a card:

- `wheel` calls `preventDefault()` **and** `stopPropagation()`, so a plot zoom does
  not zoom the board;
- `pointerdown` on the plot or the drag handle calls `stopPropagation()`, so no
  selection rectangle starts behind the card;
- the card stops `pointerdown` from reaching the board when it is clicked.

`components/Graph/graphIsolation.test.ts` pins all three, plus the z-index ordering
(graphs above equations) and the absence of any `eval`/`new Function` in the graph
module.

## 5. Permissions

There is no separate graph permission. Graph editing follows board write access:

```
canEditGraphs({ canWrite })  →  canWrite
```

so a laser-only student (`can_write = false`) gets no drag, no resize, no sliders,
no edit/delete. The server re-checks `can_write` on every frame; the UI gate only
prevents offering an action that would be refused.

## 6. Revisions and the socket

The server assigns `meta.revision` and does not echo a mutation to its sender, so
the client advances its own copy optimistically:

| Step | Local | Wire |
| --- | --- | --- |
| Create | stamp `revision: 1` | `GRAPH_CREATED` |
| Edit | `revision + 1` | `GRAPH_UPDATED` with the *previous* revision as `baseRevision` |
| Drag / pan / slider | preview updates state, **no** bump | one commit bumps and sends |
| Server spec arrives | applied only if its revision is ≥ local | `GRAPH_CREATED` / `GRAPH_UPDATED` / snapshot |
| `STALE_GRAPH` | adopt the spec the server returned | — |

Preview and commit are split so a drag is smooth locally but at most one write every
120 ms reaches the socket (the server budget is 10/s). `applyServerGraph` refuses an
older revision, which is what stops a racing snapshot from rolling back an edit.

## 7. Lesson persistence

Graphs are part of the saved scene, not a side channel:

- `LessonScene` gained `graphs`; `getScene`, `sceneSignature` and
  `buildLessonPayload` all include it, so moving a graph or changing its window
  queues an autosave;
- the client now sends `schema_version: 2` **with** `graphs` — the two must travel
  together, because a version-2 save replaces the stored collection;
- restoring a lesson publishes each graph to the live room (`GRAPH_CREATED`),
  exactly as equations are republished, so a later "keep the live board" save cannot
  write a copy with no graphs;
- a lesson whose only content is a graph still restores (`lessonItemCount` counts
  graphs).

## 8. Accessibility

- The dialog is a native `<dialog>` opened with `showModal()`, so focus is trapped
  and Escape closes it; it reuses the app's `classroom-dialog` surface.
- Every control is a real `<button>`, `<input>` or `<label>`; the move handle is a
  button with arrow-key nudging, and its `aria-label` names the graph.
- Validation errors are `role="alert"` and linked with `aria-describedby` to the
  input they belong to; the save button is disabled while any error stands.
- The plot is `role="img"` with a description that names the functions and the
  visible window, so a screen reader gets the mathematical content, not "graph".
- The legend is a list; colours are never the only signal (labels are text).

## 9. Tests

| File | Covers |
| --- | --- |
| `graph/expr.test.ts` (80) | the shared cross-language corpus, precedence, evaluation, injection |
| `graph/sampler.test.ts` (11) | `1/x` → 2 runs, `tan` → 7, no cut for `x^5`, budget, hidden curves |
| `graph/scene.test.ts` (13) | path-per-run, axis pinning, tick formatting, empty state |
| `graph/spec.test.ts` (18) | every template is valid, refusals with codes and paths |
| `store/graphs.test.ts` (17) | revision rules, permissions, lesson signature |
| `components/Graph/graphRendering.test.ts` (23) | real components rendered to markup: controls per role, sliders vs number inputs, empty/error copy |
| `components/Graph/graphIsolation.test.ts` (15) | pointer isolation, no dynamic code execution, permission gates |

`graph/expr.test.ts` reads `backend/tests/fixtures/expression-corpus.json` — the same
file the Python suite reads. Two implementations of one grammar stay honest only if
one corpus has to produce one set of outputs.

## 10. Browser evidence

Four screenshots were captured during verification:

| View | Shows |
| --- | --- |
| cards | three editable cards (plain, parameterised, discontinuous) and one read-only card with no controls |
| discontinuities | `1/x` as two branches, `tan(x)` as seven, at 2× device scale |
| parameter | the same card with `a = 2`, proving a parameter change re-renders |
| editor | the editor: type, templates, expression, domain, parameters, live preview, sticky actions |

They came from a development harness that mounted the **real** components in a
headless browser. `vite build` uses `index.html` as its only entry, so such a
harness never reaches the production bundle — verified by building and checking
that `dist/` contains no harness page.

> **Evidence note.** The browser harnesses and screenshots used for the verification below are local development artefacts and are not committed (they are listed in `.gitignore`). The results were produced by driving the real UI in isolated headless-Chrome contexts against a live backend.

## 11. Limitations

- **PDF export of graphs shipped in M7.5** — see
  `docs/m7-5-integration-report.md`. The plot is re-derived from the spec at export
  scale, so axis labels stay sharp.
- **Wheel zoom is the only zoom gesture.** No pinch/touch, and no keyboard zoom on
  the plot (keyboard users can nudge the card, not the window). Reset is available.
- **`lockAspect` means "zoom both axes together"**, not "enforce 1:1 units" — a view
  saved with a non-square aspect is drawn as saved.
- **Parameter sliders are per card, not a separate panel.** With six parameters a
  card gets crowded; the editor remains the place to manage them.
- **The graph card does not interleave with Excalidraw elements.** It is a DOM
  overlay above the canvas, so a drawn arrow cannot be placed between two graphs'
  z-order. Same limitation as equations.
- **No undo.** Deleting a graph is immediate; the lesson revision history is the only
  recovery path.
