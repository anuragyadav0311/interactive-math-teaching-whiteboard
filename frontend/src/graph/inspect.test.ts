import { describe, expect, it } from 'vitest'
import {
  describeHit,
  exactCoordinate,
  findNearestCurve,
  formatCoordinate,
  formatHit,
  pointOnCurveAt,
  sceneTolerance,
} from './inspect.ts'
import { buildScene } from './scene.ts'
import { sampleGraph } from './sampler.ts'
import { createCurve, createGraphSpec } from './spec.ts'
import type { GraphSpec } from '../types/graph.ts'

/**
 * The inspector is the difference between "there is a curve here" and "this
 * curve passes through (1.4, 1.96)". So the assertions are about the coordinate
 * that comes back, not about whether something was returned.
 */

const SIZE = { width: 480, height: 360 }

function specFor(expressions: string[], overrides: Partial<GraphSpec> = {}): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    ...overrides,
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) =>
        createCurve(index, expression, { id: `cur_${index}` }),
      ),
      ...(overrides.definition ?? {}),
    },
  }
}

/**
 * A helper that converts data coordinates to the scene-space point the renderer
 * would draw, so a test can "click" exactly on a curve without duplicating the
 * projection.
 */
function inspectorFor(spec: GraphSpec) {
  const sampled = sampleGraph(spec, SIZE.width)
  const scene = buildScene(spec, sampled, SIZE)
  const { xMin, xMax, yMin, yMax } = spec.view
  const toPoint = (x: number, y: number) => ({
    px: scene.plot.x + ((x - xMin) / (xMax - xMin)) * scene.plot.width,
    py: scene.plot.y + ((yMax - y) / (yMax - yMin)) * scene.plot.height,
  })
  const hit = (x: number, y: number, tolerance = 8, offset = { dx: 0, dy: 0 }) => {
    const { px, py } = toPoint(x, y)
    return findNearestCurve({
      sampled,
      spec,
      plot: scene.plot,
      px: px + offset.dx,
      py: py + offset.dy,
      tolerance,
    })
  }
  return { sampled, scene, toPoint, hit }
}

describe('a click on a curve', () => {
  it('returns a point on the curve, not the nearest stored sample', () => {
    const spec = specFor(['x^2'])
    const { hit } = inspectorFor(spec)
    // x = 1.4 is not a sample position; the sampler steps by 20/959.
    const result = hit(1.4, 1.96, 6)
    expect(result).not.toBeNull()
    expect(result!.curveId).toBe('cur_0')
    expect(result!.x).toBeCloseTo(1.4, 2)
    // The rendered polyline is straight between samples, so y is within a
    // hair of x² rather than exactly it.
    expect(Math.abs(result!.y - 1.96)).toBeLessThan(0.05)
  })

  it('is more accurate than snapping to the nearest sample would be', () => {
    // Coarsen the window so samples are far apart in pixels; a nearest-sample
    // snap would then be visibly wrong, an interpolated segment is not.
    const spec = specFor(['x^2'], {
      view: {
        ...createGraphSpec().view,
        xMin: -400,
        xMax: 400,
        yMin: -10,
        yMax: 160000,
      },
    })
    const { hit } = inspectorFor(spec)
    const result = hit(123.456, 123.456 ** 2, 10)
    expect(result).not.toBeNull()
    expect(result!.x).toBeCloseTo(123.456, 1)
  })

  it('reports a coordinate inside the plot rectangle', () => {
    const spec = specFor(['sin(x)'])
    const { hit, scene } = inspectorFor(spec)
    const result = hit(0, 0, 8)
    expect(result).not.toBeNull()
    expect(result!.px).toBeGreaterThanOrEqual(scene.plot.x)
    expect(result!.px).toBeLessThanOrEqual(scene.plot.x + scene.plot.width)
    expect(result!.py).toBeGreaterThanOrEqual(scene.plot.y)
    expect(result!.py).toBeLessThanOrEqual(scene.plot.y + scene.plot.height)
  })
})

describe('a click away from every curve', () => {
  it('returns nothing on blank graph paper', () => {
    const spec = specFor(['sin(x)'])
    const { hit } = inspectorFor(spec)
    // sin(x) is near 0 at x = 0; y = 8 is far from every drawn point.
    expect(hit(0, 8, 8)).toBeNull()
  })

  it('returns nothing just outside the tolerance', () => {
    const spec = specFor(['x^2'])
    const { hit } = inspectorFor(spec)
    // 2 px of slack is inside a 3 px tolerance, 40 px is not.
    expect(hit(2, 4, 3, { dx: 2, dy: 0 })).not.toBeNull()
    expect(hit(2, 4, 3, { dx: 40, dy: 0 })).toBeNull()
  })

  it('returns nothing when the plot has no drawable geometry', () => {
    const spec = specFor(['sqrt(-1 - x^2)'])
    const { hit, sampled } = inspectorFor(spec)
    expect(sampled.curves[0].runs).toHaveLength(0)
    expect(hit(0, 0, 20)).toBeNull()
  })

  it('returns nothing when the curve failed to parse', () => {
    const spec = specFor(['sin(x'])
    const { hit } = inspectorFor(spec)
    expect(hit(0, 0, 40)).toBeNull()
  })

  it('returns nothing for a pointer outside the plot margin', () => {
    const spec = specFor(['sin(x)'])
    const { hit } = inspectorFor(spec)
    // Above the plot, inside the SVG's top padding.
    expect(hit(0, 0, 40, { dy: -400 })).toBeNull()
  })
})

