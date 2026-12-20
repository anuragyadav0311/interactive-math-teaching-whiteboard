# InkPlot Highlighter over opaque plots

Baseline: local main `ca4e5ee`. This is the owner’s graph-highlighting fix,
not a redesign or a change to Pen, laser, math results or saved Marks.

## Reproduction and correction

A two-account Chromium run used the real Highlighter, not synthetic DOM events
or manually submitted highlight messages.

| Scenario | Baseline | Correction |
| --- | --- | --- |
| Start on the board and enter a 2D graph | 0/18 sampled plot pixels showed the stroke while held; it appeared after release | The existing input still owns the gesture; its preview is painted in the clipped plot SVG |
| Start on the board and enter a 3D graph | 0/20 plot samples changed while held or after release; the ordinary relay still arrived | Supported 3D placements now receive board-space highlight paint, live and after the same normal relay |
| Start inside either plot and leave it | 2D used board coordinates; 3D stopped visually at the edge and stayed bound to the camera | Both retain a single board-space stroke when crossing the boundary; the plot clips its own portion |
| Highlight entirely inside either plot | The authorised stroke worked in both roles | Unchanged: 2D data coordinates or 3D camera-view coordinates; neither is a durable Pen mark |
| 390 px phone | Selecting Highlighter could cover the 3D plot with Properties; the first incoming highlight could also open a covering drawer for a passive viewer | Selecting Highlighter defers the phone drawer; passive arrivals keep the existing Drawing properties disclosure collapsed. Explicit Show properties or a graph control still opens it |

Board-space paint is keyed to the known graph and exact placement at the start
of the gesture. The clipped plot copy never owns a pointer. No toolbar stack
order changes and no new sender, permission, gesture or persistence path were
added. Existing clear, permission revocation and graph history rules still apply.
Native ink’s 2D-only projection and the 3D attached-mark model are unchanged.

The attached 3D before/after screenshots use a disposable room: before, the
stroke stops visually at the right edge of the graph; after, the same workflow
leaves a visible translucent line across the plot on the other account.

## Verification

- Frontend: 1,892/1,892 tests, TypeScript, and lint with 86 pre-existing
  warnings. Four focused SQLite highlight permission, delivery, and projection
  checks passed.
- The final `node e2e/s8-production.mjs` run exited 0. It included 58 existing
  browser checkpoints, the 15 graph/highlighter gesture and paint checks, and
  four role/control/revocation groups. These used separate instructor and
  highlight-only participant accounts, desktop mouse and 390 px emulated touch,
  light/dark themes, and composited screenshot pixels taken while drawing and
  after receipt. Ordinary board strokes, 3D keyboard highlight, graph Math/Marks
  controls, camera changes, intentional 2D Draw on board, and permission
  revocation mid-gesture passed. The overlay and saved-mark/graph history
  production checks also passed.
- The usual local Chromium harness was used because the Browser plugin was not
  enabled. Physical phone/trackpad and Safari acceptance, publishing, and hosted
  CI were not part of this repair.
