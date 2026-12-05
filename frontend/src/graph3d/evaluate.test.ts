import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { evaluateIn, type Node } from '../graph/expr.ts'
import { ExpressionError, type GraphError } from '../graph/errors.ts'
import {
  EvaluationBudget,
  checkSceneBudget,
  compileExpression,
  evaluatePoint,
  planeGeometry,
  sampleCurve,
  sampleSurface,
} from './evaluate.ts'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from './limits.ts'

/**
 * The TypeScript half of the 3D expression contract.
 *
 * `backend/tests/fixtures/scene3d-corpus.json` is read here and by
 * `backend/tests/test_scene3d_expressions.py`. Both sides map `kind` to a variable
 * set with their own production code — `OBJECT_VARIABLES` here,
 * `variables_for_kind` there — so a drift in either mapping fails one of the two
 * suites rather than passing quietly.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const corpus = JSON.parse(
  readFileSync(join(SRC, 'backend/tests/fixtures/scene3d-corpus.json'), 'utf8'),
) as {
  parse: Array<{
    kind: Object3DKind
    expr: string
    parameters: string[]
    expect: 'accept' | 'reject'
    sexpr?: string
    code?: string
  }>
  numeric: Array<{
    kind: Object3DKind
    expr: string
    parameters: Record<string, number>
    vars: Record<string, number>
    expect: number | string
  }>
  generated: Array<{
    kind: Object3DKind
    expr?: string
    repeat?: { unit: string; count: number; tail: string }
    nest?: { depth: number; body: string }
    expect: 'accept' | 'reject'
    sexpr?: string
    code?: string
  }>
}

/**
 * Construct a generated case's expression from the fixture's build rule.
 *
 * The excessive-expression cases cannot be written as literals without pasting a
 * 600-character string into JSON, so the fixture says *how* to build one and both
 * suites build it the same way. One rule, two implementations, one input.
 */
function build(testCase: { repeat?: { unit: string; count: number; tail: string }; nest?: { depth: number; body: string } }): string {
  if (testCase.repeat) {
    return testCase.repeat.unit.repeat(testCase.repeat.count) + testCase.repeat.tail
  }
  const { depth, body } = testCase.nest!
  return '('.repeat(depth) + body + ')'.repeat(depth)
}

/** JSON cannot spell NaN or Infinity, so the fixture spells them as strings. */
function special(value: number | string): number {
  if (value === 'NaN') return NaN
  if (value === 'Infinity') return Infinity
  if (value === '-Infinity') return -Infinity
  return value
}

describe('shared 3D corpus — parse', () => {
  for (const testCase of [...corpus.parse, ...corpus.generated]) {
    const label = `${testCase.kind} ${testCase.expect}: ${JSON.stringify(testCase.expr)}`

    it(label, () => {
      const source = testCase.expr ?? build(testCase)
      const parameters = 'parameters' in testCase ? testCase.parameters : []

      if (testCase.expect === 'accept') {
        expect(compileExpression(source, testCase.kind, parameters).sexpr).toBe(testCase.sexpr)
        return
      }
      let caught: GraphError | null = null
      try {
        compileExpression(source, testCase.kind, parameters)
      } catch (error) {
        if (error instanceof ExpressionError) caught = error.detail
      }
      expect(caught, `${source.slice(0, 40)} should have been refused`).not.toBeNull()
      expect(caught?.code).toBe(testCase.code)
    })
  }
})

describe('shared 3D corpus — numeric', () => {
  for (const testCase of corpus.numeric) {
    const label = `${testCase.kind} ${JSON.stringify(testCase.expr)} at ${JSON.stringify(testCase.vars)}`

    it(label, () => {
      const compiled = compileExpression(
        testCase.expr,
        testCase.kind,
        Object.keys(testCase.parameters),
      )
      const value = evaluateIn(compiled.ast, testCase.vars, testCase.parameters)
      const expected = special(testCase.expect)

      if (Number.isNaN(expected)) {
        expect(Number.isNaN(value), `${testCase.expr} should be NaN, got ${value}`).toBe(true)
        return
      }
      if (!Number.isFinite(expected)) {
        expect(value, `${testCase.expr} should be ${expected}, got ${value}`).toBe(expected)
        return
      }
      expect(Math.abs(value - expected)).toBeLessThanOrEqual(
        Math.max(1e-12, Math.abs(expected) * 1e-12),
      )
    })
  }
})

