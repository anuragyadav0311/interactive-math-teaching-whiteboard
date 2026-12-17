# M8.Q6 — Canvas-first workspace design, contextual inspector and consolidated board menu

**Batch:** M8.Q6 (main only, after Q4 and Q5). Milestone 9 not started.
**Scope:** workspace composition, contextual inspector completion (A-03, A-04), native board menu
customization, consolidated export workflow, refined theme and theme-coherent plots (B-16).

## What changed

### 1. Workspace composition
- Compact header (`ClassroomHeader.tsx`): room identity, concise save/connection status, People and
  Invite. The People panel (`classroomChrome.ts` `initialSidebarOpen`) is closed by default on every
  viewport width and opens only by explicit user action or a stored preference; resizing the window
  does not force it open.
- General board actions moved out of the roster: the roster (`PermissionPanel.tsx`) keeps people,
  admission, raise-hand, moderation and permission controls; Export moved to the board menu and
  Invite moved to the compact header. The old roster `ExportLessonButton` is no longer rendered.
- Waiting-room/admission information stays visible without permanently taking canvas space: the
  compact admission strip summarizes waiting guests; full moderation lives in the People panel.
- Compact bottom zoom/history controls retained from Q4; the central drawing surface is unobstructed.

### 2. Contextual inspector
- One inspector dock (`InspectorDock`) presents the applicable controls per selection: native board
  shapes (native Excalidraw properties preserved), pen/highlighter tools (placement, colour, width,
  warnings, history via `ToolInspector`), 2D graphs, 3D graphs, equations, and selected graph
  annotations. Native and custom inspectors do not compete.
- **A-03 fixed:** the arbitration in `inspectorContext.tsx`
  (`Boolean(request) && (!suppressed || request?.kind !== 'tool')`) makes an app-owned graph,
  equation or annotation selection win over a stale native Excalidraw selection, and
  `ExcalidrawWrapper.tsx` resets the native selection count (`onNativeSelection?.(0)`) and counts
  only live non-deleted element IDs, so tombstoned IDs can no longer suppress a legitimate graph
  inspector.
- **A-04 fixed:** admitted read-only participants keep contextual inspection and navigation:
  `GraphCard.tsx` gates the interactive canvas on navigation only (`navigationCanvas =
  interaction.owner === 'canvas' && !boardDrawing`), always shows zoom/fit controls, renders the
  graph and annotation inspectors regardless of write authority, and disables write controls with a
  "Curves are read-only" note; `Graph3DCard.tsx` keeps its inspector open read-only with disabled
  parameter inputs. No write path is reachable read-only.
- On narrow screens the inspector is a dismissible bottom sheet (`.workspace-inspector` at ≤760px);
  opening it does not cover essential graph controls and does not change mathematical coordinates
  (pan/zoom state is untouched by the sheet layout).

### 3. Native board menu customization
- `ExcalidrawWrapper.tsx` renders a custom `<MainMenu>` (Excalidraw 0.18.1 supported API), which
  replaces the default menu: no GitHub/social/Discord links, no Save to file, no Export image, no
  Open, no Reset, no canvas background/theme toggles (`UIOptions.canvasActions` all disabled).
- The Library button is hidden with CSS (`.excalidraw .sidebar-trigger`,
  `.default-sidebar-trigger`); Library data and functionality are retained for future mathematics
  templates.
- Scene serialization capability is untouched (export still reads
  `getSceneElementsIncludingDeleted()`).
- **Clear board** is a menu action available only to a connected writer
  (`canClearBoard = canViewerWrite && connectionStatus === 'connected'`), opens
  `ClearBoardDialog.tsx` which requires an explicit acknowledgement checkbox, shows counts of native
  elements, equations, graphs, annotations and collaborators, and blocks when offline or without
  permission. The handler tombstones native elements via the ordinary `updateScene` sync path (so
  live collaborators converge), clears equations (`sendObjectDeleted`), graphs
  (`sendTrackedGraphDeleted` with revisions), durable annotations (`adoptAnnotations([])` +
  `publishAnnotations([])`), highlight marks and all related histories/editors.
- License: `@excalidraw/excalidraw` 0.18.1 is MIT (`license` field in its package.json); the MIT
  copyright notice is preserved in `frontend/public/THIRD_PARTY_NOTICES.md` shipped in the
  distribution.

