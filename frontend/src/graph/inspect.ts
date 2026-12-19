/**
 * Coordinate inspection — where a click lands on a drawn curve, and how that
 * point is described.
 *
 * Deliberately pure and DOM-free, like `scene.ts`, so the interesting cases
 * (a pole, two curves crossing, a click on blank paper) are asserted without a
 * browser.
 *
 * The hit test is against **rendered segments**, not stored samples. That
 * distinction is the whole module:
 *
 * - A sample is wherever the sampler happened to step. With 2000 samples across
 *   a 20-unit window the nearest one can be a quarter of a pixel away, but at a
 *   200-unit window it is several pixels away — so "snap to nearest sample"
 *   reports a coordinate that is not where the user clicked, and the error grows
 *   exactly when the curve is coarsest.
 * - A rendered segment is a straight line between two samples, which is what the
 *   SVG actually draws. Projecting onto it and interpolating gives the point the
 *   user is pointing at, at any zoom, for the same tolerance in screen pixels.
 */

import { curveEquation } from './orientation.ts'
import { clipSegment } from './clip.ts'
import type { SampledGraph } from './sampler.ts'
import type { GraphCurve, GraphSpec } from '../types/graph.ts'

export interface PlotBox {
  x: number
  y: number
  width: number
  height: number
}

export interface CurveHit {
  curveId: string
  /** Human name for the curve, so a hit among several is unambiguous. */
  label: string
  /** The point on the rendered curve, in graph data coordinates. */
  x: number
  y: number
  /** Distance from the pointer to the curve, in scene units. */
  distance: number
  /** Where the hit sits inside the plot, in scene units (already clipped). */
  px: number
  py: number
}

export interface HitTestInput {
  sampled: SampledGraph
  spec: GraphSpec
  plot: PlotBox
  /** Pointer position in scene units, relative to the SVG's top-left corner. */
  px: number
  py: number
  /** Hit tolerance in scene units — see `sceneTolerance`. */
  tolerance: number
}

/**
 * Convert a screen-pixel tolerance into scene units.
 *
 * The card is scaled by the board zoom, so one scene unit is `scale` screen
 * pixels. Dividing here is what keeps a 14 px target feeling like 14 px whether
 * the board is at 25 % or 400 %, and it is the reason the tolerance is not a
 * constant in the plot's own coordinate space.
 */
