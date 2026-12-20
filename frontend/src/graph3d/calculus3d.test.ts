import { describe, expect, it } from 'vitest'
import { compileExpression, EvaluationBudget } from './evaluate.ts'
import { evaluateIn } from '../graph/expr.ts'
import { inspectBox } from '../graph/interval.ts'
import {
  doubleIntegral,
  revolutionVolume,
  tangentPlane,
  type ProfilePoint,
} from './calculus3d.ts'

const budget = (evaluations = 260_000) => new EvaluationBudget(evaluations)

describe('doubleIntegral', () => {
  it('measures the unit box: volume under z=1 over the unit square is 1', () => {
    const result = doubleIntegral(() => 1, { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }, budget())
    expect(result.status).toBe('ordinary')
    expect(result.converged).toBe(true)
    expect(result.signed).toBeCloseTo(1, 6)
    expect(result.geometric).toBeCloseTo(1, 6)
  })

  it('integrates z=x+y over the unit square to 1, signed and geometric alike', () => {
    const result = doubleIntegral(
      (x, y) => x + y,
      { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } },
      budget(),
    )
    expect(result.signed).toBeCloseTo(1, 6)
    expect(result.geometric).toBeCloseTo(1, 6)
  })

  it('separates the signed integral from the geometric area when the surface crosses the plane', () => {
    // z = x over [-1, 1] integrates to 0 signed, 1 geometric.
    const result = doubleIntegral((x) => x, { x: { min: -1, max: 1 }, y: { min: 0, max: 1 } }, budget())
    expect(result.status).toBe('ordinary')
    expect(Math.abs(result.signed)).toBeLessThan(1e-9)
    expect(result.geometric).toBeCloseTo(1, 6)
  })

  it('reports partial coverage instead of treating undefined cells as zero', () => {
    // A field with a real hole: undefined past x = 0.2, so some midpoints miss.
    const result = doubleIntegral(
      (x) => (x > 0.2 ? NaN : 1),
      { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } },
      budget(),
    )
    expect(result.status).toBe('partial')
    expect(result.undefinedFraction).toBeGreaterThan(0)
    expect(result.undefinedFraction).toBeLessThan(1)
    // The defined part alone integrates to about 0.2, never to 1.
    expect(result.signed).toBeGreaterThan(0)
    expect(result.signed).toBeLessThan(0.25)
  })

  it('marks a fully undefined field as undefined rather than returning 0', () => {
    const result = doubleIntegral(
      () => NaN,
      { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } },
      budget(),
    )
    expect(result.status).toBe('undefined')
    expect(result.undefinedFraction).toBe(1)
  })

  it('refuses an unbounded integrand instead of reporting a huge number', () => {
    const result = doubleIntegral(
      (x) => 1 / x ** 3,
      { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } },
      budget(),
    )
    expect(result.status).toBe('divergent')
    expect(Number.isFinite(result.signed)).toBe(false)
  })

  it('stops within the evaluation budget and says it did not finish', () => {
    const result = doubleIntegral(
      (x, y) => x * y,
      { x: { min: 0, max: 2 }, y: { min: 0, max: 2 } },
      budget(40),
      { start: 12, passes: 2 },
    )
    expect(result.evaluations).toBeLessThanOrEqual(40)
    if (result.evaluations === 40) expect(result.converged).toBe(false)
  })

  it('checks real scene expressions on independent grids instead of trusting midpoint aliases', () => {
    const rect = { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }
    const run = (expression: string) => {
      const { ast } = compileExpression(expression, 'surface')
      return doubleIntegral((x, y) => evaluateIn(ast, { x, y }, {}), rect, budget())
    }
    for (const expression of ['sin(48*pi*x)^2', 'sin(73*pi*y)^2']) {
      const result = run(expression)
      expect(result.status).toBe('ordinary')
      expect(result.signed).toBeCloseTo(.5, 8)
    }
    const hardOscillation = run('sin(96*pi*x)^2')
    if (hardOscillation.status === 'ordinary') expect(hardOscillation.signed).toBeCloseTo(.5, 7)
    else expect(hardOscillation.status).toBe('unresolved')
    expect(run('1/(x-.376)^2').status).toBe('unresolved')
    const peak = run('exp(-2400*(x-.431)^2)')
    expect(peak.status).toBe('ordinary')
    expect(peak.signed).toBeCloseTo(Math.sqrt(Math.PI / 2400), 7)
    expect(run('exp(-800000*(x-.321)^2)').status).toBe('unresolved')
    expect(run('1e12').signed / 1e12).toBeCloseTo(1, 8)
    expect(doubleIntegral(() => 1e308, { ...rect, x: { min: 0, max: 10 } }, budget()).status).toBe('range-exceeded')
  })

  it('vetoes two falsely agreeing grids when an independent centre witness sees a ridge', () => {
    const rect = { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }
    const result = doubleIntegral(x => 200 * Math.max(0, 1 - 200 * Math.abs(x - 0.5)), rect, budget())
    expect(result.status).toBe('unresolved')
    expect(result.converged).toBe(false)
    expect(result.signed).toBeNaN()
    expect(result.geometric).toBeNaN()
    expect(result.evaluations).toBeLessThan(260_000)
    const flat = doubleIntegral(() => 0, rect, budget())
    expect(flat).toMatchObject({ status: 'ordinary', converged: true, signed: 0, geometric: 0 })
    expect(flat.evaluations).toBeLessThan(7_000)
  })

  it('uses bounded expression evidence for an off-grid peak over a nonzero background', () => {
    const rect = { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }
    // Unit mass to displayed precision, plus a unit floor; a plateau at 1 on
    // every early grid and the independent point lattice is not the correct 2.
    const { ast } = compileExpression('1+1e12/pi*exp(-1e12*((x-.34321)^2+(y-.6213)^2))', 'surface')
    const bounded = budget()
    const result = doubleIntegral((x, y) => evaluateIn(ast, { x, y }, {}), rect, bounded, {
      enclose: ({ x, y }) => inspectBox(ast, { x: [x.min, x.max], y: [y.min, y.max] }, {}).enclosure,
    })
    expect(result.status).toBe('unresolved')
    expect(result.signed).toBeNaN()
    expect(result.evaluations).toBeLessThan(bounded.limit)
    expect(bounded.inspected).toBeLessThanOrEqual(64)
  })

  it('distinguishes mathematical overflow from a field without real values', () => {
    const rect = { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }
    const check = (expression: string) => {
      const { ast } = compileExpression(expression, 'surface')
      return doubleIntegral((x, y) => evaluateIn(ast, { x, y }, {}), rect, budget(), {
        enclose: ({ x, y }) => inspectBox(ast, { x: [x.min, x.max], y: [y.min, y.max] }, {}).enclosure,
      })
    }
    expect(check('exp(1000)').status).toBe('range-exceeded')
    expect(check('sqrt(-1)').status).toBe('undefined')
    expect(check('sqrt(1e-12-(x-.35321)^2-(y-.6313)^2)').status).toBe('unresolved')
    const removable = check('(x-.5)/(x-.5)')
    expect(removable.status).toBe('ordinary')
    expect(removable.signed).toBeCloseTo(1, 7)
    const sinc = check('sin(x-.5)/(x-.5)')
    expect(sinc.status).toBe('ordinary')
    expect(sinc.signed).toBeCloseTo(0.986214836086, 7)
  })

  it.each([
    { min: 1, max: 1 },
    { min: 1, max: 0 },
  ])('rejects nonascending rectangle bounds %j', (x) => {
    const result = doubleIntegral(() => 1, { x, y: { min: 0, max: 1 } }, budget())
    expect(result.status).toBe('undefined')
  })
})

