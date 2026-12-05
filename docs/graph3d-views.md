# 3D viewing tools: presets, projections, slices and marks

The tools that make a 3D graph readable rather than merely rotatable: where you can
look from, how the view is projected, what a plane cuts out of a surface, and what a
mark on the screen is actually attached to.

Companion to `docs/graph3d-expressions.md` (the mathematics),
`docs/graph3d-sync.md` (collaboration) and `docs/adr/008-3d-renderer.md`.

---

## 1. Camera presets

| Preset | Looks along | What it is for |
| --- | --- | --- |
| **Top** | `-z` | the XY plane — the 2D view a teacher already knows |
| **Front** | `+y` | the XZ plane — profile of a surface |
| **Side** | `+x` | the YZ plane |
| **Isometric** | equal from all three | a fair first look at an unfamiliar surface |
| **Reset** | the scene's stored camera | back to what the author chose |
| **Free** | anywhere | orbit, pan, zoom |

Snapping is exact: each preset puts the camera on a mathematically meaningful axis,
and `classifyView` reports which preset a pose matches so the card can highlight it.

**Near-axis poses are avoided on purpose.** The top view is clamped to `1e-3`
radians off the pole rather than exactly on it, because a camera whose up vector is
parallel to its view direction has no unique orientation and the view disappears. The
clamp is far below one pixel of visual difference and makes the singular case
unreachable. `camera.test.ts` asserts both the clamp and that the residual offset is
under 1 % of the viewing distance.

---

## 2. Perspective and orthographic

| | Perspective | Orthographic |
| --- | --- | --- |
| Distance affects size | yes | no |
| Parallel lines | converge | stay parallel |
| Reads as | depth, "what it looks like" | a diagram, "what the numbers are" |
| Good for | seeing shape and occlusion | comparing heights and measuring |

The toggle states this where the control is (`title` and `aria-description`), because
the difference is not obvious from a picture and a reader should not have to discover
it.

**A projection is not a cross-section.** Orthographic projection squashes the whole
surface onto a plane and keeps every point, overlapping itself; a cross-section keeps
only the points *on* a plane. One is a way of looking, the other is a subset of the
mathematics. The UI keeps them in different places for that reason: projection is a
button beside the camera controls, a slice is a row in the editor with its own value.

---

## 3. Cross-sections

A slice plane is `x = c`, `y = c` or `z = c`, with `c` movable, and it is part of the
**stored scene** — a cross-section is lesson content, not view state.

Two different computations, and the difference is visible in the result:

| Plane | How the intersection is found | Cost | Reported as |
| --- | --- | --- | --- |
| `x = c` | `(c, y, f(c, y))` — one evaluation per sample | 1 eval/sample | `exact` |
| `y = c` | `(x, c, f(x, c))` — one evaluation per sample | 1 eval/sample | `exact` |
| `z = c` | marching squares on the sampled field | 1 eval/grid corner | `from the grid` |

`z = c` is a level set and has no closed form, so it is recovered from the grid by
finding where the field crosses the value along each cell edge and joining the
crossings. The saddle cases (5 and 10) are resolved by the cell's centre value, which
is what stops the contour crossing itself. The result is the intersection of the
*sampled* surface, accurate to the grid spacing — and the panel says "from the grid"
rather than pretending otherwise.

Verified against closed forms in `crossSection.test.ts`: the level set of
`x² + y²` at height `c` is a circle of radius `√c`, every crossing lies on it to
within the grid spacing, and refining the grid reduces the error.

Undefined regions behave as they do everywhere else: a contour stops at a hole instead
of cutting across it, and a slice that misses the surface produces nothing rather than
an empty-looking line.

### The flat view beside the scene

When a scene has slices, the card splits and the cross-section appears as a 2D plot on
the right. Each slice gets its own small plot rather than sharing axes with the
others, because two slices of one surface at different heights are different curves and
overlaying them would suggest they intersect.

The panel names the two axes it keeps and says that the third is not shown. That is
the depth loss the brief asks to be explicit: a flat view of a 3D curve is easy to
misread as the curve itself.

---

## 4. Coordinate inspection

A click raycasts the rendered geometry. A hit returns the object and a scene
coordinate; re-evaluating the surface at the hit's `(x, y)` gives the height exactly,
so the readout is a point *on* the mathematics rather than a point on a triangle.
Clicking empty background returns nothing and clears the marker — the M8.1 contract is
explicit that empty space must not invent a coordinate.

Because a cross-section is drawn as real geometry, it is pickable like any other
curve: clicking the intersection returns a point on it.

---

## 5. Marks on a 3D scene

Three kinds, and the distinction is enforced by the type system rather than by a
comment (`graph3d/annotations3d.ts`):

| Kind | Stored as | On orbit | Persisted |
| --- | --- | --- | --- |
| `laser` | screen pixels | follows the pointer | no — expires after 900 ms |
| `screen` | screen pixels | **stays put**; the mathematics moves under it | yes |
| `world` | surface parameters `(u, v)` on a named object | **moves with the surface** | yes |

A world stroke stores *surface parameters*, not scene coordinates, so it stays at the
same place on the surface even when a parameter change moves the surface itself.

`annotations3d.test.ts` measures the difference rather than asserting it: the same
camera change moves a world stroke by exactly as much as its surface point and leaves
a screen stroke byte-identical. There is deliberately **no function that converts one
into the other** — a screen stroke has no surface point, and inventing one at draw
time is precisely the false claim the brief forbids.

**Status of the drawing UI.** The model, the projection rules and the pruning rules
are implemented and tested. A pen tool that draws on the card is not yet wired to it,
so in this build the marks are not yet creatable from the interface; that is the one
piece of M8.7 left open and it is stated here rather than implied.

---

## 6. Performance

- A slice is recomputed on every build, and a build happens on every edit. `z = c`
  costs one evaluation per grid corner (32² = 1 024 for a default surface), `x = c`
  one per sample.
- The renderer still draws on demand: a slice move marks the scene dirty and
  schedules exactly one frame. The browser suite asserts an idle card draws ≤ 2 frames
  in 700 ms.
- Slice work is bounded by the surface resolution, which is itself capped at 192 per
  axis by validation, so a slice cannot be made arbitrarily expensive.

---

## 7. Where the code lives

| Concern | File |
| --- | --- |
| Cross-section mathematics | `frontend/src/graph3d/crossSection.ts` |
| Annotation model | `frontend/src/graph3d/annotations3d.ts` |
| Camera presets and projections | `frontend/src/graph3d/camera.ts` |
| Flat cross-section plot | `frontend/src/components/Graph3D/CrossSectionPanel.tsx` |
| Slice controls | `frontend/src/components/Graph3D/Graph3DEditor.tsx` |
| Slice persistence | `backend/app/graph3d/schemas.py`, `validate.py` |
