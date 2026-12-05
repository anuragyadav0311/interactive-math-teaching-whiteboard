# M8.1 — Versioned 3D data-contract proposal

**Status:** proposal, for review. Not implemented; no server or client validation
for this kind exists yet.

**Scope:** the canonical stored and synchronised form of a 3D graph. Renderer,
camera interaction and picking are in `m8-1-3d-architecture.md`; the numbers behind
the limits are in `m8-1-security-and-performance.md`.

---

## 1. Envelope

The 3D graph reuses the 2D envelope exactly. Field names stay camelCase because
the spec travels on the HTTP API and inside the already-camelCase WebSocket
envelope, while the lesson payload around it stays snake_case — the same
inconsistency `types/graph.ts` already documents and accepts.

```ts
interface Graph3DSpec {
  id: string                    // ^grf_[0-9a-f]{8}-…  (identical pattern to 2D)
  schemaVersion: 1
  kind: 'scene-3d'
  definition: Scene3DDefinition
  placement: GraphPlacement     // identical to 2D
  view: Scene3DView
  meta?: GraphMeta              // identical to 2D; server-authored
}
```

| Field | Type | Class | Notes |
| --- | --- | --- | --- |
| `id` | string | Identity | `grf_` prefix reused. A separate `scn_` prefix was considered and rejected: the collection, the id namespace and the revision guard are all per-*graph*, and a second prefix would only make routing harder. |
| `schemaVersion` | `1` | Identity | A **new** version counter for a **new** kind. It is not a continuation of the 2D `1`, because the two kinds never share a payload shape; `isGraphSpec` and `isScene3DSpec` are separate predicates. |
| `kind` | `'scene-3d'` | Identity | One kind, many objects — see architecture §3.1. |
| `definition` | object | Mixed | §2. |
| `placement` | object | Display | Reused verbatim, including the 240 × 180 minimum and 4000 maximum. |
| `view` | object | Display | §3. |
| `meta` | object | Server | Inbound `meta` is accepted and overwritten, exactly as in 2D. |

### 1.1 Why not `schemaVersion: 2` of the 2D kind

Because that would force every existing client to either understand 3D or reject
the payload. With a new `kind`, an old client hits the existing opaque path:
`spec_envelope` reads `(id, schemaVersion, kind)`, the kind is unknown, the spec
is carried opaquely, and a save preserves it byte-for-byte. `docs/graphs.md` §7
already commits to this behaviour, and it is the reason adding 3D needs no
migration.

---

## 2. `definition`

```ts
interface Scene3DDefinition {
  parameters: GraphParameter[]     // identical to 2D
  objects: Scene3DObject[]         // 1..8
}

type Scene3DObject = Surface3D | ParametricCurve3D | Point3D | Plane3D

interface ObjectCommon {
  id: string                       // ^obj_[a-z0-9]{8}$
  label?: string                   // ≤ 80 chars
  visible: boolean
  style: ObjectStyle3D
}
```

`parameters` is unchanged: `{ name, value, min?, max?, step? }` with the same
`^[a-z][a-z0-9_]{0,15}$` name pattern, the same 8-parameter cap, the same ±1e6
magnitude cap. A 3D slider is a 2D slider.

### 2.1 `surface` — `z = f(x, y)`

```ts
interface Surface3D extends ObjectCommon {
  type: 'surface'
  expression: string               // f in x and y; parameters allowed
  domain: { x: GraphInterval; y: GraphInterval }
  resolution: { x: number; y: number }   // 32..192
  style: { color: string; opacity: number; wireframe: boolean }
}
```

```jsonc
{
  "id": "obj_3c81a2f0", "type": "surface", "visible": true,
  "expression": "a*sin(x)*cos(y)",
  "domain": { "x": { "min": -6, "max": 6 }, "y": { "min": -6, "max": 6 } },
  "resolution": { "x": 96, "y": 96 },
  "style": { "color": "#2563eb", "opacity": 0.96, "wireframe": false }
}
```

| Field | Class | Rules |
| --- | --- | --- |
| `expression` | Mathematical | 1–512 chars, parsed under the existing grammar with variables `['x','y']` |
| `domain.x`, `domain.y` | Mathematical | `min < max`, both within ±1e6, width in `[1e-6, 2e6]` — the existing `intervalErrors` rules, applied twice |
| `resolution.x/.y` | Fidelity | Integers 32–192; independent per axis (a surface can legitimately be finer in `x`) |
| `style.opacity` | Display | `0.05–1`; see the transparency note in architecture §9.6 |
| `style.wireframe` | Display | Adds edge lines; does not change the mesh |

