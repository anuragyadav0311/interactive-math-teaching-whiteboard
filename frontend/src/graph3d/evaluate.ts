/** Bounded 3D geometry from the shared safe AST. This module is renderer-independent. */
import { evaluateIn, parseExpression, type Node } from '../graph/expr.ts'
import { ExpressionError } from '../graph/errors.ts'
import { isAffinePlane } from './validationMath.ts'
import { inspectBox, type Range } from '../graph/interval.ts'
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
  inspected = 0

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

  inspect(count = 1): boolean {
    if (this.exceeded || this.inspected + count > Math.min(this.limit, 300_000)) {
      this.exceeded = true
      return false
    }
    this.inspected += count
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
  if (kind === 'implicit-surface') {
    if (raw.length > GRAPH3D_LIMITS.maxExpressionChars) {
      throw new ExpressionError({ code: 'EXPRESSION_TOO_LONG', message: `Use at most ${GRAPH3D_LIMITS.maxExpressionChars} characters.` })
    }
    const sides = raw.split('=')
    if (sides.length !== 2 || !sides.every(side => side.trim())) {
      throw new ExpressionError({ code: 'UNEXPECTED_TOKEN', message: 'Enter two expressions separated by one equals sign.' })
    }
    const [left, right] = sides.map(side => parseExpression(side, parameters, { variables: OBJECT_VARIABLES[kind] }))
    return {
      ast: { t: 'bin', op: '-', a: left.ast, b: right.ast },
      sexpr: `(- ${left.sexpr} ${right.sexpr})`,
      variables: [...new Set([...left.variables, ...right.variables])],
      nodeCount: left.nodeCount + right.nodeCount + 1,
      depth: Math.max(left.depth, right.depth) + 1,
    }
  }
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

export type GeometryIssue = 'numeric-range' | 'resolution'

export interface GeometryOptions {
  parameters?: readonly { name: string; value: number }[]
  budget?: EvaluationBudget
  maxVertices?: number
}

// A renderer-independent safety envelope for expressions. This leaves headroom
// for Float32 normal and distance arithmetic, independently of the scene box.
const MAX_RENDER_COORDINATE = 1e9
export const isRenderCoordinate = (value: number) =>
  Number.isFinite(value) && Math.abs(value) <= MAX_RENDER_COORDINATE

export function coordinateIssue(
  ast: Node,
  vars: Record<string, number>,
  bindings: Readonly<Record<string, number>>,
  value: number,
  budget: EvaluationBudget,
): 'undefined' | 'numeric-range' | null {
  if (isRenderCoordinate(value)) return null
  if (Number.isFinite(value)) return 'numeric-range'
  if (!budget.inspect()) return null
  const box = Object.fromEntries(Object.entries(vars).map(([name, input]) => [name, [input, input] as const]))
  return inspectBox(ast, box, bindings).enclosure ? 'numeric-range' : 'undefined'
}

const MAX_REFINEMENT_DEPTH = 8

/** Enclose the mathematical input and any outward Float32 rounding. */
function meshRange(a: number, b: number): Range {
  return [Math.min(a, Math.fround(a)), Math.max(b, Math.fround(b))]
}

export interface SurfaceGeometry {
  /** Grid corners followed by adaptive vertices. Only referenced corners are drawn. */
  positions: Float32Array
  indices: Uint32Array
  resolution: number
  gridVertices: number
  triangles: number
  undefinedVertices: number
  holes: number
  poles: number
  evaluated: number
  budgetExceeded: boolean
  elapsedMs: number
  issues: GeometryIssue[]
}

export interface SurfaceOptions extends GeometryOptions {
  x: Interval3
  y: Interval3
  resolution: number
  /** Legacy caller input. The scene box is applied by the renderer. */
  zSpan?: number
  maxTriangles?: number
}

export function sampleSurface(ast: Node, options: SurfaceOptions): SurfaceGeometry {
  const started = performance.now()
  const n = Math.max(GRAPH3D_LIMITS.minResolution, Math.min(GRAPH3D_LIMITS.maxResolution, Math.floor(options.resolution)))
  const { x, y, maxVertices = GRAPH3D_LIMITS.maxTotalVertices, maxTriangles = GRAPH3D_LIMITS.maxTotalTriangles } = options
  const budget = options.budget ?? new EvaluationBudget()
  const before = budget.used
  const bindings = bindingsOf(options.parameters ?? [])
  const issues = new Set<GeometryIssue>()
  const positions: number[] = []
  const indices: number[] = []
  const values = new Map<number, Map<number, number>>()
  const heights: number[] = []
  const undefinedPoints = new Set<number>()
  const dx = (x.max - x.min) / (n - 1)
  const dy = (y.max - y.min) / (n - 1)
  let undefinedVertices = 0
  let holes = 0
  let poles = 0
  let refinements = n * n
  let limited = n * n > maxVertices

  function vertex(px: number, py: number): number {
    if (!isRenderCoordinate(px) || !isRenderCoordinate(py)) {
      issues.add('numeric-range')
      return -1
    }
    let row = values.get(py)
    if (!row) {
      row = new Map()
      values.set(py, row)
    }
    const cached = row.get(px)
    if (cached !== undefined) return cached
    if (heights.length >= maxVertices) {
      limited = true
      return -1
    }
    if (!budget.spend()) return -1
    const vars = { x: px, y: py }
    const z = evaluateIn(ast, vars, bindings)
    const id = heights.length
    heights.push(z)
    positions.push(px, py, isRenderCoordinate(z) ? z : 0)
    row.set(px, id)
    const issue = coordinateIssue(ast, vars, bindings, z, budget)
    if (issue === 'undefined') undefinedPoints.add(id)
    if (issue === 'numeric-range') issues.add(issue)
    return id
  }

  for (let j = 0; j < n && !limited && !budget.exceeded; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const id = vertex(x.min + i * dx, y.min + j * dy)
      if (id < 0) break
      if (undefinedPoints.has(id)) undefinedVertices += 1
    }
  }

  function cell(left: number, right: number, bottom: number, top: number, depth: number): void {
    if (limited || budget.exceeded || !budget.inspect()) return
    if (Math.fround(left) === Math.fround(right) || Math.fround(bottom) === Math.fround(top)) {
      issues.add('numeric-range')
      return
    }
    const info = inspectBox(ast, { x: meshRange(left, right), y: meshRange(bottom, top) }, bindings)
    if (!info.enclosure) {
      if (depth === 0) holes += 1
      return
    }
    const a = vertex(left, bottom)
    const b = vertex(right, bottom)
    const c = vertex(left, top)
    const d = vertex(right, top)
    if (Math.min(a, b, c, d) < 0) return
    const drawable = [a, b, c, d].every((id) => isRenderCoordinate(heights[id]))
    if (drawable && info.enclosure.every(isRenderCoordinate) && !info.boundary && !info.numeric && info.phaseSpan <= Math.PI) {
      if (indices.length / 3 + 2 > maxTriangles) limited = true
      else indices.push(a, b, d, a, d, c)
      return
    }

    if (depth === 0) {
      if (info.boundary && drawable) poles += 1
      else holes += 1
    }
    // A fully sampled cell that contains a possible pole is left open. With
    // missing corners, subdivision can still find an island between grid points.
    if (info.boundary && drawable) return
    if (info.numeric) {
      issues.add('numeric-range')
      return
    }
    if (info.enclosure[0] > MAX_RENDER_COORDINATE || info.enclosure[1] < -MAX_RENDER_COORDINATE) {
      issues.add('numeric-range')
      return
    }
    if (depth >= MAX_REFINEMENT_DEPTH || refinements === 0) {
      if (!info.enclosure.every(isRenderCoordinate)) issues.add('numeric-range')
      else if (!info.boundary || refinements === 0) issues.add('resolution')
      return
    }
    refinements -= 1
    const midX = (left + right) / 2
    const midY = (bottom + top) / 2
    cell(left, midX, bottom, midY, depth + 1)
    cell(midX, right, bottom, midY, depth + 1)
    cell(left, midX, midY, top, depth + 1)
    cell(midX, right, midY, top, depth + 1)
  }

  const whole = budget.inspect()
    ? inspectBox(ast, { x: meshRange(x.min, x.max), y: meshRange(y.min, y.max) }, bindings)
    : null
  const entireGridResolved = whole && !whole.boundary && !whole.numeric &&
    whole.phaseSpan <= Math.PI && whole.enclosure?.every(isRenderCoordinate) &&
    heights.length === n * n && undefinedVertices === 0 && issues.size === 0
  for (let j = 0; j < n - 1 && !limited && !budget.exceeded; j += 1) {
    for (let i = 0; i < n - 1 && !limited && !budget.exceeded; i += 1) {
      if (entireGridResolved) {
        const a = j * n + i
        const b = a + 1
        const c = a + n
        const d = c + 1
        if (Math.fround(positions[a * 3]) === Math.fround(positions[b * 3]) ||
            Math.fround(positions[a * 3 + 1]) === Math.fround(positions[c * 3 + 1])) {
          issues.add('numeric-range')
        } else if (indices.length / 3 + 2 > maxTriangles) {
          limited = true
        } else {
          indices.push(a, b, d, a, d, c)
        }
      } else {
        cell(x.min + i * dx, x.min + (i + 1) * dx, y.min + j * dy, y.min + (j + 1) * dy, 0)
      }
    }
  }

  return {
    positions: Float32Array.from(positions), indices: Uint32Array.from(indices),
    resolution: n, gridVertices: n * n, triangles: indices.length / 3,
    undefinedVertices, holes, poles, evaluated: budget.used - before,
    budgetExceeded: budget.exceeded || limited, elapsedMs: performance.now() - started,
    issues: [...issues],
  }
}

