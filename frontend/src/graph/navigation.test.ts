import { describe, expect, it } from 'vitest'
import { sampleGraph, samplingInterval } from './sampler.ts'
import { buildScene } from './scene.ts'
import { clampView, createCurve, createGraphSpec, DEFAULT_VIEW } from './spec.ts'
import { GRAPH_LIMITS } from './limits.ts'
import type { GraphSpec, GraphView } from '../types/graph.ts'

/**
 * Continuous navigation.
 *
 * The contract these tests pin down is the one `docs/graphs.md` describes, and it
 * is subtle enough that it was documented wrong for a while:
 *
 * - `definition.domain` is the **declared sampling interval**. It is a floor, not
 *   a clip: panning past it reveals more of the same function.
 * - Where a curve *ends* is decided by the function (a non-finite sample or a
 *   pole), never by the declared interval.
 * - The window itself is display state, repaired rather than refused, so no
 *   amount of zooming can make the projection divide by zero.
 */

const SIZE = { width: 480, height: 360 }

function specFor(expressions: string[], view?: Partial<GraphView>): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) =>
        createCurve(index, expression, { id: `cur_${index}` }),
      ),
    },
    view: { ...base.view, ...view },
  }
}

describe('the sampled interval', () => {
  it('follows the visible window, so what is drawn is what is sampled', () => {
    expect(samplingInterval({ min: -10, max: 10 }, { xMin: -10, xMax: 10 })).toEqual({
      min: -10,
      max: 10,
    })
    // Panning right past the declared domain: the interval follows the window
    // instead of dragging 98 % of the sample budget along with it.
    expect(samplingInterval({ min: -10, max: 10 }, { xMin: 0, xMax: 40 })).toEqual({
      min: 0,
      max: 40,
    })
    // Zooming into a window narrower than the declared domain samples only it.
    expect(samplingInterval({ min: -10, max: 10 }, { xMin: -1, xMax: 1 })).toEqual({
      min: -1,
      max: 1,
    })
  })

  it('never exceeds the absolute bound the server enforces', () => {
    const interval = samplingInterval(
      { min: -10, max: 10 },
      { xMin: -5_000_000, xMax: 5_000_000 },
    )
    expect(interval.min).toBe(-GRAPH_LIMITS.maxAbsDomain)
    expect(interval.max).toBe(GRAPH_LIMITS.maxAbsDomain)
  })

  it('falls back to the declared domain when the window is unusable', () => {
    expect(samplingInterval({ min: -3, max: 7 }, { xMin: Number.NaN, xMax: 7 })).toEqual({
      min: -3,
      max: 7,
    })
    expect(samplingInterval({ min: -3, max: 7 }, { xMin: 5, xMax: 5 })).toEqual({
      min: -3,
      max: 7,
    })
  })

  it('falls back to a default when the declared domain is unusable too', () => {
    const interval = samplingInterval({ min: 5, max: 5 }, { xMin: Number.NaN, xMax: 5 })
    expect(interval.max).toBeGreaterThan(interval.min)
    expect(Number.isFinite(interval.min)).toBe(true)
  })
})

describe('panning into a region that was not initially visible', () => {
  it('draws the curve there instead of an empty plot', () => {
    // The default spec declares [-10, 10]; the window is far to the right of it.
    const spec = specFor(['x^2'], { xMin: 100, xMax: 120, yMin: 9000, yMax: 15000 })
    const sampled = sampleGraph(spec, SIZE.width)
    const scene = buildScene(spec, sampled, SIZE)
    expect(scene.paths).toHaveLength(1)
    expect(scene.hasContent).toBe(true)

    // Every drawn point lies inside the visible window, which is what "the curve
    // continues to appear as you pan" has to mean concretely.
    const points = sampled.curves[0].runs.flatMap((run) => run.points)
    expect(points.length).toBeGreaterThan(100)
    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(100)
      expect(point.x).toBeLessThanOrEqual(120)
    }
  })

  it('keeps the resolution it had before the pan', () => {
    // The regression this guards: sampling the union of the declared domain and
    // the window gave a far pan ~18 points across the visible 20 units, and the
    // curve visibly coarsened.
    const near = sampleGraph(specFor(['x'], { xMin: 0, xMax: 20, yMin: 0, yMax: 20 }), SIZE.width)
    const far = sampleGraph(specFor(['x'], { xMin: 1000, xMax: 1020, yMin: 1000, yMax: 1020 }), SIZE.width)
    expect(far.curves[0].runs[0].points.length).toBe(near.curves[0].runs[0].points.length)
  })

  it('keeps the grid and ticks on the visible range after a far pan', () => {
    const spec = specFor(['x'], { xMin: 1000, xMax: 1010, yMin: 1000, yMax: 1010 })
    const scene = buildScene(spec, sampleGraph(spec, SIZE.width), SIZE)
    const labels = scene.ticks.map((tick) => Number(tick.text))
    expect(labels.length).toBeGreaterThan(0)
    // Every label is a round number inside the window; none of them is the
    // origin, which is 1000 units away.
    for (const value of labels) {
      expect(value).toBeGreaterThanOrEqual(1000)
      expect(value).toBeLessThanOrEqual(1010)
    }
  })

  it('still breaks 1/x where it is undefined, however far you pan', () => {
    const spec = specFor(['1/x'])
    const sampled = sampleGraph(spec, SIZE.width)
    expect(sampled.curves[0].runs).toHaveLength(2)
  })

  it('does not let a pan widen the window past the sampling budget', () => {
    const spec = specFor(['sin(x)', 'cos(x)', 'x', 'x^2', 'sqrt(abs(x))', '1/(1+x^2)'], {
      xMin: -900_000,
      xMax: 900_000,
    })
    const sampled = sampleGraph(spec, SIZE.width)
    expect(sampled.sampleCount).toBeLessThanOrEqual(8000)
    expect(sampled.sampleCount).toBeGreaterThan(0)
  })
})

