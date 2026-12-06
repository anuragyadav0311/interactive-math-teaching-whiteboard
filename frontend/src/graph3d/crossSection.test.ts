import { describe, expect, it } from 'vitest'
import { compileExpression } from './evaluate.ts'
import {
  sliceAtX,
  sliceAtY,
  sliceAtZ,
  sliceBounds,
  sliceToPlane,
  type SliceCurve,
} from './crossSection.ts'

/**
 * Cross-sections, checked against mathematics rather than against a picture.
 *
 * The brief's requirement is that the curve is the *actual* intersection and not a
 * line that looks like one, so every test here compares against a closed-form answer:
 * a paraboloid's level set is a circle of radius `sqrt(c)`, and a plane's slice is a
 * parabola with known coefficients.
 */

const DOMAIN = { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } }

function surface(expression: string, parameters: string[] = []) {
  return compileExpression(expression, 'surface', parameters).ast
}

/**
 * Positions are stored as `Float32Array` because they go to a GPU, so a comparison
 * against a closed form is limited by single precision, not by the maths. 1e-6
 * relative is the honest tolerance here; a 1e-12 assertion would be testing
 * `Math.fround` rather than the intersection.
 */
const FLOAT32 = 6

/** Every point in a slice, flattened. */
function pointsOf(curve: SliceCurve): Array<[number, number, number]> {
  const points: Array<[number, number, number]> = []
  for (const run of curve.runs) {
    for (let offset = 0; offset < run.length; offset += 3) {
      points.push([run[offset], run[offset + 1], run[offset + 2]])
    }
  }
  return points
}

describe('x = c is exact', () => {
  it('follows f(c, y)', () => {
    // z = x^2 + y^2 at x = 1 is z = 1 + y^2.
    const curve = sliceAtX(surface('x^2 + y^2'), 'obj', {
      domain: DOMAIN,
      value: 1,
      resolution: 41,
    })
    expect(curve.kind).toBe('exact')
    const points = pointsOf(curve)
    expect(points.length).toBe(41)
    for (const [x, y, z] of points) {
      expect(x).toBe(1)
      expect(z).toBeCloseTo(1 + y * y, FLOAT32)
    }
  })

  it('breaks where the slice leaves the domain of the function', () => {
    // sqrt(x) is undefined for x < 0, so a slice at x = -1 has no points at all.
    const outside = sliceAtX(surface('sqrt(x)'), 'obj', { domain: DOMAIN, value: -1, resolution: 21 })
    expect(outside.runs).toHaveLength(0)

    const inside = sliceAtX(surface('sqrt(x)'), 'obj', { domain: DOMAIN, value: 1, resolution: 21 })
    expect(pointsOf(inside).length).toBe(21)
  })

  it('breaks the run where f is undefined in the middle', () => {
    // 1/y has a pole at y = 0, and an x slice samples y — so the pole lands on a
    // sample and the curve must break there rather than join across it.
    const curve = sliceAtX(surface('1/y'), 'obj', { domain: DOMAIN, value: 1, resolution: 21 })
    const points = pointsOf(curve)
    expect(points.some(([, y]) => Math.abs(y) < 1e-9)).toBe(false)
    expect(curve.runs.length).toBe(2)
  })
})

describe('y = c is exact', () => {
  it('follows f(x, c)', () => {
    const curve = sliceAtY(surface('x^2 + y^2'), 'obj', {
      domain: DOMAIN,
      value: 1,
      resolution: 41,
    })
    expect(curve.kind).toBe('exact')
    for (const [x, y, z] of pointsOf(curve)) {
      expect(y).toBe(1)
      expect(z).toBeCloseTo(x * x + 1, FLOAT32)
    }
  })

  it('keeps the slice in the plane it belongs to', () => {
    const curve = sliceAtY(surface('sin(x)*cos(y)'), 'obj', {
      domain: DOMAIN,
      value: 0.5,
      resolution: 30,
    })
    for (const [, y] of pointsOf(curve)) expect(y).toBe(0.5)
  })
})

