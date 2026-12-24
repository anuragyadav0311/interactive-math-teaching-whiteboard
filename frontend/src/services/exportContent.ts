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
function nextFree(candidate: SceneRect, occupied: SceneRect[]): SceneRect {
  let minY = candidate.minY
  for (;;) {
    const next = occupied.reduce((bottom, obstacle) => {
      const area = { minX: obstacle.minX - GAP, minY: obstacle.minY - GAP,
        width: obstacle.width + GAP * 2, height: obstacle.height + GAP * 2 }
      return intersect({ ...candidate, minY }, area) ? Math.max(bottom, area.minY + area.height) : bottom
    }, minY)
    if (next === minY) break
    minY = next
  }
  const placed = { ...candidate, minY }
  return placed
}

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
  const original=occupied.length?occupied.reduce(union):null
  let figure=0
  for (const { graph, bounds } of graphs) {
    if (!isScene3DSpec(graph)) continue
    const camera=input.sceneCameras?.[graph.id]
    const width = Math.max(220, bounds.width)
    const { height } = sceneSupplement(graph, width, camera)
    const below={minX:bounds.minX,minY:bounds.minY+bounds.height+GAP,width,height}
    let placed=nextFree(below,occupied)
    // If a neighbour displaces the caption, prefer an adjacent, already
    // available side lane. Never move board objects or widen a PDF just for
    // a caption; matching figure numbers identify a separated continuation.
    if(original && placed.minY>below.minY){
      const sideCandidates=[
        {minX:bounds.minX+bounds.width+GAP,available:original.minX+original.width-bounds.minX-bounds.width-GAP},
        {minX:original.minX,available:bounds.minX-original.minX-GAP},
      ]
      const distance=(rect:SceneRect)=>Math.hypot(
        Math.max(bounds.minX-rect.minX-rect.width,rect.minX-bounds.minX-bounds.width,0),
        Math.max(bounds.minY-rect.minY-rect.height,rect.minY-bounds.minY-bounds.height,0))
      for(const side of sideCandidates){
        const sideWidth=Math.min(width,side.available)
        if(sideWidth<220)continue
        const minX=side.minX<bounds.minX?bounds.minX-GAP-sideWidth:side.minX
        const sideHeight=sceneSupplement(graph,sideWidth,camera).height
        const candidate=nextFree({minX,minY:bounds.minY,width:sideWidth,height:sideHeight},occupied)
        if(candidate.minY+candidate.height<=original.minY+original.height+GAP && distance(candidate)<distance(placed))
          placed=candidate
      }
    }
    occupied.push(placed)
    supplements.set(graph.id, { x: placed.minX, y: placed.minY, width:placed.width, height:placed.height, figure:++figure })
  }

  return { graphs, equations, supplements,
    bounds: occupied.length ? occupied.reduce(union) : { minX: 0, minY: 0, width: 1, height: 1 } }
}
