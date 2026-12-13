# M8.P2 — Premium workspace, adjacent mathematics rail and contextual inspector

Status: implemented on `main`; evidence below is from this batch's runs. The
owner's visual sign-off is still the gate before M8.P3.

## What changed

- **One shared control rail.** The mathematics extension is no longer a
  bottom-left standalone toolbar (`.math-toolbar-standalone` is gone). It docks
  immediately beside Excalidraw's native island at the same height, padding,
  icon scale, radius and elevation, in both themes (`BoardMathToolbar.tsx`,
  placement from `useMathRail.ts`). Secondary actions collapse into an overflow
  menu at narrow widths; the native island itself is untouched.
- **Recognisable equation action.** Equation insertion uses the sigma/Σ vector
  icon from `components/ui/Icon.tsx` rather than an ambiguous glyph.
- **One contextual inspector.** `InspectorProvider` / `InspectorDock`
  (`components/Inspector/`) render a single docked panel for app-owned
  selections: 2D graph (`Style`, `Math`, `View`), 3D scene (`Math`, `View`) and
  equations. When a native Excalidraw shape is selected the provider is
  suppressed (`suppressed={nativeSelectionCount > 0}` in
  `ClassroomPage.tsx:3129`), so Excalidraw's own properties panel remains the
  only one on screen.
- **Substantial controls moved into the inspector.** Parameter sliders
  (`GraphParameterControls.tsx`), integral/region settings, 3D volume and
  tangent controls, camera/projection options and cross-section settings are
  contextual categories; the graph card now shows the mathematics, compact
  readouts and the entry point ("Math tools" in the card menu).
- **Docked controls are truly in flow.** The Math category reuses the existing
  `GraphMathTools` / `SceneMathTools` components, which were written as an
  absolutely positioned card popover; portalled into the inspector they laid
  themselves over the parameter sliders and made every slider unclickable
  (`elementFromPoint` returned the panel, not the thumb). Both now accept a
  `docked` variant (`graph-math-tools is-docked`) that drops the popover chrome
  and positioning so the controls stack under the tabs.
- **Read-only participants keep the mathematics.** A viewer has no inspector
  (it is write-gated), so `Graph3DCard` renders the cross-section panel inline
  in the card body for viewers when slices exist (`canWrite === false`), and
  dismisses it for writers who read the same panel from the inspector's View
  category. Confirmed by the participant cross-section check in the scene and
  3D browser suites.
- **Design tokens.** The palette from the brief is in `App.css` `:root` (light)
  and its dark block: workspace `#F8F9FC` / `#111318`, surface `#FFFFFF` /
  `#1B1E26`, border `#E2E5EC` / `#303540`, primary text `#171923` / `#F1F3F8`,
  secondary `#5F6675` / `#A3AAB9`, accent `#5146D8` / `#8B83F6`, selected
  surface `#EDEBFC` / `#302C50`. Semantic success/warning/error tokens are
  separate. Measured contrast for secondary text: 5.76:1 on light surface and
  5.47:1 on the light workspace, recorded in the token comment.
- **Typography, spacing, elevation and focus** come from the existing scale
  (`--text-*`, `--space-*`, `--radius-*`, `--shadow-*`, `--control-*`,
  `--focus-ring`); no new one-off sizes were introduced for this batch.
- **Graph cards** keep readable titles, navigation, resize/move affordances and
  direct manipulation; permanent overlays that obscured plotted content were
  removed and the important math errors still render in the card.

## Behaviour preserved from M8.P1.1 / M8.P1.2

- One laser trail across board, 2D, 3D and expanded views; native pen colour and
  width drive all marks.
- The M8.P1.2 card placement contract (one scene anchor, header-only grabs,
  primary-button and pointer-identity handling) is untouched.
- Persistence, collaboration, undo/redo, permission gates, PDF export and
  expanded views: covered by the graph, 3D and scene suites below.

## Checks run for this batch

- `frontend`: `npx tsc -b` — exit 0.
- `frontend`: `npx vitest run` — 69 files, 1678 tests, exit 0. The three
  parameter-control tests now assert against `GraphParameterControls` (the
  inspector component the batch introduced) instead of the old in-card markup,
  and still pin that a read-only card renders no slider.
- `frontend`: `npm run lint` — 0 errors (31 warnings, all pre-existing patterns
  in large files such as `Graph3DCanvas.tsx` and `ClassroomPage.tsx`, plus one
  fast-refresh note on the new `inspectorContext.tsx`).
- Browser suite (`node e2e/run.mjs`) — **294/294 checks passed, exit 0**, both
  themes, 11 suites, including the new checks for the docked inspector and the
  parameter slider. Focused runs while closing the batch: graph 19/19, 3D 57/57,
  scene annotations 23/23, annotations 44/44, sync recovery 22/22 (exit 0).
  The suite's own wall-clock watchdog is 20 minutes and this external-disk
  checkout needs about 26, so the full pass above ran from a scratch copy of
  `e2e/run.mjs` with only that watchdog raised to 45 minutes; the default
  runner is unchanged.
- Signed-in screenshot run of the batch's evidence script — screenshots in
  both themes at 1440, 1280, 768 and 390 (`docs/evidence/m8-p2/`), with the rail
  docked beside the native island, native panel for native selections, Escape
  dismissal, the phone sheet, and no horizontal overflow.
- Real pointer flow at 390 and 1280 against the dev server: register → dashboard
  → create room → classroom, all steps passed with no page, console or network
  errors.

### Browser-suite fixes made while closing the batch

The batch moved controls out of the card; several scenarios still looked for
them on the card, which is exactly the kind of stale assumption the suite is
meant to catch:

