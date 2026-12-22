# Graphs (M7)

A graph is **mathematical data**, not a picture. The canonical record is a
versioned `GraphSpec`: expressions, parameters, domain, view and placement. A
screenshot, an SVG, a canvas bitmap or an array of sampled points is derived
output and is never stored.

Design: `docs/m7-1-graph-contract-design.md`. Renderer decision:
`docs/adr/007-graph-renderer.md`. Evidence for that decision:
`docs/m7-2-graph-renderer-evaluation.md`.

**Scope:** Cartesian 2D functions, `y = f(x)` and `x = f(y)`, on shared axes. The separate 3D scene contract is documented in [graph3d-expressions.md](graph3d-expressions.md).

---

## 1. The shape of a graph

```json
{
  "id": "grf_9f1c2a44-3b7e-4c19-9a2d-5e0b7c1d8f31",
  "schemaVersion": 1,
  "kind": "cartesian-function-2d",
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -10, "max": 10 },
    "yRange": null,
    "parameters": [{ "name": "a", "value": 1, "min": -5, "max": 5, "step": 0.1 }],
    "curves": [
      {
        "id": "cur_a1",
        "expression": "a*x^2 + 3",
        "label": "y = a x² + 3",
        "visible": true,
        "style": { "color": "#2563eb", "width": 2, "dash": "solid" }
      },
      {
        "id": "cur_b2",
        "independentVariable": "y",
        "expression": "y^2",
        "visible": true,
        "restriction": { "min": -2, "max": 2 },
        "style": { "color": "#dc2626", "width": 2, "dash": "solid" }
      }
    ]
  },
  "placement": { "x": 120, "y": 80, "width": 480, "height": 360, "zIndex": 10 },
  "view": {
    "xMin": -10, "xMax": 10, "yMin": -10, "yMax": 10,
    "showAxes": true, "showGrid": true, "showAxisLabels": true,
    "showLegend": true, "lockAspect": true
  },
  "meta": {
    "createdBy": "usr_2b9e…",
    "createdAt": "2026-12-04T09:31:07Z",
    "updatedBy": "usr_2b9e…",
    "updatedAt": "2026-12-04T09:41:03Z",
    "revision": 3
  }
}
```

| Layer | Fields | Meaning |
| --- | --- | --- |
| Mathematical | `definition` | The only part a renderer must not reinterpret |
| Workspace | `placement` | Board coordinates, size, order |
| Display | `view` | Viewport and display toggles |
| Metadata | `id`, `schemaVersion`, `kind`, `meta` | Identity, versioning, authorship |

Rules that the validator enforces:

- `id` matches `^grf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`
  (a uuid4 with a prefix, minted by the client).
- `kind` must be `cartesian-function-2d`; `schemaVersion` must be `1`.
- Unknown keys are **refused**, not ignored — a typo is a 422, not a silently
  dropped field.
- `meta` is server-authored. A client may send it; it is ignored and replaced.
- No derived data is stored: no AST, no samples, no SVG, no screenshot.

### Function orientation (M8.S6)

Each curve optionally declares `independentVariable: "x" | "y"`. Omission and explicit `"x"` mean `y = f(x)`; `"y"` means `x = f(y)`. The definition-level `independentVariable: "x"` is retained as a legacy schema constant. The server omits the curve-level default in canonical payloads and preserves explicit `"y"`. Existing schema-version-1 lessons load without rewriting ids, placement, curves, annotations or revisions. No database migration is required. Clients editing new orientations need an S6-capable version.

The editor preserves the typed expression on orientation changes, points out invalid variable use, and offers orientation-specific examples as an explicit replacement action. A graph can contain up to six curves of either orientation. The shared parser accepts only the curve's independent variable plus declared parameters, constants and permitted functions. For backward compatibility, a legacy all-x graph may still declare `y` as a parameter. Any graph containing a y-independent curve reserves `y` for that variable.

### Authoring interval, viewport and mathematical restriction

- `definition.domain` sets the initial independent-variable range and the range that
  **Fit** examines. Older graphs keep their unrestricted navigation.
- `view` is the display window. Sampling follows the visible independent axis (x or y) even when
  the viewport is far from the authoring interval.