### 2.2 `curve` — `x(t), y(t), z(t)`

```ts
interface ParametricCurve3D extends ObjectCommon {
  type: 'curve'
  expressions: { x: string; y: string; z: string }
  tRange: GraphInterval
  samples: number                  // 2..5000
  style: { color: string; width: number; dash: 'solid' | 'dashed' | 'dotted' }
}
```

Three separate expressions rather than one string with commas: a comma already
means argument separation inside `f(a, b)`, so `x(t), y(t), z(t)` in one field
would need a second grammar layer for exactly one object type. Three fields also
give three independent error paths (`definition.objects.2.expressions.y`), which
is what the editor needs to underline the right input.

`t` is the variable name for this object type. It is not a parameter and cannot be
shadowed by one: `t` joins `x`, `y` in `RESERVED_NAMES` for this kind.

### 2.3 `point` — `(x, y, z)`

```ts
interface Point3D extends ObjectCommon {
  type: 'point'
  position: [number, number, number]   // literal numbers
  style: { color: string; size: number }   // size in screen pixels, 2..24
}
```

Points hold **literal numbers, not expressions**. A point that is
`(a, a^2, 0)` is a curve with `tRange` collapsed, and allowing expressions here
would create a second evaluation path with its own error surface for no teaching
gain. If a parameter-driven point is wanted later, the answer is a `curve` with a
degenerate range, not expressions on a point.

`size` is in screen pixels, not world units, for the same reason the 2D
annotation `width` is in scene pixels: a point that shrinks when you zoom out is
unusable as a marker.

### 2.4 `plane` — a reference object

```ts
interface Plane3D extends ObjectCommon {
  type: 'plane'
  plane:
    | { mode: 'coordinate'; which: 'xy' | 'xz' | 'yz' }
    | { mode: 'normal'; normal: [number, number, number]; offset: number }
  extent: GraphInterval | null     // null = match the visible box
  style: { color: string; opacity: number; showOutline: boolean }
}
```

The coordinate-plane form exists because `z = 0` as a reference is the single most
common 3D teaching object, and it should not require the teacher to type a normal
vector. The normal form is the general case; `normal` must be non-zero and is
normalised on read, so `(0, 0, 2)` and `(0, 0, 1)` are the same plane and
`offset` is measured along the unit normal.

`extent: null` means "as large as the current box", which is display-dependent but
deterministic given the box; storing a number instead would freeze the plane at
whatever size it had when it was authored, which looks wrong after a zoom.

### 2.5 What is deliberately absent from objects

- **No `zRange` per surface.** The vertical extent is a property of the view, not
  of the function. A per-surface clip would be a second, invisible mathematical
  claim.
- **No per-object camera.** One card, one camera.
- **No per-object axis visibility.** Axes belong to the scene.
- **No `visible: false` special case in validation.** A hidden object is still
  validated: a corrupt hidden object becomes a visible corruption the moment it is
  toggled on, and the save that hid it must not be the save that broke it.

---

## 3. `view`

```ts
interface Scene3DView {
  camera: {
    position: [number, number, number]
    target: [number, number, number]
    up: [number, number, number]        // always [0, 0, 1] in v1
    projection: 'perspective' | 'orthographic'
    fov: number                          // 20..80, perspective only
    zoom: number                         // 0.05..50, orthographic frustum scale
  }
  xRange: GraphInterval
  yRange: GraphInterval
  zRange: GraphInterval | 'auto'
  showAxes: boolean
  showGrid: boolean
  gridPlanes: Array<'xy' | 'xz' | 'yz'>
  showAxisLabels: boolean
  showLegend: boolean
}
```

| Field | Class | Rules / notes |
| --- | --- | --- |
| `camera.position`, `.target` | Display | Finite, `|c| ≤ 1e6`; `position ≠ target`; distance ≤ 1e5 |
| `camera.up` | Display | Must be `[0,0,1]` in v1. A general up vector invites rolled views and a second convention to test; the field exists so a later version can relax it without a shape change. |
| `camera.projection` | Display | Enum |
| `camera.fov` | Display | 20–80; ignored when orthographic |
| `camera.zoom` | Display | Orthographic frustum multiplier; ignored when perspective |
| `xRange`, `yRange` | Display | Ordered, span within `[1e-3, 1e6]`, |bound| ≤ 1e6 |
| `zRange` | Display | Either an ordered interval or the string `'auto'` |
| `gridPlanes` | Display | 0–2 entries. All three is allowed by the type and discouraged by the default (architecture §4.4) |
| `show*` | Display | Booleans |

