import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { BoardHighlightDraftContext } from '../../graph/boardHighlightDraft.ts'
import { strokeAboveGraph, type BoardProjection, type BoardStroke, type PositionedGraph } from '../../graph/boardStrokes.ts'
import { workspaceInk } from '../../graph/workspaceInk.ts'

interface Props {
  graph: PositionedGraph
  width: number
  height: number
  strokes: readonly BoardStroke[]
  projection?: BoardProjection
}

/** Paint in the plot's existing clipped SVG. It never owns the pointer. */
export function BoardStrokesOnPlot({ graph, width, height, strokes, projection }: Props) {
  const group = useRef<SVGGElement>(null)
  const source = useContext(BoardHighlightDraftContext)
  const draft = useSyncExternalStore(source.subscribe, source.get, source.getServer)
  const showingDraft = draft && strokeAboveGraph(draft, graph)
  const [plot, setPlot] = useState<{ x: number; y: number; sx: number; sy: number }>()
  useLayoutEffect(() => {
    const rect = group.current?.ownerSVGElement?.getBoundingClientRect()
    if (!rect?.width || !rect.height || !projection) return
    const origin = projection.toScene(rect.left, rect.top)
    const next = { ...origin, sx: projection.zoom * width / rect.width, sy: projection.zoom * height / rect.height }
    setPlot(previous => previous?.x === next.x && previous.y === next.y &&
      previous.sx === next.sx && previous.sy === next.sy ? previous : next)
  }, [projection, width, height])

  const visible = showingDraft && draft
    ? [...strokes, { ...draft, source: 'highlighter' as const, opacity: 0.48 }]
    : strokes
  return <g ref={group} aria-hidden="true" pointerEvents="none">
    {projection && plot && visible.map(stroke => {
      const { x, y, sx, sy } = plot
      const points = stroke.points.map(point => ({ x: (point.x - x) * sx, y: (point.y - y) * sy }))
      if (!points.length || points.every(p => p.x < -stroke.width) || points.every(p => p.x > width + stroke.width) ||
          points.every(p => p.y < -stroke.width) || points.every(p => p.y > height + stroke.width)) return null
      // The clipped SVG ends the paint at the plot edge. The board renderer
      // supplies the rest behind the opaque card, so there is no double paint.
      const path = points.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ')
      return <path key={stroke.id} d={path} data-board-stroke={stroke.source} data-board-stroke-id={stroke.id} pointerEvents="none"
        fill="none" stroke={stroke.source === 'ink' ? workspaceInk(stroke.color) : stroke.color}
        strokeWidth={stroke.width} strokeOpacity={stroke.opacity} strokeLinecap="round" strokeLinejoin="round" />
    })}
  </g>
}