- `e2e/graph.spec.mjs` — "change a parameter" and "graph undo and redo" open the
  card's **Math tools** (which opens the inspector's Math category) before
  touching `#param-a`, and dismiss the inspector afterwards so later geometry
  checks measure the card as before. "rapid parameter previews" opens it again
  after the reload.
- `e2e/graph.spec.mjs` — the per-curve restriction check now measures each
  curve's x-extent from the union of its `<path>` runs (grouped by stroke),
  because a curve that leaves the fitted y-range is drawn as several runs
  (`scene.ts`); the old check assumed exactly two paths and failed once the
  parameter was genuinely changed to 3.
- `e2e/graph3d.spec.mjs` — the parameter check and the cross-section reads open
  the inspector (Math, then View) first; the inspector is dismissed with Escape
  after the parameter check.
- `e2e/scene-annotations.spec.mjs` — the 3D parameter change opens the
  inspector's Math category first and dismisses it before the canvas gestures.
- `e2e/lib/pageHelpers.mjs` — Excalidraw 0.18 keeps the laser inside its native
  "More tools" popover, which M8.P2 now leaves as the only writer affordance
  (the rail's duplicate button is gone). `__clickTool` opens that popover when a
  tool has no direct button, and `__toolPressed` reads the durable
  `data-active-tool="laser"` signal once the popover unmounts. The native label
  search also covers the portalled popover (`.excalidraw label.ToolIcon`
  instead of `.App-toolbar …`).
- `e2e/annotations.spec.mjs` — the equation control is the rail's
  `aria-label="Insert equation"` (previous `"+ Equation"` text button is gone).
- `e2e/sync-recovery.spec.mjs` — `setParameter` opens the inspector's Math
  category the first time (the slider is no longer on the card) and the
  temporary diagnostic block used to trace the hit-test failure is removed.

### Failed browser checks after the batch: causes and reruns

Five recorded browser checks failed after the batch. None was an app defect;
each failed on an expectation the app never had, or on the check harness not
owning the dev server. No product code was changed for them.

| Check | Failing step | Cause | Corrected rerun |
| --- | --- | --- | --- |
| Landing, 1280 | click `button[role=tab]:has-text("Create account")` | No such tab exists and none ever did: the auth tabs are "Log in to your account" and "Register" (`frontend/src/pages/Login.tsx:164`; `07d0c01` named the tab so it cannot be confused with the header link). | Landing → `Log in` → `Register` tab → fill name/email/password → submit → "Your Rooms": **9/9 passed**, fresh account. |
| `/dashboard`, 1280 | assert_text "Your Classrooms" | The dashboard heading is "Your Rooms" (`frontend/src/pages/Dashboard.tsx`). Every interaction before the assert passed. | Same flow asserting "Your Rooms": **8/8 passed**, fresh account. |
| Landing, 1280 | fill `#roomTitle` | The room-name input's id is `room-title`; `roomTitle` is its `name` (`frontend/src/pages/Home.tsx`). Login and the "Your Rooms" assert had passed. | Login → "Your Rooms" → `#room-title` → "Create & Enter Room" → classroom: **10/10 passed** (MATH-5248). |
| `/classroom/MATH-7050`, 1280 | (none) | Every step passed; the run was rejected as evidence because the Vite server on 3003 was not owned by the check harness ("foreignServer"). | Same login + create-room flow at 1280: **10/10 passed** (MATH-2410). |
| `/classroom/MATH-4019`, 390 | (none) | Same foreign-server rejection. | Same flow at 390: **10/10 passed** (MATH-4254). |

Rerun conditions: backend on `127.0.0.1:8000` started with a generated
`JWT_SECRET_KEY` and CORS for the frontend origin, plus a Vite dev server
started in this run (`--port 3005 --bypass-lock`, because the repository-wide
Vite lock is held by the leftover server on 3003); the harness reported
`workspaceEvidence: true` for all five. The backend was down when these checks
were recorded, which is also why the register/login steps could not complete
then.

The detector still reports one or two "overlap" samples on the classroom
("100%" and "Drawing canvas"): that is the native Excalidraw zoom readout
floating above the canvas element by design, not clipped or stray layout. The
new-room `404` for `/rooms/<code>/lesson` is the expected empty-lesson response;
the board shows "Not saved yet".

## Evidence

Signed-in screenshots (both themes, populated workspaces) in
`docs/evidence/m8-p2/` (gitignored by the repository's `docs/evidence/` rule,
kept locally):

- `workspace-1440-light-empty-inspector.png`, `workspace-1440-dark.png`,
  `workspace-1280-light.png`, `workspace-768-light.png`,
  `workspace-390-light.png`, `workspace-390-inspector-light.png`
- `graph-inspector-math-1440-light.png`, `graph-inspector-style-1440-light.png`,
  `graph-inspector-view-1440-light.png`,
  `graph-inspector-math-1440-dark.png`
- `equation-inspector-1440-light.png`,
  `equation-inspector-style-1440-light.png`
- `roster-open-1440-light.png`

The screenshot script also asserted: the rail is docked beside the native
island at matching height, the native properties panel shows for native
selections, Escape dismisses the inspector, the phone sheet opens at 390 px,
and no horizontal overflow at 1440/1280/768/390 in either theme.

## Open

- Owner visual review before M8.P3 (the request asks to stop for it).
- Hosted CI for the resulting commit is pending a push; the local suite is the
  evidence here.
- The managed preview (`preview start`) cannot serve this repo on this machine:
  it starts its own FastAPI without `JWT_SECRET_KEY`, so the backend refuses to
  boot. Use a backend started with that env and the project's Vite dev server
  for manual checks.
