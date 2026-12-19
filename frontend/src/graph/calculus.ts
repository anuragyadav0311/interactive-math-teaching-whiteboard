/**
 * Numerical calculus over the restricted AST.
 *
 * Definite integrals, geometric areas, between-curve areas, roots, slopes and
 * Riemann sums, all on the same safe tree `expr.ts` evaluates. There is no CAS,
 * no symbolic integration and no second parser: a result is always an
 * approximation with a stated tolerance and a stated evaluation budget.
 *
 * The classification matters as much as the number. `1/x` on [-1, 1] is
 * *divergent*, not zero; `sqrt(x)` on [-1, 1] is *undefined* over part of the
 * interval; a pole of order below one at an endpoint is *improper* and is not
 * silently integrated; a cell the budget could not settle is *unresolved*.
 * Only `ordinary` carries a value, so the UI can never print a number it cannot
 * stand behind.
 */

import { evaluate, type Node } from './expr.ts'
import { parseScalarCurve } from './orientation.ts'
import { inspectInterval } from './interval.ts'
import type { GraphInterval, IndependentVariable } from '../types/graph.ts'

/** Documented budgets. A construction is refused rather than left running. */
export const CALCULUS_LIMITS = {
  /** Evaluations per single numeric query, shared by plan and quadrature. */
  evaluationBudget: 20_000,
  /** Absolute quadrature tolerance, relative to the interval width. */
  tolerance: 1e-9,
  /** Two points closer than this (scaled) are the same root. */
  rootTolerance: 1e-10,
  /** A root whose residual is above this is not reported as resolved. */
  rootResidual: 1e-7,
  /** Grid cells scanned when hunting roots. */
  rootCells: 512,
  /** Rectangle counts offered to a Riemann construction. */
  maxRiemannCount: 200,
  /** Constructions one graph may carry. A server limit with a client mirror. */
  maxConstructions: 12,
} as const

export type IntegralStatus = 'ordinary' | 'divergent' | 'undefined' | 'unresolved' | 'improper'

export interface MathFunction {
  ast: Node
  bindings: Readonly<Record<string, number>>
  /** x interval the expression is defined on, from the curve's restriction. */
  restriction: GraphInterval | null
}

export function makeFunction(
  expression: string,
  parameters: Readonly<Record<string, number>> = {},
  restriction: GraphInterval | null = null,
  variable: IndependentVariable = 'x',
): { fn: MathFunction; error: string | null } {
  try {
    const ast = parseScalarCurve(expression, Object.keys(parameters), variable)
    return {
      fn: { ast, bindings: parameters, restriction },
      error: null,
    }
  } catch {
    return {
      fn: { ast: { t: 'num', v: NaN }, bindings: parameters, restriction },
      error: 'This expression cannot be read.',
    }
  }
}

export function evaluateMathFunction(fn: MathFunction, x: number): number {
  if (fn.restriction && (x < fn.restriction.min || x > fn.restriction.max)) return NaN
  return evaluate(fn.ast, x, fn.bindings)
}

export function differenceOf(a: MathFunction, b: MathFunction): MathFunction {
  return {
    ast: { t: 'bin', op: '-', a: a.ast, b: b.ast },
    bindings: { ...b.bindings, ...a.bindings },
    restriction: overlap(a.restriction, b.restriction),
  }
}

export function absoluteOf(fn: MathFunction): MathFunction {
  return { ...fn, ast: { t: 'call', name: 'abs', a: fn.ast } }
}

export function overlap(
  a: GraphInterval | null,
  b: GraphInterval | null,
): GraphInterval | null {
  if (!a) return b
  if (!b) return a
  const min = Math.max(a.min, b.min)
  const max = Math.min(a.max, b.max)
  return max > min ? { min, max } : null
}

/** A sample-free budget counter, so every entry point stops at the same place. */
export class Budget {
  used = 0
  readonly limit: number
  constructor(limit: number = CALCULUS_LIMITS.evaluationBudget) {
    this.limit = limit
  }
  get exhausted(): boolean {
    return this.used >= this.limit
  }
  spend(): boolean {
    this.used += 1
    return this.used <= this.limit
  }
}

export interface Singularity {
  x: number
  kind: 'pole' | 'improper' | 'unresolved'
}

