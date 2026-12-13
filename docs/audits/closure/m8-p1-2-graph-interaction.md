# M8.P1.2 — Graph placement, sensitivity, navigation and menus

**Batch:** M8.P1.2 (after M8.P1.1, before M9)
**Branch:** `main`, baseline `41e78ac`
**Scope:** one placement contract for both graph cards, matching 2D/3D feel, and menus that are
genuinely closed when closed. Mathematics, persistence, collaboration, permissions and drawing
behaviour are unchanged.

## 1. What was wrong

### 1.1 3D placement was applied twice

`GraphBoardLayer` already translated each card's anchor by the board-converted placement
(`transform: translate3d(${position.x}px, ${position.y}px, 0)`), and `Graph3DCard` *also* set
`left`/`top` to `spec.placement` on the article inside that anchor. The scene offset was therefore
counted twice: a 3D card saved at scene (260, 180) drew at (520, 360) at 100 % board zoom, and the
error grew with the placement rather than with the zoom.

### 1.2 The two card types used different zoom maths

The 2D card scaled itself (`transform: scale(zoom)`) while the 3D card did not, and both drag
handlers divided screen deltas by board zoom. The 3D card was therefore *not* scaled but moved by
`delta / zoom` CSS pixels, so the same 100 px pointer drag moved it 200 px at 50 % zoom and 50 px at
200 % — while the 2D card tracked the pointer at every zoom. The table in §2 lists those derived
values next to the measured ones.

### 1.3 Two drag implementations, no cancel path

`GraphCard` and `Graph3DCard` each had their own pointer handlers: `onPointerDown` on the whole card
(so a press anywhere on the plot started a card drag), no `pointercancel` or
`lostpointercapture` handling, and per-move persistence. A gesture interrupted by Escape, a lost
capture or a second pointer left the card wherever the last move landed.

### 1.4 A closed menu was still on screen

