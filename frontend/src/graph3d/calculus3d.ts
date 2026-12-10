/**
 * Numerical calculus in 3D — bounded double integrals, volumes of revolution and
 * tangent planes (M8.U5.2).
 *
 * Everything here works on a plain callback, so it is independent of the scene
 * contract and testable without a renderer: `buildScene` supplies the compiled
 * field, this module does the arithmetic. Every function reports its
 * approximation semantics by returning a status alongside the number — a value is
 * never presented without saying whether it converged, hit an undefined region or
 * was refused.
 *
 * Supported numerical scope (documented in `docs/audits/closure/m8-u5-2-calculus-3d.md`):
 *
 * - Double integrals use the midpoint rule on a rectangle with successive
 *   refinement; the reported value is the finest pass and its convergence is
 *   measured against the previous one.
 * - Volumes of revolution use the disk/trapezoid rule in x for the x-axis and the
 *   shell rule for the y-axis, refined the same way. Only curves in the z = 0
 *   plane whose x coordinate is monotone over the interval are accepted; anything
 *   else is refused rather than counted twice.
 * - Tangent planes are a least-squares plane fit over a small symmetric stencil;
 *   the plane is only reported when the fit residual and a halved-step stability
 *   check both pass.
 */

import { GRAPH3D_LIMITS } from './limits.ts'
import type { EvaluationBudget } from './evaluate.ts'

export type Calculus3DStatus =
  | 'ordinary'
  | 'partial'
  | 'undefined'
  | 'divergent'
  | 'unresolved'
  | 'unsupported'

/** Values beyond this are treated as a divergent integrand, not a number to show. */
const DIVERGENT_MAGNITUDE = 1e9

/**
 * Volume of revolution tolerance. The trapezoid rule in x converges like 1/n², so
 * asking for 1e-6 would force thousands of samples; 1e-4 relative still settles
 * well inside five printed decimals and is stated in the readout.
 */
const REVOLUTION_TOLERANCE = 5e-6

export interface Rectangle3 {
  x: { min: number; max: number }
  y: { min: number; max: number }
}

export interface DoubleIntegralResult {
  /** ∫∫ f dA — the signed double integral, cancellation included. */
  signed: number
  /** ∫∫ |f| dA — the nonnegative geometric volume. */
  geometric: number
  status: Exclude<Calculus3DStatus, 'unsupported'>
  /** Fraction of sampled cells where f was undefined. */
  undefinedFraction: number
  cells: number
  evaluations: number
  converged: boolean
}

function isFinitePositiveRect(rect: Rectangle3): boolean {
  return (
    Number.isFinite(rect.x.min) &&
    Number.isFinite(rect.x.max) &&
    Number.isFinite(rect.y.min) &&
    Number.isFinite(rect.y.max) &&
    rect.x.min < rect.x.max &&
    rect.y.min < rect.y.max
  )
}

/**
 * The signed and geometric double integral of `field` over `rect`, by successive
 * midpoint refinement. Cells where the field is undefined are skipped and counted:
 * the result is then marked `partial` (some cells missing) or `undefined` (none
 * defined), so no readout silently treats a hole as zero.
 */
