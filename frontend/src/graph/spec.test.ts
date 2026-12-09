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

// ---------------------------------------------------------------------------
// M8.U5.1 — mathematical constructions: validation, geometry, cascade
// ---------------------------------------------------------------------------

import { buildConstructionOverlay, constructionsOf, validateConstructions, withoutCurve } from './constructions.ts'
import type { GraphConstruction } from '../types/graph.ts'

function specWithConstructions(items: GraphConstruction[]): GraphSpec {
  const base = createGraphSpec()
  const primary = base.definition.curves[0]?.id ?? ''
  // The helper writes `cur_curve1`; curve ids are minted per spec, so map it
  // onto this spec's first curve. An id the spec does not own stays missing.
  const remap = (id: string) => (id === 'cur_curve1' ? primary : id)
  const list = items.map((item) => ({
    ...item,
    curveId: remap(item.curveId),
    ...('compareCurveId' in item && item.compareCurveId ? { compareCurveId: remap(item.compareCurveId) } : {}),
  }) as GraphConstruction)
  return { ...base, definition: { ...base.definition, constructions: list } }
}

const integral: GraphConstruction = {
  id: 'con_integral1',
  kind: 'integral',
  curveId: 'cur_curve1',
  from: 0,
  to: 2,
  visible: true,
  showValue: true,
}

describe('M8.U5.1 construction validation', () => {
  it('accepts a typed construction and validates it end to end', () => {
    const spec = specWithConstructions([integral])
    expect(validateGraphSpec(spec)).toEqual([])
    expect(validateConstructions(spec.definition)).toEqual([])
  })

  it('refuses a construction that references a missing curve', () => {
    const spec = specWithConstructions([{ ...integral, curveId: 'cur_gone' } as GraphConstruction])
    const errors = validateGraphSpec(spec)
    expect(errors.map((error) => error.code)).toEqual(['UNKNOWN_CURVE_REFERENCE'])
    expect(errors[0]?.path).toBe('definition.constructions.0.curveId')
  })

  it('refuses unordered, non-finite and out-of-range bounds', () => {
    expect(codes(specWithConstructions([{ ...integral, from: 3, to: 1 } as GraphConstruction])))
      .toContain('INVALID_DOMAIN')
    expect(codes(specWithConstructions([{ ...integral, from: Number.NaN } as GraphConstruction])))
      .toContain('NOT_FINITE')
    expect(codes(specWithConstructions([{ ...integral, from: -5_000_000 } as GraphConstruction])))
      .toContain('OUT_OF_RANGE')
  })

  it('caps the rectangle count and the constructions per graph', () => {
    const riemann: GraphConstruction = {
      id: 'con_riem1', kind: 'riemann', curveId: 'cur_curve1',
      from: 0, to: 1, count: 500, method: 'left', visible: true,
    }
    expect(codes(specWithConstructions([riemann]))).toContain('OUT_OF_RANGE')
    const many = Array.from({ length: 13 }, (_, index) => ({ ...integral, id: `con_${index}` } as GraphConstruction))
    expect(codes(specWithConstructions(many))).toContain('TOO_MANY_CONSTRUCTIONS')
  })

  it('refuses duplicate ids and two-curve types naming one curve', () => {
    expect(codes(specWithConstructions([integral, { ...integral } as GraphConstruction])))
      .toContain('DUPLICATE_CONSTRUCTION_ID')
    const area: GraphConstruction = {
      id: 'con_area1', kind: 'area-between', curveId: 'cur_curve1',
      compareCurveId: 'cur_curve1', from: 0, to: 1, visible: true, showValue: true,
    }
    expect(codes(specWithConstructions([area]))).toContain('INVALID_CONSTRUCTION')
  })

  it('drops every construction that referenced a deleted curve', () => {
    const spec = createGraphSpec()
    const primary = spec.definition.curves[0]?.id ?? ''
    const otherId = 'cur_other2'
    const items: GraphConstruction[] = [
      { ...integral, curveId: primary },
      {
        id: 'con_area1', kind: 'area-between', curveId: otherId,
        compareCurveId: primary, from: 0, to: 1, visible: true, showValue: true,
      },
      { id: 'con_der1', kind: 'derivative', curveId: otherId, visible: true },
    ]
    const kept = withoutCurve(items, primary)
    expect(kept.map((item) => item.id)).toEqual(['con_der1'])
  })
})

