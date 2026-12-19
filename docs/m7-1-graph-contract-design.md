# M7.1 — Versioned Mathematical Graph Contract (design only)

**Status:** proposed, awaiting approval. Nothing in this document is implemented.
**Batch:** read-only. No application code, dependency, migration, or database change.

This document is the contract for Milestone 7 (Interactive 2D Graphing). It defines
the canonical mathematical data, the expression grammar, the resource limits, the
WebSocket and REST contracts, the persistence integration, and the renderer
boundary. Implementation batches are listed in §15.

---

## 1. Pre-M7 verification (evidence, not recollection)

Run against `experimental` at `d4c893e feat(lessons): alembic migrations, atomic saves and image files`,
working tree clean (`git status --short` empty).

| Check | Command | Result |
| --- | --- | --- |
| Backend suite | `.venv/bin/python -m pytest -q` | **209 passed**, 6 warnings (all Starlette deprecation, non-blocking) |
| Frontend suite | `npx vitest run` | **29 files / 332 tests passed** |
| Tree state | `git status --short` | clean |
| Migrations present | `alembic/versions` | `0001_pre_m6`, `0002_lessons_durable`, `0003_lesson_files` |

Phase 4 exit gate ("a lesson round-trips through save/load with board and equation
fidelity; graph schema is ready to be added without redesigning persistence") is
**met at the database level**: `lessons.graphs_json` exists (`models.py:196`), is
copied on duplicate (`service.py:256`), and is seeded to `"[]"` on create
(`service.py:153`).

### 1.1 Gaps found (these change the M7 work, so they are stated up front)

| # | Finding | Impact on M7 |
| --- | --- | --- |
| G1 | `graphs_json` is written as `"[]"` and **never read back**. `LessonSaveRequest`, `LessonResponse`, `to_response()` and `mapLesson()` have no `graphs` field. | M7.3 must add the field to the API contract, not just the column. The column alone is not "graph-ready". |
| G2 | `saveRoomLesson()` hard-codes `schema_version: 1` (`services/lessons.ts:170`) and `validate_payload()` rejects any version other than `1`. | Adding graphs needs a version decision (§11.2), not a silent additive field. |
| G3 | `docs/adr/` does not exist, although the roadmap (§9) requires `docs/adr/NNN-*.md` and ADR-005 says the library choice must be recorded "after a working spike". | M7.6 must create the ADR directory and record ADR-007 (renderer choice). |
| G4 | `docs/requirements.md`, `docs/architecture.md`, `docs/issue-register.md` are absent. | Pre-existing documentation debt, not an M7 blocker. Noted, not fixed here. |
| G5 | `WorkspacePanelMode = 'board' \| 'equations' \| 'graph3d'` exists in `types/board.ts:1` and is referenced nowhere. | Evidence that a *panel* was once intended. §16 asks for an explicit decision between panel and board-anchored card. |
| G6 | No expression parser, no SymPy, no graphing dependency exists. `requirements.txt` has no math library; `package.json` has no JSXGraph/Plotly. | M7.2 and M7.6 both start from zero. No hidden coupling to work around. |
| G7 | CSP is `script-src 'self' blob: 'wasm-unsafe-eval'` with no `unsafe-eval` (`security/csp.ts:52`). | `eval`-based expression evaluation is already impossible in production. The parser requirement is enforced by the platform, not only by policy — a useful second layer. |

---

## 2. Scope decision for M7

**In scope (v1, extended by M8.S6):** Cartesian function graphs, `y = f(x)` and `x = f(y)`, multiple curves per graph,
adjustable numeric parameters, per-graph domain, shared viewport, teacher-authored,
student-viewable, persisted, exported.

**Deliberately out of scope for M7** (each is separable and none requires redesigning
the contract below):

| Excluded | Why it is excluded now | Where it lands |
| --- | --- | --- |
| 3D surfaces `z = f(x,y)` | Needs a second kind, a second renderer, and a camera model. The *contract* reserves the slot (§11.4); the code does not. | M8 (roadmap Phase 6 remainder) |
| Polar / parametric / implicit | Each is a new `kind` with a different sampling strategy; sampling is the expensive, hard-to-test part. | Phase 10 |
| Inequalities, vector fields | Different rendering primitive (regions/arrows), not a curve list. | Phase 10 |
| Advanced calculus (derivative overlays, integrals, tangent lines) | Depends on the Phase 7 symbolic service, which does not exist yet. | Phase 7 → 10 |
| Tracing/intersection tools | Interaction, not contract. Safe to add later because the spec is complete without it. | Phase 10 |

Adding 3D to M7 would double the renderer and camera work before a single 2D curve has
been seen by a teacher. The contract below is written so that 3D is an *additive kind*,
not a migration (§11.4).

---

## 3. Contract principles

These five rules are the reason for most of the field decisions that follow.

1. **The spec is the graph.** A screenshot, canvas bitmap, SVG string, sampled point
   array, or AST is *derived*. None of them may appear in the canonical payload.
2. **Three layers, never mixed.** Mathematical definition (`definition`) / workspace
   placement (`placement`) / display state (`view`). A renderer swap must not touch
   `definition`.
3. **Derived data is recomputed, never stored.** No `normalized`, no `ast`, no
   `samples`, no `svg` field in the persisted spec. The server recomputes the AST on
   every write and compares it to what it parses — it never trusts a client's.
4. **The server is the authority.** Every expression is parsed and validated
   server-side with an independent implementation. A client that skips validation
   cannot get an unvalidated spec into a room or a lesson.
5. **Unknown data is preserved, never invented.** A spec of an unknown `kind` or
   `schemaVersion` that already exists in a stored lesson may be echoed back
   byte-identically, but a client may not *introduce* one (§11.4). This is what keeps
   an older client from destroying a newer lesson.

---

## 4. The graph specification (`GraphSpec` v1)

### 4.1 Shape

```
GraphSpec
├─ id              string, stable, client-minted UUIDv4
├─ schemaVersion   integer, 1
├─ kind            "cartesian-function-2d"
├─ definition      mathematical (the only part a renderer must not reinterpret)
│   ├─ independentVariable  "x"
│   ├─ domain      { min, max }
│   ├─ yRange      { min, max } | null
│   ├─ parameters  [ { name, value, min?, max?, step? } ]
│   └─ curves      [ { id, expression, label, visible, style } ]
├─ placement       workspace: { x, y, width, height, zIndex }
├─ view            display:   { xMin, xMax, yMin, yMax, showAxes, showGrid,
│                              showAxisLabels, showLegend, lockAspect }
└─ meta            { createdBy, createdAt, updatedBy, updatedAt, revision }
```

Field names are **camelCase** inside the spec. Rationale: the spec travels on both
transports, and the WebSocket envelope is already camelCase (`roomId`, `senderId`).
The HTTP envelope around it stays snake_case (`schema_version`, `base_revision`,
`graphs`), exactly as `elements`/`equations` are opaque objects inside a snake_case
envelope today. Mixing conventions *inside one object* is what causes bugs; mixing
them *between envelope and payload* is the existing, documented pattern.

### 4.2 JSON Schema (draft 2020-12, abridged to the enforced constraints)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://mathclass.local/schemas/graph-spec-v1.json",
  "title": "GraphSpec v1",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "schemaVersion", "kind", "definition", "placement", "view", "meta"],
  "properties": {
    "id": { "type": "string", "pattern": "^grf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" },
    "schemaVersion": { "const": 1 },
    "kind": { "enum": ["cartesian-function-2d"] },

    "definition": {
      "type": "object",
      "additionalProperties": false,
      "required": ["independentVariable", "domain", "parameters", "curves"],
      "properties": {
        "independentVariable": { "const": "x" },
        "domain": { "$ref": "#/$defs/interval" },
        "yRange": { "oneOf": [{ "type": "null" }, { "$ref": "#/$defs/interval" }] },
        "parameters": {
          "type": "array", "maxItems": 8,
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["name", "value"],
            "properties": {
              "name":  { "type": "string", "pattern": "^[a-z][a-z0-9_]{0,15}$" },
              "value": { "type": "number" },
              "min":   { "type": "number" },
              "max":   { "type": "number" },
              "step":  { "type": "number", "exclusiveMinimum": 0 }
            }
          }
        },
        "curves": {
          "type": "array", "minItems": 1, "maxItems": 6,
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["id", "expression", "visible", "style"],
            "properties": {
              "id":         { "type": "string", "pattern": "^cur_[A-Za-z0-9_-]{1,32}$" },
              "independentVariable": { "enum": ["x", "y"], "default": "x" },
              "expression": { "type": "string", "minLength": 1, "maxLength": 512 },
              "label":      { "type": "string", "maxLength": 80 },
              "visible":    { "type": "boolean" },
              "style": {
                "type": "object",
                "additionalProperties": false,
                "required": ["color", "width", "dash"],
                "properties": {
                  "color": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
                  "width": { "type": "number", "minimum": 1, "maximum": 8 },
                  "dash":  { "enum": ["solid", "dashed", "dotted"] }
                }
              }
            }
          }
        }
      }
    },

    "placement": {
      "type": "object",
      "additionalProperties": false,
      "required": ["x", "y", "width", "height", "zIndex"],
      "properties": {
        "x": { "type": "number", "minimum": -1000000, "maximum": 1000000 },
        "y": { "type": "number", "minimum": -1000000, "maximum": 1000000 },
        "width":  { "type": "number", "minimum": 240, "maximum": 4000 },
        "height": { "type": "number", "minimum": 180, "maximum": 4000 },
        "zIndex": { "type": "integer", "minimum": 0, "maximum": 1000 }
      }
    },

    "view": {
      "type": "object",
      "additionalProperties": false,
      "required": ["xMin", "xMax", "yMin", "yMax"],
      "properties": {
        "xMin": { "type": "number" }, "xMax": { "type": "number" },
        "yMin": { "type": "number" }, "yMax": { "type": "number" },
        "showAxes": { "type": "boolean", "default": true },
        "showGrid": { "type": "boolean", "default": true },
        "showAxisLabels": { "type": "boolean", "default": true },
        "showLegend": { "type": "boolean", "default": true },
        "lockAspect": { "type": "boolean", "default": true }
      }
    },

    "meta": {
      "type": "object",
      "additionalProperties": false,
      "required": ["createdBy", "createdAt", "revision"],
      "properties": {
        "createdBy": { "type": "string", "maxLength": 36 },
        "createdAt": { "type": "string", "format": "date-time" },
        "updatedBy": { "type": "string", "maxLength": 36 },
        "updatedAt": { "type": "string", "format": "date-time" },
        "revision":  { "type": "integer", "minimum": 1 }
      }
    }
  },
  "$defs": {
    "interval": {
      "type": "object",
      "additionalProperties": false,
      "required": ["min", "max"],
      "properties": { "min": { "type": "number" }, "max": { "type": "number" } }
    }
  }
}
```

`additionalProperties: false` everywhere is deliberate. A typo such as `"expresion"`
must be a 422, not a silently defaulted empty curve. The forward-compatibility escape
hatch is §11.4 (unknown `kind`/`schemaVersion`), not a permissive schema.

### 4.3 Why these fields, and why not others

| Field | Reason | Rejected alternative |
| --- | --- | --- |
| `kind` (discriminated) | The one field that makes 3D additive. | A nullable `z` expression on a "3d" boolean — that is the redesign we are avoiding. |
| `definition.domain` separate from `view.xMin/xMax` | Domain is *mathematical* (where f is sampled); view is *display* (what is on screen). Conflating them means a zoom changes the mathematics. | One `range` field. |
| `view` inside the spec | The spec asks for viewport persistence, and a teacher pushing a view needs it to be a value that can be sent. | Per-user view in `localStorage` only — then "look at this" is impossible. |
| `meta.revision` | Optimistic concurrency per graph, mirroring `Lesson.revision`. | No revision: last write silently wins, which M6 already rejected for lessons. |
| `curves[].visible` | Hiding a curve is a *teaching* act ("what does the b term do?"), so it belongs in the shared definition, not in local UI state. | A renderer-only visibility toggle. |
| `curves[].style` | Colour is meaningful in a lesson (the red one is the derivative). | Deriving colour from index — breaks when a curve is deleted. |
| `yRange` optional | Clipping a plot to `y ∈ [0, 10]` is a real teaching choice. | Forcing it always; `null` means "use the view". |
| **No** `ast`, `normalized`, `samples`, `svg`, `screenshot` | Derived data. Storing it creates two sources of truth that drift. | — |

---

## 5. Worked examples

All five required examples plus the two discontinuity cases. `meta` is abbreviated
where it is not the point.

### 5.1 `y = 2x + 3`

```json
{
  "id": "grf_9f1c2a44-3b7e-4c19-9a2d-5e0b7c1d8f31",
  "schemaVersion": 1,
  "kind": "cartesian-function-2d",
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -10, "max": 10 },
    "yRange": null,
    "parameters": [],
    "curves": [
      {
        "id": "cur_a1",
        "expression": "2x + 3",
        "label": "y = 2x + 3",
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
    "createdBy": "usr_2b9e...", "createdAt": "2026-12-04T09:31:07Z",
    "updatedBy": "usr_2b9e...", "updatedAt": "2026-12-04T09:31:07Z",
    "revision": 1
  }
}
```

Note `"2x + 3"`: implicit multiplication is accepted (§7.4). `"2*x + 3"` parses to the
same AST, and the two are *not* normalised to each other in storage — the teacher's
own text is preserved verbatim so reopening a lesson never rewrites what they typed.

### 5.2 `y = x^2` with a second curve in the same graph

```json
{
  "id": "grf_1d0b7e55-8c22-4f0a-b3d6-71a4c9e2b806",
  "schemaVersion": 1,
  "kind": "cartesian-function-2d",
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -5, "max": 5 },
    "yRange": null,
    "parameters": [],
    "curves": [
      {
        "id": "cur_sq",
        "expression": "x^2",
        "label": "y = x²",
        "visible": true,
        "style": { "color": "#dc2626", "width": 2, "dash": "solid" }
      },
      {
        "id": "cur_sq_shift",
        "expression": "(x - 1)^2 - 2",
        "label": "y = (x−1)² − 2",
        "visible": false,
        "style": { "color": "#16a34a", "width": 2, "dash": "dashed" }
      }
    ]
  },
  "placement": { "x": 640, "y": 80, "width": 480, "height": 360, "zIndex": 11 },
  "view": {
    "xMin": -5, "xMax": 5, "yMin": -5, "yMax": 15,
    "showAxes": true, "showGrid": true, "showAxisLabels": true,
    "showLegend": true, "lockAspect": true
  },
  "meta": { "createdBy": "usr_2b9e...", "createdAt": "2026-12-04T09:33:12Z", "revision": 1 }
}
```

The second curve is `visible: false` — it is part of the shared definition (so it
survives a reload and appears in the teacher's editor) but is not drawn. `y = x²`
needs `yMax = 15`; `lockAspect: true` then makes the x-window 5 units narrower in
screen pixels than the y-window, which is what a teacher expects from a graph.

### 5.3 `y = sin(x)`

```json
{
  "id": "grf_4c8a1f20-6d95-4e33-8b71-2fa9d0c5e714",
  "schemaVersion": 1,
  "kind": "cartesian-function-2d",
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -6.2832, "max": 6.2832 },
    "yRange": { "min": -1.5, "max": 1.5 },
    "parameters": [],
    "curves": [
      {
        "id": "cur_sin",
        "expression": "sin(x)",
        "label": "y = sin x",
        "visible": true,
        "style": { "color": "#7c3aed", "width": 2, "dash": "solid" }
      }
    ]
  },
  "placement": { "x": 120, "y": 470, "width": 520, "height": 300, "zIndex": 12 },
  "view": {
    "xMin": -6.2832, "xMax": 6.2832, "yMin": -1.5, "yMax": 1.5,
    "showAxes": true, "showGrid": true, "showAxisLabels": true,
    "showLegend": false, "lockAspect": false
  },
  "meta": { "createdBy": "usr_2b9e...", "createdAt": "2026-12-04T09:36:44Z", "revision": 1 }
}
```

`lockAspect: false` because a sine wave at 1:1 aspect is a thin horizontal ribbon; the
teacher wants it readable. Angles are **radians** (§16, decision D5).

### 5.4 `y = a*x^2 + b` with adjustable parameters

```json
{
  "id": "grf_7b3d9c11-2e48-4a06-9f5c-8d1b6e0a3c27",
  "schemaVersion": 1,
  "kind": "cartesian-function-2d",
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -5, "max": 5 },
    "yRange": null,
    "parameters": [
      { "name": "a", "value": 1,   "min": -5, "max": 5, "step": 0.1 },
      { "name": "b", "value": 0,   "min": -10, "max": 10, "step": 0.5 }
    ],
    "curves": [
      {
        "id": "cur_par",
        "expression": "a*x^2 + b",
        "label": "y = a x² + b",
        "visible": true,
        "style": { "color": "#ea580c", "width": 2.5, "dash": "solid" }
      }
    ]
  },
  "placement": { "x": 660, "y": 470, "width": 460, "height": 340, "zIndex": 13 },
  "view": {
    "xMin": -5, "xMax": 5, "yMin": -10, "yMax": 15,
    "showAxes": true, "showGrid": true, "showAxisLabels": true,
    "showLegend": true, "lockAspect": false
  },
  "meta": { "createdBy": "usr_2b9e...", "createdAt": "2026-12-04T09:41:03Z", "revision": 1 }
}
```

Dragging `a` from 1 to −2 re-renders **without re-parsing and without any AI
involvement**: the AST is unchanged, only the parameter bindings change. This is the
concrete payoff of storing parameters rather than a flattened expression, and it is
roadmap Phase 6 work package 6 ("editable parameters without requiring AI
regeneration").

### 5.5 An invalid expression (rejected, never stored)

Request body for `POST /graphs/validate`:

```json
{ "expression": "sin(x", "parameters": [] }
```

Response — `200`, because validation is a query, not a mutation:

```json
{
  "valid": false,
  "error": {
    "code": "UNBALANCED_PARENTHESIS",
    "message": "Missing a closing ')' for the '(' at position 4.",
    "position": 4,
    "length": 1
  }
}
```

Other rejections from the same endpoint (each is a distinct code, so the editor can
point at the offending span rather than showing a generic message):

| Input | Code | Position |
| --- | --- | --- |
| `2x +` | `UNEXPECTED_END` | 4 |
| `y = 2x` | `UNEXPECTED_CHARACTER` | 0 (`=` is not an operator here) |
| `sinn(x)` | `UNKNOWN_FUNCTION` | 0 |
| `2x + c` (c undeclared) | `UNDECLARED_PARAMETER` | 5 |
| `x y` | `AMBIGUOUS_IMPLICIT_MULTIPLICATION` | 2 |
| `sqrt(x, 2)` | `WRONG_ARITY` | 0 |
| `eval("x")` | `UNEXPECTED_CHARACTER` | 4 |
| `x;alert(1)` | `UNEXPECTED_CHARACTER` | 1 |
| `1e999` | `NUMBER_OUT_OF_RANGE` | 0 |
| `((((…(x)…))))` (40 deep) | `AST_TOO_DEEP` | 0 |

A `GRAPH_CREATED`/`GRAPH_UPDATED` frame carrying any of these is answered with
`ERROR { code: "INVALID_GRAPH" }` and **no state change** — the room is never left
holding a half-valid graph.

### 5.6 Functions with discontinuities

`y = 1/x`:

```json
{
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -10, "max": 10 },
    "yRange": { "min": -10, "max": 10 },
    "parameters": [],
    "curves": [
      { "id": "cur_recip", "expression": "1/x", "label": "y = 1/x",
        "visible": true, "style": { "color": "#0f766e", "width": 2, "dash": "solid" } }
    ]
  }
}
```

`y = tan(x)` on a window that contains `π/2`:

```json
{
  "definition": {
    "independentVariable": "x",
    "domain": { "min": -4.712, "max": 4.712 },
    "yRange": { "min": -8, "max": 8 },
    "parameters": [],
    "curves": [
      { "id": "cur_tan", "expression": "tan(x)", "label": "y = tan x",
        "visible": true, "style": { "color": "#be123c", "width": 2, "dash": "solid" } }
    ]
  }
}
```

Both must render as **separate branches**, never as one polyline connected across the
asymptote. The mechanism is a sampling rule, not a special case in the data (§8.4):
a sample that is non-finite *or* wildly out of range is dropped, and a dropped sample
breaks the path. `tan(π/2)` in IEEE arithmetic is `1.633e16`, not `Infinity`, which is
exactly why an explicit magnitude cut is required and why "break on `NaN`" alone is
not enough.

---

## 6. TypeScript types

`frontend/src/types/graph.ts` (new):

```ts
/** A validated, renderer-independent 2D graph. Canonical mathematical data. */
export interface GraphSpecV1 {
  id: string
  schemaVersion: 1
  kind: 'cartesian-function-2d'
  definition: GraphDefinitionV1
  placement: GraphPlacement
  view: GraphView
  meta: GraphMeta
}

