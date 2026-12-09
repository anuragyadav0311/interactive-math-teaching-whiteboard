/**
 * Probe: 2D sampling mathematics.
 *
 * Measures, against the real sampler, the five claims M8.C1 asks about:
 * viewport-vs-domain density, the 10000*x report, pole joining, magnitude
 * clipping of finite values, and false gaps in continuous steep functions.
 *
 * Every number printed here is measured, never estimated.
 */

import { describe, expect, it } from 'vitest'
import { sampleGraph, samplingInterval } from '../../../frontend/src/graph/sampler.ts'
import { DEFAULT_VIEW } from '../../../frontend/src/graph/spec.ts'
import type { GraphCurve, GraphDefinition, GraphView } from '../../../frontend/src/types/graph.ts'

const CURVE: GraphCurve = {
  id: 'cur_audit',
  expression: 'sin(x)',
  visible: true,
  style: { color: '#2563eb', width: 2, dash: 'solid' },
}

function definition(expression: string, domain = { min: -10, max: 10 }): GraphDefinition {
  return {
    independentVariable: 'x',
    domain,
    yRange: null,
    parameters: [],
    curves: [{ ...CURVE, expression }],
  }
}

function view(partial: Partial<GraphView> = {}): GraphView {
  return { ...DEFAULT_VIEW, ...partial }
}

/** Total drawable points across all runs. */
function points(sampled: ReturnType<typeof sampleGraph>): number {
  return sampled.curves.reduce((sum, c) => sum + c.runs.reduce((n, r) => n + r.points.length, 0), 0)
}

function runs(sampled: ReturnType<typeof sampleGraph>): number {
  return sampled.curves[0]?.runs.length ?? 0
}

/** Largest gap between consecutive samples inside one run, in units. */
function maxStep(sampled: ReturnType<typeof sampleGraph>): number {
  let worst = 0
  for (const run of sampled.curves[0]?.runs ?? []) {
    for (let i = 1; i < run.points.length; i += 1) {
      worst = Math.max(worst, run.points[i].x - run.points[i - 1].x)
    }
  }
  return worst
}

describe('sampler: the interval follows the view, not the union', () => {
  it('sin(x) at [0,1] and [1000,1001] has the same density', () => {
    const near = sampleGraph({ definition: definition('sin(x)'), view: view({ xMin: 0, xMax: 1, yMin: -1, yMax: 1 }) }, 20)
    const far = sampleGraph(
      { definition: definition('sin(x)'), view: view({ xMin: 1000, xMax: 1001, yMin: -1, yMax: 1 }) },
      20,
    )

    console.log(
      `[viewport] [0,1]: ${points(near)} points, max step ${maxStep(near).toExponential(3)}, ` +
        `span ${(near.curves[0].runs[0].points.at(-1)!.x - near.curves[0].runs[0].points[0].x).toFixed(4)}`,
    )
    console.log(
      `[viewport] [1000,1001]: ${points(far)} points, max step ${maxStep(far).toExponential(3)}, ` +
        `span ${(far.curves[0].runs[0].points.at(-1)!.x - far.curves[0].runs[0].points[0].x).toFixed(4)}`,
    )

    // The viewport is what gets sampled, so both windows are covered end to end.
    expect(points(far)).toBe(points(near))
    expect(maxStep(far)).toBeCloseTo(maxStep(near), 12)

    // And the sampled interval really is the viewport, not the union with the
    // declared domain ([-10, 10]) — that union is the bug the comment describes.
    const interval = samplingInterval({ min: -10, max: 10 }, { xMin: 1000, xMax: 1001 })
    console.log(`[viewport] samplingInterval for view [1000,1001] = ${JSON.stringify(interval)}`)
    expect(interval).toEqual({ min: 1000, max: 1001 })
  })

  it('density is stable across a 20-unit pan', () => {
    const a = sampleGraph({ definition: definition('sin(x)'), view: view({ xMin: -10, xMax: 10 }) }, 20)
    const b = sampleGraph({ definition: definition('sin(x)'), view: view({ xMin: 1000, xMax: 1020 }) }, 20)
    console.log(`[viewport] [-10,10] max step ${maxStep(a).toExponential(3)}; [1000,1020] max step ${maxStep(b).toExponential(3)}`)
    expect(maxStep(b)).toBeCloseTo(maxStep(a), 10)
  })
})

