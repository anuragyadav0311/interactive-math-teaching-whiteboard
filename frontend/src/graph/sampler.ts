/** Bounded, viewport-driven sampling. Rendering and Fit share the same data-space runs. */
import { evaluate, type Node } from './expr.ts'
import { independentVariable, parseScalarCurve, transposeView } from './orientation.ts'
import { harmonicSpan, inspectInterval } from './interval.ts'
import { GRAPH_LIMITS, SAMPLING } from './limits.ts'
import type { GraphCurve, GraphDefinition, GraphInterval, GraphView, IndependentVariable } from '../types/graph.ts'

export interface Point {
  x: number
  y: number
}

/** One contiguous run of finite, resolved geometry before viewport clipping. */
export interface SampleRun {
  points: Point[]
}

export type SamplingIssue = 'undefined' | 'resolution' | 'numeric'

export interface SampledCurve {
  curveId: string
  independentVariable?: IndependentVariable
  runs: SampleRun[]
  /** Actual point evaluations, including offscreen and non-finite samples. */
  samples: number
  /** Intervals and invalid samples omitted before clipping. */
  dropped: number
  issues?: SamplingIssue[]
  /** The explicit independent-variable restriction excludes the entire window. */
  outside?: boolean
  error?: string
}

export interface SampledGraph {
  curves: SampledCurve[]
  sampleCount: number
  emptyCurveIds: string[]
  truncated: boolean
  elapsedMs: number
}

const MAX_DEPTH = 16
const PHASE_STEP = Math.PI

function baseSamples(width: number): number {
  return Math.min(1500, Math.max(SAMPLING.minSamples, Math.round(width * SAMPLING.samplesPerUnit)))
}