export interface GraphDefinitionV1 {
  independentVariable: 'x'
  /** Sampling interval. Mathematical, not visual. */
  domain: GraphInterval
  /** Optional mathematical clip. `null` means "use the view". */
  yRange: GraphInterval | null
  parameters: GraphParameter[]
  curves: GraphCurve[]
}

export interface GraphInterval { min: number; max: number }

export interface GraphParameter {
  name: string
  value: number
  min?: number
  max?: number
  step?: number
}

export interface GraphCurve {
  id: string
  independentVariable?: 'x' | 'y'
  /** Source text exactly as the teacher typed it. Never rewritten. */
  expression: string
  label?: string
  visible: boolean
  style: GraphCurveStyle
}

export interface GraphCurveStyle {
  /** `#rrggbb`, validated. Rendered as text/CSS value, never as HTML. */
  color: string
  width: number
  dash: 'solid' | 'dashed' | 'dotted'
}

export interface GraphPlacement {
  x: number; y: number; width: number; height: number; zIndex: number
}

export interface GraphView {
  xMin: number; xMax: number; yMin: number; yMax: number
  showAxes: boolean
  showGrid: boolean
  showAxisLabels: boolean
  showLegend: boolean
  lockAspect: boolean
}

export interface GraphMeta {
  createdBy: string
  createdAt: string
  updatedBy?: string
  updatedAt?: string
  /** Server-assigned, monotonic **within one server epoch**. */
  revision: number
}

