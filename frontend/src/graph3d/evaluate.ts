/**
 * 3D geometry — expressions in, positions and indices out. No renderer.
 *
 * This file is the whole point of the M8.1 boundary: a `scene-3d` stores
 * expressions, this module turns them into triangles and polylines, and the
 * renderer draws what it is given. Nothing here imports Three.js, MathBox or any
 * DOM API, so it runs in a test, in a worker, and on a machine with no GPU.
 *
 * Three rules decide what geometry exists, and all three are about honesty rather
 * than looks:
 *
 * 1. **Undefined is a gap, never a zero.** A corner of the grid that evaluates to
 *    NaN or Infinity is dropped and every cell touching it is omitted. `sqrt(x)`
 *    has no surface for `x < 0`; drawing a flat sheet there would be a lie.
 * 2. **A pole is a break, not a wall.** Four corners can all be finite and still
 *    describe a spike — `1/(x*y)` next to an axis. A cell whose corner heights
 *    differ by more than the clip is dropped, for the same reason the 2D sampler
 *    refuses to join `1/x` across the origin.
 * 3. **A budget is a refusal, not a truncation nobody notices.** Evaluation is
 *    counted, and a scene that exceeds the budget comes back marked, so the UI can
 *    say "too complex to draw" instead of drawing three-quarters of a surface.
 */

import { evaluateIn, parseExpression, type Node } from '../graph/expr.ts'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from './limits.ts'

export interface Interval3 {
  min: number
  max: number
}

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Counted evaluations, so a hostile or accidental scene cannot spin forever. */
export class EvaluationBudget {
  readonly limit: number
  used = 0
  exceeded = false

  constructor(limit: number = GRAPH3D_LIMITS.probeMaxEvaluations * 1000) {
    this.limit = limit
  }

  /** Returns false once the budget is gone; the caller stops and marks the result. */
  spend(count = 1): boolean {
    if (this.exceeded) return false
    if (this.used + count > this.limit) {
      this.exceeded = true
      return false
    }
    this.used += count
    return true
  }
}

export interface CompiledExpression {
  ast: Node
  sexpr: string
  variables: readonly string[]
  nodeCount: number
  depth: number
}

/**
 * Parse one expression for one object kind.
 *
 * The variable set comes from the kind, not from the caller, so a surface cannot
 * be parsed with `t` in scope and a point cannot reference `x`. Throws
 * `ExpressionError` with a client-safe code, exactly as the 2D path does.
 */
export function compileExpression(
  raw: string,
  kind: Object3DKind,
  parameters: readonly string[] = [],
): CompiledExpression {
  const parsed = parseExpression(raw, parameters, { variables: OBJECT_VARIABLES[kind] })
  return {
    ast: parsed.ast,
    sexpr: parsed.sexpr,
    variables: parsed.variables,
    nodeCount: parsed.nodeCount,
    depth: parsed.depth,
  }
}

function bindingsOf(parameters: readonly { name: string; value: number }[]): Record<string, number> {
  const bindings: Record<string, number> = {}
  for (const parameter of parameters) bindings[parameter.name] = parameter.value
  return bindings
}

/**
 * The magnitude at which a value stops being part of the surface.
 *
 * Same reasoning as the 2D `magnitudeCut`: relative to the visible span, floored
 * so a tiny viewport does not clip a legitimate curve, and capped so a huge one
 * does not defeat the point. A sample beyond it is treated as undefined, which is
 * what stops `tan` from painting a wall.
 */
export function magnitudeCut(span: number): number {
  const safe = Number.isFinite(span) && span > 0 ? span : 1
  return Math.max(1e3, Math.min(1e6, 1e3 * safe))
}

// ---------------------------------------------------------------------------
// Surface: z = f(x, y)
// ---------------------------------------------------------------------------

export interface SurfaceGeometry {
  /** `x, y, z` triples. Undefined corners are present but never referenced. */
  positions: Float32Array
  indices: Uint32Array
  resolution: number
  gridVertices: number
  triangles: number
  undefinedVertices: number
  /** Cells dropped because a corner was undefined. */
  holes: number
  /** Cells dropped because they spanned a pole. */
  poles: number
  evaluated: number
  budgetExceeded: boolean
  elapsedMs: number
}

export interface SurfaceOptions {
  x: Interval3
  y: Interval3
  resolution: number
  /** Visible z extent, used for the magnitude cut and the pole rule. */
  zSpan: number
  parameters?: readonly { name: string; value: number }[]
  budget?: EvaluationBudget
}