function sampleScalarCurve(
  curve: GraphCurve,
  ast: Node,
  bindings: Readonly<Record<string, number>>,
  domain: GraphInterval,
  view: GraphView,
  target: number,
  budget: number = SAMPLING.maxSamples,
  height = 350,
  widthUnits = target / SAMPLING.samplesPerUnit,
): SampledCurve {
  const xMin = Math.max(domain.min, curve.restriction?.min ?? domain.min)
  const xMax = Math.min(domain.max, curve.restriction?.max ?? domain.max)
  const runs: SampleRun[] = []
  const issues = new Set<SamplingIssue>()
  const values = new Map<number, Point>()
  let dropped = 0
  let visits = 0
  let current: Point[] = []
  let truncated = false

  const result = () => ({
    curveId: curve.id, runs, samples: values.size, dropped, issues: [...issues],
  })
  if (!(xMax > xMin)) return { ...result(), outside: true }

  const split = () => {
    dropped += 1
    current = []
  }
  const point = (x: number): Point | undefined => {
    const cached = values.get(x)
    if (cached) return cached
    if (values.size >= budget) {
      truncated = true
      issues.add('resolution')
      return undefined
    }
    const sample = { x, y: evaluate(ast, x, bindings) }
    values.set(x, sample)
    return sample
  }

  const append = (points: Point[]) => {
    const first = points[0]
    if (current.at(-1)?.x === first.x) {
      current.push(...points.slice(1))
    } else {
      current = points
      runs.push({ points: current })
    }
  }

  const yPerPixel = (view.yMax - view.yMin) / Math.max(1, height)
  const harmonic = harmonicSpan(ast, xMin, xMax, bindings)
  if (harmonic !== null && harmonic > 32 * Math.PI) {
    // |d² sin/dθ²| and |d² cos/dθ²| are at most 1, so the chord error
    // is bounded by Δθ²/8. Plan the grid before sampling to avoid spending
    // the entire budget refining the left edge of a dense periodic plot.
    const phaseStep = Math.min(Math.PI / 4, Math.sqrt(8 * yPerPixel * 0.65))
    const segments = Math.ceil(harmonic / phaseStep)
    const count = Math.min(segments, budget - 1)
    const covered = count / segments
    const start = xMin + (xMax - xMin) * ((1 - covered) / 2)
    const span = (xMax - xMin) * covered
    if (count < segments) issues.add('resolution')
    const points: Point[] = []
    for (let i = 0; i <= count; i += 1) {
      const next = point(i === count && covered === 1 ? xMax : start + (span * i) / count)
      if (next && Number.isFinite(next.y) && points.at(-1)?.x !== next.x) points.push(next)
      else {
        issues.add('numeric')
        if (points.length > 1) runs.push({ points: points.splice(0) })
        else points.length = 0
      }
    }
    if (points.length > 1) runs.push({ points })
    return result()
  }

  // Leave work for refinement even at maximum width. Two non-midpoint probes
  // and both endpoints seed each span. The AST phase limit adds a separate
  // aliasing check even when all four probes happen to agree.
  const phase = inspectInterval(ast, xMin, xMax, bindings).phaseSpan
  const desiredSeeds = Math.max(Math.ceil(target / 3), Math.ceil(phase / PHASE_STEP))
  const seeds = Math.max(1, Math.min(desiredSeeds, Math.floor((budget * 0.78 - 1) / 3)))
  const xPerPixel = (domain.max - domain.min) / Math.max(1, widthUnits)

  function visit(left: number, right: number, depth: number): void {
    if (truncated || left >= right) return
    visits += 1
    if (visits > 2 * budget) {
      issues.add('resolution')
      truncated = true
      return
    }
    const { enclosure, boundary, phaseSpan, numeric } = inspectInterval(ast, left, right, bindings)
    if (!enclosure) {
      issues.add('undefined')
      split()
      return
    }

    const middle = left + (right - left) / 2
    const canSplit = depth < MAX_DEPTH && middle > left && middle < right
    if (boundary || numeric) {
      if (canSplit && !numeric) {
        visit(left, middle, depth + 1)
        visit(middle, right, depth + 1)
      } else {
        issues.add(numeric ? 'numeric' : 'undefined')
        split()
      }
      return
    }

    const width = right - left
    const a = point(left)
    const b = point(right)
    if (!a || !b) return

    // A continuous enclosure strictly outside the viewport cannot draw visible
    // segments. Keep the endpoints for Fit and skip the interior evaluations.
    const outside = enclosure[0] > view.yMax || enclosure[1] < view.yMin
    const endpointsFinite = Number.isFinite(a.y) && Number.isFinite(b.y)
    if (outside && endpointsFinite && phaseSpan <= PHASE_STEP) {
      append([a, b])
      return
    }
    const lo = point(left + width * 0.3125)
    const hi = point(left + width * 0.6875)
    if (!lo || !hi) return

    const checks = [a, lo, hi, b]
    const finite = checks.every(({ y }) => Number.isFinite(y))
    if (!finite && !checks.some(({ y }) => Number.isFinite(y))) {
      issues.add('numeric')
      split()
      return
    }
    const participates = enclosure[1] >= view.yMin && enclosure[0] <= view.yMax
    const missedView = participates && (
      checks.every(({ y }) => y > view.yMax) ||
      checks.every(({ y }) => y < view.yMin)
    )
    const error = Math.max(
      Math.abs(lo.y - (a.y * 0.6875 + b.y * 0.3125)),
      Math.abs(hi.y - (a.y * 0.3125 + b.y * 0.6875)),
    )
    // Orthogonal screen error matters for a steep but continuous line. Only
    // grant the slope allowance when the enclosure fits between its endpoints.
    const enclosedByEndpoints =
      enclosure[0] >= Math.min(a.y, b.y) && enclosure[1] <= Math.max(a.y, b.y)
    const screenSlope = enclosedByEndpoints ? ((b.y - a.y) / yPerPixel) / (width / xPerPixel) : 0
    const tolerance = yPerPixel * 0.65 * Math.hypot(1, screenSlope)
    if (finite && phaseSpan <= PHASE_STEP && !missedView && error <= tolerance) {
      append(checks)
      return
    }
    if (canSplit) {
      visit(left, middle, depth + 1)
      visit(middle, right, depth + 1)
    } else {
      if (!finite) issues.add('numeric')
      // At the viewport's edge a dependency enclosure can slightly overestimate
      // coverage. No sampled segment needs to be emitted from such a span.
      else if (!missedView) issues.add('resolution')
      split()
    }
  }

  let left = xMin
  for (let index = 1; index <= seeds && !truncated; index += 1) {
    const right = index === seeds ? xMax : xMin + ((xMax - xMin) * index) / seeds
    visit(left, right, 0)
    left = right
  }
  return result()
}

