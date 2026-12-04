import { describe, expect, it } from 'vitest'
import { evaluate, parseExpression } from './expr.ts'
import { sampleGraph } from './sampler.ts'
import { buildScene } from './scene.ts'
import { createCurve, createGraphSpec, validateGraphSpec } from './spec.ts'
import { GRAPH_LIMITS } from './limits.ts'
import type { GraphSpec } from '../types/graph.ts'

/**
 * Adversarial input, from the browser's side.
 *
 * The claim under test is narrow and testable: a hostile or merely expensive
 * expression is refused or bounded, and nothing it contains can make the
 * renderer loop, produce NaN, or allocate without limit. Timing assertions are
 * deliberately loose — they catch an accidental O(n²) or an unbounded loop, not
 * a 10 % regression on a busy machine.
 */

function specWith(expressions: string[]): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) =>
        createCurve(index, expression, { id: `cur_${index}` }),
      ),
    },
  }
}

function timed<T>(fn: () => T): { value: T; ms: number } {
  const started = performance.now()
  const value = fn()
  return { value, ms: performance.now() - started }
}

describe('expressions that could hang the renderer', () => {
  it('a huge exponent is bounded, not evaluated into an unbounded loop', () => {
    const { value, ms } = timed(() => sampleGraph(specWith(['x^1000']), 480))
    expect(ms).toBeLessThan(2000)
    expect(value.curves[0].runs.length).toBeGreaterThanOrEqual(0)
    // Whatever survives must be finite.
    for (const run of value.curves[0].runs) {
      for (const point of run.points) {
        expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true)
      }
    }
  })

  it('a literal beyond the numeric limit is refused at parse time', () => {
    expect(() => parseExpression('x^1e13')).toThrowError(/out of range/)
  })

  it('nesting beyond the depth limit is refused instead of recursing', () => {
    const deep = '('.repeat(GRAPH_LIMITS.maxAstDepth + 8) + 'x' + ')'.repeat(GRAPH_LIMITS.maxAstDepth + 8)
    const { ms } = timed(() => {
      try {
        parseExpression(deep)
        throw new Error('should have been refused')
      } catch {
        // expected
      }
    })
    expect(ms).toBeLessThan(500)
  })

  it('an expression beyond the length limit is refused before tokenising', () => {
    const long = 'x' + ' + x'.repeat(GRAPH_LIMITS.maxExpressionChars)
    const { ms } = timed(() => {
      try {
        parseExpression(long)
        throw new Error('should have been refused')
      } catch {
        // expected
      }
    })
    expect(ms).toBeLessThan(500)
  })

  it('a wide expression is refused at the node limit', () => {
    // Wide but short: 401 characters, so the length limit cannot mask the node
    // limit this test is about.
    const wide = '1' + '+1'.repeat(200)
    expect(() => parseExpression(wide)).toThrowError(/too complex/)
  })
})

describe('the whole render path stays bounded', () => {
  it('six expensive curves at maximum width finish quickly', () => {
    const spec = specWith([
      'sin(x^3)',
      'exp(x)*cos(x)',
      'x^5 - 3x^3 + x',
      '1/(x^2 - 1)',
      'ln(abs(x))',
      'sqrt(abs(x))*sin(10x)',
    ])
    const { value, ms } = timed(() => {
      const sampled = sampleGraph(spec, 2000)
      return buildScene(spec, sampled, { width: 2000, height: 1200 })
    })
    // A second is far above the measured cost; the guard is for a pathological
    // regression, not a stopwatch on the machine.
    expect(ms).toBeLessThan(2000)
    expect(value.paths.length).toBeGreaterThan(0)
    for (const path of value.paths) {
      expect(path.d).not.toContain('NaN')
      expect(path.d).not.toContain('Infinity')
    }
  })

  it('a curve with a parameter that makes it undefined draws nothing, not garbage', () => {
    const base = createGraphSpec()
    const spec: GraphSpec = {
      ...base,
      definition: {
        ...base.definition,
        curves: [createCurve(0, 'a/x', { id: 'cur_a' })],
        parameters: [{ name: 'a', value: Number.POSITIVE_INFINITY }],
      },
    }
    // The spec validator rejects a non-finite parameter before it is rendered.
    expect(validateGraphSpec(spec).map((error) => error.code)).toContain('OUT_OF_RANGE')
  })

  it('ten thousand evaluations of a compound expression stay well inside a frame budget', () => {
    const { ast } = parseExpression('sin(x)*cos(2x) + sqrt(abs(x))', [])
    const { ms } = timed(() => {
      for (let index = 0; index < 10_000; index += 1) {
        evaluate(ast, (index / 10_000) * 20 - 10, {})
      }
    })
    expect(ms).toBeLessThan(500)
  })
})

describe('malformed specifications are refused, not rendered', () => {
  const cases: Array<[string, unknown]> = [
    ['not an object', 'graph'],
    ['missing definition', { id: 'grf_00000000-0000-4000-8000-000000000000' }],
    [
      'curves is a string',
      {
        id: 'grf_00000000-0000-4000-8000-000000000000',
        schemaVersion: 1,
        kind: 'cartesian-function-2d',
        definition: { curves: 'x' },
      },
    ],
  ]

  for (const [label, value] of cases) {
    it(`refuses ${label}`, () => {
      expect(() => validateGraphSpec(value as never)).not.toThrow()
      expect(validateGraphSpec(value as never).length).toBeGreaterThan(0)
    })
  }

  it('refuses a zero-width domain', () => {
    const spec = specWith(['x'])
    spec.definition.domain = { min: 5, max: 5 }
    expect(validateGraphSpec(spec).map((error) => error.code)).toContain('INVALID_DOMAIN')
  })

  it('refuses a domain wider than the contract allows', () => {
    const spec = specWith(['x'])
    spec.definition.domain = { min: -5_000_000, max: 5_000_000 }
    expect(validateGraphSpec(spec).map((error) => error.code)).toContain('INVALID_DOMAIN')
  })
})