export function sceneTolerance(tolerancePx: number, scale: number): number {
  const safe = scale > 0 && Number.isFinite(scale) ? scale : 1
  return tolerancePx / safe
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/** Is a scene-space point inside the plot rectangle (with optional slack)? */
function insidePlot(plot: PlotBox, px: number, py: number, slack = 0): boolean {
  return (
    px >= plot.x - slack &&
    px <= plot.x + plot.width + slack &&
    py >= plot.y - slack &&
    py <= plot.y + plot.height + slack
  )
}

function labelFor(curve: GraphCurve): string {
  const label = curve.label?.trim()
  return label && label.length > 0 ? label : curveEquation(curve)
}

/**
 * The nearest point on any rendered curve, or `null` when the pointer is not
 * near one.
 *
 * `null` is a real answer, not a failure: blank graph paper must not produce a
 * coordinate, because a coordinate there would be a claim about a function that
 * is not drawn at that spot.
 */
export function findNearestCurve(input: HitTestInput): CurveHit | null {
  const { sampled, spec, plot, px, py, tolerance } = input
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null
  if (!Number.isFinite(tolerance) || tolerance <= 0) return null
  if (plot.width <= 0 || plot.height <= 0) return null
  // Pointing into the margin is pointing away from the plot. The clip path would
  // hide anything there anyway, so a hit would describe invisible ink.
  if (!insidePlot(plot, px, py, tolerance)) return null

  const view = spec.view
  const xSpan = view.xMax - view.xMin
  const ySpan = view.yMax - view.yMin
  if (!Number.isFinite(xSpan) || !Number.isFinite(ySpan) || xSpan === 0 || ySpan === 0) return null

  const toX = (x: number) => plot.x + ((x - view.xMin) / xSpan) * plot.width
  const toY = (y: number) => plot.y + ((view.yMax - y) / ySpan) * plot.height

  let best: CurveHit | null = null

  for (const series of sampled.curves) {
    if (series.error) continue
    const curve = spec.definition.curves.find((item) => item.id === series.curveId)
    if (!curve || !curve.visible) continue

    for (const run of series.runs) {
      // `scene.ts` skips runs shorter than two points, so they draw nothing and
      // must not be hittable either.
      if (run.points.length < 2) continue

      for (let index = 0; index < run.points.length - 1; index += 1) {
        const segment = clipSegment(run.points[index], run.points[index + 1], view)
        if (!segment) continue
        const [a, b] = segment
        const ax = toX(a.x)
        const ay = toY(a.y)
        const bx = toX(b.x)
        const by = toY(b.y)

        const dx = bx - ax
        const dy = by - ay
        const lengthSquared = dx * dx + dy * dy
        // A zero-length segment is a single pixel; treat it as a point.
        const t = lengthSquared > 0 ? clamp01(((px - ax) * dx + (py - ay) * dy) / lengthSquared) : 0

        const hitX = ax + t * dx
        const hitY = ay + t * dy
        const distance = Math.hypot(hitX - px, hitY - py)
        if (distance > tolerance) continue
        // The drawn curve is clipped to the plot; never report a point that the
        // clip path hides.
        if (!insidePlot(plot, hitX, hitY)) continue
        if (best && distance >= best.distance) continue

        best = {
          curveId: series.curveId,
          label: labelFor(curve),
          // Interpolate in data space at the same parameter, which is exact
          // because the data→scene mapping is affine.
          x: a.x + t * (b.x - a.x),
          y: a.y + t * (b.y - a.y),
          distance,
          px: hitX,
          py: hitY,
        }
      }
    }
  }

  return best
}

/**
 * Where a named curve sits at a given `x`, from the geometry that is drawn.
 *
 * A pinned point is stored as `(curveId, x)` rather than as a pixel or as a
 * frozen `(x, y)` pair, and this is why: the pin then survives panning, zooming,
 * resizing the card and changing a parameter. Its `y` is re-read from the current
 * curve every render, so a slider drag moves the dot along the curve instead of
 * leaving it behind. When the curve no longer passes through that `x` — deleted,
 * hidden, or now undefined there — this returns `null` and the pin disappears,
 * which is honest: there is nothing to point at.
 */
export function pointOnCurveAt(
  sampled: SampledGraph,
  curveId: string,
  independent: number,
): { x: number; y: number } | null {
  if (!Number.isFinite(independent)) return null
  const series = sampled.curves.find((curve) => curve.curveId === curveId)
  if (!series || series.error) return null

  const variable = series.independentVariable ?? 'x'
  const dependent = variable === 'x' ? 'y' : 'x'
  for (const run of series.runs) {
    for (let index = 0; index < run.points.length - 1; index += 1) {
      const a = run.points[index]
      const b = run.points[index + 1]
      const low = Math.min(a[variable], b[variable])
      const high = Math.max(a[variable], b[variable])
      if (independent < low || independent > high) continue
      const span = b[variable] - a[variable]
      if (span === 0) return { x: a.x, y: a.y }
      const t = (independent - a[variable]) / span
      const value = a[dependent] * (1 - t) + t * b[dependent]
      return variable === 'x' ? { x: independent, y: value } : { x: value, y: independent }
    }
  }
  return null
}

/**
 * A coordinate a person can read, at a precision that suits its magnitude.
 *
 * A fixed two decimals is wrong at both ends: `(0.00, 0.00)` for a curve near the
 * origin and `(12345.68, -3.00)` for one far out. This keeps roughly four
 * significant digits and drops the trailing zeros that make a read-out look
 * machine-generated.
 *
 * The *displayed* string is only for display — the pinned value keeps the full
 * double, and `exactCoordinate` is what a screen reader and the copy action use.
 */
export function formatCoordinate(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'

  const magnitude = Math.abs(value)
  if (magnitude >= 1e5 || magnitude < 1e-4) {
    // Exponential is shorter than a string of zeros, and rounding to three
    // significant digits still distinguishes neighbouring samples.
    return value.toExponential(2).replace('e+', 'e')
  }

  const decimals = Math.min(6, Math.max(0, 3 - Math.floor(Math.log10(magnitude))))
  const rounded = Number(value.toFixed(decimals))
  return String(rounded === 0 ? 0 : rounded)
}

/** Full precision, for assistive text and copying — never for the badge. */
export function exactCoordinate(value: number): string {
  if (!Number.isFinite(value)) return 'undefined'
  return String(Number(value.toPrecision(12)))
}

/** The badge text for a hit: `(x, y)`. */
export function formatHit(hit: Pick<CurveHit, 'x' | 'y'>): string {
  return `(${formatCoordinate(hit.x)}, ${formatCoordinate(hit.y)})`
}

/** The full-precision sentence a screen reader announces for a pinned point. */
export function describeHit(hit: Pick<CurveHit, 'x' | 'y' | 'label'>): string {
  return `Pinned point on ${hit.label} at x = ${exactCoordinate(hit.x)}, y = ${exactCoordinate(hit.y)}.`
}
