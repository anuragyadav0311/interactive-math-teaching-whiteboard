# M8.C3.2 — Interactive 3D annotations

**Starting commit** `5445e91b16662929cbe63caf47eda66081c02563` on `experimental`. A fetch confirmed that the checked-out branch and remote matched. The M8.C2.2 and M8.C3.1 closure reports were already present.

**Implementation commit** `ff2b6519896759c6fe914e8f7cdbc6497f0b14a3`. The report commit and its exact hosted result are recorded in the delivery message to avoid a self-referential commit hash.

## Audit findings and reproduction

| Finding | Starting evidence | Implemented behavior |
| --- | --- | --- |
| 3D marks had no product lifecycle | The [primary audit’s P2-16](../m8-closure-audit.md#42-p2-16--3d-annotations-model-only-no-product-path) and the [prior audit’s P1-07](../m8-closure-audit.prior-run.md) identified the same gap. The starting Chrome scenario created and rendered a scene in separate contexts, then timed out waiting for **Annotate 3D graph** | Compact drawing, navigation, and inspection modes are available from the card. Durable scene marks use the existing versioned annotation collection and its server-confirmed history |
| Attachment validation stopped at domain bounds | The starting backend accepted a scene-surface pen sample where `1/x` was undefined. The regression also covers a path across the pole whose endpoints and interior quarter samples are finite, an unsupported surface rectangle, and client-supplied author identity | The server validates the current object, schema, tool, mathematical domain and finite height samples using the safe AST. Supported interval checks guard rational and domain boundaries. The client additionally checks intervals and rendered ray hits during the gesture |
| Scene edits left stale surface attachments | A scene update removed the source surface while `BOARD_SNAPSHOT` still returned its annotation | Scene updates remove marks and restoration entries belonging to deleted surfaces. The server sends the pruned mark IDs to the origin and peers. Deleting a whole scene uses the existing graph cascade |
| Temporary scene pointing had no camera-aware relay | The starting browser had no 3D highlight or laser controls. The earlier 3D annotation module only modeled projection | The server relays normalized short-lived signals with a camera key. A different camera does not display that signal. A matching camera with a different viewport aspect adjusts x using the shared vertical field of view |

Both original audits and their diagnostics were preserved. The primary audit’s separate P1-07 concerned nonlinear planes and belonged to M8.C2.2.

## Implementation and compatibility

- **Draw on view** stores normalized `[x, y]` in `[0, 1]`, relative to the real viewport with the origin at its top left. Pen, line, arrow, rectangle, ellipse and text use the existing SVG stroke geometry. These coordinates survive camera changes, card movement and resizing.
- **Draw on surface** supports pen strokes and text labels on a named height field. Pointer samples come from the Three.js raycaster. A stroke stops at the first gap or different object. Its projection re-evaluates the height field on each current definition and updates with rendered camera frames. Existing 3D rendering and camera controls remain in use.
- Surface marks are intentionally rendered above occluding objects and clipped by the viewport. They become unavailable when the object is hidden, its domain or height is undefined, or the attachment cannot be projected. Stroke continuity checks conservatively stop where a segment cannot be certified. Deleted surfaces are cascaded.
- Drawing mode owns the annotation pointer and cancels when the camera or permissions change. **Navigate** restores the camera interaction and Escape closes the annotation interaction. Keyboard drawing uses arrows and Enter. Surface and view erasers delete whole marks and are included in the same acknowledged undo history.
- Durable creation and editing require server-verified write permission. Hosts can manage all marks and writers can manage their own. Sequence leases and per-mark revisions come from M8.C3.1. Drafts disappear when cancelled or after submission. The room applies only canonical accepted mutations.
- The laser and highlighter require server-verified highlight permission. The relay has normalized, bounded points and an actual scene target. It expires in 900 ms for laser and 3 seconds for highlighter. Temporary signals are absent from board snapshots and persisted lesson data.
- The 2D data-space contract and existing lesson JSON format are preserved. **No database migration or dependency changes** were required. PDF integration remains a separate batch.

## Regression and visual evidence

- Before implementation, the Chrome fixture stopped at the missing toolbar. Backend red runs reproduced acceptance of undefined coordinates and annotations remaining in the room after an object was removed. The normal test suites now cover both failures.
- Two independent Chrome browser contexts created, moved, edited, erased and restored marks. They verified touch input, keyboard drawing, write revocation mid-gesture, same-camera pointing, live synchronization, and restart recovery. The persisted lesson endpoint confirmed the four durable marks before restart and confirmed cascade deletion afterwards.
- The screenshot fixture measured 243 painted red pixels over the interactive viewport. It captured the separate screen stroke and the attached stroke after orbit. Browser geometry assertions show that the view path stays fixed while the surface path changes with orbit and parameter edits.
- The backend snapshot verifies the pointer payload is not persisted. The test covers normalized coordinates, rejection of a missing scene, and rejection after highlight permission is revoked. The surface tests cover unsupported geometry, forged authorship, off-centre singularities, and authoritative cascades.

## Verification

| Gate | Command and result |
| --- | --- |
| Backend SQLite | From `backend`, `python -m pytest --db-engine=sqlite -q` returned **1,083 passed**, 3 PostgreSQL-specific skips, 6 warnings |
| Backend PostgreSQL 16 | From `backend`, `python -m pytest --db-engine=postgresql -q` returned **1,086 passed**, 6 warnings using an isolated password-protected loopback database |
| Focused backend | `python -m pytest -q backend/tests/test_graph_annotation_events.py backend/tests/test_lesson_annotations.py` returned **28 passed** |
| Frontend | `npm test` returned **1,481 passed** across 65 files |
| Lint, type checking and production | `npm run lint` and `npm run build` passed. The build includes `tsc -b`. Existing lint and bundle size warnings remain |
| Lockfile consistency | A clean `npm ci --prefer-offline` completed. `uv pip sync --offline --dry-run --require-hashes` checked 37 packages and required no changes. Both lockfiles are unchanged |
| Browser | `node e2e/run.mjs` against disposable services. **136/136** passed in the full suite. The expanded focused Chrome run passed **17/17**, including moving a mark and erasing and restoring a whole surface stroke. The final workflow runs all scenarios together. |

## Commits and files

- `fd6fb08` `feat(graph3d): validate scene marks and relay temporary pointers`
- `7a20033` `feat(graph3d): draw and edit view and surface annotations`
- `d05756b` `test(graph3d): verify the two-browser annotation lifecycle`
- `ff2b651` `test(graph3d): cover mark movement, erasure, and write authority`
- `docs(audit): record M8.C3.2 annotation closure evidence`

- `backend/app/graph3d/validation_math.py`
- `backend/app/graphs/annotations.py`
- `backend/app/lessons/service.py`
- `backend/app/websocket/annotation_commands.py`
- `backend/app/websocket/manager.py`
- `backend/app/websocket/router.py`
- `backend/tests/test_graph_annotation_events.py`
- `docs/audits/closure/m8-c3-2-annotations-3d.md`
- `docs/graphs.md`
- `e2e/run.mjs`
- `e2e/scene-annotations.spec.mjs`
- `frontend/src/App.css`
- `frontend/src/components/Graph/GraphBoardLayer.tsx`
- `frontend/src/components/Graph3D/Graph3DAnnotationLayer.tsx`
- `frontend/src/components/Graph3D/Graph3DCanvas.tsx`
- `frontend/src/components/Graph3D/Graph3DCard.tsx`
- `frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx`
- `frontend/src/graph/annotationHistory.ts`
- `frontend/src/graph/annotations.ts`
- `frontend/src/graph3d/annotations3d.test.ts`
- `frontend/src/graph3d/annotations3d.ts`
- `frontend/src/graph3d/threeScene.ts`
- `frontend/src/pages/ClassroomPage.tsx`
- `frontend/src/services/websocket.ts`
- `frontend/src/types/graph.ts`

## Limits and verdict

Surface attachments support explicit height fields and the pen and text tools. Attachments use the covered geometry and omit a segment gap. The server uses a bounded mathematical validation budget, with interval boundary detection for the families it can prove. The viewport presentation is deliberately above occluders. Temporary signals are camera-local rather than surface-attached. Undo history has the same connection lifecycle as the 2D implementation. The batch covers wheel-based navigation, mouse, keyboard and emulated touch through Chrome. Physical trackpad and touch hardware were outside the automated environment.

The [verified implementation workflow](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47823507957) passed all six jobs. The exact report commit is the delivery gate and its workflow result is linked in the delivery message.

**Verdict: PASS** against the M8.C3.2 product acceptance criteria. Delivery requires the exact report commit's hosted gate to pass.