/** Reuse the scalar sampler in independent/dependent axes, then emit actual Cartesian points. */
export function sampleCurve(
  curve: GraphCurve, ast: Node, bindings: Readonly<Record<string, number>>,
  domain: GraphInterval, view: GraphView, target: number,
  budget: number = SAMPLING.maxSamples, height = 350,
  widthUnits = target / SAMPLING.samplesPerUnit,
): SampledCurve {
  if (independentVariable(curve) === 'x') return sampleScalarCurve(curve, ast, bindings, domain, view, target, budget, height, widthUnits)
  const result = sampleScalarCurve(curve, ast, bindings, domain, transposeView(view), target, budget, widthUnits, height)
  return { ...result, independentVariable: 'y', runs: result.runs.map(run => ({ points: run.points.map(point => ({ x: point.y, y: point.x })) })) }
}

const FALLBACK_INTERVAL: GraphInterval = { min: -10, max: 10 }

/** Sample the visible x range. The authoring interval is a fallback and the Fit range. */
export function samplingInterval(
  declared: GraphInterval,
  view: Pick<GraphView, 'xMin' | 'xMax'>,
  limit: number = GRAPH_LIMITS.maxAbsDomain,
): GraphInterval {
  const bound = (value: number) => Math.max(-limit, Math.min(limit, value))

  const min = bound(view.xMin)
  const max = bound(view.xMax)
  if (Number.isFinite(min) && Number.isFinite(max) && max > min) return { min, max }

  const declaredMin = bound(declared.min)
  const declaredMax = bound(declared.max)
  if (Number.isFinite(declaredMin) && Number.isFinite(declaredMax) && declaredMax > declaredMin) {
    return { min: declaredMin, max: declaredMax }
  }
  return { ...FALLBACK_INTERVAL }
}

/** Work is synchronous and bounded by both AST limits and the per-card budget. */
export function sampleGraph(
  spec: { definition: GraphDefinition; view: GraphView },
  width: number,
  height?: number,
): SampledGraph {
  const started = performance.now()
  const bindings = Object.fromEntries(spec.definition.parameters.map(({ name, value }) => [name, value]))
  const visible = spec.definition.curves.filter((curve) => curve.visible)
  const share = Math.min(SAMPLING.maxSamples, Math.floor(SAMPLING.maxTotalSamples / visible.length))
  const parameterNames = Object.keys(bindings)
  const curves = visible.map((curve): SampledCurve => {
    let ast: Node
    try {
      ast = parseScalarCurve(curve.expression, parameterNames, independentVariable(curve))
    } catch (error) {
      return {
        curveId: curve.id,
        runs: [],
        samples: 0,
        dropped: 0,
        error: error instanceof Error ? error.message : 'Invalid expression.',
      }
    }
    const vertical = independentVariable(curve) === 'y'
    const interval = samplingInterval(spec.definition.domain, vertical ? transposeView(spec.view) : spec.view, vertical ? GRAPH_LIMITS.maxAbsYView : GRAPH_LIMITS.maxAbsDomain)
    return sampleCurve(curve, ast, bindings, interval, spec.view, baseSamples(vertical ? height ?? 350 : width), share, height, width)
  })

  return {
    curves,
    sampleCount: curves.reduce((total, curve) => total + curve.samples, 0),
    emptyCurveIds: curves.filter((curve) => !curve.error && !curve.runs.length).map((curve) => curve.curveId),
    truncated: curves.some((curve) => curve.issues?.includes('resolution')),
    elapsedMs: performance.now() - started,
  }
}
