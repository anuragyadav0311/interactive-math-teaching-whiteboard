# Durable lessons (M6)

A **lesson** is the durable copy of one classroom's board. There is exactly one
lesson per room: the room *is* the lesson, and `archived` hides it without
destroying the row.

Before M6 this table existed but nothing wrote to it, so every restart lost the
board and the UI reported `stateLost`.

## What is stored, and what is not

| Stored | Not stored |
| --- | --- |
| Excalidraw elements (`board_state_json`) | cursor positions |
| Equation objects (`equations_json`) | hand raises |
| Free-form `notes` | presence / sockets |
| `schema_version`, `revision`, timestamps | WebSocket tickets, rate-limit buckets |

Transient collaboration state stays in the process and dies with it, as before.

**Images are not persisted yet.** The client never sends Excalidraw's
`BinaryFiles`, so an element referencing a pasted image has no binary behind it.
This is a known M6 limitation (see "Not done" below).

## Database setup

Local development needs nothing beyond the default:

```bash
cd backend
python -m uvicorn app.main:app --reload      # DATABASE_URL unset -> sqlite:///./mathclass_dev.db
```

`DATABASE_URL` overrides it (see `.env.example`). Docker Compose already points
the backend at PostgreSQL.

## Schema and migration

There is no Alembic yet. The repository's established approach is
`create_all()` plus an idempotent additive migration list in
`app/database/session.py`:

- `_ADDITIVE_COLUMNS` — `(table, column, DDL)`; applied only when the inspector
  reports the column missing.
- `_ADDITIVE_INDEXES` — `CREATE ... IF NOT EXISTS`, idempotent by itself.

Both run from `init_db()` at application startup (the FastAPI lifespan) and from
`python -m app.cli provision-teacher`. **Starting the app migrates the database.**
To run it deliberately:

```bash
cd backend
python -c "from app.database.session import init_db; init_db()"
```

M6 added to `lessons`: `schema_version` (default 1), `revision` (default 0),
`archived` (default false), `updated_at` (nullable), plus the unique index
`uq_lessons_room`.

Notes for anyone editing that list:

- Use `DEFAULT FALSE`, not `DEFAULT 0`, for booleans — a bare integer default is
  invalid for `BOOLEAN` on PostgreSQL.
- `ADD COLUMN` cannot take a non-constant default on SQLite, which is why
  `updated_at` is nullable and set by the ORM instead.
- This mechanism only handles **additive** changes. A rename, type change or
  backfill needs a real migration tool; that is the recommended next step before
  the schema grows further.

Verified by `tests/test_lesson_restart.py::test_migration_upgrades_an_existing_lessons_table`,
which builds the pre-M6 table, migrates it, and asserts the rows survive.

## API

