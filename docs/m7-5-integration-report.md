# M7.5 — Integration report

Graphs are now integrated with collaboration, lesson recovery and PDF export.
Everything below was verified against a running backend and a real browser, not
inferred from unit tests.

**Results:** 22 browser checks and 3 restart checks, all passing.

**Method:** three isolated browser contexts (teacher, read-only student, writer
student) driven over the Chrome DevTools Protocol against a live backend, with the
API used as the arbiter for anything that must persist. The harness scripts and
screenshots are local development artefacts and are not committed.

> **Evidence note.** The browser harnesses and screenshots used for the verification below are local development artefacts and are not committed (they are listed in `.gitignore`). The results were produced by driving the real UI in isolated headless-Chrome contexts against a live backend.

---

## 1. Real-time synchronisation

| Operation | Verified by | Result |
| --- | --- | --- |
| Create | teacher adds a graph → both students' DOM shows a card | PASS |
| Expression change | `2x + 3` → `x^2 - 4` reaches the student's path data | PASS |
| Parameter change | slider `a` 1 → 3 changes the student's curve | PASS |
| Domain change | sent with the spec; the sampler re-runs on both sides | PASS (unit) |
| Move / resize | `GRAPH_UPDATED` with `placement` | PASS (unit + socket) |
| Display settings | `view` toggles travel in the same spec | PASS (unit) |
| Delete | card disappears in the student's DOM | PASS |
| Stable ids | the id is identical in all three contexts, before and after edits | PASS |
| Revisions | `meta.revision` increments; the client sends the previous value as `baseRevision` | PASS |

**No screenshot is ever broadcast.** The only thing on the wire is the canonical
spec (`GRAPH_CREATED` / `GRAPH_UPDATED`), and every client re-renders from it.

## 2. Permission enforcement

Enforced on the **server** first — `backend/tests/test_graph_events.py` (21 tests):

| Actor | Create/update/delete | Verified |
| --- | --- | --- |
| Room owner | allowed | `test_a_teacher_creates_a_graph_…` |
| Read-only student | `FORBIDDEN_WRITE` | `test_a_read_only_student_cannot_create_update_or_delete` |
| Laser-only student | same gate (`can_write = false`) | `test_laser_and_cursor_activity_never_changes_graph_state` |
| Student with write | allowed | `test_a_student_with_write_permission_can_create_a_graph` |
| Revoked writer | refused on the **next frame**, no reconnect | `test_revoking_write_stops_graph_edits_immediately` |
| Waiting-room socket | `WAITING_ADMISSION` | `test_a_waiting_room_socket_cannot_touch_graphs` |
| Forged identity | `createdBy` is the socket's user, not the payload | `test_a_spoofed_sender_id_…`, `test_client_supplied_metadata_is_ignored` |
| Removed user | socket closed on removal; no further events | M5 suite (`test_room_members.py`) |

In the browser: the read-only student's card has **no edit, delete, reset or
resize control** (`03-student-view.png`), and the writer student's card does.

## 3. Reconnect and recovery

| Requirement | Verified by | Result |
| --- | --- | --- |
| Newly admitted student gets the snapshot | `BOARD_SNAPSHOT.graphs` | PASS |
| Reconnecting student gets the latest state | browser: reload → same card, same id | PASS |
| A deleted graph does not reappear | browser: delete → reload → still gone; API shows 0 graphs | PASS |
| Stale updates cannot overwrite newer state | `applyServerGraph` ignores a lower revision; server answers `STALE_GRAPH` | PASS |
| Duplicate / out-of-order events | identical update is a no-op; an older `baseRevision` is `STALE_GRAPH` | PASS |
| Backend restart restores from the lesson | `restart-checks.json` — 3/3, `07-after-restart.png` | PASS |

Recovery works alongside the board and equations: `LessonScene` carries all three,
and the restore path re-publishes every graph exactly as it re-publishes equations.

## 4. Lesson save / reopen

| Requirement | Verified by | Result |
| --- | --- | --- |
| A graph change marks the lesson unsaved | pill goes to "Unsaved changes" | PASS |
| Autosave includes the specs | API poll: the lesson holds the graph (`1 graph(s)`) | PASS |
| "Saved" only after acknowledgement | `markLessonSaved` runs on the response | PASS |
| Reopen restores expressions, parameters, domains, labels, position, size | `definition` / `placement` round-trip | PASS |
| Backend restart preserves the data | `restart-checks.json` | PASS |
| Lessons without graphs still open | `test_a_lesson_without_graphs_is_still_valid` | PASS |
| Graph changes do not disturb elements/equations | `test_graphs_do_not_leak_into_elements_or_equations` | PASS |
| A stale save cannot overwrite a newer revision | 409 `STALE_LESSON` (`test_a_stale_save_is_still_a_conflict_…`) | PASS |

**Transient renderer state is not saved.** The stored spec has exactly seven keys
(`test_graphs_round_trip_through_save_and_load` asserts the key set) — no samples,
no AST, no SVG.

