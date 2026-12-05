/**
 * Probe: coordinate picking accuracy.
 *
 * Clicks are placed exactly on the rendered polyline (computed from the same
 * projection the renderer uses) and the reported coordinate is compared with the
 * true value of the function. Measures error under pan, zoom, parameter change
 * and with several curves present.
 */

import { describe, expect, it } from 'vitest'
import { sampleGraph } from '../../../frontend/src/graph/sampler.ts'
import { findNearestCurve, pointOnCurveAt, sceneTolerance } from '../../../frontend/src/graph/inspect.ts'
import { createGraphSpec } from '../../../frontend/src/graph/spec.ts'
import type { GraphCurve, GraphSpec, GraphView } from '../../../frontend/src/types/graph.ts'

const PLOT = { x: 40, y: 20, width: 440, height: 300 }

function curve(expression: string, id: string): GraphCurve {
  return { id, expression, visible: true, style: { color: '#2563eb', width: 2, dash: 'solid' } }
}

function specWith(expressions: string[], view: Partial<GraphView> = {}): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    definition: {
      ...base.definition,
      parameters: [],
      curves: expressions.map((expression, index) => curve(expression, `cur_${index}`)),
    },
    view: { ...base.view, ...view },
  }
}

function project(spec: GraphSpec, x: number, y: number) {
  const view = spec.view
  const xSpan = view.xMax - view.xMin
  const ySpan = view.yMax - view.yMin
  return {
    px: PLOT.x + ((x - view.xMin) / xSpan) * PLOT.width,
    py: PLOT.y + ((view.yMax - y) / ySpan) * PLOT.height,
  }
}

/** Click on the curve at a given x, then report what the pick says. */
function pickAt(spec: GraphSpec, x: number, truth: (x: number) => number) {
  const sampled = sampleGraph(spec, PLOT.width)
  const y = truth(x)
  const { px, py } = project(spec, x, y)
  const hit = findNearestCurve({
    sampled,
    spec,
    plot: PLOT,
    px,
    py,
    tolerance: sceneTolerance(14, 1),
  })
  return { hit, sampled, truthY: y }
}

describe('picking: accuracy across navigation', () => {
  const sin = Math.sin

  const cases: Array<[string, Partial<GraphView>, number]> = [
    ['default', {}, 1.234],
    ['panned far', { xMin: 1000, xMax: 1020, yMin: -10, yMax: 10 }, 1011.234],
    ['zoomed in', { xMin: -0.01, xMax: 0.01, yMin: -0.02, yMax: 0.02 }, 0.0031],
    ['zoomed out', { xMin: -1000, xMax: 1000, yMin: -10, yMax: 10 }, 321.5],
    ['extreme pan', { xMin: 999_000, xMax: 999_020, yMin: -10, yMax: 10 }, 999_011.7],
  ]

  it.each(cases)('%s', (label, view, x) => {
    const spec = specWith(['sin(x)'], view)
    const { hit, truthY, sampled } = pickAt(spec, x, sin)
    expect(hit).not.toBeNull()

    // What "accurate" means here: the pick reports a point on the *drawn*
    // polyline, so its error against the true function is the chord error, and
    // the honest bound is one sample step in x. Anything larger would mean the
    // hit test is picking a different segment than the one under the pointer.
    const points = sampled.curves[0].runs[0].points
    const step = points[1].x - points[0].x
    const dx = Math.abs(hit!.x - x)
    const dy = Math.abs(hit!.y - truthY)

    console.log(
      `[pick] ${label}: clicked x=${x} true y=${truthY.toFixed(9)} reported y=${hit!.y.toFixed(9)} ` +
        `|Δx|=${dx.toExponential(2)} (one step = ${step.toExponential(2)}) |Δy|=${dy.toExponential(2)}`,
    )

    expect(dx).toBeLessThanOrEqual(step)
  })

  it('reports the nearest curve when two curves are present', () => {
    const spec = specWith(['sin(x)', 'cos(x)'])
    const sampled = sampleGraph(spec, PLOT.width)
    // Point exactly at sin(2) which is ~0.909, well away from cos(2) ~ -0.416.
    const { px, py } = project(spec, 2, Math.sin(2))
    const hit = findNearestCurve({ sampled, spec, plot: PLOT, px, py, tolerance: sceneTolerance(14, 1) })
    console.log(`[pick] two curves: chose ${hit?.curveId} label=${hit?.label} at y=${hit?.y.toFixed(6)}`)
    expect(hit?.curveId).toBe('cur_0')
  })

  it('a click far from every curve returns null', () => {
    const spec = specWith(['sin(x)'])
    const sampled = sampleGraph(spec, PLOT.width)
    const { px, py } = project(spec, 0, 9.5)
    const hit = findNearestCurve({ sampled, spec, plot: PLOT, px, py, tolerance: sceneTolerance(14, 1) })
    console.log(`[pick] blank paper: ${hit === null ? 'null (correct)' : `hit ${hit.curveId}`}`)
    expect(hit).toBeNull()
  })
})

describe('picking: a pin survives navigation', () => {
  it('pointOnCurveAt re-reads y from the current geometry', () => {
    for (const view of [
      {},
      { xMin: 1000, xMax: 1020 },
      { xMin: -0.01, xMax: 0.01, yMin: -0.02, yMax: 0.02 },
    ] as Partial<GraphView>[]) {
      const spec = specWith(['sin(x)'], view)
      const sampled = sampleGraph(spec, PLOT.width)
      const x = view.xMin !== undefined ? view.xMin + (view.xMax! - view.xMin!) / 2 : 1.234
      const pinned = pointOnCurveAt(sampled, 'cur_0', x)
      const error = pinned ? Math.abs(pinned.y - Math.sin(x)) : NaN
      console.log(
        `[pin] view ${JSON.stringify(view)}: x=${x} y=${pinned?.y} true=${Math.sin(x)} |Δ|=${error.toExponential(2)}`,
      )
      expect(pinned).not.toBeNull()
      // Chord interpolation error, not a wrong answer: bounded by the step.
      expect(error).toBeLessThan(1e-3)
    }
  })

  it('a pin disappears when the curve no longer covers that x', () => {
    const spec = specWith(['sqrt(x)'])
    const sampled = sampleGraph(spec, PLOT.width)
    const outside = pointOnCurveAt(sampled, 'cur_0', -5)
    console.log(`[pin] sqrt(x) at x=-5 -> ${outside === null ? 'null (correct)' : 'a point'}`)
    expect(outside).toBeNull()
  })
})

describe('picking: cost', () => {
  it('measures the segment scan for a full card', () => {
    const spec = specWith(['sin(x)', 'cos(x)', 'x^2', '1/x', 'exp(x)', 'abs(x)'])
    const sampled = sampleGraph(spec, PLOT.width)
    const segments = sampled.curves.reduce((n, c) => n + c.runs.reduce((m, r) => m + Math.max(0, r.points.length - 1), 0), 0)
    const started = performance.now()
    const iterations = 200
    for (let i = 0; i < iterations; i += 1) {
      findNearestCurve({ sampled, spec, plot: PLOT, px: 200 + i * 0.1, py: 150, tolerance: 14 })
    }
    const perCall = (performance.now() - started) / iterations
    console.log(`[pick] ${segments} segments across 6 curves; ${perCall.toFixed(3)} ms per hit test`)
    expect(segments).toBeGreaterThan(0)
  })
})
