import { describe, expect, it } from 'vitest'
import { EvaluationBudget } from './evaluate.ts'
import {
  doubleIntegral,
  revolutionVolume,
  tangentPlane,
  type ProfilePoint,
} from './calculus3d.ts'

const budget = (evaluations = 200_000) => new EvaluationBudget(evaluations)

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
      (x) => 1 / Math.max(x, 1e-12) ** 3,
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

  it('rejects a degenerate rectangle', () => {
    const result = doubleIntegral(() => 1, { x: { min: 1, max: 1 }, y: { min: 0, max: 1 } }, budget())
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

  it('rejects a non-increasing interval', () => {
    const result = revolutionVolume(lineProfile, 1, 0, 'x', budget())
    expect(result.status).toBe('unsupported')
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
