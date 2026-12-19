# M8.S4 — Unified canvas-first workspace and contextual properties design

**Scope:** S4 only. The starting commit is `6f9a12533298f87282b855b1101dc1ca7861cc8c`. The backend protocol, persistence formats, mathematics implementations, and PageBackdrop rendering parameters are unchanged.

## 1. Design contract and technology choice

Compared the authoritative `docs/classroom-ui.md` with the Q4 and Q6 closure reports. Q4's separate far-right mathematics island and Q6's mutually exclusive inspector are the immediate predecessors replaced here. The supplied brief describes the owner's centered controls, compact drawing properties, graph canvas, and reduced header. The attachment for this turn contains the textual brief only; the owner reference screenshots were unavailable for direct side-by-side comparison.

The installed package and lockfile pin `@excalidraw/excalidraw` 0.18.1. Inspection of its `ExcalidrawProps` and `MainMenu` declarations and both desktop and mobile `LayerUI` implementations established:

- `renderTopRightUI(isMobile, appState)` and the composed `MainMenu` are public React extension surfaces.
- The public imperative API includes `setActiveTool`, `getAppState`, `updateScene` and `scrollToContent`. `onChange` reports native active tools and style state.
- The pinned package exposes no public arbitrary native toolbar-item insertion or selected-shape-property renderer. Desktop places `shapes-section`, `App-menu_top__left` and `layer-ui__wrapper__top-right` in its top grid. Mobile places the supported mathematics slot inside `App-toolbar-container`, with native properties in `.App-bottom-bar > .Island`.

The implementation uses the supported extension APIs plus a scoped, version-specific layout adapter. CSS groups the real native and mathematics controls adjacent inside the native desktop grid. The mobile native toolbar groups its tools intentionally within the same surface. A mutation observer discovers the actual native desktop or mobile property layout parent without positional timers. The app dock uses a stable portal mount so its property section hosts survive native layout replacement and expanded graph views. The native property editor itself remains the vendor implementation, including its stroke color, fill, stroke width, opacity, shape, and other selection-specific controls. No vendor source edits are required.

Native selection, Hand, shapes, arrows, line, pen, text, Image, Eraser, and native extra tools are preserved. Image, Frame, Magic frame and Embed join the authoritative tool vocabulary as board-only modes, so selecting one cannot leave the Highlighter appearing active. The native Laser is hidden as a duplicate of the shared wand action; native social links, native Save to, duplicate exports and Library UI retain their existing suppressed disposition. The product Board menu contains their relevant replacement functions. The original package licensing and serialized native data are preserved.

## 2. Delivered workspace changes

- Centered native + mathematics controls with direct role-appropriate actions and one visible drawing mode. The geometry follows the board column, including when People is docked. Width-responsive grouping is based on available canvas width.
- One properties dock with independently collapsible Drawing and object properties. Relevant native drawing properties open automatically, and the compact toggle hides all sections. Graph attachment and mark history appear only when relevant. The Highlighter settings apply colour and one of three bounded widths (8, 14 or 22) consistently to board, 2D and 3D view strokes using the existing `HighlightStroke` fields; session opacity remains the established renderer value. Native pen and shape opacity is exposed through the native editor. The native editor's blanket mobile `aside` rule is overridden only for the app properties sheet. Extended graph views receive the same dock through a stable portal anchor.
- New graph cards reserve desktop dock space and use viewport-aware placement. Existing saved and received graph positions are preserved. The selected border is subdued. Detailed mathematics and appearance remain in the inspector; the 3D projection control and the host's explicit **Sync view with everyone** action move into View, with the existing follow callbacks preserved.
- Board menu uses composed native `MainMenu.Item` entries with working Export, Find, focus mode, shortcuts, board settings and host-confirmed Clear. Find covers native text, equation LaTeX and the rendered graph summaries, selecting a match moves the local viewport. Search does not index image pixels or unlabelled vector geometry. Grid, properties visibility and light/dark mode are local preferences. The existing three-scope PDF dialog and export code are preserved.
- The header uses room title, save and Live status, role access, People, host-only Invite, secondary options and Leave. People remains closed on initial entry. Participant rows place action menus beside the participant name; the menu is portalled above the finite resizer target and permission/admission callbacks are unchanged.
- Existing dark and light workspace tokens supply the foreground surfaces. The dark destructive button derives its foreground, fill, hover, focus and disabled treatment from the semantic danger and surface tokens. The rendered dark graph inspector also exposed older, undefined CSS token aliases; mathematical helper text, warning/error readouts and cross-section inputs now use the actual text, warning, danger, border and surface tokens. The light destructive button and mathematical PageBackdrop parameters are untouched.

