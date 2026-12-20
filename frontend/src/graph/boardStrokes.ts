import type { HighlightPoint, StrokeGraphPlacement } from '../types/board.ts'
import { isGraphSpec, isScene3DSpec, type AnyGraphSpec, type GraphSpec } from '../types/graph.ts'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

export type PositionedGraph = Pick<GraphSpec, 'id' | 'placement'>

function placementTuple(graph: PositionedGraph): StrokeGraphPlacement['placement'] {
  const { x, y, width, height, zIndex } = graph.placement
  return [x, y, width, height, zIndex]
}

export function graphPlacements(
  graphs: readonly AnyGraphSpec[],
  purpose: 'native-ink' | 'highlight' = 'native-ink',
): StrokeGraphPlacement[] {
  return graphs.flatMap((graph) =>
    isGraphSpec(graph) || (purpose === 'highlight' && isScene3DSpec(graph))
      ? [{ graphId: graph.id, placement: placementTuple(graph) }] : [],
  )
}

/** Only placements present during the drawing gesture may receive projected ink. */
export function strokeAboveGraph(stroke: Pick<BoardStroke, 'aboveGraphs' | 'points'>, graph: PositionedGraph): boolean {
  const placement = placementTuple(graph)
  return Array.isArray(stroke.aboveGraphs) && stroke.aboveGraphs.some((entry) =>
    entry?.graphId === graph.id && Array.isArray(entry.placement) && entry.placement.length === placement.length &&
    placement.every((value, index) => value === entry.placement[index]) &&
    intersectedGraphPlacements(stroke.points, [entry]).length > 0)
}

/** Keep only placements whose rectangle intersects the stroke's bounding box. */
export function intersectedGraphPlacements(points: readonly HighlightPoint[], placements: readonly StrokeGraphPlacement[]): StrokeGraphPlacement[] {
  if (!points.length) return []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x); minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y)
  }
  return placements.filter(({ placement: [x, y, width, height] }) =>
    maxX >= x && minX <= x + width && maxY >= y && minY <= y + height,
  )
}

/** Upper bound on one highlight stroke's stored geometry (matches the server cap). */
export const MAX_HIGHLIGHT_POINTS = 4096

/**
 * Append a point to a stroke while preserving its geometry across the cap.
 *
 * The least significant interior sample is collapsed as the cap is reached, so
 * the start, the bends and the live head of a long stroke all survive; simply
 * keeping the first N points and overwriting the tail amputated the path.
 */
export function appendHighlightPoint(
  points: HighlightPoint[],
  point: HighlightPoint,
  minDistance = 2,
  cap = MAX_HIGHLIGHT_POINTS,
): HighlightPoint[] {
  const last = points[points.length - 1]
  if (last && Math.hypot(point.x - last.x, point.y - last.y) < minDistance) return points
  if (points.length < cap) return [...points, point]
  let dropIndex = 1
  let smallest = Number.POSITIVE_INFINITY
  for (let index = 1; index < points.length - 1; index += 1) {
    const a = points[index - 1]
    const b = points[index]
    const c = points[index + 1]
    const dx = c.x - a.x
    const dy = c.y - a.y
    const length = Math.hypot(dx, dy) || 1
    const deviation = Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx) / length
    if (deviation < smallest) {
      smallest = deviation
      dropIndex = index
    }
  }
  const next = points.slice()
  next.splice(dropIndex, 1)
  next.push(point)
  return next
}

export interface BoardStroke {
  id: string
  points: HighlightPoint[]
  color: string
  width: number
  opacity: number
  source: 'highlighter' | 'ink'
  /** Explicit matching placements; untagged strokes stay behind opaque graphs. */
  aboveGraphs?: StrokeGraphPlacement[]
}

export interface BoardProjection {
  zoom: number
  toScene: (clientX: number, clientY: number) => HighlightPoint
}

export function boardStrokeFromElement(element: ExcalidrawElement): BoardStroke | null {
  if (element.type !== 'freedraw' || element.isDeleted || element.points.length === 0) return null
  const centreX = element.x + element.width / 2
  const centreY = element.y + element.height / 2
  const cos = Math.cos(element.angle)
  const sin = Math.sin(element.angle)
  return {
    id: element.id,
    source: 'ink',
    points: element.points.map(([px, py]) => {
      const dx = element.x + px - centreX
      const dy = element.y + py - centreY
      return { x: centreX + dx * cos - dy * sin, y: centreY + dx * sin + dy * cos }
    }),
    color: element.strokeColor, width: element.strokeWidth, opacity: element.opacity / 100,
    aboveGraphs: Array.isArray(element.customData?.boardGraphPlacements) ? element.customData.boardGraphPlacements : undefined,
  }
}
