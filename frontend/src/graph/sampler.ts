/**
 * Sampling — the client half of the M7.1 contract, and the reason the renderer
 * receives polylines rather than expressions.
 *
 * Two rules decide where a curve breaks, and both matter pedagogically:
 *
 * 1. **Magnitude cut.** A sample is dropped when it is non-finite or absurdly
 *    far outside the viewport, so a single huge value cannot paint a vertical
 *    line across the plot.
 * 2. **Pole straddle.** Two adjacent samples on opposite sides of the axis, both
 *    well outside the viewport, with a jump wider than half the visible height,
 *    are a pole — not a steep function. Without this, `1/x` and `tan(x)` are
 *    drawn straight through their asymptotes, because `x = 0` is never sampled
 *    exactly and the neighbouring values are small enough to pass the cut.
 */

import { evaluate, parseExpression, type Node } from './expr.ts'
import { SAMPLING } from './limits.ts'
import type { GraphCurve, GraphDefinition, GraphView } from '../types/graph.ts'

export interface Point {
  x: number
  y: number
}

/** One contiguous drawable run. A gap between runs is a discontinuity. */
export interface SampleRun {
  points: Point[]
}

export interface SampledCurve {
  curveId: string
  runs: SampleRun[]
  samples: number
  dropped: number
  /** Set when the expression could not be parsed; the curve draws nothing. */
  error?: string
}

export interface SampledGraph {
  curves: SampledCurve[]
  sampleCount: number
  /** Curves that produced no drawable point at all. */
  emptyCurveIds: string[]
  truncated: boolean
  elapsedMs: number
}

function magnitudeCut(view: GraphView): number {
  const span = Math.abs(view.yMax - view.yMin)
  return Math.max(1e3, Math.min(1e6, 1e3 * span))
}

function straddlesPole(previous: number, current: number, view: GraphView): boolean {
  const span = Math.abs(view.yMax - view.yMin)
  const jump = Math.abs(current - previous)
  return (
    Math.sign(previous) !== Math.sign(current) &&
    jump > 0.5 * span &&
    Math.min(Math.abs(previous), Math.abs(current)) > 0.25 * span
  )
}

function sampleCountFor(widthUnits: number, curveCount: number): number {
  const perCurve = Math.round(widthUnits * SAMPLING.samplesPerUnit)
  const bounded = Math.min(SAMPLING.maxSamples, Math.max(SAMPLING.minSamples, perCurve))
  if (curveCount <= 0) return bounded
  // The aggregate cap is the real cost driver: six curves at 2000 samples each
  // is six times the work of one.
  const share = Math.floor(SAMPLING.maxTotalSamples / curveCount)
  return Math.max(SAMPLING.minSamples, Math.min(bounded, share))
}

export function sampleCurve(
  curve: GraphCurve,
  ast: Node,
  bindings: Readonly<Record<string, number>>,
  domain: GraphDefinition['domain'],
  view: GraphView,
  samples: number,
): SampledCurve {
  const step = (domain.max - domain.min) / Math.max(1, samples - 1)
  const cut = magnitudeCut(view)
  const runs: SampleRun[] = []
  let current: Point[] = []
  let dropped = 0
  let previous: number | null = null

  for (let i = 0; i < samples; i += 1) {
    const x = domain.min + i * step
    const y = evaluate(ast, x, bindings)

    if (!Number.isFinite(y) || Math.abs(y) > cut) {
      dropped += 1
      previous = null
      if (current.length > 0) {
        runs.push({ points: current })
        current = []
      }
      continue
    }

    if (previous !== null && straddlesPole(previous, y, view)) {
      dropped += 1
      if (current.length > 0) runs.push({ points: current })
      current = []
    }

    current.push({ x, y })
    previous = y
  }

  if (current.length > 0) runs.push({ points: current })
  return { curveId: curve.id, runs, samples, dropped }
}

/**
 * Sample every visible curve of a graph.
 *
 * `widthUnits` is the card's width in scene units, not pixels: the sample count
 * must not change when the board is zoomed, or panning the canvas would re-sample
 * and the curve would shimmer.
 */
export function sampleGraph(spec: { definition: GraphDefinition; view: GraphView }, widthUnits: number): SampledGraph {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const bindings: Record<string, number> = {}
  for (const parameter of spec.definition.parameters) {
    bindings[parameter.name] = parameter.value
  }

  // Sample across the declared domain *and* whatever the window shows, so a line
  // runs to the edges of the plot instead of stopping at the domain. The domain
  // stays a floor: narrowing it cannot hide part of the curve, widening it does
  // not sample more than the window needs.
  const declared = spec.definition.domain
  const widened = {
    min: Math.min(declared.min, spec.view.xMin),
    max: Math.max(declared.max, spec.view.xMax),
  }
  const domain =
    Number.isFinite(widened.min) && Number.isFinite(widened.max) && widened.max > widened.min
      ? widened
      : declared

  const visible = spec.definition.curves.filter((curve) => curve.visible)
  const samples = sampleCountFor(widthUnits, visible.length)
  const parameterNames = Object.keys(bindings)
  const curves: SampledCurve[] = []
  let sampleCount = 0

  for (const curve of visible) {
    let ast: Node
    try {
      ast = parseExpression(curve.expression, parameterNames).ast
    } catch (error) {
      curves.push({
        curveId: curve.id,
        runs: [],
        samples: 0,
        dropped: 0,
        error: error instanceof Error ? error.message : 'Invalid expression.',
      })
      continue
    }
    const sampled = sampleCurve(curve, ast, bindings, domain, spec.view, samples)
    sampleCount += sampled.samples
    curves.push(sampled)
  }

  const emptyCurveIds = curves
    .filter((curve) => !curve.error && curve.runs.length === 0)
    .map((curve) => curve.curveId)

  const finished = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return {
    curves,
    sampleCount,
    emptyCurveIds,
    truncated: sampleCount > SAMPLING.maxTotalSamples,
    elapsedMs: finished - started,
  }
}