describe('revolutionVolume', () => {
  const lineProfile = (t: number): ProfilePoint => ({ x: t, y: t, z: 0 })

  it('gives pi/3 for y=x over [0,1] about the x-axis', () => {
    const result = revolutionVolume(lineProfile, 0, 1, 'x', budget())
    expect(result.status).toBe('ordinary')
    expect(result.converged).toBe(true)
    expect(result.volume).toBeCloseTo(Math.PI / 3, 5)
    expect(result.signed).toBeCloseTo(Math.PI / 3, 5)
  })

  it('gives pi for y=1 over [0,1] about the x-axis (a unit cylinder)', () => {
    const unitLine = (t: number): ProfilePoint => ({ x: t, y: 1, z: 0 })
    const result = revolutionVolume(unitLine, 0, 1, 'x', budget())
    expect(result.status).toBe('ordinary')
    expect(result.volume).toBeCloseTo(Math.PI, 5)
  })

  it('uses shells for the y-axis: y=x over [0,1] sweeps 2pi/3 about the y-axis', () => {
    const result = revolutionVolume(lineProfile, 0, 1, 'y', budget())
    expect(result.status).toBe('ordinary')
    expect(result.volume).toBeCloseTo((2 * Math.PI) / 3, 4)
  })

  it('refuses a profile that folds back along the axis instead of counting overlap twice', () => {
    // (t, t²) from t = -1 to 1 folds back: the solid would sweep the same region twice.
    const fold = (t: number): ProfilePoint => ({ x: t * t, y: t, z: 0 })
    const result = revolutionVolume(fold, -1, 1, 'x', budget())
    expect(result.status).toBe('unsupported')
    expect(result.reason).toMatch(/fold/i)
    expect(Number.isFinite(result.volume)).toBe(false)
  })

  it('refuses a profile that leaves the z=0 plane', () => {
    const spatial = (t: number): ProfilePoint => ({ x: t, y: 1, z: t })
    const result = revolutionVolume(spatial, 0, 1, 'x', budget())
    expect(result.status).toBe('unsupported')
    expect(result.reason).toMatch(/z = 0|planar/i)
  })

  it('reports partial coverage when part of the profile is undefined', () => {
    const hole = (t: number): ProfilePoint => ({ x: t, y: t === 0.5 ? NaN : t, z: 0 })
    const result = revolutionVolume(hole, 0, 1, 'x', budget())
    expect(result.status).toBe('partial')
    expect(Number.isFinite(result.volume)).toBe(true)
  })

  it('negates oriented volume for reversed bounds without changing the geometric volume', () => {
    const result = revolutionVolume(lineProfile, 1, 0, 'x', budget())
    expect(result.status).toBe('ordinary')
    expect(result.volume).toBeCloseTo(Math.PI / 3, 5)
    expect(result.signed).toBeCloseTo(-Math.PI / 3, 5)
  })

  it('recognizes a boundary pole by sustained growth rather than absolute size', () => {
    const swept = revolutionVolume(x => ({ x, y: 1/x, z: 0 }), 0, 1, 'x', budget())
    expect(swept.status).toBe('divergent')
    expect(swept.volume).toBeNaN()
  })

  it('allows a large finite cylinder and distinguishes numerical overflow', () => {
    const cylinder = (r: number) => (x: number) => ({ x, y: r, z: 0 })
    const large = revolutionVolume(cylinder(1e6), 0, 1, 'x', budget())
    expect(large.status).toBe('ordinary')
    expect(large.volume / (Math.PI * 1e12)).toBeCloseTo(1, 8)
    expect(revolutionVolume(cylinder(1e160), 0, 1, 'x', budget()).status).toBe('range-exceeded')
  })
})