/**
 * A spec this build does not understand (a future kind, or a newer schema
 * version). Carried opaquely so a save never destroys it. Never rendered.
 */
export interface OpaqueGraphSpec {
  id: string
  schemaVersion: number
  kind: string
  [key: string]: unknown
}

export type AnyGraphSpec = GraphSpecV1 | OpaqueGraphSpec

export function isGraphSpecV1(spec: AnyGraphSpec): spec is GraphSpecV1 {
  return spec.schemaVersion === 1 && spec.kind === 'cartesian-function-2d'
}
```

Validation result types (shared by editor and adapter):

```ts
export type GraphErrorCode =
  | 'EMPTY_EXPRESSION' | 'EXPRESSION_TOO_LONG' | 'UNEXPECTED_CHARACTER'
  | 'UNEXPECTED_TOKEN' | 'UNEXPECTED_END' | 'UNBALANCED_PARENTHESIS'
  | 'UNKNOWN_IDENTIFIER' | 'UNKNOWN_FUNCTION' | 'WRONG_ARITY'
  | 'AMBIGUOUS_IMPLICIT_MULTIPLICATION' | 'AST_TOO_LARGE' | 'AST_TOO_DEEP'
  | 'NUMBER_OUT_OF_RANGE' | 'TOO_MANY_PARAMETERS' | 'DUPLICATE_PARAMETER'
  | 'RESERVED_IDENTIFIER' | 'UNDECLARED_PARAMETER' | 'INVALID_DOMAIN'
  | 'TOO_MANY_CURVES' | 'INVALID_COLOR' | 'LABEL_TOO_LONG'
  | 'UNSUPPORTED_GRAPH_KIND' | 'UNSUPPORTED_SCHEMA_VERSION'

export interface GraphError {
  code: GraphErrorCode
  message: string
  /** 0-based offset into the expression, for underlining. */
  position?: number
  length?: number
  /** Which curve/parameter the error belongs to, when known. */
  path?: string
}

export interface GraphValidation {
  valid: boolean
  errors: GraphError[]
  /** Canonical S-expression, for display and contract tests. Never persisted. */
  normalized?: string
}
```

The AST itself is internal (`frontend/src/graph/ast.ts`) and deliberately **not**
exported from `types/`: nothing outside the parser may depend on its shape, so the
parser can be replaced without touching the contract.

---

## 7. Python types

`backend/app/graphs/schemas.py` (new), Pydantic v2, mirroring the JSON Schema exactly.

```python
"""Validated graph contracts. The mirror of frontend/src/types/graph.ts.

Nothing here evaluates an expression; evaluation is the client's job because only
the client knows its pixel width. The server's job is to prove a spec is well
formed and safe to store and broadcast.
"""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

GRAPH_SCHEMA_VERSION = 1

CurveColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
ParameterName = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,15}$")]
CurveId = Annotated[str, Field(pattern=r"^cur_[A-Za-z0-9_-]{1,32}$")]


class _Strict(BaseModel):
    # A typo must be a 422, not a silently defaulted field.
    model_config = ConfigDict(extra="forbid")


class GraphInterval(_Strict):
    min: float
    max: float


class GraphParameter(_Strict):
    name: ParameterName
    value: float
    min: float | None = None
    max: float | None = None
    step: float | None = Field(default=None, gt=0)


class GraphCurveStyle(_Strict):
    color: CurveColor
    width: float = Field(ge=1, le=8)
    dash: Literal["solid", "dashed", "dotted"] = "solid"


class GraphCurve(_Strict):
    id: CurveId
    independentVariable: Literal["x", "y"] = "x"
    expression: str = Field(min_length=1, max_length=512)
    label: str | None = Field(default=None, max_length=80)
    visible: bool = True
    style: GraphCurveStyle


class GraphDefinition(_Strict):
    independentVariable: Literal["x"] = "x"
    domain: GraphInterval
    yRange: GraphInterval | None = None
    parameters: list[GraphParameter] = Field(default_factory=list, max_length=8)
    curves: list[GraphCurve] = Field(min_length=1, max_length=6)


class GraphPlacement(_Strict):
    x: float = Field(ge=-1_000_000, le=1_000_000)
    y: float = Field(ge=-1_000_000, le=1_000_000)
    width: float = Field(ge=240, le=4000)
    height: float = Field(ge=180, le=4000)
    zIndex: int = Field(ge=0, le=1000)


class GraphView(_Strict):
    xMin: float
    xMax: float
    yMin: float
    yMax: float
    showAxes: bool = True
    showGrid: bool = True
    showAxisLabels: bool = True
    showLegend: bool = True
    lockAspect: bool = True


class GraphMeta(_Strict):
    createdBy: str = Field(max_length=36)
    createdAt: datetime
    updatedBy: str | None = Field(default=None, max_length=36)
    updatedAt: datetime | None = None
    revision: int = Field(ge=1)


