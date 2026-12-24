import { getCommonBounds } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { SceneCamera } from '../graph3d/spec.ts'
import type { EquationObject } from '../types/board.ts'
import { isGraphSpec, isScene3DSpec, type AnyGraphSpec } from '../types/graph.ts'
import { measureEquationCards } from './equationRaster.ts'
import { detachedGraphLegendHeight, graphBounds, multiGraphLegend, type GraphLegendPlacement } from './graphRaster.ts'
import { sceneViewportGeometry, sceneSupplement, type SupplementPlacement } from './scene3dRaster.ts'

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
  sceneViewportAspects?: Readonly<Record<string, number>>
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
  const graphLegends = new Map<string, GraphLegendPlacement>()
  let legendTag=0
  const original = occupied.length ? occupied.reduce(union) : null
  let figure = 0
  const clear = (candidate: SceneRect, own?:SceneRect) => occupied.every(obstacle => obstacle===own || !intersect(candidate, {
    minX: obstacle.minX - GAP, minY: obstacle.minY - GAP,
    width: obstacle.width + GAP * 2, height: obstacle.height + GAP * 2,
  }))
  const area = (rect: SceneRect) => rect.width * rect.height
  for(const {graph,bounds} of graphs){
    if(!isGraphSpec(graph))continue
    const legend=multiGraphLegend(graph)
    if(!legend||legend.extraHeight===0)continue
    // The original SVG's plot and card coordinates never shrink. Only
    // generated lower rows need additional export space, and that space
    // cannot intrude on another source object or generated detail.
    const extension={minX:bounds.minX,minY:bounds.minY+bounds.height,width:bounds.width,height:legend.extraHeight}
    if(clear(extension,bounds)){
      graphLegends.set(graph.id,{x:extension.minX,y:extension.minY,width:extension.width,height:extension.height,detached:false})
      occupied.push(extension);continue
    }
    const width=Math.max(300,bounds.width),height=detachedGraphLegendHeight(graph,width)
    if(!Number.isFinite(height)||height<=0)throw new Error('Invalid graph legend layout')
    const candidates=[
      {minX:bounds.minX,minY:bounds.minY+bounds.height+GAP,width,height},
      {minX:bounds.minX,minY:bounds.minY-height-GAP,width,height},
      {minX:bounds.minX+bounds.width+GAP,minY:bounds.minY,width,height},
      {minX:bounds.minX-width-GAP,minY:bounds.minY,width,height},
    ].filter(rect=>clear(rect))
    const current=occupied.reduce(union),base=area(current)
    const adjacent=candidates.sort((a,b)=>area(union(current,a))-area(union(current,b)))[0]
    const matching=adjacent&&area(union(current,adjacent))<=base*1.45?adjacent:
      {minX:original?.minX??bounds.minX,minY:current.minY+current.height+40,width,height}
    occupied.push(matching)
    graphLegends.set(graph.id,{x:matching.minX,y:matching.minY,width:matching.width,height:matching.height,detached:true,tag:'G'+(++legendTag)})
  }
  for (const { graph, bounds } of graphs) {
    if (!isScene3DSpec(graph)) continue
    const camera = input.sceneCameras?.[graph.id]
    const width = Math.max(220, bounds.width)
    const make = (minX: number, minY: number, w: number, continuation=true): SceneRect =>
      ({ minX, minY, width: w, height: sceneSupplement(graph, w, camera, continuation).height })
    const bottom = bounds.minY + bounds.height, right = bounds.minX + bounds.width
    const viewport=sceneViewportGeometry(graph,input.sceneViewportAspects?.[graph.id])
    const below = make(bounds.minX, viewport.y+viewport.height, bounds.width, false)
    const headerHeight = sceneSupplement(graph,bounds.width,camera).headerHeight
    const header = { minX: bounds.minX, minY: viewport.y-headerHeight, width: bounds.width, height: headerHeight }
    // A genuine integrated title/plot/footer has exactly the graph width.
    // Both export-only additions must keep normal clearance from all other objects.
    // If it cannot fit, never put an orphaned text box near another graph:
    // reserve a complete titled continuation with a matching scene thumbnail.
    let placed: SceneRect | undefined = clear(below,bounds) && clear(header,bounds) ? below : undefined
    const integrated = Boolean(placed)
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
      const eligible = candidates.filter(candidate=>clear(candidate)).map(candidate => ({ candidate,
        growth: (area(union(occupiedBounds, candidate)) - baseArea) / baseArea,
      })).filter(({growth}) => growth <= .45).sort((a,b) => a.growth - b.growth)
      placed = eligible[0]?.candidate
    }
    if (!placed) {
      // Truly enclosed figure: put a complete matching-scene continuation
      // after the board. The original scene geometry remains untouched.
      const occupiedBounds = occupied.reduce(union)
      const { height } = sceneSupplement(graph, width, camera, true)
      placed = { minX: original?.minX ?? bounds.minX,
        minY: occupiedBounds.minY + occupiedBounds.height + 40, width, height }
    }
    if (integrated) occupied.push(header)
    occupied.push(placed)
    supplements.set(graph.id, { x: placed.minX, y: placed.minY, width: placed.width,
      height: placed.height, figure: ++figure, ...(integrated ? { integrated:true, headerHeight,headerY:header.minY } : { detached:true }) })
  }

  return { graphs, equations, supplements, graphLegends,
    bounds: occupied.length ? occupied.reduce(union) : { minX: 0, minY: 0, width: 1, height: 1 } }
}