### 3.1 `zRange: 'auto'`

`'auto'` is computed as the min/max of `z` over the **declared** sampling of every
visible surface, padded by 10 %, and never smaller than 1 unit. Because the
sampling is declared and the generator is pure, every client computes the same
range from the same spec — so `'auto'` is deterministic and may be stored.

The **resolved** interval is never stored. Storing it would let two clients
disagree the moment one of them has a stale `resolution`, and it would make a
"reset view" button fight the payload.

### 3.2 Why `up` is in the payload at all

Because the alternative is an implicit convention that a future contributor
changes silently. Writing `[0,0,1]` in every payload makes the convention visible
at the point where it matters, and gives the validator something to reject.

---

## 4. Validation

Two independent implementations, as with 2D: `frontend/src/graph/spec3d.ts` for
fast feedback and `backend/app/graphs/schemas3d.py` for the verdict that counts.
The client's verdict is never authoritative.

### 4.1 Error codes

Existing codes are reused where the meaning is identical. New codes are added only
where a 2D code would be misleading.

| Code | When | Reused from 2D? |
| --- | --- | --- |
| `INVALID_GRAPH_ID` | `id` pattern | yes |
| `UNSUPPORTED_SCHEMA_VERSION` | not `1` | yes |
| `UNSUPPORTED_GRAPH_KIND` | not `scene-3d` | yes |
| `INVALID_TYPE` | wrong JSON type anywhere | yes |
| `MISSING_FIELD` | required field absent | yes |
| `INVALID_DOMAIN` | unordered / too narrow / too wide interval | yes |
| `OUT_OF_RANGE` | numeric bound violated | yes |
| `INVALID_COLOR` | not `#rrggbb` | yes |
| `TOO_MANY_PARAMETERS` | > 8 | yes |
| `INVALID_PARAMETER_NAME`, `RESERVED_IDENTIFIER`, `DUPLICATE_PARAMETER` | as 2D | yes |
| `UNEXPECTED_TOKEN`, `UNKNOWN_IDENTIFIER`, `WRONG_ARITY`, … | parser errors | yes |
| `TOO_MANY_OBJECTS` | > 8 objects | **new** |
| `TOO_MANY_SURFACES` | > 3 surfaces | **new** |
| `INVALID_RESOLUTION` | outside 32–192 | **new** |
| `TRIANGLE_BUDGET_EXCEEDED` | sum over surfaces > 200 000 | **new** |
| `DUPLICATE_OBJECT_ID` | `obj_` id used twice | **new** |
| `INVALID_PLANE` | zero normal, or unknown `which` | **new** |
| `INVALID_CAMERA` | `position == target`, non-finite, too far | **new** |

`INVALID_CAMERA` is a **rejection**, not a clamp, and that is a deliberate
exception to the 2D rule that display state is repaired. The reason: the camera is
authored and shared, so a camera that cannot be interpreted is a malformed
payload, not a user who scrolled too far. A local orbit that produces a silly
camera is clamped client-side by `clampCamera3D` before it is ever sent.

### 4.2 Validation order

1. Envelope (`id`, `schemaVersion`, `kind`) — cheap, decides opaque vs malformed.
2. `definition` shape, then parameters, then objects in array order.
3. Every expression, with the declared parameter names **and** the variable list
   for that object type.
4. Budgets (objects, surfaces, triangles) last, because they need the parsed
   resolutions.

Returning every error rather than the first is the 2D behaviour and the editor
depends on it: a surface with a bad `x` expression and a bad `resolution` should
show both.

---

## 5. Persistence and synchronisation

### 5.1 Lesson storage

`lessons.graphs_json` holds 2D and 3D graphs in the **same array**, discriminated
by `kind`. No migration, no new column, `schema_version` stays 3.

That is the whole persistence design, and it works because the column was always
an opaque list of graph specs rather than a typed 2D collection. The only thing
that must change is the server's validation dispatch: `validate_graph` currently
accepts one kind and must route on `kind` and reject a 3D spec it cannot validate
with `UNSUPPORTED_GRAPH_KIND` — which is exactly what it already does.

