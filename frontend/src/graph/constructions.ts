/**
 * Mathematical constructions: validation, defaults and geometry.
 *
 * A construction is the typed, persisted description (`GraphConstruction` in
 * `types/graph.ts`); this module turns it into data-space primitives the scene
 * and the PDF raster both draw, and into the numeric readout the card shows.
 *
 * Two rules shape the code:
 *
 * 1. A construction never evaluates an expression itself. It references a curve
 *    id and goes through `calculus.ts`, which is the only place allowed to turn
 *    an expression into a number.
 * 2. A construction never guesses. When a curve is missing, an interval is
 *    invalid or a numerical answer is divergent or unresolved, the overlay is
 *    empty and the readout says why — the shaded region and the number always
 *    agree.
 */

import type {
  AreaBetweenConstruction,
  DerivativeConstruction,
  GraphConstruction,
  GraphConstructionKind,
  GraphCurve,
  GraphDefinition,
  GraphSpec,
  InequalityConstruction,
  IntegralConstruction,
  IntersectionsConstruction,
  RiemannConstruction,
  TangentConstruction,
} from '../types/graph.ts'
import {
  CALCULUS_LIMITS,
  areaBetween,
  derivativeAt,
  derivativeFunction,
  evaluateMathFunction,
  findRoots,
  formatNumber,
  integrate,
  intersections,
  mixedIntersections,
  makeFunction,
  riemannSum,
  type MathFunction,
} from './calculus.ts'
import { independentVariable, dependentVariable, curveDisplayName, transposeView } from './orientation.ts'
import type { GraphError } from './errors.ts'
import { GRAPH_LIMITS } from './limits.ts'
import { mathEstimate, type MathResultReadout } from './constructionResults.ts'

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

export const CONSTRUCTION_ID_PATTERN = /^con_[A-Za-z0-9_-]{1,32}$/

/** The default ink per kind. Every colour is a #rrggbb the scene can parse. */
export const CONSTRUCTION_COLORS: Record<GraphConstructionKind, string> = {
  integral: '#4f46e5',
  'area-between': '#0284c7',
  inequality: '#d97706',
  tangent: '#db2777',
  derivative: '#15803d',
  riemann: '#7c3aed',
  intersections: '#dc2626',
}

export const CONSTRUCTION_LABELS: Record<GraphConstructionKind, string> = {
  integral: 'Definite integral',
  'area-between': 'Area between curves',
  inequality: 'Inequality region',
  tangent: 'Tangent or secant',
  derivative: 'Derivative curve',
  riemann: 'Riemann sum',
  intersections: 'Intersections',
}

export function constructionsOf(spec: GraphSpec | { definition?: GraphDefinition }): GraphConstruction[] {
  const list = spec.definition?.constructions
  return Array.isArray(list) ? list : []
}

export function newConstructionId(): string {
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  return `con_${suffix}`
}

export function constructionColor(construction: GraphConstruction): string {
  return construction.color ?? CONSTRUCTION_COLORS[construction.kind]
}

/** A fresh, valid construction of `kind`, or null when the graph cannot host one. */
export function createConstruction(kind: GraphConstructionKind, spec: GraphSpec): GraphConstruction | null {
  const definition = spec.definition
  const visible = definition.curves.filter((curve) => curve.visible)
  const pool = visible.length > 0 ? visible : definition.curves
  const first = kind === 'area-between'
    ? pool.find(curve => pool.some(other => other.id !== curve.id && independentVariable(other) === independentVariable(curve)))
    : pool[0]
  if (!first) return null
  const second = pool.find(curve => curve.id !== first.id && (kind !== 'area-between' || independentVariable(curve) === independentVariable(first)))
  const view = independentVariable(first) === 'y' ? transposeView(spec.view) : spec.view
  const limit = GRAPH_LIMITS.maxAbsDomain
  const min = Math.max(-limit, view.xMin)
  const max = Math.min(limit, view.xMax)
  const interval = max - min >= 2 * GRAPH_LIMITS.minDomainWidth ? { min, max } : definition.domain
  const span = interval.max - interval.min
  const from = span < 2 * GRAPH_LIMITS.minDomainWidth ? interval.min : interval.min + span * 0.25
  const to = span < 2 * GRAPH_LIMITS.minDomainWidth ? interval.max : interval.min + span * 0.75
  const base = { id: newConstructionId(), visible: true }

  switch (kind) {
    case 'integral':
      return { ...base, kind, curveId: first.id, from, to, showValue: true }
    case 'area-between':
      if (!second) return null
      return { ...base, kind, curveId: first.id, compareCurveId: second.id, from, to, showValue: true }
    case 'inequality':
      return { ...base, kind, curveId: first.id, relation: 'below', from, to }
    case 'tangent':
      return { ...base, kind, curveId: first.id, mode: 'tangent', at: from }
    case 'derivative':
      return { ...base, kind, curveId: first.id }
    case 'riemann':
      return { ...base, kind, curveId: first.id, from, to, count: 8, method: 'midpoint' }
    case 'intersections':
      if (!second) return null
      return { ...base, kind, curveId: first.id, compareCurveId: second.id, from, to }
  }
}

/** Drops constructions that reference `curveId` — the safe half of a curve delete. */
export function withoutCurve(
  constructions: readonly GraphConstruction[],
  curveId: string,
): GraphConstruction[] {
  return constructions.filter((construction) => {
    const references: unknown[] = [construction.curveId]
    if ('compareCurveId' in construction) references.push(construction.compareCurveId)
    return !references.includes(curveId)
  })
}

