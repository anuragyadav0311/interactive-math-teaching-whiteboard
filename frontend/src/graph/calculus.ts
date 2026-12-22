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
import { constantOnBox, LINE_DIRECTIONS, localSlopeWitness } from './directionalSlope.ts'
import { parseScalarCurve } from './orientation.ts'
import { inspectInterval, harmonicSpan, type Range } from './interval.ts'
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
  // A direct caller can bind the same parameter name differently on the two
  // curves. Freeze just those colliding names before composing their ASTs.
  const conflicts = new Set(Object.keys(a.bindings).filter(k =>
    k in b.bindings && !Object.is(a.bindings[k],b.bindings[k])))
  const bind = (node: Node, values: Readonly<Record<string,number>>): Node => {
    if (node.t === 'param' && conflicts.has(node.name)) return {t:'num',v:values[node.name]!}
    if (node.t === 'bin') return {...node,a:bind(node.a,values),b:bind(node.b,values)}
    if (node.t === 'call' || node.t === 'neg') return {...node,a:bind(node.a,values)}
    return node
  }
  return {
    ast: {t:'bin',op:'-',a:conflicts.size?bind(a.ast,a.bindings):a.ast,b:conflicts.size?bind(b.ast,b.bindings):b.ast},
    bindings: {...b.bindings,...a.bindings}, restriction: overlap(a.restriction,b.restriction),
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
    if (this.exhausted) return false
    this.used += 1
    return true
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
    if (!budget.spend()) { unresolved = true; return }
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
      // If an actual endpoint evaluates to infinity, report that measured
      // location rather than the centre of the final uncertainty cell.
      else classify(!Number.isNaN(atLo) && !Number.isFinite(atLo) ? lo :
        !Number.isNaN(atHi) && !Number.isFinite(atHi) ? hi : middle)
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
  inspect?: (lo: number, hi: number) => { range: Range | null; phase: number },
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
    const half = (x1 - x0) / 2
    let inspected: ReturnType<NonNullable<typeof inspect>> | undefined
    const coverage = (lo: number, hi: number) => {
      const roundoff = 32 * Number.EPSILON * half * Math.max(Math.abs(lo),Math.abs(hi))
      if (!inspect) return true
      if (!inspected) {
        if (!budget.spend()) return false
        inspected = inspect(x0,x1)
      }
      const { range, phase } = inspected
      if (!range || !range.every(Number.isFinite) || phase > Math.PI) return false
      // Even two quadratures can both miss a narrow off-grid feature.
      // Subdivide if the range permits a sizeable excursion scarcely sampled.
      const extent = Math.max(0,hi-range[0],range[1]-lo)
      return extent <= 16*(hi-lo) || extent*half <= Math.max(epsilon,roundoff)
    }
    const corrected = refined + (refined-estimate)/15
    let low=Math.min(y0,ym,y1,ylm,yrm), high=Math.max(y0,ym,y1,ylm,yrm)
    if (Math.abs(refined-estimate) <= 15*epsilon) {
      const offset=half*Math.sqrt(3/5)
      const g0=evaluateF(middle-offset),g1=evaluateF(middle+offset)
      if (!Number.isFinite(g0)||!Number.isFinite(g1)) return null
      const gauss=half*((5/9)*(g0+g1)+(8/9)*ym)
      low=Math.min(low,g0,g1);high=Math.max(high,g0,g1)
      const tolerance=Math.max(epsilon,32*Number.EPSILON*half*Math.max(Math.abs(low),Math.abs(high)))
      if (Math.abs(gauss-corrected)<=tolerance && coverage(low,high)) return corrected
    }
    if (inspect && depth>0 && !budget.exhausted && coverage(low,high)) {
      // If Simpson cannot certify a smooth panel cheaply, compare independent
      // five- and eight-point Gauss–Legendre rules. They share no nodes. The
      // same phase/coverage/absolute-area safeguards and budget still apply.
      const pair = (u: number) => {
        const l=evaluateF(middle-half*u), r=evaluateF(middle+half*u)
        low=Math.min(low,l,r);high=Math.max(high,l,r)
        return l+r
      }
      const g5=half*((128/225)*ym+.4786286704993665*pair(.5384693101056831)
        +.2369268850561891*pair(.9061798459386640))
      const g8=half*(.3626837833783620*pair(.1834346424956498)+.3137066458778873*pair(.5255324099163290)
        +.2223810344533745*pair(.7966664774136267)+.1012285362903763*pair(.9602898564975363))
      if (!Number.isFinite(g5)||!Number.isFinite(g8))return null
      const tolerance=Math.max(epsilon,32*Number.EPSILON*half*Math.max(Math.abs(low),Math.abs(high)))
      if(Math.abs(g5-g8)<=tolerance && coverage(low,high))return g8
    }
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

export function integrate(fn: MathFunction, a: number, b: number, budget = new Budget()): IntegralResult {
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
    const forward = integrate(fn, b, a, budget)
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

  // Every accepted panel requires phase span ≤ π. An affine harmonic's span
  // is known from its AST: if even the minimum number of panels cannot fit in
  // the remaining budget, decline now rather than freezing all 12 card tools.
  const phaseTooWide = (node: Node): boolean => {
    if (node.t === 'call') {
      const span = harmonicSpan(node, a, b, fn.bindings)
      return (span !== null && Math.ceil(span / Math.PI) * 3 > budget.limit-budget.used) ||
        phaseTooWide(node.a)
    }
    if (node.t === 'neg') return phaseTooWide(node.a)
    if (node.t === 'bin') return phaseTooWide(node.a) || phaseTooWide(node.b)
    return false
  }
  if (!budget.spend() || phaseTooWide(fn.ast))
    return empty('unresolved','The oscillations exceed this query’s resolution budget.',budget.used)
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
    const resolved = (curve: MathFunction): number | null => {
      const f = (x: number) => evaluateMathFunction(curve, x)
      const inspect = (lo: number, hi: number) => {
        const bounds = inspectInterval(curve.ast, lo, hi, curve.bindings)
        return { range: bounds.enclosure, phase: bounds.phaseSpan }
      }
      const direct = integrateSmoothly(f, cell.a, cell.b, tolerance, budget, 40, inspect)
      if (direct !== null || budget.exhausted) return direct
      if (!budget.spend() || !budget.spend() || ![f(cell.a), f(cell.b)].every(Number.isFinite)) return null
      // A finite endpoint can still have an infinite derivative (sqrt is
      // ordinary). A cosine change of variable has zero slope at both ends
      // and smooths it without guessing a value for an undefined endpoint.
      const width = cell.b - cell.a
      const x = (t: number) => t === 1 ? cell.b : cell.a + width * Math.sin(Math.PI * t / 2) ** 2
      const jac = (t: number) => t === 0 || t === 1 ? 0 : width * Math.PI / 2 * Math.sin(Math.PI * t)
      return integrateSmoothly(t => t === 0 || t === 1 ? 0 : f(x(t)) * jac(t),
        0, 1, tolerance * width, budget, 40, (lo, hi) => {
          const box = inspect(x(lo), x(hi))
          if (!box.range) return box
          const minJ = Math.min(jac(lo), jac(hi))
          const maxJ = lo <= .5 && hi >= .5 ? width * Math.PI / 2 : Math.max(jac(lo), jac(hi))
          const products = box.range.flatMap(z => [z * minJ, z * maxJ])
          return { range: [Math.min(...products), Math.max(...products)], phase: box.phase }
        })
    }
    const signedPart = resolved(fn)
    if (!budget.spend()) return empty('unresolved', 'The integration budget was exhausted.', budget.used)
    const enclosure = inspectInterval(fn.ast, cell.a, cell.b, fn.bindings).enclosure
    const geometricPart = signedPart === null ? null :
      enclosure && enclosure[0] >= 0 ? Math.abs(signedPart) :
      enclosure && enclosure[1] <= 0 ? Math.abs(signedPart) : resolved(absoluteOf(fn))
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
  completeness: 'unproven'
  evaluations: number
  unresolved: boolean
}
type InspectRoot = (lo: number, hi: number) => { possible: boolean; continuous: boolean }
const hasZero = (box: Range | null) => !!box && box[0] <= 0 && box[1] >= 0
const rootUlp = (x: number) => 4 * Number.EPSILON * Math.max(1,Math.abs(x))

/** A finite search is not a root-count proof. Accept only continuous sign
 * brackets or isolated contacts with independent local variation/enclosure.
 * Never promote a merely small residual to an intersection. */
function findRootsOf(
  evaluateAt: (x: number) => number, inspect: InspectRoot, a: number, b: number, budget: Budget,
): RootResult {
  const hits: {root: Root; error: number}[] = []
  let unresolved = false
  const value = (x: number) => budget.spend() ? evaluateAt(x) : NaN
  const box = (lo: number, hi: number) => budget.spend()
    ? inspect(lo,hi) : { possible: true, continuous: false }
  const accept = (x: number, residual: number, kind: Root['kind'], error: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(residual)) return
    error = Math.max(error,rootUlp(x))
    const existing = hits.find(h => Math.abs(h.root.x-x) <= error+h.error)
    if (!existing) hits.push({root:{x,residual,kind},error})
    else if (error < existing.error || (error === existing.error && residual < existing.root.residual)) {
      existing.root={x,residual,kind};existing.error=error
    }
  }
  const crossing = (lo: number, hi: number, fl: number, fh: number) => {
    if (!Number.isFinite(fl) || !Number.isFinite(fh) || fl===0 || fh===0 || (fl<0)===(fh<0)) return
    const certified = box(lo,hi)
    if (!certified.continuous || !certified.possible) { unresolved = true; return }
    for (let i=0;i<90;i++) {
      const mid=lo+(hi-lo)/2
      if (hi-lo <= rootUlp(mid) || mid===lo || mid===hi) {
        const x=Math.abs(fl)<Math.abs(fh)?lo:hi
        accept(x,Math.min(Math.abs(fl),Math.abs(fh)),'crossing',hi-lo);return
      }
      const fm=value(mid)
      if(!Number.isFinite(fm)){unresolved=true;return}
      if(fm===0){accept(mid,0,'crossing',rootUlp(mid));return}
      if ((fm<0)===(fl<0)){lo=mid;fl=fm}else{hi=mid;fh=fm}
    }
    unresolved=true
  }
  const extremum = (left: number, centre: number, right: number, vl: number, vc: number, vr: number) => {
    const minimum = vc < vl && vc <= vr, maximum = vc > vl && vc >= vr
    if ((!minimum && !maximum) || vl===0 || vr===0 || (vl<0)!==(vr<0) || vc===0) return
    const enclosure=box(left,right)
    if(!enclosure.possible || !enclosure.continuous)return
    let lo=left,hi=right
    const ratio=(Math.sqrt(5)-1)/2, sign=minimum?1:-1
    let best=centre, vb=vc
    for (let i=0;i<80 && hi-lo>rootUlp(best);i++) {
      const x=hi-ratio*(hi-lo),y=lo+ratio*(hi-lo),vx=value(x),vy=value(y)
      if(!Number.isFinite(vx)||!Number.isFinite(vy)){unresolved=true;return}
      if(sign*vx<sign*vb){best=x;vb=vx}
      if(sign*vy<sign*vb){best=y;vb=vy}
      if(sign*vx <= sign*vy)hi=y;else lo=x
    }
    if ((vb<0)!==(vl<0) && vb!==0){
      crossing(left,best,vl,vb);crossing(best,right,vb,vr);return
    }
    // A residual near zero is insufficient. At the refined position the
    // enclosure must still contain zero, and both sides must be distinguishable.
    const err=Math.max(rootUlp(best),hi-lo)
    const local=box(Math.max(left,best-err),Math.min(right,best+err))
    if(!local.possible)return
    const variation=Math.min(Math.abs(vl-vb),Math.abs(vr-vb))
    if(local.continuous && variation>0 && Math.abs(vb)<=32*Number.EPSILON*variation)
      accept(best,Math.abs(vb),'touching',err)
    else unresolved=true
  }
  const cells=CALCULUS_LIMITS.rootCells, step=(b-a)/cells
  const sample:{x:number;v:number}[]=[]
  if (step>0 && Number.isFinite(step)){
    for(let i=0;i<=cells&&!budget.exhausted;i++){const x=i===cells?b:a+i*step;sample.push({x,v:value(x)})}
    for(let i=0;i<sample.length&&!budget.exhausted;i++){
      const p=sample[i]!, prev=sample[i-1], next=sample[i+1]
      if(!Number.isFinite(p.v))continue
      if (p.v===0){
        const peers=[prev,next].filter((v):v is {x:number;v:number}=>!!v)
        // A plateau of exact floating zeros is not evidence of isolated points.
        if(!peers.length||peers.some(q=>q.v===0)){unresolved=true;continue}
        if(peers.some(q=>!Number.isFinite(q.v)))continue
        const local=box(Math.max(a,p.x-rootUlp(p.x)),Math.min(b,p.x+rootUlp(p.x)))
        if(local.possible&&local.continuous)accept(p.x,0,prev&&next&&(prev.v<0)!==(next.v<0)?'crossing':'touching',rootUlp(p.x))
        else unresolved=true
      }
      if(next)crossing(p.x,next.x,p.v,next.v)
      if(prev && next && [prev.v,next.v].every(Number.isFinite))extremum(prev.x,p.x,next.x,prev.v,p.v,next.v)
    }
  }
  return {roots:hits.map(v=>v.root).sort((l,r)=>l.x-r.x),completeness:'unproven',evaluations:budget.used,unresolved:unresolved||budget.exhausted}
}
function rootInspection(fn: MathFunction,lo:number,hi:number) {
  const b=inspectInterval(fn.ast,lo,hi,fn.bindings)
  return {possible:hasZero(b.enclosure),continuous:!!b.enclosure&&!b.boundary&&!b.numeric&&b.enclosure.every(Number.isFinite)}
}
export function findRoots(fn:MathFunction,a:number,b:number,budget=new Budget()):RootResult{
  return findRootsOf(x=>evaluateMathFunction(fn,x),(lo,hi)=>rootInspection(fn,lo,hi),
    Math.max(a,fn.restriction?.min??a),Math.min(b,fn.restriction?.max??b),budget)
}
export interface IntersectionResult {
  points: {x:number;y:number}[]
  completeness:'unproven'
  evaluations:number
  unresolved:boolean
  overlap?:GraphInterval
}
const emptyIntersection=(budget:Budget,unresolved=false):IntersectionResult=>({points:[],completeness:'unproven',evaluations:budget.used,unresolved})
function sameExpression(a:MathFunction,b:MathFunction):boolean{
  return JSON.stringify(a.ast)===JSON.stringify(b.ast) &&
    Object.keys({...a.bindings,...b.bindings}).every(k=>Object.is(a.bindings[k],b.bindings[k]))
}
export function intersections(first:MathFunction,second:MathFunction,a:number,b:number,budget=new Budget()):IntersectionResult{
  const lo=Math.max(a,first.restriction?.min??a,second.restriction?.min??a)
  const hi=Math.min(b,first.restriction?.max??b,second.restriction?.max??b)
  if (hi===lo && Number.isFinite(lo) && budget.spend() && budget.spend()) {
    const y=evaluateMathFunction(first,lo), other=evaluateMathFunction(second,lo)
    return {...emptyIntersection(budget), points:Number.isFinite(y) && y===other ? [{x:lo,y}] : []}
  }
  if (!(hi>lo))return emptyIntersection(budget)
  if(sameExpression(first,second)) {
    if(!budget.spend())return emptyIntersection(budget,true)
    const defined=rootInspection(first,lo,hi).continuous
    return {...emptyIntersection(budget,!defined),...(defined?{overlap:{min:lo,max:hi}}:{})}
  }
  const d=differenceOf(first,second), found=findRoots(d,lo,hi,budget)
  const points=found.roots.flatMap(({x})=>{const y=budget.spend()?evaluateMathFunction(first,x):NaN;return Number.isFinite(y)?[{x,y}]:[]})
  return {points,completeness:'unproven',evaluations:budget.used,unresolved:found.unresolved||budget.exhausted}
}

