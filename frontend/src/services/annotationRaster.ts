import { localAnnotationPath, localArrowHead, type LocalPoint } from '../graph/annotations.ts'
import type { GraphAnnotation } from '../types/graph.ts'

export type RasterMark = Pick<GraphAnnotation, 'kind' | 'color' | 'width' | 'text'>

export function escapeSvgText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function annotationSvg(mark: RasterMark, points: readonly LocalPoint[]): string {
  if (points.length === 0) return ''
  if (mark.kind === 'text') {
    const { x, y } = points[0]
    const size = Math.max(11, mark.width)
    const lines = (mark.text ?? '').split(/\r?\n/)
    return `<text fill="${mark.color}" stroke="#fff" stroke-width="3" paint-order="stroke" font-family="system-ui,sans-serif" font-size="${size}">` +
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
    context.strokeStyle = '#fff'
    context.lineWidth = 3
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