## 3. S3 prerequisite and regression follow-up

The starting commit's hosted run `50295852678` completed five of six jobs successfully. Its Browser job `155137274372` passed the graph collaboration and shared 3D camera checks, then aborted on `Page.navigate` immediately before the scene-survives-reload assertion. The failure point is consistent with the S2 durability guard opening a browser unsaved-work confirmation while the lesson has an unconfirmed change. The 3D and annotation browser fixtures now explicitly request Save now if present and wait for the real saved/loaded status before their persistence reloads. A later local full run confirmed the first annotation reload and the participant restart recovery, then hit the same prompt on the host's second reload; that reload now waits for live reconnection and confirmed save as well. The 3D reload passed locally with this repair, preserving the actual reload, camera sharing and persistence assertions. The role and inspector browser selectors were updated for S4's changed controls, preserving the permission and rendering checks. Product-page testing also caught two real failure causes:

- The rectangle autosave gesture began over the newly automatic native properties dock. The fixture now obtains actual exposed canvas coordinates with `elementFromPoint`, performs a real rectangle drag and waits for `Saved`.
- A full-load verification page could complete redemption while the frontend was still hydrating a pre-verification `/auth/me` response, and the visible success link could be followed before account refresh. `VerifyEmailPage` now waits for account hydration and reports the successful outcome after the authenticated refresh. The complete product-pages suite passed 19/19, including the original reusable-invitation and reload checks.

Repeated PDF export uncovered a closed dialog's hidden Close button being found by the old unscoped fixture. The menu dialog now only mounts its content while its mode is active, and the PDF fixture acts on the actual open export dialog and verifies it closes. The stale-graph conflict fixture waits for the actual dropped graph-update frame. The full focused 2D graph suite passed 19/19, including every PDF scope and the visible stale-update conflict. The final focused annotation suite passed all 44/44 checks, including both reloads, backend restoration and cascade deletion.

## 4. Verification and evidence

Actual running application screenshots and test logs are recorded locally in `docs/evidence/m8-s4/` on the repository volume. They are ignored by Git by the existing repository policy. The reproducible acceptance entry point is `node e2e/s4-workspace-design.mjs` with the existing Playwright browser installations. The harness creates its own room and four separately authenticated browser contexts. Screenshot names identify the actual engine, role, interaction state, applied theme and viewport width.

The acceptance harness checks 390, 768, 1024, 1280 and 1440 px for all four roles and both themes; native pen/shape and Highlighter; stacked 2D and 3D object properties; independent collapse and global hide/reveal; narrow properties; People and actual participant-menu hit targets; Board menu and export; Find, keyboard shortcuts, grid and fullscreen; recovery. Screenshots are captured from the real application after interaction. The visual reference comparison remains subject to owner review because the screenshot references were not included in the supplied attachment.

### Local executed gates

