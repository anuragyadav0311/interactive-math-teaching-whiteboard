import { curveDisplayName } from './orientation.ts'
/**
 * Scene construction: spec + samples → SVG primitives.
 *
 * Deliberately pure and DOM-free. Rendering correctness (does `1/x` break at the
 * axis? do the ticks land on round numbers? does a curve stay inside the plot?)
 * is then testable without a browser, and the React component only maps these
 * primitives to elements.
 */

import { visibleRuns } from './clip.ts'
import { buildConstructionOverlay, type ConstructionOverlay } from './constructions.ts'
import type { SampledGraph } from './sampler.ts'
import type { GraphSpec } from '../types/graph.ts'

export interface LinePrim {
  x1: number
  y1: number
  x2: number
  y2: number
  stroke: string
  width: number
  dash?: string
}

export interface TextPrim {
  x: number
  y: number
  text: string
  anchor: 'start' | 'middle' | 'end'
  size: number
  fill: string
}

export interface PathPrim {
  d: string
  stroke: string
  width: number
  dash?: string
}

/** A filled construction region (shaded area, Riemann rectangle, band). */
export interface RegionPrim {
  d: string
  fill: string
  opacity: number
  stroke?: string
  width?: number
  dash?: string
}

/** A resolved point: an intersection, a tangent's touch point. */
export interface DotPrim {
  cx: number
  cy: number
  r: number
  fill: string
}

export interface LegendEntry {
  label: string
  color: string
  dashed: boolean
}

export interface GraphScene {
  width: number
  height: number
  plot: { x: number; y: number; width: number; height: number }
  grid: LinePrim[]
  axes: LinePrim[]
  ticks: TextPrim[]
  paths: PathPrim[]
  /** Shaded mathematical constructions, drawn under the curves. */
  regions: RegionPrim[]
  /** Resolved construction points (intersections, tangent touch points). */
  dots: DotPrim[]
  /** Construction labels: readouts and coordinate annotations. */
  labels: TextPrim[]
  legend: LegendEntry[]
  /** False when nothing could be drawn, so the card can say why. */
  hasContent: boolean
}

const PADDING = { left: 46, right: 14, top: 14, bottom: 32 }
export interface PlotPalette {
  /** Axis lines and tick marks. */
  axis: string
  /** Background grid. */
  grid: string
  /** Tick labels. */
  label: string
}

/**
 * The PDF export palette. Deliberately fixed: a printed page is always light,
 * whatever theme the room is in, so export keeps its own rendering config.
 */
export const PRINT_PLOT_PALETTE: PlotPalette = {
  axis: '#4b5563',
  grid: '#e5e7eb',
  label: '#4b5563',
}

/** A 1-2-5 step that lands on round numbers for any span. */
export function niceStep(span: number, targetCount: number): number {
  if (!Number.isFinite(span) || span <= 0 || targetCount <= 0) return 1
  const raw = span / targetCount
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)))
  const normalised = raw / magnitude
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10
  return step * magnitude
}

export function formatTick(value: number): string {
  if (Math.abs(value) < 1e-9) return '0'
  const magnitude = Math.abs(value)
  if (magnitude >= 1e5 || magnitude < 1e-4) {
    return value.toExponential(0).replace('e+', 'e')
  }
  // Trailing zeros from floating point steps (0.30000000000000004) must not
  // reach the axis.
  return String(Number(value.toFixed(6)))
}

function dashArray(dash: string | undefined): string | undefined {
  if (dash === 'dashed') return '7 5'
  if (dash === 'dotted') return '1.5 4'
  return undefined
}

/**
 * The plotting rectangle inside a card of this size.
 *
 * Exported because the fit calculation must use the same inner box the renderer
 * uses. Fitting against the outer card size — which is what "fit" did before —
 * leaves the axis margins unaccounted for, so the fitted view is wrong by
 * exactly the padding.
 */