interface Cell {
  a: number
  b: number
}

export interface IntervalPlan {
  cells: Cell[]
  gaps: number
  singularities: Singularity[]
  unresolved: boolean
  evaluations: number
}

/**
 * Split `[a, b]` into cells on which the expression is provably continuous.
 *
 * The enclosure in `inspectInterval` is a proof: when it reports no division
 * boundary and no phase wrap, the function is continuous on the whole box and
 * the quadranture never steps over a pole. Where a boundary is reported the box
 * is bisected until it collapses, and the collapsed point is classified by how
 * fast the values grow (`1/x` diverges, `1/sqrt(x)` is improper but convergent,
 * `x/x` is a removable hole we do not claim).
 */
export function planInterval(fn: MathFunction, a: number, b: number, budget = new Budget()): IntervalPlan {
  const cells: Cell[] = []
  const singularities: Singularity[] = []
  let gaps = 0
  let unresolved = false
  let cellCount = 0

  const evaluateAt = (x: number): number => {
    if (!budget.spend()) return NaN
    return evaluateMathFunction(fn, x)
  }

  const classify = (centre: number) => {
    // NaN means "not defined here"; ±Infinity means "unbounded here". A domain
    // edge (sqrt at 0) is not a singularity — the gap on the undefined side is
    // what reports `undefined` — but growth on the defined side is.
    const probe = (distance: number) => {
      const left = evaluateAt(centre - distance)
      const right = evaluateAt(centre + distance)
      return {
        left,
        right,
        leftDefined: !Number.isNaN(left),
        rightDefined: !Number.isNaN(right),
        leftBounded: Number.isFinite(left),
        rightBounded: Number.isFinite(right),
      }
    }
    const near = probe(1e-6)
    const far = probe(1e-3)
    const magnitude = (side: 'left' | 'right', sample: ReturnType<typeof probe>): number => {
      const value = side === 'left' ? sample.left : sample.right
      return Number.isFinite(value) ? Math.abs(value) : value === 0 ? 0 : Infinity
    }
    const definedSide: 'left' | 'right' | null = near.leftDefined ? 'left' : near.rightDefined ? 'right' : null
    if (definedSide && (near.leftDefined !== near.rightDefined)) {
      // Domain edge: classify by growth on the defined side only.
      const nearValue = magnitude(definedSide, near)
      const farValue = magnitude(definedSide, far)
      if (!Number.isFinite(nearValue) || !Number.isFinite(farValue)) {
        singularities.push({ x: centre, kind: 'pole' })
        return
      }
      if (nearValue === 0 || farValue === 0) return
      const exponent = Math.log(nearValue / farValue) / Math.log(1000)
      if (exponent >= 0.95) singularities.push({ x: centre, kind: 'pole' })
      else if (exponent > 0.05) singularities.push({ x: centre, kind: 'improper' })
      return
    }
    if (!near.leftBounded || !near.rightBounded || !far.leftBounded || !far.rightBounded) {
      singularities.push({ x: centre, kind: 'pole' })
      return
    }
    const nearValue = Math.max(Math.abs(near.left), Math.abs(near.right))
    const farValue = Math.max(Math.abs(far.left), Math.abs(far.right))
    if (nearValue <= 0 || farValue <= 0) {
      singularities.push({ x: centre, kind: 'unresolved' })
      return
    }
    // f ~ d^-p. Growth over a 1000x shrink gives p directly.
    const exponent = Math.log(nearValue / farValue) / Math.log(1000)
    if (exponent >= 0.95) singularities.push({ x: centre, kind: 'pole' })
    else if (exponent > 0.05) singularities.push({ x: centre, kind: 'improper' })
    else singularities.push({ x: centre, kind: 'unresolved' })
  }

  const visit = (lo: number, hi: number, depth: number): void => {
    if (!(hi > lo)) return
    cellCount += 1
    if (cellCount > 4096) {
      unresolved = true
      return
    }
    const width = hi - lo
    const middle = lo + width / 2
    const inspection = inspectInterval(fn.ast, lo, hi, fn.bindings)
    const atLo = evaluateAt(lo)
    const atMiddle = evaluateAt(middle)
    const atHi = evaluateAt(hi)
    const defined = [atLo, atMiddle, atHi].filter((value) => !Number.isNaN(value))

    if (inspection.enclosure === null && defined.length === 0) {
      gaps += 1
      return
    }
    if (!inspection.boundary && !inspection.numeric) {
      if (defined.length === 0) gaps += 1
      else cells.push({ a: lo, b: hi })
      return
    }
    if (depth >= 40 || width <= 1e-10 * Math.max(1, Math.abs(lo), Math.abs(hi))) {
      if (defined.length === 0) gaps += 1
      else classify(middle)
      return
    }
    visit(lo, middle, depth + 1)
    visit(middle, hi, depth + 1)
  }

  visit(a, b, 0)
  return { cells, gaps, singularities, unresolved: unresolved || budget.exhausted, evaluations: budget.used }
}

