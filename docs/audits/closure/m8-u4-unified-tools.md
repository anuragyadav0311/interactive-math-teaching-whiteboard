# M8.U4 — Unified whiteboard, 2D and 3D drawing controls

**Starting commit** `29c1617ce7a90cc7af07c5f35f58497e60f04d84` on `experimental`, working tree clean.

This milestone changes tool selection only. The annotation storage, the authority
model (server-verified write and highlight permission), the acknowledged annotation
history from M8.C3.1 and the mathematical projection from M8.C3.2 are untouched:
no schema, wire format, sequence, lease or projection code was modified.

## Audit findings and reproduction

| Finding | Starting evidence | Implemented behaviour |
| --- | --- | --- |
| The board, each 2D card and each 3D scene each owned a tool selector | `BoardToolbar` held an Excalidraw tool plus a separate highlighter mode; `GraphCard` rendered `graph-toolstrip` with its own Select/Pen/Line/… buttons; `Graph3DAnnotationLayer` rendered Navigate / Draw on view / Draw on surface plus a second strip | One `TOOL_DEFINITIONS` list in `src/tools/drawingTools.ts` is the single vocabulary. `BoardToolbar` renders every tool once; the per-card and per-scene drawing strips were removed. The 2D card keeps its two icon buttons for graph-object edits (move/resize/definition) — a different history from drawing marks, labelled `Undo <edit>` |
| Choosing an ordinary tool on a graph needed a second toolbar | A writer had to press a graph tool before a pen gesture was interpreted | `DrawingToolsProvider` (mounted around the classroom route in `App.tsx`) holds the selected tool, the 2D attachment (board or graph) and the 3D attachment (view or surface). The toolbar's contextual control sets them |
| Undo was per surface | Each card carried its own Undo/Redo strip, and the board had none in the primary bar | One Undo/Redo in the toolbar acts on the last surface a gesture touched: graph marks go through the acknowledged annotation history, board strokes through the board's own stack |

## Implementation and compatibility

- **One tool state.** `PrimaryTool` covers selection, hand, pen, highlighter, laser, line, arrow, rectangle, ellipse, text and eraser. `BoardToolbar` derives availability from permission (`canWrite`, `canHighlight`, `canUseLaser`) and disables a tool a viewer cannot use, with the reason shown inline.
- **Gesture routing by target.** `boardToolFor` maps each tool to Excalidraw's own tool where one exists (pen → `freedraw`, shapes, text, eraser, and the native laser our laser overlay already rides on); the highlighter is this app's overlay, so the board stays on the hand for it. `annotationToolFor` maps a tool to its 2D mark form, `sceneToolFor` to its 3D form and returns `null` where a tool has no scene meaning (for example an ellipse on a surface), in which case the toolbar explains why the attachment is unavailable.
- **Contextual attachment.** The control appears only while a graph is selected and a drawing tool is active. 2D offers *On board* / *On graph*; 3D offers *Draw on view* / *Draw on surface*. Graph marks keep their existing storage — 2D marks in graph coordinates, view marks normalized to the viewport, surface marks on the height field — exactly as M8.C3.1 and M8.C3.2 defined them.
- **Undo routing.** `ClassroomPage` keeps the last surface a gesture touched (`lastTarget`). Graph targets call `AnnotationEditing.undo/redo`, which is the same server-acknowledged history as before; the board target dispatches the board's own Ctrl/Cmd+Z shortcut, because `ExcalidrawImperativeAPI` exposes only `history.clear` and no internal renderer state is read.
- **Permissions and revocation unchanged.** A revoked highlight permission drops the tool back to selection, as the previous highlight mode did. The annotation layers keep their own gates; the toolbar's disabled states are a second, visible layer.
- No database migration, dependency change or wire-format change.

## Verification

Browser pass (`mcp__mlai__browser`) against a local API on a throwaway SQLite
database, signed in as a room host: the classroom loaded at 390 × 844 and
1280 × 900 with **no horizontal overflow, no clipped text and no page errors**.
The primary bar rendered every tool once — `2D Board`, `Hand`, `Pen`,
`Highlighter`, `Laser pointer`, `Line`, `Arrow`, `Rectangle`, `Ellipse`, `Text`,
`Eraser` — plus `Undo`/`Redo`; each icon carries its name underneath from
1024 px up (icon-only on a phone) and the bar states the current tool in words.
`Pen` and `Laser pointer` both select. `/dashboard` loads with real content, so
the classroom's link to it does not 404. The low-contrast and overlap samples
reported are Excalidraw's own canvas hint and panels, not this bar. The only
console noise is `GET /rooms/<code>/lesson → 404`, the documented "no saved
lesson yet" answer (the banner reads *Not saved yet*).

| Gate | Command and result |
| --- | --- |
| Frontend unit tests | From `frontend`, `npx vitest run` — **65 files passed, 1487 tests passed** |
| Type check | From `frontend`, `npx tsc -b` — clean |
| Lint | From `frontend`, `npx oxlint src` — **0 errors**, 4 pre-existing hook/ref warnings |
| Production build | From `frontend`, `npm run build` — built successfully |
| Backend | From `backend`, `.venv/bin/python -m pytest -q` — **1186 passed, 18 skipped**, 6 warnings |

New coverage in `src/components/Whiteboard/boardToolbar.test.ts` renders the real
toolbar and pins the contract: every tool appears exactly once; board, 2D and 3D
routing matches `boardToolFor`/`annotationToolFor`/`sceneToolFor`; the attachment
control appears only with a selected graph and an active drawing tool; an
unsupported attachment is disabled with a notice; exactly one Undo/Redo exists and
names its target. The two per-card assertions in
`src/components/Graph/graphRendering.test.ts` were kept verbatim: the graph-object
undo pair stayed on the card (it is a different history from drawing marks), so
those tests still hold without changes.

## Open

- The end-to-end confirmation that the toolbar Undo reverses a board stroke was
  not driven from the browser; the button renders and the shortcut path is the
  board's own, but a gesture-level check is still owed.
- The existing `e2e/*.spec.mjs` harness was not run in this pass.
- The local API was started for this check with `CORS_ORIGINS` including
  `http://127.0.0.1:3000`; the default config only allows the `localhost` origin,
  so a browser at `127.0.0.1:3000` cannot sign in without it.
