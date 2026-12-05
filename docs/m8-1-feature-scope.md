# M8.1 — Initial supported features and deferred features

Two lists, one rule: **a feature is in v1 only if the prototype demonstrated the
hard part of it.** Everything else is deferred with a reason and a reopening
condition, so the next batch does not have to re-litigate it.

---

## 1. Initial release (M8.2)

Nine features. Each has an acceptance criterion that can be checked in a browser,
because "it works" is not a criterion.

### 1.1 Surface `z = f(x, y)`

- Declared domain per axis, 32–192 resolution per axis.
- Undefined regions become **holes**; poles become **breaks** (architecture §4.5).
- Parameters in the expression, with sliders.

**Acceptance:** `z = sin(x)*cos(y)` on `[-6,6]²` at 96² renders as one continuous
surface; `z = 1/(x*y)` on `[-3,3]²` renders with a visible gap at both axes and no
vertical wall; changing `a` in `a*sin(x)*cos(y)` moves the surface without the card
reloading.

### 1.2 Parametric curve `x(t), y(t), z(t)`

- Three expressions, one `t`, declared `tRange`, 2–5000 samples.
- Drawn as a polyline with the same colour/width/dash vocabulary as 2D curves.

**Acceptance:** a helix `(2.4cos t, 2.4sin t, 1.6sin 2t)` on `[0, 2π]` draws over a
surface and stays attached to it when the camera orbits.

### 1.3 Points `(x, y, z)`

- Literal coordinates, screen-pixel size.
- Labelled in the legend like any other object.

**Acceptance:** a point at `(1, 1, 0.4546)` sits on `z = sin(x)cos(y)` and does not
move when the camera moves.

### 1.4 Coordinate planes as reference objects

- `xy`, `xz`, `yz` by name; general plane by normal + offset is in the contract but
  **only the three coordinate planes are exposed in the v1 UI**.
- Semi-transparent, with an outline.

**Acceptance:** showing `z = 0` behind a surface makes the sign of `f` readable at a
glance.

### 1.5 Axes, one grid plane, ticks and labels

- Three coloured axes spanning the box plus a margin, so they read as continuing.
- `xy` grid plane by default; `xz`/`yz` available but off.
- Ticks reuse `niceStep` and `formatTick` from `scene.ts`.

**Acceptance:** zooming from a 16-unit box to a 2-unit box re-tickes to 1-2-5 steps
with no overlapping labels and no more than ~120 lines per plane.

### 1.6 Camera

- Orbit, pan, dolly; captured from the board (`stopPropagation`).
- Named views: Top XY, Front XZ, Side YZ, Isometric.
- Perspective and orthographic; reset.
- Keyboard: arrows orbit, `+`/`-` dolly, `1`–`4` named views, `R` reset.

**Acceptance:** each gesture works on a 480 × 360 card without moving the board;
switching to orthographic does not jump the picture; reset returns to the authored
camera after arbitrary orbiting.

### 1.7 Picking with refinement

- Click a surface → `(x, y, z)` with `z` re-evaluated from `f`.
- Click a curve → `(x, y, z)` and `t`.
- Click a point → its coordinate.
- Click empty space → **nothing**, and the read-out clears.

**Acceptance:** 20 clicks on a surface all report coordinates on the surface to
double precision; a click in the corner reports no coordinate; a click on a curve
in front of a surface reports the curve.

### 1.8 Save, load, synchronise

- `Graph3DSpec v1` in `lessons.graphs_json`, `schema_version` still 3.
- Same `GRAPH_*` events, full replace, `baseRevision` conflict handling.
- Owner-only camera push, participant follow-until-detached.

**Acceptance:** a lesson with a 3D card round-trips through save/reopen with the
same expressions, domains, colours and authored camera; a second participant sees
the same geometry; a 2D-only client can save the lesson without destroying the 3D
card.

### 1.9 PDF export

- Re-render at export scale into a temporary renderer, not an upscale of the card.
- A graph that cannot be drawn is **reported**, not silently omitted.

**Acceptance:** an A4 page at 150 DPI shows a 3D card whose axis labels are legible
at print size, and an export containing an undrawable 3D graph says so.

---

## 2. Considered and deferred

### 2.1 Parametric surfaces `x(u,v), y(u,v), z(u,v)`

**The brief asked whether this can be added safely without expanding the first
release.** It can be added *to the architecture* safely, and it should still be
deferred.

Why it is architecturally cheap: the generator is already
`(u, v) → [x, y, z]` internally. A height surface is the special case
`(u, v) → [u, v, f(u, v)]`. The prototype's `sampleSurface` takes a height
function; generalising it to an emit function is ~10 lines and the hole/pole rules
carry over unchanged.

Why it is still not v1:

1. **A second domain UI.** A height surface has `x` and `y`; a parametric surface
   has `u` and `v`, and the teacher must be able to set both ranges and understand
   that `u` is not `x`. That is a real editor surface, not a field.
2. **Three more expressions to validate and report errors for**, with three
   independent error paths, which is where most of the editor work lives.
3. **Its own failure modes.** A degenerate parameterisation (a whole `u` line
   collapsing to one point) produces a zero-area mesh that looks like a rendering
   bug.

**Decision:** reserve `type: 'parametric-surface'` in the contract's `kind`
vocabulary, do not implement it in v1, and keep the generator shaped so that
adding it is a validator change rather than an architecture change. Target M8.3.

### 2.2 Implicit surfaces `F(x, y, z) = 0`

**Refused for v1, as the brief allows.**

This is not a small extension. A height surface is a *grid*; an implicit surface is
an *isosurface*, and there is no grid to sample. The two practical approaches are:

- **Marching cubes** over a voxel grid: needs a resolution control in three
  dimensions (so 192³ ≈ 7 M voxels for parity with a 192² surface), produces
  ambiguous topology at edges, and costs an order of magnitude more than anything
  measured in this batch.
- **Ray marching in a shader**: elegant, but it puts the evaluation inside a
  shader — which §1.2 of the security analysis forbids, and which would mean the
  renderer owns the mathematics.

Neither was prototyped, so there is no evidence to support shipping either. If
implicit surfaces are wanted, they need their own evaluation batch with a
marching-cubes prototype and a measured voxel budget, not an entry in this list.

**Reopening condition:** a prototype that renders `x² + y² + z² = 4` at interactive
rates inside a 200 k-triangle budget, with a documented resolution/quality control.

### 2.3 Other deferrals, with reasons

| Deferred | Why | What would reopen it |
| --- | --- | --- |
| Inequalities (`z < f(x,y)`) | Needs a region representation (stippling or shader discard), which is a different geometry path | A stipple-texture approach prototyped |
| Vector fields / 3D arrows | Arrow geometry is easy; **sampling density** is the hard part and it is a new budget | A density/LOD design |
| Contour lines on a surface | Marching squares per level; a second generator | Demand from a lesson |
| Colour map by height | Needs a `DataTexture` + per-vertex colours; cheap, but a design decision about colour and accessibility | A colour-blind-safe palette decision |
| Slicing / clipping planes | Renderer state, not mathematics; interacts badly with transparency | — |
| 3D annotations | 2D marks are stored in graph coordinates; a mark on a 3D surface needs a surface parameterisation to stay attached | The parametric-surface work (2.1) |
| Animation along a curve | Time is not in the contract, and a synchronised clock is a new sync problem | A decision on whether time is data or display |
| Transparency sorting | `MeshLambertMaterial` + `transparent` gives order-dependent artifacts between overlapping surfaces | A depth-peeling or OIT approach |
| VR / AR | Out of scope entirely | — |
| Level-of-detail by screen-space error | Breaks reproducibility (architecture §3.3) unless render-only | — |
| BVH-accelerated picking | 0.7 ms/ray is fine for click; only needed for hover | A hover-inspection feature |
| Multiple cameras / bookmarks per card | The camera is one authored view plus per-client local state | A teaching workflow that needs saved viewpoints |

---

## 3. What M8.2 must not do

Stated because each is a tempting shortcut that costs a later batch:

- **Do not add `three` to the entry chunk.** Lazy-load the card
  (security/performance §2.4).
- **Do not sample from the camera.** The camera is not the domain
  (architecture §1.2). Interactive LOD is render-only and never picked.
- **Do not generate shaders from expressions.** §1.2 of the security analysis.
- **Do not reinterpret `GraphSpec v1`.** A 2D graph is never read as 3D.
- **Do not let the camera bump the graph revision.** A view push travels on the
  view channel, as `GRAPH_VIEW_CHANGED` already does.
- **Do not ship without a dispose test.** 20 mount/unmount cycles, context count
  back to baseline (security/performance §2.2).

---

## 4. Exit gate for M8.2

A teacher can, in a real browser, in a room with a second participant:

1. Create a 3D card, type `a*sin(x)*cos(y)`, and see a surface.
2. Drag `a` and watch the surface move without the card reloading.
3. Add a helix curve and a point, and see all three in one coordinate space.
4. Orbit, pan, dolly, and use all four named views and both projections.
5. Click the surface and read a coordinate that is on the surface.
6. Click empty space and read nothing.
7. Save, reload, and find the same picture with the same camera.
8. Have the second participant see the same geometry, orbit independently, and
   receive a camera push that they can then detach from.
9. Export to PDF and read the axis labels at print size.

Plus the gates this repository already requires: `pytest`, `vitest run`, `tsc -b`,
`oxlint`, `npm run build`, `node e2e/run.mjs`, and CI green.
