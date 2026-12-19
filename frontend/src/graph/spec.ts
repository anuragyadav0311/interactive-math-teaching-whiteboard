/**
 * Graph specification validation and construction — the client mirror of
 * `backend/app/graphs/validate.py`.
 *
 * The client validates so the editor can show a message before a round trip. The
 * server validates again, independently, and its verdict is the one that counts;
 * this file never decides whether a graph is *stored*.
 */

import { ExpressionError, type GraphError } from './errors.ts'
import { validateConstructions } from './constructions.ts'
import { independentVariable, curveEquation, curveDisplayName } from './orientation.ts'
import type { IndependentVariable } from '../types/graph.ts'
import { FUNCTIONS, isLegalParameterName, parseExpression, RESERVED_NAMES } from './expr.ts'
import { GRAPH_LIMITS } from './limits.ts'
import type {
  AnyGraphSpec,
  GraphCurve,
  GraphDefinition,
  GraphInterval,
  GraphParameter,
  GraphPlacement,
  GraphSpec,
  GraphView,
  RangeMode,
} from '../types/graph.ts'

const GRAPH_ID_PATTERN =
  /^grf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const CURVE_ID_PATTERN = /^cur_[A-Za-z0-9_-]{1,32}$/
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

export const RANGE_MODES: RangeMode[] = ['auto', 'fixed', 'explore']

export const CURVE_COLORS = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#7c3aed',
  '#ea580c',
  '#0f766e',
] as const

export const DEFAULT_VIEW: GraphView = {
  xMin: -10,
  xMax: 10,
  yMin: -10,
  yMax: 10,
  showAxes: true,
  showGrid: true,
  showAxisLabels: true,
  showLegend: true,
  lockAspect: true,
  // A new graph opens in explore: the pre-mode behaviour, so nothing reframes a
  // card under a teacher's hand. `auto` is a deliberate choice in the editor.
  rangeMode: 'explore',
}

/**
 * The stored mode, with the pre-M8.U2 default.
 *
 * Lessons written before range modes existed always had free navigation inside
 * the numeric budget, which is exactly `explore`; keeping that default is what
 * makes them render and behave as they did.
 */
export function viewRangeMode(view: GraphView): RangeMode {
  return view.rangeMode ?? 'explore'
}

export const DEFAULT_DOMAIN: GraphInterval = { min: -10, max: 10 }

export function newGraphId(): string {
  return `grf_${crypto.randomUUID()}`
}

export function newCurveId(): string {
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  return `cur_${suffix}`
}

export function createCurve(
  index: number,
  expression = 'x^2',
  overrides: Partial<GraphCurve> = {},
): GraphCurve {
  return {
    id: newCurveId(),
    expression,
    label: '',
    visible: true,
    style: {
      color: CURVE_COLORS[index % CURVE_COLORS.length],
      width: 2,
      dash: 'solid',
    },
    ...overrides,
  }
}

export function defaultPlacement(index: number): GraphPlacement {
  // Cascade new cards so two graphs never land exactly on top of each other.
  // The left margin clears Excalidraw's floating toolbar island (about 200 px):
  // placement is now the card's true scene position, so a card at x=120 would
  // open with its left edge — and the first part of its plot — under the chrome.
  const step = (index % 6) * 28
  return { x: 232 + step, y: 96 + step, width: 480, height: 360, zIndex: 10 + index }
}

export interface CreateGraphOptions {
  curves?: GraphCurve[]
  parameters?: GraphParameter[]
  domain?: GraphInterval
  view?: Partial<GraphView>
  placement?: Partial<GraphPlacement>
  index?: number
}

export function createGraphSpec(options: CreateGraphOptions = {}): GraphSpec {
  const index = options.index ?? 0
  return {
    id: newGraphId(),
    schemaVersion: 1,
    kind: 'cartesian-function-2d',
    definition: {
      independentVariable: 'x',
      domain: options.domain ?? { ...DEFAULT_DOMAIN },
      yRange: null,
      parameters: options.parameters ?? [],
      curves: options.curves ?? [createCurve(0, '2x + 3')],
    },
    placement: { ...defaultPlacement(index), ...options.placement },
    view: { ...DEFAULT_VIEW, ...options.view },
  }
}

