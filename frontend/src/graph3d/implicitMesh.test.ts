import { describe, expect, it } from 'vitest'
import { parseExpression } from '../graph/expr.ts'
import { EvaluationBudget } from './evaluate.ts'
import { sampleImplicitMesh } from './implicitMesh.ts'

const mesh = (residual: string, overrides: Partial<Parameters<typeof sampleImplicitMesh>[1]> = {}) =>
  sampleImplicitMesh(parseExpression(residual, [], { variables: ['x', 'y', 'z'] }).ast, {
    domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 }, z: { min: -2, max: 2 } },
    resolution: 32, bindings: {}, budget: new EvaluationBudget(), maxVertices: 100_000, maxTriangles: 200_000,
    ...overrides,
  })

describe('implicit surface mesh', () => {
  it('closes a sphere, shares edges and approximates the radius on both halves', () => {
    const { positions, indices, touchesBoundary } = mesh('x^2+y^2+z^2-1')
    expect(indices.length).toBeGreaterThan(0)
    expect(touchesBoundary).toBe(false)
    let lowest = Infinity, highest = -Infinity
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = positions.subarray(i, i + 3)
      expect(Math.abs(Math.hypot(x, y, z) - 1)).toBeLessThan(0.009)
      lowest = Math.min(lowest, z)
      highest = Math.max(highest, z)
    }
    expect(lowest).toBeLessThan(-0.98)
    expect(highest).toBeGreaterThan(0.98)
    const edges = new Map<string, { count: number; winding: number }>()
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.subarray(i, i + 3)
      for (const [start, end] of [[a, b], [b, c], [c, a]]) {
        const key = `${Math.min(start, end)}:${Math.max(start, end)}`
        const edge = edges.get(key) ?? { count: 0, winding: 0 }
        edge.count += 1
        edge.winding += start < end ? 1 : -1
        edges.set(key, edge)
      }
    }
    expect([...edges.values()].every(({ count, winding }) => count === 2 && winding === 0)).toBe(true)
  })

  it('samples offsets and higher powers, including a torus with an open middle', () => {
    const shifted = mesh('(x-1)^2+y^2+z^2-0.25')
    const torus = mesh('(x^2+y^2+z^2+0.8775)^2-4*(x^2+y^2)')
    expect(shifted.indices.length).toBeGreaterThan(0)
    expect(torus.indices.length).toBeGreaterThan(0)
    expect([...shifted.positions].filter((_, i) => i % 3 === 0).every(x => x > 0.49 && x < 1.51)).toBe(true)
    for (let i = 0; i < torus.positions.length; i += 3) {
      expect(Math.hypot(torus.positions[i], torus.positions[i + 1])).toBeGreaterThan(0.63)
    }
  })

  it('reports a mesh reaching the box boundary and skips false faces at poles', () => {
    expect(mesh('z').touchesBoundary).toBe(true)
    const pole = mesh('1/x')
    expect(pole.indices).toHaveLength(0)
    expect(pole.skippedCells).toBe(true)
    expect(mesh('1/(x-x)').indices).toHaveLength(0)
  })

  it('honors the shared evaluation and mesh bounds', () => {
    const budget = new EvaluationBudget(10)
    expect(mesh('z', { budget })).toMatchObject({ budgetExceeded: true, indices: new Uint32Array() })
    const limited = mesh('z', { maxVertices: 20, maxTriangles: 10 })
    expect(limited.budgetExceeded).toBe(true)
    expect(limited.positions.length / 3).toBeLessThanOrEqual(20)
    expect(limited.indices.length / 3).toBeLessThanOrEqual(10)
  })
})
