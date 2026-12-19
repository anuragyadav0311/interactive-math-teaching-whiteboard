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

// ---------------------------------------------------------------------------
// M8.U5.1 — numerical calculus on the same safe AST
// ---------------------------------------------------------------------------

import { Budget, integrateSmoothly, areaBetween, CALCULUS_LIMITS, derivativeAt, formatNumber, integrate, intersections, makeFunction, riemannSum } from './calculus.ts'

function fn(expression: string, parameters: Record<string, number> = {}) {
  const compiled = makeFunction(expression, parameters)
  expect(compiled.error).toBeNull()
  return compiled.fn
}

describe('M8.U5.1 numerical calculus', () => {
  it('integrates x^2 from 0 to 2 to 8/3', () => {
    const result = integrate(fn('x^2'), 0, 2)
    expect(result.status).toBe('ordinary')
    expect(Math.abs((result.signed ?? NaN) - 8 / 3)).toBeLessThan(1e-6)
    expect(Math.abs((result.geometric ?? NaN) - 8 / 3)).toBeLessThan(1e-6)
  })

  it('separates the signed integral from the geometric area for x on [-1, 1]', () => {
    const result = integrate(fn('x'), -1, 1)
    expect(result.status).toBe('ordinary')
    expect(Math.abs(result.signed ?? NaN)).toBeLessThan(1e-9)
    expect(Math.abs((result.geometric ?? NaN) - 1)).toBeLessThan(1e-9)
    expect(result.cancelled).toBe(true)
  })

  // M8.R4 follow-up: the R4 report quoted one number for both, and the signed value
  // does not equal the area when the curve crosses zero inside the interval. Each is
  // asserted on its own closed form: ∫₀² (x²−3) dx = −10/3 and the geometric area is
  // 4√3 − 10/3, with the crossing at x = √3 between the two. `cancelled` stays false:
  // it means the signed integral sums to zero, which this one does not.
  it('separates the signed integral and the geometric area for x^2 - 3 on [0, 2]', () => {
    const result = integrate(fn('x^2 - 3'), 0, 2)
    expect(result.status).toBe('ordinary')
    expect(Math.abs((result.signed ?? NaN) - -10 / 3)).toBeLessThan(1e-6)
    expect(Math.abs((result.geometric ?? NaN) - (4 * Math.sqrt(3) - 10 / 3))).toBeLessThan(1e-6)
  })

  it('measures the area between x and x^2 on [0, 1] as 1/6', () => {
    const result = areaBetween(fn('x'), fn('x^2'), 0, 1)
    expect(result.status).toBe('ordinary')
    expect(Math.abs((result.area ?? NaN) - 1 / 6)).toBeLessThan(1e-6)
  })

  it('gives the slope of x^2 at 2 as 4, symbolically', () => {
    const result = derivativeAt(fn('x^2'), 2)
    expect(result.status).toBe('exact')
    expect(result.method).toBe('symbolic')
    expect(Math.abs((result.slope ?? NaN) - 4)).toBeLessThan(1e-9)
  })

  it('refuses an ordinary tangent at the cusp of abs(x)', () => {
    const result = derivativeAt(fn('abs(x)'), 0)
    expect(result.status).toBe('none')
    expect(result.slope).toBeNull()
  })

  it('finds the intersections of x and x^2 at zero and one, and marks them unproven', () => {
    const result = intersections(fn('x'), fn('x^2'), -0.5, 2)
    expect(result.completeness).toBe('unproven')
    const xs = result.points.map((point) => point.x)
    expect(xs.length).toBe(2)
    expect(Math.abs(xs[0] ?? NaN)).toBeLessThan(1e-6)
    expect(Math.abs((xs[1] ?? NaN) - 1)).toBeLessThan(1e-6)
  })

  it('reports 1/x on [-1, 1] as divergent, never as a finite integral', () => {
    const result = integrate(fn('1/x'), -1, 1)
    expect(result.status).toBe('divergent')
    expect(result.signed).toBeNull()
    expect(result.geometric).toBeNull()
  })

  it('treats an interval partly outside a restriction as undefined, not partial', () => {
    const compiled = makeFunction('sqrt(x)', {}, { min: 0, max: 1 })
    const restricted = integrate(compiled.fn, -1, 2)
    expect(restricted.status).toBe('undefined')
    expect(restricted.signed).toBeNull()
    // The in-restriction part stays ordinary.
    const inside = integrate(compiled.fn, 0, 1)
    expect(inside.status).toBe('ordinary')
    expect(Math.abs((inside.signed ?? NaN) - 2 / 3)).toBeLessThan(1e-6)
  })

  it('classifies sqrt(x) on [-1, 1] as undefined on the negative half', () => {
    const result = integrate(fn('sqrt(x)'), -1, 1)
    expect(result.status).toBe('undefined')
    expect(result.signed).toBeNull()
  })

  it('does not call 1/sqrt(x) on (0, 1] an ordinary integral', () => {
    const result = integrate(fn('1/sqrt(x)'), 0, 1)
    expect(result.status === 'improper' || result.status === 'divergent').toBe(true)
    expect(result.signed).toBeNull()
  })

  it('converges Riemann sums on the known integral of x^2 over [0, 2]', () => {
    const coarse = riemannSum(fn('x^2'), 0, 2, 4, 'midpoint')
    const fine = riemannSum(fn('x^2'), 0, 2, 200, 'midpoint')
    expect(coarse.status).toBe('ordinary')
    expect(fine.status).toBe('ordinary')
    expect(Math.abs((coarse.sum ?? NaN) - 8 / 3)).toBeLessThan(0.05)
    expect(Math.abs((fine.sum ?? NaN) - 8 / 3)).toBeLessThan(1e-4)
    // The sum is an approximation to the integral, distinguished from it.
    expect(fine.integral).not.toBeNull()
    expect(Math.abs((fine.sum ?? NaN) - (fine.integral ?? NaN))).toBeGreaterThan(0)
  })

  it('formats readouts without floating-point noise', () => {
    expect(formatNumber(8 / 3)).toBe('2.66667')
    expect(formatNumber(0)).toBe('0')
  })
})