/** Moves bounds onto the curves that were deleted from, so a stale edit cannot apply. */
export function replaceCurveReferences(
  constructions: readonly GraphConstruction[],
  removed: string,
  replacement: string,
): GraphConstruction[] {
  return constructions.map((construction) => {
    const next: GraphConstruction = construction.curveId === removed
      ? { ...construction, curveId: replacement }
      : construction
    if ('compareCurveId' in next && next.compareCurveId === removed) {
      return { ...next, compareCurveId: replacement } as GraphConstruction
    }
    return next
  })
}

function curveIdError(
  value: unknown,
  path: string,
  ids: ReadonlySet<string>,
  label: string,
): GraphError | null {
  if (typeof value !== 'string' || value.length === 0) {
    return { code: 'MISSING_FIELD', message: `${label} is required.`, path }
  }
  if (!ids.has(value)) {
    return {
      code: 'UNKNOWN_CURVE_REFERENCE',
      message: 'This construction references a curve that no longer exists.',
      path,
    }
  }
  return null
}

function boundErrors(
  from: unknown,
  to: unknown,
  path: string,
): GraphError[] {
  const errors: GraphError[] = []
  if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to)) {
    return [{ code: 'NOT_FINITE', message: 'Both bounds must be numbers.', path }]
  }
  if (Math.abs(from) > GRAPH_LIMITS.maxAbsDomain || Math.abs(to) > GRAPH_LIMITS.maxAbsDomain) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: `Bounds must be within ±${GRAPH_LIMITS.maxAbsDomain}.`,
      path,
    })
  }
  if (!(from < to)) {
    errors.push({ code: 'INVALID_DOMAIN', message: 'The lower bound must be below the upper bound.', path })
  } else if (to - from < GRAPH_LIMITS.minDomainWidth) {
    errors.push({ code: 'INVALID_DOMAIN', message: 'The interval is too narrow to evaluate.', path })
  } else if (to - from > GRAPH_LIMITS.maxDomainWidth) {
    errors.push({ code: 'OUT_OF_RANGE', message: 'The interval is too wide.', path })
  }
  return errors
}

/**
 * Semantic validation of `definition.constructions`.
 *
 * Structural shape (unknown keys, wrong scalar types) is enforced by the server
 * schema; this checks the references, ranges and budgets a shape cannot express,
 * so the editor can name the broken construction before a round trip.
 */
export function validateConstructions(definition: GraphDefinition, prefix = ''): GraphError[] {
  const list = definition.constructions
  if (list == null) return []
  const at = (suffix: string) => (prefix ? `${prefix}.${suffix}` : suffix)
  if (!Array.isArray(list)) {
    return [{ code: 'INVALID_TYPE', message: 'constructions must be a list.', path: at('constructions') }]
  }
  const errors: GraphError[] = []
  if (list.length > CALCULUS_LIMITS.maxConstructions) {
    errors.push({
      code: 'TOO_MANY_CONSTRUCTIONS',
      message: `A graph may carry at most ${CALCULUS_LIMITS.maxConstructions} constructions.`,
      path: at('constructions'),
    })
  }
  const curveIds = new Set(definition.curves.map((curve) => curve.id))
  const seen = new Set<string>()

  list.forEach((construction, index) => {
    const base = at(`constructions.${index}`)
    if (!construction || typeof construction !== 'object') {
      errors.push({ code: 'INVALID_TYPE', message: 'A construction must be an object.', path: base })
      return
    }
    if (!CONSTRUCTION_ID_PATTERN.test(construction.id ?? '')) {
      errors.push({ code: 'INVALID_VALUE', message: 'Construction id is not valid.', path: `${base}.id` })
    } else if (seen.has(construction.id)) {
      errors.push({
        code: 'DUPLICATE_CONSTRUCTION_ID',
        message: 'This construction id is used twice.',
        path: `${base}.id`,
      })
    }
    seen.add(construction.id)
    if (typeof construction.visible !== 'boolean') {
      errors.push({ code: 'INVALID_TYPE', message: 'visible must be true or false.', path: `${base}.visible` })
    }
    if (construction.color != null && !COLOR_PATTERN.test(construction.color)) {
      errors.push({ code: 'INVALID_COLOR', message: 'Colour must be a #rrggbb value.', path: `${base}.color` })
    }

    const primary = curveIdError(construction.curveId, `${base}.curveId`, curveIds, 'A curve')
    if (primary) errors.push(primary)

    const compare = (value: unknown, path: string, required: boolean) => {
      if (value == null && !required) return
      const error = curveIdError(value, path, curveIds, 'A second curve')
      if (error) errors.push(error)
      else if (value === construction.curveId) {
        errors.push({
          code: 'INVALID_CONSTRUCTION',
          message: 'A construction needs two different curves.',
          path,
        })
      }
    }

    switch (construction.kind) {
      case 'integral':
      case 'riemann':
        errors.push(...boundErrors(construction.from, construction.to, `${base}.from`))
        if (construction.kind === 'riemann') {
          if (!Number.isInteger(construction.count) || construction.count < 1
            || construction.count > CALCULUS_LIMITS.maxRiemannCount) {
            errors.push({
              code: 'OUT_OF_RANGE',
              message: `Rectangle count must be a whole number from 1 to ${CALCULUS_LIMITS.maxRiemannCount}.`,
              path: `${base}.count`,
            })
          }
          if (!['left', 'right', 'midpoint'].includes(construction.method)) {
            errors.push({
              code: 'INVALID_VALUE',
              message: 'Method must be left, right or midpoint.',
              path: `${base}.method`,
            })
          }
        }
        break
      case 'area-between':
      case 'intersections':
        errors.push(...boundErrors(construction.from, construction.to, `${base}.from`))
        compare(construction.compareCurveId, `${base}.compareCurveId`, true)
        break
      case 'inequality': {
        errors.push(...boundErrors(construction.from, construction.to, `${base}.from`))
        const relation = construction.relation
        if (relation !== 'above' && relation !== 'below' && relation !== 'between') {
          errors.push({
            code: 'INVALID_VALUE',
            message: 'Relation must be above, below or between.',
            path: `${base}.relation`,
          })
        } else {
          compare(construction.compareCurveId, `${base}.compareCurveId`, relation === 'between')
          if (relation !== 'between' && construction.compareCurveId != null) {
            errors.push({
              code: 'INVALID_CONSTRUCTION',
              message: 'Only a between-region names a second curve.',
              path: `${base}.compareCurveId`,
            })
          }
        }
        break
      }
      case 'tangent':
        if (construction.mode !== 'tangent' && construction.mode !== 'secant') {
          errors.push({
            code: 'INVALID_VALUE',
            message: 'Mode must be tangent or secant.',
            path: `${base}.mode`,
          })
        }
        if (typeof construction.at !== 'number' || !Number.isFinite(construction.at)) {
          errors.push({ code: 'NOT_FINITE', message: 'The point must be a number.', path: `${base}.at` })
        } else if (Math.abs(construction.at) > GRAPH_LIMITS.maxAbsDomain) {
          errors.push({
            code: 'OUT_OF_RANGE',
            message: `The point must be within ±${GRAPH_LIMITS.maxAbsDomain}.`,
            path: `${base}.at`,
          })
        }
        if (construction.mode === 'secant') {
          if (typeof construction.at2 !== 'number' || !Number.isFinite(construction.at2)) {
            errors.push({ code: 'NOT_FINITE', message: 'The second point must be a number.', path: `${base}.at2` })
          } else if (Math.abs(construction.at2) > GRAPH_LIMITS.maxAbsDomain) {
            errors.push({
              code: 'OUT_OF_RANGE',
              message: `The second point must be within ±${GRAPH_LIMITS.maxAbsDomain}.`,
              path: `${base}.at2`,
            })
          } else if (construction.at2 === construction.at) {
            errors.push({
              code: 'INVALID_VALUE',
              message: 'A secant needs two different points.',
              path: `${base}.at2`,
            })
          }
        } else if (construction.at2 != null) {
          errors.push({
            code: 'INVALID_CONSTRUCTION',
            message: 'A tangent does not take a second point.',
            path: `${base}.at2`,
          })
        }
        break
      case 'derivative':
        break
      default:
        errors.push({
          code: 'INVALID_CONSTRUCTION',
          message: 'This construction type is not supported.',
          path: `${base}.kind`,
        })
    }
  })

  return errors
}

