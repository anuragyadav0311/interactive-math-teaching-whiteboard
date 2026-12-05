# Graphs (M7)

A graph is **mathematical data**, not a picture. The canonical record is a
versioned `GraphSpec`: expressions, parameters, domain, view and placement. A
screenshot, an SVG, a canvas bitmap or an array of sampled points is derived
output and is never stored.

Design: `docs/m7-1-graph-contract-design.md`. Renderer decision:
`docs/adr/007-graph-renderer.md`. Evidence for that decision:
`docs/m7-2-graph-renderer-evaluation.md`.

**Scope:** Cartesian 2D functions, `y = f(x)`. 3D is reserved by the schema but not
implemented.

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

### `domain` versus `view`

They are separate on purpose: zooming changes what you look at, not what the
function is.

- **`view` is what is visible, and what is sampled.** The renderer samples the
  window it draws into, so the sample density stays at roughly two samples per
  scene unit however far you pan or zoom.
- **`definition.domain` is the authoring interval.** It is the interval the graph
  is *about*: the window a new card opens with, and the frame "Fit" measures the
  vertical range over. It is **not a clip** — panning past `x = 10` reveals more
  of `x²` rather than an empty plot.
- **Where a curve ends is decided by the function**, never by either interval.
  `sqrt(x)` stops at `x = 0` and `1/x` breaks at the axis because those samples
  are non-finite or straddle a pole (see §2 and `graph/sampler.ts`).

Two corrections are recorded here because the earlier wording was wrong and one
of them was wrong in a way that cost resolution:

1. This document used to say "the sampler draws only over the domain, so panning
   past it ends the curve honestly". It never did — the shipped renderer has
   followed the window since M7.4. The sentence described an intention, not the
   code.
2. The code then sampled the **union** of the domain and the window, which is
   worse than either: at a 20-unit window with a declared domain starting at
   `x = -10`, a pan to `[1000, 1020]` spent 98 % of the sample budget on clipped
   pixels and left ~18 points across the visible 440 px. `graph/navigation.test.ts`
   pins the fix.

Neither correction changes a stored specification: no field changed meaning and
nothing is rewritten on load. A graph authored in M7 draws identically; only the
points that the clip path already hid are no longer computed.

**View bounds are clamped, not rejected** (§3), and a window that is degenerate or
non-finite is repaired rather than refused, because the view is display state.

---

## 1a. Coordinate inspection

Clicking (or tabbing to the plot and pressing an arrow key) puts a **pin** on the
nearest drawn curve and reports `(x, y)`.

- The hit test is against **rendered segments**, not stored samples. Projecting
  onto a segment and interpolating gives the point the user is actually pointing
  at; snapping to the nearest sample would drift by a quarter of a pixel at one
  zoom and by several pixels at another.
- The tolerance is 14 **screen** pixels, converted through the board zoom, so the
  target feels the same size at 25 % and at 400 %.
- A click on blank paper produces **no point**, and a click outside the tolerance
  produces no point either. There is no coordinate where no curve is drawn.
- A pin is stored as `(curveId, x)` and its `y` is re-read from the current
  geometry every render, so it follows its curve through a pan, a zoom, a resize
  and a parameter drag, and it disappears if the curve stops passing through that
  `x`.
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

One variable (`x`), declared parameters, one-argument functions. There is **no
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
| `UNKNOWN_IDENTIFIER` | A name that is not `x`, a constant, a parameter or a function |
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
| Domain bound magnitude | ±1e6 | `GRAPH_MAX_ABS_DOMAIN` |
| Domain width | 1e-6 … 2e6 | `GRAPH_MIN_DOMAIN_WIDTH`, `GRAPH_MAX_DOMAIN_WIDTH` |
| Numeric literal | ±1e12 | `GRAPH_MAX_NUMERIC_LITERAL` |
| Label length | 80 | `GRAPH_MAX_LABEL_CHARS` |
| Graph event payload | 16 000 bytes | `GRAPH_EVENT_MAX_BYTES` |
| Graph updates | 10/s, burst 20 | `GRAPH_UPDATE_RATE_PER_SECOND`, `GRAPH_UPDATE_BURST` |
| Validation requests | 60/min per user | `GRAPH_VALIDATE_ATTEMPTS_PER_WINDOW` |

Sampling limits (2000 samples per curve, 8000 per graph, 50 ms render budget) are
client-side and documented in M7.1 §9. The server never samples.

**View bounds are clamped, not rejected.** The view is display state: a client that
scrolls to an absurd coordinate has not made the graph wrong. A degenerate window
(`xMin >= xMax`) is still refused, because there is nothing to clamp it to.

---

## 4. Where validation runs

| Path | What is checked |
| --- | --- |
| `POST /graphs/validate` | One expression + declared parameters (editor feedback) |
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

### The problem, measured

The host wants to mark the curve: circle the maximum, arrow the asymptote, write
"here". The obvious answer — reuse the board's Excalidraw tools — does not work,
and the reason is structural rather than a matter of wiring:

| Fact | Where |
| --- | --- |
| The graph layer is a DOM overlay **above** Excalidraw's canvas: graph `7`, interactive canvas `2`, static canvas `1` | `App.css` |
| The plot is drawn with an opaque `#ffffff` background rect | `GraphCanvas.tsx` |
| An editable card takes the pointer (`pointer-events: auto`); a read-only card does not | `App.css` |
| Excalidraw has no per-card hit region — it only knows scene coordinates | — |