| Check | Result |
| --- | --- |
| `backend/.venv/bin/python -m pytest -q --db-engine=sqlite --basetemp=docs/evidence/m8-s4/scratch/pytest -o cache_dir=docs/evidence/m8-s4/scratch/pytest-cache` | PASS — 1287 passed, 18 skipped, 12 warnings. The initial restricted run had seven loopback SMTP socket failures; the full run with local loopback access passed. |
| `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | PASS — 5 assertions. |
| `cd frontend && npm test -- --reporter=dot` | PASS — 70 files, 1785 tests. |
| `cd frontend && npm run lint` | PASS — exit 0, existing lint warnings reported. |
| `cd frontend && npm run build` | PASS — TypeScript and production bundle; existing large-chunk warning. |
| `cd frontend && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts --reporter=dot` | PASS — 6 files, 55 tests. |
| `node docs/audits/m8-math-regressions.mjs` | PASS — 23 assertions. |
| `M8_E2E_ONLY=product-pages M8_E2E_FRONTEND=preview node e2e/run.mjs` | PASS — 19/19, including account verification, autosave, invitation reuse and regeneration. |
| `M8_E2E_ONLY=graph M8_E2E_FRONTEND=preview node e2e/run.mjs` | PASS — 19/19, including actual three-scope PDF downloads and stale graph conflict. |
| `node e2e/s4-workspace-design.mjs` | PASS — 140 screenshot/hit-test cases and four contrast checks (7.41:1 light, 6.91:1 dark) across Chromium and WebKit production builds, plus exercised board menu actions, independent properties, highlighter colour/width on all three surfaces, role visibility, native shape selection and reconnect. |
| `S3_EVIDENCE_DIR=docs/evidence/m8-s4/s3-regression node e2e/s3-shared-laser.mjs` | PASS — 44 Chromium/WebKit checks, including rendered remote laser trails, graph occlusion, repeated and long highlight gestures, permissions, touch and interrupted capture recovery. |
| `git diff --check` | PASS. |

The commands above were executed using existing node and Python dependencies, isolated classroom/account data, and T7 temporary paths. PostgreSQL and fresh Docker startup are hosted CI gates. The complete legacy browser-suite rerun uses the same development-server mode as hosted CI. Owner acceptance remains pending, including comparison with the owner's unavailable reference screenshots.

### Evidence examples (local files)

- `docs/evidence/m8-s4/chromium-host-empty-light-1440.png` — centered native/math group and compact header.
- `docs/evidence/m8-s4/chromium-host-native-shape-selected-light-1440.png` — actual native selection and editable properties.
- `docs/evidence/m8-s4/webkit-host-pen-dark-390.png` — mobile native property sheet.
- `docs/evidence/m8-s4/chromium-host-2d-stacked-light-1440.png` and `docs/evidence/m8-s4/webkit-host-3d-stacked-dark-1440.png` — independent contextual sections and full graph canvas.
- `docs/evidence/m8-s4/chromium-host-expanded-3d-properties-dark-1440.png` — actual expanded graph properties.
- `docs/evidence/m8-s4/webkit-host-narrow-graph-light-390.png` — graph navigated into the narrow viewport with the scrollable properties sheet.
- `docs/evidence/m8-s4/chromium-host-participant-menu-dark-1440.png` — portalled permission menu above the resizer.
- `docs/evidence/m8-s4/webkit-host-board-menu-dark-1440.png` and `docs/evidence/m8-s4/webkit-host-export-light-1440.png` — working Board menu and consolidated export.
- `docs/evidence/m8-s4/chromium-host-reconnect-dark-1440.png` — genuine backend restart and reconnect status.

### Hosted/browser follow-up

The initial S4 code commit `ba0e33ac44d94e5918d05869b7ccba614bc248b6` was pushed to main. Hosted run `50340854307` completed five of six jobs successfully, including both database engines, fresh Docker, the frontend and dependency drift. Browser job `155292718697` reached the sync-recovery suite, where the real parameter drag exposed a new workspace regression: inspector pointer events propagated to the owning graph card, causing an auto-selection to switch the open Math tab back to Style during the drag. The inspector now owns its pointer events and selecting an already-inspected graph preserves its active category. The sync fixture scopes the slider to the actual graph property panel, checks its pointer hit target and numeric value, and requires a real graph mutation before testing conflict/rebase outcomes. The stale-tab reconnect case also handles a real browser beforeunload confirmation as the explicit leave-anyway decision it intends to test; it still reconnects inside the deletion's autosave window. Ordinary persistence reloads instead wait for confirmed save.

The local full preview-browser run on the first code commit reached 161 passing checks before a second host reload after the backend restart was blocked by the same unsaved-work prompt. The reload now waits for live reconnection and confirmed save; the focused annotation suite subsequently passed 44/44. The View-inspector fixtures exercise the relocated 2D sync and 3D projection actions using their actual controls, retain the rendered-axis/pixel assertions, and wait for a confirmed save before ordinary placement reloads. The final sync-recovery run passed 25/25, including real numeric slider edits, both conflict decisions, stale-tab deletion reconnect and shared 2D axes. The board-sync suite passed 11/11 and the durability suite passed 10/10 in the hosted development-server mode. The initial preview-mode durability invocation could not load its development source-module import; the actual CI-mode rerun passed. The follow-up commit `5c0b14fc4f3c99ebec6fbe834957349ee9ab4e41` triggered hosted run `50437520526`; SQLite, PostgreSQL, frontend, Docker startup and the dependency report passed while Browser was still executing. The subsequent navigation check identified a high-zoom fixture coordinate on the non-draggable header portion behind the dock. The fixture now deliberately hides properties for its canvas-transform scenario and hit-tests the actual move handle. The final focused navigation run passed 53/53, including both cards' high-zoom moves, resize, camera pixels, reload, and second-browser placement.

Additional focused results on the same product implementation: S1 transforms 31/31, product refinement 26/26, responsive 15/15, and graph editor 20/20. All retain rendered geometry, persistence, permission and actual input assertions.

Hosted run `50438090014` on `78055f9367a8679fb662698d6c399100e4939944` passed five of six jobs. Browser job `155627582453` passed the earlier failing graph navigation and sync scenarios and proceeded to the S1 bound-arrow/grouping scenario. Its writer-group BOARD_ACK timed out. The native keyboard contract uses Command on Apple platforms and Control elsewhere, while the fixture had always sent Command, including on the Linux runner. The fixture now chooses the modifier from the actual browser platform, sends uppercase `G` for Shift+G, and uses the same platform modifier for text selection and undo. It deliberately hides properties during the selection marquee, verifies the starting pointer hits the interactive canvas, and waits for the outgoing rectangle group/ungroup mutations before asserting server acknowledgments and convergence across the three accounts.

The corrected `M8_E2E_ONLY=m8s1-transforms node e2e/run.mjs` run passed 31/31 with exit code 0. It recorded group IDs `[1,1]`, group movement convergence, ungroup IDs `[0,0]`, and the remaining reorder, image, undo, multi-tab, permission and durable clear checks.

The complete local development-server regression run (`node e2e/run.mjs`) finished with 404/405 and exit code 1. Its single failure was the durable-clear check in the earlier S1 fixture: all live clients were confirmed empty, but the lesson GET still contained seven elements at revision 27. The fixture checked after 800 ms, earlier than the normal 1,200 ms autosave debounce in `lessonAutosave.ts`. A live board ACK confirms collaborative state, and the host separately persists the durable lesson. The final fixture polls the real lesson endpoint for the empty saved board within a 20-second budget, without forcing a save; the same durable-content assertion remains in place.

The final focused S1 run after that change (`M8_E2E_ONLY=m8s1-transforms node e2e/run.mjs`) passed 31/31, exit code 0, with zero durable elements at revision 24. The complete historical run and final focused run logs are retained as `docs/evidence/m8-s4/scratch/browser-regression-final-dev.log` and `docs/evidence/m8-s4/scratch/m8s1-transforms-final-durable-clear.log`.

### Hosted closure

**PASS — 6/6 jobs** on commit `b736d949af274a90b37d18b25b83c9d387a2b452` ([GitHub Actions run 50440193730](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50440193730)). The intervening run `50439759231` was canceled when the final fixture correction was pushed. The completed run passed SQLite, PostgreSQL 16, frontend lint/unit tests/type-check/build, fresh Docker Compose startup, dependency drift, and the real-stack browser suite. Browser job `155634435859` reports **405/405**, including grouped rectangle IDs `[1,1]`, ungrouped IDs `[0,0]`, and zero native elements in the persisted cleared lesson at revision 13. All S4 code and regression corrections are committed and pushed. The following documentation-only closure records this verified product commit.

**Owner visual acceptance remains pending.** The actual Chromium and WebKit evidence covers the requested widths, roles, themes and interaction states. The owner's reference screenshots were not supplied with the text attachment, so direct comparison with those screenshots awaits the owner. No S5 work has begun.

The raw acceptance output is `docs/evidence/m8-s4/scratch/s4-browser-final.log`; the local S3 evidence run is separate from the original S3 evidence directory.
