> Current M8 classroom behavior: the host presents ordinary 2D navigation and 3D
> changes automatically. Settled views are retained for new arrivals and reconnects;
> the authored 3D definition camera is not changed. Participants choose **Explore privately**
> before changing their own camera, then **Follow class** to rejoin. In a detached view, camera-fixed marks
> are not shown against unrelated geometry; surface-anchored marks still project
> normally. These rules supersede older descriptions of an opt-in-only broadcast.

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

| Plane | How the intersection is found | Panel label |
| --- | --- | --- |
| `x = c` | Evaluate `(c, y, f(c, y))` at samples on y | Expression samples |
| `y = c` | Evaluate `(x, c, f(x, c))` at samples on x | Expression samples |
| `z = c` | Marching squares with evaluated edge probes | Approximate grid contour |

Vertical sections share the parametric discontinuity checks. Their points use direct
expression evaluations and their chords approximate the curve between samples.
Horizontal sections use the surface interval checks before refining an edge crossing.
Saddle cases evaluate the centre to choose the connections. Each two-point segment
is one cell's contribution, so segment boundaries are independent of discontinuities.

The tests verify the endpoints and chords against analytic parabolas, circles,
sphere sections and saddles. They also check that reciprocal poles create gaps
and cannot produce a false zero contour.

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

A click first intersects a drawn primitive inside the visible box. Mesh picks
report an approximate x and y and re-evaluate the surface or plane expression at
that location. Curve and cross-section picks report approximate positions on the
drawn segments. Point picks use the stored vertex coordinates, displayed at the
readout's rounded precision. A miss clears the marker.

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
are implemented and tested. Drawing is wired to the shared primary toolbar (M8.U4):
with a 3D card selected and a drawing tool active, the contextual control offers
*Draw over graph* (screen marks) or *Attach to surface* (world marks), and the gesture is
routed to this layer. Both spaces are also exported into the PDF (M8.C4). What the
model still cannot do is convert a screen mark into a surface mark, by design.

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


### S8 renderer limits and recovery

Live board views allocate WebGL only near the visible canvas, and release it
after a short offscreen delay. Up to six normal views render together, with two
further live slots reserved for the editor and expanded view. When a slot is
unavailable a card can be panned into view after other cards leave, or expanded.
Each renderer keeps at most 64 tick/axis label textures and only evicts inactive
labels. A lost driver context attempts to restore without losing the stored
camera or graph; if necessary the viewport makes a fresh renderer and offers
Retry. PDF export uses a single temporary renderer at a time.

Camera state uses a finite position, target, and independent up vector, with
1°–120° field of view. Exactly vertical older shared views receive a stable
up vector; unusable distances and out-of-range positions are rejected. A camera
change is not a graph revision.

### What a tangent plane establishes

The displayed plane is a numerical estimate through a finite surface point. Its axial gradient must predict centered differences in three independent oblique directions; one-sided trends must also agree across a sequence of noncommensurate radii. Height affects only the estimated subtraction error, not the admissible local shape. A boundary, persistent cusp, depleted work budget or insufficient precision shows no settled plane. A finite test cannot prove differentiability in every direction.
