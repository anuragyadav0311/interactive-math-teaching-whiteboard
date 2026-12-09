/** Cross-sections of the same safe surface expression used to build the mesh. */
import { evaluateIn, type Node } from '../graph/expr.ts'
import { inspectBox } from '../graph/interval.ts'
import { EvaluationBudget, coordinateIssue, isRenderCoordinate, samplePath, type GeometryIssue, type GeometryOptions, type Interval3 } from './evaluate.ts'
import { GRAPH3D_LIMITS } from './limits.ts'
import type { PlanarInterval } from './spec.ts'

export type SliceAxis = 'x' | 'y' | 'z'

export interface SliceCurve {
  axis: SliceAxis
  value: number
  /** X/Y polylines or independent two-point Z contour segments, in scene coordinates. */
  runs: Float32Array[]
  /** Direct expression samples for x/y, approximate marching squares for z. */
  kind: 'exact' | 'marching'
  /** Actual expression evaluations, including intersection probes. */
  work: number
  issues: GeometryIssue[]
  budgetExceeded: boolean
  objectId: string
  /** The stored slice this curve came from, so the panel can select and move it. */
  sliceId?: string
}

export interface SliceOptions extends GeometryOptions {
  domain: PlanarInterval
  value: number
  resolution: number
}

function verticalSlice(ast: Node, objectId: string, axis: 'x' | 'y', options: SliceOptions): SliceCurve {
  const { domain, value } = options
  const freeAxis = axis === 'x' ? 'y' : 'x'
  const base: SliceCurve = { axis, value, runs: [], kind: 'exact', work: 0, issues: [], budgetExceeded: false, objectId }
  if (value < domain[axis].min || value > domain[axis].max) return base
  const count = Math.max(2, Math.min(GRAPH3D_LIMITS.maxCurveSamples, Math.round(options.resolution)))
  const curve = samplePath([ast], (min, max) => ({ [axis]: [value, value], [freeAxis]: [min, max] }),
    (free, [z]) => axis === 'x' ? [value, free, z] : [free, value, z],
    domain[freeAxis], count, options)
  return { ...base, runs: curve.runs, work: curve.evaluated, issues: curve.issues, budgetExceeded: curve.budgetExceeded }
}

export const sliceAtX = (ast: Node, objectId: string, options: SliceOptions) => verticalSlice(ast, objectId, 'x', options)
export const sliceAtY = (ast: Node, objectId: string, options: SliceOptions) => verticalSlice(ast, objectId, 'y', options)

/**
 * March a grid, skipping cells that may straddle a discontinuity. Refine edge
 * crossings on the expression and use the evaluated centre for saddle cells.
 */
export function sliceAtZ(ast: Node, objectId: string, options: SliceOptions): SliceCurve {
  const { domain, value, maxVertices = GRAPH3D_LIMITS.maxTotalVertices } = options
  const resolution = Math.max(2, Math.min(GRAPH3D_LIMITS.maxResolution, Math.round(options.resolution)))
  const bindings = Object.fromEntries((options.parameters ?? []).map(({ name, value }) => [name, value]))
  const budget = options.budget ?? new EvaluationBudget()
  const before = budget.used
  const issues = new Set<GeometryIssue>()
  const runs: Float32Array[] = []
  let limited = false
  const dx = (domain.x.max - domain.x.min) / (resolution - 1)
  const dy = (domain.y.max - domain.y.min) / (resolution - 1)
  const xAt = (grid: number) => domain.x.min + grid * dx
  const yAt = (grid: number) => domain.y.min + grid * dy
  const evalAt = (i: number, j: number) => {
    if (!budget.spend()) return NaN
    const vars = { x: xAt(i), y: yAt(j) }
    const z = evaluateIn(ast, vars, bindings)
    if (coordinateIssue(ast, vars, bindings, z, budget) === 'numeric-range') issues.add('numeric-range')
    return z
  }

  const field = new Float64Array(resolution * resolution).fill(NaN)
  for (let j = 0; j < resolution && !budget.exceeded; j += 1) {
    for (let i = 0; i < resolution && !budget.exceeded; i += 1) field[j * resolution + i] = evalAt(i, j)
  }

  type Crossing = [number, number] | null
  const crossing = (ax: number, ay: number, bx: number, by: number, fa: number, fb: number): Crossing => {
    if (fa === value) return [xAt(ax), yAt(ay)]
    if (fb === value) return [xAt(bx), yAt(by)]
    let low = 0
    let high = 1
    let av = fa
    let bv = fb
    for (let probe = 0; probe < 9; probe += 1) {
      // A first linear estimate preserves straight sections exactly. Subsequent
      // bisection guarantees progress even when the field changes steeply.
      const t = probe === 0 ? (value - av) / (bv - av) : (low + high) / 2
      const gi = ax + (bx - ax) * t
      const gj = ay + (by - ay) * t
      const z = evalAt(gi, gj)
      if (!isRenderCoordinate(z)) return null
      if (Math.abs(z - value) <= 1e-10 * Math.max(1, Math.abs(value))) return [xAt(gi), yAt(gj)]
      if ((av > value) === (z > value)) {
        low = t
        av = z
      } else {
        high = t
        bv = z
      }
    }
    const t = low + (high - low) * (value - av) / (bv - av)
    return [xAt(ax + (bx - ax) * t), yAt(ay + (by - ay) * t)]
  }

  for (let j = 0; j < resolution - 1 && !budget.exceeded && !limited; j += 1) {
    for (let i = 0; i < resolution - 1 && !budget.exceeded && !limited; i += 1) {
      const f00 = field[j * resolution + i]
      const f10 = field[j * resolution + i + 1]
      const f01 = field[(j + 1) * resolution + i]
      const f11 = field[(j + 1) * resolution + i + 1]
      if (![f00, f10, f01, f11].every(isRenderCoordinate)) continue
      const above00 = f00 > value
      const above10 = f10 > value
      const above01 = f01 > value
      const above11 = f11 > value
      const code = (above00 ? 8 : 0) | (above10 ? 4 : 0) | (above11 ? 2 : 0) | (above01 ? 1 : 0)
      if (code === 0 || code === 15 || !budget.inspect()) continue
      const box = inspectBox(ast, {
        x: [Math.min(xAt(i), Math.fround(xAt(i))), Math.max(xAt(i + 1), Math.fround(xAt(i + 1)))],
        y: [Math.min(yAt(j), Math.fround(yAt(j))), Math.max(yAt(j + 1), Math.fround(yAt(j + 1)))],
      }, bindings)
      if (!box.enclosure || box.boundary) continue
      if (box.numeric || box.phaseSpan > Math.PI) {
        issues.add(box.numeric ? 'numeric-range' : 'resolution')
        continue
      }
      const bottom = () => crossing(i, j, i + 1, j, f00, f10)
      const right = () => crossing(i + 1, j, i + 1, j + 1, f10, f11)
      const top = () => crossing(i, j + 1, i + 1, j + 1, f01, f11)
      const left = () => crossing(i, j, i, j + 1, f00, f01)
      const push = (a: Crossing, b: Crossing) => {
        if (!a || !b || ![...a, ...b, value].every(isRenderCoordinate)) return
        if (Math.fround(a[0]) === Math.fround(b[0]) && Math.fround(a[1]) === Math.fround(b[1])) return
        if (2 * (runs.length + 1) > maxVertices) limited = true
        else runs.push(Float32Array.of(...a, value, ...b, value))
      }

      switch (code) {
        case 1:
        case 14:
          push(left(), top())
          break
        case 2:
        case 13:
          push(top(), right())
          break
        case 3:
        case 12:
          push(left(), right())
          break
        case 4:
        case 11:
          push(bottom(), right())
          break
        case 6:
        case 9:
          push(bottom(), top())
          break
        case 7:
        case 8:
          push(left(), bottom())
          break
        case 5:
        case 10: {
          const centre = evalAt(i + 0.5, j + 0.5)
          if (!isRenderCoordinate(centre)) break
          const centreAbove = centre > value
          if (code === 5) {
            if (centreAbove) {
              push(left(), bottom())
              push(top(), right())
            } else {
              push(left(), top())
              push(bottom(), right())
            }
          } else if (centreAbove) {
            push(left(), top())
            push(bottom(), right())
          } else {
            push(left(), bottom())
            push(top(), right())
          }
          break
        }
        default:
          break
      }
    }
  }

  return {
    axis: 'z', value, runs, kind: 'marching', objectId,
    work: budget.used - before, issues: [...issues], budgetExceeded: limited || budget.exceeded,
  }
}

