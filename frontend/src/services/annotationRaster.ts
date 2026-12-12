import { localAnnotationPath, localArrowHead, type LocalPoint } from '../graph/annotations.ts'
import type { GraphAnnotation } from '../types/graph.ts'

export type RasterMark = Pick<GraphAnnotation, 'kind' | 'color' | 'width' | 'text'>

const LIGHT_HALO = '#ffffff'
const DARK_HALO = '#0b1220'

function channelLuminance(value: number): number {
  const s = value / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function inkRelativeLuminance(color: string): number | null {
  const value = color.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  let rgb: number[] | null = null
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split('').map((digit) => digit + digit).join('') : hex[1]
    rgb = [0, 2, 4].map((offset) => Number.parseInt(digits.slice(offset, offset + 2), 16))
  } else {
    const parts = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(value)
    if (parts) rgb = [1, 2, 3].map((index) => Number(parts[index]))
  }
  if (!rgb) return null
  return 0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2])
}

/**
 * The halo is what keeps a callout readable over whatever it is drawn on, so it
 * has to contrast with the ink itself: a white halo leaves light pen colours at
 * 1.9:1 over an otherwise white page.
 */
export function annotationHalo(color: string): string {
  const luminance = inkRelativeLuminance(color)
  if (luminance === null) return LIGHT_HALO
  const againstLight = 1.05 / (luminance + 0.05)
  const againstDark = (luminance + 0.05) / ((inkRelativeLuminance(DARK_HALO) ?? 0.006) + 0.05)
  return againstDark > againstLight ? DARK_HALO : LIGHT_HALO
}

export function escapeSvgText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function annotationSvg(mark: RasterMark, points: readonly LocalPoint[]): string {
  if (points.length === 0) return ''
  if (mark.kind === 'text') {
    const { x, y } = points[0]
    const size = Math.max(11, mark.width)
    const lines = (mark.text ?? '').split(/\r?\n/)
    return `<text fill="${mark.color}" stroke="${annotationHalo(mark.color)}" stroke-width="4" paint-order="stroke" font-family="system-ui,sans-serif" font-size="${size}">` +
      lines.map((line, index) => `<tspan x="${x}" y="${y + index * size * 1.2}">${escapeSvgText(line)}</tspan>`).join('') + '</text>'
  }
  const body = localAnnotationPath(mark.kind, points)
  const head = mark.kind === 'arrow' && points.length > 1 ? localArrowHead(points, mark.width) : ''
  return `<path fill="none" stroke="${mark.color}" stroke-width="${mark.width}" stroke-linecap="round" stroke-linejoin="round" d="${body} ${head}"/>`
}

export function paintAnnotation(context: CanvasRenderingContext2D, mark: RasterMark, points: readonly LocalPoint[]): void {
  if (points.length === 0) return
  context.save()
  context.strokeStyle = mark.color
  context.fillStyle = mark.color
  context.lineWidth = mark.width
  context.lineCap = 'round'
  context.lineJoin = 'round'
  if (mark.kind === 'text') {
    const size = Math.max(12, mark.width)
    context.font = `${size}px system-ui, sans-serif`
    context.strokeStyle = annotationHalo(mark.color)
    context.lineWidth = 4
    const { x, y } = points[0]
    for (const [index, line] of (mark.text ?? '').split(/\r?\n/).entries()) {
      context.strokeText(line, x, y + index * size * 1.2)
      context.fillText(line, x, y + index * size * 1.2)
    }
  } else {
    context.stroke(new Path2D(localAnnotationPath(mark.kind, points)))
    if (mark.kind === 'arrow' && points.length > 1) context.stroke(new Path2D(localArrowHead(points, mark.width)))
  }
  context.restore()
}