describe('z = c is a level set, and says so', () => {
  it('reports itself as an approximation, not as exact', () => {
    const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', {
      domain: DOMAIN,
      value: 2,
      resolution: 48,
    })
    expect(curve.kind).toBe('marching')
  })

  it('recovers the circle where x^2 + y^2 = 2', () => {
    // The level set of a paraboloid at height c is a circle of radius sqrt(c).
    const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', {
      domain: DOMAIN,
      value: 2,
      resolution: 64,
    })
    const radius = Math.sqrt(2)
    const points = pointsOf(curve)
    expect(points.length).toBeGreaterThan(20)

    // Every crossing lies on the circle, to within the grid spacing: the error in a
    // marched contour is bounded by how far the field can move across one cell, and
    // the interpolation puts it much closer than that.
    for (const [x, y, z] of points) {
      expect(z).toBe(2)
      expect(Math.abs(Math.hypot(x, y) - radius)).toBeLessThan(0.05)
    }
  })

  it('gets closer to the true circle as the grid is refined', () => {
    const radius = Math.sqrt(2)
    const worstError = (resolution: number) => {
      const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 2, resolution })
      return Math.max(...curve.runs.map(([x, y, , u, v]) =>
        Math.abs(Math.hypot((x + u) / 2, (y + v) / 2) - radius)))
    }
    expect(worstError(96)).toBeLessThan(worstError(24))
  })

  it('finds nothing above the surface’s maximum', () => {
    // x^2 + y^2 peaks at 8 on this domain, so a slice at 20 crosses nothing.
    const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 20, resolution: 32 })
    expect(curve.runs).toHaveLength(0)
  })

  it('produces a saddle’s hyperbola, not a single closed loop', () => {
    // x^2 - y^2 = 0 is two crossing lines; away from the exact crossing the contour
    // is four branches, and it must not be reported as one closed curve.
    const curve = sliceAtZ(surface('x^2 - y^2'), 'obj', { domain: DOMAIN, value: 0, resolution: 48 })
    expect(curve.runs.length).toBeGreaterThan(4)
  })

  it('stops at a hole instead of cutting across it', () => {
    // sqrt(x) exists only for x >= 0, so no segment may have a negative x.
    const curve = sliceAtZ(surface('sqrt(x)'), 'obj', { domain: DOMAIN, value: 1, resolution: 48 })
    const points = pointsOf(curve)
    expect(points.length).toBeGreaterThan(0)
    for (const [x] of points) expect(x).toBeGreaterThanOrEqual(-1e-9)
  })

  it('respects parameters', () => {
    // a*x^2 + y^2 = 2 with a = 2 is an ellipse, so the extent in x is smaller.
    const curve = sliceAtZ(surface('a*x^2 + y^2', ['a']), 'obj', {
      domain: DOMAIN,
      value: 2,
      resolution: 64,
      parameters: [{ name: 'a', value: 2 }],
    })
    const points = pointsOf(curve)
    const maxX = Math.max(...points.map(([x]) => Math.abs(x)))
    const maxY = Math.max(...points.map(([, y]) => Math.abs(y)))
    expect(maxX).toBeLessThan(maxY)
    expect(maxX).toBeCloseTo(1, 1)
  })
})

describe('the 2D form names the axes it kept', () => {
  it('a z slice lives in x and y', () => {
    const plane = sliceToPlane(
      sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 2, resolution: 32 }),
    )
    expect(plane.horizontal).toBe('x')
    expect(plane.vertical).toBe('y')
  })

  it('an x slice lives in y and z', () => {
    const plane = sliceToPlane(
      sliceAtX(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 1, resolution: 8 }),
    )
    expect(plane.horizontal).toBe('y')
    expect(plane.vertical).toBe('z')
  })

  it('a y slice lives in x and z', () => {
    const plane = sliceToPlane(
      sliceAtY(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 1, resolution: 8 }),
    )
    expect(plane.horizontal).toBe('x')
    expect(plane.vertical).toBe('z')
  })

  it('drops exactly one coordinate per point, which is the depth loss', () => {
    const curve = sliceAtX(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 1, resolution: 5 })
    const plane = sliceToPlane(curve)
    expect(plane.runs[0]).toHaveLength(5)
    // The plane's own coordinate (x = 1) is gone; only y and z survive.
    for (const [horizontal, vertical] of plane.runs[0]) {
      expect(Number.isFinite(horizontal)).toBe(true)
      expect(Number.isFinite(vertical)).toBe(true)
    }
  })
})

describe('bounds', () => {
  it('fits the curve it was given', () => {
    const curve = sliceAtX(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 1, resolution: 9 })
    const bounds = sliceBounds(curve)
    expect(bounds).not.toBeNull()
    // y runs the whole domain; z = 1 + y^2 runs from 1 to 5.
    expect(bounds?.horizontal.min).toBeCloseTo(-2, FLOAT32)
    expect(bounds?.horizontal.max).toBeCloseTo(2, FLOAT32)
    expect(bounds?.vertical.min).toBeCloseTo(1, FLOAT32)
    expect(bounds?.vertical.max).toBeCloseTo(5, FLOAT32)
  })

  it('reports nothing for an empty slice', () => {
    const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 20, resolution: 16 })
    expect(sliceBounds(curve)).toBeNull()
  })
})

describe('work is bounded', () => {
  it('a z slice counts both grid evaluations and contour probes', () => {
    const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 2, resolution: 32 })
    expect(curve.work).toBeGreaterThan(32 * 32)
    expect(curve.work).toBeLessThanOrEqual(32 * 32 + curve.runs.length * 19)
  })

  it('an x slice costs one evaluation per sample', () => {
    const curve = sliceAtX(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 0, resolution: 50 })
    expect(curve.work).toBe(50)
  })

  it('refuses a grid larger than the surface limit', () => {
    const curve = sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 2, resolution: 10_000 })
    const atLimit = sliceAtZ(surface('x^2 + y^2'), 'obj', { domain: DOMAIN, value: 2, resolution: 192 })
    expect(curve.work).toBe(atLimit.work)
    expect(curve.runs).toEqual(atLimit.runs)
  })
})