export function doubleIntegral(
  field: (x: number, y: number) => number,
  rect: Rectangle3,
  budget: EvaluationBudget,
  options: { start?: number; passes?: number } = {},
): DoubleIntegralResult {
  const start = Math.max(4, options.start ?? GRAPH3D_LIMITS.constructionIntegralStart)
  const passes = Math.max(1, options.passes ?? GRAPH3D_LIMITS.constructionIntegralPasses)
  const empty: DoubleIntegralResult = {
    signed: 0,
    geometric: 0,
    status: 'undefined',
    undefinedFraction: 1,
    cells: 0,
    evaluations: 0,
    converged: false,
  }
  if (!isFinitePositiveRect(rect)) return empty

  let previous: { signed: number; geometric: number; undefined: number; cells: number } | null = null
  const passValues: number[] = []
  let evaluations = 0
  let divergent = false
  let exhausted = false
  let result: DoubleIntegralResult = empty

  for (let pass = 0; pass <= passes; pass += 1) {
    const n = start * 2 ** pass
    const dx = (rect.x.max - rect.x.min) / n
    const dy = (rect.y.max - rect.y.min) / n
    let signed = 0
    let geometric = 0
    let undefinedCells = 0
    for (let i = 0; i < n && !exhausted && !divergent; i += 1) {
      const x = rect.x.min + (i + 0.5) * dx
      for (let j = 0; j < n; j += 1) {
        if (!budget.spend()) {
          exhausted = true
          break
        }
        evaluations += 1
        const value = field(x, rect.y.min + (j + 0.5) * dy)
        if (!Number.isFinite(value)) {
          undefinedCells += 1
          continue
        }
        if (Math.abs(value) > DIVERGENT_MAGNITUDE) {
          divergent = true
          break
        }
        signed += value
        geometric += Math.abs(value)
      }
    }
    if (exhausted || divergent) break

    const cells = n * n
    const current = {
      signed: signed * dx * dy,
      geometric: geometric * dx * dy,
      undefined: undefinedCells,
      cells,
    }
    const undefinedFraction = undefinedCells / cells
    const converged =
      previous !== null &&
      previous.undefined === current.undefined &&
      Math.abs(current.signed - previous.signed) <=
        GRAPH3D_LIMITS.constructionTolerance * Math.max(1, Math.abs(current.signed)) &&
      Math.abs(current.geometric - previous.geometric) <=
        GRAPH3D_LIMITS.constructionTolerance * Math.max(1, Math.abs(current.geometric))

    let status: DoubleIntegralResult['status']
    if (undefinedCells === cells) status = 'undefined'
    else if (undefinedCells > 0) status = 'partial'
    else if (converged) status = 'ordinary'
    else status = pass === passes ? 'unresolved' : 'ordinary'

    result = {
      signed: current.signed,
      geometric: current.geometric,
      status,
      undefinedFraction,
      cells,
      evaluations,
      converged,
    }
    passValues.push(current.signed)
    previous = current
    if (converged) break
  }

  if (exhausted) {
    return {
      ...(previous ? result : empty),
      status: previous && previous.undefined === previous.cells ? 'undefined' : 'unresolved',
      evaluations,
      converged: false,
    }
  }
  if (divergent) {
    return {
      signed: NaN,
      geometric: NaN,
      status: 'divergent',
      undefinedFraction: 0,
      cells: previous?.cells ?? 0,
      evaluations,
      converged: false,
    }
  }
  // A singular integrand can stay finite at every midpoint yet grow without bound
  // as the grid closes in on the singularity. A value that at least doubles on
  // every refinement is diverging, not converging slowly, so it is reported as
  // such instead of printed as a number.
  if (!result.converged && passValues.length >= 2) {
    const last = passValues[passValues.length - 1]
    const prior = passValues[passValues.length - 2]
    if (prior !== 0 && Math.abs(last) / Math.abs(prior) >= 2) {
      return { ...result, status: 'divergent', signed: NaN, geometric: NaN, converged: false }
    }
  }
  return result
}

export interface RevolutionResult {
  /** Nonnegative volume of the swept solid (π∫r²|dx|, or 2π∫|xy||dx| for the y-axis). */
  volume: number
  /** The same integral without |dx| — negative when the interval runs backwards. */
  signed: number
  status: Calculus3DStatus
  reason: string | null
  samples: number
  evaluations: number
  converged: boolean
}

export interface ProfilePoint {
  x: number
  y: number
  z: number
}

/**
 * The volume of the solid swept by rotating the profile curve over [from, to].
 *
 * `axis: 'x'` uses disks and washers: V = π∫ y²|dx| — the region between the curve
 * and the x-axis. `axis: 'y'` uses cylindrical shells: V = 2π∫ |x·y||dx| — the
 * region between the curve and the y-axis. Both integrate in x, so both require x
 * to be monotone in t and the curve to lie in the z = 0 plane. A profile that
 * folds back would sweep the same point twice; that is refused (`unsupported`)
 * rather than double-counted.
 */
