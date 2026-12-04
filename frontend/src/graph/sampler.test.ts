import { describe, expect, it } from 'vitest'
import { sampleCurve, sampleGraph } from './sampler.ts'
import { parseExpression } from './expr.ts'
import type { GraphCurve, GraphSpec } from '../types/graph.ts'
import { createCurve, createGraphSpec } from './spec.ts'

/**
 * Sampling is where a plot becomes honest or misleading.
 *
 * The assertions are about run boundaries, because a run boundary is exactly
 * what stops the renderer joining two branches of `1/x` with a vertical line.
 */

function curveOf(expression: string, id = 'cur_a'): GraphCurve {
  return createCurve(0, expression, { id })
}

function specWith(expressions: string[], overrides: Partial<GraphSpec> = {}): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    ...overrides,
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) => curveOf(expression, `cur_${index}`)),
      ...(overrides.definition ?? {}),
    },
  }
}

function runsFor(expression: string, width = 480) {
  const spec = specWith([expression])
  const sampled = sampleGraph(spec, width)
  return sampled.curves[0]
}

describe('discontinuities', () => {
  it('breaks 1/x into two branches instead of drawing through the asymptote', () => {
    // The failure this guards: with an even sample count x = 0 is never sampled,
    // so 1/x yields about -96 then +96, both inside the magnitude cut, and the
    // curve is one polyline straight across the axis.
    expect(runsFor('1/x').runs.length).toBe(2)
  })

  it('breaks tan(x) into one branch per period on [-10, 10]', () => {
    expect(runsFor('tan(x)').runs.length).toBe(7)
  })

  it('leaves a continuous function in one run', () => {
    expect(runsFor('sin(x)').runs.length).toBe(1)
    expect(runsFor('x^2').runs.length).toBe(1)
    expect(runsFor('2x + 3').runs.length).toBe(1)
  })

  it('does not cut a steep but continuous function', () => {
    // x^5 jumps far between samples but never changes sign across the axis, so
    // the pole rule must not fire.
    const steep = specWith(['x^5'], {
      view: { ...createGraphSpec().view, yMin: -1000, yMax: 1000 },
    })
    const sampled = sampleGraph(steep, 480)
    expect(sampled.curves[0].runs.length).toBe(1)
  })

  it('drops out-of-domain samples rather than clamping them', () => {
    const sampled = runsFor('sqrt(x)')
    const points = sampled.runs.flatMap((run) => run.points)
    expect(points.length).toBeGreaterThan(0)
    expect(points.every((point) => point.x >= 0)).toBe(true)
    expect(sampled.dropped).toBeGreaterThan(0)
  })
})

describe('budget', () => {
  it('scales samples with the card width but stays within the cap', () => {
    const narrow = runsFor('sin(x)', 100)
    const wide = runsFor('sin(x)', 2000)
    expect(narrow.samples).toBeLessThan(wide.samples)
    expect(wide.samples).toBeLessThanOrEqual(2000)
    expect(narrow.samples).toBeGreaterThanOrEqual(256)
  })

  it('shares a total budget across many curves', () => {
    const spec = specWith(['sin(x)', 'cos(x)', 'x^2', '1/x', 'exp(x)', 'abs(x)'])
    const sampled = sampleGraph(spec, 480)
    expect(sampled.sampleCount).toBeLessThanOrEqual(8000)
    expect(sampled.curves).toHaveLength(6)
  })

  it('reports an unparseable curve without losing the others', () => {
    const spec = specWith(['sin(x)', 'sin(x'])
    const sampled = sampleGraph(spec, 480)
    expect(sampled.curves[0].error).toBeUndefined()
    expect(sampled.curves[1].error).toBeTruthy()
    expect(sampled.curves[1].runs).toHaveLength(0)
  })

  it('skips hidden curves entirely', () => {
    const spec = specWith(['sin(x)', 'cos(x)'])
    spec.definition.curves[1].visible = false
    const sampled = sampleGraph(spec, 480)
    expect(sampled.curves.map((curve) => curve.curveId)).toEqual(['cur_0'])
  })
})

describe('parameters', () => {
  it('binds declared parameters and changes the curve when they change', () => {
    const spec = specWith(['a*x'], {
      definition: {
        ...createGraphSpec().definition,
        curves: [curveOf('a*x')],
        parameters: [{ name: 'a', value: 1 }],
      },
    })
    const one = sampleGraph(spec, 480).curves[0].runs[0].points.at(-1)!.y
    const doubled = sampleGraph(
      { ...spec, definition: { ...spec.definition, parameters: [{ name: 'a', value: 2 }] } },
      480,
    ).curves[0].runs[0].points.at(-1)!.y
    expect(doubled).toBeCloseTo(one * 2, 6)
  })

  it('treats a missing binding as undefined rather than zero', () => {
    // The parser refuses an undeclared name, so the AST is built with `a`
    // declared and then handed empty bindings — the case a stale spec produces.
    const ast = parseExpression('a*x', ['a']).ast
    const sampled = sampleCurve(
      curveOf('a*x'),
      ast,
      {},
      { min: -1, max: 1 },
      createGraphSpec().view,
      256,
    )
    expect(sampled.runs).toHaveLength(0)
  })
})