- A curve may set `restriction: { "min": -2, "max": 4 }` to draw only on
  that closed independent-variable interval. Its bounds must be finite and ordered, using the same
  limits as the authoring interval. Omission leaves a curve unrestricted.
  Every curve still obeys the expression's own domain inside those bounds.
- The numerical envelope bounds viewport coordinates and computational work.
  It does not change the function's domain. In-range finite values are plotted
  and resolved segments are clipped geometrically at the viewport.

The editor sets a restriction per function. The same optional field travels on
the existing graph schema through HTTP, WebSocket and lesson persistence.
Reading an older lesson requires no migration. SVG rendering, coordinate
inspection and PDF export use the same sampled geometry.

---

## 1a. Coordinate inspection

Clicking (or tabbing to the plot and pressing an arrow key) puts a **pin** on the
nearest drawn curve and reports approximate coordinates `(x, y)`.

- The hit test is against **rendered segments**, not stored samples. Projecting
  onto a segment and interpolating gives the point the user is actually pointing
  at; snapping to the nearest sample would drift by a quarter of a pixel at one
  zoom and by several pixels at another.
- The tolerance is 14 **screen** pixels, converted through the board zoom, so the
  target feels the same size at 25 % and at 400 %.
- A click on blank paper produces **no point**, and a click outside the tolerance
  produces no point either. There is no coordinate where no curve is drawn.
- A pin stores the curve id, independent variable and independent coordinate; its dependent coordinate is re-read from the current
  geometry every render, so it follows its curve through a pan, a zoom, a resize
  and a parameter drag. It is marked unavailable while its current position is
  outside the viewport or on an omitted part of the curve.