// ---------------------------------------------------------------------------
// M8.P5.2 §1 — the owner's 1/x screenshot. The visible interval said [2.4, 8.5]
// while the readout claimed a pole at x = 0. These tests pin the two arithmetic
// cases and prove the readout, the shading and the inspector all read the same
// construction: changing `from`/`to` on one construction moves all three.
// ---------------------------------------------------------------------------

import { buildConstructionOverlay } from './constructions.ts'
import type { GraphConstruction } from '../types/graph.ts'

function boundIntegral(from: number, to: number) {
  const base = createGraphSpec({ curves: [createCurve(0, '1/x')] })
  const construction: GraphConstruction = {
    id: 'con_integral1',
    kind: 'integral',
    curveId: base.definition.curves[0]?.id ?? '',
    from,
    to,
    visible: true,
    showValue: true,
  }
  const spec = { ...base, definition: { ...base.definition, constructions: [construction] } }
  return { spec, construction, overlay: buildConstructionOverlay(spec) }
}

describe('M8.P5.2 §1 definite integral of 1/x', () => {
  const exact = Math.log(8.5 / 2.4)

  it('gives the ordinary signed value ln(8.5/2.4) on [2.4, 8.5]', () => {
    const result = integrate(fn('1/x'), 2.4, 8.5)
    expect(result.status).toBe('ordinary')
    expect(result.signed).not.toBeNull()
    expect(Math.abs((result.signed ?? NaN) - exact)).toBeLessThan(1e-6)
    expect(result.geometric).not.toBeNull()
    expect(Math.abs((result.geometric ?? NaN) - exact)).toBeLessThan(1e-6)
  })

  it('shades exactly [2.4, 8.5] and its readout states the same number', () => {
    const { overlay } = boundIntegral(2.4, 8.5)
    const readout = overlay.readouts[0]
    expect(readout?.tone).toBe('ok')
    expect(readout?.text).toContain(`Signed ≈ ${formatNumber(exact)}`)
    const xs = overlay.polygons.flatMap((polygon) => polygon.points.map((point) => point.x))
    expect(xs.length).toBeGreaterThan(0)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(2.4 - 1e-9)
    expect(Math.max(...xs)).toBeLessThanOrEqual(8.5 + 1e-9)
  })

  it('never gives an interval crossing x = 0 a finite ordinary value', () => {
    const result = integrate(fn('1/x'), -1, 1)
    expect(result.status).not.toBe('ordinary')
    expect(result.signed).toBeNull()
    expect(result.geometric).toBeNull()
    const { overlay } = boundIntegral(-1, 1)
    expect(overlay.readouts[0]?.tone).toBe('error')
    expect(overlay.readouts[0]?.text).toMatch(/Diverges|Unresolved|Undefined/)
    // No area is shaded, so nothing on the plot can be mistaken for one.
    expect(overlay.polygons).toHaveLength(0)
  })

  it('moves readout, shading and label together when the inspector edits bounds', () => {
    const crossing = boundIntegral(-1, 1)
    const edited = {
      ...crossing.spec,
      definition: {
        ...crossing.spec.definition,
        constructions: [{ ...crossing.construction, from: 2.4, to: 8.5 } as GraphConstruction],
      },
    }
    const after = buildConstructionOverlay(edited)
    expect(after.readouts[0]?.text).toContain(`Signed ≈ ${formatNumber(exact)}`)
    expect(after.readouts[0]?.tone).toBe('ok')
    expect(after.polygons.length).toBeGreaterThan(0)
    expect(after.labels[0]?.text).toContain(formatNumber(exact))
  })

  it('keeps a divergent interval visible so its bounds cannot be misread', () => {
    const { overlay } = boundIntegral(-1, 1)
    // Two dashed guides at the construction's own bounds, drawn even though no
    // area is shaded: the interval the readout talks about is on screen.
    expect(overlay.segments).toHaveLength(2)
    expect(overlay.segments.map((segment) => segment.x1)).toEqual([-1, 1])
    for (const segment of overlay.segments) expect(segment.x2).toBe(segment.x1)
  })
})