export function revolutionVolume(
  profile: (t: number) => ProfilePoint,
  from: number,
  to: number,
  axis: 'x' | 'y',
  budget: EvaluationBudget,
  options: { samples?: number; passes?: number } = {},
): RevolutionResult {
  const baseSamples = Math.max(16, options.samples ?? GRAPH3D_LIMITS.constructionRevolutionSamples)
  const passes = Math.max(1, options.passes ?? 3)
  const refused = (reason: string, status: Calculus3DStatus = 'unsupported'): RevolutionResult => ({
    volume: NaN,
    signed: NaN,
    status,
    reason,
    samples: 0,
    evaluations: 0,
    converged: false,
  })
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(from < to)) {
    return refused('The revolution interval needs two increasing finite values.')
  }

  const sample = (n: number): { x: Float64Array; y: Float64Array; z: Float64Array; evaluations: number; exhausted: boolean } | null => {
    const xs = new Float64Array(n + 1)
    const ys = new Float64Array(n + 1)
    const zs = new Float64Array(n + 1)
    let evaluations = 0
    for (let index = 0; index <= n; index += 1) {
      if (!budget.spend()) return null
      evaluations += 1
      const t = from + ((to - from) * index) / n
      const point = profile(t)
      xs[index] = point.x
      ys[index] = point.y
      zs[index] = point.z
    }
    return { x: xs, y: ys, z: zs, evaluations, exhausted: false }
  }

  const first = sample(baseSamples)
  if (!first) return refused('The scene’s work budget ran out before the profile was sampled.', 'unresolved')

  // Planarity: the swept profile must be a curve in a coordinate plane, which for
  // both supported axes is the z = 0 plane.
  let span = 0
  for (let index = 0; index <= baseSamples; index += 1) {
    span = Math.max(span, Math.abs(first.x[index]), Math.abs(first.y[index]))
  }
  for (let index = 0; index <= baseSamples; index += 1) {
    if (!Number.isFinite(first.z[index])) continue
    if (Math.abs(first.z[index]) > 1e-9 * Math.max(1, span)) {
      return refused('The profile leaves the z = 0 plane; only planar profiles are supported.')
    }
  }

  // Monotonicity of x, on every defined pair.
  let sign = 0
  let definedSamples = 0
  for (let index = 0; index <= baseSamples; index += 1) {
    if (!Number.isFinite(first.x[index]) || !Number.isFinite(first.y[index])) continue
    definedSamples += 1
    if (index === 0) continue
    const dx = first.x[index] - first.x[index - 1]
    if (!Number.isFinite(dx) || dx === 0) continue
    const next = Math.sign(dx)
    if (sign !== 0 && next !== sign) {
      return refused('The profile folds back along the x-axis; the solid would overlap itself.')
    }
    sign = next
  }
  if (definedSamples === 0) {
    return refused('The profile is undefined over this interval.')
  }

  const integrate = (samples: {
    x: Float64Array
    y: Float64Array
  }): { signed: number; geometric: number; undefinedPairs: number; pairs: number } => {
    let signed = 0
    let geometric = 0
    let undefinedPairs = 0
    for (let index = 1; index < samples.x.length; index += 1) {
      const x0 = samples.x[index - 1]
      const x1 = samples.x[index]
      const y0 = samples.y[index - 1]
      const y1 = samples.y[index]
      if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(y0) || !Number.isFinite(y1)) {
        undefinedPairs += 1
        continue
      }
      const dx = x1 - x0
      const factor = axis === 'x' ? Math.PI : 2 * Math.PI
      // Trapezoid of r² (disks) or |x·y| (shells) along the edge.
      const edge = axis === 'x' ? (y0 * y0 + y1 * y1) / 2 : (Math.abs(x0 * y0) + Math.abs(x1 * y1)) / 2
      signed += factor * edge * dx
      geometric += factor * edge * Math.abs(dx)
    }
    return { signed, geometric, undefinedPairs, pairs: samples.x.length - 1 }
  }

  let previous = integrate(first)
  let evaluations = first.evaluations
  let converged = false
  let volume = previous.geometric
  let signedValue = previous.signed
  let undefinedPairs = previous.undefinedPairs
  let pairs = previous.pairs

  for (let pass = 1; pass <= passes; pass += 1) {
    const finer = sample(baseSamples * 2 ** pass)
    if (!finer) break
    evaluations += finer.evaluations
    const current = integrate(finer)
    converged =
      current.undefinedPairs === previous.undefinedPairs &&
      Math.abs(current.geometric - previous.geometric) <=
        REVOLUTION_TOLERANCE * Math.max(1, Math.abs(current.geometric)) &&
      Math.abs(current.signed - previous.signed) <=
        REVOLUTION_TOLERANCE * Math.max(1, Math.abs(current.signed))
    previous = current
    volume = current.geometric
    signedValue = current.signed
    undefinedPairs = current.undefinedPairs
    pairs = current.pairs
    if (converged) break
  }

  let status: Calculus3DStatus = 'ordinary'
  let reason: string | null = null
  if (undefinedPairs === pairs) {
    status = 'undefined'
    reason = 'The profile is undefined over this interval.'
  } else if (undefinedPairs > 0) {
    status = 'partial'
    reason = 'Part of the profile is undefined; the solid covers the defined part only.'
  } else if (!converged) {
    status = 'unresolved'
    reason = 'The volume did not settle under refinement.'
  } else if (!(Math.abs(volume) < DIVERGENT_MAGNITUDE)) {
    status = 'divergent'
    reason = 'The swept volume is not finite.'
  }

  return { volume, signed: signedValue, status, reason, samples: pairs + 1, evaluations, converged }
}

export interface TangentPlaneResult {
  status: 'ok' | 'undefined' | 'unresolved'
  reason: string | null
  /** The height of the surface at the point. */
  z0: number
  /** Approximate ∂z/∂x and ∂z/∂y at the point. */
  fx: number
  fy: number
  /** RMS height above the fitted plane over the stencil, relative to 1 + |z|. */
  residual: number
}

