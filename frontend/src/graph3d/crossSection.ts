/**
 * Cross-sections: the actual intersection of a slice plane with a surface.
 *
 * The brief is explicit that a line which merely *looks* like an intersection is not
 * acceptable, so this module computes two different things for two different reasons,
 * and says which is which:
 *
 * - **`x = c` and `y = c` are exact.** The intersection of a plane with
 *   `z = f(x, y)` along a coordinate direction is a parametric curve:
 *   `(c, y, f(c, y))`. Evaluating it costs one call per sample and has no error
 *   beyond floating point. `kind: 'exact'`.
 * - **`z = c` is a level set and needs marching squares.** There is no closed form
 *   for `f(x, y) = c`, so the curve is recovered from the sampled grid by finding
 *   where the field crosses the value along each cell edge and joining the crossings.
 *   That is a genuine intersection of the *sampled* surface, correct to the grid
 *   spacing — and `kind: 'marching'` says so rather than pretending to exactness.
 *
 * The distinction is carried in the returned data, not just in this comment, because
 * a caller that labels a level-set approximation "exact" is the bug this module
 * exists to prevent.
 */

import { evaluateIn, type Node } from '../graph/expr.ts'
import type { Interval3 } from './evaluate.ts'
import type { PlanarInterval } from './spec.ts'

export type SliceAxis = 'x' | 'y' | 'z'

export interface SliceCurve {
  axis: SliceAxis
  value: number
  /** Contiguous runs of `x, y, z` triples. A run boundary is a discontinuity. */
  runs: Float32Array[]
  /** 'exact' for x/y slices, 'marching' for a z level set. */
  kind: 'exact' | 'marching'
  /** Samples evaluated (or cells visited for marching squares). */
  work: number
  /** The object this came from, so the UI can label it. */
  objectId: string
}

export interface SliceOptions {
  domain: PlanarInterval
  value: number
  /** Samples along the free axis, or grid resolution for a level set. */
  resolution: number
  parameters?: readonly { name: string; value: number }[]
}

function bindingsOf(parameters: readonly { name: string; value: number }[] = []): Record<string, number> {
  const bindings: Record<string, number> = {}
  for (const parameter of parameters) bindings[parameter.name] = parameter.value
  return bindings
}

/**
 * `x = c`: sample `y` and evaluate.
 *
 * A point is kept only where `f(c, y)` is finite, and a run breaks where it is not,
 * so a slice through a domain that does not exist at `c` yields nothing rather than
 * a curve at zero.
 */
export function sliceAtX(
  ast: Node,
  objectId: string,
  options: SliceOptions,
): SliceCurve {
  const { domain, value } = options
  const samples = Math.max(2, Math.min(2000, Math.round(options.resolution)))
  const bindings = bindingsOf(options.parameters)
  const vars: Record<string, number> = { x: value, y: 0 }

  const runs: Float32Array[] = []
  let current: number[] = []
  let work = 0
  const step = (domain.y.max - domain.y.min) / (samples - 1)

  for (let index = 0; index < samples; index += 1) {
    const y = domain.y.min + index * step
    vars.y = y
    work += 1
    const z = evaluateIn(ast, vars, bindings)
    if (!Number.isFinite(z)) {
      if (current.length > 0) {
        runs.push(Float32Array.from(current))
        current = []
      }
      continue
    }
    current.push(value, y, z)
  }
  if (current.length > 0) runs.push(Float32Array.from(current))

  return { axis: 'x', value, runs, kind: 'exact', work, objectId }
}

/** `y = c`: the mirror of `sliceAtX`, sampling `x`. */
export function sliceAtY(
  ast: Node,
  objectId: string,
  options: SliceOptions,
): SliceCurve {
  const { domain, value } = options
  const samples = Math.max(2, Math.min(2000, Math.round(options.resolution)))
  const bindings = bindingsOf(options.parameters)
  const vars: Record<string, number> = { x: 0, y: value }

  const runs: Float32Array[] = []
  let current: number[] = []
  let work = 0
  const step = (domain.x.max - domain.x.min) / (samples - 1)

  for (let index = 0; index < samples; index += 1) {
    const x = domain.x.min + index * step
    vars.x = x
    work += 1
    const z = evaluateIn(ast, vars, bindings)
    if (!Number.isFinite(z)) {
      if (current.length > 0) {
        runs.push(Float32Array.from(current))
        current = []
      }
      continue
    }
    current.push(x, value, z)
  }
  if (current.length > 0) runs.push(Float32Array.from(current))

  return { axis: 'y', value, runs, kind: 'exact', work, objectId }
}