export function sampleSurface(ast: Node, options: SurfaceOptions): SurfaceGeometry {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const resolution = Math.max(
    GRAPH3D_LIMITS.minResolution,
    Math.min(GRAPH3D_LIMITS.maxResolution, Math.floor(options.resolution)),
  )
  const n = resolution
  const { x, y } = options
  const budget = options.budget ?? new EvaluationBudget()
  const bindings = bindingsOf(options.parameters ?? [])
  const clip = magnitudeCut(options.zSpan)

  const positions = new Float32Array(n * n * 3)
  const valid = new Uint8Array(n * n)
  const heights = new Float64Array(n * n)

  const dx = (x.max - x.min) / (n - 1)
  const dy = (y.max - y.min) / (n - 1)
  const vars: Record<string, number> = { x: 0, y: 0 }
  let undefinedVertices = 0

  for (let j = 0; j < n; j += 1) {
    const yv = y.min + j * dy
    vars.y = yv
    for (let i = 0; i < n; i += 1) {
      if (!budget.spend(1)) break
      const xv = x.min + i * dx
      vars.x = xv
      const z = evaluateIn(ast, vars, bindings)
      const index = j * n + i
      positions[index * 3] = xv
      positions[index * 3 + 1] = yv
      if (!Number.isFinite(z) || Math.abs(z) > clip) {
        undefinedVertices += 1
        continue
      }
      valid[index] = 1
      heights[index] = z
      positions[index * 3 + 2] = z
    }
  }

  const indices = new Uint32Array((n - 1) * (n - 1) * 6)
  let cursor = 0
  let holes = 0
  let poles = 0

  for (let j = 0; j < n - 1; j += 1) {
    for (let i = 0; i < n - 1; i += 1) {
      const a = j * n + i
      const b = a + 1
      const c = a + n
      const d = c + 1
      if (!(valid[a] && valid[b] && valid[c] && valid[d])) {
        holes += 1
        continue
      }
      const low = Math.min(heights[a], heights[b], heights[c], heights[d])
      const high = Math.max(heights[a], heights[b], heights[c], heights[d])
      if (high - low > clip) {
        poles += 1
        continue
      }
      indices[cursor] = a
      indices[cursor + 1] = b
      indices[cursor + 2] = d
      indices[cursor + 3] = a
      indices[cursor + 4] = d
      indices[cursor + 5] = c
      cursor += 6
    }
  }

  const finished = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    positions,
    indices: indices.subarray(0, cursor),
    resolution,
    gridVertices: n * n,
    triangles: cursor / 3,
    undefinedVertices,
    holes,
    poles,
    evaluated: budget.used,
    budgetExceeded: budget.exceeded,
    elapsedMs: finished - started,
  }
}

// ---------------------------------------------------------------------------
// Parametric curve: (x(t), y(t), z(t))
// ---------------------------------------------------------------------------

export interface CurveGeometry {
  /** Contiguous runs of finite samples. A run boundary is a discontinuity. */
  runs: Float32Array[]
  samples: number
  points: number
  undefinedSamples: number
  evaluated: number
  budgetExceeded: boolean
  elapsedMs: number
}

export interface CurveOptions {
  t: Interval3
  samples: number
  parameters?: readonly { name: string; value: number }[]
  budget?: EvaluationBudget
}

/**
 * Sample a parametric curve.
 *
 * Three expressions are evaluated per sample, which is why the budget is spent
 * three at a time. A sample is dropped if *any* component is non-finite: half a
 * coordinate is not a point.
 */
export function sampleCurve(
  components: readonly [Node, Node, Node],
  options: CurveOptions,
): CurveGeometry {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const count = Math.max(
    GRAPH3D_LIMITS.minCurveSamples,
    Math.min(GRAPH3D_LIMITS.maxCurveSamples, Math.floor(options.samples)),
  )
  const budget = options.budget ?? new EvaluationBudget()
  const bindings = bindingsOf(options.parameters ?? [])
  const step = (options.t.max - options.t.min) / (count - 1)
  const vars: Record<string, number> = { t: 0 }

  const runs: Float32Array[] = []
  let current: number[] = []
  let points = 0
  let undefinedSamples = 0

  for (let i = 0; i < count; i += 1) {
    if (!budget.spend(components.length)) break
    const t = options.t.min + i * step
    vars.t = t
    const x = evaluateIn(components[0], vars, bindings)
    const y = evaluateIn(components[1], vars, bindings)
    const z = evaluateIn(components[2], vars, bindings)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      undefinedSamples += 1
      if (current.length > 0) {
        runs.push(Float32Array.from(current))
        current = []
      }
      continue
    }
    current.push(x, y, z)
    points += 1
  }

  if (current.length > 0) runs.push(Float32Array.from(current))

  const finished = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    runs,
    samples: count,
    points,
    undefinedSamples,
    evaluated: budget.used,
    budgetExceeded: budget.exceeded,
    elapsedMs: finished - started,
  }
}

