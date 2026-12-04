/**
 * Graph annotations — the model, the coordinate transforms and the geometry.
 *
 * Pure and DOM-free, like `scene.ts` and `inspect.ts`, so the parts that are easy
 * to get wrong are asserted without a browser: does a stroke stay on the curve it
 * was drawn on after a pan, does the eraser hit what it looks like it hits, does a
 * freehand stroke stop growing before it becomes an unbounded payload.
 *
 * **Coordinates.** An annotation stores graph *data* coordinates. The overlay it is
 * drawn into is a rectangle of scene pixels, so every render converts through
 * `toLocal`, and every pointer event converts back through `toData`. That is the
 * whole mechanism that makes a mark follow its graph through a pan, a zoom, a
 * resize and a move — there is no per-graph pixel offset to keep in sync.
 *
 * **Width.** Stored in scene pixels, not data units. A pen that grew with the zoom
 * would be a filled shape at 400 %, and one that shrank would vanish at 25 %.
 */

import { GRAPH_LIMITS } from './limits.ts'
import type {
  AnnotationDraft,
  AnnotationKind,
  GraphAnnotation,
  GraphView,
} from '../types/graph.ts'

/**
 * Client mirror of `backend/app/core/limits.py`. The server is authoritative; a
 * client that disagrees is corrected by a rejection, not trusted.
 */
export const ANNOTATION_LIMITS = {
  maxPerRoom: 2000,
  maxPointsPerStroke: 500,
  maxTotalPoints: 40_000,
  maxTextChars: 200,
  maxCoordinate: 1_000_000,
  minWidth: 0.5,
  maxWidth: 40,
} as const

export interface PlotSize {
  width: number
  height: number
}

export interface LocalPoint {
  x: number
  y: number
}

/** Graph data coordinates → plot-local scene pixels. */
export function toLocal(point: { x: number; y: number }, view: GraphView, size: PlotSize): LocalPoint {
  const xSpan = view.xMax - view.xMin
  const ySpan = view.yMax - view.yMin
  return {
    x: ((point.x - view.xMin) / xSpan) * size.width,
    y: ((view.yMax - point.y) / ySpan) * size.height,
  }
}

/** Plot-local scene pixels → graph data coordinates. */
export function toData(local: LocalPoint, view: GraphView, size: PlotSize): { x: number; y: number } {
  const xSpan = view.xMax - view.xMin
  const ySpan = view.yMax - view.yMin
  return {
    x: view.xMin + (local.x / size.width) * xSpan,
    y: view.yMax - (local.y / size.height) * ySpan,
  }
}

/**
 * A uuid4 with the documented prefix, minted on the client.
 *
 * `crypto.randomUUID` is unavailable on a plain-HTTP origin, and a classroom on a
 * LAN address is exactly that, so this falls back to `getRandomValues` rather than
 * throwing in the one environment it is most needed.
 */
