import { describe, expect, it } from 'vitest'
import {
  createCurve,
  createGraphSpec,
  CURVE_COLORS,
  DEFAULT_VIEW,
  EXPRESSION_TEMPLATES,
  validateExpression,
  validateGraphSpec,
} from './spec.ts'
import type { GraphSpec } from '../types/graph.ts'

function specWith(patch: Partial<GraphSpec>): GraphSpec {
  return { ...createGraphSpec(), ...patch }
}

function codes(spec: unknown): string[] {
  return validateGraphSpec(spec as GraphSpec).map((error) => error.code)
}

describe('a created graph is valid', () => {
  it('passes its own validator', () => {
    expect(validateGraphSpec(createGraphSpec())).toEqual([])
  })

  it('mints an id in the documented format', () => {
    expect(createGraphSpec().id).toMatch(
      /^grf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it('cascades placement so two new graphs do not stack', () => {
    const first = createGraphSpec({ index: 0 })
    const second = createGraphSpec({ index: 1 })
    expect(second.placement.x).not.toBe(first.placement.x)
    expect(second.placement.zIndex).toBeGreaterThan(first.placement.zIndex)
  })
})

describe('templates', () => {
  it('every template produces an ordinary valid graph', () => {
    for (const template of EXPRESSION_TEMPLATES) {
      const spec = createGraphSpec({
        curves: [createCurve(0, template.expression)],
        parameters: template.parameters ? [...template.parameters] : [],
      })
      expect(validateGraphSpec(spec), template.label).toEqual([])
    }
  })

  it('the parameterised template declares the names its expression uses', () => {
    const template = EXPRESSION_TEMPLATES.find((item) => item.label === 'With parameters')!
    const names = (template.parameters ?? []).map((parameter) => parameter.name)
    for (const name of ['a', 'b']) expect(names).toContain(name)
    // The expression must not parse without them, which proves the template is
    // not secretly relying on a hardcoded binding.
    expect(validateExpression(template.expression, []).ok).toBe(false)
    expect(validateExpression(template.expression, names).ok).toBe(true)
  })

  it('the rational template really has a discontinuity', () => {
    const template = EXPRESSION_TEMPLATES.find((item) => item.label === 'Rational')!
    expect(template.expression).toBe('1/x')
  })
})

describe('refusals', () => {
  it('rejects an unknown graph kind', () => {
    expect(codes(specWith({ kind: 'surface-3d' as GraphSpec['kind'] }))).toContain(
      'UNSUPPORTED_GRAPH_KIND',
    )
  })

  it('rejects an unordered or oversized domain', () => {
    const reversed = createGraphSpec({ domain: { min: 10, max: -10 } })
    expect(codes(reversed)).toContain('INVALID_DOMAIN')

    const wide = createGraphSpec({ domain: { min: -5_000_000, max: 5_000_000 } })
    expect(codes(wide)).toContain('INVALID_DOMAIN')
  })

  it('rejects a parameter that shadows a reserved name', () => {
    const spec = createGraphSpec({
      curves: [createCurve(0, 'pi*x')],
      parameters: [{ name: 'pi', value: 3 }],
    })
    expect(codes(spec)).toContain('RESERVED_IDENTIFIER')
  })

  it('rejects a duplicate parameter', () => {
    const spec = createGraphSpec({
      curves: [createCurve(0, 'a*x')],
      parameters: [
        { name: 'a', value: 1 },
        { name: 'a', value: 2 },
      ],
    })
    expect(codes(spec)).toContain('DUPLICATE_PARAMETER')
  })

  it('rejects a colour that is not #rrggbb', () => {
    const curve = createCurve(0, 'x')
    const spec = createGraphSpec({
      curves: [{ ...curve, style: { ...curve.style, color: 'red' } }],
    })
    expect(codes(spec)).toContain('INVALID_COLOR')
  })

  it('rejects an expression error and points at the curve', () => {
    const spec = createGraphSpec({ curves: [createCurve(0, 'sin(x')] })
    const errors = validateGraphSpec(spec)
    expect(errors[0].code).toBe('UNBALANCED_PARENTHESIS')
    expect(errors[0].path).toBe('definition.curves.0.expression')
  })

  it('rejects more than six curves', () => {
    const curves = Array.from({ length: 7 }, (_, index) => createCurve(index, 'x'))
    expect(codes(createGraphSpec({ curves }))).toContain('TOO_MANY_CURVES')
  })

  it('rejects a degenerate view', () => {
    const view = { ...DEFAULT_VIEW, xMax: DEFAULT_VIEW.xMin }
    expect(codes(specWith({ view }))).toContain('INVALID_DOMAIN')
  })

  it('rejects a non-finite view bound', () => {
    const view = { ...DEFAULT_VIEW, yMax: Number.NaN }
    expect(codes(specWith({ view }))).toContain('NOT_FINITE')
  })
})

describe('expression validation helper', () => {
  it('returns the canonical form for a valid expression', () => {
    expect(validateExpression('2x + 3')).toMatchObject({ ok: true, sexpr: '(+ (* 2 x) 3)' })
  })

  it('returns a positioned error for an invalid one', () => {
    const result = validateExpression('2x + c')
    expect(result.ok).toBe(false)
    expect(result.errors[0].code).toBe('UNDECLARED_PARAMETER')
    expect(result.errors[0].position).toBe(5)
  })
})

describe('curve colours', () => {
  it('are distinct, so two curves are never the same colour by accident', () => {
    expect(new Set(CURVE_COLORS).size).toBe(CURVE_COLORS.length)
  })
})