describe('per-kind variable scope', () => {
  it('is the production mapping the corpus is written against', () => {
    expect(OBJECT_VARIABLES.surface).toEqual(['x', 'y'])
    expect(OBJECT_VARIABLES.plane).toEqual(['x', 'y'])
    expect(OBJECT_VARIABLES.curve).toEqual(['t'])
    expect(OBJECT_VARIABLES.point).toEqual([])
  })

  it('refuses another kind’s variable', () => {
    expect(() => compileExpression('t', 'surface')).toThrow(ExpressionError)
    expect(() => compileExpression('x', 'curve')).toThrow(ExpressionError)
    expect(() => compileExpression('y', 'point')).toThrow(ExpressionError)
  })
})

/** A tiny helper so the geometry tests read as mathematics. */
function surface(
  expression: string,
  resolution = 16,
  parameters: Record<string, number> = {},
  zSpan = 8,
) {
  const compiled = compileExpression(expression, 'surface', Object.keys(parameters))
  return sampleSurface(compiled.ast, {
    x: { min: -2, max: 2 },
    y: { min: -2, max: 2 },
    resolution,
    zSpan,
    parameters: Object.entries(parameters).map(([name, value]) => ({ name, value })),
  })
}

describe('surface geometry', () => {
  it('builds a full grid where the function is defined', () => {
    const geometry = surface('x^2 + y^2')
    expect(geometry.gridVertices).toBe(256)
    expect(geometry.undefinedVertices).toBe(0)
    expect(geometry.holes).toBe(0)
    // 15 x 15 cells, two triangles each.
    expect(geometry.triangles).toBe(450)
    expect(geometry.budgetExceeded).toBe(false)
  })

  it('turns an undefined region into a hole, not a zero', () => {
    // sqrt(x) has no value for x < 0. On a 16-point grid the left 8 columns are
    // undefined (128 of 256 corners) and every cell touching them is dropped (120
    // of 225) — the right half is still drawn, which is what makes this a hole
    // rather than a failure.
    const geometry = surface('sqrt(x)')
    expect(geometry.undefinedVertices).toBe(128)
    expect(geometry.holes).toBe(120)
    expect(geometry.triangles).toBe(210)
  })

  it('drops a pole instead of drawing a wall', () => {
    // The pole rule only fires when both sides of an asymptote are individually
    // finite but their jump exceeds the clip — so the case has to be constructed.
    // `1/x` on [-0.01, 0.01] at 8 points straddles the axis with values around
    // +/-700: inside the 1 000 clip individually, 1 400 apart as a jump.
    const compiled = compileExpression('1/x', 'surface')
    const geometry = sampleSurface(compiled.ast, {
      x: { min: -0.01, max: 0.01 },
      y: { min: -0.01, max: 0.01 },
      resolution: 8,
      zSpan: 1,
    })
    expect(geometry.poles).toBe(7)
    expect(geometry.undefinedVertices).toBe(0)
  })

  it('lets a sampled singularity be cut by magnitude when the grid reaches it', () => {
    // At 16 points the grid never samples near enough to x*y = 0 for any value to
    // exceed the cut, so the surface is complete — correctly. At 192 the nearest
    // corner is close enough that the magnitude cut removes it.
    const coarse = surface('1/(x*y)', 16, {}, 8)
    expect(coarse.undefinedVertices).toBe(0)
    expect(coarse.triangles).toBe(450)

    const fine = surface('1/(x*y)', 192, {}, 8)
    expect(fine.undefinedVertices).toBeGreaterThan(0)
    expect(fine.holes).toBeGreaterThan(0)
    expect(fine.triangles).toBeLessThan(2 * 191 * 191)
  })

  it('reports the resolution it actually used, clamped to the limits', () => {
    expect(surface('x', 4).resolution).toBe(GRAPH3D_LIMITS.minResolution)
    expect(surface('x', 9999).resolution).toBe(GRAPH3D_LIMITS.maxResolution)
  })

  it('stops when the evaluation budget runs out, and says so', () => {
    const compiled = compileExpression('x*y', 'surface')
    const budget = new EvaluationBudget(10)
    const geometry = sampleSurface(compiled.ast, {
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
      resolution: 16,
      zSpan: 4,
      budget,
    })
    expect(geometry.budgetExceeded).toBe(true)
    expect(geometry.triangles).toBe(0)
  })
})