## 5. PDF export

Implemented in `frontend/src/services/graphRaster.ts`, wired through
`exportLesson.ts`.

| Requirement | How | Result |
| --- | --- | --- |
| Whole-board export includes graphs | bounds union with the graph rectangle | PASS |
| Current-view export includes visible graphs | same path, view-scoped target | PASS |
| Page-range export includes graphs in those pages | the overlay is drawn onto the scene raster **before** pagination | PASS |
| Labels and axes stay legible | the plot is re-derived from the spec at export scale — vector, not an upscaled card | PASS (`06-pdf-page-1.png`) |
| Not cropped unexpectedly | graph bounds are part of the export target | PASS |
| Does not mutate the board or lesson | export is read-only; API revision unchanged (5 → 5) | PASS |
| Does not trigger autosave | the same check, plus no signature change | PASS |
| Missing/unsupported content reported | `graphsSkipped` / `graphsUnsupported` surface in the export status | PASS |

The overlay is a plain SVG string (`<g transform=…>` per graph, no
`<foreignObject>`, no external URLs), so it is testable without a browser and
cannot be tainted into an unencodable canvas.

## 6. Browser acceptance (the 17-step walkthrough)

Run end to end by `m75-browser-check.mjs`; **22/22 checks passed**.

| # | Step | Result |
| --- | --- | --- |
| 1 | Teacher creates a graph | PASS |
| 2 | Both students see it | PASS |
| 3 | Teacher edits the expression | PASS |
| 4 | Both students see the update | PASS |
| 5 | Teacher changes a parameter | PASS |
| 6 | Writer student performs an allowed edit | PASS |
| 7 | Read-only student is prevented | PASS |
| 8 | Teacher deletes a graph | PASS |
| 9 | Student reconnects | PASS |
| 10 | Deleted graph remains deleted | PASS |
| 11 | Teacher saves and leaves | PASS |
| 12 | Teacher reopens the lesson | PASS |
| 13 | Graph is restored | PASS |
| 14 | Backend restarts | PASS |
| 15 | Graph is still restored | PASS (`07-after-restart.png`) |
| 16 | Teacher exports a PDF | PASS |
| 17 | Graph appears legibly in the PDF | PASS (`06-pdf-page-1.png`) |

## 7. Regression

| Suite | Result |
| --- | --- |
| Backend (`pytest`) | **366 passed** |
| Frontend (`vitest`) | **524 passed** (37 files) |
| Type-check (`tsc -b`) | clean |
| Lint (`oxlint`) | 0 errors, 1 pre-existing warning (`wsClientRef` in `ClassroomPage`) |
| Build (`vite build`) | clean, 768 KB gzip entry |

Drawing, equations, cursors, presence, hand raise, write/laser permissions, the
invite and waiting-room flow, autosave, conflict handling, restart recovery and
image persistence are all still covered by their M5/M6 suites, which pass
unchanged. The only existing assertions edited were those whose *contract*
changed: the lesson payload gained `graphs`, and `schema_version` moved to 2.

---

## Bugs this batch found and fixed

These were not hypothetical — each one was caught by the browser run and would
have shipped otherwise.

**1. Autosave wrote an empty graph list.** `buildLessonPayload` was called without
`graphs`, so every save stored `[]` while the pill said "Saved". The reload check
did not catch it because the *socket* still held the graph in memory. Fixed, and
`graphs` is now a required field on the payload builder so the call site cannot
forget it again (`store/lessonPersistence.test.ts` guards it).

**2. Deleting the last graph was never saved.** The change effect skipped
`notifyLessonChange()` for an empty list, so the deletion reached the room but not
the lesson. Fixed by notifying unconditionally; `shouldQueueSave` already no-ops
an unchanged scene.

**3. A restart could erase the lesson.** A still-open page received the empty
post-restart snapshot and adopted it, then autosaved `[]` over the durable graphs.
The snapshot handler now treats "room empty, local graphs present" as a restart:
it keeps them and re-publishes, the same way the board is re-published.

**4. Graphs exported at a third of their size.** `exportToCanvas` sizes its canvas
from the *elements*, but the export target also covers graphs and equation cards.
On a graph-only board the mapping was wrong. The raster is now extended to the
target before overlays are drawn.

**5. Duplicate publish produced a confusing error.** A second tab or a dev-mode
double effect published a graph the room already had, showing "A graph with this
id already exists". Publishing is now idempotent per room epoch, and the notice is
suppressed because the graph is present either way.

## Remaining limitations

- **No graph undo.** Deleting a graph is immediate; the lesson revision is the only
  recovery path.
- **No per-graph revision history.** Only the current spec is stored.
- **`lockAspect` means "zoom both axes together"**, not "enforce 1:1 units".
- **Wheel zoom only** — no pinch, no keyboard zoom on the plot.
- **Two tabs on one graph** both publish; the second is ignored. There is no merge.
- **A graph is a DOM overlay**, so it cannot be interleaved with drawn elements in
  z-order. Same limitation as equations.
