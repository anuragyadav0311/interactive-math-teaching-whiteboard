/**
 * The framing a new card opens with when its range mode is `auto`.
 *
 * Sampling happens over the declared domain, not the stored window, so the frame
 * is a property of the mathematics and not of whatever the default view happened
 * to be. Everything else — equal scale, the inner plot box, the clamp — is the
 * same machinery the Fit button uses, so the first frame and every later fit
 * agree with each other.
 */

import type { GraphSpec } from '../types/graph.ts'
import { visibleRuns } from './clip.ts'
import { fitViewToContent, fitViewToSpec } from './fit.ts'
import { GRAPH_LIMITS } from './limits.ts'
import { sampleGraph } from './sampler.ts'
import { plotBoxFor } from './scene.ts'
import { viewRangeMode } from './spec.ts'

/** Padding as a fraction of the content span, so a steep curve does not touch the edge. */
const FRAME_PADDING = 0.08

export function frameNewGraph(spec: GraphSpec): GraphSpec {
  if (viewRangeMode(spec.view) !== 'auto') return spec
  if (spec.definition.curves.some(curve => curve.independentVariable === 'y')) {
    const view = fitViewToSpec(spec, plotBoxFor(spec.placement))
    return view ? { ...spec, view } : spec
  }
  const domain = spec.definition.domain
  const sampled = sampleGraph(
    { ...spec, view: { ...spec.view, xMin: domain.min, xMax: domain.max } },
    spec.placement.width,
  )
  const yLimit = GRAPH_LIMITS.maxAbsYView
  const sampleView = { ...spec.view, yMin: -yLimit, yMax: yLimit }
  let xMin = Infinity
  let xMax = -Infinity
  let yMin = Infinity
  let yMax = -Infinity
  for (const series of sampled.curves) {
    for (const run of visibleRuns(series.runs, sampleView)) {
      for (const point of run.points) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
        if (point.x < xMin) xMin = point.x
        if (point.x > xMax) xMax = point.x
        if (point.y < yMin) yMin = point.y
        if (point.y > yMax) yMax = point.y
      }
    }
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) return spec

  const view = fitViewToContent({
    view: spec.view,
    content: { xMin, xMax, yMin, yMax },
    plot: plotBoxFor(spec.placement),
    equalScale: spec.view.lockAspect,
    padding: FRAME_PADDING,
  })
  return { ...spec, view }
}
