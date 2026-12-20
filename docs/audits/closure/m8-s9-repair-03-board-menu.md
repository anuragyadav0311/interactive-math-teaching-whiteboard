# M8.S9 repair 03 — Board menu and inspector precedence

Scope: S9-05 from the [first independent acceptance](m8-s9-final-acceptance.md) and [Ultra recheck](m8-s9-ultra-audit.md). This repair does not change graph rendering, math, export generation, branding, the protected page backdrop, or Milestone 9.

## Root cause and correction

With a selected 3D card moved into the upper-left of a 1440×900 board, five menu targets painted under it: Enter fullscreen, graph Undo, Keyboard shortcuts, Board settings, and Clear board. The Board menu’s own z-index was high but trapped inside Excalidraw’s desktop UI stacking context at **4**. The lazy vendor CSS won a specificity tie against the original override; the graph layer was **7**. Raising each menu item or lowering every graph would not reliably solve the shared menu/inspector ordering while preserving graph hits.

InkPlot now sets the pinned editor’s existing `--zIndex-layerUI` variable at its actual board root. Desktop chrome and the mobile overlay wrappers share the existing intended band **8**, above the unchanged graph and equation layers. The outer stacking context and the click-through behavior of its empty area are untouched. The shared dock, native Board menu markup/focus behavior, and all action handlers remain unchanged.

## Matched visual evidence

Actual screenshots in T7 `dev-caches/inkplot-s9-repair-03/` named `{before,after}-{desktop,phone}-{light,dark}.png`. In the desktop pair the graph overlays five menu rows before, and the same seven rows are visible and actionable after. The graph and selected surface have the same placement. At the 390×844 phone layout the existing menu already won the overlapping hits; the same phone menu layout remains usable after the repair. No real Safari or physical touch/trackpad sign-off is implied.


## Requirement-to-evidence checks

| Requirement | Verified |
| --- | --- |
| Board menu stays in front of the selected, pointer-moved card | The original desktop fixture hit the graph instead of five real menu targets in each theme. The corrected fixture hits all seven real targets in each of desktop/light, desktop/dark, phone/light, and phone/dark. The test asserts physical geometric overlap so a non-overlapping scene cannot pass. |
| Actions work, not just text visibility | Real visible clicks open Keyboard shortcuts, Board settings, Clear board, Find and Export in all four combinations. Grid choice persists across reopening. The clear action requires explicit acknowledgment, Cancel preserves the graph, and a single confirmed clear in the disposable fixture is observed in its saved lesson. Fullscreen, the conditional people toggle, and graph Undo/Redo are also exercised. |
| Preserve keyboard, the shared dock and canvas/graph interaction | Trigger opens via Enter, keyboard focus reaches Export, and desktop Escape dismisses. Exactly one visible native drawing toolbar and one math group; the selected graph's inspector can close, its camera preset responds, and adding a native rectangle still reaches the canvas and persists. |
| Engine and production coverage | Standalone Chromium and managed WebKit each passed all five scenario groups. Chromium uses plain Tab; the managed macOS WebKit run uses Option+Tab to reach buttons (plain Tab in that environment did not focus the first button). The complete built FastAPI Chromium gate passed 19/19 including warm 304 navigation and the earlier edited-mark graph-history/restart test. No physical Safari sign-off or hosted CI claim. |

Only this scope is locally verified; the remaining S9 findings and owner acceptance are still open. Hosted CI needs the repaired commits published.