// ---------------------------------------------------------------------------
// Geometry and readouts
// ---------------------------------------------------------------------------

export interface DataPoint {
  x: number
  y: number
}

export interface DataPolygon {
  id: string
  points: DataPoint[]
  fill: string
  opacity: number
  stroke?: string
  dash?: string
}

export interface DataSegment {
  id: string
  x1: number
  y1: number
  x2: number
  y2: number
  stroke: string
  width: number
  dash?: string
}

export interface DataDot {
  id: string
  x: number
  y: number
  fill: string
}

export interface DataLabel {
  id: string
  x: number
  y: number
  text: string
  fill: string
}

export type ReadoutTone = 'ok' | 'warn' | 'error'

export interface ConstructionReadout extends MathResultReadout {
  kind: GraphConstructionKind
}

export interface ConstructionOverlay {
  polygons: DataPolygon[]
  segments: DataSegment[]
  dots: DataDot[]
  labels: DataLabel[]
  readouts: ConstructionReadout[]
}

const EMPTY_OVERLAY: ConstructionOverlay = {
  polygons: [],
  segments: [],
  dots: [],
  labels: [],
  readouts: [],
}

const SAMPLES = 240

function curveById(curves: readonly GraphCurve[], id: string): GraphCurve | null {
  return curves.find((curve) => curve.id === id) ?? null
}

function functionFor(
  curve: GraphCurve | null,
  parameters: Readonly<Record<string, number>>,
): MathFunction | null {
  if (!curve) return null
  const compiled = makeFunction(curve.expression, parameters, curve.restriction ?? null, independentVariable(curve))
  return compiled.fn
}

function finiteRuns(
  from: number,
  to: number,
  sample: (x: number) => number,
): DataPoint[][] {
  const runs: DataPoint[][] = []
  let current: DataPoint[] = []
  const width = to - from
  for (let index = 0; index <= SAMPLES; index += 1) {
    const x = from + (width * index) / SAMPLES
    const y = sample(x)
    if (Number.isFinite(y)) {
      current.push({ x, y })
    } else if (current.length > 0) {
      if (current.length > 1) runs.push(current)
      current = []
    }
  }
  if (current.length > 1) runs.push(current)
  return runs
}

/** Pairs both curves into runs of x where both are defined. */
function pairedRuns(
  from: number,
  to: number,
  first: (x: number) => number,
  second: (x: number) => number,
): { x: number; first: number; second: number }[][] {
  const runs: { x: number; first: number; second: number }[][] = []
  let current: { x: number; first: number; second: number }[] = []
  const width = to - from
  for (let index = 0; index <= SAMPLES; index += 1) {
    const x = from + (width * index) / SAMPLES
    const a = first(x)
    const b = second(x)
    if (Number.isFinite(a) && Number.isFinite(b)) {
      current.push({ x, first: a, second: b })
    } else if (current.length > 0) {
      if (current.length > 1) runs.push(current)
      current = []
    }
  }
  if (current.length > 1) runs.push(current)
  return runs
}