describe('discontinuities', () => {
  it('never invents a point across the asymptote of 1/x', () => {
    const spec = specFor(['1/x'])
    const { scene } = inspectorFor(spec)
    // The pole is a gap: a click on the vertical gap between branches, far from
    // either drawn branch, must not produce a coordinate.
    const axisX = scene.plot.x + ((0 - spec.view.xMin) / (spec.view.xMax - spec.view.xMin)) * scene.plot.width
    const middle = findNearestCurve({
      sampled: sampleGraph(spec, SIZE.width),
      spec,
      plot: scene.plot,
      px: axisX,
      py: scene.plot.y + scene.plot.height / 2,
      tolerance: 4,
    })
    // At the exact centre both branches are far away (|1/x| > 10 there).
    expect(middle === null || Math.abs(middle.x) > 0.4).toBe(true)
  })

  it('still hits each branch of 1/x where it is actually drawn', () => {
    const spec = specFor(['1/x'])
    const { hit } = inspectorFor(spec)
    const right = hit(2, 0.5, 8)
    expect(right).not.toBeNull()
    expect(right!.x).toBeGreaterThan(1)
    const left = hit(-2, -0.5, 8)
    expect(left).not.toBeNull()
    expect(left!.x).toBeLessThan(-1)
  })
})

describe('several curves near the same point', () => {
  it('picks the nearest and names it', () => {
    const spec = specFor(['x', 'x + 0.5'])
    const { hit } = inspectorFor(spec)
    // x = 2: y = 2 is on the first curve, y = 2.5 on the second.
    const onFirst = hit(2, 2, 8)
    expect(onFirst).not.toBeNull()
    expect(onFirst!.curveId).toBe('cur_0')
    expect(onFirst!.label).toBe('y = x')

    const onSecond = hit(2, 2.5, 8)
    expect(onSecond).not.toBeNull()
    expect(onSecond!.curveId).toBe('cur_1')
    expect(onSecond!.label).toBe('y = x + 0.5')
  })

  it('uses a custom label when the curve has one', () => {
    const base = createGraphSpec()
    const spec: GraphSpec = {
      ...base,
      definition: {
        ...base.definition,
        curves: [createCurve(0, 'x^2', { id: 'cur_0', label: 'parabola' })],
      },
    }
    const { hit } = inspectorFor(spec)
    expect(hit(1, 1, 6)?.label).toBe('parabola')
  })
})

describe('a pinned point stays attached to its curve', () => {
  it('re-reads y from the current geometry, so a parameter change moves it', () => {
    const spec = specFor(['x^2'])
    const { sampled } = inspectorFor(spec)
    const at = pointOnCurveAt(sampled, 'cur_0', 2)
    expect(at).not.toBeNull()
    expect(at!.y).toBeCloseTo(4, 3)

    // The same curve after a pan: x = 2 still maps to y = 4, because the pin is
    // anchored in data coordinates, not in pixels.
    const panned: GraphSpec = { ...spec, view: { ...spec.view, xMin: 0, xMax: 40 } }
    const afterPan = pointOnCurveAt(sampleGraph(panned, SIZE.width), 'cur_0', 2)
    expect(afterPan!.y).toBeCloseTo(4, 3)
  })

  it('returns nothing when the curve no longer passes through that x', () => {
    const spec = specFor(['sqrt(x)'])
    const { sampled } = inspectorFor(spec)
    expect(pointOnCurveAt(sampled, 'cur_0', -4)).toBeNull()
  })

  it('returns nothing for a deleted or hidden curve', () => {
    const spec = specFor(['x^2'])
    const { sampled } = inspectorFor(spec)
    expect(pointOnCurveAt(sampled, 'cur_missing', 1)).toBeNull()
  })
})

describe('tolerance follows the board zoom, not the plot', () => {
  it('is 14 screen pixels at any zoom', () => {
    expect(sceneTolerance(14, 1)).toBeCloseTo(14)
    expect(sceneTolerance(14, 2)).toBeCloseTo(7)
    expect(sceneTolerance(14, 0.5)).toBeCloseTo(28)
  })

  it('survives a zero or negative zoom without producing Infinity', () => {
    expect(sceneTolerance(14, 0)).toBeCloseTo(14)
    expect(sceneTolerance(14, -1)).toBeCloseTo(14)
    expect(sceneTolerance(14, Number.NaN)).toBeCloseTo(14)
  })
})

describe('display precision', () => {
  it('keeps about four significant digits at any magnitude', () => {
    expect(formatCoordinate(0)).toBe('0')
    expect(formatCoordinate(1.23456)).toBe('1.235')
    expect(formatCoordinate(0.5)).toBe('0.5')
    expect(formatCoordinate(12345.678)).toBe('12346')
    expect(formatCoordinate(-3)).toBe('-3')
    expect(formatCoordinate(0.0012345)).toBe('0.001234')
  })

  it('switches to exponential where a decimal string would be unreadable', () => {
    expect(formatCoordinate(1_500_000)).toBe('1.50e6')
    expect(formatCoordinate(0.0000123)).toBe('1.23e-5')
  })

  it('never prints NaN or Infinity', () => {
    expect(formatCoordinate(Number.NaN)).toBe('—')
    expect(formatCoordinate(Number.POSITIVE_INFINITY)).toBe('—')
  })

  it('keeps the full value for assistive text and copying', () => {
    expect(exactCoordinate(1.2345678901234)).toBe('1.23456789012')
    expect(exactCoordinate(Number.NaN)).toBe('undefined')
  })

  it('formats a badge and a spoken sentence from the same numbers', () => {
    expect(formatHit({ x: 1.4, y: 1.96 })).toBe('(1.4, 1.96)')
    expect(describeHit({ x: 1.4, y: 1.96, label: 'y = x^2' })).toBe(
      'Pinned point on y = x^2 at x = 1.4, y = 1.96.',
    )
  })
})
