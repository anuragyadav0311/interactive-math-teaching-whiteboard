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
 * - Double integrals use independent composite Gauss grids and bounded
 *   refinement. Agreement is numerical evidence, not proof for arbitrary callbacks.
 * - Volumes of revolution integrate disk sections or the union of radial shell
 *   bands. Different sample phases must agree; profiles whose x coordinate folds
 *   back or that leave the z = 0 plane are not supported.
 * - Tangent planes are a least-squares plane fit over a small symmetric stencil;
 *   the plane is only reported when the fit residual and a halved-step stability
 *   check both pass.
 */

import { GRAPH3D_LIMITS } from './limits.ts'
import type { EvaluationBudget } from './evaluate.ts'
import { profileOrientation, sectionVolume, sweepSections, type ProfilePoint, type SweepSection } from './revolutionSections.ts'
export type { ProfilePoint } from './revolutionSections.ts'

export type Calculus3DStatus =
  | 'ordinary'
  | 'partial'
  | 'undefined'
  | 'divergent'
  | 'unresolved'
  | 'unsupported'
  | 'range-exceeded'

const QUADRATURE_NODE_OFFSET = Math.sqrt(1 / 3) / 2
const INTEGRAL_MAX_GRID = 130
// The small independent lattice and AST checks are run only when the integration
// grids would otherwise accept an answer. Keep both costs fixed across refinements.
const FEATURE_BOXES = 8
const FEATURE_STEPS = 17

const REVOLUTION_TOLERANCE = 5e-6
const MAX_REVOLUTION_GRID = 1536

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
  /** Fraction of quadrature nodes where f was undefined. */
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

interface DoubleIntegralOptions {
  start?: number
  passes?: number
  /** Optional real-field enclosure supplied by the product's compiled expression. */
  enclose?: (rect: Rectangle3) => readonly [number, number] | null
}

/**
 * Composite two-point Gauss rules in each dimension. The independently sized
 * grid (n + 2) cannot share all the period aliases of the doubling grid. Both
 * sizes stay even, so common symmetric axis crossings are exact cell edges.
 * Compare signed AND absolute volumes, both grids, and the previous independent
 * grid. Independently placed point witnesses and optional expression enclosures
 * can veto falsely flat sampling. They are safeguards, not a quadrature error
 * bound or a proof that every arbitrarily narrow feature was found.
 */
