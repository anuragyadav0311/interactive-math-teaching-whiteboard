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
| Graph specifications (`graphs_json`, M7) and durable graph marks (`graph_annotations_json`) | presence / sockets, laser and temporary highlights |
| Image bytes (`lesson_files`, one row per file) | WebSocket tickets, rate-limit buckets |
| Free-form `notes` | rendered graph pixels, sampled points, ASTs |
| `schema_version`, `revision`, timestamps | |

Transient collaboration state stays in the process and dies with it, as before.

**Images are persisted, bounded, and room-scoped.** An image element references a
`fileId`; the bytes live in `lesson_files` and are fetched when the lesson is
restored, so a screenshot survives a refresh, a reopen, a backend restart and a
PDF export. The board payload keeps only the reference, so a 1 MB image is
uploaded once rather than on every autosave tick. See "Images and files" below.

## Database setup

Local development needs nothing beyond the default:

```bash
cd backend
python -m uvicorn app.main:app --reload      # DATABASE_URL unset -> sqlite:///./mathclass_dev.db
```

`DATABASE_URL` overrides it (see `.env.example`). Docker Compose already points
the backend at PostgreSQL.

## Schema and migration

Alembic owns the schema. Nothing in the application issues DDL; `create_all()`
survives only in the test fixture.

```
backend/
  alembic.ini                 # no URL: env.py takes it from settings/DATABASE_URL
  alembic/env.py              # imports Base.metadata, batch mode on SQLite
  alembic/versions/
    0001_pre_m6               # baseline: the schema before M6
    0002_lessons_durable      # revision / schema_version / archived / updated_at
    0003_lesson_files         # image bytes, one row per (lesson, file_id)
  app/database/migrations.py  # detection + upgrade, used by the app and the CLI
```

### Commands

```bash
cd backend
alembic upgrade head                 # apply everything
alembic downgrade -1                 # step back one revision
alembic current                      # where this database is
alembic history --verbose            # what exists
```

The API calls the same code on start (`app/database/session.py::init_db`), so
`uvicorn app.main:app` migrates an empty database and upgrades an existing one.

### Adopting an existing database

`init_db` never runs a blind `stamp`. It inspects the schema, decides which
revision the database *is*, and only then records that revision:

| Detected | Meaning | Action |
| --- | --- | --- |
| no tables | fresh | `upgrade head` |
| `lessons` without `revision` | pre-M6 | stamp `0001_pre_m6`, upgrade |
| `lessons` with `revision`, no `lesson_files` | M6 | stamp `0002`, upgrade |
| `lesson_files` present | current | no-op at head |
| anything else | unknown | **refused** with the difference, database untouched |

A database that matches nothing — or one whose `alembic_version` disagrees with
its schema — raises `SchemaMismatch` and the API refuses to start. That is
deliberate: a wrong stamp would make every later migration run against the wrong
assumptions, which is worse than a loud failure.

If you hit it, compare `alembic current` with the table list, fix the database by
hand, and re-run. `tests/test_migrations.py` covers all five rows above, plus a
downgrade to the baseline.

### Model/metadata consistency

`tests/test_migrations.py::test_fresh_database_reaches_head_and_matches_the_models`
runs Alembic's own `compare_metadata` between a migrated database and
`Base.metadata`. A model change without a migration fails that test.

## API