describe('zooming cannot distort the plot', () => {
  /** The wheel handler's own step, repeated. */
  const zoomAxis = (min: number, max: number, anchor: number, factor: number) => ({
    min: anchor + (min - anchor) * factor,
    max: anchor + (max - anchor) * factor,
  })

  it('survives five hundred zoom-in notches on one spot', () => {
    let view: GraphView = { ...createGraphSpec().view }
    for (let index = 0; index < 500; index += 1) {
      const x = zoomAxis(view.xMin, view.xMax, 1, 1 / 1.12)
      const y = zoomAxis(view.yMin, view.yMax, 1, 1 / 1.12)
      view = clampView({ ...view, xMin: x.min, xMax: x.max, yMin: y.min, yMax: y.max })
    }
    expect(view.xMax - view.xMin).toBeGreaterThanOrEqual(GRAPH_LIMITS.minDomainWidth)
    expect(view.yMax - view.yMin).toBeGreaterThanOrEqual(GRAPH_LIMITS.minDomainWidth)

    const spec = specFor(['x^2'], view)
    const scene = buildScene(spec, sampleGraph(spec, SIZE.width), SIZE)
    // A degenerate window used to produce a path full of `NaN` and silently
    // nothing drew.
    for (const path of scene.paths) {
      expect(path.d).not.toContain('NaN')
      expect(path.d).not.toContain('Infinity')
    }
  })

  it('survives five hundred zoom-out notches', () => {
    let view: GraphView = { ...createGraphSpec().view }
    for (let index = 0; index < 500; index += 1) {
      const x = zoomAxis(view.xMin, view.xMax, 0, 1.12)
      const y = zoomAxis(view.yMin, view.yMax, 0, 1.12)
      view = clampView({ ...view, xMin: x.min, xMax: x.max, yMin: y.min, yMax: y.max })
    }
    expect(view.xMax - view.xMin).toBeLessThanOrEqual(GRAPH_LIMITS.maxDomainWidth)
    expect(view.xMin).toBeGreaterThanOrEqual(-GRAPH_LIMITS.maxAbsDomain)
    expect(view.xMax).toBeLessThanOrEqual(GRAPH_LIMITS.maxAbsDomain)
  })
})

describe('clampView repairs a window instead of refusing it', () => {
  it('fixes a degenerate window', () => {
    const clamped = clampView({ ...DEFAULT_VIEW, xMin: 5, xMax: 5, yMin: 9, yMax: 1 })
    expect(clamped.xMax).toBeGreaterThan(clamped.xMin)
    expect(clamped.yMax).toBeGreaterThan(clamped.yMin)
  })

  it('fixes a non-finite window', () => {
    const clamped = clampView({
      ...DEFAULT_VIEW,
      xMin: Number.NaN,
      xMax: Number.POSITIVE_INFINITY,
      yMin: Number.NEGATIVE_INFINITY,
      yMax: Number.NaN,
    })
    for (const value of [clamped.xMin, clamped.xMax, clamped.yMin, clamped.yMax]) {
      expect(Number.isFinite(value)).toBe(true)
    }
    expect(clamped.xMax).toBeGreaterThan(clamped.xMin)
    expect(clamped.yMax).toBeGreaterThan(clamped.yMin)
  })

  it('keeps a window that is already valid exactly as it is', () => {
    const view = { ...DEFAULT_VIEW, xMin: 2, xMax: 8, yMin: -3, yMax: 4 }
    expect(clampView(view)).toEqual(view)
  })

  it('does not push a side past the absolute bound when growing near it', () => {
    const clamped = clampView({
      ...DEFAULT_VIEW,
      xMin: GRAPH_LIMITS.maxAbsDomain - 0.0000001,
      xMax: GRAPH_LIMITS.maxAbsDomain,
      yMin: -1,
      yMax: 1,
    })
    expect(clamped.xMax).toBeLessThanOrEqual(GRAPH_LIMITS.maxAbsDomain)
    expect(clamped.xMax).toBeGreaterThan(clamped.xMin)
  })
})
