# Workspace rail — Board disclosure and contextual properties

Owner request: open the three-line Board menu without covering the graph/drawing sidebar, and make the existing sidebar feel professional and readable. This is the workspace-only change on local baseline `6b26fba988290e553698218ac82cc8229afb601b`. It complements, rather than replaces, the earlier [Board-menu precedence repair](m8-s9-repair-03-board-menu.md). The roster, product pages, logo, all PDF/math behavior, graph transport and the restored PageBackdrop are outside the change.

## What was wrong

In the real 1440 px room, the old dropdown and the inspector both started at y=116 px: one painted directly over the other. On the 390 px room the dropdown occupied y=473–775 px, over a sidebar beginning at y=495 px. Raising a stacking value would only change which set of controls covered the other.

## What changed

The Board disclosure now lives in normal flow above the properties. A zero-to-content CSS grid track grows as the menu opens; its natural height accounts for actual rows and wraps, and the same inspector moves below it. Closing restores the previous layout. The modest animation is off under reduced motion, with identical final layout. Closed commands are inert and excluded from the accessibility tree. Focus follows the ordinary button order, with Escape returning it when leaving the menu. Clicking a visible property does not collapse the rail before the action runs.

InkPlot supplies the one Board trigger and reuses the same existing permission gates and callbacks. An empty `MainMenu` override and the existing pinned layout bridge suppress the vendor menu without scraping its open state, geometry, item tree, or selection. The native style/shape controls still come from Excalidraw and are never moved, cloned, or remounted when opening Board commands. The graph and drawing portals keep their original hosts. Phone keeps the bottom-left button and native footer, with independent command/property scrolling and transparent click-through space.

The visual treatment uses the existing theme and icon family: a clear object heading, compact context glyph, readable tabs and labels, consistent command spacing and a visible selected state. There is still one context dock with independent drawing and object sections. No ornamental effects or blanket changes to graph/canvas stacking.

## Matched visuals

All 32 before and 32 after captures cover four widths (390/768/1280/1440), both themes, graph and Highlighter contexts, menu closed and open. Two additional scrolled-phone captures show actions that do not initially fit. These are from the same disposable lesson; the graph and theme are genuine product renders, not mocks. The full PNG set, captions and archive stay on T7. Representative comparisons were also saved as four named Library attachments.

- Desktop, light, graph: the menu used to hide the inspector at y=116; it now has its own panel and moves the same dock from y≈120 to y≈402.
- Phone, dark, drawing: the Board menu used to sit on top of the Highlighter settings. The new command list ends at y≈598 and the same properties begin at y≈606. The phone’s top tool row and footer remain independently reachable.

## Verification

- Frontend: **1,884/1,884** tests, TypeScript and lint exit 0, with the same 88 existing warnings. The workspace design detector returned an empty finding set.
- Final exact built FastAPI/Chromium classroom: **25/25** groups across the rail matrix and the carried-forward Board-menu scenario. This checks the clear, settings, shortcuts, find, and export dialogs with a real moved graph, grid persistence, fullscreen/People, graph Undo/Redo, normal/reduced motion, live reader/writer permissions, touch-sized menu controls, keyboard focus and Escape, and real Native Pen persistence. It enforces that blank space alongside the hamburger still hits the canvas and that the panel moves without changing DOM identity or losing the chosen controls.
- Managed WebKit: **19/19** targeted browser groups on the exact final code, including 390 px and short-phone viewports and the same open/close, scroll, native-tool, movement, and permissions assertions. Managed WebKit is not actual Safari or a physical touch/trackpad test.
- Full production suite: **48/48** logged groups on the build immediately before the final blank-hit CSS guard. The exact final built rerun covered all 25 workspace groups. The gate includes the earlier warm-cache CSP, 2D/3D, graph-history, numerical and real PDF checks. The full development matrix and hosted CI were not rerun here.

The mathematical backdrop tree is byte-identical to the owner-restored `711f538`. No preview, hosted publish, logo, or Milestone 9 change was made.
