# InkPlot construction colors

Scope: the selected mathematical construction’s **Settings**, following the
graph-card polish in `54d7a11`. This is not a change to drawing pens, the
source curve or surface, numerical methods, or logo.

- **Access and scope.** Open **Math**, select the construction, and choose a
  named color in **Settings**. The label identifies line, fill, points, plane,
  patch, volume or solid as applicable. The palette has six hues, a named
  current value, a checked selection, and a keyboard-operable **Default**.
  Touch swatches are 44 CSS pixels. A participant without write permission can
  see the selected result and swatches, but not change them.
- **Persistence and prior data.** 2D already stored construction color. 3D
  accepts the same optional six-digit sRGB value; it does not add a key to
  canonical legacy scenes when no override exists. No database migration was
  needed. An override follows existing graph edit history, synchronization,
  durable save, and PDF rendering. Reset changes only the selected construction.
- **2D line visibility.** The live region renderer had applied transparent fill
  as whole-path opacity, hiding tangent, secant and derivative strokes. Line
  strokes now paint independently of the fill and keep their intended dash
  pattern. A derivative uses its sampled curve, not an extra chord joining its
  endpoints. The 2D PDF renderer uses the same geometry and dash patterns.
- **3D and previews.** The same selected color supplies the 3D mesh/point,
  sidebar summary swatch and card-result swatch without changing the source
  object’s material, opacity, placement, or mathematical findings.

## Evidence

In isolated, signed-in FastAPI production Chromium rooms, two constructions
were colored independently, and read-only peers saw both results without
editor settings. Trusted controls checked Undo, Redo, durable reload and
Default. Matched desktop browser and printed-PDF samplers counted independent
hues in the integral fill and tangent line, and in the 3D volume and tangent
plane. Default-to-custom PDF hue counts were 0 → 12,875 (2D teal),
5 → 3,440 (2D rose), 63 → 48,579 (3D orchid), and 0 → 613 (3D orange) on the
fixture Mac. These are rendering evidence, not fixed image snapshots. Geometry
unit tests verify tangent, secant, derivative, integral, patch and 3D plane
materials remain scoped to each construction and their numeric readouts do
not change.

`e2e/s9-construction-colors.mjs` is the complete light/dark desktop, tablet,
and phone matrix; a desktop version is part of `e2e/s8-production.mjs`.
The before/after browser capture uses synthetic rooms only.

Final local gates on this product tree:

- Built FastAPI Chromium: 69 PASS and 15 pointer/pixel CHECK records.
- Focused construction palette: both themes × 1440, 768 and 390 px for 2D/3D,
  including a visible tablet keyboard focus ring and 44 px phone touch targets.
- 2D developer-browser shard against preview: 19/19; managed WebKit smoke:
  12/12. The latter does not replace actual Safari or trackpad acceptance.
- Typed production build; frontend 1,896/1,896; selected backend scenes,
  collection, events and lesson checks 115/115. Existing lint warnings remained;
  the scoped design detector returned no findings.

## Limits

Local evidence does not substitute for exact-commit hosted CI, physical Safari
or owner visual acceptance. Existing worktree history, approved backdrop and
current logo were left unchanged. This stage does not publish or start M9.
