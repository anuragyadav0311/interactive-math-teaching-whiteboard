/**
 * Framing a 2D graph: content bounds, the plot's shape, and apparent slope.
 *
 * A graph card is almost never square, and the old fit set the x window to the
 * domain and the y window to the content's height. Those two spans were then
 * stretched independently across a plot that is wider than it is tall, so one
 * unit of x occupied more pixels than one unit of y. `y = x` came out flatter
 * than 45° — the apparent slope change the owner reported — and it was an
 * artefact of the framing, not of the mathematics.
 *
 * The rule here is one number: units per pixel, the same on both axes. Fit
 * computes the content bounds, converts them to a scale, and expands whichever
 * axis has room to spare so that both agree. Nothing is ever cropped to make
 * the arithmetic work.
 */

import type { GraphSpec, GraphView } from '../types/graph.ts'
import { clampView } from './spec.ts'
import { GRAPH_LIMITS } from './limits.ts'
import { sampleGraph } from './sampler.ts'
import { independentVariable } from './orientation.ts'
import { visibleRuns } from './clip.ts'

export interface ContentBounds {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export interface PlotSize {
  width: number
  height: number
}

export interface FitInput {
  view: GraphView
  content: ContentBounds
  plot: PlotSize
  /**
   * `true` keeps equal units per pixel (the default). `false` stretches each
   * axis to fill the plot independently, which is what a teacher may want to
   * compare two very different magnitudes — and which distorts apparent angles.
   */
  equalScale: boolean
  /** Fraction of each span added as breathing room. */
  padding?: number
}

/** Units of x per pixel of plot width, for a given view. */
export function unitsPerPixelX(view: GraphView, plot: PlotSize): number {
  return (view.xMax - view.xMin) / Math.max(1, plot.width)
}

/** Units of y per pixel of plot height, for a given view. */
export function unitsPerPixelY(view: GraphView, plot: PlotSize): number {
  return (view.yMax - view.yMin) / Math.max(1, plot.height)
}

/**
 * True when one unit of x and one unit of y occupy the same number of pixels,
 * within a relative tolerance. This is what "the slope looks right" means.
 */
export function hasEqualScale(
  view: GraphView,
  plot: PlotSize,
  tolerance = 1e-6,
): boolean {
  const x = unitsPerPixelX(view, plot)
  const y = unitsPerPixelY(view, plot)
  const largest = Math.max(Math.abs(x), Math.abs(y))
  if (largest === 0 || !Number.isFinite(largest)) return false
  return Math.abs(x - y) / largest <= tolerance
}

function expand(span: number, padding: number): number {
  // A flat curve has no span to pad; give it a unit so it is not a degenerate
  // window of zero height, which no viewport can show.
  return span > 1e-9 ? span * (1 + 2 * padding) : 2
}

/**
 * Fit a view to content.
 *
 * With `equalScale`, both axes are given the coarser of the two scales — the
 * one that needs more room — so the axis with spare room expands and the
 * content stays entirely visible. Without it, each axis fills the plot, and the
 * caller has said that distorting angles is acceptable.
 */
export function fitViewToContent(input: FitInput): GraphView {
  const { view, content, plot, equalScale } = input
  const padding = input.padding ?? 0.08

  const xSpan = expand(content.xMax - content.xMin, padding)
  const ySpan = expand(content.yMax - content.yMin, padding)
  const xCentre = (content.xMin + content.xMax) / 2
  const yCentre = (content.yMin + content.yMax) / 2

  let xMin = xCentre - xSpan / 2
  let xMax = xCentre + xSpan / 2
  let yMin = yCentre - ySpan / 2
  let yMax = yCentre + ySpan / 2

  if (equalScale) {
    const width = Math.max(1, plot.width)
    const height = Math.max(1, plot.height)
    const perPixel = Math.max(xSpan / width, ySpan / height)
    const targetX = perPixel * width
    const targetY = perPixel * height
    xMin = xCentre - targetX / 2
    xMax = xCentre + targetX / 2
    yMin = yCentre - targetY / 2
    yMax = yCentre + targetY / 2
  }

  return clampView({ ...view, xMin, xMax, yMin, yMax })
}

/**
 * Frame a whole graph: the whole declared domain across, and the range its
 * curves actually occupy vertically.
 *
 * Shared by the board card's Fit button and the editor's preview so "Fit" means
 * the same thing in both places. Returns `null` when nothing is drawable, which
 * lets the caller fall back to the default window instead of fitting to empty
 * bounds.
 */
export function fitViewToSpec(spec: GraphSpec, plot: { width: number; height: number }): GraphView | null {
  const visible = spec.definition.curves.filter(curve => curve.visible)
  if (visible.some(curve => independentVariable(curve) === 'y')) {
    const domain = spec.definition.domain
    const view = { ...spec.view, xMin: domain.min, xMax: domain.max, yMin: domain.min, yMax: domain.max }
    const sampled = sampleGraph({ definition: spec.definition, view }, plot.width, plot.height)
    const limit = GRAPH_LIMITS.maxAbsYView
    const clipView = { ...view, xMin: -limit, xMax: limit, yMin: -limit, yMax: limit }
    const points = sampled.curves.flatMap(curve => visibleRuns(curve.runs, clipView).flatMap(run => run.points))
    if (!points.length) return null
    const xs = points.map(point => point.x)
    const ys = points.map(point => point.y)
    if (visible.some(curve => independentVariable(curve) === 'x')) xs.push(domain.min, domain.max)
    ys.push(domain.min, domain.max)
    return fitViewToContent({ view: spec.view, content: { xMin: Math.min(...xs), xMax: Math.max(...xs), yMin: Math.min(...ys), yMax: Math.max(...ys) }, plot, equalScale: spec.view.lockAspect })
  }
  const domain = spec.definition.domain
  const sampled = sampleGraph(
    { ...spec, view: { ...spec.view, xMin: domain.min, xMax: domain.max } },
    Math.max(1, plot.width),
  )
  const yLimit = GRAPH_LIMITS.maxAbsYView
  const sampleView = { ...spec.view, yMin: -yLimit, yMax: yLimit }
  let minY = Infinity
  let maxY = -Infinity
  for (const series of sampled.curves) {
    for (const run of visibleRuns(series.runs, sampleView)) {
      for (const point of run.points) {
        if (!Number.isFinite(point.y)) continue
        if (point.y < minY) minY = point.y
        if (point.y > maxY) maxY = point.y
      }
    }
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) return null
  return fitViewToContent({
    view: spec.view,
    content: { xMin: domain.min, xMax: domain.max, yMin: minY, yMax: maxY },
    plot,
    equalScale: spec.view.lockAspect,
  })
}