/**
 * `z = c`: marching squares over the sampled field.
 *
 * Each cell is classified by which of its four corners are above the level, and the
 * crossing point on every edge that changes sign is found by linear interpolation.
 * The crossings are joined according to the case table below.
 *
 * Two honesty notes, both visible in the result rather than buried here:
 *
 * 1. **The answer is a level set of the sampled field.** Where the surface varies
 *    faster than the grid, the curve is an approximation; increasing the resolution
 *    is the only fix, and `kind: 'marching'` is how a caller knows.
 * 2. **A cell whose corners are undefined is skipped**, so a contour stops at a hole
 *    instead of cutting across it. That is the same rule the surface mesh uses.
 *
 * The ambiguous saddle cases (5 and 10) are resolved by the cell's centre value,
 * which is the standard fix and avoids the crossed segments a naive case table
 * produces.
 */
export function sliceAtZ(
  ast: Node,
  objectId: string,
  options: SliceOptions,
): SliceCurve {
  const { domain, value } = options
  const resolution = Math.max(2, Math.min(GRAPH_LIMIT, Math.round(options.resolution)))
  const bindings = bindingsOf(options.parameters)
  const vars: Record<string, number> = { x: 0, y: 0 }

  const dx = (domain.x.max - domain.x.min) / (resolution - 1)
  const dy = (domain.y.max - domain.y.min) / (resolution - 1)

  // Sample the field once; every cell reads from this grid.
  const field = new Float64Array(resolution * resolution)
  let work = 0
  for (let j = 0; j < resolution; j += 1) {
    vars.y = domain.y.min + j * dy
    for (let i = 0; i < resolution; i += 1) {
      vars.x = domain.x.min + i * dx
      field[j * resolution + i] = evaluateIn(ast, vars, bindings)
      work += 1
    }
  }

  const segments: Array<[number, number, number, number]> = []

  /** Where the field crosses `value` between two corners, in grid coordinates. */
  const crossing = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    fa: number,
    fb: number,
  ): [number, number] => {
    const denominator = fb - fa
    const t = denominator === 0 ? 0.5 : (value - fa) / denominator
    return [ax + (bx - ax) * t, ay + (by - ay) * t]
  }

  for (let j = 0; j < resolution - 1; j += 1) {
    for (let i = 0; i < resolution - 1; i += 1) {
      const f00 = field[j * resolution + i]
      const f10 = field[j * resolution + i + 1]
      const f01 = field[(j + 1) * resolution + i]
      const f11 = field[(j + 1) * resolution + i + 1]
      // A cell touching an undefined corner is a hole: the contour stops there.
      if (
        !Number.isFinite(f00) ||
        !Number.isFinite(f10) ||
        !Number.isFinite(f01) ||
        !Number.isFinite(f11)
      ) {
        continue
      }

      const above00 = f00 > value
      const above10 = f10 > value
      const above01 = f01 > value
      const above11 = f11 > value
      const code =
        (above00 ? 8 : 0) | (above10 ? 4 : 0) | (above11 ? 2 : 0) | (above01 ? 1 : 0)
      if (code === 0 || code === 15) continue

      // Corners in grid coordinates.
      const x0 = i
      const x1 = i + 1
      const y0 = j
      const y1 = j + 1

      // Edge midpoints, named by the pair of corners they join.
      const bottom = () => crossing(x0, y0, x1, y0, f00, f10) // 00-10
      const right = () => crossing(x1, y0, x1, y1, f10, f11) // 10-11
      const top = () => crossing(x1, y1, x0, y1, f11, f01) // 11-01
      const left = () => crossing(x0, y1, x0, y0, f01, f00) // 01-00

      const push = (a: [number, number], b: [number, number]) => {
        segments.push([a[0], a[1], b[0], b[1]])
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
          // The saddle: two opposite corners on each side. The centre value decides
          // which way the two segments are joined, so the contour does not cross
          // itself.
          const centre = (f00 + f10 + f01 + f11) / 4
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

  // Grid coordinates back to scene coordinates, and each segment becomes its own
  // two-point run: a level set is a set of segments, and joining them into polylines
  // is a rendering nicety this layer does not need.
  const runs = segments.map((segment) => {
    const toScene = (gx: number, gy: number): [number, number, number] => [
      domain.x.min + gx * dx,
      domain.y.min + gy * dy,
      value,
    ]
    const a = toScene(segment[0], segment[1])
    const b = toScene(segment[2], segment[3])
    return Float32Array.from([...a, ...b])
  })

  return { axis: 'z', value, runs, kind: 'marching', work, objectId }
}

/** Guard so a caller cannot ask for a grid that would take seconds to build. */
const GRAPH_LIMIT = 192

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