export interface CurveGeometry {
  /** Polylines of resolved segments. Gaps can also be caused by numerical limits. */
  runs: Float32Array[]
  samples: number
  points: number
  undefinedSamples: number
  evaluated: number
  budgetExceeded: boolean
  elapsedMs: number
  issues: GeometryIssue[]
}

export interface CurveOptions extends GeometryOptions {
  t: Interval3
  samples: number
}

/** Shared by parametric curves and exact-expression vertical sections. */
export function samplePath(
  nodes: readonly Node[],
  bounds: (min: number, max: number) => Record<string, Range>,
  position: (t: number, values: number[]) => number[],
  interval: Interval3,
  count: number,
  options: GeometryOptions,
): CurveGeometry {
  const started = performance.now()
  const budget = options.budget ?? new EvaluationBudget()
  const before = budget.used
  const bindings = bindingsOf(options.parameters ?? [])
  const issues = new Set<GeometryIssue>()
  const values = new Map<number, number[] | null>()
  const maxVertices = Math.min(options.maxVertices ?? GRAPH3D_LIMITS.maxCurveSamples, GRAPH3D_LIMITS.maxCurveSamples)
  const runs: Float32Array[] = []
  let current: number[] = []
  let end: number | undefined
  let points = 0
  let undefinedSamples = 0
  let limited = false

  function finish(): void {
    if (current.length >= 6) runs.push(Float32Array.from(current))
    current = []
    end = undefined
  }

  function sample(t: number): number[] | null {
    if (values.has(t)) return values.get(t) ?? null
    if (!budget.spend(nodes.length)) return null
    const vars = Object.fromEntries(Object.entries(bounds(t, t)).map(([key, [value]]) => [key, value]))
    const coordinates = nodes.map((node) => evaluateIn(node, vars, bindings))
    const statuses = coordinates.map((value, i) => coordinateIssue(nodes[i], vars, bindings, value, budget))
    if (statuses.includes('undefined')) undefinedSamples += 1
    if (statuses.includes('numeric-range')) issues.add('numeric-range')
    const raw = position(t, coordinates)
    const value = raw.every(isRenderCoordinate) ? raw : null
    values.set(t, value)
    return value
  }

  function visit(left: number, right: number, depth: number): void {
    if (limited || budget.exceeded || !budget.inspect(nodes.length)) return
    const box = bounds(left, right)
    const checks = nodes.map((node) => inspectBox(node, box, bindings))
    const a = sample(left)
    const b = sample(right)
    if (checks.some(({ enclosure }) => !enclosure)) {
      finish()
      return
    }
    if (checks.some(({ numeric, enclosure }) => numeric ||
      (enclosure && (enclosure[0] > MAX_RENDER_COORDINATE || enclosure[1] < -MAX_RENDER_COORDINATE)))) {
      issues.add('numeric-range')
      finish()
      return
    }
    const boundary = checks.some((info) => info.boundary)
    const resolved = checks.every((info) =>
      info.phaseSpan <= Math.PI / 2 && info.enclosure?.every(isRenderCoordinate))
    if (a && b && !boundary && resolved) {
      const additions = end === left ? 1 : 2
      if (points + additions > maxVertices) {
        limited = true
        return
      }
      if (end !== left) {
        finish()
        current.push(...a)
      }
      current.push(...b)
      end = right
      points += additions
      return
    }
    const middle = (left + right) / 2
    if (depth < MAX_REFINEMENT_DEPTH && middle > left && middle < right) {
      visit(left, middle, depth + 1)
      visit(middle, right, depth + 1)
    } else {
      if (!boundary) {
        issues.add(checks.some(({ enclosure }) => !enclosure?.every(isRenderCoordinate)) ? 'numeric-range' : 'resolution')
      }
      finish()
    }
  }

  const step = (interval.max - interval.min) / (count - 1)
  for (let i = 1; i < count && !limited && !budget.exceeded; i += 1) {
    visit(interval.min + (i - 1) * step, interval.min + i * step, 0)
  }
  finish()
  return {
    runs, samples: count, points, undefinedSamples, issues: [...issues],
    evaluated: budget.used - before, budgetExceeded: budget.exceeded || limited, elapsedMs: performance.now() - started,
  }
}

export function sampleCurve(components: readonly [Node, Node, Node], options: CurveOptions): CurveGeometry {
  const count = Math.max(GRAPH3D_LIMITS.minCurveSamples, Math.min(GRAPH3D_LIMITS.maxCurveSamples, Math.floor(options.samples)))
  return samplePath(components, (left, right) => ({ t: [left, right] }), (_, coords) => coords, options.t, count, options)
}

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
  budget = new EvaluationBudget(),
): PlaneGeometry | null {
  const bindings = bindingsOf(parameters)
  if (!isAffinePlane(ast)) return null
  const corners: Array<[number, number]> = [
    [box.x.min, box.y.min],
    [box.x.max, box.y.min],
    [box.x.max, box.y.max],
    [box.x.min, box.y.max],
  ]
  const positions = new Float32Array(12)
  for (let index = 0; index < corners.length; index += 1) {
    const [x, y] = corners[index]
    if (!budget.spend()) return null
    const z = evaluateIn(ast, { x, y }, bindings)
    if (![x, y, z].every(isRenderCoordinate)) return null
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
