# InkPlot workspace: Marks and 3D Math sidebar

Baseline `f083bfc`. Addresses the owner’s over-plot mark picker, cramped
3D Math actions, and oversized first construction setup. No changes to
branding, collaboration protocols, PDF output, camera or numerical engines.

## What changed

- **Marks** is a tab in the existing contextual inspector for both graph
  types. The 3D card has a shortcut to that tab, not a second picker. Counted
  rows show the kind, author, and Graph, View or Surface attachment. Selecting
  a row identifies its stroke on the graph. The permanent 3D list and editor
  no longer cover the viewport; intentional text entry while placing a new
  label remains on the plot. The same permission, edit, pending, delete and
  mark-history paths continue through the application. Revision changes
  cannot silently overwrite an open mark draft.
- Clicking actual 2D stroke ink in **Select** opens the same tab. Only painted
  annotation outlines take these selection hits; empty space, transient
  marks, and active Pen/Highlighter gestures retain their previous routing.
- **Math** lists construction types in readable rows, with a reason beside
  unavailable choices. A new construction retains its existing defaults and
  appears on the graph, but its sidebar now shows the result and source/setup
  summary first. **Settings** exposes sources, bounds and reference options;
  **Calculation details** exposes numerical diagnostics. Hide/Show and
  Delete stay separate from calculations and user input. Viewers can inspect
  results and diagnostics without editing them.
- The same responsive, scrolling dock remains in its existing Board-menu
  layout. Text and controls wrap inside it instead of constructing a second
  panel or altering the board placement model.

## Verification and evidence

- Focused: `node e2e/s9-marks-math.mjs` uses normal pointer/keyboard/touch input
  against an isolated Chromium production build. Covers uniquely labelled 3D
  strokes, real surface attachment, editing and live peer receipt, removal
  and Undo, reload, 2D writer and read-only viewer access and pointer
  identification, a read-only 3D mobile inspector, and the first Math construction’s real settings,
  result/detailed diagnostics, durable reference plane, Hide/Show, Delete,
  and scroll access. Viewports: 390 × 740, 768 × 850 and 1440 × 900,
  both light and dark. Device touch is browser-emulated.
- Frontend: 1,887 tests passed; TypeScript checked; lint returned 86
  pre-existing warnings, down from 88. Targeted Impeccable scan reported
  no findings. The pinned PageBackdrop was unchanged.
- Full local FastAPI browser gate: 56 passed, including unchanged
  PDF/CSP and durable collaboration checks, all previous 3D numerical
  regressions through the new Settings path, rail behavior, Equation and
  Highlighter behavior, and white ink on 2D/3D graphs.
- `M8_E2E_ONLY=scene-annotations M8_E2E_FRONTEND=preview node e2e/run.mjs`:
  23/23 passed, including keyboard drawing and zoom alignment, existing
  attached/edit/delete/Undo flows, touch, permission revocation, and durable
  restoration after a backend restart.
- Named before/after screenshots from disposable fixtures are saved as a
  separate external-disk bundle. No personal room or browser state was used.

No actual Safari device/trackpad or owner acceptance is implied by this
local browser evidence. This was not published and no hosted CI pass is claimed.
