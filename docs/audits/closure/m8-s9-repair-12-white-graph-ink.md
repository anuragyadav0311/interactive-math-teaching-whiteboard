# M8.S9 repair 12 — White-looking Pen on dark plots

Scope: the reported Pen-colour mismatch, not Marks placement, the inspector
layout, branding, or Milestone 9. Baseline: `3b8049e`.

## Reproduction and repair

On a disposable 1440 × 900 classroom, select dark theme, select Pen, click a
different swatch and then the white-looking neutral swatch. Draw with a real
pointer on the dark 3D view or a 2D plot. The pinned board palette stores that
swatch as `#1e1e1e`; Excalidraw's dark CSS paints it light, while the separate
graph SVGs used the stored value verbatim. Before the patch the dark line
added 0 bright samples out of 24 in both fixtures, despite the source swatch
appearing white. The stored colour and geometry had arrived correctly.

The live graph SVGs now resolve only that neutral pen token through a
workspace colour: `#dcdcdc` in dark and `#1e1e1e` in light. The same rule
applies to the in-progress outline and to native strokes projected over a
2D card. Literal white, other explicit palette colours, labels, Highlighter,
Laser, 3D geometry and curves are not transformed by this adapter. No colour,
geometry, permissions, schema, synchronisation, or export data changed. The
paper renderer still uses the stored value independently of the chosen theme.

## Verification

- `node e2e/s9-graph-ink-color.mjs` uses the built FastAPI stack and real
  Chromium pointer input. It compares screenshots at sample positions along
  fresh ink rather than counting generic high-contrast axes or checking only
  a CSS property. 3D view and 2D attached lines each gained 24/24 bright
  positions. In the other theme the same line paints dark. Separate signed-in
  host and viewer contexts receive the same mark IDs from the service; the
  saved record and the host path survive reload without colour or geometry
  changes. Real blank-board strokes retain their native colour in both themes;
  the same test draws across a 2D card in Draw on board mode and verifies that
  the native projection follows the neutral theme. The test is wired into
  the production browser gate.
- Frontend tests: 1,887 passed, including unit cases for the literal palette
  and fixed PDF print colour; TypeScript passed; lint returned with the same
  88 pre-existing warnings, no new warning or error.
- All 53 pre-existing checks in `node e2e/s8-production.mjs` passed on the
  final product code, including the built classroom PDF. The initial combined
  run exposed a screenshot-test argument error in the new check, which was
  fixed and verified in the independent built run above; no combined rerun
  result or hosted pass is claimed.
- `M8_E2E_ONLY=scene-annotations M8_E2E_FRONTEND=preview node e2e/run.mjs`
  passed 23/23, with 148 visible neutral ink pixels in the pre-existing 3D
  paint check, plus attached-surface orbit, erasure/Undo, reload, permissions,
  and touch behavior.
- Synthetic before/after snapshots and logs were saved outside the repository
  on the external project disk. The personal preview was not restarted and the
  owner-restored PageBackdrop was not changed.

Scope limits: rendering in this focused proof used the reported 3D
view-space pen marks, not a separate surface-picking scenario; both modes
pass their outline through the same renderer. This is not actual
Safari/trackpad, owner acceptance, or hosted CI evidence. A native reference
stroke in one post-reload fixture painted bright (as expected) but was about
33 px above its input path; the cause was not investigated in this colour
patch, and the native colour check does not claim coordinate equivalence.
