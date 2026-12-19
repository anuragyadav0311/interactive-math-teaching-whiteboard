import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { IndependentVariable } from '../types/graph.ts'
import { createCurve, createGraphSpec, summariseGraph, validateGraphSpec } from './spec.ts'
import { sampleGraph } from './sampler.ts'
import { findNearestCurve, pointOnCurveAt } from './inspect.ts'
import { buildScene } from './scene.ts'
import { derivativeAt, evaluateMathFunction, integrate, makeFunction } from './calculus.ts'
import { buildConstructionOverlay, createConstruction } from './constructions.ts'
import { fitViewToSpec } from './fit.ts'

const cases = JSON.parse(readFileSync(new URL('../../../backend/tests/fixtures/cartesian-orientations.json', import.meta.url), 'utf8')) as {
  expression: string; variable: IndependentVariable; parameters: Record<string, number>; points: [number, number][]; undefinedAt?: number
}[]
const size = { width: 480, height: 360 }
const sideways = (expression: string, index = 0) => createCurve(index, expression, { id: `cur_${index}`, independentVariable: 'y' })
function specFor(...curves: ReturnType<typeof createCurve>[]) {
  const spec = createGraphSpec()
  spec.definition.curves = curves
  return spec
}

describe('Cartesian orientations', () => {
  for (const test of cases) {
    it(`samples and evaluates ${test.variable === 'x' ? 'y' : 'x'} = ${test.expression}`, () => {
      const spec = specFor(createCurve(0, test.expression, { independentVariable: test.variable }))
      spec.definition.parameters = Object.entries(test.parameters).map(([name, value]) => ({ name, value }))
      expect(validateGraphSpec(spec)).toEqual([])
      const { fn, error } = makeFunction(test.expression, test.parameters, null, test.variable)
      expect(error).toBeNull()
      const sampled = sampleGraph(spec, size.width, size.height)
      for (const [x, y] of test.points) {
        const independent = test.variable === 'x' ? x : y
        expect(evaluateMathFunction(fn, independent)).toBeCloseTo(test.variable === 'x' ? y : x, 8)
        const point = pointOnCurveAt(sampled, spec.definition.curves[0].id, independent)
        expect(point?.x).toBeCloseTo(x, 2)
        expect(point?.y).toBeCloseTo(y, 2)
      }
      if (test.undefinedAt !== undefined) {
        expect(Number.isFinite(evaluateMathFunction(fn, test.undefinedAt))).toBe(false)
        expect(pointOnCurveAt(sampled, spec.definition.curves[0].id, test.undefinedAt)).toBeNull()
        expect(sampled.curves[0].runs.length).toBeGreaterThanOrEqual(2)
      }
    })
  }
  it('picks actual mixed coordinates and refuses blank space or a restricted point', () => {
    const curve = { ...sideways('y^2'), restriction: { min: -3, max: 3 } }
    const spec = specFor(curve, createCurve(1, '-2'))
    const sampled = sampleGraph(spec, size.width, size.height)
    const scene = buildScene(spec, sampled, size)
    const pick = (x: number, y: number) => findNearestCurve({ spec, sampled, plot: scene.plot,
      px: scene.plot.x + (x-spec.view.xMin)/(spec.view.xMax-spec.view.xMin)*scene.plot.width,
      py: scene.plot.y + (spec.view.yMax-y)/(spec.view.yMax-spec.view.yMin)*scene.plot.height, tolerance: 5 })
    expect(pick(4, 2)?.x).toBeCloseTo(4, 2)
    expect(pick(4, 2)?.y).toBeCloseTo(2, 2)
    expect(pick(-4, -2)?.y).toBeCloseTo(-2, 2)
    expect(pick(-4, 4)).toBeNull()
    expect(pointOnCurveAt(sampled, curve.id, 4)).toBeNull()
    expect(fitViewToSpec(spec, size)).not.toBeNull()
  })
  it('integrates horizontally, differentiates, and computes actual mixed intersections', () => {
    const fn = makeFunction('2y+3', {}, null, 'y').fn
    expect(derivativeAt(fn, 2).slope).toBeCloseTo(2)
    expect(integrate(fn, 0, 2).signed).toBeCloseTo(10)
    expect(derivativeAt(makeFunction('3', {}, null, 'y').fn, 1).slope).toBe(0)
    const spec = specFor(sideways('1'), createCurve(1, 'x^2', { id: 'cur_1' }))
    spec.definition.constructions = [
      { ...createConstruction('intersections', spec)!, id: 'con_cross' },
      { ...createConstruction('integral', spec)!, id: 'con_area', from: 0, to: 2 },
    ]
    const overlay = buildConstructionOverlay(spec)
    expect(overlay.dots.some(point => Math.abs(point.x - 1) < .001 && Math.abs(point.y - 1) < .001)).toBe(true)
    expect(overlay.readouts[1].text).toContain('with respect to y')
    expect(overlay.polygons.some(polygon => polygon.points.some(point => point.x === 0))).toBe(true)
    expect(createConstruction('area-between', spec)).toBeNull()
  })
  it('resolves mixed intersections in either curve order and obeys both restrictions', () => {
    for (const reverse of [false, true]) {
      const parabola = sideways('y^2')
      const line = createCurve(1, 'x', { id: 'cur_1' })
      const spec = specFor(...(reverse ? [line, parabola] : [parabola, line]))
      const construction = createConstruction('intersections', spec)!
      spec.definition.constructions = [{ ...construction, from: -2, to: 2 }]
      const points = buildConstructionOverlay(spec).dots
      expect(points).toHaveLength(2)
      expect(points[0].x).toBeCloseTo(0, 5)
      expect(points[0].y).toBeCloseTo(0, 5)
      expect(points[1].x).toBeCloseTo(1, 5)
      expect(points[1].y).toBeCloseTo(1, 5)
      parabola.restriction = { min: 0.5, max: 1.5 }
      expect(buildConstructionOverlay(spec).dots).toHaveLength(1)
      expect(summariseGraph(spec)).toContain('x = y^2')
      expect(summariseGraph(spec)).toContain('y = x')
    }
  })
  it('draws a vertical tangent when dx/dy is zero and a horizontal tangent when dy/dx is zero', () => {
    for (const variable of ['x', 'y'] as const) {
      const curve = createCurve(0, '3', { independentVariable: variable })
      const spec = specFor(curve)
      spec.definition.constructions = [{ id: 'con_tangent', kind: 'tangent', mode: 'tangent', visible: true, curveId: curve.id, at: 1 }]
      const overlay = buildConstructionOverlay(spec)
      const segment = overlay.segments[0]
      expect(overlay.readouts[0].text).toContain(variable === 'y' ? 'dx/dy' : 'dy/dx')
      if (variable === 'y') {
        expect(segment.x1).toBe(3)
        expect(segment.x2).toBe(3)
        expect(segment.y1).not.toBe(segment.y2)
      } else {
        expect(segment.y1).toBe(3)
        expect(segment.y2).toBe(3)
        expect(segment.x1).not.toBe(segment.x2)
      }
    }
  })
  it('rejects the wrong variable and keeps existing parameter y semantics', () => {
    expect(validateGraphSpec(specFor(sideways('x')))).not.toEqual([])
    const legacy = specFor(createCurve(0, 'x+y'))
    legacy.definition.parameters = [{ name: 'y', value: 2 }]
    expect(validateGraphSpec(legacy)).toEqual([])
    legacy.definition.curves.push(sideways('y', 1))
    expect(validateGraphSpec(legacy)).not.toEqual([])
  })
})
