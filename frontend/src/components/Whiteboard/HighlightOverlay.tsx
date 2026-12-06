import {
  sceneCoordsToViewportCoords,
  viewportCoordsToSceneCoords,
} from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type {
  HighlightLayerMap,
  HighlightPoint,
  HighlightStroke,
} from '../../types/board.ts'

interface HighlightOverlayProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null
  currentUserId: string
  isDrawActive: boolean
  canHighlight: boolean
  showClassHighlights: boolean
  activeColor: string
  highlightMap: HighlightLayerMap
  onUpdateMyStrokes: (nextStrokes: HighlightStroke[]) => void
}

function buildSvgPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return ''
  if (points.length === 1) {
    const p = points[0]
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.1).toFixed(1)} ${(p.y + 0.1).toFixed(1)}`
  }
  return points
    .map((p, index) => `${index === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ')
}

export function HighlightOverlay({
  excalidrawAPI,
  currentUserId,
  isDrawActive,
  canHighlight,
  showClassHighlights,
  activeColor,
  highlightMap,
  onUpdateMyStrokes,
}: HighlightOverlayProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [draftStroke, setDraftStroke] = useState<HighlightStroke | null>(null)
  const heldPointer = useRef<number | null>(null)
  const [, setCameraTick] = useState(0)

  useEffect(() => {
    if (!excalidrawAPI) return
    const unsubscribe = excalidrawAPI.onScrollChange(() => {
      setCameraTick((t) => t + 1)
    })
    return () => unsubscribe()
  }, [excalidrawAPI])

  const toScenePoint = (clientX: number, clientY: number): HighlightPoint | null => {
    if (!excalidrawAPI) return null
    const appState = excalidrawAPI.getAppState()
    return viewportCoordsToSceneCoords(
      { clientX, clientY },
      {
        zoom: appState.zoom,
        offsetLeft: appState.offsetLeft,
        offsetTop: appState.offsetTop,
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
      },
    )
  }

  const toLocalSvgPoint = (scenePoint: HighlightPoint): { x: number; y: number } => {
    if (!excalidrawAPI) return scenePoint
    const appState = excalidrawAPI.getAppState()
    const vp = sceneCoordsToViewportCoords(
      { sceneX: scenePoint.x, sceneY: scenePoint.y },
      {
        zoom: appState.zoom,
        offsetLeft: appState.offsetLeft,
        offsetTop: appState.offsetTop,
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
      },
    )
    return {
      x: vp.x - appState.offsetLeft,
      y: vp.y - appState.offsetTop,
    }
  }

  const interactive = isDrawActive && canHighlight

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (!interactive || event.button !== 0 || heldPointer.current !== null) return
    const scenePt = toScenePoint(event.clientX, event.clientY)
    if (!scenePt) return

    heldPointer.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraftStroke({
      id: `hl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      color: activeColor,
      width: 14,
      points: [scenePt],
    })
  }

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!interactive || heldPointer.current !== event.pointerId || !draftStroke) return
    const scenePt = toScenePoint(event.clientX, event.clientY)
    if (!scenePt) return

    setDraftStroke((prev) => {
      if (!prev) return null
      const last = prev.points[prev.points.length - 1]
      if (last && Math.hypot(scenePt.x - last.x, scenePt.y - last.y) < 2) {
        return prev
      }
      return {
        ...prev,
        points: [...prev.points.slice(0, 499), scenePt],
      }
    })
  }

  const cancelDraftStroke = (event: PointerEvent<SVGSVGElement>) => {
    if (heldPointer.current !== event.pointerId) return
    heldPointer.current = null
    setDraftStroke(null)
  }

  const commitDraftStroke = (event: PointerEvent<SVGSVGElement>) => {
    if (heldPointer.current !== event.pointerId) return
    cancelDraftStroke(event)
    if (!interactive || !draftStroke) return
    const existing = highlightMap[currentUserId]?.strokes ?? []
    const end = toScenePoint(event.clientX, event.clientY)
    onUpdateMyStrokes([...existing, {
      ...draftStroke,
      points: end ? [...draftStroke.points.slice(0, 499), end] : draftStroke.points,
    }])
  }

  const zoomValue = excalidrawAPI ? excalidrawAPI.getAppState().zoom.value : 1

  /**
   * A stroke anchored to a graph is rendered by that graph's card, in the graph's
   * own coordinates. Drawing it here as well would place it at the wrong spot —
   * its points are data units, not scene units — and would put it *under* the card
   * (this overlay is at z-index 2, the graph layer at 7).
   */
  const layersToRender = Object.values(highlightMap)
    .filter((layer) => {
      if (layer.userId === currentUserId) return true
      return showClassHighlights
    })
    .map((layer) => ({
      ...layer,
      strokes: layer.strokes.filter((stroke) => !stroke.graphId),
    }))
    .filter((layer) => layer.strokes.length > 0)

  return (
    <svg
      ref={svgRef}
      className={
        interactive
          ? 'highlight-overlay-svg is-interactive'
          : 'highlight-overlay-svg'
      }
      aria-label="Participant personal highlight overlay"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={commitDraftStroke}
      onPointerCancel={cancelDraftStroke}
      onLostPointerCapture={cancelDraftStroke}
    >
      {layersToRender.map((layer) => (
        <g key={layer.userId}>
          {layer.strokes.map((stroke, idx) => {
            const localPoints = stroke.points.map(toLocalSvgPoint)
            const pathD = buildSvgPath(localPoints)
            if (!pathD) return null
            const firstPt = localPoints[0]
            return (
              <g key={stroke.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={Math.max(4, stroke.width * zoomValue)}
                  strokeOpacity={0.42}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {layer.userId !== currentUserId && idx === layer.strokes.length - 1 && firstPt ? (
                  <text
                    x={firstPt.x}
                    y={Math.max(14, firstPt.y - 10)}
                    className="highlight-author-tag"
                  >
                    {layer.userName}
                  </text>
                ) : null}
              </g>
            )
          })}
        </g>
      ))}

      {draftStroke ? (
        <path
          d={buildSvgPath(draftStroke.points.map(toLocalSvgPoint))}
          fill="none"
          stroke={draftStroke.color}
          strokeWidth={Math.max(4, draftStroke.width * zoomValue)}
          strokeOpacity={0.48}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  )
}
