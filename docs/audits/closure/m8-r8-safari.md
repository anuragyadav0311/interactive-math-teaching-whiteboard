# Native Safari and trackpad acceptance (owner evidence, not automated WebKit)

Use the clean audited worktree on the Mac. With its locked Node and Python environment active, run `node e2e/r8-safari-rehearsal.mjs <full-audited-commit-sha>`. This starts an isolated loopback service, builds the candidate, prints two throwaway logins and ends after 45 minutes or Ctrl-C. It doesn't open Safari, modify an existing class, or send mail. Do not post the printed password or private invitation.

1. Record exact SHA, macOS/Safari versions and physical input used. In normal Safari sign in as host. Open the invitation while signed out in a **new Private Safari window**, sign in as the writer and confirm continuation. Admit from host, then grant write and highlight separately.
2. Add a graph and equation. On the real trackpad, draw across the graph, highlight over it, pan and pinch, and move a graph card. Use keyboard focus to edit the equation. Change **only** a curve restriction and let it save. Verify the peer sees the same graph, marks, position, restriction and equation. Note any unwanted scrolling/focus jumps.
3. Disconnect/reconnect the writer using Safari's network tooling or reconnecting that disposable tab only. Keep the host open. Reopen the writer; compare with host. Export PDF and compare its drawing, equation, graph, shading and labels to both screens. Close/reopen the board; verify saved contents and unchanged restrictions. Note whether any change disappears or duplicates.
4. Inspect dark/light Home and workspace at phone and desktop widths. Record actual owner visual verdict and any gesture/layout problem. Write PASS/FAIL/NOT TESTED for each group; give symptoms/steps for any failure, without passwords or invitation tokens. Synthetic mouse actions and Playwright WebKit must never be counted as physical evidence.


## Physical rehearsal at d840b028 (failed, fixes require a new rehearsal)

Owner observed missing/stationary peer named cursors on graph interiors and during custom-object drags; a privately rotated host 3D scene displaced the peer’s interpretation of shared arrows; graph positions jumped on release. Equation occupancy differed by role, and exported PDF paint order and white paper differed from the actual dark board. Owner said other interactions tried looked good; no blanket physical pass was recorded. Two ordinary tabs sharing a cookie session is expected: use a separate Safari profile or Private window for the second account.

Fresh-candidate recheck: in those two independent sessions, hover/drag an equation and 2D/3D plot, orbit and point at the same surface, check deliberate private exploration and Follow class, then grant/revoke a writer during a held graph move. Compare a partially overlapped equation in both views and the exported PDF in each theme, including optional white print. Record exact SHA, Safari/macOS, physical trackpad, observed result for each, and stop only the disposable helper. No release GO until real-device and external gates are independently resolved.


## Owner retest at c534856c (partial pass; follow-up defects)

On the disposable 27.2 native Safari rehearsal, the owner confirmed equation
drag and graph synchronisation worked and most other tested paths looked good.
Five additional issues were reported: equation toolbar appearance, missing
mathematical hover marker on peer (named cursor did work), jerky low-frame-rate
following, inadvertent private Fit with difficulty returning, and dark PDF
native ink/unclear mathematical card edges. Owner requested approved InkPlot
logo plus classroom name in PDF header. The earlier reports remain open until
their changes are verified on a fresh exact candidate.

Before-shutdown synthetic lesson revision 51 was retained privately as board
content only (no accounts, invitations or credentials). The helper stopped and
its loopback port and test directory were checked closed. No production board
was accessed. Actual two-Chromium before/after timings, managed WebKit Canvas
filter repro, raster exports and final test receipts appear in the owner
transcript. Native results on the newer candidate must be supplied by the owner,
not inferred from managed WebKit.

Fresh retest focus: hover a visible curve and surface (teacher coordinate and
distinct peer marker appear, disappear on leave), smooth held graph drag and
2D/3D navigation, no accidental Fit detach while following, Explore privately
then Fit and Follow class without reload, scale-independent equation icons and
identical equation/graph layering, dark/light/white-print PDF native ink, graph
marks, card edges and classroom header. Owner can confirm each independently.