So a stroke drawn into Excalidraw would be painted **under** the plot and be
invisible. Three options were prototyped:

| Option | What it needs | Verdict |
| --- | --- | --- |
| **A. A graph-aware annotation layer above the renderer** | A second surface, graph-local tools, its own storage | **Chosen** |
| **B. Route board tools into Excalidraw** | Either a translucent plot (the curve becomes unreadable against board content) or promoting Excalidraw's canvas above the cards (which then eats every card click, because there is no per-card hit region to give it back) | Rejected on evidence |
| **C. Hybrid** | A for drawing, B for erasing through the board's own eraser | No capability B adds that A lacks |

Option A also happens to be the only one that can store a mark in **graph
coordinates**, which is what keeps it attached to the curve rather than to the
screen. That is the decisive argument, not just the pointer routing.

### Coordinate model

- `points` are **graph data coordinates**, as `[x, y]` pairs. Rendering converts
  through `toLocal`; a pointer converts back through `toData`. There is no
  per-graph pixel offset to keep in sync, so a mark survives a pan, a zoom, a
  resize and a move on the board by construction.
- `width` is in **scene pixels**, so a pen keeps its weight while the graph zooms
  underneath it. A width in data units would be a filled shape at 400 %.
- Pairs, not objects: a 500-point stroke is ~9 KB as pairs and ~26 KB as
  `{"x":…,"y":…}`, which is the difference between one event and two.

### Tools

| Tool | Stored? | Channel |
| --- | --- | --- |
| Pen | yes | `GRAPH_ANNOTATION_ADDED` |
| Line, arrow, rectangle, ellipse | yes | `GRAPH_ANNOTATION_ADDED` |
| Text | yes (one anchor point + `text`) | `GRAPH_ANNOTATION_ADDED` |
| Highlighter | **no** — ephemeral | `HIGHLIGHT_UPDATE` with a `graphId` on the stroke |
| Laser | **no** — fades in 450 ms | client only |
| Eraser | **no** — removes | `GRAPH_ANNOTATION_REMOVED` |

Shapes are drawn as **outlines**, never fills: a filled rectangle would hide the
curve the mark is about.

The highlighter is the only tool a participant without `can_write` gets, and it
is deliberately not stored. See "Permissions" below.

### Permissions

A durable mark is board content, so it needs the same permission the graph spec
needs. The split is preserved rather than widened:

| Action | Requirement |
| --- | --- |
| Add a stored annotation | `can_write` (`FORBIDDEN_WRITE` otherwise) |
| Erase your own annotation | any admitted participant |
| Erase someone else's | host (`FORBIDDEN_ACTION` otherwise) |
| Draw a highlighter stroke | `can_highlight` — ephemeral, never persisted |

A participant's highlighter is drawn **by the card, above the plot**. That is the
point of anchoring it to the graph: the board's own highlight overlay sits at
z-index `2`, *under* the graph layer, so a scene-space stroke over a graph would
be invisible. A read-only card is normally click-through so the laser and board
tools reach the canvas underneath; while a mark is being drawn it opts back in
(`.graph-card.is-readonly.is-drawing`), and the layer's `is-passthru` state is
overridden the same way.

The laser keeps working over a graph because it is a different mode: the card's
overlay is `pointer-events: none` unless a tool is held, so the pointer falls
through to Excalidraw.

### Events

| Direction | Event | Payload |
| --- | --- | --- |
| C→S | `GRAPH_ANNOTATION_ADDED` | `{ "annotation": <draft> }` |
| S→Room | `GRAPH_ANNOTATION_ADDED` | `{ "annotation": <canonical>, "graphAnnotationRevision": n }` |
| C→S | `GRAPH_ANNOTATION_REMOVED` | `{ "annotationId": "…" }` |
| S→Room | `GRAPH_ANNOTATION_REMOVED` | `{ "annotationId": "…", "graphAnnotationRevision": n }` |

`BOARD_SNAPSHOT` gains `graphAnnotations: []` and `graphAnnotationRevision: n`.
`GRAPH_DELETED` also carries `graphAnnotationRevision`, because deleting a graph
cascades its marks server-side.

**`authorId`, `authorName` and `createdAt` are the server's.** They are optional
inbound and always overwritten from the authenticated session, so a client cannot
attribute a mark to someone else. A lesson save that echoes a *member* id keeps
it (multi-author round trip); anything else is attributed to the saver.

**`graphAnnotationRevision` is a third counter**, separate from `graphRevision`
and from `meta.revision`. It exists because a mark is append/remove-only: folding
it into the spec would put every stroke behind the same `baseRevision` as a card
drag, so annotating while a colleague dragged would lose one of the two. It resets
with the process, like the others.

**A refused mark is taken back.** The sender is excluded from the broadcast of its
own annotation, so it applies the mark optimistically and would otherwise keep a
mark the room never accepted. Every annotation refusal therefore echoes
`annotationId`, and the client removes exactly that mark.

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

- No 3D, no polar, parametric, implicit or inequality plots. 3D is designed and its
  expression system is built, but no 3D graph can be stored by this build:
  `docs/m8-1-3d-architecture.md` and `docs/m8-1-3d-data-contract.md` describe a new
  `scene-3d` kind that leaves this contract untouched,
  `docs/graph3d-expressions.md` specifies its grammar and limits, and
  `backend/app/graph3d/` validates it — with nothing routed to it yet.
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