export interface IntegralResult {
  status: IntegralStatus
  signed: number | null
  geometric: number | null
  tolerance: number
  evaluations: number
  singularities: Singularity[]
  /** True when regions above and below the axis cancel the signed value. */
  cancelled: boolean
  note?: string
}

function statusFromPlan(plan: IntervalPlan): IntegralStatus | null {
  if (plan.unresolved) return 'unresolved'
  if (plan.singularities.some((item) => item.kind === 'pole')) return 'divergent'
  if (plan.singularities.some((item) => item.kind === 'improper')) return 'improper'
  if (plan.singularities.length > 0) return 'unresolved'
  if (plan.gaps > 0) return 'undefined'
  return null
}

function singularNote(singularities: readonly Singularity[], status: IntegralStatus): string | undefined {
  const first = singularities[0]
  if (!first) return undefined
  const at = `x ≈ ${formatNumber(first.x)}`
  if (status === 'divergent') return `The integral diverges: a pole at ${at}.`
  if (status === 'improper') return `Improper singularity at ${at} — not evaluated.`
  return `Unresolved singularity at ${at}.`
}

/** Adaptive Simpson with a hard evaluation budget and a recursion stop. */
export function integrateSmoothly(
  f: (x: number) => number,
  a: number,
  b: number,
  tolerance: number,
  budget: Budget,
  maxDepth = 40,
): number | null {
  if (!(b > a)) return 0
  const evaluateF = (x: number): number => {
    if (!budget.spend()) return NaN
    return f(x)
  }

  const simpson = (x0: number, x1: number, f0: number, fm: number, f1: number) =>
    ((x1 - x0) / 6) * (f0 + 4 * fm + f1)

  const f0 = evaluateF(a)
  const fm = evaluateF(a + (b - a) / 2)
  const f1 = evaluateF(b)
  if (![f0, fm, f1].every(Number.isFinite)) return null
  const whole = simpson(a, b, f0, fm, f1)

  const recurse = (
    x0: number,
    x1: number,
    y0: number,
    ym: number,
    y1: number,
    estimate: number,
    epsilon: number,
    depth: number,
  ): number | null => {
    const middle = x0 + (x1 - x0) / 2
    const leftMiddle = x0 + (x1 - x0) / 4
    const rightMiddle = x0 + (3 * (x1 - x0)) / 4
    const ylm = evaluateF(leftMiddle)
    const yrm = evaluateF(rightMiddle)
    if (!Number.isFinite(ylm) || !Number.isFinite(yrm)) return null
    const left = simpson(x0, middle, y0, ylm, ym)
    const right = simpson(middle, x1, ym, yrm, y1)
    const refined = left + right
    if (!Number.isFinite(refined)) return null
    if (Math.abs(refined - estimate) <= 15 * epsilon) return refined + (refined - estimate) / 15
    if (depth <= 0 || middle <= x0 || middle >= x1) return null
    const leftValue = recurse(x0, middle, y0, ylm, ym, left, epsilon / 2, depth - 1)
    if (leftValue === null) return null
    const rightValue = recurse(middle, x1, ym, yrm, y1, right, epsilon / 2, depth - 1)
    if (rightValue === null) return null
    return leftValue + rightValue
  }

  // Extra endpoint resolution accommodates sqrt-like finite derivatives. The
  // independent evaluation cap still bounds total work.
  const value = recurse(a, b, f0, fm, f1, whole, tolerance * (b - a), Math.max(0, Math.min(40, maxDepth)))
  if (value === null || !Number.isFinite(value)) return null
  return value
}