/** Opposite orientations use g(f(t))-t, with each curve's own restrictions
 * and interval evidence for the whole composition, not just point residuals. */
export function mixedIntersections(first:MathFunction,second:MathFunction,a:number,b:number,budget=new Budget()):IntersectionResult{
  const start=Math.max(a,first.restriction?.min??a),end=Math.min(b,first.restriction?.max??b)
  const atOnlyPoint = (x: number) => {
    if (!Number.isFinite(x) || !budget.spend() || !budget.spend()) return emptyIntersection(budget,true)
    const y = evaluateMathFunction(first,x)
    const other = Number.isFinite(y) ? evaluateMathFunction(second,y) : NaN
    return {...emptyIntersection(budget), points: other === x ? [{x,y}] : []}
  }
  if (end === start) return atOnlyPoint(start)
  if (!(end > start)) return emptyIntersection(budget)
  if(first.ast.t==='var' && second.ast.t==='var'){
    const lo=Math.max(start,second.restriction?.min??start),hi=Math.min(end,second.restriction?.max??end)
    if (hi === lo) return atOnlyPoint(lo)
    return {...emptyIntersection(budget),...(hi>lo?{overlap:{min:lo,max:hi}}:{})}
  }
  const inspect=(lo:number,hi:number)=>{
    const outer=inspectInterval(first.ast,lo,hi,first.bindings), r=outer.enclosure
    if(!r||outer.boundary||outer.numeric||!r.every(Number.isFinite)||
       (second.restriction&&(r[0]<second.restriction.min||r[1]>second.restriction.max))||!budget.spend())return {possible:true,continuous:false}
    const inner=inspectInterval(second.ast,r[0],r[1],second.bindings),s=inner.enclosure
    return {possible:!!s&&s[0]<=hi&&s[1]>=lo,continuous:!!s&&!inner.boundary&&!inner.numeric&&s.every(Number.isFinite)}
  }
  const found=findRootsOf(t=>{const v=evaluateMathFunction(first,t)
    return Number.isFinite(v)&&budget.spend()?evaluateMathFunction(second,v)-t:NaN},inspect,start,end,budget)
  const points=found.roots.flatMap(({x})=>{const y=budget.spend()?evaluateMathFunction(first,x):NaN;return Number.isFinite(y)?[{x,y}]:[]})
  return {points,completeness:'unproven',evaluations:budget.used,unresolved:found.unresolved||budget.exhausted}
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

/** A derivative is an ordinary two-sided derivative of the original curve, not
 * just a finite value of a separately simplified expression. */
function derivativeWith(fn: MathFunction, x: number, symbolic: Node | null): DerivativeResult {
  const unavailable = (status: DerivativeStatus, note: string): DerivativeResult =>
    ({status, slope: null, method:'numeric', note})
  const centre = evaluateMathFunction(fn,x)
  if (!Number.isFinite(x) || !Number.isFinite(centre))
    return unavailable('undefined','The curve is not defined at this point.')
  let radius = Math.max(.001, 512 * Number.EPSILON * Math.abs(x))
  if (fn.restriction) {
    const margin = Math.min(x - fn.restriction.min, fn.restriction.max - x)
    if (!(margin > 0)) return unavailable('unresolved','A two-sided derivative is not defined at this endpoint.')
    radius = Math.min(radius,margin / 2)
  }
  const candidate = symbolic ? evaluate(symbolic,x,fn.bindings) : NaN
  const witness = localSlopeWitness({
    centre, radius, directions: LINE_DIRECTIONS, exhausted: () => false,
    exactSlope: Number.isFinite(candidate) ? candidate : undefined,
    establishedFlat: h => constantOnBox(fn.ast,{x:[x-h,x+h]},fn.bindings),
    admissible(h) {
      if (x-h===x || x+h===x) return false
      const range = inspectInterval(fn.ast,x-h,x+h,fn.bindings)
      return !!range.enclosure && !range.boundary && !range.numeric && range.phaseSpan <= Math.PI
    },
    sample: (_,offset) => evaluateMathFunction(fn,x+offset),
  })
  if (witness.status === 'settled') return Number.isFinite(candidate)
    ? {status:'exact', slope:candidate, method:'symbolic'}
    : {status:'numeric', slope:witness.slopes[0]!, method:'numeric'}
  if (witness.status === 'corner')
    return unavailable('none','The one-sided slopes remain distinct across multiple local scales; no ordinary derivative is supported.')
  return unavailable('unresolved','A two-sided slope did not settle. This may be a boundary, vertical tangent, or insufficient numerical resolution.')
}
export function derivativeAt(fn: MathFunction, x: number): DerivativeResult {
  return derivativeWith(fn,x,differentiateAst(fn.ast))
}

/** A derivative curve uses the same original-domain and two-sided gate as the
 * point marker. Compile the symbolic candidate only once per drawn curve. */
export function derivativeFunction(fn: MathFunction): { value: (x: number) => number; method: 'symbolic' | 'numeric' } {
  const symbolic = differentiateAst(fn.ast)
  return {method:symbolic?'symbolic':'numeric', value:x => derivativeWith(fn,x,symbolic).slope ?? NaN}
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
  const budget = new Budget()
  const integral = integrate(fn, a, b, budget)
  const result = (status: IntegralStatus, sum: number | null, note?: string): RiemannResult => ({
    status, sum, count: clamped, method, width: (b - a) / clamped,
    integral: integral.status === 'ordinary' ? integral.signed : null,
    evaluations: budget.used,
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
    if (!budget.spend()) return result('unresolved', null, 'The work limit was reached.')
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
  const budget = new Budget()
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return { status: 'undefined', signed: null, area: null, crossings: 0, evaluations: 0, note: 'Bounds must be finite.' }
  }
  const low = Math.min(a,b), high = Math.max(a,b)
  if ([first, second].some(f => f.restriction && (low < f.restriction.min || high > f.restriction.max))) {
    return { status: 'undefined', signed: null, area: null, crossings: 0, evaluations: 0,
      note: 'The whole interval must be shared by both curves.' }
  }
  if (sameExpression(first,second) && budget.spend() && rootInspection(first,low,high).continuous) {
    return {status:'ordinary',area:0,signed:0,crossings:0,evaluations:budget.used,note:'The curves coincide on this interval.'}
  }
  const difference = differenceOf(first, second)
  // One quadrature already computes both signed and geometric measures. Root
  // search is supplementary; it cannot spend a second full query budget.
  const integral = integrate(difference, a, b, budget)
  const crossings = integral.status === 'ordinary' && !budget.exhausted
    ? intersections(first, second, low, high, budget).points.length : 0
  return { status: integral.status, area: integral.geometric, signed: integral.signed,
    crossings, evaluations: budget.used, ...(integral.note ? { note: integral.note } : {}) }

}

/** Six significant decimals, plus an exponent only when it is genuinely large. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const magnitude = Math.abs(value)
  if (magnitude >= 1e6 || magnitude < 1e-4) return value.toExponential(6).replace('e+', 'e')
  return String(Number(value.toPrecision(6)))
}