export interface ExpressionTemplates {
  readonly label: string
  readonly expression: string
  readonly title: string
  readonly parameters?: readonly GraphParameter[]
}

/**
 * Starting points, not a second code path: each one is an ordinary expression
 * that goes through the same parser, sampler and renderer as anything typed by
 * hand.
 */
export const EXPRESSION_TEMPLATES: readonly ExpressionTemplates[] = [
  { label: 'Linear', expression: '2x + 3', title: 'y = 2x + 3' },
  { label: 'Parabola', expression: 'x^2', title: 'y = x²' },
  { label: 'Polynomial', expression: 'x^3 - 3x + 1', title: 'y = x³ − 3x + 1' },
  { label: 'Trigonometric', expression: 'sin(x)', title: 'y = sin x' },
  { label: 'Exponential', expression: '2^x', title: 'y = 2ˣ' },
  { label: 'Logarithmic', expression: 'ln(x)', title: 'y = ln x' },
  { label: 'Rational', expression: '1/x', title: 'y = 1/x (has a break at 0)' },
  {
    label: 'With parameters',
    expression: 'a*x^2 + b',
    title: 'y = a x² + b',
    parameters: [
      { name: 'a', value: 1, min: -5, max: 5, step: 0.1 },
      { name: 'b', value: 0, min: -10, max: 10, step: 0.5 },
    ],
  },
]

function intervalErrors(
  interval: GraphInterval | null | undefined,
  path: string,
  name: string,
): GraphError[] {
  if (!interval) {
    return [{ code: 'MISSING_FIELD', message: `${name} is required.`, path }]
  }
  const errors: GraphError[] = []
  if (!Number.isFinite(interval.min) || !Number.isFinite(interval.max)) {
    return [{ code: 'NOT_FINITE', message: `${name} bounds must be numbers.`, path }]
  }
  if (interval.min >= interval.max) {
    return [
      {
        code: 'INVALID_DOMAIN',
        message: `${name} minimum must be smaller than its maximum.`,
        path,
      },
    ]
  }
  if (
    Math.abs(interval.min) > GRAPH_LIMITS.maxAbsDomain ||
    Math.abs(interval.max) > GRAPH_LIMITS.maxAbsDomain
  ) {
    return [
      {
        code: 'INVALID_DOMAIN',
        message: `${name} must stay within ±${GRAPH_LIMITS.maxAbsDomain}.`,
        path,
      },
    ]
  }
  const width = interval.max - interval.min
  if (width < GRAPH_LIMITS.minDomainWidth) {
    errors.push({
      code: 'INVALID_DOMAIN',
      message: `${name} is too narrow (minimum width ${GRAPH_LIMITS.minDomainWidth}).`,
      path,
    })
  } else if (width > GRAPH_LIMITS.maxDomainWidth) {
    errors.push({
      code: 'INVALID_DOMAIN',
      message: `${name} is too wide (maximum width ${GRAPH_LIMITS.maxDomainWidth}).`,
      path,
    })
  }
  return errors
}

export function validateExpression(
  expression: string,
  parameters: readonly string[] = [],
  variable: IndependentVariable = 'x',
): { ok: boolean; errors: GraphError[]; sexpr?: string } {
  try {
    const parsed = parseExpression(expression, parameters, { variables: [variable] })
    return { ok: true, errors: [], sexpr: parsed.sexpr }
  } catch (error) {
    if (error instanceof ExpressionError) return { ok: false, errors: [error.detail] }
    return {
      ok: false,
      errors: [{ code: 'INVALID_VALUE', message: 'This expression could not be read.' }],
    }
  }
}