- With several curves near the pointer, the nearest wins and the read-out names
  it (`y = x^2`, or the curve's own label).
- Display precision adapts to magnitude (about four significant digits); the full
  value is what assistive text and copying use.
- The read-out is DOM, not SVG text: it is announced, and the clear action is a
  real button. `Escape` also clears it.
- A read-only participant's card is `pointer-events: none` so the board stays
  usable underneath it, which leaves the keyboard as their only route to the
  read-out. That is why the plot takes `inspectable` separately from `interactive`:
  changing the view is a write and needs `can_write`, but reading a coordinate is
  not, so the plot stays focusable (`tabIndex=0`) and the arrow keys and `Enter`
  work for a viewer. Only drawing mode drops it out of the tab order, because the
  annotation layer owns the pointer and the keys then.

---

## 2. Expression grammar

One independent variable (`x` or `y`), declared parameters, one-argument functions. There is **no
evaluator on the server** and no path from a string to executable code: no `eval`,
`exec`, `compile`, `import`, attribute access, or generated source.

### Operators and precedence

Tightest first: `^`, then unary `+`/`-`, then `*` `/`, then `+` `-`.

| Input | Parses as | Note |
| --- | --- | --- |
| `-x^2` | `-(x^2)` | unary minus binds looser than `^` |
| `2^-1` | `2^(-1)` | |
| `2^3^2` | `2^(3^2)` | right-associative |
| `2/2/2` | `(2/2)/2` | left-associative |

### Functions

`sin cos tan asin acos atan sqrt abs ln log exp floor ceil`

- One argument, always parenthesised: `sin(x)`. `sin x` is refused.
- Angles are **radians**.
- `log` is base **10**; `ln` is natural. (Several JS libraries do the opposite —
  see ADR-007.)
- `sqrt(-1)`, `ln(0)`, `asin(2)` are undefined *at that sample*, not errors: they
  produce a gap in the curve.

### Constants

`pi`, `e`.

### Parameters

- `^[a-z][a-z0-9_]{0,15}$`, at most 8 per graph.
- May not shadow `x`, `pi`, `e`, or any function name (`RESERVED_IDENTIFIER`).
- Used but not declared → `UNDECLARED_PARAMETER`, and the message names the fix.
- Declared but unused is allowed (a control the host has not attached yet).

### Implicit multiplication

Accepted between a number and a name, a number and `(`, `)` and a name, `)` and `(`,
`)` and a number, and a name and `(` when the name is a value:

`2x`, `3(x+1)`, `2sin(x)`, `(x+1)(x-1)`, `(x+1)x`, `x(x+1)`.

Two names in a row are **refused**: `x y` → `AMBIGUOUS_IMPLICIT_MULTIPLICATION`
("write `x*y`"). It is as likely to be a typo as a product, and a silent `x*y`
would plot a wrong line with no warning.

`xy` is lexically a *single* identifier, so it cannot reach the adjacency rule; it is
reported as `UNDECLARED_PARAMETER` with the same "write `x*y`" hint. (This is a
correction to M7.1 §8.5, which assumed `xy` would be tokenised as two names.)

`1e5` is a number. `2e` is `2 * e`, because the exponent form requires a digit.

### Normalisation

Pasted text from Word or an equation editor is folded to ASCII before tokenising:
`−` `–` `—` → `-`, `×` `·` `⋅` → `*`, `÷` `⁄` → `/`, `π` → `pi`, `²` → `^2`,
`³` → `^3`, non-breaking and thin spaces → space. Anything still outside ASCII is
`UNEXPECTED_CHARACTER`.

The expression is stored **exactly as typed**; only validation uses the folded form,
so reopening a lesson never rewrites what the host wrote.

### Error codes

| Code | Meaning |
| --- | --- |
| `EMPTY_EXPRESSION` | Nothing to parse |
| `EXPRESSION_TOO_LONG` | Over 512 characters |
| `UNEXPECTED_CHARACTER` | A character outside the grammar |
| `UNEXPECTED_TOKEN` | A token where none may appear |
| `UNBALANCED_PARENTHESIS` | Missing or extra `)` |
| `UNKNOWN_IDENTIFIER` | A name that is not the independent variable, a constant, a parameter or a function |
| `UNKNOWN_FUNCTION` | A call to a name that is not whitelisted |
| `WRONG_ARITY` | A function without exactly one parenthesised argument |
| `AMBIGUOUS_IMPLICIT_MULTIPLICATION` | Two names in a row |
| `AST_TOO_LARGE` | Over 256 nodes |
| `AST_TOO_DEEP` | Over 32 levels of nesting |
| `NUMBER_OUT_OF_RANGE` | A literal beyond ±1e12, or `1e999` |
| `UNDECLARED_PARAMETER` | A name that could be a parameter but was not declared |

Each error carries `position` and `length` (0-based, into the normalised text) so an
editor can underline the span.

---

## 3. Limits

Server-side and env-configurable; a client cannot raise them, because that would be
a denial-of-service lever.

| Limit | Default | Env var |
| --- | --- | --- |
| Graphs per lesson | 20 | `GRAPH_MAX_PER_LESSON` |
| Curves per graph | 6 | `GRAPH_MAX_CURVES` |
| Expression length | 512 chars | `GRAPH_MAX_EXPRESSION_CHARS` |
| AST nodes | 256 | `GRAPH_MAX_AST_NODES` |
| AST depth | 32 | `GRAPH_MAX_AST_DEPTH` |
| Parameters per graph | 8 | `GRAPH_MAX_PARAMETERS` |
| Parameter magnitude | ±1e6 | `GRAPH_MAX_PARAM_MAGNITUDE` |
| Authoring, restriction and x view bound magnitude | ±1e6 | `GRAPH_MAX_ABS_DOMAIN` |
| Vertical viewport bound magnitude | ±2e6 | `GRAPH_MAX_ABS_Y_VIEW` |
| Domain width | 1e-6 … 2e6 | `GRAPH_MIN_DOMAIN_WIDTH`, `GRAPH_MAX_DOMAIN_WIDTH` |
| Numeric literal | ±1e12 | `GRAPH_MAX_NUMERIC_LITERAL` |
| Label length | 80 | `GRAPH_MAX_LABEL_CHARS` |
| Graph event payload | 16 000 bytes | `GRAPH_EVENT_MAX_BYTES` |
| Graph updates | 10/s, burst 20 | `GRAPH_UPDATE_RATE_PER_SECOND`, `GRAPH_UPDATE_BURST` |
| Validation requests | 60/min per user | `GRAPH_VALIDATE_ATTEMPTS_PER_WINDOW` |

The browser evaluates up to 4,000 points per curve and 8,000 across the visible
curves. Interval inspections have a separate deterministic budget, with at most
16 subdivision levels. A pair of interior probes checks geometric error.
AST range enclosures screen for denominator zeroes, function-domain boundaries,
tangent poles, step functions and unresolved phase variation. Affine sine and
cosine use a phase-based grid for wide views. Near overflow, unresolved detail,
or a domain boundary, the sampler can leave gaps. The plot and PDF explain
resolution and numeric limitations. This is a bounded numerical method, so
unusual dependent subexpressions can leave additional conservative gaps.
The server validates the specification and does not sample it.

**View bounds are clamped, not rejected.** The view is display state: a client that
scrolls to an absurd coordinate has not made the graph wrong. A degenerate window
(`xMin >= xMax`) is still refused, because there is nothing to clamp it to.

---

## 4. Where validation runs

| Path | What is checked |
| --- | --- |
| `POST /graphs/validate` | One expression + declared parameters and optional `independentVariable` (editor feedback) |
| `GRAPH_CREATED` / `GRAPH_UPDATED` | The whole spec, before any mutation |
| `PUT /rooms/{id}/lesson` | Every graph in the collection, before the row is touched |

All three call the same `validate_graph_spec` / `parse_expression`. A client that
skips its own validation gains nothing: the server re-parses every expression.

---

## 5. REST

### `POST /graphs/validate`

Authenticated, rate-limited, and a *query*: a bad expression answers `200` with
`valid: false`, so the editor can underline while the host types.

```json
{ "expression": "a*x^2 + b", "parameters": ["a", "b"] }
```

```json
{
  "valid": true,
  "normalized": "(+ (* a (^ x 2)) b)",
  "expression": "a*x^2 + b",
  "node_count": 7,
  "depth": 1,
  "errors": []
}
```

To validate a sideways curve, send `{"expression":"a*y^2 + b","parameters":["a","b"],"independentVariable":"y"}`. Omitting the field validates the legacy x-independent form.

`normalized` is a canonical S-expression. It is for display and for the
cross-language contract tests; it is never persisted.

A rejection:

```json
{
  "valid": false,
  "expression": "sin(x",
  "errors": [
    {
      "code": "UNBALANCED_PARENTHESIS",
      "message": "Missing a closing ')'.",
      "position": 3,
      "length": 1
    }
  ]
}
```

### There are no per-graph CRUD endpoints

Deliberate. The lesson is the unit of durable state and the socket is the unit of
live change. A `PUT /rooms/{id}/graphs/{graph_id}` would be a third write path with
its own revision rules to reconcile against the lesson revision — for no capability
the socket does not already provide. Graphs are read and written as part of the
lesson (`GET`/`PUT /rooms/{id}/lesson`) and mutated live over the socket.

---

## 6. WebSocket events

Envelope, handshake and error policy are unchanged (`docs/websocket-events.md`).
Identity always comes from the authenticated socket, never from the payload.

| Direction | Event | Payload |
| --- | --- | --- |
| C→S | `GRAPH_CREATED` | `{ "graph": <spec> }` |
| S→Room | `GRAPH_CREATED` | `{ "graph": <spec>, "graphRevision": n }` |
| C→S | `GRAPH_UPDATED` | `{ "graph": <spec>, "baseRevision": n }` |
| S→Room | `GRAPH_UPDATED` | `{ "graph": <spec>, "graphRevision": n }` |
| C→S | `GRAPH_DELETED` | `{ "graphId": "…", "baseRevision": n }` |
| S→Room | `GRAPH_DELETED` | `{ "graphId": "…", "revision": n, "graphRevision": n }` |
| C→S | `GRAPH_VIEW_PUSH` | `{ "graphId": "…", "view": <view> }` (owner only) |
| S→Room | `GRAPH_VIEW_CHANGED` | `{ "graphId", "view", "revision", "graphRevision" }` |

`BOARD_SNAPSHOT` gains `graphs: []` and `graphRevision: n`.

### Revision semantics

Two counters, deliberately separate:

- **`meta.revision`** — per graph, server-assigned, incremented on every accepted
  mutation. A client must send the revision it started from (`baseRevision`).
  Mismatch → `STALE_GRAPH`, carrying the current spec so the client can rebase
  without a second round trip.
- **`graphRevision`** — per room collection, bumped on create and delete only. It
  lets a reconnecting client decide whether its collection is stale without diffing
  every spec.

Both are **only comparable within one server epoch** (like the board's `version`).
They reset when the process restarts; the lesson is the durable copy.

### Conflict, duplicate and ordering rules

- **No merge.** Last write wins only if it declared the correct base. Merging two
  graph definitions is not a well-defined operation.
- **Idempotent repeat.** An update whose content is identical to what is stored is a
  no-op: no broadcast, no revision bump.
- **Duplicate frame.** Re-sending an *older* `baseRevision` yields `STALE_GRAPH`
  rather than a second bump, so a retried frame cannot fork the state.
- **Delete then update.** The update answers `GRAPH_NOT_FOUND`; a stale client cannot
  resurrect a deleted graph, and the snapshot never re-adds it.
- **Create with an existing id.** `GRAPH_EXISTS`, not an overwrite, so a retried
  create cannot resurrect deleted content.

### Permissions

| Actor | Create / update / delete | View | Push view |
| --- | --- | --- | --- |
| Room owner (educator) | yes | yes | yes |
| Admitted student, `can_write = true` | yes | yes | no |
| Admitted student, `can_write = false` | no (`FORBIDDEN_WRITE`) | yes | no |
| Waiting-room socket | no (`WAITING_ADMISSION`) | no | no |

`GRAPH_VIEW_PUSH` is owner-only even for a student who can edit: moving the class's
viewport is a teaching action, not a board edit. Permission is re-read from the
database on every frame, so revoking write access takes effect immediately, without
reconnecting.

A laser is a client-side pointer overlay with no graph code path. There is no event
that could mutate a graph from a laser, and `test_graph_events.py` asserts that
cursor activity leaves the collection byte-identical.

### New error codes

| Code | Meaning |
| --- | --- |
| `INVALID_GRAPH` | Spec or expression failed validation; `errors[]` carries the detail |
| `STALE_GRAPH` | `baseRevision` did not match; carries `graphId`, `currentRevision`, `graph` |
| `GRAPH_NOT_FOUND` | Update or delete for an id that is no longer in the room |
| `GRAPH_EXISTS` | Create with an id already in the room |
| `GRAPH_LIMIT_EXCEEDED` | Graph count, or event payload over 16 KB |
| `UNSUPPORTED_GRAPH_KIND` | A kind or version this build cannot validate |

---

## 6a. Annotations over a graph

### Coordinate spaces

Durable marks live in a separate collection from graph definitions. A 2D mark
stores `[x, y]` pairs in graph-data coordinates. The plot converts them for each
render, so a mark follows its graph through pan, zoom, card movement and resize.
Stroke width is stored in scene pixels.

| Annotation version | Space | Target |
| --- | --- | --- |
| 1 | Implicit graph-data pairs | A 2D graph |
| 2 | `graph-data` pairs | A 2D graph |
| 2 | `scene-screen` normalized pairs in [0,1] | A 3D scene |
| 2 | `scene-surface` mathematical x/y pairs and `surfaceId` | A named surface in a 3D scene |

The server checks the target in the actual room and validates the geometry for its
space. Existing version 1 marks keep their data values and can be edited in place.
Use **Annotate** on a 3D card to switch between navigation, drawing on the view,
and drawing on the surface. View marks are normalized to the actual WebGL
viewport, with `[0, 0]` at the top left and `[1, 1]` at the bottom right. A
surface stroke or label stores the height field's object ID and mathematical
`(x, y)` coordinates from rendered geometry picks. It re-evaluates the height
when parameters change and projects through the viewer's live camera. A stroke
stops at the first gap or surface change. Unavailable attachments are hidden
without losing their coordinates. Deleting a surface cascades its marks.

Surface annotations are painted above the 3D renderer, including when another
object would occlude the attached point. The viewport clips them at its edges.
The laser and a Highlighter stroke wholly inside a 3D plot use the current
camera view. Viewers at the same camera pose see them with horizontal
adjustment for viewport aspect. Highlights crossing between board and plot
instead use board coordinates. The laser fades and is not part of a room
snapshot. Highlights remain in the live room snapshot until cleared, but are
not part of the saved lesson or its durable Marks.

### Editing and permissions

Turn on **Annotate graph** for pen, lines, arrows, rectangles, ellipses and labels.
Use **Select** to drag a mark or edit its colour, width and text. **Undo mark** and
**Redo mark** apply only to acknowledged annotation actions in your connection.
Graph definition history stays separate.

The eraser removes whole marks. A brush pass can erase several marks, with one
history entry for each removal. Pen paths are left intact until the whole mark is
erased, so there are no split IDs or partial replacements to synchronize.

Creating or changing durable marks requires write authority. An author with
write authority can manage their own marks. The host can manage anyone's. The
highlighter and laser require highlight authority and remain temporary. Durable
writes are rechecked on the server even when the gesture started before a
permission change.

### Board boundaries

Graph annotation gestures start on the plot and retain their selected attachment.
Native board freehand retains board coordinates and can be projected above a 2D
plot it crosses. A highlight wholly contained in a plot attaches to its 2D
data or 3D camera view when drawing over the graph. Highlighter strokes that
start on the ordinary board or cross out of a plot stay in board coordinates.
Their portions inside either plot are clipped and drawn above it while leaving
the controls clickable. Moving a graph does not move board-space highlighting
with it. On phones, selecting the Highlighter clears the plotting area; tap
**Show properties** for colour, width and other settings without leaving the
tool.

### Synchronization and storage

`BOARD_SNAPSHOT` carries `graphAnnotations`, `graphAnnotationRevision`, and the
connection's `annotationLease`. Clients send a `GRAPH_ANNOTATION_COMMAND` with
the lease, monotonic sequence, annotation ID, action and expected mark revision.
The server sends back the canonical mark or a rejection. Other clients receive
canonical add/update or remove events without the sender's sequence. Duplicate
and stale commands cannot overwrite a newer mark.

Authorship and timestamps are assigned on the server. Lesson saves preserve the
author on recognized marks, and a saved lesson is the recovery source after a
backend restart. An annotation's revision is independent of the graph definition
and placement. Deleting a graph cascades its live marks. The server keeps a bounded
history of 128 recent removals per room so an undo can restore the original ID.
Undo history clears when the connection is replaced.

### Limits

Enforced server-side, mirrored in `graph/annotations.ts` so a client can avoid a
refusal rather than receive one:

| Limit | Value |
| --- | --- |
| Annotations per room | 2 000 |
| Points per stroke | 500 |
| Total stored points per room | 40 000 |
| Text length | 200 characters |
| Coordinate magnitude | ±1 000 000 |
| One event | 32 000 bytes |
| Width | 0.5 – 40 scene px |

A freehand gesture emits one point per frame, so `decimate()` keeps roughly one
point per two scene pixels and always keeps the last one. A stroke is bounded
before it is sent, not after it is refused.

### Anchoring guarantees

| Change | What happens to the mark |
| --- | --- |
| Pan or zoom the graph | Follows the curve — geometry is re-projected, nothing is rewritten |
| Resize or move the card | Follows — the plot rectangle is the transform |
| Drag a parameter slider | Follows — the mark is anchored in data space, not to a sampled point |
| Delete the graph | Cascade: the server drops its marks, the client drops them on `GRAPH_DELETED` |
| Backend restart | Re-published from the lesson on the next restore (the room is process-local) |

### What is deliberately not stored

No rendered screenshot, ever. A mark is geometry in graph coordinates, so it
re-renders correctly at any zoom and in any future renderer. A screenshot would
freeze one zoom level and one theme.

---

## 7. Persistence

Graphs live in the existing `lessons.graphs_json` column. **No migration was
needed**: the column has existed since M6 and was reserved for exactly this.

A separate `graphs` table was considered and rejected: the lesson is saved as a whole
by one writer and the existing `revision` guard already serialises writes, so
per-graph rows would add a migration, a cascade and a second source of truth for
ordering without adding a capability.

Marks live in `lessons.graph_annotations_json`, added by
`0006_graph_annotations`. It is a `Text` column with `server_default "[]"`, and
the downgrade drops only that column — with `batch_alter_table`, because SQLite's
`DROP COLUMN` rebuilds the table and the `ON DELETE CASCADE` foreign keys on
`rooms.owner_id` and `room_members.user_id` fire during the rebuild, deleting
every room and membership. `ADD COLUMN` does not have that problem.

### Lesson schema version

`CURRENT_LESSON_SCHEMA_VERSION` is now **3**; versions 1 and 2 are still accepted.
The version is a **threshold per collection**, not a single switch:

| Collection | Replaced when `schema_version >=` |
| --- | --- |
| `graphs` | 2 |
| `graph_annotations` | 3 |

That is what lets the two move independently. A version-3 client sends both; a
version-2 client sends graphs and preserves marks; a version-1 client preserves
both.

| `schema_version` | `graphs` | `graph_annotations` | Behaviour |
| --- | --- | --- | --- |
| 1 (also the default when omitted) | absent or `[]` | absent | **Preserve** both collections. An older tab cannot see them, so it must not delete them. |
| 1 | non-empty, or any annotations | — | `422` — a version-1 client cannot have produced either |
| 2 | present | absent | Replace the graphs, **preserve the marks** |
| 2 | present | non-empty | `422` — a version-2 client cannot have produced marks |
| 3 | present | present | Validate and replace both |
| other | any | any | `422` |

The row's `schema_version` never goes down: a version-1 save over a lesson holding
graphs and marks leaves the row at 3, because the row still holds version-3 data.

**A save at version 3 replaces both collections, so the frontend sends them
together, always.** `services/lessons.ts` refuses to send a payload that is
missing either list — TypeScript requires the fields, and the runtime guard makes
the same invariant hold for a caller that bypassed the types. Without it, one
forgotten field would silently delete a host's work while the save pill said
"Saved".

### Round-trip guarantees

| Path | Guarantee |
| --- | --- |
| Save → load | Same ids, same `definition`, same `placement`, same `view`; `meta` authored by the server |
| Save → load (marks) | Same ids, same `kind`, same `points`, same `color` and `width`; `authorId` re-attributed to a room member or to the saver |
| Autosave | A version-3 save replaces both collections; version 2 replaces graphs only; version 1 preserves both |
| Reopen | Graphs reappear at the same board position and view, with their marks on the curves |
| Backend restart | The in-memory collections are gone (as with the board); the lesson still holds every graph and every mark |
| Duplicate lesson | Graphs and marks are copied verbatim; the copy is independent |
| Invalid graph | Rejected before the row is touched; the previous lesson is byte-identical afterwards |
| Invalid mark | Rejected before the row is touched; the previous lesson is byte-identical afterwards |

### Forward compatibility

A graph of a kind or version this build does not understand:

- **cannot be introduced** — `UNSUPPORTED_GRAPH_KIND` on save and on the socket;
- **can be preserved** — if a graph with that id already exists in the stored lesson
  and the client echoed it unchanged, it is carried through verbatim.

That is what lets a future 3D graph survive a save from a 2D-only client. Adding 3D
later means one new `kind`, one new renderer adapter, and no migration.

---

## 8. Frontend

The editor and renderer are documented in `docs/m7-4-graph-editor.md`: the card,
the create/edit dialog, the permission gate, the revision rules the client applies,
and the browser evidence. Collaboration, recovery and PDF export are covered by
`docs/m7-5-integration-report.md`.

Two things worth knowing from here:

- The renderer receives **polylines**, never expressions, so it cannot disagree with
  the sampling rules above.
- The client sends lesson `schema_version: 3` together with `graphs` **and**
  `graph_annotations`, always. A version-3 save replaces both collections, so they
  must never travel apart.

## 9. What is not here

- No polar, parametric, implicit or inequality plots **in 2D**. 3D is a separate
  card kind: `scene-3d` lives in the same `graphs` collection but has its own schema,
  its own grammar (`docs/graph3d-expressions.md`), its own validator
  (`backend/app/graph3d/`) and its own renderer (ADR-008). **This document's contract
  is unchanged by it** — a 2D graph is still exactly what it was, and the 2D corpus
  still passes untouched.
- No AI integration.
- No graph revision history beyond the current spec.
- No graph undo or per-graph revision history. Annotations are outside the graph
  undo stack entirely: undo restores specs, and a mark is created or erased, never
  moved, so there is nothing for undo to step through.
- **Annotations are not drawn into PDF exports.** `compositeGraphs` re-derives the
  plot from its spec and does not render marks. The lesson holds them, the board
  shows them, and the export does not — recorded here rather than left to be
  discovered.
- Annotations cannot be moved or recoloured after they are drawn. Erase and redraw
  is the only edit, which is also why `annotationSignature` can be O(marks) instead
  of O(points).

### Orientation-aware mathematical constructions

For `x=f(y)`, the integral and Riemann sum are horizontal signed measurements relative to the y-axis, with bounds in y and `dy` in labels. Tangents and secants use `dx/dy` and `Δx/Δy`. A constant `x=3` has a vertical tangent with `dx/dy=0`. The derivative curve uses the same independent axis. Undefined or unresolved derivatives display their existing numerical diagnostic. Above/below inequalities become `x ≥ f(y)` or `x ≤ f(y)`; draggable interval handles are horizontal.

Intersection searches between opposite orientations evaluate the composition residual using the first curve's independent coordinate, then report actual Cartesian `(x,y)` points. Both curve restrictions are applied. The finite numerical search cannot establish completeness. When identical continuous expressions (including parameter values) share an interval, the tool identifies that interval as coincident instead of drawing arbitrary dots. A small residual alone is not evidence of an intersection. Area between curves and between-curve inequality bands require matching orientations; incompatible pairs are disabled in the selector and retained old constructions show a warning without drawing misleading regions. Annotations remain in actual Cartesian coordinates regardless of orientation. The PDF uses the same sampled curves and construction geometry.


### Construction colors

Select a construction in the side panel, open **Settings**, and choose its line, fill, point, plane, or volume color. **Default** restores that construction kind’s original color. The color only affects the selected construction, not its source curve/surface, values, or freehand marks. It is saved, shared with other participants, included in PDF output, and follows graph Undo and Redo. View-only participants see the results and colors without editing controls.

### S8 bounded numerical results

2D quadrature compares Simpson panels with independent Gaussian samples; smooth panels may instead be accepted by two independent higher-order rules. Expression ranges and phase span check for under-sampled features. Signed and geometric areas share a bounded work budget, as do area-between and its optional crossing search. If evidence disagrees or the cap is reached, the card and PDF report the limitation without shading an ordinary area. Tiny finite results use scientific notation instead of being rounded to zero. Riemann sums remain finite approximations, separate from the comparison integral.
Finite endpoint cusps can be smoothed by a bounded coordinate change. Both
Cartesian orientations use the same kernel. In 3D, independent refinements
must agree on both signed and absolute volume, with independent point and
expression-range cross-checks for missed features. These checks cannot prove a
finite numerical estimate for every possible expression. The reference plane
height is subtracted before either integration, using ascending x and y
bounds. Unresolved sampling, an undefined region, pole evidence, numerical
overflow, and the drawing range are distinct. If an answer is unresolved,
narrow the interval instead of relying on a misleading value. See
[the numerical audit](audits/closure/m8-s8-technical-hardening.md) and
[the independent double-integral repair](audits/closure/m8-s9-repair-04-double-integrals.md).

### Point tangents and derivative curves

Both Cartesian orientations require a finite value on the original curve and an interior, two-sided neighbourhood. Tangent lines are shown only when independent scales support the candidate slope. A supported symbolic expression supplies the value when it agrees with the local evidence. Other derivatives are numerical estimates, not proofs. A finite corner can keep its point marker without a tangent line. A hole has neither. The derivative-curve tool uses the same domain checks; it does not extend the derivative onto the forbidden side of a logarithm or across a restriction endpoint.

### Numeric canonicalization and original input

Graph evaluation uses binary64, not exact decimal algebra. Accepted numerals in the shared TypeScript/Python S-expression have the same canonical text (for example `0.00001` and `1e-8`). Original input is kept separately as `source`; exact decimal token spellings are also available before conversion as `numeralLexemes` / `numeral_lexemes`. The tokenizer normalizes keyboard typography: in `x²` the source contains the original superscript, while the normalized numeral token is `2`. `0.1` and `0.10000000000000001` can share a binary64 result without having identical source. Future exact mathematics should consult the original validated input, not reconstruct decimals from a plotted float. No stored graph expression or evaluation rule is migrated.