export function newAnnotationId(): string {
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  // RFC 4122 version 4, variant 10xx.
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `ann_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** True for an id this client could have minted; the server checks the same shape. */
export function isAnnotationId(value: string): boolean {
  return /^ann_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}

/**
 * Drop points that are closer than `minDistance` to the previous kept point.
 *
 * A pointer emits a move event per frame, so a slow deliberate stroke over a card
 * is thousands of points for a few hundred pixels. Decimating to roughly one point
 * per two scene pixels keeps the shape and keeps a stroke inside the 500-point
 * budget the server enforces. The final point is always kept, so the stroke ends
 * where the pointer lifted.
 */
export function decimate(points: LocalPoint[], minDistance = 2): LocalPoint[] {
  if (points.length <= 2) return [...points]
  const kept: LocalPoint[] = [points[0]]
  for (let index = 1; index < points.length - 1; index += 1) {
    const last = kept[kept.length - 1]
    const point = points[index]
    if (Math.hypot(point.x - last.x, point.y - last.y) >= minDistance) kept.push(point)
  }
  kept.push(points[points.length - 1])
  return kept
}

/** Bound a draft to the limits the server enforces, so a stroke is never refused. */
export function clampAnnotationPoints(points: LocalPoint[]): LocalPoint[] {
  return points.length <= ANNOTATION_LIMITS.maxPointsPerStroke
    ? points
    : points.slice(0, ANNOTATION_LIMITS.maxPointsPerStroke - 1).concat(points[points.length - 1])
}

/** Clamp a data coordinate into the range an annotation may occupy. */
export function clampCoordinate(value: number): number {
  const bound = ANNOTATION_LIMITS.maxCoordinate
  if (!Number.isFinite(value)) return 0
  return Math.max(-bound, Math.min(bound, value))
}

/**
 * How many decimals a coordinate needs at this zoom.
 *
 * Rounding is a payload saving — a long stroke is hundreds of points — but a fixed
 * number of decimals is wrong at both ends. Four decimals is 0.002 px in a 20-unit
 * window and 40 px in a 0.001-unit window, so a stroke drawn zoomed right in would
 * collapse to a dot. This keeps the rounding error below a thousandth of a pixel
 * whatever the window is: about four significant digits beyond the span.
 */
export function precisionFor(span: number): number {
  if (!Number.isFinite(span) || span <= 0) return 4
  const decimals = Math.ceil(-Math.log10(span)) + 4
  return Math.max(0, Math.min(9, decimals))
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals)
  return Math.round(value * factor) / factor
}

/** Build a storable draft from a pointer gesture, in data coordinates. */
export function draftFromGesture(input: {
  graphId: string
  kind: AnnotationKind
  color: string
  width: number
  points: LocalPoint[]
  view: GraphView
  size: PlotSize
  text?: string
}): AnnotationDraft | null {
  const local = input.kind === 'pen' || input.kind === 'highlight'
    ? clampAnnotationPoints(decimate(input.points))
    : input.points.slice(0, 2)

  if (local.length < 2 && input.kind !== 'text') return null
  if (input.kind === 'text' && local.length !== 1) return null

  const xDecimals = precisionFor(input.view.xMax - input.view.xMin)
  const yDecimals = precisionFor(input.view.yMax - input.view.yMin)
  const points = local.map((point) => {
    const data = toData(point, input.view, input.size)
    return [
      roundTo(clampCoordinate(data.x), xDecimals),
      roundTo(clampCoordinate(data.y), yDecimals),
    ] as [number, number]
  })

  // A degenerate shape (a click, not a drag) is not a mark. Committing it would
  // store something invisible that the eraser still has to find.
  if (input.kind !== 'text' && input.kind !== 'pen' && input.kind !== 'highlight') {
    const [first, second] = points
    if (Math.abs(first[0] - second[0]) < 1e-9 && Math.abs(first[1] - second[1]) < 1e-9) return null
  }

  const draft: AnnotationDraft = {
    id: newAnnotationId(),
    graphId: input.graphId,
    kind: input.kind,
    color: input.color,
    width: Math.max(ANNOTATION_LIMITS.minWidth, Math.min(ANNOTATION_LIMITS.maxWidth, input.width)),
    points,
  }
  if (input.kind === 'text') {
    const text = (input.text ?? '').trim().slice(0, ANNOTATION_LIMITS.maxTextChars)
    if (!text) return null
    draft.text = text
  }
  return draft
}

/**
 * The SVG path for one annotation, in plot-local pixels.
 *
 * Shapes are outlines, not fills: a filled rectangle would hide the curve the mark
 * is about.
 */
export function annotationPath(
  annotation: Pick<GraphAnnotation, 'kind' | 'points'>,
  view: GraphView,
  size: PlotSize,
): string {
  const local = annotation.points.map((point) => toLocal({ x: point[0], y: point[1] }, view, size))
  if (local.length === 0) return ''
  if (local.length === 1) {
    // A text anchor has no path; a single-point stroke would otherwise vanish.
    return `M ${local[0].x.toFixed(2)} ${local[0].y.toFixed(2)}`
  }

  const line = (from: LocalPoint, to: LocalPoint) =>
    `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} L ${to.x.toFixed(2)} ${to.y.toFixed(2)}`

  if (annotation.kind === 'line' || annotation.kind === 'arrow') {
    return line(local[0], local[1])
  }

  if (annotation.kind === 'rectangle') {
    const x = Math.min(local[0].x, local[1].x)
    const y = Math.min(local[0].y, local[1].y)
    const width = Math.abs(local[1].x - local[0].x)
    const height = Math.abs(local[1].y - local[0].y)
    return `M ${x.toFixed(2)} ${y.toFixed(2)} h ${width.toFixed(2)} v ${height.toFixed(2)} h ${(-width).toFixed(2)} Z`
  }

  if (annotation.kind === 'ellipse') {
    const cx = (local[0].x + local[1].x) / 2
    const cy = (local[0].y + local[1].y) / 2
    const rx = Math.abs(local[1].x - local[0].x) / 2
    const ry = Math.abs(local[1].y - local[0].y) / 2
    return `M ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} a ${rx.toFixed(2)} ${ry.toFixed(2)} 0 1 0 ${(rx * 2).toFixed(2)} 0 a ${rx.toFixed(2)} ${ry.toFixed(2)} 0 1 0 ${(-rx * 2).toFixed(2)} 0`
  }

  return local
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ')
}

/** The two strokes of an arrow head, in plot-local pixels. */
export function arrowHead(
  annotation: Pick<GraphAnnotation, 'kind' | 'points' | 'width'>,
  view: GraphView,
  size: PlotSize,
): string {
  if (annotation.kind !== 'arrow' || annotation.points.length < 2) return ''
  const local = annotation.points.map((point) => toLocal({ x: point[0], y: point[1] }, view, size))
  const [from, to] = local
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  // The head scales with the stroke so a thick arrow does not get a hairline tip.
  const length = Math.max(8, annotation.width * 4)
  const spread = Math.PI / 7
  const left = {
    x: to.x - length * Math.cos(angle - spread),
    y: to.y - length * Math.sin(angle - spread),
  }
  const right = {
    x: to.x - length * Math.cos(angle + spread),
    y: to.y - length * Math.sin(angle + spread),
  }
  return `M ${left.x.toFixed(2)} ${left.y.toFixed(2)} L ${to.x.toFixed(2)} ${to.y.toFixed(2)} L ${right.x.toFixed(2)} ${right.y.toFixed(2)}`
}

/** Where a text annotation's label is drawn, in plot-local pixels. */
export function textAnchor(
  annotation: Pick<GraphAnnotation, 'points'>,
  view: GraphView,
  size: PlotSize,
): LocalPoint {
  const [point] = annotation.points
  return toLocal({ x: point[0], y: point[1] }, view, size)
}

function distanceToSegment(
  point: LocalPoint,
  from: LocalPoint,
  to: LocalPoint,
): number {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - from.x, point.y - from.y)
  const raw = ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared
  const t = Math.max(0, Math.min(1, raw))
  return Math.hypot(point.x - (from.x + t * dx), point.y - (from.y + t * dy))
}

/**
 * Which annotation the pointer is over, if any — the eraser's hit test.
 *
 * Measured against the drawn geometry rather than the stored points, for the same
 * reason the coordinate inspector is: between two decimated points the shape is a
 * straight line, and a click on that line has to count. The tolerance is widened by
 * half the stroke so a thick highlighter is as easy to hit as it looks.
 */
export function findAnnotationAt(
  annotations: readonly GraphAnnotation[],
  local: LocalPoint,
  view: GraphView,
  size: PlotSize,
  tolerancePx = 6,
): GraphAnnotation | null {
  let best: { annotation: GraphAnnotation; distance: number } | null = null

  for (const annotation of annotations) {
    const localPoints = annotation.points.map((point) =>
      toLocal({ x: point[0], y: point[1] }, view, size),
    )
    if (localPoints.length === 0) continue
    const reach = tolerancePx + annotation.width / 2

    if (annotation.kind === 'text') {
      // Text has no geometry to measure, so its anchor box is the target.
      const anchor = localPoints[0]
      const height = Math.max(11, annotation.width)
      const width = (annotation.text?.length ?? 1) * height * 0.6
      const inside =
        local.x >= anchor.x - 4 &&
        local.x <= anchor.x + width + 4 &&
        local.y >= anchor.y - height &&
        local.y <= anchor.y + 4
      if (inside && (!best || 0 < best.distance)) best = { annotation, distance: 0 }
      continue
    }

    if (localPoints.length === 1) {
      const distance = Math.hypot(local.x - localPoints[0].x, local.y - localPoints[0].y)
      if (distance <= reach && (!best || distance < best.distance)) {
        best = { annotation, distance }
      }
      continue
    }

    const segments: Array<[LocalPoint, LocalPoint]> = []
    if (annotation.kind === 'rectangle' || annotation.kind === 'ellipse') {
      // Measure the outline, not the diagonal between the two corners.
      const [a, b] = localPoints
      segments.push(
        [a, { x: b.x, y: a.y }],
        [{ x: b.x, y: a.y }, b],
        [b, { x: a.x, y: b.y }],
        [{ x: a.x, y: b.y }, a],
      )
    } else {
      for (let index = 0; index < localPoints.length - 1; index += 1) {
        segments.push([localPoints[index], localPoints[index + 1]])
      }
    }

    for (const [from, to] of segments) {
      const distance = distanceToSegment(local, from, to)
      if (distance <= reach && (!best || distance < best.distance)) {
        best = { annotation, distance }
      }
    }
  }

  return best?.annotation ?? null
}

/** Total stored points, so the client can warn before the server refuses a save. */
export function totalAnnotationPoints(annotations: readonly GraphAnnotation[]): number {
  return annotations.reduce((total, annotation) => total + annotation.points.length, 0)
}

/** Keep only the annotations that belong to one graph. */
export function annotationsForGraph(
  annotations: readonly GraphAnnotation[],
  graphId: string,
): GraphAnnotation[] {
  return annotations.filter((annotation) => annotation.graphId === graphId)
}

/** Remove one annotation by id, preserving order. */
export function removeAnnotation(
  annotations: readonly GraphAnnotation[],
  annotationId: string,
): GraphAnnotation[] {
  return annotations.filter((annotation) => annotation.id !== annotationId)
}

/** Add or replace by id. A retried frame must not duplicate a stroke. */
export function upsertAnnotation(
  annotations: readonly GraphAnnotation[],
  annotation: GraphAnnotation,
): GraphAnnotation[] {
  const index = annotations.findIndex((item) => item.id === annotation.id)
  if (index === -1) return [...annotations, annotation]
  const next = [...annotations]
  next[index] = annotation
  return next
}

/** Drop every annotation belonging to a graph the room no longer has. */
export function removeAnnotationsForGraph(
  annotations: readonly GraphAnnotation[],
  graphId: string,
): GraphAnnotation[] {
  return annotations.filter((annotation) => annotation.graphId !== graphId)
}

/**
 * Content signature for the lesson autosave.
 *
 * **Deliberately cheap.** This runs on every board change, so it is O(marks) and
 * never O(points): the collection can hold 40 000 stored points and serialising
 * them on every keystroke would be the most expensive thing on the page.
 *
 * That is sound because a stored mark is **immutable**. The overlay only ever
 * creates a mark or erases one; nothing moves, reshapes or recolours an existing
 * one. So identity, style and the two endpoints pin down the content exactly. If
 * a future gesture does move a mark, this function must grow with it — a
 * signature that quietly ignored the move would make the autosave skip it.
 */
export function annotationSignature(annotations: readonly GraphAnnotation[]): string {
  return annotations
    .map((annotation) => {
      const first = annotation.points[0]
      const last = annotation.points[annotation.points.length - 1]
      return `${annotation.id}:${annotation.graphId}:${annotation.kind}:${annotation.color}:${annotation.width}:${annotation.points.length}:${first?.join(',') ?? ''}:${last?.join(',') ?? ''}:${annotation.text ?? ''}`
    })
    .join(';')
}

/** Is this view usable for annotation geometry? */
export function canProject(view: GraphView): boolean {
  const xSpan = view.xMax - view.xMin
  const ySpan = view.yMax - view.yMin
  return (
    Number.isFinite(xSpan) &&
    Number.isFinite(ySpan) &&
    xSpan > 0 &&
    ySpan > 0 &&
    xSpan <= GRAPH_LIMITS.maxDomainWidth
  )
}
