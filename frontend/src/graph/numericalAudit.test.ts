import { describe, expect, it } from 'vitest'
import { sampleGraph, type SampledCurve } from './sampler.ts'
import { buildScene } from './scene.ts'
import { findNearestCurve, pointOnCurveAt } from './inspect.ts'
import { SAMPLING } from './limits.ts'
import { clampView, createCurve, createGraphSpec } from './spec.ts'
import type { GraphView } from '../types/graph.ts'

function plot(expression: string, view: Partial<GraphView> = {}) {
  const spec = createGraphSpec({ curves: [createCurve(0, expression)], view })
  const sampled = sampleGraph(spec, 440)
  return { spec, curve: sampled.curves[0], scene: buildScene(spec, sampled, { width: 440, height: 300 }) }
}

function crosses(curve: SampledCurve, x: number) {
  return curve.runs.some(({ points }) =>
    (points[0]?.x ?? Infinity) < x && (points.at(-1)?.x ?? -Infinity) > x,
  )
}

describe('M8 numerical audit', () => {
  it.each([
    ['10000*x', 0, { yMin: -1, yMax: 1 }],
    ['1000*(x-0.003)', 0.003, { xMin: -1, xMax: 1, yMin: -0.25, yMax: 0.25 }],
  ] as const)('preserves the visible crossing of %s', (expression, root, view) => {
    const { curve, scene } = plot(expression, view)
    expect(crosses(curve, root)).toBe(true)
    expect(scene.paths).toHaveLength(1)
    const values = scene.paths[0].d.split(/[ML]/).filter(Boolean).map((pair) => Number(pair.split(',')[1]))
    expect(Math.min(...values)).toBeCloseTo(scene.plot.y, 2)
    expect(Math.max(...values)).toBeCloseTo(scene.plot.y + scene.plot.height, 2)
  })

  it.each([
    ['1/x', 0, {}],
    ['1/x', 0, { yMin: -1000, yMax: 1000 }],
    ['1/(x-0.12345)', 0.12345, { xMin: -1, xMax: 1 }],
    ['1e-6/(x-0.12345)', 0.12345, { xMin: -1, xMax: 1 }],
    ['(x-0.12345)/(x-0.12345)', 0.12345, { xMin: -1, xMax: 1 }],
    ['1/(x-0.12345)^2', 0.12345, { xMin: -1, xMax: 1 }],
    ['1/(x-0.12345)-20', 0.12345, { xMin: -1, xMax: 1, yMin: -200, yMax: 100 }],
  ] as const)('keeps both sides of %s without a joining segment', (expression, pole, view) => {
    const { curve } = plot(expression, view)
    expect(crosses(curve, pole)).toBe(false)
    expect(curve.runs[0].points[0].x).toBeLessThan(pole)
    expect(curve.runs.at(-1)!.points.at(-1)!.x).toBeGreaterThan(pole)
  })

  it.each([10, 30])('does not join trigonometric poles within ±%s', (limit) => {
    const { curve, scene } = plot('tan(x)', { xMin: -limit, xMax: limit, yMin: -1000, yMax: 1000 })
    let branches = 1
    for (let n = -10; n <= 10; n += 1) {
      const pole = Math.PI / 2 + n * Math.PI
      if (Math.abs(pole) >= limit) continue
      expect(crosses(curve, pole)).toBe(false)
      branches += 1
    }
    expect(scene.paths).toHaveLength(branches)
  })

  it.each([[2000, 1999, 2000], [1.5e6, -2e6, 2e6]])('keeps the finite line y=%s in the supported view', (y, yMin, yMax) => {
    const view = clampView(plot('x', { yMin, yMax }).spec.view)
    expect(view.yMin).toBe(yMin)
    expect(view.yMax).toBe(yMax)
    const { scene } = plot(String(y), view)
    expect(scene.paths).toHaveLength(1)
  })

  it('keeps comparable viewport sampling after a far pan', () => {
    const near = plot('sin(x)', { xMin: 0, xMax: 1 }).curve
    const far = plot('sin(x)', { xMin: 1000, xMax: 1001 }).curve
    expect(far.samples).toBeCloseTo(near.samples, 0)
    expect(far.runs[0].points[0].x).toBe(1000)
    expect(far.runs[0].points.at(-1)!.x).toBe(1001)
  })

  it('reports unresolved high frequency and retains resolved oscillation', () => {
    const alias = plot('sin(1758*pi*x)', { xMin: 0, xMax: 1 }).curve
    expect(alias.issues).toContain('resolution')
    const resolved = plot('sin(20*pi*x)', { xMin: 0, xMax: 1 }).curve
    expect(resolved.issues).not.toContain('resolution')
    const values = resolved.runs[0].points.map((point) => point.y)
    expect(Math.max(...values)).toBeGreaterThan(0.98)
    expect(Math.min(...values)).toBeLessThan(-0.98)
  })

  it('discovers the narrow valid arc between coarse samples', () => {
    const { curve } = plot('sqrt(1e-8-(x-0.12345)^2)', { xMin: -1, xMax: 1 })
    expect(crosses(curve, 0.12345)).toBe(true)
    const points = curve.runs.flatMap((run) => run.points)
    expect(points.every(({ x }) => Math.abs(x - 0.12345) <= 0.0001)).toBe(true)
    expect(Math.max(...points.map(({ y }) => y))).toBeGreaterThan(0.00009)
  })

  it.each(['sqrt(x-0.12345)', 'ln(x-0.12345)'])('samples the valid side of %s close to its boundary', (expression) => {
    const { curve } = plot(expression, { xMin: -1, xMax: 1 })
    const first = curve.runs[0].points[0].x
    expect(first).toBeGreaterThanOrEqual(0.12345)
    expect(first - 0.12345).toBeLessThan(1e-5)
    expect(curve.issues).toContain('undefined')
  })
})