All endpoints are owner-only. A caller with no membership row gets **404** (the
same as `GET /rooms/{id}`) so room codes cannot be enumerated; an admitted member
who is not the owner gets **403**.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/lessons` | Lessons for rooms the caller owns, newest save first. `?include_archived=true` to include archived. |
| `GET` | `/rooms/{id}/lesson` | 404 when nothing has been saved yet. |
| `PUT` | `/rooms/{id}/lesson` | Full replacement. Requires `base_revision`. |
| `POST` | `/rooms/{id}/lesson/duplicate` | Copies the lesson into a new classroom owned by the caller; 201 with `{room_code, lesson}`. |
| `PATCH` | `/rooms/{id}/lesson` | Rename. |
| `POST` | `/rooms/{id}/lesson/archive` | `{"archived": true|false}`. |
| `DELETE` | `/rooms/{id}/lesson` | Deletes the lesson and its files; the room is untouched. |
| `POST` | `/rooms/{id}/lesson/files` | `{"file_id", "data_url"}`; 201 with `{file_id, mime_type, byte_size}`. |
| `GET` | `/rooms/{id}/lesson/files/{file_id}` | The bytes, with the stored content type. |

### Conflict semantics

`PUT` is optimistic: the client sends the revision it started from.

- `base_revision` equals the stored revision → write, revision becomes N+1.
- `base_revision` differs → **409** with

```json
{"detail": {"code": "STALE_LESSON", "message": "...", "current_revision": 3}}
```

The client must not overwrite silently: it either reloads, or the host
explicitly chooses to keep the local board and writes over the newer copy at the
revision the server reported. There is no merge.

### Validation

Rejected before anything is written, so a failed save can never damage the
previous snapshot:

| Rule | Response |
| --- | --- |
| `schema_version` other than 1 or 2 | 422 |
| `schema_version` 1 carrying `graphs` | 422 |
| element/equation without a usable `id` | 422 |
| a graph that fails specification or expression validation | 422 with `{code: "INVALID_GRAPH", errors: [...]}` |
| non-finite number **anywhere** (`NaN`, `±Infinity`, nested in arrays or objects) | 422 |
| nesting deeper than 24 levels | 422 |
| more than 200 000 values in one payload | 422 |
| a value that is not JSON (bytes, sets, objects) | 422 |
| more than 5 000 elements or equations | 413 |
| more than 20 graphs | 422 |
| serialised payload over 4 MB | 413 |

The walk is recursive (`assert_json_safe`). A top-level check was not enough:
`points: [[0, NaN]]` used to be accepted and stored as the literal `NaN`, which
is not JSON — the browser's `JSON.parse` then threw and the lesson could not be
opened at all. Storage also serialises with `allow_nan=False` as a second line of
defence.

The 422 body is sanitised (`app/core/validation.py`): echoing a `NaN` back
crashed the JSON encoder, turning a clean rejection into a 500.

### Concurrency

The revision guard is the write, not a read followed by a write:

```sql
UPDATE lessons SET revision = revision + 1, ...
 WHERE id = :id AND revision = :base_revision