// ---------------------------------------------------------------------------
// M8.P5.2 §3 — analytic references and edges beyond the supplied screenshots.
// Each expected value is a closed form, not a recorded output.
// ---------------------------------------------------------------------------

describe('M8.P5.2 §3 analytic references and edge cases', () => {
  it('integrates sin on [0, π] to exactly 2', () => {
    const result = integrate(fn('sin(x)'), 0, Math.PI)
    expect(result.status).toBe('ordinary')
    expect(Math.abs((result.signed ?? NaN) - 2)).toBeLessThan(1e-6)
  })

  it('keeps orientation: ∫₂⁰ x² is −8/3 while the geometric area stays 8/3', () => {
    const result = integrate(fn('x^2'), 2, 0)
    expect(result.status).toBe('ordinary')
    expect(Math.abs((result.signed ?? NaN) + 8 / 3)).toBeLessThan(1e-9)
    expect(Math.abs((result.geometric ?? NaN) - 8 / 3)).toBeLessThan(1e-9)
  })

  it('treats equal bounds as zero without sampling', () => {
    const result = integrate(fn('1/x'), 3, 3)
    expect(result).toMatchObject({ status: 'ordinary', signed: 0, geometric: 0, evaluations: 0 })
  })

  it('never answers a removable discontinuity with a value it did not prove', () => {
    // (x²−1)/(x−1) = x+1 away from 1, so a true integral over [0, 2] is 2. The
    // implementation may decline to prove it; what it must not do is print a
    // finite number derived from an undefined sample.
    const result = integrate(fn('(x^2-1)/(x-1)'), 0, 2)
    if (result.status === 'ordinary') {
      expect(Math.abs((result.signed ?? NaN) - 2)).toBeLessThan(1e-6)
    } else {
      expect(result.signed).toBeNull()
    }
  })

  it('refuses an ordinary value for tan across its pole at π/2', () => {
    const result = integrate(fn('tan(x)'), 0, Math.PI / 2 + 1e-9)
    expect(result.status).not.toBe('ordinary')
    expect(result.signed).toBeNull()
  })

  it('brackets ∫₀² x² with left and right Riemann sums and lands the midpoint inside', () => {
    const exact = 8 / 3
    const left = riemannSum(fn('x^2'), 0, 2, 32, 'left')
    const right = riemannSum(fn('x^2'), 0, 2, 32, 'right')
    const mid = riemannSum(fn('x^2'), 0, 2, 32, 'midpoint')
    expect(left.status).toBe('ordinary')
    expect(right.status).toBe('ordinary')
    expect(left.sum ?? NaN).toBeLessThan(exact)
    expect(right.sum ?? NaN).toBeGreaterThan(exact)
    expect(Math.abs((mid.sum ?? NaN) - exact)).toBeLessThan(Math.abs((left.sum ?? NaN) - exact))
    expect(mid.integral).not.toBeNull()
  })

  it('differentiates symbolically: d/dx x² at 3 is 6', () => {
    const result = derivativeAt(fn('x^2'), 3)
    expect(result.slope).not.toBeNull()
    expect(Math.abs((result.slope ?? NaN) - 6)).toBeLessThan(1e-9)
    expect(result.method).toBe('symbolic')
    expect(result.status).toBe('exact')
  })

  it('keeps an extreme but finite interval inside its evaluation budget', () => {
    const result = integrate(fn('1/(1+x^2)'), -1e4, 1e4)
    // The clamped evaluation count is the contract: an extreme interval may be
    // declined, but it may never spend unbounded work to get there.
    expect(result.evaluations).toBeLessThanOrEqual(CALCULUS_LIMITS.evaluationBudget)
    expect(result.evaluations).toBeGreaterThan(0)
    if (result.status === 'ordinary') expect(Math.abs((result.signed ?? NaN) - (2 * Math.atan(1e4)))).toBeLessThan(1e-4)
  })
})


it('returns unresolved at the Simpson depth limit unless it actually satisfies tolerance', () => {
  expect(integrateSmoothly(x => x ** 4, 0, 1, 1e-12, new Budget(), 0)).toBeNull()
  expect(integrateSmoothly(x => x ** 2, 0, 1, 1e-12, new Budget(), 0)).toBeCloseTo(1 / 3, 12)
})