class GraphSpecV1(_Strict):
    id: Annotated[str, Field(pattern=r"^grf_[0-9a-f-]{36}$")]
    schemaVersion: Literal[1] = GRAPH_SCHEMA_VERSION
    kind: Literal["cartesian-function-2d"]
    definition: GraphDefinition
    placement: GraphPlacement
    view: GraphView
    meta: GraphMeta
```

Server-side validation that Pydantic cannot express (expression parsing, domain
ordering, cross-field rules) lives in `app/graphs/validate.py`, called by the same
`validate_graph_spec()` used by the WebSocket handler, the lesson endpoint, and the
`/graphs/validate` route — one code path, three callers.

```python
def validate_graph_spec(spec: GraphSpecV1) -> list[GraphError]:
    """Return every problem, not just the first: the editor underlines all of them."""
```

---

## 8. Expression grammar and evaluation

### 8.1 Token classes

| Token | Pattern | Notes |
| --- | --- | --- |
| number | `[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?` or `\.[0-9]+…` | ASCII only. `2e` is **not** a number (§8.5). |
| identifier | `[a-z][a-z0-9_]{0,15}` | Case-sensitive. `X` is unknown, and the error suggests `x`. |
| operator | `+ - * / ^ ( ) ,` | `,` only exists to produce `WRONG_ARITY`. |
| whitespace | `\s+` | Skipped, never significant. |

Input is normalised before tokenising: a fixed lookalike table maps `−`→`-`, `×`→`*`,
`·`→`*`, `÷`→`/`, `π`→`pi`, `²`→`^2`, `³`→`^3`, NBSP→space. This exists because
teachers paste from Word and from equation editors, and a "unexpected character" on
`2x − 3` is a support ticket, not a safety feature. Anything outside ASCII after
normalisation is rejected with `UNEXPECTED_CHARACTER`.

### 8.2 Grammar (EBNF)

```
expression      := additive
additive        := multiplicative { ("+" | "-") multiplicative }
multiplicative  := unary { ("*" | "/") unary }
unary           := ("+" | "-") unary
                 | power
power           := primary [ "^" unary ]          (* right-associative *)
primary         := NUMBER
                 | "(" expression ")"
                 | call
                 | CONSTANT
                 | variable
                 | parameter
call            := FUNCTION "(" expression ")"
CONSTANT        := "pi" | "e"
variable        := "x"
parameter       := IDENT                          (* must be declared *)
```

Precedence, tightest first: `^` → unary `+/-` → `*` `/` → `+` `-`. Consequences that
must be tested, because they are the ones teachers get wrong:

| Input | Parses as | Value at x=2 |
| --- | --- | --- |
| `-x^2` | `-(x^2)` | −4 |
| `2^-1` | `2^(-1)` | 0.5 |
| `2^3^2` | `2^(3^2)` | 512 |
| `-2^2` | `-(2^2)` | −4 |
| `2/2/2` | `(2/2)/2` | 0.5 (left-associative) |

### 8.3 Functions and arity

Exactly one argument, always parenthesised. `sin x` is `UNKNOWN_IDENTIFIER` on `x`
followed by a call attempt — the message says "write `sin(x)`".

| Function | Domain behaviour | Notes |
| --- | --- | --- |
| `sin`, `cos`, `tan` | all reals; `tan` has poles | radians |
| `asin`, `acos` | `[-1, 1]`, else undefined | |
| `atan` | all reals | |
| `sqrt` | `x ≥ 0`, else undefined | `sqrt(-1)` is a gap, not a crash |
| `abs` | all reals | |
| `ln` | `x > 0` | natural |
| `log` | `x > 0` | **base 10** |
| `exp` | all reals; overflow → gap | |
| `floor`, `ceil` | all reals | included: they are the standard step-function teaching tool, and they cost one line each |

Not included: `cbrt`, `log2`, `sec`/`csc`/`cot`, `sinh`/`cosh`, `gamma`, `mod`. Each
is a trivial later addition to the whitelist, and none is needed for the M7 scope.
`cbrt` is the one that will be requested first, because `(-8)^(1/3)` is undefined
(§8.6) — that limitation is stated in the UI help text rather than papered over.

### 8.4 Case sensitivity, parameters, substitution

- Functions and constants are **lowercase only**. `Sin(x)` → `UNKNOWN_IDENTIFIER`
  with "did you mean `sin`?".
- Identifiers are case-sensitive and lowercase-only by pattern, so `X`, `A`, `PI` are
  all unknown.
- Parameters are `[a-z][a-z0-9_]{0,15}`, at most 8, declared once. Reserved names that
  may never be parameters: `x`, `pi`, `e`, and every function name. Declaring one is
  `RESERVED_IDENTIFIER`, not a silent shadow.
- A parameter used but not declared is `UNDECLARED_PARAMETER` with the parameter's
  position — the editor offers a one-click "add parameter `a`".
- A declared parameter that is unused is **not** an error (it is a control the teacher
  has not attached yet), but the editor dims it.
- Substitution is by name at evaluation time, not by string replacement. `a*x` with
  `a = -3` cannot produce `-3*x` textually, so there is no injection surface and no
  re-parse when a slider moves.

### 8.5 Implicit multiplication

Allowed, and only in these positions:

| Position | Example | Accepted |
| --- | --- | --- |
| number → identifier | `2x` | yes |
| number → `(` | `3(x+1)` | yes |
| number → function | `2sin(x)` | yes |
| `)` → number | `(x+1)2` | yes |
| `)` → identifier | `(x+1)x` | yes |
| `)` → `(` | `(x+1)(x-1)` | yes |
| identifier → `(` where identifier is **not** a function | `x(x+1)` | yes, `x*(x+1)` |
| identifier → identifier | `xy`, `a b` | **no** — `AMBIGUOUS_IMPLICIT_MULTIPLICATION` |
| number → number | `2 3` | no — `UNEXPECTED_TOKEN` |

`xy` is rejected rather than read as `x*y` because it is exactly as likely to be a
typo for `x` or a two-letter parameter name, and a silent `x*y` would plot a wrong
line with no warning. The error text says "write `x*y`".

`1e5` is a number; `2e` is `2 * e` (Euler's number), because the exponent form
requires at least one digit after `e`. This is the only place the two readings
collide, so it is stated in the help text and covered by a test.

### 8.6 Evaluation semantics

Evaluation is a pure function `(ast, bindings, x) -> number | undefined`. "Undefined"
is represented as `None`/`NaN` internally and **never** as an exception per sample —
throwing per sample would make a 2000-sample render an exception storm.

| Case | Result | Reason |
| --- | --- | --- |
| `1/0`, `-1/0` | undefined | IEEE infinity is not a plottable value |
| `0/0` | undefined | NaN |
| `sqrt(-1)` | undefined | out of domain |
| `ln(0)`, `ln(-1)`, `log(0)` | undefined | out of domain |
| `asin(2)` | undefined | out of domain |
| `exp(1000)` | undefined (overflow) | beyond `1e308` |
| `0^0` | `1` | matches `Math.pow` and every CAS; documented |
| `(-8)^(1/3)` | undefined | `Math.pow` returns NaN; use `abs`/piecewise. Documented limitation |
| `2^(1e6)` | undefined (overflow) | bounded by the magnitude cut |
| non-finite intermediate | undefined | propagates as a gap, never as `Infinity` |

**Magnitude cut (a display rule, stated as such).** A sample is dropped when
`|y| > 1e6` or `|y| > 1000 × (view.yMax - view.yMin)`. Without this, `tan(x)` near a
pole draws a near-vertical line across the whole plot that students read as part of
the function. The rule is applied in the sampler (§13.2), not in the evaluator, so the
evaluator stays a faithful implementation of the mathematics and the *drawing* is what
is bounded.

**Pole-straddle rule (added after M7.2 — the magnitude cut alone is not sufficient).**
The M7.2 prototype proved this empirically: with an even sample count `x = 0` is never
sampled exactly, so `1/x` yields `-96` then `+96`, both well inside the magnitude cut, and
the curve is drawn as one polyline straight through the asymptote. `tan(x)` behaves the
same way, because the sample adjacent to a pole is ~96, not infinity.

A sample is therefore also a break boundary when it and its predecessor straddle a pole:

```
sign(y[i]) != sign(y[i-1])
  and |y[i] - y[i-1]| > 0.5 * viewHeight
  and min(|y[i]|, |y[i-1]|) > 0.25 * viewHeight
```

The sign flip is what separates a pole from a merely steep function: `x^5` jumps just as
far but monotonically, so it is never cut; `floor(x)` steps by 1 and is not cut (a
vertical connector at a step is the conventional drawing); `1/x` and `tan(x)` break
exactly at the pole. Measured after the fix: `1/x` → 2 runs, `tan(x)` → 7 runs on
`[-10, 10]`.

Consequence: "discontinuity → gap" (§9.4) is a *two-part* rule, and a renderer that only
drops non-finite samples draws false verticals. This is the clearest reason the sampler
must not be delegated to a graphing library (ADR-007).

### 8.7 What is never done

- No `eval`, no `new Function`, no `Function()`, no template-generated source, no
  `import`, no `exec`, no `sympify` of raw input, no `ast.literal_eval` on user text.
- No string substitution of parameter values into the expression text.
- No compilation to JavaScript. The AST is walked.
- No unbounded recursion: depth is capped at 32 *during parsing*, before evaluation,
  and the Python parser is written iteratively for the parenthesised-depth check so a
  hostile `((((…))))` cannot exhaust the C stack before the cap is applied.

The CSP already forbids `eval` in production (G7). The parser is the primary control;
the CSP is the second.

---

## 9. Numeric and resource limits

Defaults below are chosen from the workload, then made configurable. Every one is
enforced server-side; the client enforces the same numbers so the UI fails fast
instead of round-tripping a rejection.

### 9.1 Table

| # | Limit | Default | Env var | Reasoning |
| --- | --- | --- | --- | --- |
| L1 | Graph objects per lesson | 20 | `GRAPH_MAX_PER_LESSON` | A lesson with 20 plots is already crowded; the board's own element budget (5000) is not the binding constraint, the *teacher* is. |
| L2 | Curves per graph | 6 | `GRAPH_MAX_CURVES` | Comparison teaching rarely exceeds 4; 6 leaves headroom. Cost is linear in curves. |
| L3 | Expression length | 512 chars | `GRAPH_MAX_EXPRESSION_CHARS` | A hand-typed expression over 512 characters is generated, not taught. |
| L4 | AST nodes | 256 | `GRAPH_MAX_AST_NODES` | 256 nodes ≈ 2× the longest realistic expression; keeps parse and eval trivially bounded. |
| L5 | AST depth | 32 | `GRAPH_MAX_AST_DEPTH` | Far deeper than any teaching expression; blocks `((((…))))` bombs. |
| L6 | Parameters per graph | 8 | `GRAPH_MAX_PARAMETERS` | 8 sliders is already unusable in a 480 px card. |
| L7 | Domain magnitude | \|bound\| ≤ 1e6 | `GRAPH_MAX_ABS_DOMAIN` | Beyond 1e6 the float grid is coarser than a pixel and the plot is meaningless. |
| L8 | Domain width | 1e-6 … 2e6 | `GRAPH_MIN_DOMAIN_WIDTH`, `GRAPH_MAX_DOMAIN_WIDTH` | Guards `min == max` (divide by zero in sampling) and absurd spans. |
| L9 | Samples per curve | 2000 | `GRAPH_MAX_SAMPLES` | See §9.2. |
| L10 | Samples per graph (all curves) | 8000 | `GRAPH_MAX_TOTAL_SAMPLES` | Bounds the worst case at 6 × 1333, not 6 × 2000. |
| L11 | Render budget | soft 50 ms, hard abort 250 ms | `GRAPH_RENDER_BUDGET_MS` | 50 ms keeps 60 fps; 250 ms is the point at which a teacher believes the app hung. |
| L12 | Graph event payload | 16 KB | `GRAPH_EVENT_MAX_BYTES` | A 6-curve spec measures ≈ 2.4 KB; 16 KB is ~6× headroom, and still far below the 2 MB frame budget. |
| L13 | Graph updates per second | 10 sustained, 20 burst | `GRAPH_UPDATE_RATE_PER_SECOND`, `GRAPH_UPDATE_BURST` | A slider drag emits at most ~10 updates/s after client throttling; the server budget matches so a fast client is not punished. |
| L14 | View bounds | \|bound\| ≤ 1e6, width 1e-9 … 2e6 | — | Same rationale as L7/L8; a view is clamped, never rejected (see below). |
| L15 | Parameter value | \|value\| ≤ 1e6 | `GRAPH_MAX_PARAM_MAGNITUDE` | `a = 1e300` makes every sample overflow; refuse it at the source. |
| L16 | Numeric literal | \|literal\| ≤ 1e12 | — | `1e999` is `NUMBER_OUT_OF_RANGE`, not `Infinity`. |
| L17 | Label length | 80 chars | — | Fits one line in a 480 px legend. |

### 9.2 Why 2000 samples, and why it is not the real cost driver

A 480 px card at 2× device pixel ratio is 960 device pixels. Nyquist says ~2 samples
per pixel for a smooth curve, so ~1920 samples is the point of diminishing returns;
2000 is that number rounded up. Below ~256 samples `sin(x)` visibly aliases.

The real cost driver is not sample count, it is **node count × samples**: a 256-node
expression evaluated at 2000 samples is 512 000 operations, which measures in single
milliseconds on any device this app targets. The pathological case is not a long
expression but many curves at high sample counts, which is why L10 caps the *total*
rather than only the per-curve number.

Sampling therefore runs **synchronously on the main thread in v1**. A Web Worker is
not justified by the arithmetic; it would be justified by a future feature (implicit
plots, marching squares) and the sampler interface is written so it can move without
touching the adapter (§13.2).

### 9.3 Configurability and its trade-off

Limits are read once at import from the environment, like `core/limits.py`. Making
them env-configurable is right for deployment (a weaker classroom Chromebook may need
L9 lowered) and wrong as a *product* knob: a teacher must never be able to raise them,
because that is a DoS lever. They are server-side deployment settings only, and the
client mirrors the defaults. If a deployment lowers L9, the client's own cap is
advisory and the server's is authoritative — a client that samples 2000 points when
the server allows 800 is not a security problem, only a fidelity one, so no
negotiation handshake is needed.

### 9.4 Error and degradation behaviour

| Situation | Behaviour |
| --- | --- |
| `NaN` / `±Infinity` sample | Gap in the path. No error shown. |
| Division by zero | Gap. If the whole curve is gaps, the legend entry shows "undefined on this domain". |
| Discontinuity | Gap; adjacent samples are not joined (§8.6). |
| Out-of-domain sample | Gap. |
| Very large value | Dropped by the magnitude cut; if every sample is dropped, the card shows "no visible points in this window" rather than an empty axis. |
| Invalid expression | Rejected at save time (`INVALID_GRAPH`), so it can never be *rendered* by a student. The editor shows the error inline. |
| Slow/complex expression | Sampler checks elapsed time every 256 samples; on exceeding the soft budget it drops to a coarser grid and re-renders once; on exceeding the hard budget it aborts and shows "this graph is too complex to draw — simplify the expression". The browser is never frozen for more than the hard budget. |
| 7th curve attempted | Refused client-side with the L2 message; server refuses too. |

---

## 10. WebSocket contract

### 10.1 New event types

Four client→server events, three server→room events, one server→client response. They
follow the existing envelope exactly (`type`, `roomId`, `senderId`, `payload`) and the
existing "reject the frame, keep the socket" policy.

| Direction | Event | Purpose |
| --- | --- | --- |
| C→S | `GRAPH_CREATED` | Create one graph |
| C→S | `GRAPH_UPDATED` | Replace one graph, guarded by `baseRevision` |
| C→S | `GRAPH_DELETED` | Delete one graph, guarded by `baseRevision` |
| C→S | `GRAPH_VIEW_PUSH` | Owner publishes the shared viewport (optional, §16 D3) |
| S→Room | `GRAPH_CREATED` | Echo of the authoritative spec |
| S→Room | `GRAPH_UPDATED` | Echo of the authoritative spec at the new revision |
| S→Room | `GRAPH_DELETED` | `{ graphId, revision }` |
| S→Room | `GRAPH_VIEW_CHANGED` | Only when a view push happens |
| S→Client | `ERROR` | Existing event, new codes |

`BOARD_SNAPSHOT` gains one field: `graphs: GraphSpecV1[]`, plus `graphRevision: number`
(a monotonic counter for the collection, distinct from per-graph revisions).

### 10.2 Envelope

```json
{
  "type": "GRAPH_UPDATED",
  "roomId": "MATH-401",
  "senderId": "usr_2b9e...",
  "payload": {
    "graph": { "...": "the full GraphSpecV1, see §5" },
    "baseRevision": 3
  }
}
```

A **full spec replace**, not a patch. Reasons: (a) a patch language is a second
contract to version and test; (b) at ≤ 2.4 KB per spec the bandwidth argument for
patching is void; (c) a partial update cannot be validated as a whole, so a patch
could leave the room holding an invalid combination (e.g. `parameters` emptied while
`curves` still reference `a`).

`baseRevision` is outside the spec because it describes the *write*, not the graph.
The server overwrites `meta.revision`, `meta.updatedBy`, `meta.updatedAt` — a client
cannot set its own revision.

### 10.3 Rules

| Concern | Rule |
| --- | --- |
| **Event version** | `schemaVersion` inside the spec is the version. There is no separate event version: an event carries a spec, and the spec is versioned. |
| **Graph id** | Client-minted `grf_<uuidv4>`. The server rejects a duplicate id on create with `GRAPH_EXISTS` rather than overwriting, so a retried frame cannot resurrect a deleted graph's content. |
| **Sender identity** | `senderId` in the envelope is ignored; identity comes from the authenticated socket, exactly as `CURSOR_MOVE` does. `meta.createdBy`/`updatedBy` are server-set from that identity. |
| **Room id** | Taken from the socket's room, never the payload. A frame naming another room is not a thing this handler can do. |
| **Permission** | `can_member_write()` required for create/update/delete. `GRAPH_VIEW_PUSH` additionally requires room ownership. Read-only students may not mutate; they receive every broadcast. |
| **Laser** | Laser is a client-side pointer overlay with no graph code path. A test asserts a laser session emits zero `GRAPH_*` frames (§14). |
| **Validation** | Frame ≤ 16 KB → rate limit → JSON → `type` → membership → `can_write` → `validate_graph_spec()` → aggregate room budget → mutate → broadcast. Any failure is an `ERROR` and **no mutation**. |
| **Ordering** | Per-connection order is preserved by the transport. Cross-client order is resolved by revision, not by arrival time. |
| **Duplicate frames** | A frame whose `baseRevision` equals the stored revision *and* whose spec is byte-identical is a no-op (no broadcast, no revision bump). This makes a retry idempotent. |
| **Out of order** | `baseRevision < stored.revision` → `STALE_GRAPH` with the current spec attached, so the client can rebase without a round trip. |
| **Conflict** | There is no merge. Last write wins *only* if it declared the correct base. This is the same policy M6 chose for lessons, for the same reason: merging two graph definitions is not a well-defined operation. |
| **Snapshot** | `BOARD_SNAPSHOT.payload.graphs` carries the full collection. On reconnect the client replaces its collection if `graphRevision` advanced; it never merges. |
| **Restart** | In-memory graph state is lost with the process, exactly like board and equations. The durable copy is the lesson (§11), and the client restores from it with the existing M6 restore flow. `graphRevision` resets with the epoch. |
| **Delete race** | `GRAPH_UPDATED` for a deleted id → `GRAPH_NOT_FOUND`. The client drops its local copy and stops retrying. |

### 10.4 New error codes

| Code | HTTP equivalent | Meaning |
| --- | --- | --- |
| `INVALID_GRAPH` | 422 | Spec or expression failed validation. Payload carries `errors[]` from §6. |
| `STALE_GRAPH` | 409 | `baseRevision` did not match. Payload carries `{ graphId, currentRevision, graph }`. |
| `GRAPH_NOT_FOUND` | 404 | Update/delete for an unknown id. |
| `GRAPH_EXISTS` | 409 | Create with an id already in the room. |
| `GRAPH_LIMIT_EXCEEDED` | 413 | L1/L2/L12 exceeded. |
| `UNSUPPORTED_GRAPH_KIND` | 422 | A kind or schemaVersion this build cannot validate (§11.4). |

### 10.5 Rate limiting

Reuses `limits.limiter` with a per-user, per-room key
`wsgraph:{room_id}:{user_id}`, capacity 20, refill 10/s (L13). Separate from the
general frame limiter so a slider drag cannot exhaust the budget for `BOARD_UPDATE`.
Client-side, the editor throttles slider-driven updates to one per animation frame and
never sends more than 10/s.

---

## 11. Persistence and lesson integration

### 11.1 Storage

**Reuse `lessons.graphs_json`.** It exists, it is copied on duplicate, and it is
already `Text` holding a JSON array. No migration is required, and this is exactly the
"graph schema is ready to be added without redesigning persistence" the Phase 4 exit
gate promised.

Rejected alternative: a `graphs` table with one row per graph. It would give
per-graph SQL updates, which we do not need — the lesson is saved as a whole by a
single writer, and the existing `revision` guard already serialises writes. A table
would add a migration, a cascade, a second round-trip, and a second source of truth
for ordering.

### 11.2 Schema version: bump to 2, accept 1

`CURRENT_LESSON_SCHEMA_VERSION` goes from 1 to 2. `validate_payload()` accepts `{1, 2}`.

| Incoming `schema_version` | `graphs` field | Behaviour |
| --- | --- | --- |
| 1 | absent or `[]` | **Preserve the stored `graphs_json`.** A v1 client (an older open tab, a cached bundle) must not wipe graphs it cannot see. |
| 1 | non-empty | 422 — a v1 client cannot have produced one, so this is a malformed request. |
| 2 | present | Validate and replace. |
| 2 | absent | Treat as `[]` and replace — an explicit v2 client saying "no graphs" is believed. |
| other | any | 422, as today. |

Without the "preserve on v1" rule, a teacher with two tabs open would lose their
graphs on the next autosave from the stale tab. That is the exact class of silent data
loss M6 spent a milestone eliminating, so it is worth the extra branch and a test.

### 11.3 API changes

| Location | Change |
| --- | --- |
| `LessonSaveRequest` | `graphs: list[GraphSpecV1] = []` (max L1, each validated, total bytes counted into the existing 4 MB payload budget) |
| `LessonResponse` | `graphs: list[dict]` |
| `to_response()` | `"graphs": _json_list(lesson.graphs_json)` |
| `save_lesson()` | dump graphs into `graphs_json`; v1-preserve rule from §11.2 |
| `duplicate_lesson()` | already copies the column — no change, but add a test |
| `GET /rooms/{id}/lesson` | returns graphs; unknown kinds pass through untouched |
| `POST /graphs/validate` | **new**, mirrors `/equations/validate`: `{expression, parameters}` → `GraphValidation`. Authenticated, rate-limited (`GRAPH_VALIDATE_ATTEMPTS`, 60/min), no room needed. |

No other REST endpoint is added. Graphs are not individually addressable over HTTP:
the lesson is the unit of durable state, and the socket is the unit of live change.
A per-graph `GET`/`PUT` would create a third write path with its own revision rules to
reconcile against the lesson revision.

### 11.4 Forward compatibility with 3D (the requirement that shapes the rest)

Three rules, in order of importance:

1. **`kind` is a discriminated union from day one.** `cartesian-function-2d` is the
   only member in v1. A future `surface-3d` adds a member with its own `definition`
   shape; nothing in `placement`, `view` (plus a camera), `meta`, storage, transport,
   or export needs to change.
2. **Unknown kinds are preserved, never introduced.** On save, the server checks each
   incoming spec: known `kind` → strict validation; unknown `kind` → accepted **only
   if** a spec with that id exists in the stored lesson and the incoming JSON is
   canonically identical to it. Otherwise `UNSUPPORTED_GRAPH_KIND`. So an old client
   can carry a 3D graph through a save untouched, but cannot fabricate one.
3. **A graph's own `schemaVersion` is authoritative for the graph.** The lesson's
   `schema_version` covers the envelope (board/equations/graphs/notes). A future graph
   v2 can ship inside a lesson v2 without a second envelope bump, because each graph
   carries its own version.

That is what "extended later for 3D without redesigning the entire persistence
architecture" means concretely: no new column, no new endpoint, no new event family —
one new union member and one new renderer adapter.

### 11.5 Round-trip matrix

| Path | Must hold | Test |
| --- | --- | --- |
| API save → load | Spec byte-identical (JSON key order irrelevant, values identical) | `test_lesson_graphs.py` |
| Autosave | A slider drag produces one save, not ten | `lessonAutosave` reducer test |
| Lesson reopen | Graph card reappears at the same board position and view | E2E |
| Backend restart | Reopen restores graphs from the lesson (in-memory state is gone) | `test_lesson_restart.py` extension |
| Duplicate | Copy has its own graph ids? **No** — ids are copied verbatim, because they are scoped to the lesson. A test asserts the copy's graphs are equal and the original is untouched. | `test_lesson_duplicate.py` extension |
| PDF export | Graph drawn from the spec, at its placement, vector-derived | `exportGraph.test.ts` |
| v1 client save | Graphs preserved (§11.2) | `test_lesson_schema_versions.py` |
| Unknown kind | Round-trips byte-identically; cannot be introduced | `test_lesson_graphs.py` |

**Nothing rendered is persisted.** No SVG, no PNG, no sample array, no AST. If a future
reader wants pixels, it re-renders from the spec — which is why the export in §13.4
re-derives the SVG rather than caching one.

---

## 12. Renderer independence: the adapter

### 12.1 The split

```
GraphSpec ──► sampler (ours) ──► SampleSeries[] ──► adapter (library) ──► pixels
                    │                                     │
                    └── library-independent math           └── the only library code
```

Sampling is **ours**, not the library's. This is the single most important decision in
this section. If the library samples, then (a) `1/x` and `tan(x)` discontinuity
handling becomes library-specific behaviour we do not control, (b) the "break on
non-finite / magnitude cut" rule cannot be tested without a DOM, and (c) switching
libraries changes what the mathematics looks like. Sampling ourselves means the
library receives plain polylines and can only draw them wrong in ways we can see.

Consequence: the adapter cannot be handed an expression. It is handed numbers.

### 12.2 Interfaces

`frontend/src/graph/adapter.ts` (new):

```ts
export interface SamplePoint { x: number; y: number }

/** One contiguous drawable run. A gap in `series` is a discontinuity, not a zero. */
export interface SampleSeries {
  curveId: string
  points: SamplePoint[]
  /** True when the sampler had to drop samples (discontinuity or out-of-range). */
  hasGaps: boolean
}

export interface SampledGraph {
  series: SampleSeries[]
  /** Samples actually produced, for the budget report. */
  sampleCount: number
  /** Curves that produced no drawable point at all. */
  emptyCurveIds: string[]
  truncated: boolean
}

export interface RenderOptions {
  /** CSS pixels of the plot area, used to pick the sample count. */
  widthPx: number
  heightPx: number
  /** Device pixel ratio, for crisp strokes. Never affects the mathematics. */
  pixelRatio: number
  /** 0–1; lets the adapter dim non-focused graphs without touching the spec. */
  emphasis: number
}

export interface RendererCapabilities {
  /** Can produce a standalone SVG from a spec + view, for PDF export. */
  vectorExport: boolean
  /** Can report pointer→data coordinate mapping (needed for future tracing). */
  hitTesting: boolean
}

export interface GraphRendererAdapter {
  readonly name: string
  readonly version: string
  readonly capabilities: RendererCapabilities

  /** Attach to a host element. Called once per mount. */
  mount(host: HTMLElement, options: RenderOptions): Promise<void>

  /**
   * Draw a *sampled* graph. Never receives an expression or an AST, so the
   * library cannot re-sample and cannot disagree with our discontinuity rules.
   */
  draw(sampled: SampledGraph, spec: GraphSpecV1, options: RenderOptions): void

  /** Apply a view without re-sampling (pan/zoom of existing series). */
  setView(view: GraphView): void

  /** Emitted when the user pans/zooms inside the card. Local by default. */
  onViewChange(handler: (view: GraphView) => void): () => void

  /** Standalone SVG of the current spec+view, for export. */
  exportSvg(spec: GraphSpecV1, sampled: SampledGraph, options: RenderOptions): string | null

  destroy(): void
}
```

### 12.3 Library decision gate — resolved in M7.2

ADR-005 named JSXGraph as the 2D candidate and required a spike before adoption. The gate
was run as M7.2 against this criteria table; the result is `docs/adr/007-graph-renderer.md`.

| Criterion | Threshold | JSXGraph 1.14.3 | Native SVG |
| --- | --- | --- | --- |
| License | Permissive; MIT preferred | pass (MIT electable) | n/a |
| Bundle | ≤ 250 KB gzip incremental | **fail: 258 KB** | pass (0) |
| Vector export | Standalone SVG, not a DOM snapshot | **fail: snapshot, no `viewBox`** | pass |
| Polyline gaps | Break drawn as a break | pass | pass |
| Accessibility | Text labels; focusable | partial (42 tab stops) | ours to build |
| Pin/version | Exact version recorded | 1.14.3 | n/a |

**Decision: native SVG adapter.** The gate did its job — it is the reason a 258 KB
dependency was not adopted on the roadmap's recommendation alone. The adapter boundary
keeps the decision reversible; ADR-007 lists the conditions that would reopen it.

The contract does not care which one wins, which is the point.

---

## 13. Security and authorization

### 13.1 Threat table

| Threat | Control | Layer |
| --- | --- | --- |
| Code execution via expression (`x; alert(1)`, `__proto__`, `constructor`) | Tokeniser accepts only `[0-9a-z+\-*/^().,\s]` after normalisation; no identifier can be `__proto__` (pattern requires a lowercase letter first, and `_` is not a leading char); no eval anywhere | Parser + CSP |
| Prototype pollution via spec keys | `additionalProperties: false` / `extra="forbid"`; object keys are never used as lookup keys into a prototype | Schema |
| XSS via `label` | Labels are plain text, rendered with `textContent`; max 80 chars; no HTML, no KaTeX, no markdown in v1 | Renderer |
| CSS injection via `color` | `^#[0-9a-fA-F]{6}$` only; never interpolated into a `style` attribute as a raw string | Schema |
| Resource exhaustion (CPU) | L3–L10 caps + L11 abort; sampling time-checked every 256 samples | Sampler |
| Resource exhaustion (memory) | L1, L12, and the existing 4 MB lesson / 4 MB room budgets | Server |
| Broadcast amplification | L13 rate limit on a dedicated bucket; `exclude_websocket` on echo | Server |
| Privilege escalation (student edits graphs) | `can_member_write()` re-read from the DB on **every** frame, as equations already do | Server |
| Laser used as a mutation vector | Laser has no graph code path; asserted by test | Client + test |
| Cross-room injection | Room comes from the socket, never the payload | Server |
| Unvalidated spec from a modified client | Server parses independently; a client cannot skip validation | Server |
| Stored XSS through a lesson opened later | The lesson is read by the owner only, and the spec is re-validated on read for known kinds | Server |

### 13.2 Authorization matrix

| Actor | Create/update/delete | View | View push | Save lesson |
| --- | --- | --- | --- | --- |
| Room owner (educator) | yes | yes | yes | yes |
| Admitted student, `can_write = true` | yes | yes | no | no |
| Admitted student, `can_write = false` | no (`FORBIDDEN_WRITE`) | yes | no | no |
| Waiting-room socket | no (`WAITING_ADMISSION`) | no | no | no |
| Removed / denied member | no (socket closed) | no | no | no |
| Any authenticated non-member | no | no | no | no |

"Graph editing follows `can_write`" is the same rule equations already use, so there
is one permission concept for board content rather than two. A student granted write
access can build a graph — which is the intended classroom behaviour ("come up and
plot it").

### 13.3 Logging

Rejections log code, event type, measured size, and identifiers — never the payload,
matching `_reject_event()` today. A graph expression is student work and must not be
written to logs.

---

## 14. Testing strategy

### 14.1 The shared expression corpus (the keystone)

One file, `backend/tests/fixtures/expression-corpus.json`, read by **both** suites:

```json
[
  { "expr": "2x + 3",      "expect": "accept", "sexpr": "(+ (* 2 x) 3)" },
  { "expr": "2*x + 3",     "expect": "accept", "sexpr": "(+ (* 2 x) 3)" },
  { "expr": "-x^2",        "expect": "accept", "sexpr": "(- (^ x 2))" },
  { "expr": "2^3^2",       "expect": "accept", "sexpr": "(^ 2 (^ 3 2))" },
  { "expr": "sin(x",       "expect": "reject", "code": "UNBALANCED_PARENTHESIS" },
  { "expr": "x y",         "expect": "reject", "code": "AMBIGUOUS_IMPLICIT_MULTIPLICATION" },
  { "expr": "x;alert(1)",  "expect": "reject", "code": "UNEXPECTED_CHARACTER" },
  { "expr": "1e999",       "expect": "reject", "code": "NUMBER_OUT_OF_RANGE" }
]
```

Both implementations must produce the **same canonical S-expression** for every
accepted input and the **same code** for every rejected one. This is what prevents the
classic failure where the client accepts an expression the server then refuses (or
worse, the two disagree about precedence and plot different functions).

Target ~120 entries, weighted toward the things that break: precedence, implicit
multiplication boundaries, lookalike normalisation, and the injection corpus.

### 14.2 Layers

| Layer | What | Where |
| --- | --- | --- |
| Unit (parser) | Corpus both sides; depth/node/length caps; normalisation table | `test_graph_expressions.py`, `graph/parser.test.ts` |
| Unit (evaluator) | Domain table §8.6; `0^0`; `(-8)^(1/3)`; overflow | `graph/evaluate.test.ts` |
| Unit (sampler) | Gap insertion on `1/x`, `tan(x)`; magnitude cut; budget abort; determinism | `graph/sampler.test.ts` |
| Unit (spec) | Every rejection in §6/§9 has a test; unknown-kind preservation | `test_graph_specs.py`, `graph/spec.test.ts` |
| Contract | Same corpus, same results, in CI for both languages | both |
| API | `PUT`/`GET` round-trip; 422/413 paths; v1-preserves-graphs; duplicate | `test_lesson_graphs.py` |
| WebSocket | create/update/delete happy path; `FORBIDDEN_WRITE`; `STALE_GRAPH`; `GRAPH_EXISTS`; `GRAPH_NOT_FOUND`; idempotent repeat; snapshot contains graphs; 16 KB cap; rate limit | `test_graph_events.py` |
| Isolation | Laser emits no `GRAPH_*`; waiting socket gets `WAITING_ADMISSION` | `test_graph_permissions.py` |
| Frontend component | Editor shows the right inline error; read-only student has no controls; unsupported-kind placeholder | `GraphEditor.test.ts`, `GraphPanel.test.ts` |
| Adapter | A `FakeAdapter` asserts the interface contract; the real adapter is tested once in a browser | `adapter.test.ts` |
| Export | Graph appears in the PDF at the right position; a graph with no visible points is reported, not silently blank | `exportGraph.test.ts` |
| E2E (browser) | Teacher creates `y = 2x + 3`, student sees it, slider moves, save, reload, restart, export | manual + CDP, as M6 did |
| Performance | 6 curves × 2000 samples measured and reported, with the hard budget asserted | `graph/perf.test.ts` |

### 14.3 Non-negotiable acceptance checks

1. `1/x` and `tan(x)` render as separate branches — verified by inspecting the SVG
   path data (`M` commands count), not by eyeballing a screenshot.
2. A 256-node expression at 2000 samples completes inside the soft budget on the CI
   machine, and the measured number is recorded in the docs.
3. Killing the backend mid-edit and reopening the lesson restores the graph from the
   lesson, not from memory.
4. A v1 client's save does not delete graphs.
5. No frame containing `eval`, `Function`, `constructor`, `__proto__`, or a `;` is ever
   accepted — asserted against the corpus.

---

## 15. Implementation batches and likely files

Each batch is independently shippable and leaves the suites green. No batch begins
before the previous one's exit check passes.

### M7.2 — Renderer evaluation (complete)

*Exit:* a measured comparison and a recorded decision. **Done** — see
`docs/m7-2-graph-renderer-evaluation.md` and `docs/adr/007-graph-renderer.md`. Outcome: a
native SVG adapter, no third-party graphing dependency. This batch also produced the
pole-straddle correction to §8.6.

```
prototypes/graph-renderer-eval/     # isolated prototype, local only (not committed)
docs/m7-2-graph-renderer-evaluation.md
docs/adr/007-graph-renderer.md
screenshots from the prototype      # local only (not committed)
```

### M7.3 — Expression core (no UI, no transport)

*Exit:* the corpus passes identically in Python and TypeScript.

```
backend/app/graphs/__init__.py
backend/app/graphs/grammar.py        # token table, normalisation, whitelist
backend/app/graphs/parser.py         # iterative depth check, AST, S-expression
backend/app/graphs/limits.py         # L3–L6, L16
backend/tests/test_graph_expressions.py
backend/tests/fixtures/expression-corpus.json
frontend/src/graph/tokenizer.ts
frontend/src/graph/parser.ts
frontend/src/graph/ast.ts
frontend/src/graph/normalize.ts
frontend/src/graph/errors.ts
frontend/src/graph/parser.test.ts
frontend/src/graph/corpus.test.ts
```

### M7.4 — Spec schema, types, validation endpoint

*Exit:* every §6/§9 rejection has a test; `/graphs/validate` works.

```
backend/app/graphs/schemas.py
backend/app/graphs/validate.py
backend/app/graphs/router.py         # POST /graphs/validate
backend/app/main.py                  # include router
backend/app/core/limits.py           # L1–L17 constants
backend/tests/test_graph_specs.py
backend/tests/test_graph_validate_api.py
frontend/src/types/graph.ts
frontend/src/graph/spec.ts           # parse/normalize/validate a whole spec
frontend/src/services/graphs.ts      # POST /graphs/validate
frontend/src/graph/spec.test.ts
```

### M7.5 — Persistence

*Exit:* graphs round-trip through save/load, duplicate, restart; v1 clients preserve.

```
backend/app/lessons/schemas.py       # graphs field, version 2, accepted set
backend/app/lessons/service.py       # dump/read graphs, v1-preserve, payload bytes
backend/app/lessons/router.py        # response shape
backend/tests/test_lesson_graphs.py
backend/tests/test_lesson_schema_versions.py
backend/tests/test_lesson_restart.py # extend
backend/tests/test_lesson_duplicate.py # extend
frontend/src/types/lesson.ts
frontend/src/services/lessons.ts     # send graphs, schema_version 2
frontend/src/store/lessonPersistence.ts
frontend/src/store/useLessonSync.ts  # onRestoreGraphs
frontend/src/store/lessonPersistence.test.ts
docs/lessons.md
```

### M7.6 — WebSocket transport

*Exit:* the event contract in §10 passes; laser isolation asserted.

```
backend/app/websocket/manager.py     # _graphs, _graph_revisions, snapshot, budget
backend/app/websocket/router.py      # 4 handlers, SUPPORTED_CLIENT_EVENTS, errors
backend/tests/test_graph_events.py
backend/tests/test_graph_permissions.py
frontend/src/services/websocket.ts   # event types + senders
frontend/src/store/classroomStore.ts
frontend/src/store/graphs.ts         # reducer: apply/merge/revision rules
frontend/src/store/graphs.test.ts
docs/websocket-events.md
```

### M7.7 — Sampler, native adapter, teacher UI

*Exit:* a teacher can create, edit, drag and resize a graph; the ADR is written.

```
frontend/src/graph/sampler.ts
frontend/src/graph/sampler.test.ts
frontend/src/graph/adapter.ts
frontend/src/graph/adapters/jsxgraph.ts   (or nativeSvg.ts, per the spike)
frontend/src/components/Graph/GraphPanel.tsx
frontend/src/components/Graph/GraphCanvas.tsx
frontend/src/components/Graph/GraphEditor.tsx
frontend/src/components/Graph/GraphLegend.tsx
frontend/src/components/Whiteboard/BoardToolbar.tsx  # "Add graph"
frontend/src/pages/ClassroomPage.tsx                 # mount the layer
frontend/src/components/Graph/*.test.ts
docs/adr/007-graph-renderer.md
docs/graphs.md
```

### M7.8 — Student read-only view, view push, laser isolation

*Exit:* a student sees the teacher's graph, cannot edit it, and a laser pass changes
nothing.

```
frontend/src/components/Graph/GraphPanel.tsx   # readOnly branch
frontend/src/store/graphs.ts                   # permission gate
frontend/src/components/Graph/GraphPanel.test.ts
```

### M7.9 — PDF export, performance, closure

*Exit:* a graph appears in an exported PDF at its board position; the performance
numbers are recorded.

```
frontend/src/services/exportLesson.ts      # graph bounds + compositing
frontend/src/services/graphRaster.ts       # SVG → data URL → canvas (reuses equationRaster)
frontend/src/services/exportGraph.test.ts
frontend/src/services/exportLayout.test.ts # bounds include graphs
docs/graphs.md                             # limits table, measured numbers
README.md                                  # feature matrix row
```

---

## 16. Decisions that need your approval

| # | Decision | Recommendation | Why it needs you |
| --- | --- | --- | --- |
| **D1** | M7 ships **2D only**; 3D is M8. | Approve as written. | Scope. The roadmap's Phase 6 includes 3D; splitting it is a schedule decision, not a technical one. |
| **D2** | `domain` (sampling) is separate from `view` (visible window). Panning past the domain **ends the curve** and the UI offers "extend domain". | Keep them separate. | This is user-visible behaviour. The alternative (pan silently re-samples) makes "zoom" change the mathematics. |
| **D3** | Viewport is **per-user local**; the teacher can explicitly push a view (`GRAPH_VIEW_PUSH`). | Per-user local + explicit push. | Product decision: do students follow the teacher's zoom automatically? Auto-follow is often infuriating when a student is examining a detail. |
| **D4** | Lesson `schema_version` 1 → **2**, with "v1 save preserves graphs". | Bump, with the preservation rule. | A contract change; it also affects any cached client bundle during a deploy. |
| **D5** | Trigonometry is in **radians**; no degrees toggle in v1. | Radians. | Classroom convention varies by country and by level. If your teachers work in degrees, this must change now, not later. |
| **D6** | Implicit multiplication is accepted (`2x`, `3(x+1)`, `x(x+1)`) but **`xy` is rejected**. | As specified. | It is the one place where friendliness and predictability genuinely trade off. |
| **D7** | Graphs are **board-anchored floating cards** (board coordinates, like equations), not a workspace panel. `WorkspacePanelMode = 'graph3d'` would be removed. | Board-anchored cards. | G5 shows a panel was once intended. Cards compose with PDF export bounds and the existing equation layer; a panel does not. |
| **D8** | ~~Adding a graphing dependency (JSXGraph or equivalent) is gated on the M7.6 spike.~~ **Resolved in M7.2:** no graphing dependency; native SVG adapter. | Decided by measurement (§12.3, ADR-007). | Only if you disagree with the evidence: shipping JSXGraph costs +258 KB gzip, 6× the draw time, and a snapshot export that rasterised blank after a resize. |
| **D9** | Limits L1–L13 as tabulated. | Approve defaults. | They define what a teacher will hit. 20 graphs and 6 curves are judgement calls. |
| **D10** | Graph editing follows `can_write`, so a write-enabled student can build a graph. | Approve. | Classroom policy, not a technical constraint. |

---

## 17. Known limitations this design accepts

1. **No merge.** Two teachers editing the same graph: the second gets `STALE_GRAPH`
   and must reload or overwrite. Same policy as lessons.
2. **`(-8)^(1/3)` is undefined.** No `cbrt`. Documented in the UI help.
3. **`tan(x)` near a pole** is bounded by a magnitude cut, so the branch looks
   slightly truncated rather than infinite. Deliberate.
4. **Sampling is uniform + one refinement pass**, so a function with structure
   narrower than one pixel can be missed. Adaptive subdivision is a later refinement.
5. **Graph cards do not interleave with Excalidraw elements.** They live in a DOM
   overlay above the canvas (like equations), so z-order is between graphs, not
   between a graph and a drawn arrow.
6. **No tracing, intersection, or table view** in M7. The spec supports them later
   without change.
7. **Single-process state**, like the rest of the app: `graphRevision` and per-graph
   revisions reset on restart, and multi-worker deployment would partition rooms.

## M8.S6 additive curve orientation

The current canonical schema permits the optional curve-level `independentVariable` (`"x"` or `"y"`, default `"x"`). The original graph-level `definition.independentVariable` remains the literal `"x"` for schema compatibility. Canonical serializers omit the default curve-level value, retaining the legacy representation. Explicit `"y"` is stored and broadcast through the existing graph revision protocol. `restriction` and `domain` are independent-variable intervals; `view` and annotations use actual Cartesian coordinates. For current validation, authoring, mathematical tools and compatibility limitations see [graphs.md](graphs.md#function-orientation-m8s6).
