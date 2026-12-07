# M8.C3.1 — Graph annotation foundation

**Starting SHA** `dfe8b74e33db49cfaa3a9a387bf2926229f04443` on `experimental`, verified after fetching and inspecting the clean checkout.

**Implementation SHA** `12cafdaceebd9d411d75de13d4d548c836624b0e`. This report is a documentation-only follow-up. Its exact commit and hosted workflow are recorded in the delivery message.

## Findings reconciled from both audits

| Finding | Reproduction and root cause | Implemented behavior |
| --- | --- | --- |
| 2D annotations had no edit history | The existing UI could add or erase marks. It had no selection, style or text editor and no annotation history | Select and drag a mark in the plot, change colour, width or text, delete it, or undo and redo an acknowledged action |
| Annotation identity and authority could diverge | A duplicate add replaced an existing ID in place. A REST save accepted client-supplied author names and had no actual target check. Reproduced all three defects in the regular backend suites | The server owns authorship and timestamps and validates the target. The modern command requires the current mark revision and a per-connection lease and sequence. Every accepted change yields canonical state |
| 3D annotation types stopped at the prototype | The generic backend accepted only a 2D graph ID and had no versioned coordinate-space contract | Version 2 supports graph data, normalized 3D screen coordinates, and a named surface with domain-checked x/y coordinates. The 3D drawing interface remains a later batch |
| Boundary strokes disappeared | The starting browser run reproduced an ordinary board highlight that became invisible where it entered an opaque plot. The earlier audit also identified the same stacking issue with native freehand ink | Board-space strokes are painted through the clipped plot layer. Highlights contained in one graph stay attached to its data. Crossing highlights stay board-anchored. Native freehand keeps its board anchor throughout |
| Revocation and conflicting edits needed stronger coverage | The old durable add path was optimistic, and the sender received no acknowledgment. A revoked or stale client could retain local state inconsistent with the room | Drafts remain transient. The room rechecks write permission on every command, and read-only highlighting keeps its independent authority. Rejected actions report a notice and do not commit a mark |
| The native board laser could be hidden by an opaque plot | The trail existed in the DOM below the graph. The Chrome plot crop had 0 red pixels with the native trail active | Preserve Excalidraw’s native tool and gesture handling, and paint a short-lived board overlay driven by its permitted pointer events. The overlay is transparent to hit testing and never writes to the lesson |
| Deleting a graph could leave marks in the saving tab | The reader received the original deletion event. The deleting socket was excluded, so its stale mark list could outlive the graph through a save. A new backend assertion saw `BOARD_SNAPSHOT` arrive where the deletion confirmation was expected, and a real browser reproduced marks remaining in the saved lesson | The origin now receives its own deletion acknowledgment, clears annotation history and pending writes for that graph, and preserves the separate graph undo entry |
| Annotation recovery depended on re-publication | After a restart, the client could re-add historical marks under a different author. Manual and scheduled saves could overlap from a single page | The room recovers saved marks and their target graphs from the lesson. Autosave persists the authoritative live annotation collection when available. Manual saves use the same ordered queue |