function regionPolygon(
  id: string,
  points: DataPoint[],
  baseline: (x: number) => number,
  fill: string,
): DataPolygon {
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last) return { id, points: [], fill, opacity: 0 }
  const back: DataPoint[] = []
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const point = points[index]
    if (point) back.push({ x: point.x, y: baseline(point.x) })
  }
  return { id, points: [...points, ...back], fill, opacity: 0.18 }
}

function bandPolygon(
  id: string,
  run: { x: number; first: number; second: number }[],
  fill: string,
): DataPolygon {
  const points: DataPoint[] = []
  for (const point of run) points.push({ x: point.x, y: Math.max(point.first, point.second) })
  for (let index = run.length - 1; index >= 0; index -= 1) {
    const point = run[index]
    if (point) points.push({ x: point.x, y: Math.min(point.first, point.second) })
  }
  return { id, points, fill, opacity: 0.18 }
}

function axisBaseline(): number {
  return 0
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function viewLabelY(value: number, spec: Pick<GraphSpec, 'definition' | 'view'>): number {
  return clamp(value, spec.view.yMin + (spec.view.yMax - spec.view.yMin) * 0.04, spec.view.yMax)
}

function percentage(value: number | null, status: string, suffix = ''): string {
  if (value === null) return status
  return `≈ ${formatNumber(value)}${suffix}`
}

function statusText(
  status: ReturnType<typeof integrate>['status'],
  singularities: { x: number }[],
  variable: 'x' | 'y' = 'x',
): string {
  const first = singularities[0]
  const at = first ? ` at ${variable} ≈ ${formatNumber(first.x)}` : ''
  switch (status) {
    case 'ordinary': return 'Numerical estimate'
    case 'divergent': return `Diverges (pole${at})`
    case 'improper': return `Improper singularity${at} — not evaluated`
    case 'undefined': return 'Undefined on part of the interval'
    case 'unresolved': return 'Not resolved within the evaluation budget'
  }
}

function curveName(curve: GraphCurve | null): string {
  if (!curve) return 'missing curve'
  return curveDisplayName(curve)
}

/** The right-hand side alone, so `y ≤ …` / `y ≥ …` do not read `y ≤ y = …`. */
function expressionName(curve: GraphCurve | null): string {
  if (!curve) return 'missing curve'
  const name = curve.label?.trim() || curve.expression
  return name.replace(/^\s*[xy]\s*=\s*/, '')
}

function resultInterval(curve: GraphCurve | null, from: number, to: number): string {
  return `${independentVariable(curve ?? undefined)}: ${formatNumber(from)} to ${formatNumber(to)}`
}

function integralOverlay(
  construction: IntegralConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  curve: GraphCurve | null,
  fn: MathFunction | null,
  color: string,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!fn) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'The curve this integral references is missing.',
      },
    }
  }
  const result = integrate(fn, construction.from, construction.to)
  const baseline = () => axisBaseline()
  // Only an ordinary integral is shaded. A divergent or undefined region has no
  // area to stand behind, and shading it anyway would be the misleading picture.
  if (result.status === 'ordinary') {
    for (const [index, run] of finiteRuns(construction.from, construction.to, (x) => evaluateMathFunction(fn, x)).entries()) {
      overlay.polygons.push(regionPolygon(`${construction.id}-${index}`, run, baseline, color))
    }
  } else {
    // Nothing is shaded here, so the interval the readout talks about would be
    // invisible: mark both bounds so the visible edges can only be this pair.
    for (const [index, x] of [construction.from, construction.to].entries()) {
      overlay.segments.push({
        id: `${construction.id}-bound${index}`,
        x1: x,
        y1: spec.view.yMin,
        x2: x,
        y2: spec.view.yMax,
        stroke: color,
        width: 1.5,
        dash: '4 4',
      })
    }
  }
  const tone: ReadoutTone = result.status === 'ordinary' ? 'ok' : 'error'
  const label =
    result.status === 'ordinary'
      ? result.cancelled
        ? `signed ≈ ${formatNumber(result.signed ?? 0)} · area ≈ ${formatNumber(result.geometric ?? 0)}`
        : `≈ ${formatNumber(result.signed ?? 0)}`
      : statusText(result.status, result.singularities, curve ? independentVariable(curve) : 'x')

  const span = construction.from + (construction.to - construction.from) / 2
  const midValue = evaluateMathFunction(fn, span)
  if (construction.showValue && result.status === 'ordinary') {
    overlay.labels.push({
      id: construction.id,
      x: span,
      y: viewLabelY(Number.isFinite(midValue) ? midValue / 2 : axisBaseline(), spec),
      text: `∫ ${label}${curve?.independentVariable === 'y' ? ' dy' : ''}`,
      fill: color,
    })
  }
  // Two integrals over the same curve must never read identically: the interval
  // is part of every bounded readout, so the number on screen is traceable to
  // exactly one construction.
  const boundsLabel =
    'from' in construction && 'to' in construction
      ? ` over [${formatNumber(construction.from)}, ${formatNumber(construction.to)}]`
      : ''
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone,
      text: `Signed ${percentage(result.signed, statusText(result.status, result.singularities, curve ? independentVariable(curve) : 'x'))} of ${curveName(curve)}${boundsLabel}${curve?.independentVariable === 'y' ? ' with respect to y' : ''}`,
      detail: result.status === 'ordinary'
        ? `${result.evaluations} evaluations · tolerance ${result.tolerance}`
        : result.note,
      result: {
        values: result.status === 'ordinary' ? [
          ...mathEstimate('Signed integral', result.signed, formatNumber),
          ...mathEstimate('Geometric area', result.geometric, formatNumber),
        ] : [],
        compactCount: 2,
        status: result.status === 'ordinary' ? undefined : statusText(result.status, result.singularities, independentVariable(curve ?? undefined)),
        context: `${curveName(curve)} · ${resultInterval(curve, construction.from, construction.to)}`,
        compactContext: `${resultInterval(curve, construction.from, construction.to)} · ${curveName(curve)}`,
      },
    },
  }
}