```

Two requests that both read revision N cannot both advance it — the second sees
`rowcount = 0` and gets the 409 above without touching a single field. Creating
the first lesson races the same way: the unique index on `room_id` makes the
loser's insert fail, reported as the same conflict. `tests/test_lesson_concurrency.py`
puts two writers inside the handler at once (a barrier in `validate_payload`) and
asserts one 200, one 409, and a revision that moved exactly once.

Each successful PUT describes **that write**, not the latest row at response time.
The server captures the persisted fields, DB timestamps and missing attachment IDs
inside the transaction, then commits before sending the receipt or marking the board
durable. Another owner tab can advance the saved revision while the first response
is in transit. The first tab still receives its own revision; another write from
that base gets 409 rather than implicitly overwriting work it never saw.

Confirming End with a final board commits its revision, attachment disposition
and ENDED room state together. A stale base, missing bytes or failed commit
does not advance the revision or mark the room ENDED. The owner can retry or
cancel from ENDING. End releases the database transaction before delivering the
socket notice, including on an idempotent retry.

## Images and files

| Rule | Value |
| --- | --- |
| Types | `image/png`, `image/jpeg`, `image/gif`, `image/webp` (SVG refused: it is a document that can carry script) |
| Signature check | PNG/JPEG/GIF/WEBP magic bytes must match the declared type |
| Per file | 2 MB |
| Per lesson | 10 MB total |
| File id | `[A-Za-z0-9_-]{1,64}` — never used as a path, so traversal is impossible |
| Access | Current room writer stages, admitted readers fetch; durable lesson manifest remains owner-only. Outsiders are denied. |

The current editor stages valid referenced raster bytes independently of the
owner's manifest save and deduplicates immutable file IDs. Ordinary image
placement, paste and drop may initially create an incomplete native object:
that local object must not enter a server board mutation or shared durable
manifest before its file identity, placement geometry and bounded raster bytes
are ready. Known authoritative image objects (including deleted elements) keep
their normal reconciliation and hydration path. The native renderer's broader
SVG/file-size support must not override this room store's raster-only 2 MiB
contract. SVG is refused before native initialization; an oversized post-resize
raster stays local with an explicit unresolved warning and incomplete save
status until removed or replaced. Saving or leaving cannot claim that local-only
image was saved. Unreferenced stored files are pruned on the next save, and
deleting a lesson deletes its files.

A restored image the server no longer has stays a placeholder, and the PDF export
counts it and says so rather than pretending the page is complete.

## Duplicating a lesson

`POST /rooms/{id}/lesson/duplicate` creates a **new classroom with a new lesson**,
not a second pointer at the same record. A lesson *is* a room here — the unique
index on `lessons.room_id` is what makes "one lesson per room" true — so a
duplicate is:

1. a new `Room` with a fresh code, owned by the caller, name `"<original> (copy)"`;
2. an owner-only membership row (the caller);
3. a new `Lesson` at revision 1, title `"Copy of <original>"`, with the board,
   equations, `graphs_json` and notes copied verbatim;
4. a copy of each `lesson_files` row (same `file_id`, same bytes), so the two
   lessons share no storage.

**Copied:** board elements, equations, graph specifications (when present),
notes, schema version, image files.

**Not copied:** members, invitations, join denials, permissions, live board
state, cursors, hands, sockets, and any revision history. The copy starts with
exactly one member — the host who asked for it — because carrying another
person's access into a new room would be a privilege leak.

The original is never touched: editing or deleting the copy leaves its revision,
elements and files intact (`tests/test_lesson_duplicate.py`). The dashboard's
"Duplicate" action refreshes the saved-lessons list, where the copy appears under
its own room code and can be renamed.

## Graphs in a lesson (M7)

`graphs_json` has existed since M6 and was reserved for this; **no migration was
needed**. The specification, grammar and limits are in `docs/graphs.md`.

### Payload schema version

`CURRENT_LESSON_SCHEMA_VERSION` is **2**. Version 1 is still accepted, and the two
versions differ in exactly one behaviour:

| `schema_version` | `graphs` | Result |
| --- | --- | --- |
| 1 (also the default when omitted) | empty or absent | **Stored graphs are preserved**, not replaced |
| 1 | non-empty | 422 |
| 2 | present | Replaced with the validated list |
| 2 | absent | Replaced with `[]` |

The preservation rule exists because a host can have an older tab open. That tab
sends version 1 with no graphs; without the rule its next autosave would silently
delete every graph in the lesson. A row that holds graphs never reports a version
below 2, even after a version-1 save.

The frontend sends **version 2 with `graphs`** (M7.4). The two travel together by
construction: `saveRoomLesson` refuses a payload without a graphs list rather than
silently sending an empty one, because an empty list at version 2 *deletes* the
stored collection.

### What round-trips

- Same ids, `definition`, `placement` and `view` on load as on save.
- `meta` is authored by the server (`createdBy`, `createdAt`, `revision`), so a
  stored graph is indistinguishable from a live one.
- Duplicating a lesson copies the graphs; the copy is independent.
- A backend restart empties the live room (as with the board) but not the lesson.
- A graph this build cannot validate is rejected before the row is touched, so a
  bad graph can never damage the rest of the lesson.

### Forward compatibility

A graph of an unknown `kind` or `schemaVersion` cannot be *introduced*, but one that
is already stored may be *preserved* if the client echoes it unchanged. That is what
lets a future 3D graph survive a save from a 2D-only client, and it is the only
reason the payload validator looks at stored state at all.

## Access policy

- Only the room owner can save or manage the lesson. Admitted members with
  view permission may read the lesson and its referenced images in an active
  room. Waiting or removed participants cannot use that read path.
- Ending from the dashboard asks before discarding pending work, including
  work done before the first save. Leaving the session open retains it.
- **Clear board** is distinct from ending or deleting a room. An owner-confirmed
  clear commits the empty board as a new revision before acknowledging it, so a
  browser refresh or a delayed old save cannot revive the discarded content.
- Idle server cleanup compares the entire live scene against the last complete
  persisted revision, not just native drawings. Unsaved math and writes with
  incomplete image manifests cannot be evicted on a false match.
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
- **max wait, 8000 ms** — a host who never stops drawing still gets a save.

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

1. Wait for an actual room snapshot and the mounted board. A slow connection is not proof that a room is empty.
2. The server restores untouched layers from the positive-revision lesson before sending the first admitted peer its snapshot. Native objects, equations, graphs and graph marks form one scene. Same-epoch edits, deletes, tombstones and Clear take precedence over older data. Newly staged files (revision zero) are not a saved board.
3. The owner compares the live and saved documents using epoch, observed lesson revision and per-layer receipts. If the order of different copies cannot be established, stop automatic writes and offer the existing explicit choice. A receipt from a WebSocket move is not part of an editable equation.
4. An interrupted save may also have left a private draft in this browser. The owner sees a per-layer comparison with the saved board and may **Keep saved**, **Recover as separate copy** (download JSON, including available image data and a list of missing file IDs), or deliberately discard that exact draft. A draft never automatically replaces or broadcasts to the room; two owner tabs keep distinct records. These are browser-local, account-scoped records, not encrypted backups. Retention: 24 hours, most recent five per account, at most 400,000 UTF-8 bytes per serialized record. Leaving without saving first verifies the browser write. If storage refuses, stay, retry, export, or explicitly leave without a draft.
5. Missing attachment IDs on a fresh GET are recomputed using one query over committed file IDs. Staged or missing bytes do not count as durable. Re-upload or retry to clear the warning. PDF export reports images it could not include. Automatic, manual and End saves preserve existing notes unless notes are explicitly changed.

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
exports exactly what the host is looking at.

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

Three scopes are offered: **Whole board** (default), **Current view** (the
visible rectangle, clipped to the board), and **Page range**.

A page range is expressed against the layout the exporter already computed, so
the host sees "This board needs 3 pages" and picks, say, pages 2–3. Pages are
1-based and inclusive; an empty, reversed or out-of-range selection is refused
(`EMPTY_SELECTION`) and the button stays disabled while the range is impossible.

Page numbering stays honest in both directions: the footer reads
`Page 1 of 2 · board page 2 of 3` for a subset and `Page 2 of 3` for the whole
board, so a two-page extract can never be mistaken for a two-page lesson. The
file name carries the range (`…-pages-2-3.pdf`) so it cannot overwrite a
whole-board export.

**A free rectangle selection is deliberately deferred.** The pagination model is
page-based: pages are cut from one raster at fixed page boundaries, which is why
equations and images stay whole within a page. An arbitrary rectangle would cut
through an element or an equation card, and doing it honestly needs its own
layout pass (expand to element bounds, recompute the grid). Page range plus
current view covers the roadmap's "whole board or a defined page/selection"
without shipping a crop that silently loses content.

**Background and theme.** The page background is the board's own
`viewBackgroundColor`, and the scene is rendered with `exportWithDarkMode:
false`. That means a host working in the dark UI gets a light, printable PDF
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

- **Students see image placeholders.** Image bytes are owner-only, like the
  lesson itself, so a student viewing the live board gets the element without its
  pixels. Sharing pixels with students would be a separate product decision.
- Images are stored in the database, not object storage. That is deliberate at
  this size (10 MB per lesson); moving to object storage is a deployment concern.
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

## M6 closure — Phase 4 work packages

Status against the master roadmap's Phase 4 ("Lesson persistence and recovery").
Nothing here changes the roadmap's requirements; it records what is done, what is
deferred, and the evidence.

| # | Work package | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Versioned lesson schema: board, equations, graph specs, notes, metadata, owner/access policy | **Done** | `schema_version` on the row and in the payload; `graphs_json` reserved; owner-only access in `lessons/router.py` |
| 2 | Create, save, load, rename, duplicate, delete/archive semantics | **Done** | `tests/test_lessons.py`, `tests/test_lesson_duplicate.py` |
| 3 | Autosave with debouncing, visible status, conflict/error handling | **Done** | `store/lessonAutosave.test.ts`, `store/lessonPersistence.test.ts`, `tests/test_lesson_concurrency.py` |
| 4 | Recovery after refresh, reconnect, backend restart, interrupted save | **Done** | `tests/test_lesson_restart.py`; browser: reopen and restart restore the canvas at 0.000 % difference |
| 5 | Keep transient cursor/presence state out of durable data | **Done** | `components/Classroom/lessonWorkflow.test.ts` ("transient collaboration state stays out of the lesson") |
| 6 | Migrations and schema-version compatibility | **Done** | Alembic `0001`–`0003`; `tests/test_migrations.py` (fresh, pre-M6, M6, head, mismatch, downgrade) |
| 7 | Export/import or PDF/image export once saved state is reliable | **PDF done; image export deferred** | `services/pdf.test.ts`, `services/exportLayout.test.ts`, browser export checks. PNG/SVG export is not required by the roadmap and was not added. |
| 8 | Retention and access policy documentation | **Access policy done; retention deferred** | `docs/security.md` §2 and "Board permissions"; retention/backup belongs to M11 deployment |

### PDF export acceptance

| Requirement | Status |
| --- | --- |
| Teacher-initiated from the saved board | Done (roster footer, owner-only) |
| Board content with equations rendered legibly | Done; graph objects are N/A until M7 |
| Whole board **or a defined page/selection** | Done: whole board, current view, page range. A free rectangle is deferred (see "Page size, orientation and pagination") |
| Identifies lesson/session and export date, no participant data | Done: title, room code, UTC export time, page numbers |
| Failed or partial export reports it and can be retried | Done: `Save failed`/`EMPTY_SELECTION`/missing-image warnings; nothing claims success early |
| Tests for empty, multi-page, equations, long content, unsupported objects | Done except graph objects (M7) |
| Permissions enforced | Done: owner-only client gate and server endpoints |

### Remaining deferrals, and why

- **Free rectangle export** — needs its own layout pass to avoid cutting elements; page range and current view cover the roadmap wording.
- **Image (PNG/SVG) export** — the roadmap asks for "export/import or PDF/image export"; PDF satisfies it.
- **Retention policy** — a deployment concern (M11), not a persistence gap.
- **Student access to image bytes** — the lesson and its files are owner-only; sharing pixels with students is a product decision.


### Branded, theme-faithful export

Each page has the current InkPlot mark, classroom name, room/date and page number.
Dark export reflects the chosen dark workspace, including the native neutral
ink and opaque mathematical graph cards. The browser may expose a Canvas
filter property without actually applying it (managed WebKit demonstrated this
with RGB 30 rather than 211). A tiny pixel probe selects a non-mutating
color-matrix fallback for the native layer where necessary. Explicitly selected
graph annotation colors and actual image bytes are preserved; only the
theme-adapting neutral swatch changes on graph overlays. Print on white remains
the explicit alternate appearance. Equations have clean paper surfaces and no
editor chrome. Multi-page output repeats the same header without consuming any
content bounds; the standard page-cap and export warnings still apply.