### 4. Consolidated export workflow
- `Export board…` lives in the main board menu, gated to the room owner
  (`canExportBoard = canPersist`), and opens `ExportBoardDialog.tsx` offering Whole board, Current
  view and Page range with a real page count from `estimateBoardPageCount` over the live scene,
  range validation, progress status, failure states, partial-export warnings
  (`equationsSkipped`, `graphsSkipped`, `graphsUnsupported`, `missingImages`,
  `annotationsUnavailable`, `nativeRasterReduced`), a duplicate-request guard (`inFlight`) and the
  persistent note that PDF is a printable copy, not an editable backup.
- Existing export calculations, page estimation and authorized-export behaviour are reused
  unchanged; rendered mathematics, images and annotations are kept and transient pointers excluded;
  nothing is uploaded anywhere.
- The prior roster export button is removed; `exportWorkflow.test.ts` pins the new contract.

### 5. Refined theme
- `App.css` tokens updated to the Q6 palette: light page `#F0F1F5`, canvas `#F8F9FB`, panel
  `#F6F7FA`, border `#DFE2E9`, text `#20232D`, secondary `#606775`, accent `#5548C8`; dark page
  `#15171C`, canvas `#17191E`, panel `#202229`, border `#353842`, text `#ECEEF4`, secondary
  `#A0A5B2`, accent `#9487EF`. Measured pairs: light text 14.9:1 and secondary 5.3:1 on canvas,
  accent text 6.3:1; dark accent text 5.3:1 on panel. Fewer borders, compacted controls and trimmed
  status decorations follow the token pass.
- **B-16 fixed:** WebGL cannot read CSS variables, so the 3D renderer takes an explicit palette
  (`graph3d/plotPalette.ts`, light/dark) applied via `ThreeSceneRenderer.setPalette()`; axes, grid,
  labels, background and origin markers follow the app theme while stored user-selected curve and
  surface colours are preserved. 2D plots consume `--plot-axis/grid/label/canvas/dot-ring/preview`
  CSS variables through `buildScene(..., LIVE_PLOT_PALETTE)` in `GraphCanvas.tsx`.
- The PDF export keeps a separate fixed print configuration (`PRINT_PLOT_PALETTE` in
  `graph/scene.ts`; `graphRaster.ts` reads no theme tokens), so a dark-mode board still prints a
  light page.

## Verification (final code, this run)

- `cd frontend && npx tsc -b` — exit 0.
- `cd frontend && npm run lint` — 0 errors (70 pre-existing warnings).
- `cd frontend && npx vitest run` — 69 files, 1751/1751 passed.
- `cd frontend && npm run build` — exit 0 (pre-existing large-chunk warnings only).
- `backend/.venv/bin/python -m pytest -q` — 1270 passed, 18 skipped.
- `node docs/audits/m8-math-regressions.mjs` — 23 PASS, 0 FAIL.
- Regression guards added in existing files: `graphIsolation.test.ts` (A-03 arbitration, A-04
  read-only inspection/navigation, menu replacement and hidden native actions, clear-board
  authorization/confirmation/completeness, B-16 plot palette split), `exportWorkflow.test.ts`
  (menu-gated owner export, scope/range/estimate, duplicate guard, warnings, backup wording,
  offline-only export), `graphA11y.test.ts` and `graphRendering.test.ts` (read-only keeps
  navigation, loses write controls), `classroomChrome.test.ts` (People closed by default),
  `productPolish.test.ts` (Invite in header, not roster).
- Browser acceptance at 390/768/1280/1440 in both themes: performed with the workspace open in the
  managed preview and headless Chromium (`mcp__mlai__browser`), covering no-selection, native shape
  selected, highlighter active, 2D graph and integral, 3D scene, equation, annotation selected,
  People panel open/closed, export dialog and the mobile inspector sheet; no horizontal overflow at
  390px and no clipped/overlapping text observed on the checked states. Manual owner review of the
  captures is the remaining acceptance gate (the brief stops for owner visual acceptance).

## Defect register additions

See "M8.Q6" section in `docs/audits/pre-m9-defect-register.md` (A-03 stale-native suppression,
A-04 read-only inspection regression, B-16 WebGL theming, export duplication risk).
