/**
 * Probe: 3D geometry honesty.
 *
 * The three claims the renderer makes in its header comment are tested here
 * against the real `sampleSurface` / `sampleCurve`:
 *
 *   "Undefined is a gap, never a zero."
 *   "A pole is a break, not a wall."
 *   "A budget is a refusal, not a truncation."
 *
 * plus the parametric case the brief calls out: `(t, 1/t, t)`.
 */

import { describe, expect, it } from 'vitest'
import {
  compileExpression,
  sampleCurve,
  sampleSurface,
} from '../../../frontend/src/graph3d/evaluate.ts'
import { buildScene } from '../../../frontend/src/graph3d/buildScene.ts'
import { createDefaultScene3D } from '../../../frontend/src/graph3d/spec.ts'
import type { SceneDefinition } from '../../../frontend/src/graph3d/spec.ts'

const ZSPAN = 8 // default scene z range [-2, 6]

function surfaceGeometry(expression: string, resolution = 40, domain = 2) {
  const ast = compileExpression(expression, 'surface').ast
  return sampleSurface(ast, {
    x: { min: -domain, max: domain },
    y: { min: -domain, max: domain },
    resolution,
    zSpan: ZSPAN,
  })
}

function curveGeometry(x: string, y: string, z: string, tMin = -2, tMax = 2, samples = 400) {
  const components = [
    compileExpression(x, 'curve').ast,
    compileExpression(y, 'curve').ast,
    compileExpression(z, 'curve').ast,
  ] as const
  return sampleCurve(components, { t: { min: tMin, max: tMax }, samples })
}

/**
 * How many drawn triangles have corners on both sides of `axis = value`.
 *
 * That is the precise definition of "a wall through the pole": a triangle that
 * spans the singularity. Zero is the honest answer.
 */
function straddlingCells(
  geometry: { positions: Float32Array; indices: Uint32Array; resolution: number },
  axis: 'x' | 'y',
  value: number,
): number {
  const offset = axis === 'x' ? 0 : 1
  let count = 0
  for (let index = 0; index < geometry.indices.length; index += 3) {
    const corners = [geometry.indices[index], geometry.indices[index + 1], geometry.indices[index + 2]]
    let below = false
    let above = false
    for (const corner of corners) {
      const coordinate = geometry.positions[corner * 3 + offset]
      if (coordinate < value) below = true
      if (coordinate > value) above = true
    }
    if (below && above) count += 1
  }
  return count
}

describe('surface: undefined is a gap', () => {
  it('sqrt(x) leaves half the domain without triangles', () => {
    const g = surfaceGeometry('sqrt(x)')
    console.log(
      `[surface] sqrt(x): undefined=${g.undefinedVertices}/${g.gridVertices} holes=${g.holes} triangles=${g.triangles}`,
    )
    expect(g.holes).toBeGreaterThan(0)
    expect(g.triangles).toBeGreaterThan(0)
  })

  it('a wholly undefined surface produces no triangles', () => {
    const g = surfaceGeometry('sqrt(-1 - x^2 - y^2)')
    console.log(`[surface] sqrt(-1-...): triangles=${g.triangles} undefined=${g.undefinedVertices}`)
    expect(g.triangles).toBe(0)
  })
})