function areaBetweenOverlay(
  construction: AreaBetweenConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  first: GraphCurve | null,
  secondCurve: GraphCurve | null,
  firstFn: MathFunction | null,
  secondFn: MathFunction | null,
  color: string,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!firstFn || !secondFn) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'One of the curves this region references is missing.',
      },
    }
  }
  const result = areaBetween(firstFn, secondFn, construction.from, construction.to)
  if (result.status === 'ordinary') {
    for (const [index, run] of pairedRuns(
      construction.from,
      construction.to,
      (x) => evaluateMathFunction(firstFn, x),
      (x) => evaluateMathFunction(secondFn, x),
    ).entries()) {
      const polygon = bandPolygon(`${construction.id}-${index}`, run, color)
      if (polygon.points.length > 2) overlay.polygons.push(polygon)
    }
  }
  const span = construction.from + (construction.to - construction.from) / 2
  if (construction.showValue && result.area !== null) {
    const low = Math.min(evaluateMathFunction(firstFn, span), evaluateMathFunction(secondFn, span))
    overlay.labels.push({
      id: construction.id,
      x: span,
      y: viewLabelY(Number.isFinite(low) ? low : 0, spec),
      text: `Area ≈ ${formatNumber(result.area)}`,
      fill: color,
    })
  }
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone: result.status === 'ordinary' ? 'ok' : 'error',
      text: result.status === 'ordinary'
        ? `Area ≈ ${formatNumber(result.area ?? 0)} between ${curveName(first)} and ${curveName(secondCurve)}`
        : statusText(result.status, []),
      detail: result.status === 'ordinary'
        ? `${result.crossings} resolved crossing${result.crossings === 1 ? '' : 's'} · completeness unproven`
        : result.note,
      result: {
        values: result.status === 'ordinary' ? mathEstimate('Area between curves', result.area, formatNumber) : [],
        status: result.status === 'ordinary' ? undefined : statusText(result.status, []),
        context: `${curveName(first)} and ${curveName(secondCurve)} · ${resultInterval(first, construction.from, construction.to)}`,
        compactContext: `${resultInterval(first, construction.from, construction.to)} · ${curveName(first)} and ${curveName(secondCurve)}`,
        caveat: result.status === 'ordinary' ? 'A numerical search can miss crossings.' : undefined,
      },
    },
  }
}

function inequalityOverlay(
  construction: InequalityConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  first: GraphCurve | null,
  secondCurve: GraphCurve | null,
  firstFn: MathFunction | null,
  secondFn: MathFunction | null,
  color: string,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!firstFn || (construction.relation === 'between' && !secondFn)) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'One of the curves this region references is missing.',
      },
    }
  }
  const relation = construction.relation
  if (relation === 'between' && secondFn) {
    for (const [index, run] of pairedRuns(
      construction.from,
      construction.to,
      (x) => evaluateMathFunction(firstFn, x),
      (x) => evaluateMathFunction(secondFn, x),
    ).entries()) {
      const polygon = bandPolygon(`${construction.id}-${index}`, run, color)
      if (polygon.points.length > 2) overlay.polygons.push(polygon)
    }
  } else {
    const edge = relation === 'above' ? spec.view.yMax : spec.view.yMin
    for (const [index, run] of finiteRuns(construction.from, construction.to, (x) => evaluateMathFunction(firstFn, x)).entries()) {
      overlay.polygons.push(regionPolygon(`${construction.id}-${index}`, run, () => edge, color))
    }
  }
  const text = relation === 'between'
    ? `Band between ${curveName(first)} and ${curveName(secondCurve)}`
    : relation === 'above'
      ? `${first ? dependentVariable(first) : 'y'} ≥ ${expressionName(first)}`
      : `${first ? dependentVariable(first) : 'y'} ≤ ${expressionName(first)}`
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone: 'ok',
      text: `${text} on [${formatNumber(construction.from)}, ${formatNumber(construction.to)}]`,
      detail: 'Half-plane shading of the supported family; no multivariable inequalities.',
    },
  }
}