export function integrate(fn: MathFunction, a: number, b: number): IntegralResult {
  const tolerance = CALCULUS_LIMITS.tolerance
  const singularities: Singularity[] = []
  const empty = (status: IntegralStatus, note: string, evaluations = 0): IntegralResult => ({
    status, signed: null, geometric: null, tolerance, evaluations, singularities, cancelled: false, note,
  })

  if (!Number.isFinite(a) || !Number.isFinite(b)) return empty('undefined', 'The bounds must be numbers.')
  if (a === b) {
    return {
      status: 'ordinary', signed: 0, geometric: 0, tolerance, evaluations: 0, singularities, cancelled: false,
      note: 'The bounds are equal, so both areas are zero.',
    }
  }
  if (a > b) {
    // Orientation is part of the answer: ∫₂⁰ = −∫₀². The geometric area does not
    // change sign. Every caller that validates bounds rejects this order, so the
    // swap here only defends direct calls — it must not invent a positive value.
    const forward = integrate(fn, b, a)
    return {
      ...forward,
      signed: forward.signed === null ? null : -forward.signed,
      note: forward.note ? `Bounds reversed. ${forward.note}` : 'The bounds are reversed, so the signed value negates.',
    }
  }

  if (fn.restriction) {
    const overlapStart = Math.max(a, fn.restriction.min)
    const overlapEnd = Math.min(b, fn.restriction.max)
    if (!(overlapEnd > overlapStart)) {
      return empty('undefined', 'The interval is outside this curve’s restriction.')
    }
    if (overlapStart > a || overlapEnd < b) {
      return empty('undefined', 'Part of the interval is outside this curve’s restriction.')
    }
  }

  const budget = new Budget()
  const plan = planInterval(fn, a, b, budget)
  singularities.push(...plan.singularities)
  const blocked = statusFromPlan(plan)
  if (blocked) {
    return {
      status: blocked, signed: null, geometric: null, tolerance,
      evaluations: budget.used, singularities, cancelled: false,
      note: singularNote(plan.singularities, blocked) ?? 'The function is not defined on the whole interval.',
    }
  }

  let signed = 0
  let geometric = 0
  for (const cell of plan.cells) {
    const resolved = (f: (x: number) => number): number | null => {
      const direct = integrateSmoothly(f, cell.a, cell.b, tolerance, budget)
      if (direct !== null || budget.exhausted) return direct
      if (!budget.spend() || !budget.spend() || ![f(cell.a), f(cell.b)].every(Number.isFinite)) return null
      // A finite endpoint can still have an infinite derivative (sqrt is
      // ordinary). A cosine change of variable has zero slope at both ends
      // and smooths it without guessing a value for an undefined endpoint.
      const width = cell.b - cell.a
      return integrateSmoothly((t) => {
        if (t === 0 || t === 1) return 0
        return f(cell.a + width * Math.sin(Math.PI * t / 2) ** 2) *
          (width * Math.PI / 2) * Math.sin(Math.PI * t)
      }, 0, 1, tolerance * width, budget)
    }
    const signedPart = resolved(x => evaluateMathFunction(fn, x))
    const geometricPart = resolved(x => Math.abs(evaluateMathFunction(fn, x)))
    if (signedPart === null || geometricPart === null || budget.exhausted) {
      return {
        status: 'unresolved', signed: null, geometric: null, tolerance,
        evaluations: budget.used, singularities, cancelled: false,
        note: 'The integral did not meet tolerance within the work and refinement limits.',
      }
    }
    signed += signedPart
    geometric += geometricPart
  }

  const cancelled = geometric > 0 && Math.abs(signed) <= 1e-9 * geometric
  return {
    status: 'ordinary',
    signed,
    geometric,
    tolerance,
    evaluations: budget.used,
    singularities,
    cancelled,
    ...(cancelled
      ? { note: 'The signed integral cancels: the regions above and below the axis are equal.' }
      : {}),
  }
}

export interface Root {
  x: number
  residual: number
  kind: 'crossing' | 'touching'
}

export interface RootResult {
  roots: Root[]
  /** Always unproven: a finite grid cannot certify that no root was skipped. */
  completeness: 'unproven'
  evaluations: number
}