export function doubleIntegral(
  field: (x: number, y: number) => number,
  rect: Rectangle3,
  budget: EvaluationBudget,
  options: DoubleIntegralOptions = {},
): DoubleIntegralResult {
  const defaultStart = GRAPH3D_LIMITS.constructionIntegralStart
  const requested = options.start ?? defaultStart
  const start = Number.isFinite(requested) ? Math.min(48, Math.max(4, 2 * Math.round(requested / 2))) : defaultStart
  const requestedPasses = options.passes ?? GRAPH3D_LIMITS.constructionIntegralPasses
  const passes = Number.isFinite(requestedPasses) ? Math.min(5, Math.max(1, Math.floor(requestedPasses))) : GRAPH3D_LIMITS.constructionIntegralPasses
  let evaluations = 0
  const incomplete = (status: DoubleIntegralResult['status'], cells = 0, undefinedFraction = 0): DoubleIntegralResult => ({
    signed: NaN, geometric: NaN, status, undefinedFraction, cells, evaluations, converged: false,
  })
  if (!isFinitePositiveRect(rect)) return incomplete('undefined', 0, 1)
  const width = rect.x.max - rect.x.min
  const height = rect.y.max - rect.y.min
  if (!Number.isFinite(width * height) || width * height === 0) return incomplete('range-exceeded')
  const area = width * height
  const emptyExtents = () => ({
    lo: new Float64Array(FEATURE_BOXES ** 2).fill(Infinity),
    hi: new Float64Array(FEATURE_BOXES ** 2).fill(-Infinity),
  })
  const featureIndex = (x: number, y: number) =>
    Math.min(FEATURE_BOXES - 1, Math.floor(x * FEATURE_BOXES)) * FEATURE_BOXES +
    Math.min(FEATURE_BOXES - 1, Math.floor(y * FEATURE_BOXES))
  const recordExtent = (extents: ReturnType<typeof emptyExtents>, index: number, value: number) => {
    extents.lo[index] = Math.min(extents.lo[index], value)
    extents.hi[index] = Math.max(extents.hi[index], value)
  }
  type Pass = {
    signed: number
    geometric: number
    undefinedFraction: number
    cells: number
    extents: ReturnType<typeof emptyExtents> | null
  }
  let rangeExceeded = false
  const checkedEnclosure = (box: Rectangle3) => budget.inspect() ? options.enclose?.(box) : undefined
  const sample = (x: number, y: number) => {
    evaluations += 1
    const value = field(x, y)
    if (options.enclose && Math.abs(value) === Infinity) {
      // A real finite expression can exceed IEEE representation (exp(1000)).
      // An actual pole (division by zero) has no enclosure at that point.
      const bounds = checkedEnclosure({ x: { min: x, max: x }, y: { min: y, max: y } })
      rangeExceeded ||= bounds?.[0] === value && bounds?.[1] === value
    }
    return value
  }
  const grid = (n: number, trackFeatures = false): Pass | null => {
    const dx = width / n
    const dy = height / n
    const count = 4 * n * n
    const weight = area / count
    if (weight === 0) { rangeExceeded = true; return null }
    const extents = trackFeatures ? emptyExtents() : null
    let signed = 0
    let geometric = 0
    let missing = 0
    const nodes = Array.from({ length: 2 * n }, (_, i) =>
      Math.floor(i / 2) + 0.5 + (i % 2 ? QUADRATURE_NODE_OFFSET : -QUADRATURE_NODE_OFFSET))
    const bins = extents && nodes.map(node => Math.floor(node * FEATURE_BOXES / n))
    for (let i = 0; i < nodes.length; i += 1) {
      const x = rect.x.min + nodes[i] * dx
      for (let j = 0; j < nodes.length; j += 1) {
        if (!budget.spend()) return null
        const value = sample(x, rect.y.min + nodes[j] * dy)
        if (rangeExceeded) return null
        if (!Number.isFinite(value)) { missing += 1; continue }
        if (extents && bins) recordExtent(extents, bins[i] * FEATURE_BOXES + bins[j], value)
        // Weight every value before summing, leaving finite arithmetic separate
        // from renderer limits and avoiding unweighted intermediate overflow.
        const term = value * weight
        signed += term
        geometric += Math.abs(term)
      }
    }
    return { signed, geometric, cells: n * n, undefinedFraction: missing / count, extents }
  }

  let witnesses: ReturnType<typeof emptyExtents> | undefined
  let enclosures: (readonly [number, number] | null | undefined)[] | undefined
  const featuresResolved = (pass: Pass): boolean => {
    if (!pass.extents) return false
    if (!witnesses) {
      witnesses = emptyExtents()
      // Closed points on a different lattice, including the edges. These points
      // do not enter the sum.
      for (let i = 0; i <= FEATURE_STEPS; i += 1) for (let j = 0; j <= FEATURE_STEPS; j += 1) {
        if (!budget.spend()) return false
        const fx = i / FEATURE_STEPS
        const fy = j / FEATURE_STEPS
        const value = sample(rect.x.min + fx * width, rect.y.min + fy * height)
        if (rangeExceeded) return false
        if (Number.isFinite(value)) recordExtent(witnesses, featureIndex(fx, fy), value)
      }
      // Odd steps place the points at a different phase; add the exact centre
      // explicitly as it is a common location for symmetric ridges or peaks.
      if (!budget.spend()) return false
      const center = sample(rect.x.min + width / 2, rect.y.min + height / 2)
      if (rangeExceeded) return false
      if (Number.isFinite(center)) recordExtent(witnesses, featureIndex(0.5, 0.5), center)
    }
    if (options.enclose && !enclosures) {
      enclosures = []
      const axis = (index: number, min: number, span: number) => ({
        min: min + span * (index / FEATURE_BOXES),
        max: min + span * ((index + 1) / FEATURE_BOXES),
      })
      for (let i = 0; i < FEATURE_BOXES; i += 1) for (let j = 0; j < FEATURE_BOXES; j += 1) {
        enclosures.push(checkedEnclosure({ x: axis(i, rect.x.min, width), y: axis(j, rect.y.min, height) }))
      }
      if (budget.exceeded) return false
    }

    let possibleMissedContribution = 0
    for (let index = 0; index < pass.extents.lo.length; index += 1) {
      const lo = pass.extents.lo[index]
      const hi = pass.extents.hi[index]
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return false
      // A bounded enclosure can warn about an off-grid peak even when every
      // witness misses it. Ignore unbounded interval arithmetic here: it cannot
      // by itself distinguish a removable gap from a genuine pole.
      const bounded = enclosures?.[index]
      const seen = Math.max(lo - witnesses.lo[index], witnesses.hi[index] - hi)
      const enclosing = Math.max(
        bounded && Number.isFinite(bounded[0]) ? lo - bounded[0] : 0,
        bounded && Number.isFinite(bounded[1]) ? bounded[1] - hi : 0,
      )
      const localMagnitude = Math.max(Math.abs(lo), Math.abs(hi))
      const threshold = Math.max(64 * Number.EPSILON * localMagnitude, 4 * (hi - lo))
      // A point observation is stronger than interval arithmetic. Require
      // an unusually large potential excursion from a bound alone: ordinary
      // interval dependency also loosens bounds for correlated terms such as
      // sin(x)/x near a removable gap.
      const extra = Math.max(
        seen > threshold ? seen : 0,
        enclosing > Math.max(threshold, 4 * localMagnitude) ? enclosing : 0,
      )
      // A veto on poorly resolved features, not an assertion that all values
      // actually attain a probe's extreme over the whole box.
      possibleMissedContribution += extra * (area / FEATURE_BOXES ** 2)
      if (possibleMissedContribution > GRAPH3D_LIMITS.constructionTolerance * pass.geometric) return false
    }
    return true
  }
  const stable = (a: Pass, b: Pass): boolean => {
    // Absolute tolerance at magnitude 1 hides tiny sampled tails of narrow
    // peaks. Scale to the geometric integral, also for near-cancelling signs.
    const tolerance = GRAPH3D_LIMITS.constructionTolerance * Math.max(Number.MIN_VALUE, a.geometric, b.geometric)
    return (
    a.undefinedFraction === 0 && b.undefinedFraction === 0 &&
      Math.abs(a.signed - b.signed) <= tolerance && Math.abs(a.geometric - b.geometric) <= tolerance
    )
  }
  let earlier: Pass | null = null
  const growth: number[] = []
  for (let pass = 0; pass <= passes; pass += 1) {
    const n = Math.min(INTEGRAL_MAX_GRID - 2, start * 2 ** pass)
    const coarse = grid(n)
    const independent = coarse && grid(n + 2, true)
    if (!coarse || !independent) return incomplete(rangeExceeded ? 'range-exceeded' : 'unresolved', earlier?.cells, earlier?.undefinedFraction)
    if (![coarse.signed, coarse.geometric, independent.signed, independent.geometric].every(Number.isFinite)) {
      return incomplete('range-exceeded', independent.cells, independent.undefinedFraction)
    }
    if (coarse.undefinedFraction === 1 && independent.undefinedFraction === 1) {
      // A compiled expression may still have a tiny real domain that these
      // samples missed. Do not call it undefined if the AST allows real points.
      const possibleDomain = options.enclose && checkedEnclosure(rect) !== null
      if (!possibleDomain) return incomplete('undefined', independent.cells, 1)
    }
    if (earlier && stable(independent, coarse) && stable(independent, earlier)) {
      if (featuresResolved(independent)) {
        const { signed, geometric, cells, undefinedFraction } = independent
        return { signed, geometric, cells, undefinedFraction, status: 'ordinary', evaluations, converged: true }
      }
      if (rangeExceeded || budget.exceeded) return incomplete(rangeExceeded ? 'range-exceeded' : 'unresolved', independent.cells)
    }
    growth.push(independent.geometric)
    earlier = independent
    if (n === INTEGRAL_MAX_GRID - 2) break
  }
  if (!earlier) return incomplete('unresolved')
  if (earlier.undefinedFraction === 1) return incomplete('unresolved', earlier.cells, 1)
  if (earlier.undefinedFraction > 0) {
    const { signed, geometric, cells, undefinedFraction } = earlier
    return { signed, geometric, cells, undefinedFraction, status: 'partial', evaluations, converged: false }
  }
  // Repeated scale growth alone cannot distinguish a pole from an unresolved
  // peak. Require supporting local evidence of a nonintegrable boundary
  // singularity, not just a big finite value or disagreement of two estimates.
  if (growth.length >= 4 && growth.slice(-3).every((v, i) => v >= 1.5 * growth[growth.length - 4 + i]) &&
      boundaryPole(field, rect, budget, () => { evaluations += 1 })) {
    return incomplete('divergent', earlier.cells)
  }
  return incomplete('unresolved', earlier.cells)
}