function tangentOverlay(
  construction: TangentConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  curve: GraphCurve | null,
  fn: MathFunction | null,
  color: string,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!fn) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'The curve this tangent references is missing.',
      },
    }
  }
  if (construction.mode === 'secant') {
    const at2 = construction.at2
    const firstY = evaluateMathFunction(fn, construction.at)
    const secondY = at2 === undefined ? NaN : evaluateMathFunction(fn, at2)
    if (!Number.isFinite(firstY) || !Number.isFinite(secondY) || at2 === undefined || at2 === construction.at) {
      return {
        overlay,
        readout: {
          id: construction.id, kind: construction.kind, tone: 'error',
          text: 'The secant points are not both on the curve.',
        },
      }
    }
    const slope = (secondY - firstY) / (at2 - construction.at)
    overlay.segments.push({
      id: construction.id, x1: construction.at, y1: firstY, x2: at2, y2: secondY,
      stroke: color, width: 2, dash: '6 3',
    })
    overlay.dots.push({ id: construction.id, x: construction.at, y: firstY, fill: color })
    overlay.dots.push({ id: `${construction.id}-2`, x: at2, y: secondY, fill: color })
    overlay.labels.push({
      id: construction.id,
      x: construction.at + (at2 - construction.at) / 2,
      y: viewLabelY((firstY + secondY) / 2, spec),
      text: `${curve?.independentVariable === 'y' ? 'Δx/Δy' : 'Δy/Δx'} ≈ ${formatNumber(slope)}`,
      fill: color,
    })
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'ok',
        text: `Secant ${curve?.independentVariable === 'y' ? 'Δx/Δy' : 'Δy/Δx'} ≈ ${formatNumber(slope)} over [${formatNumber(construction.at)}, ${formatNumber(at2)}]`,
        detail: 'Average rate of change between two points of the curve.',
        result: {
          values: mathEstimate('Secant slope', slope, formatNumber),
          context: `${curve?.independentVariable === 'y' ? 'Δx/Δy' : 'Δy/Δx'} · ${resultInterval(curve, construction.at, at2)}`,
          compactContext: resultInterval(curve, construction.at, at2),
        },
      },
    }
  }

  const derivative = derivativeAt(fn, construction.at)
  if (derivative.status === 'none' || derivative.status === 'unresolved') {
    overlay.dots.push({
      id: construction.id, x: construction.at,
      y: evaluateMathFunction(fn, construction.at), fill: color,
    })
    overlay.labels.push({
      id: construction.id,
      x: construction.at,
      y: viewLabelY(evaluateMathFunction(fn, construction.at), spec),
      text: derivative.status === 'none' ? 'no ordinary derivative' : 'derivative unresolved',
      fill: color,
    })
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'warn',
        text: derivative.status === 'none'
          ? `No ordinary derivative at ${curve ? independentVariable(curve) : 'x'} = ${formatNumber(construction.at)}`
          : `Derivative unresolved at ${curve ? independentVariable(curve) : 'x'} = ${formatNumber(construction.at)}`,
        detail: curve?.independentVariable === 'y' ? derivative.note?.replace('vertical tangent', 'horizontal tangent') : derivative.note,
        result: {
          status: derivative.status === 'none' ? 'No ordinary derivative' : 'Derivative unresolved',
          context: `${curveName(curve)} · ${independentVariable(curve ?? undefined)} = ${formatNumber(construction.at)}`,
        },
      },
    }
  }
  if (derivative.slope === null) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: derivative.note ?? 'The slope could not be resolved here.',
        result: {status:'No tangent', context:curveName(curve)},
      },
    }
  }

  const x0 = construction.at
  const y0 = evaluateMathFunction(fn, x0)
  const half = Math.max(spec.view.xMax - spec.view.xMin, 1) / 4
  const slope = derivative.slope
  overlay.segments.push({
    id: construction.id,
    x1: x0 - half, y1: y0 - slope * half,
    x2: x0 + half, y2: y0 + slope * half,
    stroke: color, width: 2, dash: '6 3',
  })
  overlay.dots.push({ id: construction.id, x: x0, y: y0, fill: color })
  overlay.labels.push({
    id: construction.id, x: x0, y: viewLabelY(y0, spec),
    text: `${curve?.independentVariable === 'y' ? 'dx/dy' : 'dy/dx'} ≈ ${formatNumber(slope)}`, fill: color,
  })
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone: 'ok',
      text: `${curve?.independentVariable === 'y' ? 'dx/dy' : 'dy/dx'} ≈ ${formatNumber(slope)} at ${curve ? independentVariable(curve) : 'x'} = ${formatNumber(x0)} on ${curveName(curve)}`,
      detail: derivative.method === 'symbolic'
        ? 'Symbolic derivative of the supported grammar, evaluated numerically.'
        : 'Numerical estimate from one-sided and centered slopes at multiple local scales.',
      result: {
        values: mathEstimate('Tangent slope', slope, formatNumber),
        context: `${curve?.independentVariable === 'y' ? 'dx/dy' : 'dy/dx'} · ${independentVariable(curve ?? undefined)} = ${formatNumber(x0)}`,
        compactContext: `${independentVariable(curve ?? undefined)} = ${formatNumber(x0)}`,
      },
    },
  }
}

function derivativeOverlay(
  construction: DerivativeConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  curve: GraphCurve | null,
  fn: MathFunction | null,
  color: string,
  cachedRuns: Map<string, DataPoint[][]>,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!fn) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'The curve this derivative references is missing.',
      },
    }
  }
  const derivative = derivativeFunction(fn)
  const from = curve?.restriction?.min ?? spec.view.xMin
  const to = curve?.restriction?.max ?? spec.view.xMax
  // Repeated tools on one curve can differ in colour/id, not in derivative
  // sample positions. Reuse only within this render; never cache across edits.
  const key = construction.curveId
  let runs = cachedRuns.get(key)
  if (!runs) {
    runs = finiteRuns(from, to, derivative.value)
    cachedRuns.set(key, runs)
  }
  const pathId = `${construction.id}-curve`
  for (const [index, run] of runs.entries()) {
    // Paint the sampled derivative only. Joining the two endpoints would
    // add an unrelated chord through a nonlinear derivative.
    overlay.polygons.push({ id: `${pathId}-${index}-poly`, points: run, fill: 'none', opacity: 0, stroke: color, dash: '4 3' })
  }
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone: runs.length > 0 ? 'ok' : 'warn',
      text: `${curveName(curve)}′ ${curve?.independentVariable === 'y' ? '(dx/dy) ' : '(dy/dx) '}drawn ${derivative.method === 'symbolic' ? '(symbolic)' : '(numerical)'}`,
      detail: derivative.method === 'symbolic'
        ? 'The supported symbolic derivative is drawn where its original domain and two-sided slope checks agree.'
        : 'The derivative curve is a numerical two-sided difference, not a symbolic result.',
    },
  }
}