/**
 * Roots of `fn` on `[a, b]`.
 *
 * Sign changes are bisected, and grid samples that sit on (or very near) zero
 * are accepted as touching roots after a local refinement. The result is never
 * described as complete: a grid can always miss a pair of roots closer than one
 * cell, and the UI says so.
 */
export function findRoots(fn: MathFunction, a: number, b: number): RootResult {
  return findRootsOf(x => evaluateMathFunction(fn, x), a, b)
}

function findRootsOf(evaluateAt: (value: number) => number, a: number, b: number, budget = new Budget()): RootResult {
  const roots: Root[] = []
  const value = (x: number): number => {
    if (budget.exhausted || !budget.spend()) return NaN
    return evaluateAt(x)
  }
  const accept = (x: number, residual: number, kind: Root['kind']) => {
    if (!Number.isFinite(x) || !Number.isFinite(residual)) return
    if (residual > CALCULUS_LIMITS.rootResidual) return
    if (roots.some((root) => Math.abs(root.x - x) <= 1e-6 * Math.max(1, Math.abs(x)))) return
    roots.push({ x, residual, kind })
  }

  const refineCrossing = (lo: number, hi: number, fLo: number, fHi: number) => {
    let left = lo
    let right = hi
    let leftValue = fLo
    let rightValue = fHi
    for (let step = 0; step < 80; step += 1) {
      const middle = left + (right - left) / 2
      const value_ = value(middle)
      if (!Number.isFinite(value_)) return
      if (value_ === 0 || right - left <= CALCULUS_LIMITS.rootTolerance * Math.max(1, Math.abs(middle))) {
        accept(middle, Math.abs(value_), 'crossing')
        return
      }
      if ((leftValue < 0) !== (value_ < 0)) {
        right = middle
        rightValue = value_
      } else {
        left = middle
        leftValue = value_
      }
      void rightValue
    }
    accept(left + (right - left) / 2, Math.abs(value(left + (right - left) / 2)), 'crossing')
  }

  // A local minimum of |f| that is this close to zero is a tangent root.
  const refineTouching = (centre: number, halfWidth: number) => {
    let lo = Math.max(a, centre - halfWidth)
    let hi = Math.min(b, centre + halfWidth)
    const ratio = (Math.sqrt(5) - 1) / 2
    for (let step = 0; step < 90; step += 1) {
      const m1 = hi - ratio * (hi - lo)
      const m2 = lo + ratio * (hi - lo)
      const v1 = Math.abs(value(m1))
      const v2 = Math.abs(value(m2))
      if (!Number.isFinite(v1) || !Number.isFinite(v2)) return
      if (v1 <= v2) hi = m2
      else lo = m1
      if (hi - lo <= CALCULUS_LIMITS.rootTolerance * Math.max(1, Math.abs(centre))) break
    }
    const x = lo + (hi - lo) / 2
    accept(x, Math.abs(value(x)), 'touching')
  }

  const cells = CALCULUS_LIMITS.rootCells
  const step = (b - a) / cells
  if (!(step > 0)) return { roots, completeness: 'unproven', evaluations: budget.used }

  const atStart = value(a)
  if (Number.isFinite(atStart) && Math.abs(atStart) <= CALCULUS_LIMITS.rootResidual) {
    accept(a, Math.abs(atStart), atStart === 0 ? 'touching' : 'crossing')
  }

  let previousX = a
  let previousValue = atStart
  for (let index = 1; index <= cells; index += 1) {
    const x = index === cells ? b : a + index * step
    const current = value(x)
    if (!Number.isFinite(previousValue) || !Number.isFinite(current)) {
      previousX = x
      previousValue = current
      continue
    }
    if (previousValue === 0) accept(previousX, 0, 'touching')
    else if (current === 0) accept(x, 0, 'touching')
    else if ((previousValue < 0) !== (current < 0)) {
      refineCrossing(previousX, x, previousValue, current)
    }
    previousX = x
    previousValue = current
    if (budget.exhausted) break
  }

  // Tangent roots: a cell whose midpoint is a local minimum of |f| near zero.
  if (!budget.exhausted) {
    const sample = Math.max(32, Math.min(128, Math.ceil(cells / 8)))
    const inner = (b - a) / sample
    let leftMagnitude = Math.abs(value(a))
    let middleMagnitude = Math.abs(value(a + inner / 2))
    for (let index = 1; index <= sample; index += 1) {
      const x = a + index * inner
      const rightMagnitude = Math.abs(value(x))
      if (
        Number.isFinite(leftMagnitude) && Number.isFinite(middleMagnitude) && Number.isFinite(rightMagnitude)
        && middleMagnitude < leftMagnitude && middleMagnitude <= rightMagnitude
        && middleMagnitude <= 1e-3
      ) {
        refineTouching(x - inner / 2, inner)
      }
      leftMagnitude = middleMagnitude
      middleMagnitude = rightMagnitude
    }
  }

  roots.sort((left, right) => left.x - right.x)
  return { roots, completeness: 'unproven', evaluations: budget.used }
}