/**
 * A least-squares plane fit at (x0, y0) over a symmetric 3×3 stencil.
 *
 * A plane is reported only when every stencil point is defined, the fit residual is
 * small relative to the height, and halving the stencil leaves the slopes unchanged
 * — a cone or a cusp fails the residual test, so no tangent plane is drawn there.
 */
export function tangentPlane(
  field: (x: number, y: number) => number,
  x0: number,
  y0: number,
  budget: EvaluationBudget,
  options: { halfWidth?: number } = {},
): TangentPlaneResult {
  const undefinedResult = (reason: string, status: TangentPlaneResult['status']): TangentPlaneResult => ({
    status,
    reason,
    z0: NaN,
    fx: NaN,
    fy: NaN,
    residual: NaN,
  })
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) {
    return undefinedResult('The tangent point needs finite coordinates.', 'undefined')
  }
  const scale = Math.max(1, Math.abs(x0), Math.abs(y0))
  const halfWidth = options.halfWidth ?? 1e-3 * scale
  if (!(halfWidth > 0) || !Number.isFinite(halfWidth)) {
    return undefinedResult('The tangent stencil has no size.', 'undefined')
  }

  const fit = (h: number): { z0: number; fx: number; fy: number; residual: number } | null => {
    const offsets = [-h, 0, h]
    const values: number[] = []
    for (const dx of offsets) {
      if (!budget.spend()) return null
      for (const dy of offsets) {
        if (!budget.spend()) return null
        const value = field(x0 + dx, y0 + dy)
        if (!Number.isFinite(value)) return null
        values.push(value)
      }
    }
    let sum = 0
    let sumDx = 0
    let sumDy = 0
    let sumDx2 = 0
    let sumDy2 = 0
    let index = 0
    for (const dx of offsets) {
      for (const dy of offsets) {
        const value = values[index]
        index += 1
        sum += value
        sumDx += dx * value
        sumDy += dy * value
        sumDx2 += dx * dx
        sumDy2 += dy * dy
      }
    }
    // The plane passes through f(x0, y0) itself, not the stencil mean: the mean of
    // a curved field sits 2/3·h²·f″ above the surface, which would lift the plane
    // off the point it is supposed to touch.
    if (!budget.spend()) return null
    const center = field(x0, y0)
    if (!Number.isFinite(center)) return null
    const fx = sumDx2 > 0 ? sumDx / sumDx2 : NaN
    const fy = sumDy2 > 0 ? sumDy / sumDy2 : NaN
    let squares = 0
    index = 0
    for (const dx of offsets) {
      for (const dy of offsets) {
        const value = values[index]
        index += 1
        const residual = value - (center + fx * dx + fy * dy)
        squares += residual * residual
      }
    }
    return { z0: center, fx, fy, residual: Math.sqrt(squares / 9) }
  }

  const coarse = fit(halfWidth)
  if (!coarse) return undefinedResult('The surface is undefined too close to this point.', 'undefined')
  const fine = fit(halfWidth / 2)
  if (!fine) return undefinedResult('The surface is undefined too close to this point.', 'undefined')

  const heightScale = 1 + Math.abs(coarse.z0) + Math.abs(coarse.fx * halfWidth) + Math.abs(coarse.fy * halfWidth)
  const residual = Math.max(coarse.residual, fine.residual)
  if (!(residual <= 1e-4 * heightScale)) {
    return {
      status: 'unresolved',
      reason: 'The surface is not smooth enough here for a reliable tangent plane.',
      z0: coarse.z0,
      fx: coarse.fx,
      fy: coarse.fy,
      residual,
    }
  }
  const slopeScale = 1 + Math.max(Math.abs(coarse.fx), Math.abs(coarse.fy))
  if (
    !(Math.abs(coarse.fx - fine.fx) <= 1e-3 * slopeScale) ||
    !(Math.abs(coarse.fy - fine.fy) <= 1e-3 * slopeScale)
  ) {
    return {
      status: 'unresolved',
      reason: 'The partial derivatives did not settle; no tangent plane is shown.',
      z0: coarse.z0,
      fx: coarse.fx,
      fy: coarse.fy,
      residual,
    }
  }
  return { status: 'ok', reason: null, z0: coarse.z0, fx: coarse.fx, fy: coarse.fy, residual }
}

/**
 * The working grid for one construction mesh: at most `GRAPH3D_LIMITS.constructionGrid`
 * cells a side, and never more than the caller can afford.
 */
export function constructionGridSize(budgetVertices: number): number {
  const cap = GRAPH3D_LIMITS.constructionGrid
  if (!(budgetVertices > 0)) return 0
  const side = Math.floor(Math.sqrt(budgetVertices / 2))
  return Math.max(2, Math.min(cap, side))
}
