/**
 * Probe: cross-sections against known closed-form solutions.
 *
 * A slice of `z = f(x, y)` at `x = c` must reproduce `z = f(c, y)` exactly, and a
 * `z = c` level set must reproduce the analytic curve. Both are checked against a
 * closed form, not against a previous run of the same code.
 */

import { describe, expect, it } from 'vitest'
import { sliceAtX, sliceAtY, sliceAtZ } from '../../../frontend/src/graph3d/crossSection.ts'
import { compileExpression } from '../../../frontend/src/graph3d/evaluate.ts'

const DOMAIN = { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } }

function points(runs: Float32Array[]): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = []
  for (const run of runs) {
    for (let i = 0; i < run.length; i += 3) out.push([run[i], run[i + 1], run[i + 2]])
  }
  return out
}

describe('cross-section: exact slices reproduce the closed form', () => {
  it('z = x^2 + y^2 at x = 0.5 is the parabola z = 0.25 + y^2', () => {
    const ast = compileExpression('x^2 + y^2', 'surface').ast
    const slice = sliceAtX(ast, 'obj', { domain: DOMAIN, value: 0.5, resolution: 401 })
    const pts = points(slice.runs)
    let worst = 0
    for (const [x, y, z] of pts) {
      worst = Math.max(worst, Math.abs(z - (0.25 + y * y)), Math.abs(x - 0.5))
    }
    console.log(
      `[slice] x=0.5 of x^2+y^2: kind=${slice.kind} points=${pts.length} runs=${slice.runs.length} ` +
        `max error=${worst.toExponential(2)} work=${slice.work}`,
    )
    expect(slice.kind).toBe('exact')
    expect(worst).toBeLessThan(1e-6)
  })

  it('z = x + y at y = -1 is the line z = x - 1', () => {
    const ast = compileExpression('x + y', 'surface').ast
    const slice = sliceAtY(ast, 'obj', { domain: DOMAIN, value: -1, resolution: 201 })
    let worst = 0
    for (const [, y, z] of points(slice.runs)) worst = Math.max(worst, Math.abs(z - (y - 1)))
    // x is the free coordinate here, so compare against f(x, -1) = x - 1.
    worst = 0
    for (const [x, y, z] of points(slice.runs)) {
      worst = Math.max(worst, Math.abs(z - (x - 1)), Math.abs(y + 1))
    }
    console.log(`[slice] y=-1 of x+y: max error=${worst.toExponential(2)}`)
    expect(worst).toBeLessThan(1e-6)
  })

  it('a sphere-cap slice at y = 0 is the semicircle z = sqrt(4 - x^2)', () => {
    const ast = compileExpression('sqrt(4 - x^2 - y^2)', 'surface').ast
    const slice = sliceAtY(ast, 'obj', { domain: { x: { min: -2, max: 2 }, y: { min: 0, max: 0 } }, value: 0, resolution: 401 })
    let worst = 0
    for (const [x, , z] of points(slice.runs)) {
      worst = Math.max(worst, Math.abs(z - Math.sqrt(Math.max(0, 4 - x * x))))
    }
    console.log(`[slice] y=0 of sqrt(4-x^2-y^2): points=${points(slice.runs).length} max error=${worst.toExponential(2)}`)
    expect(worst).toBeLessThan(1e-6)
  })

  it('a slice through a hole breaks rather than inventing a value', () => {
    const ast = compileExpression('sqrt(1 - x^2 - y^2)', 'surface').ast
    const slice = sliceAtX(ast, 'obj', { domain: DOMAIN, value: 0, resolution: 401 })
    const pts = points(slice.runs)
    console.log(`[slice] x=0 of sqrt(1-x^2-y^2): runs=${slice.runs.length} points=${pts.length}`)
    // The surface exists only for |y| <= 1, so the slice must not span [-2, 2].
    const ys = pts.map(([, y]) => y)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1.001)
    expect(Math.max(...ys)).toBeLessThanOrEqual(1.001)
  })
})

describe('cross-section: a level set is labelled as approximate', () => {
  it('z = 1 of x^2 + y^2 is the unit circle', () => {
    const ast = compileExpression('x^2 + y^2', 'surface').ast
    const slice = sliceAtZ(ast, 'obj', { domain: DOMAIN, value: 1, resolution: 160 })
    const pts = points(slice.runs)
    const radii = pts.map(([x, y]) => Math.hypot(x, y))
    const worst = radii.length ? Math.max(...radii.map((r) => Math.abs(r - 1))) : Infinity
    console.log(
      `[slice] z=1 of x^2+y^2: kind=${slice.kind} points=${pts.length} runs=${slice.runs.length} ` +
        `max |r-1|=${worst.toExponential(2)} work=${slice.work}`,
    )
    expect(slice.kind).toBe('marching')
    // Marching squares is correct to about one cell; domain width 4 over 160 cells
    // is 0.025, so a radius error of a few hundredths is the honest bound.
    expect(worst).toBeLessThan(0.05)
  })

  it('a level set that does not intersect returns nothing', () => {
    const ast = compileExpression('x^2 + y^2', 'surface').ast
    const slice = sliceAtZ(ast, 'obj', { domain: DOMAIN, value: 100, resolution: 80 })
    console.log(`[slice] z=100 of x^2+y^2: runs=${slice.runs.length} points=${points(slice.runs).length}`)
    expect(points(slice.runs).length).toBe(0)
  })
})
