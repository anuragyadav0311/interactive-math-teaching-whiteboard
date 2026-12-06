import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { evaluate, parseExpression } from './expr.ts'
import { sampleGraph } from './sampler.ts'
import { createCurve, createGraphSpec, summariseGraph } from './spec.ts'
import { buildScene } from './scene.ts'
import type { GraphSpec } from '../types/graph.ts'

/**
 * Golden mathematical checks for the supported graph set.
 *
 * The expected values in `backend/tests/fixtures/graph-golden.json` were computed
 * with **Python's math module**, not by the code under test. This is numeric
 * verification at selected points — it is not a symbolic proof, and a renderer
 * drawing a plausible curve proves nothing on its own.
 *
 * What is checked: function values at chosen x, domain behaviour (where a value
 * is undefined it must not appear as a number), that no NaN or Infinity reaches
 * path data, and that discontinuities are never joined.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const golden = JSON.parse(
  readFileSync(join(SRC, 'backend/tests/fixtures/graph-golden.json'), 'utf8'),
) as {
  cases: Array<{
    expression: string
    parameters: Record<string, number>
    points: Array<{ x: number; expected: number | null }>
  }>
  roots: { expression: string; values: number[] }
}

function valueAt(expression: string, parameters: Record<string, number>, x: number): number {
  const { ast } = parseExpression(expression, Object.keys(parameters))
  return evaluate(ast, x, parameters)
}

function specWith(expression: string, parameters: Record<string, number> = {}): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    definition: {
      ...base.definition,
      curves: [createCurve(0, expression, { id: 'cur_golden' })],
      parameters: Object.entries(parameters).map(([name, value]) => ({ name, value })),
    },
  }
}

describe('golden values', () => {
  for (const testCase of golden.cases) {
    const label = `${testCase.expression}${
      Object.keys(testCase.parameters).length > 0
        ? ` (${Object.entries(testCase.parameters)
            .map(([key, value]) => `${key}=${value}`)
            .join(', ')})`
        : ''
    }`

    it(`${label} matches Python's math module`, () => {
      for (const point of testCase.points) {
        const actual = valueAt(testCase.expression, testCase.parameters, point.x)
        if (point.expected === null) {
          expect(
            Number.isFinite(actual),
            `${label} at x=${point.x} should be undefined, got ${actual}`,
          ).toBe(false)
          continue
        }
        expect(Number.isFinite(actual), `${label} at x=${point.x} was ${actual}`).toBe(true)
        const tolerance = Math.max(1e-9, Math.abs(point.expected) * 1e-9)
        expect(Math.abs(actual - point.expected)).toBeLessThanOrEqual(tolerance)
      }
    })
  }
})

describe('domain behaviour', () => {
  it('sqrt(x) is undefined for x < 0 and defined from 0', () => {
    expect(Number.isFinite(valueAt('sqrt(x)', {}, -0.001))).toBe(false)
    expect(valueAt('sqrt(x)', {}, 0)).toBe(0)
    expect(valueAt('sqrt(x)', {}, 9)).toBe(3)
  })

  it('log and ln are undefined at and below zero', () => {
    for (const expression of ['log(x)', 'ln(x)']) {
      expect(Number.isFinite(valueAt(expression, {}, 0))).toBe(false)
      expect(Number.isFinite(valueAt(expression, {}, -1))).toBe(false)
      expect(valueAt(expression, {}, 1)).toBe(0)
    }
  })

  it('samples the window, not just the declared domain', () => {
    // A narrower domain must not clip the curve: a line should run to the edges
    // of the plot, which is what a reader expects from "y = x".
    const spec = specWith('x')
    spec.definition.domain = { min: -3, max: 3 }
    spec.view = { ...spec.view, xMin: -10, xMax: 10 }
    const points = sampleGraph(spec, 480).curves[0].runs.flatMap((run) => run.points)
    expect(points[0].x).toBeCloseTo(-10, 6)
    expect(points[points.length - 1].x).toBeCloseTo(10, 6)
  })

  it('samples the window even when the declared domain is wider', () => {
    // Corrected contract. The declared domain is the *authoring* interval: it is
    // the default window and the frame "Fit" uses. It is not a clip, and it is
    // not extra work either — sampling outside the window only spends budget on
    // points the clip path hides. The drawn segment is identical either way, but
    // the density is not: sampling the union of a declared [-40, 40] and a
    // [-5, 5] window put 8× too few points on the visible slice, and at a far pan
    // the curve visibly coarsened (`navigation.test.ts` pins that case).
    const spec = specWith('x')
    spec.definition.domain = { min: -40, max: 40 }
    spec.view = { ...spec.view, xMin: -5, xMax: 5 }
    const points = sampleGraph(spec, 480).curves[0].runs.flatMap((run) => run.points)
    expect(points[0].x).toBeCloseTo(-5, 6)
    expect(points[points.length - 1].x).toBeCloseTo(5, 6)
    expect(points.length).toBeGreaterThan(200)
  })

  it('sampled points stay inside the sampled window', () => {
    const spec = specWith('sin(x)')
    spec.definition.domain = { min: -3, max: 7 }
    spec.view = { ...spec.view, xMin: -10, xMax: 10 }
    for (const point of sampleGraph(spec, 480).curves[0].runs.flatMap((run) => run.points)) {
      expect(point.x).toBeGreaterThanOrEqual(-10 - 1e-9)
      expect(point.x).toBeLessThanOrEqual(10 + 1e-9)
    }
  })

  it('an undefined region produces a gap, not zeros', () => {
    // sqrt(x) has no real values below zero. Across a window that includes both
    // sides, the left half must be absent rather than drawn at y = 0.
    const spec = specWith('sqrt(x)')
    spec.definition.domain = { min: -10, max: 10 }
    spec.view = { ...spec.view, xMin: -10, xMax: 10 }
    const sampled = sampleGraph(spec, 480)
    const points = sampled.curves[0].runs.flatMap((run) => run.points)
    expect(points.length).toBeGreaterThan(0)
    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(-1e-9)
      expect(point.y).toBeGreaterThanOrEqual(0)
    }
    expect(sampled.curves[0].dropped).toBeGreaterThan(0)
  })
})

describe('no NaN or infinity reaches the output', () => {
  const expressions = ['1/x', 'tan(x)', 'ln(x)', 'sqrt(x)', 'x^1000', '2^x', '1/(x^2 - 1)']

  for (const expression of expressions) {
    it(`${expression} produces only finite path coordinates`, () => {
      const spec = specWith(expression)
      const sampled = sampleGraph(spec, 480)
      const scene = buildScene(spec, sampled, { width: 480, height: 360 })
      expect(scene.paths.length).toBeGreaterThan(0)
      for (const path of scene.paths) {
        expect(path.d).not.toContain('NaN')
        expect(path.d).not.toContain('Infinity')
        // Every coordinate in the path data must parse as a finite number.
        const numbers = path.d
          .split(/[ML]/)
          .filter(Boolean)
          .flatMap((pair) => pair.split(','))
          .map(Number)
        expect(numbers.every((value) => Number.isFinite(value))).toBe(true)
      }
    })
  }

  it('a huge exponent overflows to a gap, not to a line across the plot', () => {
    const spec = specWith('x^1000')
    spec.view = { ...spec.view, yMin: -10, yMax: 10 }
    const sampled = sampleGraph(spec, 480)
    const points = sampled.curves[0].runs.flatMap((run) => run.points)
    expect(points.every((point) => Number.isFinite(point.y))).toBe(true)
    expect(sampled.curves[0].issues).toContain('numeric')
    const scene = buildScene(spec, sampled, { width: 480, height: 360 })
    expect(scene.paths).toHaveLength(1)
    const xs = scene.paths[0].d.split(/[ML]/).filter(Boolean).map((pair) => Number(pair.split(',')[0]))
    const xEdge = 10 ** (1 / 1000)
    const projected = scene.plot.x + ((xEdge - spec.view.xMin) / (spec.view.xMax - spec.view.xMin)) * scene.plot.width
    expect(Math.abs(Math.max(...xs) - projected)).toBeLessThanOrEqual(0.65)
  })
})

describe('discontinuities are never joined', () => {
  it('1/x renders as two branches', () => {
    expect(sampleGraph(specWith('1/x'), 480).curves[0].runs).toHaveLength(2)
  })

  it('tan(x) renders as one branch per period on [-10, 10]', () => {
    expect(sampleGraph(specWith('tan(x)'), 480).curves[0].runs).toHaveLength(7)
  })

  it('1/(x^2 - 1) renders as three branches, one per interval', () => {
    const spec = specWith('1/(x^2 - 1)')
    spec.view = { ...spec.view, yMin: -10, yMax: 10 }
    expect(sampleGraph(spec, 480).curves[0].runs).toHaveLength(3)
  })

  it('a continuous function stays in one run', () => {
    for (const expression of ['2x + 3', 'x^2', 'sin(x)', 'cos(x)', 'exp(x)']) {
      expect(sampleGraph(specWith(expression), 480).curves[0].runs).toHaveLength(1)
    }
  })
})

describe('multiple roots', () => {
  it('x^3 - 3x changes sign exactly three times across its domain', () => {
    // A numeric cross-check against the roots stated in the fixture
    // (-sqrt(3), 0, sqrt(3)); it is not a proof that those are the only roots.
    const spec = specWith('x^3 - 3x')
    const points = sampleGraph(spec, 480).curves[0].runs.flatMap((run) => run.points)
    // An exactly sampled zero lies between the two signs and is one crossing.
    const signs = points.filter(({ y }) => y !== 0).map(({ y }) => Math.sign(y))
    let crossings = 0
    for (let index = 1; index < signs.length; index += 1) {
      if (signs[index - 1] !== signs[index]) crossings += 1
    }
    expect(crossings).toBe(3)
    for (const root of golden.roots.values) {
      expect(Math.abs(valueAt('x^3 - 3x', {}, root))).toBeLessThan(1e-9)
    }
  })
})

describe('parameters', () => {
  it('a parameter change moves the curve, and only where it should', () => {
    const atZero = valueAt('a*x^2 + b', { a: 1, b: 0 }, 0)
    const afterChange = valueAt('a*x^2 + b', { a: 1, b: 5 }, 0)
    expect(atZero).toBe(0)
    expect(afterChange).toBe(5)
    // x = 0 is unaffected by `a`.
    expect(valueAt('a*x^2 + b', { a: 99, b: 0 }, 0)).toBe(0)
  })

  it('sampling reflects the current parameter values', () => {
    const spec = specWith('a*x', { a: 1 })
    const one = sampleGraph(spec, 480).curves[0].runs[0].points.at(-1)!.y
    const three = sampleGraph(
      {
        ...spec,
        definition: { ...spec.definition, parameters: [{ name: 'a', value: 3 }] },
      },
      480,
    ).curves[0].runs[0].points.at(-1)!.y
    expect(three).toBeCloseTo(one * 3, 6)
  })
})

describe('labels and axis behaviour', () => {
  it('labels a single curve with its expression', () => {
    expect(summariseGraph(specWith('2x + 3'))).toBe('y = 2x + 3')
  })

  it('prefers an explicit label', () => {
    const spec = specWith('2x + 3')
    spec.definition.curves[0].label = 'Budget line'
    expect(summariseGraph(spec)).toBe('Budget line')
  })

  it('summarises several curves by count', () => {
    const base = createGraphSpec()
    const spec: GraphSpec = {
      ...base,
      definition: {
        ...base.definition,
        curves: [createCurve(0, 'x', { id: 'cur_a' }), createCurve(1, 'x^2', { id: 'cur_b' })],
      },
    }
    expect(summariseGraph(spec)).toBe('2 functions')
  })

  it('places tick labels at round values inside the window', () => {
    const spec = specWith('sin(x)')
    const scene = buildScene(spec, sampleGraph(spec, 480), { width: 480, height: 360 })
    const labels = scene.ticks.map((tick) => Number(tick.text)).filter((v) => Number.isFinite(v))
    expect(labels.length).toBeGreaterThan(2)
    for (const value of labels) {
      expect(value).toBeGreaterThanOrEqual(spec.view.xMin)
      expect(value).toBeLessThanOrEqual(spec.view.xMax)
    }
  })
})

describe('unsupported expressions produce a clear error', () => {
  const unsupported: Array<[string, string]> = [
    ['sin(x', 'UNBALANCED_PARENTHESIS'],
    ['sinn(x)', 'UNKNOWN_FUNCTION'],
    ['y', 'UNDECLARED_PARAMETER'],
    ['2x + c', 'UNDECLARED_PARAMETER'],
    ['x y', 'AMBIGUOUS_IMPLICIT_MULTIPLICATION'],
    ['x!', 'UNEXPECTED_CHARACTER'],
  ]

  for (const [expression, code] of unsupported) {
    it(`${expression} reports ${code}`, () => {
      expect(() => parseExpression(expression)).toThrowError(
        expect.objectContaining({ detail: expect.objectContaining({ code }) }),
      )
    })
  }
})
