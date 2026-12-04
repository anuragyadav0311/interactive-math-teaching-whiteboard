/**
 * Rasterising graphs for the PDF export.
 *
 * Graphs are not Excalidraw elements and not DOM cards that can be photographed:
 * they are a canonical spec plus a sampler. So the export **re-derives** the plot
 * from the spec at the export scale, which is why axis labels and curve strokes
 * stay sharp at 150 DPI instead of being upscaled from a 480 px card.
 *
 * Nothing here mutates the board or the lesson: it reads specs, builds a string,
 * and draws that string onto the page canvas.
 */

import { buildScene } from '../graph/scene.ts'
import { sampleGraph } from '../graph/sampler.ts'
import { isGraphSpec, type AnyGraphSpec, type GraphSpec } from '../types/graph.ts'

export interface GraphPlacement {
  spec: GraphSpec
  /** Card top-left in raster pixels. */
  x: number
  y: number
  /** Raster scale. One scene unit becomes `scale` pixels. */
  scale: number
}

const CARD_BACKGROUND = '#ffffff'
const CARD_BORDER = '#cbd5e1'
const LEGEND_HEIGHT = 22

function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * One graph as an SVG group, in scene units.
 *
 * Pure: no DOM, no canvas. `scale` is applied by the caller's transform, so the
 * geometry is identical at every export resolution — only the rasteriser changes.
 */
export function buildGraphGroup(spec: GraphSpec, clipId: string): string {
  const legend = spec.view.showLegend
    ? spec.definition.curves.filter((curve) => curve.visible)
    : []
  const legendHeight = legend.length > 0 ? LEGEND_HEIGHT : 0
  const width = spec.placement.width
  const height = spec.placement.height
  const plotHeight = Math.max(80, height - legendHeight)

  const sampled = sampleGraph(spec, width)
  const scene = buildScene(spec, sampled, { width, height: plotHeight })

  const parts: string[] = []
  parts.push(
    `<rect x="0" y="0" width="${width}" height="${height}" rx="10" ry="10" ` +
      `fill="${CARD_BACKGROUND}" stroke="${CARD_BORDER}" stroke-width="1"/>`,
  )

  parts.push(`<defs><clipPath id="${clipId}">` +
    `<rect x="${scene.plot.x}" y="${scene.plot.y}" width="${scene.plot.width}" ` +
    `height="${scene.plot.height}"/></clipPath></defs>`)

  for (const line of scene.grid) {
    parts.push(
      `<line x1="${line.x1.toFixed(2)}" y1="${line.y1.toFixed(2)}" ` +
        `x2="${line.x2.toFixed(2)}" y2="${line.y2.toFixed(2)}" ` +
        `stroke="${line.stroke}" stroke-width="${line.width}"/>`,
    )
  }
  for (const line of scene.axes) {
    parts.push(
      `<line x1="${line.x1.toFixed(2)}" y1="${line.y1.toFixed(2)}" ` +
        `x2="${line.x2.toFixed(2)}" y2="${line.y2.toFixed(2)}" ` +
        `stroke="${line.stroke}" stroke-width="${line.width}"/>`,
    )
  }
  for (const tick of scene.ticks) {
    parts.push(
      `<text x="${tick.x.toFixed(2)}" y="${tick.y.toFixed(2)}" ` +
        `text-anchor="${tick.anchor}" font-size="${tick.size}" fill="${tick.fill}" ` +
        `font-family="Helvetica, Arial, sans-serif">${escapeText(tick.text)}</text>`,
    )
  }

  parts.push(`<g clip-path="url(#${clipId})">`)
  for (const path of scene.paths) {
    const dash = path.dash ? ` stroke-dasharray="${path.dash}"` : ''
    parts.push(
      `<path d="${path.d}" fill="none" stroke="${path.stroke}" ` +
        `stroke-width="${path.width}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`,
    )
  }
  parts.push('</g>')

  // Legend: the same text the card shows, so a printed page identifies its curves.
  legend.forEach((curve, index) => {
    // One row: entries share the legend strip, so they cannot overlap a curve.
    const y = plotHeight + 14
    const x = 10 + index * (width / Math.max(1, legend.length))
    const label = curve.label?.trim() || `y = ${curve.expression}`
    parts.push(
      `<line x1="${x}" y1="${(y - 3).toFixed(2)}" x2="${(x + 12).toFixed(2)}" ` +
        `y2="${(y - 3).toFixed(2)}" stroke="${curve.style.color}" stroke-width="2.5"/>`,
    )
    parts.push(
      `<text x="${(x + 16).toFixed(2)}" y="${y.toFixed(2)}" font-size="10" ` +
        `fill="#4b5563" font-family="Helvetica, Arial, sans-serif">${escapeText(label)}</text>`,
    )
  })

  return parts.join('')
}