export function validateGraphSpec(spec: AnyGraphSpec, prefix = ''): GraphError[] {
  const path = (suffix: string) => (prefix ? `${prefix}.${suffix}` : suffix)
  const errors: GraphError[] = []

  if (!spec || typeof spec !== 'object') {
    return [{ code: 'INVALID_TYPE', message: 'A graph must be an object.', path: prefix }]
  }
  if (typeof spec.id !== 'string' || !GRAPH_ID_PATTERN.test(spec.id)) {
    return [{ code: 'INVALID_GRAPH_ID', message: 'Graph id is not valid.', path: path('id') }]
  }
  if (spec.schemaVersion !== 1) {
    return [
      {
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        message: 'This graph was created by a newer version of the app.',
        path: path('schemaVersion'),
      },
    ]
  }
  if (spec.kind !== 'cartesian-function-2d') {
    return [
      {
        code: 'UNSUPPORTED_GRAPH_KIND',
        message: 'This graph type is not supported here.',
        path: path('kind'),
      },
    ]
  }

  const definition = (spec as GraphSpec).definition
  if (!definition) {
    return [
      { code: 'MISSING_FIELD', message: 'A graph needs a definition.', path: path('definition') },
    ]
  }

  errors.push(...validateConstructions(definition, path('definition')))

  errors.push(...intervalErrors(definition.domain, path('definition.domain'), 'Domain'))
  if (definition.yRange) {
    errors.push(...intervalErrors(definition.yRange, path('definition.yRange'), 'Y range'))
  }

  // A corrupt lesson (or a hand-edited payload) can put a non-list here. The
  // validator is called during render, so it must return an error rather than
  // throw: a TypeError here would blank the editor instead of explaining it.
  if (definition.parameters != null && !Array.isArray(definition.parameters)) {
    errors.push({
      code: 'INVALID_TYPE',
      message: 'parameters must be a list.',
      path: path('definition.parameters'),
    })
  }
  if (definition.curves != null && !Array.isArray(definition.curves)) {
    errors.push({
      code: 'INVALID_TYPE',
      message: 'curves must be a list.',
      path: path('definition.curves'),
    })
    return errors
  }

  const parameters = Array.isArray(definition.parameters) ? definition.parameters : []
  if (parameters.length > GRAPH_LIMITS.maxParameters) {
    errors.push({
      code: 'TOO_MANY_PARAMETERS',
      message: `A graph may declare at most ${GRAPH_LIMITS.maxParameters} parameters.`,
      path: path('definition.parameters'),
    })
  }
  const seenParameters = new Set<string>()
  parameters.forEach((parameter, index) => {
    const parameterPath = path(`definition.parameters.${index}`)
    if (!isLegalParameterName(parameter.name)) {
      errors.push({
        code: 'INVALID_PARAMETER_NAME',
        message: 'Parameter names are a lowercase letter, then letters, digits or underscore.',
        path: `${parameterPath}.name`,
      })
    } else if (RESERVED_NAMES.has(parameter.name) || (parameter.name === 'y' && Array.isArray(definition.curves) && definition.curves.some(curve => curve.independentVariable === 'y'))) {
      errors.push({
        code: 'RESERVED_IDENTIFIER',
        message: `“${parameter.name}” is reserved and cannot be a parameter.`,
        path: `${parameterPath}.name`,
      })
    }
    if (seenParameters.has(parameter.name)) {
      errors.push({
        code: 'DUPLICATE_PARAMETER',
        message: `Parameter “${parameter.name}” is declared twice.`,
        path: `${parameterPath}.name`,
      })
    }
    seenParameters.add(parameter.name)
    if (
      !Number.isFinite(parameter.value) ||
      Math.abs(parameter.value) > GRAPH_LIMITS.maxParameterMagnitude
    ) {
      errors.push({
        code: 'OUT_OF_RANGE',
        message: `Parameter “${parameter.name}” must be within ±${GRAPH_LIMITS.maxParameterMagnitude}.`,
        path: `${parameterPath}.value`,
      })
    }
  })

  const curves = Array.isArray(definition.curves) ? definition.curves : []
  if (curves.length === 0) {
    errors.push({
      code: 'MISSING_FIELD',
      message: 'A graph needs at least one curve.',
      path: path('definition.curves'),
    })
  }
  if (curves.length > GRAPH_LIMITS.maxCurves) {
    errors.push({
      code: 'TOO_MANY_CURVES',
      message: `A graph may hold at most ${GRAPH_LIMITS.maxCurves} curves.`,
      path: path('definition.curves'),
    })
  }

  const declared = parameters.map((parameter) => parameter.name)
  const seenCurves = new Set<string>()
  curves.forEach((curve, index) => {
    const curvePath = path(`definition.curves.${index}`)
    if (!CURVE_ID_PATTERN.test(curve.id)) {
      errors.push({
        code: 'INVALID_VALUE',
        message: 'Curve id is not valid.',
        path: `${curvePath}.id`,
      })
    }
    if (seenCurves.has(curve.id)) {
      errors.push({
        code: 'DUPLICATE_CURVE_ID',
        message: 'This curve id is used twice.',
        path: `${curvePath}.id`,
      })
    }
    seenCurves.add(curve.id)
    if (curve.label && curve.label.length > GRAPH_LIMITS.maxLabelChars) {
      errors.push({
        code: 'OUT_OF_RANGE',
        message: `Labels may be at most ${GRAPH_LIMITS.maxLabelChars} characters.`,
        path: `${curvePath}.label`,
      })
    }
    if (!COLOR_PATTERN.test(curve.style?.color ?? '')) {
      errors.push({
        code: 'INVALID_COLOR',
        message: 'Colour must be a #rrggbb value.',
        path: `${curvePath}.style.color`,
      })
    }
    if (!(curve.style?.width >= 1 && curve.style.width <= 8)) {
      errors.push({
        code: 'OUT_OF_RANGE',
        message: 'Line width must be between 1 and 8.',
        path: `${curvePath}.style.width`,
      })
    }
    if (curve.restriction != null) {
      errors.push(...intervalErrors(curve.restriction, `${curvePath}.restriction`, `Restricted ${independentVariable(curve)} range`))
    }
    if (curve.independentVariable !== undefined && !['x', 'y'].includes(curve.independentVariable)) {
      errors.push({ code: 'INVALID_VALUE', message: 'Choose x or y as the independent variable.', path: `${curvePath}.independentVariable` })
      return
    }
    const result = validateExpression(curve.expression, declared, independentVariable(curve))
    for (const error of result.errors) {
      errors.push({ ...error, path: `${curvePath}.expression` })
    }
  })

  const view = (spec as GraphSpec).view as GraphView | undefined
  if (!view) {
    errors.push({ code: 'MISSING_FIELD', message: 'A view is required.', path: path('view') })
  } else if (
    !Number.isFinite(view.xMin) ||
    !Number.isFinite(view.xMax) ||
    !Number.isFinite(view.yMin) ||
    !Number.isFinite(view.yMax)
  ) {
    errors.push({
      code: 'NOT_FINITE',
      message: 'View bounds must be numbers.',
      path: path('view'),
    })
  } else if (view.xMin >= view.xMax || view.yMin >= view.yMax) {
    errors.push({
      code: 'INVALID_DOMAIN',
      message: 'View needs xMin < xMax and yMin < yMax.',
      path: path('view'),
    })
  }
  if (view?.rangeMode != null && !RANGE_MODES.includes(view.rangeMode)) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: `Range mode must be one of ${RANGE_MODES.join(', ')}.`,
      path: path('view.rangeMode'),
    })
  }

  return errors
}

