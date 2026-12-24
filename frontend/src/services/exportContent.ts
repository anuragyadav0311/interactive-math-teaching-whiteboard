import { getCommonBounds } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { SceneCamera } from '../graph3d/spec.ts'
import type { EquationObject } from '../types/board.ts'
import { isScene3DSpec, type AnyGraphSpec } from '../types/graph.ts'
import { measureEquationCards } from './equationRaster.ts'
import { graphBounds } from './graphRaster.ts'
import { sceneSupplement, type SupplementPlacement } from './scene3dRaster.ts'

export interface SceneRect {
  minX: number
  minY: number
  width: number
  height: number
}

export function intersect(a: SceneRect, b: SceneRect): SceneRect | null {
  const minX = Math.max(a.minX, b.minX)
  const minY = Math.max(a.minY, b.minY)
  const width = Math.min(a.minX + a.width, b.minX + b.width) - minX
  const height = Math.min(a.minY + a.height, b.minY + b.height) - minY
  return width > 0 && height > 0 ? { minX, minY, width, height } : null
}

function union(a: SceneRect, b: SceneRect): SceneRect {
  const minX = Math.min(a.minX, b.minX)
  const minY = Math.min(a.minY, b.minY)
  return { minX, minY, width: Math.max(a.minX + a.width, b.minX + b.width) - minX,
    height: Math.max(a.minY + a.height, b.minY + b.height) - minY }
}

export function nativeBounds(elements: readonly ExcalidrawElement[]): SceneRect | null {
  if (!elements.length) return null
  const [minX, minY, maxX, maxY] = getCommonBounds(elements)
  return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
}

const GAP = 12
function equationRect(equation: EquationObject, size?: { width: number; height: number }): SceneRect {
  const width = (size?.width || 200) * equation.scale
  const height = (size?.height || 70) * equation.scale
  const angle = (equation.rotation ?? 0) * Math.PI / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const xs = [0, width * cos, -height * sin, width * cos - height * sin]
  const ys = [0, width * sin, height * cos, width * sin + height * cos]
  return { minX: equation.x + Math.min(...xs), minY: equation.y + Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

function zOrder(graph: AnyGraphSpec): number {
  const placement = (graph as { placement?: { zIndex?: number } }).placement
  return placement?.zIndex ?? 0
}

export function planExportContent(input: {
  elements: readonly ExcalidrawElement[]
  equations: readonly EquationObject[]
  graphs: readonly AnyGraphSpec[]
  sceneCameras?: Readonly<Record<string, SceneCamera>>
}) {
  const equationSizes = measureEquationCards(input.equations)
  const equations = input.equations.map((equation) => ({
    equation, bounds: equationRect(equation, equationSizes.get(equation.id)),
  }))
  const graphs = input.graphs
    .flatMap((graph) => {
      const bounds = graphBounds(graph)
      return bounds ? [{ graph, bounds }] : []
    })
    .sort((a, b) => zOrder(a.graph) - zOrder(b.graph))
  const elements = input.elements.flatMap((element) => {
    const bounds = nativeBounds([element])
    return bounds ? [bounds] : []
  })
  const occupied = [...elements, ...equations.map(({ bounds }) => bounds), ...graphs.map(({ bounds }) => bounds)]

  // Do not move or duplicate equations to avoid an intentional overlap.
  const supplements = new Map<string, SupplementPlacement>()
  const original = occupied.length ? occupied.reduce(union) : null
  let figure = 0
  const clear = (candidate: SceneRect) => occupied.every(obstacle => !intersect(candidate, {
    minX: obstacle.minX - GAP, minY: obstacle.minY - GAP,
    width: obstacle.width + GAP * 2, height: obstacle.height + GAP * 2,
  }))
  const area = (rect: SceneRect) => rect.width * rect.height
  for (const { graph, bounds } of graphs) {
    if (!isScene3DSpec(graph)) continue
    const camera = input.sceneCameras?.[graph.id]
    const width = Math.max(220, bounds.width)
    const make = (minX: number, minY: number, w: number): SceneRect =>
      ({ minX, minY, width: w, height: sceneSupplement(graph, w, camera).height })
    const bottom = bounds.minY + bounds.height, right = bounds.minX + bounds.width
    const below = make(bounds.minX, bottom + GAP, width)
    // The normal compact layout is directly below its own plot. When that
    // edge is occupied, try the other three *adjacent* edges, not a downward
    // search that can place a caption under somebody else's graph. Prefer
    // existing whitespace; modest export-only extension is preferable to a
    // misleading label. No board element is moved or re-ordered.
    let placed: SceneRect | undefined = clear(below) ? below : undefined
    let detached = false
    if (!placed && original) {
      const occupiedBounds = occupied.reduce(union)
      const candidates: SceneRect[] = []
      for (const x of [bounds.minX, right - width]) {
        const above = make(x, 0, width)
        candidates.push({ ...above, minY: bounds.minY - GAP - above.height })
        candidates.push(make(x, bottom + GAP, width))
      }
      const availableLeft = bounds.minX - original.minX - GAP
      const availableRight = original.minX + original.width - right - GAP
      for (const [side, available] of [['left', availableLeft], ['right', availableRight]] as const) {
        for (const w of new Set([width, Math.max(220, Math.min(width, available))])) {
          const x = side === 'left' ? bounds.minX - GAP - w : right + GAP
          const candidate = make(x, bounds.minY, w)
          for (const y of [bounds.minY, (bounds.minY + bottom - candidate.height) / 2, bottom - candidate.height]) {
            candidates.push({ ...candidate, minY: y })
          }
        }
      }
      const baseArea = area(occupiedBounds)
      const eligible = candidates.filter(clear).map(candidate => ({ candidate,
        growth: (area(union(occupiedBounds, candidate)) - baseArea) / baseArea,
      })).filter(({growth}) => growth <= .45).sort((a,b) => a.growth - b.growth)
      placed = eligible[0]?.candidate
    }
    if (!placed) {
      // Truly enclosed figure: a distinct continuation after the whole board
      // carries a matching surface thumbnail as well as its figure number.
      // It cannot be mistaken for the nearby 2D plot. Reuse the rendered scene
      // (no second WebGL context), preserve all original scene coordinates.
      detached = true
      const occupiedBounds = occupied.reduce(union)
      const { height } = sceneSupplement(graph, width, camera, true)
      placed = { minX: original?.minX ?? bounds.minX,
        minY: occupiedBounds.minY + occupiedBounds.height + 40, width, height }
    }
    occupied.push(placed)
    supplements.set(graph.id, { x: placed.minX, y: placed.minY, width: placed.width,
      height: placed.height, figure: ++figure, ...(detached ? { detached: true } : {}) })
  }

  return { graphs, equations, supplements,
    bounds: occupied.length ? occupied.reduce(union) : { minX: 0, minY: 0, width: 1, height: 1 } }
}