/**
 * The whole overlay: every graph at its board position, in raster pixels.
 *
 * Pure, so the structure can be asserted in a test without a browser.
 */
export function buildGraphOverlaySvg(input: {
  width: number
  height: number
  placements: readonly GraphPlacement[]
}): string {
  const { width, height, placements } = input
  if (placements.length === 0) return ''

  const groups = placements
    .map((placement, index) => {
      const inner = buildGraphGroup(placement.spec, `graph-clip-${index}`)
      return (
        `<g transform="translate(${placement.x.toFixed(2)} ${placement.y.toFixed(2)}) ` +
        `scale(${Number(placement.scale.toFixed(4))})">${inner}</g>`
      )
    })
    .join('')

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">${groups}</svg>`
  )
}

/**
 * Graphs whose placement is known but whose content this build cannot draw.
 *
 * They are counted rather than dropped, because a page that silently omits a 3D
 * graph looks complete and is not.
 */
export function unsupportedGraphs(graphs: readonly AnyGraphSpec[]): AnyGraphSpec[] {
  return graphs.filter((graph) => !isGraphSpec(graph))
}

function loadSvgImage(svg: string, width: number, height: number): Promise<HTMLImageElement> {
  // A `data:` URL, not `blob:`: Chrome taints the canvas for an SVG drawn from a
  // blob URL, which makes the finished page impossible to encode. Same finding as
  // the equation overlay.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.width = width
    image.height = height
    const timer = window.setTimeout(() => {
      reject(new Error('Graph overlay timed out.'))
    }, 20_000)
    image.onload = () => {
      window.clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      window.clearTimeout(timer)
      reject(new Error('Graph overlay could not be rendered.'))
    }
    image.src = url
  })
}

/**
 * Draw every drawable graph onto `target` at its board position.
 *
 * Returns the ids that could not be drawn. The caller reports them; a partial
 * export never claims to be complete.
 */
export async function compositeGraphs(
  target: HTMLCanvasElement,
  graphs: readonly AnyGraphSpec[],
  toRaster: (sceneX: number, sceneY: number) => { x: number; y: number },
  rasterScale: number,
): Promise<{ drawn: string[]; failed: string[] }> {
  const drawable = graphs.filter(isGraphSpec)
  if (drawable.length === 0) return { drawn: [], failed: [] }

  const placements: GraphPlacement[] = drawable.map((spec) => {
    const point = toRaster(spec.placement.x, spec.placement.y)
    return { spec, x: point.x, y: point.y, scale: rasterScale }
  })

  try {
    const svg = buildGraphOverlaySvg({
      width: target.width,
      height: target.height,
      placements,
    })
    const image = await loadSvgImage(svg, target.width, target.height)
    const context = target.getContext('2d')
    if (!context) return { drawn: [], failed: drawable.map((spec) => spec.id) }
    context.save()
    // `exportToCanvas` leaves its scale on the context; resetting prevents the
    // overlay being multiplied a second time (the M6 equation overlay bug).
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.drawImage(image, 0, 0, target.width, target.height)
    context.restore()
    return { drawn: drawable.map((spec) => spec.id), failed: [] }
  } catch {
    return { drawn: [], failed: drawable.map((spec) => spec.id) }
  }
}

/** Board-space rectangle a graph occupies, for the export bounds. */
export function graphBounds(graph: AnyGraphSpec): {
  minX: number
  minY: number
  width: number
  height: number
} | null {
  const placement = (graph as { placement?: Record<string, unknown> }).placement
  if (!placement) return null
  const x = Number(placement.x)
  const y = Number(placement.y)
  const width = Number(placement.width)
  const height = Number(placement.height)
  if (![x, y, width, height].every((value) => Number.isFinite(value))) return null
  if (width <= 0 || height <= 0) return null
  return { minX: x, minY: y, width, height }
}
