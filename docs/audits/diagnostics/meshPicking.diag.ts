/**
 * Probe: how approximate is a 3D surface pick?
 *
 * `Graph3DCanvas` shows the raycast hit point as a coordinate. For a surface that
 * point lies on the *mesh*, not on `z = f(x, y)`, so the reported `z` is the
 * bilinear interpolant of the four cell corners. This measures the gap against the
 * true value, per resolution, so the size of the approximation is a number rather
 * than an adjective.
 */

import { describe, expect, it } from 'vitest'
import { compileExpression, evaluatePoint } from '../../../frontend/src/graph3d/evaluate.ts'
import { GRAPH3D_LIMITS } from '../../../frontend/src/graph3d/limits.ts'

function meshDeviation(expression: string, resolution: number, domain = 2) {
  const ast = compileExpression(expression, 'surface').ast
  const n = resolution
  const dx = (domain * 2) / (n - 1)
  const z = (x: number, y: number) => evaluatePoint([ast, ast, ast], []).point

  // Evaluate the grid.
  const grid = new Float64Array(n * n)
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      grid[j * n + i] = evalAt(ast, -domain + i * dx, -domain + j * dx)
    }
  }

  let worst = 0
  let worstAt: [number, number] = [0, 0]
  for (let j = 0; j < n - 1; j += 1) {
    for (let i = 0; i < n - 1; i += 1) {
      const x0 = -domain + i * dx
      const y0 = -domain + j * dx
      const f00 = grid[j * n + i]
      const f10 = grid[j * n + i + 1]
      const f01 = grid[(j + 1) * n + i]
      const f11 = grid[(j + 1) * n + i + 1]
      if (![f00, f10, f01, f11].every(Number.isFinite)) continue
      // Cell centre: the point furthest from every corner, so the worst place to
      // be on the bilinear interpolant.
      const mesh = (f00 + f10 + f01 + f11) / 4
      const truth = evalAt(ast, x0 + dx / 2, y0 + dx / 2)
      if (!Number.isFinite(truth)) continue
      const gap = Math.abs(mesh - truth)
      if (gap > worst) {
        worst = gap
        worstAt = [x0 + dx / 2, y0 + dx / 2]
      }
    }
  }
  return { worst, worstAt, dx, unused: z }
}

function evalAt(ast: ReturnType<typeof compileExpression>['ast'], x: number, y: number): number {
  // evaluateIn is the same evaluator the sampler uses.
  return evaluateInRef(ast, x, y)
}

import { evaluateIn } from '../../../frontend/src/graph/expr.ts'
function evaluateInRef(ast: ReturnType<typeof compileExpression>['ast'], x: number, y: number): number {
  return evaluateIn(ast, { x, y }, {})
}

describe('3D pick: the reported point is a mesh point', () => {
  it('measures the gap between the mesh and the surface', () => {
    for (const resolution of [8, 16, 32, 64, 128, GRAPH3D_LIMITS.maxResolution]) {
      const { worst, worstAt, dx } = meshDeviation('x^2 + y^2', resolution)
      console.log(
        `[mesh] x^2+y^2 res=${String(resolution).padStart(3)} cell=${dx.toFixed(4)} ` +
          `max |mesh - truth| at cell centre = ${worst.toExponential(3)} at (${worstAt[0].toFixed(3)}, ${worstAt[1].toFixed(3)})`,
      )
      expect(worst).toBeGreaterThanOrEqual(0)
    }
  })

  it('measures the gap for a surface with a steep region', () => {
    for (const resolution of [8, 32, 64]) {
      const { worst } = meshDeviation('exp(x)*cos(y)', resolution)
      console.log(`[mesh] exp(x)*cos(y) res=${resolution}: max gap = ${worst.toExponential(3)}`)
      expect(worst).toBeGreaterThanOrEqual(0)
    }
  })
})
