import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ExpressionError, type GraphError } from './errors.ts'
import { evaluate, parseExpression, toSexpr } from './expr.ts'

/**
 * The TypeScript half of the expression contract.
 *
 * `backend/tests/fixtures/expression-corpus.json` is read by the Python suite and
 * by this one. Two implementations of one grammar only stay honest if a single
 * set of inputs has to produce a single set of outputs, so a precedence change or
 * a renamed error code on either side fails CI here.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const corpus = JSON.parse(
  readFileSync(join(SRC, 'backend/tests/fixtures/expression-corpus.json'), 'utf8'),
) as Array<{
  expr: string
  parameters: string[]
  expect: 'accept' | 'reject'
  sexpr?: string
  rawNumerals?: readonly string[]
  code?: string
}>

function parse(expression: string, parameters: string[] = []) {
  return parseExpression(expression, parameters)
}

describe('shared corpus', () => {
  for (const testCase of corpus) {
    const label = `${testCase.expect}: ${JSON.stringify(testCase.expr)}`

    it(label, () => {
      if (testCase.expect === 'accept') {
        const result = parse(testCase.expr, testCase.parameters)
        expect(result.sexpr).toBe(testCase.sexpr)
        if (testCase.rawNumerals) {
          expect(result.source).toBe(testCase.expr)
          expect(result.numeralLexemes).toEqual(testCase.rawNumerals)
        }
        return
      }
      let caught: GraphError | null = null
      try {
        parse(testCase.expr, testCase.parameters)
      } catch (error) {
        if (error instanceof ExpressionError) caught = error.detail
        else throw error
      }
      expect(caught, 'expected the parser to refuse this input').not.toBeNull()
      expect(caught!.code).toBe(testCase.code)
    })
  }
})

it('retains exact source separately from normalized tokens and binary64 graph evaluation', () => {
  const a = parse('0.1*x²'), b = parse('0.10000000000000001*x²')
  expect(b.source).toBe('0.10000000000000001*x²')
  expect(b.numeralLexemes).toEqual(['0.10000000000000001','2'])
  expect(a.sexpr).toBe(b.sexpr)
  expect(evaluate(a.ast, 2, {})).toBe(evaluate(b.ast, 2, {}))
})

describe('precedence', () => {
  const cases: Array<[string, string]> = [
    ['-x^2', '(- (^ x 2))'],
    ['2^-1', '(^ 2 (- 1))'],
    ['2^3^2', '(^ 2 (^ 3 2))'],
    ['2/2/2', '(/ (/ 2 2) 2)'],
    ['1 - 2 - 3', '(- (- 1 2) 3)'],
    ['2 + 3 * 4', '(+ 2 (* 3 4))'],
  ]

  for (const [expression, sexpr] of cases) {
    it(`${expression} parses as ${sexpr}`, () => {
      expect(parse(expression).sexpr).toBe(sexpr)
    })
  }
})

describe('evaluation', () => {
  const evaluateAt = (expression: string, x: number, parameters: Record<string, number> = {}) =>
    evaluate(parse(expression, Object.keys(parameters)).ast, x, parameters)

  it('evaluates the four M7.1 worked examples', () => {
    expect(evaluateAt('2x + 3', 2)).toBe(7)
    expect(evaluateAt('x^2', 3)).toBe(9)
    expect(evaluateAt('sin(x)', 0)).toBe(0)
    expect(evaluateAt('a*x^2 + b', 2, { a: 3, b: 1 })).toBe(13)
  })

  it('returns a non-finite value rather than throwing at a pole', () => {
    expect(Number.isFinite(evaluateAt('1/x', 0))).toBe(false)
    expect(Number.isFinite(evaluateAt('ln(x)', -1))).toBe(false)
    expect(Number.isFinite(evaluateAt('sqrt(x)', -4))).toBe(false)
  })

  it('treats log as base 10 and ln as natural', () => {
    expect(evaluateAt('log(100)', 0)).toBeCloseTo(2, 10)
    expect(evaluateAt('ln(e)', 0)).toBeCloseTo(1, 10)
  })

  it('parses xy as one name and says how to multiply', () => {
    try {
      parse('xy')
      throw new Error('should have failed')
    } catch (error) {
      const detail = (error as ExpressionError).detail
      expect(detail.code).toBe('UNDECLARED_PARAMETER')
      expect(detail.message).toContain('x*y')
    }
  })
})

describe('safety', () => {
  const hostile = [
    "__import__('os').system('id')",
    'x; alert(1)',
    'constructor.constructor("return 1")()',
    'x.__proto__',
    'lambda: 1',
    'x\u0000',
  ]

  for (const payload of hostile) {
    it(`refuses ${JSON.stringify(payload)}`, () => {
      expect(() => parse(payload)).toThrow(ExpressionError)
    })
  }

  it('produces data, never anything callable', () => {
    const { ast } = parse('sin(x) + a*x', ['a'])
    const walk = (node: unknown) => {
      expect(typeof node).toBe('object')
      for (const value of Object.values(node as Record<string, unknown>)) {
        if (value && typeof value === 'object') walk(value)
        else expect(typeof value).not.toBe('function')
      }
    }
    walk(ast)
    expect(toSexpr(ast)).toBe('(+ (sin x) (* a x))')
  })
})