function boundaryPole(field: (x: number, y: number) => number, rect: Rectangle3, budget: EvaluationBudget, counted: () => void): boolean {
  for (const alongX of [true, false]) for (const far of [false, true]) {
    const axis = alongX ? rect.x : rect.y
    const other = alongX ? rect.y : rect.x
    // A line singularity must appear on separate cross-sections and at the
    // boundary itself. Interior or unconfirmed growth remains unresolved.
    let sections = 0
    for (const location of [0.29, 0.71]) {
      const orthogonal = other.min + (other.max - other.min) * location
      const at = (dist: number) => {
        if (!budget.spend()) return NaN
        counted()
        const value = far ? axis.max - dist : axis.min + dist
        return Math.abs(alongX ? field(value, orthogonal) : field(orthogonal, value))
      }
      const endpoint = at(0)
      if (budget.exceeded || Number.isFinite(endpoint)) continue
      const width = axis.max - axis.min
      const samples = [20, 40, 80, 160].map(divisor => at(width / divisor))
      // For a 1/d or stronger pole the values double as d halves; weaker
      // integrable endpoint singularities typically grow more slowly.
      if (samples[0] > 0 && samples.every(Number.isFinite) &&
          samples.slice(1).every((value, index) => value >= 1.99 * samples[index])) sections += 1
    }
    if (sections === 2) return true
  }
  return false
}