export interface IntersectionResult {
  points: { x: number; y: number }[]
  completeness: 'unproven'
  evaluations: number
}

export function intersections(
  first: MathFunction,
  second: MathFunction,
  a: number,
  b: number,
): IntersectionResult {
  const difference = differenceOf(first, second)
  const start = Math.max(a, first.restriction?.min ?? a, second.restriction?.min ?? a)
  const end = Math.min(b, first.restriction?.max ?? b, second.restriction?.max ?? b)
  if (!(end > start)) return { points: [], completeness: 'unproven', evaluations: 0 }
  const found = findRoots(difference, start, end)
  return {
    points: found.roots
      .filter((root) => Number.isFinite(evaluateMathFunction(first, root.x)))
      .map((root) => ({ x: root.x, y: evaluateMathFunction(first, root.x) })),
    completeness: 'unproven',
    evaluations: found.evaluations,
  }
}

/** Solve the composition residual for opposite function orientations. The
 * first curve's independent coordinate is the search variable; evaluate both
 * restrictions and never invert either expression. Returned points are in the
 * first curve's independent/dependent coordinates. */
export function mixedIntersections(first: MathFunction, second: MathFunction, a: number, b: number): IntersectionResult {
  const start = Math.max(a, first.restriction?.min ?? a)
  const end = Math.min(b, first.restriction?.max ?? b)
  const residual = (t: number) => {
    const value = evaluateMathFunction(first, t)
    return Number.isFinite(value) ? evaluateMathFunction(second, value) - t : NaN
  }
  if (!(end > start)) return { points: [], completeness: 'unproven', evaluations: 0 }
  // Coincident or unresolved continuous overlap is not a finite set of crossings.
  const budget = new Budget()
  const probes = Array.from({ length: 17 }, (_, index) => {
    budget.spend()
    // Stagger the probes to avoid the obvious uniform-grid alias of a periodic residual.
    const fraction = index === 16 ? 1 : (index + (index % 2 ? 0.381966 : 0)) / 16
    return residual(start + (end - start) * fraction)
  })
  if (probes.every(value => Number.isFinite(value) && Math.abs(value) < 1e-10)) {
    return { points: [], completeness: 'unproven', evaluations: budget.used }
  }
  const found = findRootsOf(residual, start, end, budget)
  return {
    points: found.roots.flatMap(({ x }) => {
      if (budget.exhausted || !budget.spend()) return []
      const y = evaluateMathFunction(first, x)
      return Number.isFinite(y) && Math.abs(evaluateMathFunction(second, y) - x) <= CALCULUS_LIMITS.rootResidual
        ? [{ x, y }] : []
    }),
    completeness: 'unproven',
    evaluations: budget.used,
  }
}

export type DerivativeStatus = 'exact' | 'numeric' | 'none' | 'undefined' | 'unresolved'

export interface DerivativeResult {
  status: DerivativeStatus
  slope: number | null
  method: 'symbolic' | 'numeric'
  note?: string
}

/**
 * Symbolic differentiation of the restricted grammar.
 *
 * `abs`, `floor` and `ceil` return null rather than a formal derivative that is
 * wrong at their kinks; a general `u^v` with both sides variable returns null
 * too. The numeric check below still decides whether a slope exists at the
 * point, so a cusp is never given the slope of one branch.
 */