/** True when the graph can be drawn at all (expressions parse, domain ordered). */
export function isGraphDrawable(spec: GraphSpec): boolean {
  return validateGraphSpec(spec).length === 0
}

export function summariseGraph(spec: GraphSpec): string {
  const visible = spec.definition.curves.filter((curve) => curve.visible)
  const shown = visible.length > 0 ? visible : spec.definition.curves
  if (shown.length === 0) return 'Empty graph'
  if (shown.some(curve => independentVariable(curve) === 'y')) return shown.map(curveDisplayName).join(', ')
  if (shown.length === 1) {
    return shown[0].label?.trim() ? shown[0].label.trim() : curveEquation(shown[0])
  }
  return `${shown.length} functions`
}

/** Function names, for the editor's help text. */
export const FUNCTION_HELP = FUNCTIONS.join(', ')

/**
 * Keep a window inside the supported range and usable, without refusing the
 * interaction.
 *
 * Three defects reached the renderer through here, and each is now refused at
 * the boundary rather than repaired by luck downstream:
 *
 * - **Non-finite.** A hostile or corrupted payload could carry `NaN`; every
 *   projection then yields `NaN` and the SVG path is silently dropped.
 * - **Degenerate.** `xMin >= xMax` divides by zero in `buildScene`, so the whole
 *   plot becomes `Infinity`/`NaN` and nothing draws. Holding the wheel on one
 *   spot reaches it in a few hundred notches.
 * - **Absurd.** Wider than `maxDomainWidth` is no longer a view of a function:
 *   at two million units across, a 480 px card is thousands of units per pixel.
 *
 * A repaired window is the right answer rather than a rejection, because the
 * view is display state: a client that scrolled somewhere silly has not made the
 * mathematics wrong. (A degenerate *domain* is still a validation error — see
 * `validateGraphSpec` — because that one is mathematics.)
 */