describe('curve geometry', () => {
  function curve(expressions: [string, string, string], samples = 64) {
    const nodes = expressions.map((expression) => compileExpression(expression, 'curve').ast)
    return sampleCurve(nodes as [Node, Node, Node], {
      t: { min: 0, max: 2 * Math.PI },
      samples,
    })
  }

  it('samples a helix as one continuous run', () => {
    const geometry = curve(['2*cos(t)', '2*sin(t)', 't/3'])
    expect(geometry.runs).toHaveLength(1)
    expect(geometry.points).toBe(64)
    expect(geometry.undefinedSamples).toBe(0)
  })

  it('breaks the curve where it is undefined', () => {
    // 1/(t - pi) is undefined only at t = pi, which a 64-sample grid does not hit
    // exactly; sqrt(t - pi) is undefined on the whole first half.
    const geometry = curve(['cos(t)', 'sin(t)', 'sqrt(t - pi)'])
    expect(geometry.undefinedSamples).toBeGreaterThan(0)
    expect(geometry.runs.length).toBeGreaterThanOrEqual(1)
    expect(geometry.points).toBeLessThan(64)
  })

  it('refuses half a coordinate', () => {
    const geometry = curve(['cos(t)', 'sqrt(-1)', 't'])
    expect(geometry.points).toBe(0)
    expect(geometry.runs).toHaveLength(0)
  })
})

describe('points and planes', () => {
  it('evaluates a fixed point', () => {
    const nodes = ['1', '2', '3'].map((expression) => compileExpression(expression, 'point').ast)
    const result = evaluatePoint(nodes as [Node, Node, Node])
    expect(result.point).toEqual({ x: 1, y: 2, z: 3 })
  })

  it('distinguishes an undefined point from an out-of-range one', () => {
    const undefinedNodes = ['sqrt(-1)', '2', '3'].map(
      (expression) => compileExpression(expression, 'point').ast,
    )
    expect(evaluatePoint(undefinedNodes as [Node, Node, Node]).reason).toBe('undefined')

    const farNodes = ['1e9', '2', '3'].map((expression) => compileExpression(expression, 'point').ast)
    expect(evaluatePoint(farNodes as [Node, Node, Node]).reason).toBe('out-of-range')
  })

  it('gives a plane four exact corners', () => {
    const compiled = compileExpression('2x - 3y + 1', 'plane')
    const geometry = planeGeometry(compiled.ast, {
      x: { min: -2, max: 2 },
      y: { min: -2, max: 2 },
    })
    expect(geometry).not.toBeNull()
    // Corners are (-2,-2), (2,-2), (2,2), (-2,2); each is an x, y, z triple.
    // (-2,-2) -> 2(-2) - 3(-2) + 1 = 3
    expect(geometry?.positions[2]).toBe(3)
    // (2,2) -> 4 - 6 + 1 = -1
    expect(geometry?.positions[8]).toBe(-1)
    // (-2,2) -> -4 - 6 + 1 = -9
    expect(geometry?.positions[11]).toBe(-9)
  })

  it('refuses a plane that is undefined at a corner', () => {
    const compiled = compileExpression('sqrt(x)', 'plane')
    expect(planeGeometry(compiled.ast, { x: { min: -2, max: 2 }, y: { min: -1, max: 1 } })).toBeNull()
  })
})

describe('scene budget', () => {
  it('accepts a scene inside the ceilings', () => {
    const result = checkSceneBudget([{ vertices: 1000, triangles: 2000 }])
    expect(result.withinLimits).toBe(true)
  })

  it('refuses too many vertices and names the reason', () => {
    const result = checkSceneBudget([{ vertices: 250_000, triangles: 1000 }])
    expect(result.withinLimits).toBe(false)
    expect(result.reason).toBe('too-many-vertices')
  })

  it('refuses too many triangles and names the reason', () => {
    const result = checkSceneBudget([{ vertices: 1000, triangles: 500_000 }])
    expect(result.withinLimits).toBe(false)
    expect(result.reason).toBe('too-many-triangles')
  })

  it('matches the arithmetic the backend quotes', () => {
    // The vertex ceiling has to bind *inside* the per-scene caps, or it is dead
    // code pretending to be a defence. Three surfaces at the maximum resolution of
    // 192 is 110 592 vertices and is refused; three at 128 is 49 152 and passes.
    const max = GRAPH3D_LIMITS.maxResolution
    expect(3 * max * max).toBeGreaterThan(GRAPH3D_LIMITS.maxTotalVertices)
    expect(3 * 128 * 128).toBeLessThan(GRAPH3D_LIMITS.maxTotalVertices)
  })
})