// ---------------------------------------------------------------------------
// Point and plane
// ---------------------------------------------------------------------------

export interface PointResult {
  point: Vec3 | null
  /** Why the point is not drawable, when it is not. */
  reason?: 'undefined' | 'out-of-range'
}

/**
 * A point is three expressions with no variable in scope, so it cannot vary.
 *
 * Out-of-range is reported separately from undefined because they mean different
 * things to a teacher: `sqrt(-1)` is "there is no such point", while `1e9` is
 * "that point exists but is outside what this scene can show".
 */
export function evaluatePoint(
  components: readonly [Node, Node, Node],
  parameters: readonly { name: string; value: number }[] = [],
): PointResult {
  const bindings = bindingsOf(parameters)
  const empty: Record<string, number> = {}
  const values = components.map((node) => evaluateIn(node, empty, bindings))
  if (values.some((value) => !Number.isFinite(value))) return { point: null, reason: 'undefined' }
  if (values.some((value) => Math.abs(value) > GRAPH3D_LIMITS.maxAbsCoordinate)) {
    return { point: null, reason: 'out-of-range' }
  }
  return { point: { x: values[0], y: values[1], z: values[2] } }
}

export interface PlaneGeometry {
  /** Four corners in winding order, and the two triangles that join them. */
  positions: Float32Array
  indices: Uint32Array
}

/**
 * A plane as `z = f(x, y)` over the visible box, sampled as a quad.
 *
 * A plane is the one object that does not need a grid: `z = ax + by + c` is flat,
 * so four corners are exact. It is still parsed and evaluated through the same
 * path, so a teacher can write `2x - 3y + 1` and get the plane they meant.
 */
export function planeGeometry(
  ast: Node,
  box: { x: Interval3; y: Interval3 },
  parameters: readonly { name: string; value: number }[] = [],
): PlaneGeometry | null {
  const bindings = bindingsOf(parameters)
  const corners: Array<[number, number]> = [
    [box.x.min, box.y.min],
    [box.x.max, box.y.min],
    [box.x.max, box.y.max],
    [box.x.min, box.y.max],
  ]
  const positions = new Float32Array(12)
  for (let index = 0; index < corners.length; index += 1) {
    const [x, y] = corners[index]
    const z = evaluateIn(ast, { x, y }, bindings)
    if (!Number.isFinite(z)) return null
    positions[index * 3] = x
    positions[index * 3 + 1] = y
    positions[index * 3 + 2] = z
  }
  return { positions, indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }
}

// ---------------------------------------------------------------------------
// Scene budget
// ---------------------------------------------------------------------------

export interface SceneBudgetResult {
  vertices: number
  triangles: number
  withinLimits: boolean
  reason?: 'too-many-vertices' | 'too-many-triangles'
}

/**
 * The aggregate check, run before anything is drawn.
 *
 * Three surfaces at the maximum resolution is 110 k vertices and 219 k triangles,
 * which is over the vertex ceiling — so this is not a theoretical guard. It is
 * enforced here, at validation, rather than at render time, so a refused scene
 * never reaches a GPU.
 */
export function checkSceneBudget(
  geometries: readonly { vertices: number; triangles: number }[],
): SceneBudgetResult {
  let vertices = 0
  let triangles = 0
  for (const geometry of geometries) {
    vertices += geometry.vertices
    triangles += geometry.triangles
  }
  if (vertices > GRAPH3D_LIMITS.maxTotalVertices) {
    return { vertices, triangles, withinLimits: false, reason: 'too-many-vertices' }
  }
  if (triangles > GRAPH3D_LIMITS.maxTotalTriangles) {
    return { vertices, triangles, withinLimits: false, reason: 'too-many-triangles' }
  }
  return { vertices, triangles, withinLimits: true }
}