export function differentiateAst(node: Node): Node | null {
  const constant = (v: number): Node => ({ t: 'num', v })
  const add = (a: Node, b: Node): Node => ({ t: 'bin', op: '+', a, b })
  const sub = (a: Node, b: Node): Node => ({ t: 'bin', op: '-', a, b })
  const mul = (a: Node, b: Node): Node => ({ t: 'bin', op: '*', a, b })
  const div = (a: Node, b: Node): Node => ({ t: 'bin', op: '/', a, b })
  const neg = (a: Node): Node => ({ t: 'neg', a })
  const pow = (a: Node, b: Node): Node => ({ t: 'bin', op: '^', a, b })
  const call = (name: string, a: Node): Node => ({ t: 'call', name, a })

  switch (node.t) {
    case 'num':
    case 'const':
    case 'param':
      return constant(0)
    case 'var':
      return constant(1)
    case 'neg': {
      const part = differentiateAst(node.a)
      return part ? neg(part) : null
    }
    case 'bin': {
      const left = differentiateAst(node.a)
      const right = differentiateAst(node.b)
      if (!left || !right) return null
      switch (node.op) {
        case '+':
        case '-':
          return { t: 'bin', op: node.op, a: left, b: right }
        case '*':
          return add(mul(left, node.b), mul(node.a, right))
        case '/':
          return div(sub(mul(left, node.b), mul(node.a, right)), pow(node.b, constant(2)))
        case '^': {
          if (node.b.t === 'num') {
            const exponent = node.b.v
            return mul(mul(constant(exponent), pow(node.a, constant(exponent - 1))), left)
          }
          if (node.a.t === 'num' && node.a.v > 0) {
            // a^u = exp(u ln a)
            return mul(mul(node, constant(Math.log(node.a.v))), right)
          }
          return null
        }
      }
      return null
    }
    case 'call': {
      const inner = differentiateAst(node.a)
      if (!inner) return null
      switch (node.name) {
        case 'sin': return mul(call('cos', node.a), inner)
        case 'cos': return neg(mul(call('sin', node.a), inner))
        case 'tan': return div(inner, pow(call('cos', node.a), constant(2)))
        case 'exp': return mul(call('exp', node.a), inner)
        case 'ln': return div(inner, node.a)
        case 'log': return div(inner, mul(node.a, constant(Math.log(10))))
        case 'sqrt': return div(inner, mul(constant(2), call('sqrt', node.a)))
        case 'atan': return div(inner, add(constant(1), pow(node.a, constant(2))))
        case 'asin': return div(inner, call('sqrt', sub(constant(1), pow(node.a, constant(2)))))
        case 'acos': return neg(div(inner, call('sqrt', sub(constant(1), pow(node.a, constant(2))))))
        case 'abs':
        case 'floor':
        case 'ceil':
          return null
      }
      return null
    }
  }
}

export function derivativeAt(fn: MathFunction, x: number): DerivativeResult {
  if (fn.restriction && (x < fn.restriction.min || x > fn.restriction.max)) {
    return { status: 'undefined', slope: null, method: 'numeric', note: 'Outside this curve’s restriction.' }
  }
  const value = evaluateMathFunction(fn, x)
  if (!Number.isFinite(value)) {
    return { status: 'undefined', slope: null, method: 'numeric', note: 'The function is not defined here.' }
  }

  const h = 1e-6 * Math.max(1, Math.abs(x))
  const leftValue = evaluateMathFunction(fn, x - h)
  const rightValue = evaluateMathFunction(fn, x + h)
  const leftSlope = Number.isFinite(leftValue) ? (value - leftValue) / h : NaN
  const rightSlope = Number.isFinite(rightValue) ? (rightValue - value) / h : NaN

  if (!Number.isFinite(leftSlope) || !Number.isFinite(rightSlope)) {
    return {
      status: 'unresolved', slope: null, method: 'numeric',
      note: 'A one-sided or vertical tangent: no ordinary derivative here.',
    }
  }
  const average = (leftSlope + rightSlope) / 2
  const spread = Math.abs(leftSlope - rightSlope)
  if (spread > 1e-4 * Math.max(1, Math.abs(average))) {
    return {
      status: 'none', slope: null, method: 'numeric',
      note: 'The one-sided slopes differ: no ordinary derivative here.',
    }
  }

  const symbolic = differentiateAst(fn.ast)
  if (symbolic) {
    const exact = evaluate(symbolic, x, fn.bindings)
    if (Number.isFinite(exact)) {
      return { status: 'exact', slope: exact, method: 'symbolic' }
    }
  }
  return { status: 'numeric', slope: average, method: 'numeric' }
}