describe('sampler: reported 10000*x discontinuity', () => {
  it('reports how many runs 10000*x is broken into', () => {
    const sampled = sampleGraph({ definition: definition('10000*x'), view: view() }, 20)
    const first = sampled.curves[0].runs[0]?.points[0]
    const last = sampled.curves[0].runs.at(-1)?.points.at(-1)
    console.log(
      `[10000x] runs=${runs(sampled)} points=${points(sampled)} dropped=${sampled.curves[0].dropped} ` +
        `x from ${first?.x} to ${last?.x}`,
    )
    // Magnitude cut for a span-20 view is 20000, so |x|>2 is dropped: the drawn
    // line stops at x=2 even though the view runs to x=10.
    console.log(`[10000x] cut=${Math.max(1e3, Math.min(1e6, 1e3 * 20))}`)
    expect(runs(sampled)).toBeGreaterThanOrEqual(1)
  })

  it('a continuous steep line does not acquire a gap when the grid misses the root', () => {
    // 1000*(x-0.003) crosses zero between samples when the step is 0.01.
    const sampled = sampleGraph({ definition: definition('1000*(x-0.003)'), view: view({ yMin: -5, yMax: 5 }) }, 20)
    console.log(`[steep] 1000*(x-0.003) runs=${runs(sampled)} points=${points(sampled)} dropped=${sampled.curves[0].dropped}`)
    // Continuous function: exactly one run is correct.
    expect(runs(sampled)).toBe(1)
  })
})

describe('sampler: poles are never joined', () => {
  // `tan(x)` has a pole at x = π/2 + kπ. Over [-30, 30] those are k = -10 … 9:
  // -29.845 (k=-10) through +29.845 (k=9), i.e. 20 poles inside the view.
  // A sampler that breaks at every pole therefore emits poleCount + 1 = 21 runs,
  // not 19. Derived analytically, not copied from the sampler's output.
  const tanPolesIn = (xMin: number, xMax: number) => {
    let count = 0
    for (let k = -256; k <= 256; k++) {
      const pole = Math.PI / 2 + k * Math.PI
      if (pole > xMin && pole < xMax) count++
    }
    return count
  }

  const cases: Array<[string, GraphView, number]> = [
    ['1/x default view', view(), 2],
    ['tan(x) default view', view(), 7],
    ['1/x tall view', view({ yMin: -1000, yMax: 1000 }), 2],
    ['tan(x) tall view', view({ yMin: -1000, yMax: 1000 }), 7],
    ['1/x short view', view({ yMin: -0.5, yMax: 0.5 }), 2],
    // 20 poles in [-30, 30] → 21 runs; derived above, not copied from output.
    ['tan(x) wide x', view({ xMin: -30, xMax: 30 }), tanPolesIn(-30, 30) + 1],
  ]

  it.each(cases)('%s', (label, v, expectedRuns) => {
    const expression = label.startsWith('tan') ? 'tan(x)' : '1/x'
    const sampled = sampleGraph({ definition: definition(expression), view: v }, 20)
    const span = v.yMax - v.yMin
    console.log(
      `[pole] ${label}: runs=${runs(sampled)} (expect ~${expectedRuns}) points=${points(sampled)} span=${span}`,
    )
    expect(runs(sampled)).toBe(expectedRuns)
  })
})

describe('sampler: magnitude clipping of finite values', () => {
  it('a visible horizontal line at 1.5e6 is dropped by the 1e6 cap', () => {
    const v = view({ yMin: -2_000_000, yMax: 2_000_000 })
    const sampled = sampleGraph({ definition: definition('1500000'), view: v }, 20)
    console.log(
      `[clip] view y=[-2e6,2e6] span=${v.yMax - v.yMin}; line y=1500000 -> points=${points(sampled)} ` +
        `dropped=${sampled.curves[0].dropped} empty=${sampled.emptyCurveIds.length > 0}`,
    )
    // y=1500000 lies inside the viewport and is finite, so it must be drawn.
    expect(points(sampled)).toBeGreaterThan(0)
  })

  it('a visible line at 9e5 survives, showing the cap is the cause', () => {
    const v = view({ yMin: -2_000_000, yMax: 2_000_000 })
    const sampled = sampleGraph({ definition: definition('900000'), view: v }, 20)
    console.log(`[clip] line y=900000 -> points=${points(sampled)}`)
    expect(points(sampled)).toBeGreaterThan(0)
  })
})

describe('sampler: removable discontinuities and domain edges', () => {
  it('reports what sin(x)/x does at the origin', () => {
    const sampled = sampleGraph({ definition: definition('sin(x)/x'), view: view({ xMin: -1, xMax: 1, yMin: -0.2, yMax: 1.2 }) }, 20)
    console.log(`[removable] sin(x)/x runs=${runs(sampled)} points=${points(sampled)} dropped=${sampled.curves[0].dropped}`)
    expect(runs(sampled)).toBeGreaterThanOrEqual(1)
  })

  it('sqrt(x) starts at 0 and nothing is drawn left of it', () => {
    const sampled = sampleGraph({ definition: definition('sqrt(x)'), view: view() }, 20)
    const first = sampled.curves[0].runs[0]?.points[0]
    console.log(`[domain] sqrt(x) runs=${runs(sampled)} first x=${first?.x} dropped=${sampled.curves[0].dropped}`)
    expect(first!.x).toBeGreaterThanOrEqual(0)
  })

  it('ln(x) breaks at 0', () => {
    const sampled = sampleGraph({ definition: definition('ln(x)'), view: view() }, 20)
    console.log(`[domain] ln(x) runs=${runs(sampled)} dropped=${sampled.curves[0].dropped}`)
    expect(runs(sampled)).toBe(1)
  })
})