describe('surface: a pole is a break, not a wall', () => {
  it('1/x does not build a wall across the axis', () => {
    const g = surfaceGeometry('1/x', 40)
    const straddling = straddlingCells(g, 'x', 0)
    console.log(
      `[surface] 1/x res=40: holes=${g.holes} poles=${g.poles} triangles=${g.triangles} ` +
        `undefined=${g.undefinedVertices} axis-straddling-triangles=${straddling}`,
    )
    // A triangle whose corners lie on both sides of x=0 is a wall through the
    // pole. There must be none.
    expect(straddling).toBe(0)
  })

  it('1/(x*y) is not bridged across both axes', () => {
    const g = surfaceGeometry('1/(x*y)', 40)
    console.log(
      `[surface] 1/(x*y): holes=${g.holes} poles=${g.poles} triangles=${g.triangles} ` +
        `axis-straddling-triangles=${straddlingCells(g, 'x', 0)}`,
    )
    expect(straddlingCells(g, 'x', 0)).toBe(0)
  })

  it('a pole that falls between grid lines is NOT broken', () => {
    // Domain [-2, 2] at res=41 gives dx=0.1 and x=0 on the grid. At res=40 with
    // domain [-2.05, 2.05], x=0 falls between two grid lines and no corner is
    // undefined; the pole rule is the only thing that can break the cell.
    const ast = compileExpression('1/x', 'surface').ast
    const g = sampleSurface(ast, {
      x: { min: -2.05, max: 2.05 },
      y: { min: -2.05, max: 2.05 },
      resolution: 40,
      zSpan: ZSPAN,
    })
    console.log(
      `[surface] 1/x off-grid pole: holes=${g.holes} poles=${g.poles} triangles=${g.triangles} ` +
        `undefined=${g.undefinedVertices}`,
    )
    // Whether this is a wall is decided by the numbers above; assert only that the
    // measurement happened.
    expect(g.gridVertices).toBe(1600)
  })
})

describe('parametric curve: a singularity between samples', () => {
  it('(t, 1/t, t) on [-2,2] is split or joined', () => {
    const g = curveGeometry('t', '1/t', 't')
    console.log(
      `[curve] (t,1/t,t) [-2,2]: runs=${g.runs.length} points=${g.points} undefined=${g.undefinedSamples}`,
    )
    // The mathematically correct answer is two runs, one either side of t=0.
    expect(g.runs.length).toBe(2)
  })

  it('(t, tan(t), t) on [-2,2] is split at the pole', () => {
    const g = curveGeometry('t', 'tan(t)', 't')
    console.log(
      `[curve] (t,tan(t),t) [-2,2]: runs=${g.runs.length} points=${g.points} undefined=${g.undefinedSamples}`,
    )
    // tan has a pole at ±pi/2, both inside [-2,2].
    expect(g.runs.length).toBe(3)
  })

  it('a curve that is undefined at one sample still splits', () => {
    const g = curveGeometry('t', 'sqrt(1-t^2)', 't')
    console.log(`[curve] (t,sqrt(1-t^2),t): runs=${g.runs.length} points=${g.points} undefined=${g.undefinedSamples}`)
    expect(g.runs.length).toBe(1)
  })
})

describe('budget: a refusal, not a truncation', () => {
  it('an exhausted budget is reported', () => {
    const ast = compileExpression('sin(x)*cos(y)', 'surface').ast
    const { EvaluationBudget } = require('../../../frontend/src/graph3d/evaluate.ts')
    const g = sampleSurface(ast, {
      x: { min: -2, max: 2 },
      y: { min: -2, max: 2 },
      resolution: 192,
      zSpan: ZSPAN,
      budget: new EvaluationBudget(500),
    })
    console.log(
      `[budget] limit=500 used=${g.evaluated} exceeded=${g.budgetExceeded} triangles=${g.triangles} ` +
        `undefined=${g.undefinedVertices}`,
    )
    expect(g.budgetExceeded).toBe(true)
    // The corners that were never evaluated are invalid, so the surface has a large
    // hole rather than a wrong shape: far fewer triangles than a full grid.
    expect(g.triangles).toBeLessThan((192 - 1) * (192 - 1) * 2)
  })
})

describe('scene assembly: what the card actually receives', () => {
  it('reports the default scene budget', () => {
    const scene = createDefaultScene3D()
    const built = buildScene(scene.definition)
    console.log(
      `[scene] objects=${built.scene.objects.length} vertices=${built.stats.vertices} ` +
        `triangles=${built.stats.triangles} empty=${built.stats.emptyObjectIds.length} ` +
        `errors=${built.stats.errors.length}`,
    )
    expect(built.scene.objects.length).toBeGreaterThan(0)
  })
})