/** A pointwise derivative for a derivative curve, symbolic where available. */
export function derivativeFunction(fn: MathFunction): { value: (x: number) => number; method: 'symbolic' | 'numeric' } {
  const symbolic = differentiateAst(fn.ast)
  if (symbolic) {
    return {
      method: 'symbolic',
      value: (x) => {
        if (fn.restriction && (x < fn.restriction.min || x > fn.restriction.max)) return NaN
        return evaluate(symbolic, x, fn.bindings)
      },
    }
  }
  return {
    method: 'numeric',
    value: (x) => {
      const h = 1e-6 * Math.max(1, Math.abs(x))
      const left = evaluateMathFunction(fn, x - h)
      const right = evaluateMathFunction(fn, x + h)
      return Number.isFinite(left) && Number.isFinite(right) ? (right - left) / (2 * h) : NaN
    },
  }
}

export type RiemannMethod = 'left' | 'right' | 'midpoint'

export interface RiemannResult {
  status: IntegralStatus
  sum: number | null
  count: number
  method: RiemannMethod
  width: number
  /** The definite integral over the same interval, for the comparison. */
  integral: number | null
  evaluations: number
  note?: string
}

export function riemannSum(
  fn: MathFunction,
  a: number,
  b: number,
  count: number,
  method: RiemannMethod,
): RiemannResult {
  const clamped = Math.max(1, Math.min(CALCULUS_LIMITS.maxRiemannCount, Math.round(count)))
  const integral = integrate(fn, a, b)
  const result = (status: IntegralStatus, sum: number | null, note?: string): RiemannResult => ({
    status, sum, count: clamped, method, width: (b - a) / clamped,
    integral: integral.status === 'ordinary' ? integral.signed : null,
    evaluations: integral.evaluations,
    ...(note ? { note } : {}),
  })

  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) {
    return result('undefined', null, 'The bounds must be ordered numbers.')
  }
  if (integral.status !== 'ordinary') {
    return result(integral.status, null, integral.note)
  }

  const width = (b - a) / clamped
  let sum = 0
  for (let index = 0; index < clamped; index += 1) {
    const left = a + index * width
    const right = left + width
    const sample = method === 'left' ? left : method === 'right' ? right : left + width / 2
    const value = evaluateMathFunction(fn, sample)
    if (Number.isNaN(value)) return result('undefined', null, 'The function is not defined at a sample point.')
    if (!Number.isFinite(value)) return result('divergent', null, 'The function is unbounded at a sample point.')
    sum += value * width
  }
  if (!Number.isFinite(sum)) return result('unresolved', null, 'The sum overflowed.')
  return result('ordinary', sum)
}

export interface AreaBetweenResult {
  status: IntegralStatus
  area: number | null
  signed: number | null
  crossings: number
  evaluations: number
  note?: string
}

export function areaBetween(first: MathFunction, second: MathFunction, a: number, b: number): AreaBetweenResult {
  const difference = differenceOf(first, second)
  if (difference.restriction && !(Math.min(b, difference.restriction.max) > Math.max(a, difference.restriction.min))) {
    return {
      status: 'undefined', area: null, signed: null, crossings: 0, evaluations: 0,
      note: 'The curves have no shared interval.',
    }
  }
  const points = intersections(first, second, a, b).points
  const area = integrate(absoluteOf(difference), a, b)
  const signed = integrate(difference, a, b)
  return {
    status: area.status,
    area: area.status === 'ordinary' ? area.geometric ?? area.signed : null,
    signed: signed.status === 'ordinary' ? signed.signed : null,
    crossings: points.length,
    evaluations: area.evaluations + signed.evaluations,
    ...(area.note ? { note: area.note } : {}),
  }
}

/** Six significant decimals, plus an exponent only when it is genuinely large. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) < 1e-9) return '0'
  const magnitude = Math.abs(value)
  if (magnitude >= 1e6 || magnitude < 1e-4) return value.toExponential(6).replace('e+', 'e')
  return String(Number(value.toPrecision(6)))
}