export function plotBoxFor(size: { width: number; height: number }): {
  x: number
  y: number
  width: number
  height: number
} {
  const width = Math.max(1, size.width)
  const height = Math.max(1, size.height)
  return {
    x: PADDING.left,
    y: PADDING.top,
    width: Math.max(1, width - PADDING.left - PADDING.right),
    height: Math.max(1, height - PADDING.top - PADDING.bottom),
  }
}

export function buildScene(
  spec: GraphSpec,
  sampled: SampledGraph,
  size: { width: number; height: number },
  palette: PlotPalette = PRINT_PLOT_PALETTE,
  cachedOverlay?: ConstructionOverlay,
  resultPlacement: 'strip' | 'plot' = cachedOverlay ? 'strip' : 'plot',
): GraphScene {
  const plot = plotBoxFor(size)
  const view = spec.view
  const xSpan = view.xMax - view.xMin
  const ySpan = view.yMax - view.yMin

  const toX = (x: number) => plot.x + ((x - view.xMin) / xSpan) * plot.width
  const toY = (y: number) => plot.y + ((view.yMax - y) / ySpan) * plot.height

  const grid: LinePrim[] = []
  const axes: LinePrim[] = []
  const ticks: TextPrim[] = []

  const xStep = niceStep(xSpan, Math.max(2, Math.round(plot.width / 72)))
  const yStep = niceStep(ySpan, Math.max(2, Math.round(plot.height / 58)))

  if (view.showGrid) {
    for (let x = Math.ceil(view.xMin / xStep) * xStep; x <= view.xMax; x += xStep) {
      grid.push({
        x1: toX(x),
        y1: plot.y,
        x2: toX(x),
        y2: plot.y + plot.height,
        stroke: palette.grid,
        width: 1,
      })
    }
    for (let y = Math.ceil(view.yMin / yStep) * yStep; y <= view.yMax; y += yStep) {
      grid.push({
        x1: plot.x,
        y1: toY(y),
        x2: plot.x + plot.width,
        y2: toY(y),
        stroke: palette.grid,
        width: 1,
      })
    }
  }

  if (view.showAxes) {
    // The axis line is pinned to the plot edge when the origin is off-screen, so
    // the axis stays visible instead of disappearing with the origin.
    const axisY = Math.min(Math.max(toY(0), plot.y), plot.y + plot.height)
    const axisX = Math.min(Math.max(toX(0), plot.x), plot.x + plot.width)
    axes.push({
      x1: plot.x,
      y1: axisY,
      x2: plot.x + plot.width,
      y2: axisY,
      stroke: palette.axis,
      width: 1.2,
    })
    axes.push({
      x1: axisX,
      y1: plot.y,
      x2: axisX,
      y2: plot.y + plot.height,
      stroke: palette.axis,
      width: 1.2,
    })

    if (view.showAxisLabels) {
      for (let x = Math.ceil(view.xMin / xStep) * xStep; x <= view.xMax; x += xStep) {
        if (Math.abs(x) < 1e-9) continue
        ticks.push({
          x: toX(x),
          y: plot.y + plot.height + 15,
          text: formatTick(x),
          anchor: 'middle',
          size: 10,
          fill: palette.label,
        })
      }
      for (let y = Math.ceil(view.yMin / yStep) * yStep; y <= view.yMax; y += yStep) {
        if (Math.abs(y) < 1e-9) continue
        ticks.push({
          x: plot.x - 7,
          y: toY(y) + 3,
          text: formatTick(y),
          anchor: 'end',
          size: 10,
          fill: palette.label,
        })
      }
    }
  }

  const paths: PathPrim[] = []
  const legend: LegendEntry[] = []
  const regions: RegionPrim[] = []
  const dots: DotPrim[] = []
  const labels: TextPrim[] = []

  const overlay = cachedOverlay ?? buildConstructionOverlay(spec)
  // The live card gives numeric answers their own strip. Keep annotations
  // that identify points and all existing labels on the print/export scene.
  const stripLabels = resultPlacement === 'strip' && new Set(overlay.readouts
    .filter(readout => readout.kind !== 'intersections' && readout.result?.values?.length)
    .map(readout => readout.id))
  const inView = (x: number, y: number) =>
    x >= view.xMin && x <= view.xMax && y >= view.yMin && y <= view.yMax
  for (const polygon of overlay.polygons) {
    if (polygon.points.length < 2) continue
    const closed = polygon.fill !== 'none'
    let d = ''
    for (let index = 0; index < polygon.points.length; index += 1) {
      const point = polygon.points[index]
      if (!point) continue
      d += `${index === 0 ? 'M' : 'L'}${toX(point.x).toFixed(2)},${toY(point.y).toFixed(2)}`
    }
    if (closed) d += 'Z'
    regions.push({
      d,
      fill: polygon.fill,
      opacity: polygon.opacity,
      ...(polygon.stroke ? { stroke: polygon.stroke, width: polygon.dash ? 2 : 1 } : {}),
      ...(polygon.dash ? { dash: polygon.dash } : {}),
    })
  }
  for (const segment of overlay.segments) {
    regions.push({
      d: `M${toX(segment.x1).toFixed(2)},${toY(segment.y1).toFixed(2)}L${toX(segment.x2).toFixed(2)},${toY(segment.y2).toFixed(2)}`,
      fill: 'none',
      opacity: 0,
      stroke: segment.stroke,
      width: segment.width,
      ...(segment.dash ? { dash: segment.dash } : {}),
    })
  }
  for (const dot of overlay.dots) {
    if (!inView(dot.x, dot.y)) continue
    dots.push({ cx: toX(dot.x), cy: toY(dot.y), r: 4, fill: dot.fill })
  }
  for (const label of overlay.labels) {
    if (stripLabels && stripLabels.has(label.id)) continue
    if (!inView(label.x, label.y)) continue
    labels.push({
      x: toX(label.x),
      y: toY(label.y) - 8,
      text: label.text,
      anchor: 'middle',
      size: 10,
      fill: label.fill,
    })
  }

  if (labels.length > 1) {
    // Multiple constructions can touch the same point. Stack their captions,
    // not the mathematical points. Live and printed scenes share this rule.
    const atPixel = new Map<string, TextPrim[]>()
    for (const label of labels) {
      const key = Math.round(label.x) + ':' + Math.round(label.y)
      const group = atPixel.get(key)
      if (group) group.push(label)
      else atPixel.set(key, [label])
    }
    for (const group of atPixel.values()) {
      if (group.length < 2) continue
      const first = group[0]!
      const top = plot.y + first.size, bottom = plot.y + plot.height
      const line = Math.min(first.size + 4, Math.max(0, bottom - top) / (group.length - 1))
      const span = line * (group.length - 1)
      const start = Math.max(top, Math.min(first.y - span, bottom - span))
      group.forEach((label, index) => { label.y = start + index * line })
    }
  }

  for (const series of sampled.curves) {
    const curve = spec.definition.curves.find((item) => item.id === series.curveId)
    if (!curve) continue
    if (series.error) continue

    const dash = dashArray(curve.style.dash)
    for (const run of visibleRuns(series.runs, view)) {
      if (run.points.length < 2) continue
      let d = ''
      for (let i = 0; i < run.points.length; i += 1) {
        const point = run.points[i]
        const px = toX(point.x).toFixed(2)
        const py = toY(point.y).toFixed(2)
        d += `${i === 0 ? 'M' : 'L'}${px},${py}`
      }
      paths.push({
        d,
        stroke: curve.style.color,
        width: curve.style.width,
        ...(dash ? { dash } : {}),
      })
    }

    if (view.showLegend) {
      legend.push({
        label: curveDisplayName(curve),
        color: curve.style.color,
        dashed: curve.style.dash !== 'solid',
      })
    }
  }

  return {
    width: Math.max(1, size.width),
    height: Math.max(1, size.height),
    plot,
    grid,
    axes,
    ticks,
    paths,
    regions,
    dots,
    labels,
    legend,
    hasContent: paths.length > 0,
  }
}