### 5.2 Sync

No new event types. A 3D graph is created, updated, deleted and view-pushed with
the same five events:

| Event | Payload difference |
| --- | --- |
| `GRAPH_CREATED` | `graph.kind = 'scene-3d'` |
| `GRAPH_UPDATED` | full replace, `baseRevision` mandatory, unchanged |
| `GRAPH_DELETED` | unchanged |
| `GRAPH_VIEW_PUSH` / `GRAPH_VIEW_CHANGED` | `view` is a `Scene3DView`; still **owner-only** |

Unchanged and load-bearing:

- **Full replace, no patch.** A 3D spec is ~1–3 KB of JSON; a patch language
  would be a second contract to version and could not be validated as a whole.
- **16 KB per event.** The largest legal 3D spec (8 objects, 512-char expressions,
  all labels) serialises well under 4 KB, so the existing cap is not the binding
  constraint.
- **`baseRevision` conflict → `STALE_GRAPH` with the current spec.** A parameter
  drag produces a burst of updates; the client throttles to one per 120 ms and
  rebases on rejection, as 2D already does.
- **Forward compatibility.** A 3D graph saved by a future build with a newer
  `schemaVersion` is carried opaquely by this build; a 2D-only client preserves it
  through a save. `docs/graphs.md` §7's table needs one new row, not a new rule.

### 5.3 What is not synchronised

| Thing | Where it lives | Why |
| --- | --- | --- |
| A participant's local camera | Nowhere | Per-client by design (architecture §6.4) |
| A picked coordinate | Nowhere (transient UI) | It is an observation, not data |
| Interactive LOD level | Nowhere | Derived from interaction |
| Resolved `zRange` when `'auto'` | Nowhere | Recomputed identically everywhere |
| Export framing | Derived from the authored camera | So two exports of one lesson agree |

---

## 6. Round-trip guarantees

| Path | Guarantee |
| --- | --- |
| Save → load | Same `id`, `kind`, `definition`, `placement`, `view`; `meta` re-authored by the server |
| Save → load → save | Byte-identical `definition` (object order preserved; it is meaningful) |
| Reopen | Objects reappear with the same expressions, domains, resolutions, colours and the authored camera |
| Sync | A participant applying `GRAPH_UPDATED` produces the same geometry as the sender, because the generator is pure (§architecture 3.3) |
| Duplicate lesson | Copied verbatim, independent |
| 2D client saves a lesson holding a 3D graph | 3D graph preserved verbatim, 2D collection replaced |
| 3D client saves a lesson holding a 2D graph | 2D graph preserved verbatim |
| Invalid 3D spec | Rejected before the row is touched; previous lesson byte-identical |
| Unknown future version | Carried opaquely; never rendered; never dropped |

The one guarantee that is **not** offered: that a graph drawn by this build looks
identical in a future build. Tick spacing, default camera framing and the pole
threshold may all change between versions. The *mathematics* is stable; the
*picture* is a rendering of it.

---

## 7. Migration from 2D, and from nothing

- **Nothing to migrate.** No 3D graph has ever been stored; there is no version 0.
- **A 2D graph is never reinterpreted as 3D.** Different `kind`, different
  predicate, different renderer. `isGraphSpec` returns false for a `scene-3d` and
  `isScene3DSpec` returns false for a `cartesian-function-2d`, so neither path can
  claim the other's payload.
- **`GraphSpec v1` is untouched.** No field is added, removed or re-typed. The
  only shared change is the parser's optional variable list, which defaults to
  `['x']` and therefore leaves every 2D call site's behaviour identical.

---

## 8. Decisions this proposal makes that deserve an argument

1. **One `scene-3d` kind, not a kind per object.** Architecture §3.1. Reversing it
   later means rewriting stored payloads.
2. **`schemaVersion: 1` for a new kind, not `2` of the old one.** §1.1. Reversing
   it later means every old client rejects payloads instead of preserving them.
3. **Points hold literals, not expressions.** §2.3. Reversing it later means
   adding an evaluation path and a second error surface.
4. **`resolution` is stored.** §2.1. Reversing it later means lessons stop looking
   the way their author left them.
5. **`up` is explicit.** §3.2. Reversing it later is trivial, which is exactly why
   it is worth doing now: the cost of the field is one array per payload.
6. **The camera is in the payload but is display state.** §3. Reversing it later
   would mean a lesson cannot reopen framed.