export interface RevolutionResult {
  /** Nonnegative volume of the swept geometric union. */
  volume: number
  /** Volume oriented by the profile's x direction and the interval order. */
  signed: number
  status: Calculus3DStatus
  reason: string | null
  samples: number
  evaluations: number
  converged: boolean
  /** The same piecewise-linear union used by the mesher; no unaccepted solid. */
  sections: readonly SweepSection[]
}

/**
 * Measure a planar profile monotone in x. X-axis disks use |y| as radius.
 * Y-axis shells at radius r use the union of the two possible vertical bands:
 * [min(0, y(-r), y(r)), max(0, y(-r), y(r))], omitting an absent side.
 * A constant-x profile has no volume. Reversing x or the interval changes the
 * oriented integral, not the geometric solid.
 */
export function revolutionVolume(
  profile: (t: number) => ProfilePoint,
  from: number,
  to: number,
  axis: 'x' | 'y',
  budget: EvaluationBudget,
  options: { samples?: number; passes?: number } = {},
): RevolutionResult {
  const requestedSamples = options.samples ?? GRAPH3D_LIMITS.constructionRevolutionSamples
  const baseSamples = Number.isFinite(requestedSamples)
    ? Math.min(512, Math.max(16, Math.floor(requestedSamples))) : GRAPH3D_LIMITS.constructionRevolutionSamples
  const requestedPasses = options.passes ?? 4
  const passes = Number.isFinite(requestedPasses) ? Math.min(4, Math.max(1, Math.floor(requestedPasses))) : 4
  let evaluations = 0
  let samples = 0
  const refused = (reason: string, status: Calculus3DStatus = 'unsupported'): RevolutionResult => ({
    volume: NaN, signed: NaN, status, reason, samples, evaluations, converged: false, sections: [],
  })
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) {
    return refused('The revolution interval needs two distinct finite values.')
  }
  if (from > to) {
    const flipped = revolutionVolume(profile, to, from, axis, budget, options)
    return { ...flipped, signed: flipped.signed === 0 ? 0 : -flipped.signed }
  }
  const span = to - from
  if (!Number.isFinite(span)) return refused('The interval exceeds the supported numerical range.', 'range-exceeded')
  const pointAt = (t: number) => {
    if (!budget.spend()) return null
    evaluations += 1
    return profile(t)
  }
  const sample = (n: number) => {
    const points: ProfilePoint[] = []
    for (let i = 0; i <= n; i += 1) {
      const point = pointAt(i === n ? to : from + span * (i / n))
      if (!point) return null
      points.push(point)
    }
    const { direction, issue, defined } = profileOrientation(points)
    const { sections, missing } = sweepSections(points, direction, axis)
    const volume = sections.reduce((sum, section) => sum + sectionVolume(section, axis), 0)
    samples = Math.max(samples, points.length)
    return { sections, missing, direction, issue, defined, volume, pairs: n }
  }

  type Pass = NonNullable<ReturnType<typeof sample>>
  const equivalent = (a: Pass, b: Pass): boolean => (
    a.direction === b.direction && a.missing === 0 && b.missing === 0 &&
    Math.abs(a.volume - b.volume) <=
      REVOLUTION_TOLERANCE * Math.max(Number.MIN_VALUE, a.volume, b.volume)
  )
  const accepted = (pass: Pass, status: 'ordinary' | 'partial'): RevolutionResult => ({
    volume: pass.volume,
    signed: pass.volume === 0 ? 0 : pass.direction * pass.volume,
    status, samples, evaluations, converged: status === 'ordinary',
    reason: status === 'partial' ? 'Part of the profile is undefined; only the sampled, defined bands are shown.' : null,
    sections: pass.sections,
  })
  const growth: number[] = []
  let previous: Pass | null = null
  for (let level = 0; level <= passes; level += 1) {
    const n = Math.min(MAX_REVOLUTION_GRID, baseSamples * 2 ** level)
    const pass = sample(n)
    if (!pass) break
    if (pass.issue) return refused(pass.issue)
    if (!Number.isFinite(pass.volume)) return refused('The swept volume exceeds the supported numerical range.', 'range-exceeded')
    if (previous && equivalent(previous, pass)) {
      // A doubled grid repeats the same phases. Before trusting agreement,
      // require the adjacent, coprime cell count as well, including for a zero result.
      const offset = sample(n + 1)
      if (!offset) break
      if (offset.issue) return refused(offset.issue)
      if (!Number.isFinite(offset.volume)) return refused('The swept volume exceeds the supported numerical range.', 'range-exceeded')
      if (equivalent(pass, offset)) return accepted(pass, 'ordinary')
    }
    previous = pass
    growth.push(pass.volume)
    if (n === MAX_REVOLUTION_GRID) break
  }

  // Growth of a weighted integrand near an actual undefined endpoint supports
  // a divergence warning; a large finite radius alone does not.
  const endpointPole = (nearEnd: boolean): boolean => {
    const endpoint = nearEnd ? to : from
    const approach = nearEnd ? -1 : 1
    const edge = pointAt(endpoint)
    if (!edge || !Number.isFinite(edge.x) || Number.isFinite(edge.y)) return false
    const weights = [24, 48, 96, 192].map(divisor => {
      const d = span / divisor
      const inner = pointAt(endpoint + approach * d)
      const next = pointAt(endpoint + approach * (d * 1.1))
      if (!inner || !next || ![inner.x, inner.y, inner.z, next.x].every(Number.isFinite)) return NaN
      const speed = Math.abs(next.x - inner.x) / (0.1 * d)
      const weight = axis === 'x' ? inner.y ** 2 : Math.abs(inner.x * inner.y)
      return weight * speed
    })
    return weights[0] > 0 && weights.every(Number.isFinite) &&
      weights.slice(1).every((weight, index) => weight >= 1.99 * weights[index])
  }
  if (growth.length >= 3 && growth.slice(-2).every((value, index) =>
    Number.isFinite(value) && value >= 1.3 * growth[growth.length - 3 + index],
  ) && (endpointPole(false) || endpointPole(true))) {
    return refused('Independent endpoint checks suggest a divergent swept volume.', 'divergent')
  }

  if (!budget.exceeded && previous) {
    if (!previous.defined || previous.missing === previous.pairs) {
      return refused('The profile is undefined over this interval.', 'undefined')
    }
    if (previous.missing > 0) return accepted(previous, 'partial')
  }
  return refused(budget.exceeded
    ? 'The work budget ran out before the swept volume could be verified.'
    : 'Insufficient resolution for a reliable swept volume. Narrow the interval or simplify the profile.',
  'unresolved')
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