All endpoints are owner-only. A caller with no membership row gets **404** (the
same as `GET /rooms/{id}`) so room codes cannot be enumerated; an admitted member
who is not the owner gets **403**.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/lessons` | Lessons for rooms the caller owns, newest save first. `?include_archived=true` to include archived. |
| `GET` | `/rooms/{id}/lesson` | 404 when nothing has been saved yet. |
| `PUT` | `/rooms/{id}/lesson` | Full replacement. Requires `base_revision`. |
| `PATCH` | `/rooms/{id}/lesson` | Rename. |
| `POST` | `/rooms/{id}/lesson/archive` | `{"archived": true|false}`. |
| `DELETE` | `/rooms/{id}/lesson` | Deletes the lesson; the room is untouched. |

### Conflict semantics

`PUT` is optimistic: the client sends the revision it started from.

- `base_revision` equals the stored revision → write, revision becomes N+1.
- `base_revision` differs → **409** with

```json
{"detail": {"code": "STALE_LESSON", "message": "...", "current_revision": 3}}
```

The client must not overwrite silently: it either reloads, or the teacher
explicitly chooses to keep the local board and writes over the newer copy at the
revision the server reported. There is no merge.

### Validation

Rejected before anything is written, so a failed save can never damage the
previous snapshot:

| Rule | Response |
| --- | --- |
| `schema_version` other than 1 | 422 |
| element/equation without a usable `id` | 422 |
| non-finite number (`NaN`, `Infinity`) | 422 |
| more than 5 000 elements or equations | 413 |
| serialised payload over 4 MB | 413 |

The 422 body is sanitised (`app/core/validation.py`): echoing a `NaN` back
crashed the JSON encoder, turning a clean rejection into a 500.

## Access policy

- Only the room owner can read or write a lesson. Students have live board
  access only; they never receive a durable copy over HTTP.
- Deleting a room deletes its lesson (`ON DELETE CASCADE`).
- Archived lessons are hidden from the default list but remain readable.

## Client workflow (M6.3 / M6.4)

The classroom is the only place a lesson is written. A lesson is never saved by a
student, and never by a page that has not read the stored revision first.

### Save states

| State | Pill | Meaning |
| --- | --- | --- |
| `idle` | Not saved yet | No stored copy and nothing to save. |
| `loaded` | Loaded saved lesson | The stored copy was read. This is a read, not a write. |
| `pending` | Unsaved changes | Local edits are queued for the next autosave. |
| `saving` | Saving… | A request is on the wire. |
| `saved` | Saved | **Only after the server answered 200.** |
| `failed` | Save failed | The write did not land; the board is untouched. |
| `conflict` | Save conflict | The base revision was stale (409 `STALE_LESSON`). |

The transitions live in `store/lessonPersistence.ts` as pure reducers, so
"Saved" cannot be reached except through `markLessonSaved`, which is called from
the `.then` of a successful `PUT`.

### Autosave

`store/lessonAutosave.ts` runs two timers:

- **debounce, 1200 ms** — a burst of strokes becomes one write.
- **max wait, 8000 ms** — a teacher who never stops drawing still gets a save.

Edits made while a request is in flight are kept and saved immediately after it
settles, so a slow server cannot swallow the last stroke. A 409 cancels the queue
instead of retrying the same payload.

Autosave starts only after the stored revision is known: before that, any write
would either guess `base_revision` or overwrite a copy this page has not seen. If
the stored copy cannot be read at all, the banner says so and saving stays paused
until it succeeds.

### Flush points

| Moment | Behaviour |
| --- | --- |
| **Leave** | Awaits `flush()`, capped at 2.5 s, then navigates. |
| **End session** | Awaits `flush()` before the session is closed. |
| **`pagehide`** | Best-effort `keepalive` request, skipped above ~60 KB because browsers cap keepalive bodies. |

### Restoring on open

1. Wait for the live `BOARD_SNAPSHOT` (the server's first frame) before deciding.
2. If the live board has content, keep it — it is newer than the stored copy —
   and save it instead of replacing it.
3. If the live board is empty and the stored copy has content, apply the stored
   copy with `forceApply` (which also adopts the scene version, so the restore is
   neither echoed nor re-saved) and push it to the live room so students see it.
4. For 10 s after a restore, an *empty* live snapshot is ignored: the live room
   has not caught up yet, and applying it would erase the board that was just
   recovered. A snapshot with content ends the window immediately.

`store/lessonPersistence.ts` owns rules 2–4 (`decideLessonRestore`,
`shouldIgnoreSnapshot`) so they are unit-tested rather than inferred from
component behaviour.

### Failures and conflicts

Nothing is discarded automatically. The banner offers, and each destructive
choice needs a second, explicitly labelled click:

| Situation | Actions |
| --- | --- |
| `failed` | **Retry save** (re-sends the current board) · **Reload saved copy** → "Confirm: discard my board" |
| `conflict` | **Keep my board** → "Confirm: overwrite saved copy" (adopts the reported revision) · **Reload saved copy** → "Confirm: discard my board" |

A failed save is not re-queued by the same unchanged scene — otherwise the very
render that showed "Save failed" would replace it with "Unsaved changes"
(`shouldQueueSave`). New content always queues; retrying identical content is an
explicit action.

### Lessons list

`GET /lessons` drives a "Saved lessons" panel on the dashboard for signed-in
educators, with loading, empty, error and retry states. Opening a row goes to
that classroom, where the restore above runs.

### Transient state

Cursors, hand raises, presence and highlight strokes are separate React state and
are not part of the payload: `buildLessonPayload` returns exactly `elements`,
`equations`, `notes` and `baseRevision`, and a test asserts no other key can
appear.

### Permissions

The client gate (`canPersistLesson`) mirrors the server's: authenticated,
`EDUCATOR`, and the room's owner. Students never see the pill, the banner or the
list, and the endpoints would refuse them anyway.

## Verified in a real browser

Chrome (headless, CDP) drove the actual UI, not the API directly:

1. Sign in, create a classroom, pick the free-draw tool from Excalidraw's
   toolbar, draw with synthetic pointer input, wait for **Saved**; the stored
   lesson matched the board.
2. Reload: the board came back, the pill read **Loaded saved lesson**, and no
   state-loss banner appeared; the scene survived the reconnect snapshot.
3. Restart the backend: reopening the lesson restored the board, the dashboard
   listed it, and following that link reopened the restored board.
4. A competing writer advanced the revision; the next autosave showed **Save
   conflict**, kept all local elements, and "Keep my board" → confirm wrote over
   the newer copy at the reported revision.
5. With the backend stopped, drawing showed **Save failed** and kept the work;
   after restarting, **Retry save** wrote the whole board and cleared the banner.

## PDF export (M6.6)

Roadmap basis: "Make PDF export a teacher action… provide a clear 'Download board
as PDF' action and indicate any unsupported content; ensure equations and graphs
render legibly across pages."

### Where it lives

`Download board as PDF` sits with the other session controls in the roster
footer, next to Share and End session — not in the header, which is already at
four controls (progressive disclosure). It is rendered **only for the room
owner** (`canPersist`), the same gate as saving. Students have no export control
and no lesson data to export; the client-side export reads the scene the owner's
own page already holds, so there is no new endpoint and no authorization path to
bypass.

### What is exported

The scene is read from the live Excalidraw instance **at click time**
(`getSceneElementsIncludingDeleted()`, `getAppState()`, `getFiles()`), not from
React state and not from the last saved snapshot. A board that has unsaved edits
exports exactly what the teacher is looking at.

Reading is all it does. The scene is not mutated, so nothing is re-saved: the
stored revision is unchanged after an export (asserted in the browser run).

### Page size, orientation and pagination

The M6.1 design did not specify export geometry, so the rules are decided here
and implemented in `services/exportLayout.ts`:

| Decision | Value | Why |
| --- | --- | --- |
| Paper | A4, 150 DPI (1240×1754 px; 595.28×841.89 pt) | The common classroom printer size. |
| Orientation | Landscape when the board is wider than tall (ratio > 1.05), else portrait | The page follows the board rather than letterboxing it. |
| Margins | 40 px sides, 64 px header, 44 px footer | Keeps the title and page number off the drawing. |
| One page | When the board fits the board area at **≥ 0.5×** | Below that, strokes and text stop being legible. |
| Upscaling | Up to 6× | The board renders as vectors, so this adds real detail; the raster caps bound the work. |
| Pagination | Tiled at 1:1, left→right then top→bottom, max **12** pages | Preserves stroke scale on big boards instead of shrinking them. |
| Raster caps | 8192 px longest edge, 40 MP total | Browser canvas limits; exceeded only by shrinking the render scale. |

Every page repeats a header (`lesson title`, `Room CODE · exported YYYY-MM-DD
HH:MM UTC`) and a footer (`Page n of N`). That satisfies "identifies the lesson
and export date" without listing participants.

Two scopes are offered: **Whole board** (default) and **Current view** (the
visible rectangle, clipped to the board). An explicit rectangle selection is
deferred — the roadmap's "defined page/selection" is served by the view scope.

**Background and theme.** The page background is the board's own
`viewBackgroundColor`, and the scene is rendered with `exportWithDarkMode:
false`. That means a teacher working in the dark UI gets a light, printable PDF
with dark strokes — the same behaviour as Excalidraw's own image export — while
an explicitly chosen board background colour is still respected.

### Equations

Equations are **not** Excalidraw elements. They are KaTeX HTML cards in a
separate DOM layer (`EquationBoardLayer`), so `exportToCanvas` cannot see them
and would silently drop every equation on the board.

They are therefore composited onto the exported raster in
`services/equationRaster.ts`: each card is re-rendered as HTML inside an SVG
`<foreignObject>`, with the KaTeX CSS and its woff2 fonts **inlined as data
URLs** (an SVG loaded as an image cannot fetch external resources), then drawn
onto the canvas at the equation's board position and scale. Card chrome (white
background, border, padding) is reproduced; the edit toolbar is not, because it
is UI, not content.

Fidelity: the math is the same KaTeX rendering the class saw, at the same
position. The one difference is that the toolbar is absent and the card does not
scale with screen zoom (it scales with the export, which is what a document
needs).

Failure is reported, never silent: if the overlay cannot be produced, the export
still completes but the status line says "N equations were not drawn into the
PDF", and `equationsSkipped` is set on the result.

Equations also join the **export bounds**. Without that, an equation sitting
beside the strokes was cropped off the page — the card sizes are measured from
the real DOM (`measureEquationCards`) rather than estimated, so a long equation
cannot be clipped.

### Images

Images pasted into a live session render from Excalidraw's in-memory
`BinaryFiles`, which are passed to the renderer. Lessons do not persist those
bytes (see "Known limitations"), so a restored board can reference an image with
nothing behind it. Those elements are counted (`countMissingImages`) and the
status line reports how many were left out — the export never pretends a blank
rectangle was content.

### Empty boards, large boards, failures

| Situation | Behaviour |
| --- | --- |
| Empty board | `LessonExportError('EMPTY_BOARD')`, message in the status line, no file |
| View scope with nothing visible | `NOTHING_IN_VIEW` |
| Renderer throws | `RENDER_FAILED`, retry offered |
| Page encode / PDF assembly fails | `PDF_FAILED`, retry offered |
| Board beyond the page budget | Tiled to the cap and reported as scaled down |

The button shows `Preparing PDF…` with `aria-busy` while working, and the status
line is a polite live region (assertive `alert` on failure). Success is only
claimed after the file has been built.

### Why a hand-written PDF writer

The only thing needed is "one JPEG per page plus a line of text", which PDF 1.4
supports natively (`DCTDecode`). Adding a PDF library for that would be a large
bundle for a small job, so `services/pdf.ts` writes the document directly:
catalogue, page tree, two standard fonts, one image XObject per page, an xref
table with real byte offsets. It is deterministic, which is what makes its
structure testable.

Everything is client-side. No lesson content is sent anywhere: the only network
requests during an export are for the app's own KaTeX font files, which the
stylesheet already points at.

### Two browser behaviours worth remembering

Both were found by exporting a real board and looking at the output:

1. **A `blob:` SVG taints the canvas.** Drawing an SVG image from a blob URL
   marks the canvas as cross-origin, so `toBlob`/`toDataURL` throw and no page
   can be encoded. A `data:` URL does not. The overlay uses a data URL.
2. **`exportToCanvas` leaves its scale on the 2D context.** Compositing the
   overlay without resetting the transform multiplied the equations a second
   time (they came out ~4× too large). The overlay now saves, resets to identity,
   draws, and restores.
3. **`getDimensions` must return `scale`.** Returning only width/height resizes
   the canvas but renders the scene at 1×, leaving the board in a corner of a
   blank image.

### Verified in a real browser

Chrome (headless, CDP) drove the actual UI and the downloaded files were opened:

- Board with two strokes and a KaTeX equation → **1 page**, equation legible and
  in place, header and footer correct, lesson revision unchanged afterwards.
- Empty board → refused with "This board is empty…", no file produced.
- Board spread over three screens → **9 pages**, `Page 5 of 9` verified by
  rendering that page; strokes land on the pages that contain them.
- Current view → 1 page, separate file (`-view.pdf`), so the two exports do not
  overwrite each other.
- `pdfinfo` reports A4 and the expected page count; `pdftotext` extracts the
  title, room/date line and page numbers.

## Known limitations

- **Images are still not persisted** (no `BinaryFiles` are sent), so they cannot
  be exported from a restored lesson; the export counts them and says so.
- Export geometry is fixed (A4, 150 DPI). A paper-size choice is a later
  enhancement; the layout module takes the constants as parameters.
- The React Compiler lint declines to optimize `ClassroomPage` (one warning, no
  errors) because the WebSocket client ref is assigned inside an effect while
  also being read by a callback passed to `useLessonSync`. The pattern is
  correct; the compiler simply cannot prove it.
- No merge and no version history beyond `archived`.

## Not done in this batch

- Image/file persistence.
- Image (PNG/SVG) export, graph objects (M7), and any format other than PDF.
- A user-selectable paper size or explicit rectangle selection for export.

