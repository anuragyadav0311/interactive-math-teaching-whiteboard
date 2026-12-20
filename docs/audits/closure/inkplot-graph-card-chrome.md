# 3D graph controls and tangent result containment

Baseline: `4fd7255dabed5f24e7fc303be84e75829f995634`. This is visual and accessible graph chrome, not a new construction or a camera-math change.

- A sampled surface now shows **Point ≈ (x, y, z)**. A pinned pointer or keyboard inspection still announces a surface point, the approximate relation and all three named coordinates. Hover is not announced. Planes, curves, explicit points and cross-sections retain their own existing meanings.
- At 98% board zoom, the 304-unit wave card reproduced the owner example: `sin(2*x)*cos(y)` at `(1,0)` gave `−0.83229` and `0`. The old result tile crossed the card border by about 1 px. The new footer takes a bounded share of the card's height, shows two results side by side and keeps its scroll inside the card. The same tile now sits 19.6 px inside the border at 98%, and both slopes also fit at the minimum 180-unit card height. Showing or hiding a construction and adding a second result do not resize or move the live viewport relative to its card or change its backing buffer. The focused 3D result list owns its scroll keys instead of panning the whiteboard.
- Full-size cards name the camera presets alongside distinct face icons. Top looks from +z toward the xy plane, Front from −y toward xz, Side from +x toward yz; Isometric uses equal angles to the three axes. Hover and focus expose the full context and active view. Narrow and touch cards keep a labelled Views menu with the four presets, fit, and reset, with the same keyboard travel, Escape, return focus and touch activation as the existing menu system. Zoom and overflow remain reachable. The phone header measured 46 px instead of 114 px in both themes. The common camera action sizes follow the same component styles as the 2D controls.
- View sharing/following, projections, graph and mark permissions, the approved properties dock, result mathematics, PDF export, the E mark, and the PageBackdrop from `711f538` are unchanged. Construction colour settings and logo option D are separate work.

## Verification

- `node e2e/s9-graph-chrome.mjs`: matched synthetic before/after wave fixtures; desktop normal, narrow and resized-minimum cards, a 390 px touch phone, both themes, real pointer/touch and keyboard actions, all four rendered poses, exact slopes, unchanged card-local plot and buffer through toggles, and reachable multiple results. A general mobile status-header reflow can translate the whole board; this check isolates the plot within its graph rather than asserting the global board origin never moves.
- The dedicated 3D developer suite passed 59/59, including rendered surfaces, trusted controls, camera sharing, graph Undo/Redo and PDF. The original overlapping Board menu suite passed 6/6 without weakening its trusted Top-view click. Full FastAPI production passed 65 checks and 15 additional pointer/pixel scenarios; managed WebKit passed 12/12. All 1,894 frontend unit tests and the typed production build passed, lint retains the existing 86 warnings, and the scoped design detector reported no findings. No hosted CI, physical Safari/trackpad, or owner visual acceptance is claimed.

## Inspector keyboard focus follow-up

At the pre-fix baseline, recording the next focus move immediately after
the dismissed inspector left the DOM gave `Close inspector → Results on
this graph → More 3D graph actions`. The list had focused successfully
before the queued restoration stole focus. When that frame won first, the
same trusted Right Arrow scrolled the list normally; there was no layout
or calculation defect.

Restoration still returns to the opening control on Escape and Close.
It no longer runs if a newer inspector opens or a different control has
already taken focus. The production regression uses real Escape, Close,
pointer and keyboard input, plus an immediate post-removal focus handoff
in the fixture. It checks the focused list's real horizontal scroll and
preserves the same geometry, camera and readout assertions.

The focused gate passed in two independent Chromium runs and one managed
WebKit run. Workspace rail (19 scenarios), 2D math-result presentation
(13), all 1,896 frontend tests and the typed build also passed; lint
reported 86 existing warnings. The broader standalone graph-chrome matrix
can still time out showing the wide camera-preset labels after repeated
resize in Chromium; in WebKit it stops on the single-result footer layout
assertion before this focus test. Those unrelated checks were not altered,
and this does not claim a full cross-browser graph-chrome pass.