The [primary audit](../m8-closure-audit.md#4-graph-annotation-and-drawing) confirmed the original graph-local tools and identified unverified overlap, erasing and permission changes mid-stroke. Its P2-16 tracks the missing 3D lifecycle. The [prior audit](../m8-closure-audit.prior-run.md) records the missing direct editing and undo/redo under M7.5, mixed-stroke and permission gaps under M5.4, and missing scene storage and authorization under M8.5 and P1-07. This batch addresses the shared wire and storage portion of those 3D findings. Both reports and their diagnostic material were preserved. PDF fidelity and interaction with 3D annotations remain assigned to their respective batches.

## Contract, behavior and alternatives

- Version 1 rows continue to use implicit 2D graph-data coordinates. Version 2 specifies `coordinateSpace` and a server revision. The same IDs, point layout and stored meaning survive. No data backfill is needed. Target kind, object identity, coordinate bounds and tool geometry are checked before any change. The backend also preserves attribution on lesson duplication.
- A single `GRAPH_ANNOTATION_COMMAND` adds, edits, removes or restores a mark. React applies canonical events and records only acknowledged history. Conflicting operations compare that mark's revision, so other marks and graph definitions have independent histories. Old connection leases cannot write after reconnect.
- Removal is whole-mark erasing, including for pen paths. Each accepted erasure is one history entry. Partial erasing would require an atomic multi-mark split and revisioned restore under new IDs. The current batch preserves stable IDs and whole-mark undo. The room retains the last 128 removed marks for restore and clears this history on cold restart. User undo history clears on reconnect.
- Board ink and crossing highlights keep board coordinates. The overlay paints a clipped visual copy in plots without reordering the general graph, equation or toolbar layers. Native freehand inside the plot uses a uniform-width rendering of its path. Graph-local mark gestures remain clipped and anchored to their plot.
- Kept native SVG for 2D plots, the existing Excalidraw canvas, and the existing Three.js integration. Kept the lesson's JSON collection and schema version. **No SQL migration or dependency changes** were required. Version 1 lesson fixtures verify that older clients and older annotation rows still round-trip.

## Before and after evidence

- The first backend regression sweep reproduced two failures for absent coordinate-space validation and a reused ID overwriting another author's mark. A separate red protocol test failed because the starting server had no revisioned command. Two REST red cases reproduced missing-target acceptance and forged author name acceptance.
- In the starting Chrome fixture, the existing pen, laser, shapes, text, transform and participant checks passed. The new board-to-graph test timed out because the plotted portion was absent. The implementation produced clipped paths with geometry on both sides of the plot boundary in both directions.
- In separate host and participant Chrome contexts, the new edit test changed position, colour, width and text, then undid, redid, deleted and restored the same ID. The lesson endpoint returned the final ID, style and revision before navigation. One development run exposed the need to wait for the move acknowledgment before allowing style edits. The UI now disables write controls for that mark while its command is pending.
- The Chrome evidence includes both directions of native pen and highlighter crossings, a graph drawn above an overlapping equation, a full-board pan of (−50, +25) pixels and a 10% board zoom. The native pen and plot translated and scaled together. Visual captures show the selected red text mark and the native paths visible inside the plot. The plot overlay preserves Excalidraw and card control hit targets. The opaque graph controls and outer card margin cover underlying board-space ink outside the plot.
- Two independent Chrome browser contexts recover the edited mark after reload and an actual backend restart. The lesson duplication endpoint preserved the edited ID and geometry. The participant added an unrelated mark while the host undid and redid an edit. A deliberately delayed incoming mark event produced a genuine stale write and visible rejection. Reconnecting recovered the canonical text and the author erased the entire mark. Deleting a graph then removed its marks in both browsers and from the persisted lesson.
- A hosted run exposed a gesture starting inside Excalidraw’s floating controls. The native board test now finds exposed canvas hit targets. A later run timed out on the line acknowledgement. The tool test now waits for the plot’s actual pointer surface, checks the expected tool and a new ID, and prints the browser's sync notice on failure. [Initial native pen failure](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47681415824) · [Hosted line confirmation timeout](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47752115331).

## Verification

| Gate | Command and result |
| --- | --- |
| SQLite | `python -m pytest --db-engine=sqlite -q`, **1,081 passed**, 3 PostgreSQL-specific skips, 6 warnings |
| PostgreSQL | `python -m pytest --db-engine=postgresql -q`, **1,084 passed** on PostgreSQL 16.15, 6 warnings |
| Focused backend | `python -m pytest --db-engine=sqlite -q tests/test_graph_annotations.py tests/test_graph_annotation_events.py tests/test_lesson_annotations.py`, **57 passed**. After the deletion confirmation fix, `python -m pytest --db-engine=sqlite -q tests/test_graph_annotation_events.py tests/test_graph_events.py tests/test_lesson_annotations.py` reported **47 passed** |
| Frontend | `npm test`, **1,479 passed** in 65 files |
| Lint, type-check and production | `npm run lint` and `npm run build` passed, including `tsc -b`. Existing React lint and bundle size warnings |
| Lockfile consistency | `npm ci --prefer-offline` passed in a clean directory. `uv pip sync --offline --dry-run --require-hashes` verified 37 packages. Both tracked lockfiles are unchanged |
| Full browser | `node e2e/run.mjs` from an isolated checkout. **120/120** passed after the persisted deletion fix, then **121/121** passed with the native laser pixel regression. |

## Commits and files

- `a4039ed` `refactor(annotations): validate versioned graph and scene marks`
- `e3679fe` `feat(annotations): edit confirmed marks and route board strokes across plots`
- `99b4549` `test(annotations): cover two-client editing and boundary gestures`
- `e56c91d` `fix(annotations): wait for acknowledged moves before editing`
- `d42b266` `test(annotations): start boundary gestures on the drawing canvas`
- `af8f20b` `test(annotations): validate plot hit targets and board transforms`
- `127b377` `test(annotations): verify stale edits and graph deletion in two browsers`
- `df1e0d0` `test(annotations): wait for confirmed history controls`
- `bed2939` `test(annotations): recognize active tools after reconnect`
- `1b3ac0c` `fix(annotations): confirm graph deletion and persist its cascade`
- `9817b4f` `fix(whiteboard): keep the native laser visible over graphs`
- `3cd7da2` `test(whiteboard): sample the painted native laser trail`
- `c77fb8a` `docs(audit): record M8.C3.1 annotation closure evidence`
- `5bb2de8` `test(whiteboard): wait for native laser input readiness`
- `16764e8` `docs(audit): record final browser readiness verification`
- `26e1e7d` `test(whiteboard): focus the participant for native animation`
- `cff4ec4` `docs(audit): record foreground animation verification`
- `fb6ca17` `fix(whiteboard): avoid rearming an active board laser`
- `532ebb9` `docs(audit): record native laser mount verification`
- `39639bb` `test(whiteboard): sample composited frames during laser gestures`
- `cc1f98a` `docs(audit): record composited laser verification`
- `d7f3842` `fix(whiteboard): render permitted board laser gestures across plots`
- `3cc5aea` `docs(audit): record board laser overlay evidence`
- `63bf5a8` `test(whiteboard): measure the actual laser overlay bounds`
- `4d54296` `docs(audit): record overlay paint verification`
- `28c51e1` `test(whiteboard): keep the laser gesture continuous in Chromium`
- `fc85254` `docs(audit): record continuous laser input verification`
- `12cafda` `fix(whiteboard): honor pointer-only laser authority directly`
- `docs(audit): record pointer-only laser verification`

- `backend/app/graphs/annotations.py`
- `backend/app/lessons/service.py`
- `backend/app/websocket/annotation_commands.py`
- `backend/app/websocket/manager.py`
- `backend/app/websocket/router.py`
- `backend/tests/test_graph_annotation_events.py`
- `backend/tests/test_graph_annotations.py`
- `backend/tests/test_lesson_annotations.py`
- `docs/graphs.md`
- `e2e/annotations.spec.mjs`
- `frontend/src/App.css`
- `frontend/src/components/Graph/GraphAnnotationLayer.tsx`
- `frontend/src/components/Graph/GraphBoardLayer.tsx`
- `frontend/src/components/Graph/GraphCard.tsx`
- `frontend/src/components/Graph/graphIsolation.test.ts`
- `frontend/src/components/Whiteboard/BoardLaserOverlay.tsx`
- `frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx`
- `frontend/src/components/Whiteboard/HighlightOverlay.tsx`
- `frontend/src/graph/annotationHistory.test.ts`
- `frontend/src/graph/annotationHistory.ts`
- `frontend/src/graph/annotations.ts`
- `frontend/src/graph/boardStrokes.ts`
- `frontend/src/pages/ClassroomPage.tsx`
- `frontend/src/services/lessons.ts`
- `frontend/src/services/websocket.ts`
- `frontend/src/store/lessonPersistence.ts`
- `frontend/src/store/useLessonSync.ts`
- `frontend/src/types/graph.ts`
- `frontend/src/types/lesson.ts`
- `docs/audits/closure/m8-c3-1-annotation-foundation.md`

## Remaining limits and verdict

History is connection-local and does not split strokes. Screen and surface storage
are available for a future 3D annotation interface. Bounds on the room's WebSocket
state, stroke points, payload size, and coordinates remain enforced. PDF rendering
of durable marks is outside M8.C3.1.

The [completed six-job implementation run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47754002631) recorded 120 browser checks. The [deletion acknowledgment run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47754634724) recorded both database suites and the browser suite. Its frontend source assertion expected the cleanup call within the first 700 characters of the event handler. Moving that cleanup before the peer-only logic restored the assertion. A local run of the time-budgeted 3D performance checks failed during concurrent verification and passed on rerun without changing the thresholds. The [first closure workflow](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47755303554) timed out waiting for a paintable trail. The pixel check now waits for the native laser cursor on an exposed canvas and checks geometry while the pointer is still moving. A [subsequent headless run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47755801662) still produced no live SVG trail, although the local suite saw it. The fixture explicitly focuses the participant tab and waits for visibility before reading the rendered trail. The [focused-tab run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47756255317) still reproduced the missing path. The mount callback now restores the tool only if it changed, avoiding a reset during a valid gesture. The focused local regression verified a live painted path. The [mount-guard run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47756781488) still missed the transient path between browser probes. A Chrome trace showed the path alternating between painted and empty frames during the gesture. The regular browser regression now samples composited frames throughout the drag and measures red pixels inside the plot. The [composited-frame run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47757288311) still failed to paint over the plot and exposed blocked text hit targets in the Linux fixture. The native tool now drives the board’s own transient painting layer. The text checks wait for an exposed plot point before sending pointer input. The [first overlay run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47757997283) passed 120 of 121 browser checks. Its reduced screencast still missed the red pixels. The visual regression now waits for the application’s polyline and samples a full-resolution screenshot at its actual viewport bounds. The [full-resolution run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47758511117) timed out waiting for the span. The fixture sends the browser pointer events in order without waiting for each protocol round trip, and observes the span during the gesture. The [continuous-input run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47759023329) still timed out on Linux. The pointer-only overlay now uses the room’s highlight authority directly. The real browser check draws a diagonal and measures actual SVG points before sampling visible pixels. The final completion status is tied to the exact report commit in the delivery message.

**Verdict: PASS** for the M8.C3.1 product acceptance criteria. Existing lesson data and original audit files remain compatible. Closure is gated on the exact report commit's six hosted jobs. The full 3D drawing workflow and PDF fidelity have separate batch criteria.