function riemannOverlay(
  construction: RiemannConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  curve: GraphCurve | null,
  fn: MathFunction | null,
  color: string,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!fn) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'The curve this Riemann sum references is missing.',
      },
    }
  }
  const result = riemannSum(fn, construction.from, construction.to, construction.count, construction.method)
  if (result.status === 'ordinary') {
    const width = result.width
    for (let index = 0; index < result.count; index += 1) {
      const left = construction.from + index * width
      const right = left + width
      const sample = result.method === 'left' ? left : result.method === 'right' ? right : left + width / 2
      const height = evaluateMathFunction(fn, sample)
      if (!Number.isFinite(height)) continue
      overlay.polygons.push({
        id: `${construction.id}-${index}`,
        points: [
          { x: left, y: 0 }, { x: left, y: height }, { x: right, y: height }, { x: right, y: 0 },
        ],
        fill: color,
        opacity: 0.12,
        stroke: color,
      })
    }
  }
  const span = construction.from + (construction.to - construction.from) / 2
  const mid = evaluateMathFunction(fn, span)
  if (result.sum !== null) {
    overlay.labels.push({
      id: construction.id, x: span, y: viewLabelY(mid / 2, spec),
      text: `Σ ≈ ${formatNumber(result.sum)}`, fill: color,
    })
  }
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone: result.status === 'ordinary' ? 'ok' : 'error',
      text: result.status === 'ordinary'
        ? `Σ ≈ ${formatNumber(result.sum ?? 0)} (n = ${result.count}, ${result.method}) of ${curveName(curve)}`
        : statusText(result.status, []),
      detail: result.status === 'ordinary' && result.integral !== null
        ? 'The finite sum approximates the definite integral. The two are not assumed equal.'
        : result.note,
      result: {
        values: result.status === 'ordinary' ? [
          ...mathEstimate('Riemann sum', result.sum, formatNumber),
          ...mathEstimate('Definite integral', result.integral, formatNumber),
        ] : [],
        status: result.status === 'ordinary' ? undefined : statusText(result.status, []),
        context: `${result.count} rectangles · ${result.method} · ${resultInterval(curve, construction.from, construction.to)}`,
        compactContext: `${resultInterval(curve, construction.from, construction.to)} · ${curveName(curve)}`,
      },
    },
  }
}

function intersectionsOverlay(
  construction: IntersectionsConstruction,
  spec: Pick<GraphSpec, 'definition' | 'view'>,
  first: GraphCurve | null,
  secondCurve: GraphCurve | null,
  firstFn: MathFunction | null,
  secondFn: MathFunction | null,
  color: string,
): { overlay: ConstructionOverlay; readout: ConstructionReadout } {
  const overlay: ConstructionOverlay = { ...EMPTY_OVERLAY, polygons: [], segments: [], dots: [], labels: [], readouts: [] }
  if (!firstFn || !secondFn) {
    return {
      overlay,
      readout: {
        id: construction.id, kind: construction.kind, tone: 'error',
        text: 'One of the curves this search references is missing.',
      },
    }
  }
  const opposite = first && secondCurve && independentVariable(first) !== independentVariable(secondCurve)
  const result = opposite ? mixedIntersections(firstFn, secondFn, construction.from, construction.to)
    : intersections(firstFn, secondFn, construction.from, construction.to)
  if (result.overlap) {
    const range = resultInterval(first, result.overlap.min, result.overlap.max)
    const text = `The curves coincide on ${range}.`
    return { overlay, readout: { id: construction.id, kind: construction.kind, tone: 'ok', text,
      detail: 'A shared curve interval is not a collection of isolated points.',
      result: { status: 'Coincident curves', context: range, values: [] } } }
  }
  const coordsOf = (point: DataPoint) => first?.independentVariable === 'y' ? `(${formatNumber(point.y)}, ${formatNumber(point.x)})` : `(${formatNumber(point.x)}, ${formatNumber(point.y)})`
  result.points.forEach((point, index) => {
    overlay.dots.push({
      id: `${construction.id}-${index}`, x: point.x, y: point.y, fill: color,
    })
    if (index === 0) {
      overlay.labels.push({
        id: construction.id, x: point.x, y: viewLabelY(point.y, spec),
        text: coordsOf(point), fill: color,
      })
    }
  })
  const coords = result.points
    .slice(0, 4)
    .map(coordsOf)
  return {
    overlay,
    readout: {
      id: construction.id,
      kind: construction.kind,
      tone: result.points.length > 0 ? 'ok' : 'warn',
      text: result.points.length === 0
        ? `No resolved intersections of ${curveName(first)} and ${curveName(secondCurve)}`
        : `${result.points.length} intersection${result.points.length === 1 ? '' : 's'} of ${curveName(first)} and ${curveName(secondCurve)}: ${coords.join(', ')}`,
      detail: result.unresolved ? 'Some candidates could not be resolved. Completeness is unproven.' : 'Resolved numerically. Completeness is unproven: a finite search can miss a pair of crossings.',
      result: {
        values: result.points.length ? [{ label: 'Resolved intersections', value: String(result.points.length) }] : [],
        status: result.points.length ? undefined : 'No resolved intersections',
        context: `${curveName(first)} and ${curveName(secondCurve)} · ${resultInterval(first, construction.from, construction.to)}`,
        compactContext: `${resultInterval(first, construction.from, construction.to)} · ${curveName(first)} and ${curveName(secondCurve)}`,
        formula: coords.length ? coords.join(', ') : undefined,
        caveat: 'A finite search can miss intersections.',
      },
    },
  }
}

