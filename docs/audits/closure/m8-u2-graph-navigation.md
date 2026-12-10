# M8.U2 — Correcting 2D/3D navigation and coordinate inspection

**Status:** implementation complete; browser evidence for the navigation paths comes
from `e2e/navigation-2d3d.spec.mjs`, which measures painted pixels and the reported
view rather than asserting on code.

This batch was first built on `m8u2-experimental` and then cherry-picked onto
`experimental` (five commits). This report covers that work plus the follow-up pass
that finished the range modes, inspection and the regression tests.

## 1. 3D zoom

The defect: zoom dollies the camera, but an orthographic camera's apparent scale is
entirely its frustum, and the frustum was rebuilt only on resize — so wheel zoom in
orthographic moved no pixels. Fixed by rebuilding the frustum on every camera
change, for both projections.

Everything zoom goes through is covered: the ± buttons, wheel and pinch, keyboard
(`+`/`-`), expanded view, and Fit/Reset. The wheel handler is attached natively
(non-passive) so it prevents page scroll, and it stops propagation so an ordinary
graph zoom cannot zoom the whiteboard underneath it.

## 2. 2D Fit and aspect ratio

`frontend/src/graph/fit.ts` fits content bounds into the plot's **inner** area, then
expands the smaller axis so both axes share one scale — one pixel per unit on x
equals one on y, so `y = 2x` is drawn at twice the slope of `y = x`.

`lockAspect` (default on) is the existing advanced option for independent x/y
scaling; with it off the fit stretches each axis to the content, which is what a
teacher wants for, say, a time series against a temperature.

Tests in `frontend/src/graph/fit.test.ts` cover: slope preserved on a wide plot;
steep and shallow content; `y = 0.01x` and `y = 100x`; a restricted domain; a
constant; two curves of very different sizes; a circle through its branches;
repeated Fit with no drift; and the asymptote case at the numeric budget. That last
one is a documented limit rather than a guarantee: equal scale for content ±1e6
would need an x window of ±1.5e6, past the 1e6 domain limit, so the window stays
finite and inside the budget instead of being drawn outside it.

## 3. Range modes

Three modes, stored per graph and per scene, with the pre-mode behaviour as the
absent default so old lessons keep their semantics:

| mode | 2D | 3D |
| --- | --- | --- |
| `auto` | frames the defined curves | derives the box from sampled geometry |
| `fixed` | window and aspect locked to the stored range | camera target held in the box; zoom-out stops at the wall |
| `explore` | free pan/zoom within the numeric budget | surfaces resampled over what the camera can see |

- **Wire compatibility.** `rangeMode` is optional on the server. A spec stored before
  this batch serialises without the key, byte-identically; readers treat absent as
  the pre-mode behaviour (`explore` for 2D, `fixed` for 3D). `dump_spec` deletes the
  key when it is unset, which is what keeps the round-trip test meaningful.
- **3D auto** (`frontend/src/graph3d/autoRange.ts`) takes x/y from declared domains
  and evaluated points, and a 2 %-to-98 % percentile window of finite z samples, so a
  pole's runaway tail is cut instead of flattening the interesting part of the
  surface. Undefined regions contribute nothing.
- **3D explore** (`visibleWindow` in `graph3d/camera.ts`) uses the same
  `distance · tan(fov/2)` extent the orthographic frustum uses, scaled by 1/sin(polar)
  clamped at 3× so a horizon view cannot ask for an unbounded resample, and clamped to
  the coordinate budget. `buildScene` samples the intersection of that window with
  each object's declared domain — explore never draws outside a declared restriction.
  The canvas debounces the resample (140 ms), draws an interim half-resolution pass,
  follows with a full pass 500 ms later, caches up to 8 results keyed by definition,
  window and scale, and cancels stale work by clearing the timers on every camera
  change. Same inputs always produce the same scene, so a cached result and a fresh
  one are identical.

## 4. Coordinate inspection

- **Pointer hover** (3D, new): a throttled raycast under a resting pointer produces a
  60 ms readout that is `aria-hidden` — an announcement per pointer sample would flood
  a screen reader. Hover is suppressed during orbit and pinch, because the camera is
  moving and the pointer is not asking a question.
- **Click to pin** (3D): unchanged behaviour, now marked `pinned`, so only it is a
  live region (`role="status"`). A pin is dropped when the scene rebuilds, so a stale
  coordinate cannot outlive the geometry it described.
- **Keyboard** (3D, new): `i` places a cursor at the camera target and the arrow keys
  move it (shift for larger steps) instead of rotating; Escape leaves the cursor
  before it clears a pin. The canvas's accessible name lists the keys.
- **2D** inspection already worked from the pointer and the keyboard; it is unchanged.

## 5. Verified this pass

| check | result |
| --- | --- |
| `npx vitest run` (frontend) | 67 files, 1600 tests passed |
| `npx tsc -b` | exit 0 |
| `npm run build` | built, only the long-standing chunk-size warning |
| `npx oxlint` | 0 errors, 16 warnings (pre-existing compiler advisories) |
| backend `pytest -q` | 1212 passed, 18 skipped |
| browser at 390 / 768 / 1440 | `/`, `/dashboard`, `/login`: no console errors, no page errors, no failed requests, no horizontal overflow, no clipped or low-contrast text |

The 3D zoom and Fit evidence is measured in `e2e/navigation-2d3d.spec.mjs`: painted
pixels before and after wheel zoom in both projections, and the view the card
reports after Fit.

`node e2e/run.mjs` reaches **45 PASS, 0 FAIL**, then aborts waiting for the
cross-section panel (`[data-graph3d-cross]`) after a slice is added and saved. That
abort is the same one recorded in the M8.U6 run, so it predates this batch and is
not claimed as fixed here. Everything up to it passes, including wheel zoom in both
projections, the presets, reset, orbit, surface picking, empty-space clicks, and the
per-curve restriction reaching a participant.

## 6. Known limits, stated plainly

- Auto range is a **view**, not the function's range. It is a percentile window, and
  the editor says so.
- Explore resamples only within each object's declared domain. Zooming past a
  restriction shows empty space, not more surface.
- Equal scale cannot hold across the whole numeric budget; at the edge the window
  stays finite and inside the budget.
- Upstream spatial canvases expose the plotted geometry only visually. The 3D scene
  has a keyboard cursor and a live readout, but there is no per-object focus order
  inside the canvas itself.