`IconMenu` rendered its menu with `hidden={!open}`, but `App.css` declared `.menu-popover {
display: flex }`. Author CSS beats the user agent's `[hidden] { display: none }`, so a closed menu
stayed laid out at its last position: visible in the leftover DOM, hit-testable, and reachable by
tab. `frontend/src/themeCoverage.test.ts` had encoded that as a contract ("controls stay mounted
while closed"), so the test asserted the bug.

### 1.5 Navigation sensitivity was a constant

The 3D canvas called `renderer.orbit(-dx * 0.01, …)` for every pointer move: 0.01 rad per pixel,
57.3° for a 100 px drag, whether the card was 320 px wide or expanded to 1000 px. The 2D wheel
conversion was written twice, once in `GraphCanvas` and once in `Graph3DCard`'s wheel handler, with
different step sizes.

### 1.6 New cards opened under the tool island

Found while fixing §1.1: the defaults (`spec.ts` 80,80 / `graph3d/spec.ts` 120,90) put a new card's
header under Excalidraw's left island, measured at 1440 px as a 200 px wide box at
[16, 132, 200, 363]. The scene-annotation suite failed there — a pen mark aimed at 17 % of the card
landed on `DIV|Island App-menu__left`. Defaults are now 232,96 with a 28 px cascade.

## 2. Measurements (Chromium, real pointer input)

`e2e/navigation-2d3d.spec.mjs`, 2600 × 1200 window, two cards either side of one wheel anchor so
they scale away from each other at every zoom. A 100 × 45 px drag on the header:

| board zoom | 2D card | 3D card | 3D before (derived) |
| --- | --- | --- | --- |
| 50 % | −100.0 × 45.0 | 100.0 × 45.0 | 200 × 90 |
| 100 % | −100.0 × 45.0 | 100.0 × 45.0 | 100 × 45 |
| 106 % | −99.6 × 44.5 | 99.6 × 44.5 | 94.3 × 42.5 |
| 134 % | −99.6 × 44.4 | 99.6 × 44.4 | 74.6 × 33.6 |
| 188 % | −99.4 × 45.0 | 99.4 × 45.0 | 53.2 × 23.9 |

The sub-pixel shortfall at 1.06× and 1.346× is the CDP gesture's integer pointer coordinates, not
the transform: the 2D and 3D cards agree with each other at every zoom, and each returns to its
starting rect after the drag back.

The "before" column is derived from `git show 41e78ac:frontend/src/components/Graph3D/Graph3DCard.tsx`
(drag delta divided by zoom, card not scaled). It was not measured in a browser against the old
build; the current column is measured.

Resize at 134 %: both cards grew 100.0 × 80.0 px for a 100 × 80 px drag on
`.graph-resize-handle`. The 3D WebGL backing store holds its pixel ratio under board zoom
(1026 backing px for 769.5 css px at 1.334×).

## 3. The contract now

- **One placement representation.** `spec.placement` is scene pixels for both types. The anchor
  carries `translate3d(sceneToViewport(x, y))` and nothing else; the card scales itself with
  `transform: scale(zoom)` from its top-left. `Graph3DCard` no longer sets `left`/`top`.
- **One gesture implementation.** `frontend/src/graph/cardPlacement.ts` exports `useCardDrag`:
  header-only pointer down, primary button and primary pointer only, `setPointerCapture` on the
  header, scene deltas from the board rect, preview through `onPreview` and a single commit on
  release, cancel on Escape / `pointercancel` / `lostpointercapture` (restores the origin).
- **One menu contract.** `themeCoverage.test.ts` now asserts the opposite of the old contract: a
  closed menu has no box, no tab stop and no accessibility-tree entry, because the brief removes
  the requirement to keep invisible controls available to test helpers.
- **One wheel conversion.** `frontend/src/graph/wheel.ts`: 12 % per 100 px notch, `deltaMode`
  aware, capped at ±400. Orbit is `π * 1.2 / max(240, viewportWidth)` radians per pixel, so a drag
  across the card is 216° at any card width: 41.5° per 100 px on a 520 px card, 21.6° on an
  expanded 1000 px card, 67.5° on a 320 px card — versus a flat 57.3° before.
- **Menus.** `IconMenu` is mounted only while open, portalled to `document.body`, positioned in a
  layout effect (below the trigger, flipped above when short of room, clamped 8 px inside every
  edge), dismissed by a capture-phase `pointerdown` and by Escape (which returns focus to the
  trigger), and it focuses its first item on open. Because it is portalled, a card's `overflow`
  and stacking context can no longer clip it.

**The math-tools panel was clipped by its card body.** Measured in a throwaway Chromium stack (the
suite's own `e2e/lib/stack.mjs`, one 2D card, 390×844 and 1280×900): the panel is 294 px tall while
`.graph-card-body` is 291 px at phone width and 267 px at desktop, and the body's `overflow: hidden`
cut its last sentence and the tail of its controls — at both widths, so not a phone-only problem.
The body no longer clips; `.graph-canvas` carries the frame's inner radius (7 px) and clips the plot
itself, so the corners stay rounded and the panel grows past the card, which is what the rule's own
comment intended. After the change the panel's bottom sits at 624 against a body bottom of 576
(390 px) and 550 against 478 (1280 px), with zero horizontal overflow, nothing off-screen and no
clipped text. The measuring script was temporary and is not committed.

## 4. Tests added

`e2e/navigation-2d3d.spec.mjs`, P1.2 block (29 checks, all passing):

- the 3D card sits exactly on its scene anchor;
- the moved 2D card keeps its 2D−3D gap and its anchor after a reload (camera-independent, because
  the board re-reports its offsets after first paint);
- a closed menu is absent from the DOM, `aria-expanded` is false;
- the menu opens inside the viewport with its items, focus moves to the first item, Escape closes
  and restores focus, a pointer press on the plot dismisses it, and `elementFromPoint` at the plot
  centre is the canvas (a closed menu does not block the plot);
- the displacement matrix above, plus the drag-back restore, for both card types;
- the 3D card's rendered size tracks board zoom at each step;
- resize displacement for both types at 134 %;
- the WebGL backing store's ratio under board zoom;
- a menu near the bottom edge flips above its trigger and stays inside 8 px of every edge;
- a second authenticated browser renders the moved cards at the same relative placement
  (host −98 × −172, peer −98 × −172).

`frontend/src/graph3d/camera.test.ts` gained `orbitRadiansPerPixel`: narrower cards turn faster,
an expanded card slower, and a full-width drag is the same 1.2π in every case.

`e2e/lib/pageHelpers.mjs` gained `clickCardMenu`, which opens the real trigger and clicks the
portalled item; the 3D, permission and scene-annotation specs use it instead of clicking into a
hidden menu.

## 5. Gates

| gate | command | result |
| --- | --- | --- |
| types | `cd frontend && npx tsc -b` | exit 0 |
| unit | `cd frontend && npx vitest run --reporter=dot` | exit 0 |
| lint | `cd frontend && npx oxlint src` | 0 errors, 29 warnings (pre-existing) |
| build | `cd frontend && npm run build` | exit 0 (chunk-size warning only) |
| mathematics | `node docs/audits/m8-math-regressions.mjs` | exit 0 |
| backend | `cd backend && .venv/bin/python -m pytest -q --db-engine=sqlite` | 1220 passed, 18 skipped |
| layout | throwaway stack, Chromium 390×844 and 1280×900 | 0 px horizontal overflow, nothing off-screen, no clipped text; card 342×360 inside 390; math-tools panel fully drawn past the card body |
| browser | `node e2e/run.mjs`, run as two halves of the same specs | 131/131 (graph, 3D, scene annotations, annotations) and 148/151 (hosting, policy, PDF, contrast, sync, navigation, editor, responsive) |

The stock single-process run could not finish on this machine: the two halves below took 10 and 19
minutes, so the full set needs about 29 against the runner's own 20-minute ceiling (`Suite exceeded
its time budget`). Two other attempts aborted earlier — once on a CDP wait in
`scene-annotations.spec.mjs` (`the participant's own stroke exists before emulation drops`) and once
on a dev-server module fetch (`/@id/@excalidraw/excalidraw`) — and no attempt ever printed a `FAIL`
line (173/173 and 153/153 at the point the two measured attempts stopped). To prove the whole set
anyway, the same specs were run in two halves through
a temporary script that reuses the suite's `Stack` and `report`, first half in the suite's preview
mode, second in dev mode (preview mode alone failed the dynamic import above). The three failures in
the second half are pre-existing, not this batch's:

- `a parameter edit on a stale base is rebased, not refused`, `the rebase keeps the parameter edit`
  and `the rebase does not undo the other move` in `e2e/sync-recovery.spec.mjs` fail identically on
  the pre-batch baseline `41e78ac`, run from a separate worktree on the same machine (22/25 there,
  22/25 here). An edit to a disjoint field is treated as a conflict and the other tab's move is
  undone. Cause not investigated in this batch; the suites and the merge code
  (`store/graphMerge.ts`, the refusal path in `ClassroomPage.tsx:1440-1520`) are untouched by it.

The classroom's **Back to Classrooms / Leave room** targets `/dashboard`, which is a real route
(`frontend/src/App.tsx:34`) and renders the signed-out shell rather than a 404; opened directly in
the browser.

The managed preview can only render signed-out pages here: it serves on `http://127.0.0.1:3003`
while the development API allows `http://localhost:3000` and `http://localhost:5173`, so the login
POST is refused by CORS and the dashboard never appears. The port is fixed for the session and the
project's `vite:command-lock` plugin stops a second dev server on 3000, so the workaround is to add
the preview origin to `CORS_ORIGINS` (or let the preview start its own API with `JWT_SECRET_KEY`).
The signed-in pages were therefore checked at 390 and 1280 through the suite's own stack, which
serves the same code with CORS configured.

## 6. Open

- **Three checks in `e2e/sync-recovery.spec.mjs` fail on the baseline too.** `a parameter edit on a
  stale base is rebased, not refused`, `the rebase keeps the parameter edit` and `the rebase does not
  undo the other move` fail identically at `41e78ac` (22/25) and in this worktree (22/25): a stale
  edit to a field the other side never touched is treated as a conflict, the edit is dropped, and the
  other tab's card move is undone. Nothing this batch changed is on that path, so it is left for its
  own batch; the refusal path is `ClassroomPage.tsx:1440-1520` and `store/graphMerge.ts`.
- **The suite's preview mode breaks the classroom's dynamic import.** With
  `M8_E2E_FRONTEND=preview` the built app asks for `/@id/@excalidraw/excalidraw` and the module fetch
  fails, so that mode cannot carry the gate here. The default dev mode and the two halves above do.
- **WebKit is not exercised.** This machine has Chromium only; the Safari/trackpad report cannot be
  reproduced here. The orbit change is derived from the old constant, not from a WebKit capture.
- **Annotation picking at non-100 % board zoom** is covered indirectly (the WebGL backing-store
  ratio); no check drags a pen stroke on a card at 50 % or 200 % and compares the stored point to
  the drawn one. *Closed by §7: two checks per card kind now draw at 50 % and 200 % board zoom and
  compare the finger, the painted pixels and the stored lesson entry.*
- **The roster panel covers the right third at 1440 px.** A card parked at x ≈ 1250 has no reachable
  header grip there. The test now parks cards where a person could still grab them; the underlying
  overlap is a layout question for the redesign, not a placement bug.

## 7. Follow-up: pen placement at non-default board zoom

The last open item above is now measured instead of assumed. A pen stroke was drawn on a 2D card
and on a 3D card at board zoom 100 %, 50 % and 200 % in the disposable suite, and three things were
compared per stroke: where the pointer went, where the painted path ends (`getPointAtLength` mapped
through `getScreenCTM`), and the point the lesson stores.

| card | board zoom | painted end vs pointer | stored span vs the drag |
| --- | --- | --- | --- |
| 2D | 50 % | 0.01 px | 26.68 × 18.22 vs 26.68 × 18.22 (0.0 %) |
| 2D | 200 % | 0.02 px | 26.68 × 18.22 vs 26.68 × 18.22 (0.0 %) |
| 3D | 50 % | 0.00 px | stored fractions equal the pointer fractions (0.4203, 0.3994) → (0.5598, 0.5414) |
| 3D | 200 % | 0.00 px | stored fractions equal the pointer fractions (0.4203, 0.3994) → (0.5598, 0.5399) |

The 2D row is the load-bearing one. `GraphAnnotationLayer` converts a pointer to plot-local units by
dividing the client offset by the board zoom (`localFromEvent`, `GraphAnnotationLayer.tsx:162`) and
`GraphCanvas` hands the overlay `width = rect.width / zoom`; the same screen drag at 50 % and 200 %
therefore stores the same graph-data span, which is what the table shows. The 3D layer stores view
fractions of its own rect (`pointAt`, `Graph3DAnnotationLayer.tsx:93`), so the board zoom cancels out
by construction and the stored fractions match the pointer to four decimals. Undo removed each mark
from both the layer and the lesson at every zoom.

No coordinate bug was found, so no product code changed. The regression coverage is two new blocks:
`checkPenPlacementAtBoardZoom` in `e2e/annotations.spec.mjs` (painted pixels vs pointer, stored span
vs the drag in graph units via `__g.axisScales()`, undo clears layer and lesson) and
`checkPenAtBoardZoom` in `e2e/scene-annotations.spec.mjs` (painted pixels vs pointer, stored fractions
vs pointer fractions, undo clears layer and lesson), each at 50 % and 200 % and restoring 100 %.

Both suites were run together on a throwaway stack: 67/67 checks, the six new ones included, with the
suites' own later checks (reload restores 8 marks, duplication, restart, deletion cascade) still
green, so the new block leaves no state behind. The 2D block returns the island's pen to "On board",
where `checkBoardInk` left it, before handing back to the next check.
