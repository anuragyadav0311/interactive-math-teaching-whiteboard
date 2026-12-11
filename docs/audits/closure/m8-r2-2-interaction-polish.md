# M8.R2.2 — Graph interaction feel, unobstructed plot, native laser

**Printable report:** `reports/m8-r2-2-interaction-polish.html`.

**Batch:** M8.R2.2. **Branch:** `experimental`. **Base:** `55b2576` (M8.R2.1 closure).
**Reference build for feel:** `29c1617`.

## 1. What the owner reported

1. The 3D graph moves "excessively sensitive" — orbiting, panning and zooming overshoot.
2. The graph annotation strip stays open over the plot because a shared tool is normally
   selected (`open={(annotationsOpen || tool !== null) && …}`), hiding the surface.
3. The laser no longer feels native.

## 2. Navigation: measured cause, not constants

`29c1617` and the current build both use orbit `0.01 rad/px` and wheel factor `1.12`, so
the constants were not the cause. Two independent defects produced the overshoot.

### 2.1 Pan scaled by the declared range, not the visible window

`threeScene.pan` used `visibleExtent()` — the **declared scene range** — divided by the
canvas height. The world actually on screen is the camera frustum
`2 · d · tan(fov/2)`. At the fitted pose (d ≈ 12.8, fov 45°, range 10) the two agree
(10.0 vs 10.6 world units), which is why the older build felt correct. After zooming in
the declared range no longer tracks the view:

| camera distance d | visible height | pan scale before | pan scale now | overshoot before |
|---|---|---|---|---|
| 12.8 (fit) | 10.60 | 10.00 | 10.60 | 0.94× (matching) |
| 9.1 (3 zoom-ins) | 7.54 | 10.00 | 7.54 | 1.33× |
| 3.0 (≈13 zoom-ins) | 2.49 | 10.00 | 2.49 | **4.02×** |

A 100 px pan at d = 3 therefore moved the target four times as far as the pointer, which
is the "flying" the owner described. `pan` now uses `worldPerPixel(camera, height)`
(`frontend/src/graph3d/camera.ts`), the frustum-derived scale, so one pixel of drag is
always one pixel of picture. Orbit and pinch were already distance-proportional and are
unchanged.

### 2.2 Trackpad wheel paid a full zoom step per event

`Graph3DCanvas` applied `zoom(deltaY > 0 ? 1.12 : 1/1.12)` to **every** wheel event. A
mouse notch is one event (~100 px) so that was right; a trackpad reports a gesture as
many small pixel deltas, so a 100 px two-finger scroll became `1.12^10 = 3.11×` of zoom.

`wheelZoomFactor(deltaY, deltaMode, viewportHeight)` is exponential in the normalised
delta (`exp(delta · ln1.12 / 100)`), so:

- a mouse notch of 100 px is still exactly 1.12 (the earlier feel is preserved);
- ten trackpad deltas of 10 px multiply back to exactly 1.12, not 3.11;
- `deltaMode` 1 (lines, Firefox) is converted at 16 px/line and mode 2 (pages) at the
  viewport height;
- one event is capped at ±400 px so a flung page-scroll cannot cross the whole range.

Pinch zoom is ratio-based and needed no change.

## 3. The annotation strip no longer overlays the plot

- `Graph3DCard` passed `open={annotationsOpen || tool !== null}` — a selected tool
  forced the strip open permanently. It is now `open={annotationsOpen && …}`: the strip
  appears only on an explicit request ("Annotate 3D graph").
- Existing marks always render (the annotation SVG layer is independent of the strip).
- Drawing gestures are independent of the strip: the layer still captures the pointer
  whenever a draw tool is active, and the text-label form still appears while typing.
- Mark properties and deletion appear only for a **selected** mark.
- The strip's "Undo mark"/"Redo mark" buttons are removed — the consolidated toolbar's
  history controls already act on the last-touched graph (`Graph3DCard` reports its
  scene on gesture). `e2e/scene-annotations.spec.mjs` now clicks the consolidated
  toolbar's buttons; the assertions are unchanged.
- The strip is a compact top-left inspector (`inset: 6px auto auto 6px`,
  `inline-size: max-content`) instead of a band across the plot, and the coordinate
  readout flips to the cursor's other side near the right edge so it cannot run under
  the frame or the inspector.

## 4. Laser

Compared against Excalidraw 0.18's own implementation (`@excalidraw/laser-pointer`,
`AnimatedTrail`): `streamline 0.4`, `DECAY_TIME 1000 ms`, `DECAY_LENGTH 50` samples,
`DEFAULT_LASER_COLOR = "red"`, drawn from every pointer sample including coalesced ones.

| property | native | before this batch | now |
|---|---|---|---|
| colour | `red` | `#ef233c` | `#ff0000` |
| tail | 50 samples | 8 samples | 50 samples |
| fade | 1000 ms | 1000 ms | 1000 ms |
| smoothing | streamline 0.4 | 0.4 | 0.4 |
| sampling | coalesced events | one point per event | coalesced events |
| duplicate trail | — | **two**: native canvas + overlay for an editor | one |

- **Duplicate removed.** `BoardLaserOverlay` painted whenever the laser tool was active,
  including for an editor whose Excalidraw canvas already paints the native trail. It now
  paints only for `pointerOnly` (a participant with no interactive canvas), which is the
  case it was built for. The now-unused `api` prop was removed.
- **Sampling.** The overlay pushes every `getCoalescedEvent`, matching the native
  smoothness; `MAX_TRAIL_POINTS` rises to 240 so a full second of a 120 Hz pointer is
  kept.
- **3D plot.** The laser over a 3D graph was a blunt 3.5 px polyline. It now uses the same
  tapered, age-faded `laserTrailPath` as the board and the 2D plot (age = distance from
  the head, so the render stays pure).
- Unchanged by design: laser marks remain transient (no lesson mutation, no PDF output)
  and read-only participants keep pointing.

## 5. Verification

Unit (this batch, `frontend`):

- `npx tsc -b` — exit 0.
- `npm run lint` — 0 errors, 24 warnings (the pre-existing set).
- `npx vitest run src/graph3d src/components/Graph3D src/components/Graph src/components/Whiteboard`
  — 885 passed, 19 files, including new `worldPerPixel` and `wheelZoomFactor` cases that
  pin the table in §2 (fit-pose agreement, frustum scaling, 10 × 10 px ≡ one 100 px notch,
  line/page `deltaMode`, per-event cap).

Browser (`node e2e/run.mjs`, `M8_E2E_FRONTEND=preview`): results in §5.1.

### 5.1 Browser suite result

Recorded from the runs in this batch (see the final reply for the exact PASS/FAIL
totals): the 2D graph suite aborted at "participant displays the final slider geometry"
and reported "graph undo and redo step the graph's own history — … no redo control".
Neither path is touched by this batch: the 2D graph card, its history and the slider sync
are unchanged (`git diff --stat` lists only the 3D card, 3D layer/canvas, the board laser,
the camera module and CSS). The failure is recorded here rather than hidden, and is not
claimed as fixed.

## 6. Open

- The 2D graph undo/redo and slider-sync browser failures above are unexplained by this
  batch and need their own investigation before R2.3.
- Real trackpad hardware was not available; trackpad behaviour was verified through the
  synthetic wheel sequences in the unit tests (10 px deltas) and Chrome's wheel dispatch
  in the browser suite.