describe('M8.U5.1 construction geometry and readouts', () => {
  it('shades the integral of x^2 on [0, 2] and reports about 8/3', () => {
    const base = createGraphSpec()
    const spec = specWithConstructions([{ ...integral, curveId: base.definition.curves[0]?.id ?? '' } as GraphConstruction])
    const overlay = buildConstructionOverlay({ ...spec, definition: { ...spec.definition, curves: [{ ...base.definition.curves[0]!, expression: 'x^2' }] } })
    expect(overlay.polygons.length).toBeGreaterThan(0)
    expect(overlay.readouts[0]?.text).toContain('2.66667')
    expect(overlay.readouts[0]?.tone).toBe('ok')
  })

  it('shades nothing and reports a divergence for 1/x on [-1, 1]', () => {
    const base = createGraphSpec()
    const curve = { ...base.definition.curves[0]!, expression: '1/x' }
    const spec = specWithConstructions([
      { ...integral, curveId: curve.id, from: -1, to: 1 } as GraphConstruction,
    ])
    const overlay = buildConstructionOverlay({ ...spec, definition: { ...spec.definition, curves: [curve] } })
    expect(overlay.readouts[0]?.tone).toBe('error')
    expect(overlay.readouts[0]?.text).toMatch(/Diverges/)
    expect(overlay.labels).toEqual([])
  })

  it('draws a hidden construction nowhere', () => {
    const base = createGraphSpec()
    const spec = specWithConstructions([
      { ...integral, curveId: base.definition.curves[0]?.id ?? '', visible: false } as GraphConstruction,
    ])
    const overlay = buildConstructionOverlay(spec)
    expect(overlay.polygons).toEqual([])
    expect(overlay.readouts).toEqual([])
  })

  it('marks the resolved intersections of x and x^2', () => {
    const base = createGraphSpec()
    const first = { ...base.definition.curves[0]!, expression: 'x' }
    const second = { ...base.definition.curves[0]!, id: 'cur_second1', expression: 'x^2', style: { ...base.definition.curves[0]!.style, color: '#0ea5e9' } }
    const spec = specWithConstructions([
      {
        id: 'con_cross1', kind: 'intersections', curveId: first.id,
        compareCurveId: second.id, from: -1, to: 2, visible: true,
      },
    ])
    const overlay = buildConstructionOverlay({ ...spec, definition: { ...spec.definition, curves: [first, second] } })
    expect(overlay.dots.length).toBe(2)
    expect(overlay.readouts[0]?.text).toContain('2 intersections')
    expect(overlay.readouts[0]?.detail).toContain('Completeness is unproven')
  })

  it('never draws a tangent where the derivative does not exist', () => {
    const base = createGraphSpec()
    const curve = { ...base.definition.curves[0]!, expression: 'abs(x)' }
    const spec = specWithConstructions([
      { id: 'con_t1', kind: 'tangent', curveId: curve.id, mode: 'tangent', at: 0, visible: true },
    ])
    const overlay = buildConstructionOverlay({ ...spec, definition: { ...spec.definition, curves: [curve] } })
    expect(overlay.segments).toEqual([])
    expect(overlay.readouts[0]?.text).toContain('No ordinary derivative')
    expect(overlay.readouts[0]?.tone).toBe('warn')
  })

  it('keeps constructions out of the annotation model', () => {
    const spec = specWithConstructions([integral])
    expect(constructionsOf(spec)).toHaveLength(1)
    // Annotations are strokes with their own history; a construction carries no
    // points and no screen coordinates at all.
    expect(JSON.stringify(constructionsOf(spec))).not.toContain('points')
  })

  it('labels the inequality with the bare expression, not `y ≤ y = x^2`', () => {
    const base = createGraphSpec()
    const labelled = { ...base.definition.curves[0]!, expression: 'x^2', label: 'y = x^2' }
    const spec = specWithConstructions([
      { id: 'con_i1', kind: 'inequality', curveId: labelled.id, relation: 'below', from: -1, to: 2, visible: true } as GraphConstruction,
    ])
    const overlay = buildConstructionOverlay({ ...spec, definition: { ...spec.definition, curves: [labelled] } })
    expect(overlay.readouts[0]?.text).toContain('y ≤ x^2 on')
    expect(overlay.readouts[0]?.text).not.toContain('y ≤ y =')
    const plain = { ...base.definition.curves[0]!, expression: 'x^2', label: undefined }
    const unlabelled = buildConstructionOverlay({ ...spec, definition: { ...spec.definition, curves: [plain] } })
    expect(unlabelled.readouts[0]?.text).toContain('y ≤ x^2 on')
  })
})