/** Everything a selected graph's constructions draw, in data coordinates. */
export function buildConstructionOverlay(spec: Pick<GraphSpec, 'definition' | 'view'>): ConstructionOverlay {
  const definition = spec.definition
  const constructions = constructionsOf(spec)
  if (constructions.length === 0) return EMPTY_OVERLAY

  const parameters = Object.fromEntries(
    (definition.parameters ?? []).map((parameter) => [parameter.name, parameter.value]),
  )
  const overlay: ConstructionOverlay = {
    polygons: [], segments: [], dots: [], labels: [], readouts: [],
  }

  const derivativeRuns = new Map<string, DataPoint[][]>()
  for (const construction of constructions) {
    if (!construction.visible) continue
    const first = curveById(definition.curves, construction.curveId)
    const firstFn = functionFor(first, parameters)
    const color = constructionColor(construction)
    const secondId = 'compareCurveId' in construction ? construction.compareCurveId : undefined
    const secondCurve = secondId ? curveById(definition.curves, secondId) : null
    const secondFn = functionFor(secondCurve, parameters)

    const vertical = first?.independentVariable === 'y'
    const scalarSpec = vertical ? { ...spec, view: transposeView(spec.view) } : spec
    if (first && secondCurve && independentVariable(first) !== independentVariable(secondCurve) &&
      (construction.kind === 'area-between' || (construction.kind === 'inequality' && construction.relation === 'between'))) {
      overlay.readouts.push({ id: construction.id, kind: construction.kind, tone: 'warn', text: 'This region requires two curves with the same independent variable.' })
      continue
    }
    let built: { overlay: ConstructionOverlay; readout: ConstructionReadout }
    switch (construction.kind) {
      case 'integral':
        built = integralOverlay(construction, scalarSpec, first, firstFn, color)
        break
      case 'area-between':
        built = areaBetweenOverlay(construction, scalarSpec, first, secondCurve, firstFn, secondFn, color)
        break
      case 'inequality':
        built = inequalityOverlay(construction, scalarSpec, first, secondCurve, firstFn, secondFn, color)
        break
      case 'tangent':
        built = tangentOverlay(construction, scalarSpec, first, firstFn, color)
        break
      case 'derivative':
        built = derivativeOverlay(construction, scalarSpec, first, firstFn, color, derivativeRuns)
        break
      case 'riemann':
        built = riemannOverlay(construction, scalarSpec, first, firstFn, color)
        break
      case 'intersections':
        built = intersectionsOverlay(construction, scalarSpec, first, secondCurve, firstFn, secondFn, color)
        break
      default:
        continue
    }
    if (vertical) {
      const swap = <T extends DataPoint>(point: T): T => ({ ...point, x: point.y, y: point.x })
      overlay.polygons.push(...built.overlay.polygons.map(polygon => ({ ...polygon, points: polygon.points.map(swap) })))
      overlay.segments.push(...built.overlay.segments.map(segment => ({ ...segment, x1: segment.y1, y1: segment.x1, x2: segment.y2, y2: segment.x2 })))
      overlay.dots.push(...built.overlay.dots.map(swap))
      overlay.labels.push(...built.overlay.labels.map(swap))
    } else {
      overlay.polygons.push(...built.overlay.polygons)
      overlay.segments.push(...built.overlay.segments)
      overlay.dots.push(...built.overlay.dots)
      overlay.labels.push(...built.overlay.labels)
    }
    overlay.readouts.push(built.readout)
  }

  return overlay
}

/** Readouts for every construction, including hidden ones (the menu lists them). */
export function constructionReadouts(spec: GraphSpec): ConstructionReadout[] {
  return buildConstructionOverlay(spec).readouts
}

/** A short, human sentence for a construction, used by the menu and PDF legend. */
export function describeConstruction(construction: GraphConstruction, spec: GraphSpec): string {
  const curve = curveById(spec.definition.curves, construction.curveId)
  const name = curveName(curve)
  switch (construction.kind) {
    case 'integral':
      return `∫ ${name} d${curve ? independentVariable(curve) : 'x'} on [${formatNumber(construction.from)}, ${formatNumber(construction.to)}]`
    case 'area-between':
      return `Area between ${name} and ${curveName(curveById(spec.definition.curves, construction.compareCurveId))}`
    case 'inequality':
      return construction.relation === 'between'
        ? `Band between ${name} and ${curveName(curveById(spec.definition.curves, construction.compareCurveId ?? ''))}`
        : construction.relation === 'above' ? `${curve ? dependentVariable(curve) : 'y'} ≥ ${expressionName(curve)}` : `${curve ? dependentVariable(curve) : 'y'} ≤ ${expressionName(curve)}`
    case 'tangent':
      return construction.mode === 'secant'
        ? `Secant of ${name} through ${curve ? independentVariable(curve) : 'x'} = ${formatNumber(construction.at)} and ${formatNumber(construction.at2 ?? NaN)}`
        : `Tangent to ${name} at ${curve ? independentVariable(curve) : 'x'} = ${formatNumber(construction.at)}`
    case 'derivative':
      return `Derivative ${curve?.independentVariable === 'y' ? 'dx/dy' : 'dy/dx'} of ${name}`
    case 'riemann':
      return `${construction.method} Riemann sum of ${name}, n = ${construction.count}`
    case 'intersections':
      return `Intersections of ${name} and ${curveName(curveById(spec.definition.curves, construction.compareCurveId))}`
  }
}

export { findRoots }