export function clampView(view: GraphView): GraphView {
  const limit = GRAPH_LIMITS.maxAbsDomain
  const clamp = (value: number, fallback: number, limit: number) =>
    Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value)) : fallback

  const xMin = clamp(view.xMin, DEFAULT_VIEW.xMin, limit)
  const xMax = clamp(view.xMax, DEFAULT_VIEW.xMax, limit)
  const yMin = clamp(view.yMin, DEFAULT_VIEW.yMin, GRAPH_LIMITS.maxAbsYView)
  const yMax = clamp(view.yMax, DEFAULT_VIEW.yMax, GRAPH_LIMITS.maxAbsYView)

  const [nextXMin, nextXMax] = clampSpan(xMin, xMax, DEFAULT_VIEW.xMin, DEFAULT_VIEW.xMax, limit)
  const [nextYMin, nextYMax] = clampSpan(yMin, yMax, DEFAULT_VIEW.yMin, DEFAULT_VIEW.yMax, GRAPH_LIMITS.maxAbsYView)

  return { ...view, xMin: nextXMin, xMax: nextXMax, yMin: nextYMin, yMax: nextYMax }
}

function clampSpan(
  min: number,
  max: number,
  fallbackMin: number,
  fallbackMax: number,
  limit: number,
): [number, number] {
  const width = max - min
  if (
    Number.isFinite(width) &&
    width >= GRAPH_LIMITS.minDomainWidth &&
    width <= limit * 2
  ) {
    return [min, max]
  }

  const target = Math.min(
    limit * 2,
    Math.max(GRAPH_LIMITS.minDomainWidth, Number.isFinite(width) && width > 0 ? width : fallbackMax - fallbackMin),
  )
  const rawCentre = (min + max) / 2
  const centre = Number.isFinite(rawCentre) ? rawCentre : (fallbackMin + fallbackMax) / 2
  const half = target / 2

  // Growing a window around a centre near the bound must not push a side past it.
  let lo = Math.max(-limit, centre - half)
  let hi = Math.min(limit, centre + half)
  if (hi - lo < GRAPH_LIMITS.minDomainWidth) {
    lo = fallbackMin
    hi = fallbackMax
  }
  return [lo, hi]
}

/** A copy safe to put on the wire: no undefined keys, numbers only. */
export function toWireSpec(spec: GraphSpec): GraphSpec {
  return JSON.parse(JSON.stringify(spec)) as GraphSpec
}

export function definitionWithDomain(
  definition: GraphDefinition,
  domain: GraphInterval,
): GraphDefinition {
  return { ...definition, domain }
}
