import { describe, expect, it } from 'vitest'
import { sliceAtY, sliceAtZ } from './crossSection.ts'
import { compileExpression, planeGeometry, sampleCurve, sampleSurface } from './evaluate.ts'
import type { Node } from '../graph/expr.ts'

const domain = { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } }
const field = (expression: string) => compileExpression(expression, 'surface').ast

describe('3D numerical audit regressions', () => {
  it.each([
    ['1/x', 0, 0],
    ['1/(x*y)', 0, 0],
    ['1/(x*y)', 1, 0],
    ['1e-6/(x-0.12345)', 0, 0.12345],
    ['(y-0.12345)/(y-0.12345)', 1, 0.12345],
  ] as const)('keeps triangles of %s off the pole on axis %s at %s', (expr, axis, pole) => {
    const mesh = sampleSurface(field(expr), { ...domain, resolution: 40, zSpan: 8 })
    expect(mesh.triangles).toBeGreaterThan(0)
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const coordinates = Array.from(mesh.indices.slice(i, i + 3), (id) => mesh.positions[id * 3 + axis])
      if (Math.min(...coordinates) <= pole) expect(Math.max(...coordinates)).toBeLessThan(pole)
    }
  })

  it('keeps a steep surface through the visible scene', () => {
    const mesh = sampleSurface(field('100000*x'), { ...domain, resolution: 40, zSpan: 8 })
    expect(mesh.triangles).toBe(2 * 39 ** 2)
    expect(Array.from(mesh.indices).some((id) => mesh.positions[id * 3 + 2] > 100000)).toBe(true)
  })

  it('finds an off-grid disc and emits only valid corners', () => {
    const range = { min: -10, max: 10 }
    const mesh = sampleSurface(field('sqrt(0.0001-(x-1.3)^2-(y-0.7)^2)'), {
      x: range, y: range, resolution: 40, zSpan: 8,
    })
    expect(mesh.triangles).toBeGreaterThan(0)
    for (const id of mesh.indices) {
      const [x, y] = mesh.positions.slice(id * 3, id * 3 + 2)
      expect(Math.hypot(x - 1.3, y - 0.7)).toBeLessThanOrEqual(0.010001)
    }
  })

  it('retains a far surface with finite heights', () => {
    const far = { min: 900000, max: 900004 }
    const mesh = sampleSurface(field('500000+(x-900000)'), { x: far, y: far, resolution: 16, zSpan: 8 })
    expect(mesh.triangles).toBe(450)
    expect(mesh.positions[2]).toBe(500000)
  })

  it.each([
    ['1/t', [0]],
    ['tan(t)', [-Math.PI / 2, Math.PI / 2]],
    ['1e-6/(t-0.12345)', [0.12345]],
  ] as const)('splits parametric curves at every pole of %s', (expression, poles) => {
    const nodes = ['t', expression, 't'].map((raw) => compileExpression(raw, 'curve').ast) as [Node, Node, Node]
    const curve = sampleCurve(nodes, { t: domain.x, samples: 400 })
    expect(curve.runs).toHaveLength(poles.length + 1)
    for (const run of curve.runs) {
      for (const pole of poles) expect(run[0] < pole && run.at(-3)! > pole).toBe(false)
    }
  })

  it('classifies a sampled reciprocal pole as undefined', () => {
    const nodes = ['t', '1/t', 't'].map((raw) => compileExpression(raw, 'curve').ast) as [Node, Node, Node]
    const curve = sampleCurve(nodes, { t: domain.x, samples: 401 })
    expect(curve.runs).toHaveLength(2)
    expect(curve.undefinedSamples).toBe(1)
    expect(curve.issues).toEqual([])
  })

  it('keeps both ends of a steep continuous parametric curve', () => {
    const nodes = ['t', '100000*t', 't'].map((raw) => compileExpression(raw, 'curve').ast) as [Node, Node, Node]
    const curve = sampleCurve(nodes, { t: domain.x, samples: 40 })
    expect(curve.runs).toHaveLength(1)
    expect(curve.runs[0][1]).toBe(-200000)
    expect(curve.runs[0].at(-2)).toBe(200000)
    expect(curve.issues).toEqual([])
  })

  it('does not convert large finite coordinates to GPU infinities', () => {
    const nodes = ['t', '1e10^4', 't'].map((raw) => compileExpression(raw, 'curve').ast) as [Node, Node, Node]
    const curve = sampleCurve(nodes, { t: domain.x, samples: 64 })
    expect(curve.runs.every((run) => run.every(Number.isFinite))).toBe(true)
    expect(curve.undefinedSamples).toBe(0)
    expect(curve.issues).toEqual(['numeric-range'])
  })

  it('splits a vertical reciprocal section and returns no phantom zero contour', () => {
    const ast = field('1/x')
    expect(sliceAtY(ast, 'obj_surface', { domain, value: 0, resolution: 32 }).runs).toHaveLength(2)
    expect(sliceAtZ(ast, 'obj_surface', { domain, value: 0, resolution: 32 }).runs).toHaveLength(0)
  })

  it.each(['x^2+y^2', 'exp(x)', 'x*y'])('refuses the nonlinear plane %s', (expression) => {
    expect(planeGeometry(field(expression), domain)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// M8.P5.2 §3 — 3D references with known closed forms.
// ---------------------------------------------------------------------------

import { doubleIntegral, revolutionVolume } from './calculus3d.ts'
import { EvaluationBudget } from './evaluate.ts'

describe('M8.P5.2 §3 3D analytic references', () => {
  const unit = { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }

  it('integrates the unit field over the unit square to 1', () => {
    const result = doubleIntegral(() => 1, unit, new EvaluationBudget())
    expect(Number.isFinite(result.signed)).toBe(true)
    expect(Math.abs(result.signed - 1)).toBeLessThan(1e-6)
    expect(Math.abs(result.geometric - 1)).toBeLessThan(1e-6)
    expect(result.converged).toBe(true)
  })

  it('integrates x + y over the unit square to 1', () => {
    const result = doubleIntegral((x, y) => x + y, unit, new EvaluationBudget())
    expect(Math.abs(result.signed - 1)).toBeLessThan(1e-6)
  })

  it('never claims a converged finite value for 1/(xy) across both axes', () => {
    const result = doubleIntegral((x, y) => 1 / (x * y), { x: { min: -1, max: 1 }, y: { min: -1, max: 1 } }, new EvaluationBudget())
    expect(result.status).not.toBe('converged')
    expect(Number.isFinite(result.signed) && Math.abs(result.signed) < 1e6).toBe(false)
  })

  it('sweeps a cylinder of radius 1 over length 3 to 3π', () => {
    const result = revolutionVolume((t) => ({ x: t, y: 1, z: 0 }), 0, 3, 'x', new EvaluationBudget())
    expect(result.status).not.toBe('unsupported')
    expect(Math.abs(result.volume - 3 * Math.PI)).toBeLessThan(1e-6)
  })
})