describe('bounded inspection geometry', () => {
  it('re-evaluates a pin on the latest restricted curve and clears it across a moved pole', () => {
    const curve = createCurve(0, 'a/(x-b)', { restriction: { min: -1, max: 1 } })
    const spec = createGraphSpec({
      curves: [curve], parameters: [{ name: 'a', value: 1 }, { name: 'b', value: 0 }],
    })
    const sampled = () => sampleGraph(spec, 440)
    expect(pointOnCurveAt(sampled(), curve.id, 0.5)?.y).toBeCloseTo(2, 2)
    expect(pointOnCurveAt(sampled(), curve.id, 1.01)).toBeNull()
    spec.definition.parameters[0].value = 2
    expect(pointOnCurveAt(sampled(), curve.id, 0.5)?.y).toBeCloseTo(4, 2)
    spec.definition.parameters[1].value = 0.5
    expect(pointOnCurveAt(sampled(), curve.id, 0.5)).toBeNull()
  })

  it('only picks what is visible at the same extreme view used by the renderer', () => {
    const { spec, scene } = plot('sin(x)', { xMin: -1000, xMax: 1000 })
    const sampled = sampleGraph(spec, 440)
    const x = 321.5
    const py = scene.plot.y + (10 - Math.sin(x)) / 20 * scene.plot.height
    const px = scene.plot.x + (x + 1000) / 2000 * scene.plot.width
    const hit = findNearestCurve({ sampled, spec, plot: scene.plot, px, py, tolerance: 1 })
    expect(hit).not.toBeNull()
    expect(Math.abs(hit!.x - x)).toBeLessThan(0.55)
    expect(Math.abs(hit!.y - Math.sin(x))).toBeLessThan(0.04)
  })

  it('does bounded work on a card of difficult curves', () => {
    const spec = createGraphSpec({
      curves: ['sin(1758*pi*x)', 'tan(10000*x)', 'sqrt(x)', 'x^1000', '1/(x^2-1)', 'ln(x)']
        .map((expression, index) => createCurve(index, expression)),
    })
    const sampled = sampleGraph(spec, 4000)
    expect(sampled.sampleCount).toBeLessThanOrEqual(SAMPLING.maxTotalSamples)
    expect(sampled.truncated).toBe(true)
    for (const series of sampled.curves) {
      const points = series.runs.flatMap((run) => run.points)
      expect(points.length).toBeLessThanOrEqual(series.samples)
      expect(points.every((point) => Number.isFinite(point.y))).toBe(true)
    }
  })
})