describe('tangentPlane', () => {
  it('fits z = x²+y² at (1,1) with slopes 2 and 2', () => {
    const result = tangentPlane((x, y) => x * x + y * y, 1, 1, budget())
    expect(result.status).toBe('ok')
    expect(result.z0).toBeCloseTo(2, 6)
    expect(result.fx).toBeCloseTo(2, 4)
    expect(result.fy).toBeCloseTo(2, 4)
  })

  it('refuses a cone tip, where no tangent plane exists', () => {
    const cone = (x, y) => Math.sqrt(x * x + y * y)
    const result = tangentPlane(cone, 0, 0, budget())
    expect(result.status).not.toBe('ok')
  })

  it('refuses an undefined point', () => {
    const result = tangentPlane(() => NaN, 0, 0, budget())
    expect(result.status).toBe('undefined')
  })

  it('stays reliable at large coordinates by scaling the stencil', () => {
    const result = tangentPlane((x, y) => 3 * x - 2 * y + 7, 1000, 1000, budget())
    expect(result.status).toBe('ok')
    expect(result.fx).toBeCloseTo(3, 3)
    expect(result.fy).toBeCloseTo(-2, 3)
    expect(result.z0).toBeCloseTo(1000 * 3 - 1000 * 2 + 7, 3)
  })
})