/** Dispatch on the axis, so a caller does not have to. */
export function sliceSurface(
  ast: Node,
  objectId: string,
  axis: SliceAxis,
  options: SliceOptions,
): SliceCurve {
  if (axis === 'x') return sliceAtX(ast, objectId, options)
  if (axis === 'y') return sliceAtY(ast, objectId, options)
  return sliceAtZ(ast, objectId, options)
}

/**
 * The 2D form of a slice, for a separate plot beside the 3D scene.
 *
 * Which two coordinates survive depends on the plane, and the caller has to label
 * them: a `z = c` slice lives in `(x, y)`, an `x = c` slice in `(y, z)` and a
 * `y = c` slice in `(x, z)`. Dropping a coordinate is exactly the depth loss the
 * brief asks to be made explicit, so the plane's axes are returned with the points
 * rather than assumed by the caller.
 */
export function sliceToPlane(curve: SliceCurve): {
  horizontal: 'x' | 'y' | 'z'
  vertical: 'x' | 'y' | 'z'
  runs: Array<Array<[number, number]>>
} {
  const order: Record<SliceAxis, ['x' | 'y' | 'z', 'x' | 'y' | 'z']> = {
    z: ['x', 'y'],
    x: ['y', 'z'],
    y: ['x', 'z'],
  }
  const [horizontal, vertical] = order[curve.axis]
  const index: Record<'x' | 'y' | 'z', number> = { x: 0, y: 1, z: 2 }

  const runs = curve.runs.map((run) => {
    const points: Array<[number, number]> = []
    for (let offset = 0; offset < run.length; offset += 3) {
      points.push([run[offset + index[horizontal]], run[offset + index[vertical]]])
    }
    return points
  })

  return { horizontal, vertical, runs }
}

/** Axis ranges a slice occupies, for fitting a 2D plot to it. */
export function sliceBounds(curve: SliceCurve): {
  horizontal: Interval3
  vertical: Interval3
} | null {
  const { horizontal, vertical } = sliceToPlane(curve)
  const index: Record<'x' | 'y' | 'z', number> = { x: 0, y: 1, z: 2 }
  let hMin = Infinity
  let hMax = -Infinity
  let vMin = Infinity
  let vMax = -Infinity
  let seen = false

  for (const run of curve.runs) {
    for (let offset = 0; offset < run.length; offset += 3) {
      seen = true
      const h = run[offset + index[horizontal]]
      const v = run[offset + index[vertical]]
      if (h < hMin) hMin = h
      if (h > hMax) hMax = h
      if (v < vMin) vMin = v
      if (v > vMax) vMax = v
    }
  }
  if (!seen) return null
  return {
    horizontal: { min: hMin, max: hMax },
    vertical: { min: vMin, max: vMax },
  }
}

export type { Interval3 }
