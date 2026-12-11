# M8.R2.1 — One native-style drawing toolbar

**Batch:** M8.R2.1 (consolidate the drawing controls into Excalidraw's floating toolbar).
**Branch:** `experimental`. **Base:** `d15acee` (M8.R1 closure).

## 1. What the owner asked for

The owner prefers Excalidraw's compact floating toolbar over the app's own full-width
drawing toolbar (screenshots 3 and 4 of the hand-off). The app toolbar must go, but only
after every capability it carried is reachable from the consolidated toolbar, and the
selected tool, its visual selection and the real gesture must always agree.

## 2. Architecture chosen

**Excalidraw's native toolbar stays the single drawing toolbar.** The app does not fork
the component, patch its DOM or simulate clicks on private controls. Two supported
surfaces carry the integration:

1. `ExcalidrawWrapper.tsx` mirrors the shared tool into the board with the public
   `excalidrawAPI.setActiveTool({ type })`, and reads native selections back from the
   public `onChange(appState, elements)` callback (`appState.activeTool.type`).
2. A small floating **mathematics island** (`BoardMathToolbar.tsx`, `.math-toolbar`)
   carries what Excalidraw has no concept of: Laser pointer, Highlighter, Add graph,
   + Equation, Board options, and — only while a graph is selected — the graph rows
   ("On graph"/"On board", "Draw on view"/"Draw on surface", "Undo mark"/"Redo mark")
   and the attachment choice.

The full-width application toolbar (`BoardToolbar.tsx`) and its mirroring loop are
deleted. Nothing else was replaced: selection, hand, pen, rectangle, diamond, ellipse,
line, arrow, text, image/file, eraser, library, tool lock, stroke/fill/opacity/width,
grouping, layers, resize/rotate, shortcuts, zoom, and undo/redo are Excalidraw's own
controls and remain untouched.

**Compatibility:** everything used is public API of the installed `@excalidraw/excalidraw`
(`setActiveTool`, `onChange`, `updateScene`, `getAppState`). The island is our own React
tree, so a future Excalidraw upgrade cannot remove it.

## 3. The two synchronisation bugs that caused the owner's mismatch

### 3.1 An island pick was demoted back by an echo

Clicking Laser or Highlighter on the island set the shared tool, which pushed
`setActiveTool` on the next frame. Excalidraw's `onChange` fired *during the same commit*
with the still-old native tool and the adoption path wrote it back into shared state, so
the island chip visually reverted to Selection and the gesture followed the wrong tool.

Fix: `pendingToolRef` marks a push that has not yet reached the board, and
`lastMirroredToolRef` records the tool being mirrored **during render** — the only point
early enough to beat the `onChange` echo in the same commit. `adoptNativeTool` ignores
every report while a push is pending; the mirror effect clears the marker once the board
already carries that type. Verified with a live probe at 1440/1280/768/390 px: after
clicking the island's Highlighter, `data-active-tool` is `highlighter` at every width.

### 3.2 Native selections were not adopted

The wrapper only mirrored shared → native. A click on Excalidraw's Pen, Hand or Line
changed the board but not the shared state, so graph-annotation routing (and the
read-only laser) still believed the old tool. `adoptNativeTool` now maps
`appState.activeTool.type` back through `mirroredTool()` (native `selection` → shared
`select`, `freedraw` → `pen`, …) and updates the shared store; loops are prevented by the
push marker above and by comparing before writing.

Tool changes are therefore consistent from toolbar clicks, keyboard shortcuts, native API
events, tool lock and automatic return to selection, permission changes, Escape, room
switching and board/graph focus changes.

## 4. Island placement

The island first sat top-right, where it covered Excalidraw's zoom / undo / library
cluster (measured overlap at `[889,80,1104,116]`). It is now
`position:absolute; inset-block-end:72px; inset-inline-start:16px; z-index:8`, with
`pointer-events:none` on the shell and `auto` on the controls, so it floats above
Excalidraw's own bottom-left zoom row without swallowing its clicks.

Measured at 1440×900: island rect `[16,784,222,828]`, zero overlap with any `.excalidraw`
button or label; the same at 1280, 768 and 390 px, and no horizontal overflow.

## 5. Mathematics tools

The island exposes Laser pointer and Highlighter (both permitted to read-only
participants), Add graph (2D/3D dialog), + Equation, and Board options. Graph-scoped rows
appear only when a graph card has focus, and the attachment choice only when the graph's
surface supports the current tool, so a 3D surface attachment cannot block an ordinary
line elsewhere on the board. The old persistent "Line has no surface meaning" notice is
gone; the contextual row replaces it.

## 6. Native functionality preserved

| Capability | Where it lives now |
| --- | --- |
| Selection, Hand, Pen | Excalidraw toolbar (native) |
| Rectangle, diamond, ellipse | Excalidraw toolbar (native) |
| Line, arrow, text | Excalidraw toolbar (native) |
| Image / file insertion | Excalidraw toolbar (native) |
| Eraser | Excalidraw toolbar (native) |
| Library | Excalidraw toolbar (native) |
| Tool lock, stroke/fill/opacity/width | Excalidraw properties panel (native) |
| Grouping, layers, resize, rotate | Excalidraw (native) |
| Shortcuts, zoom, undo/redo | Excalidraw (native) |
| Laser, Highlighter | Island (app layer, permitted when read-only) |
| Equation, Add graph, Board options | Island |
| Graph attachment / view-vs-surface | Island, only while a graph is selected |
| Undo mark / Redo mark | Island, graph annotation history |

## 7. Undo/redo and permissions

Board undo/redo is Excalidraw's own history (native buttons and Ctrl/Cmd+Z); graph
annotation history is the island's "Undo mark"/"Redo mark" pair, which routes through the
drawing-tools provider so a host's undo cannot reverse a participant's unrelated mark.
Read-only participants keep Laser and Highlighter (transient, nothing persisted) and are
denied durable tools; a revocation mid-gesture lands on the read-only laser and stores
nothing.

## 8. Browser acceptance

`node e2e/run.mjs` starts its own backend (throwaway SQLite) and frontend on random ports
and drives real pointer and keyboard gestures in two authenticated Chromium contexts.

Result: **NUMBER_PLACEHOLDER**

Checks that exercise the consolidation directly: tool transitions
(Hand → Pen → Line → Selection → Eraser → Highlighter → Laser), ordinary board drawing,
2D graph drawing, 3D view/surface annotation, colour/width settings, shortcuts,
undo/redo, permission grant and revocation, save/reopen, PDF export, and the read-only
viewer's exposure of Pen (the hosted exposure failure) — the viewer is asserted to have
no usable durable tool.

### Changed assertions (all in `e2e/`, each justified)

- `scene-annotations.spec.mjs` — the "revoked mid-gesture" check used to require the
  annotation layer to go inert. With bidirectional sync the wrapper now arms the
  read-only laser after revocation, which is the intended behaviour, so the assertion is
  "no durable tool remains armed" (`laser`/`highlight`/`hand`/`select`) plus "no durable
  mark persisted". The weaker-sounding invariant is the correct one: laser/highlight are
  permitted to read-only users.
- `scene-annotations.spec.mjs` — the toolbar selector moved from `.board-toolbar` to
  `.math-toolbar`, and tool picks go through the shared helper (`__clickTool`) because
  the native toolbar is the drawing toolbar now.
- `annotations.spec.mjs` — `exposedPlotPoint` searches a grid around the plot centre
  instead of one column: Excalidraw's stroke/fill properties panel now legitimately
  appears (Pen reaches the board) and can cover the card's top-left corner. The success
  criterion is unchanged — the topmost element at the point must be the annotation SVG.
- `annotations.spec.mjs` — the `click` helpers resolve `2D Board` (Selection),
  `Undo mark` and `Redo mark` through the controls that exist now, waiting for the
  control to be enabled rather than assuming it always is. `Undo`/`Redo` for
  *annotation* history are the island chips; Excalidraw's own undo is untouched.
- `annotations.spec.mjs` — `TOOL_HELPERS` is re-injected after the participant's reload
  and only once the board is mounted, because the reload clears `window` helpers and the
  old injection raced the load.
- `annotations.spec.mjs` — `__toolPressed('2D Board')` was replaced by
  `data-active-tool === 'select'`: the native Selection control has no `aria-pressed`,
  the shared tool is the authoritative signal.
- `pageHelpers.mjs` — one `TOOL_HELPERS` block (native tool lookup by title/aria-label,
  `__clickTool`, `__toolPressed`) and the alias table (`2D Board` → `Selection`,
  `Hand` → `Hand (pan and orbit)`, …).

No assertion was weakened to hide a product defect; the two changed invariants above are
documented with the reason they now hold in the other direction.

## 9. Frontend gates

- `npx vitest run` — GATES_VITEST
- `npx tsc -b` — GATES_TSC
- `npm run lint` — GATES_LINT
- `npm run build` — GATES_BUILD

## 10. What is open

- Push to `origin/experimental` needs credentials this shell does not have
  (`GITHUB_TOKEN` unset); the commits are local.
- WebKit/Safari was not run: the harness drives Chromium only. The controls used are
  standard DOM events and public Excalidraw APIs, but that is reasoning, not a run.
