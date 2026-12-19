import {
  sceneCoordsToViewportCoords,
  viewportCoordsToSceneCoords,
} from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { appendHighlightPoint, intersectedGraphPlacements } from '../../graph/boardStrokes.ts'
import type {
  HighlightLayerMap,
  HighlightPoint,
  HighlightStroke,
  StrokeGraphPlacement,
} from '../../types/board.ts'

interface HighlightOverlayProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null
  currentUserId: string
  isDrawActive: boolean
  canHighlight: boolean
  showClassHighlights: boolean
  activeColor: string
  activeWidth?: number
  highlightMap: HighlightLayerMap
  onUpdateMyStrokes: (nextStrokes: HighlightStroke[]) => void
  /** Operation-based commit of one finished stroke (M8.S3, race-safe). */
  onAddMyStroke?: (stroke: HighlightStroke) => void
  graphPlacements?: StrokeGraphPlacement[]
  /** True while the shared eraser is active and this participant may erase highlights. */
  eraseActive?: boolean
  /** Writers keep Excalidraw's own eraser; highlight-only participants erase here. */
  canEdit?: boolean
  canEraseOthers?: boolean
  onErasePeerStroke?: (ownerId: string, strokeId: string) => void
}

/** Upper bound on one stroke's stored geometry (matches the server cap). */
export { appendHighlightPoint, MAX_HIGHLIGHT_POINTS } from '../../graph/boardStrokes.ts'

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

function highlightHit(
  stroke: HighlightStroke,
  point: HighlightPoint,
  zoom: number,
): boolean {
  const tolerance = Math.max(4, stroke.width) / 2 + 8 / Math.max(0.1, zoom)
  const points = stroke.points
  if (points.length === 1) {
    return Math.hypot(points[0].x - point.x, points[0].y - point.y) <= tolerance
  }
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]
    const end = points[index]
    const dx = end.x - start.x
    const dy = end.y - start.y
    const lengthSq = dx * dx + dy * dy
    const t = lengthSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq))
    const cx = start.x + dx * t
    const cy = start.y + dy * t
    if (Math.hypot(point.x - cx, point.y - cy) <= tolerance) return true
  }
  return false
}

export function HighlightOverlay({
  excalidrawAPI,
  currentUserId,
  isDrawActive,
  canHighlight,
  showClassHighlights,
  activeColor,
  activeWidth = 14,
  highlightMap,
  onUpdateMyStrokes,
  onAddMyStroke,
  graphPlacements = [],
  eraseActive = false,
  canEdit = true,
  canEraseOthers = false,
  onErasePeerStroke,
}: HighlightOverlayProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [draftStroke, setDraftStroke] = useState<HighlightStroke | null>(null)
  const draftRef = useRef<HighlightStroke | null>(null)
  const heldPointer = useRef<number | null>(null)
  const [, setCameraTick] = useState(0)
  const erasedOwn = useRef<Set<string>>(new Set())
  const erasedPeers = useRef<Set<string>>(new Set())
  const erasePointer = useRef<number | null>(null)

  const latest = useRef({
    excalidrawAPI,
    currentUserId,
    highlightMap,
    onUpdateMyStrokes,
    onAddMyStroke,
    canEraseOthers,
    onErasePeerStroke,
  })
  latest.current = {
    excalidrawAPI,
    currentUserId,
    highlightMap,
    onUpdateMyStrokes,
    onAddMyStroke,
    canEraseOthers,
    onErasePeerStroke,
  }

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

  const eraseAt = (clientX: number, clientY: number) => {
    const api = latest.current.excalidrawAPI
    if (!api) return
    const appState = api.getAppState()
    const scenePoint = viewportCoordsToSceneCoords(
      { clientX, clientY },
      {
        zoom: appState.zoom,
        offsetLeft: appState.offsetLeft,
        offsetTop: appState.offsetTop,
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
      },
    )
    const zoom = appState.zoom.value
    const layers = latest.current.highlightMap
    const ownerId = latest.current.currentUserId
    const mine = layers[ownerId]?.strokes ?? []
    const ownHits = mine.filter(
      (stroke) =>
        !stroke.graphId &&
        !erasedOwn.current.has(stroke.id) &&
        highlightHit(stroke, scenePoint, zoom),
    )
    if (ownHits.length > 0) {
      ownHits.forEach((stroke) => erasedOwn.current.add(stroke.id))
      if (latest.current.onErasePeerStroke) ownHits.forEach((stroke) => latest.current.onErasePeerStroke?.(ownerId, stroke.id))
      else latest.current.onUpdateMyStrokes(mine.filter((stroke) => !erasedOwn.current.has(stroke.id)))
    }
    if (latest.current.canEraseOthers && latest.current.onErasePeerStroke) {
      for (const layer of Object.values(layers)) {
        if (layer.userId === ownerId) continue
        for (const stroke of layer.strokes) {
          if (stroke.graphId) continue
          if (erasedPeers.current.has(stroke.id)) continue
          if (!highlightHit(stroke, scenePoint, zoom)) continue
          erasedPeers.current.add(stroke.id)
          latest.current.onErasePeerStroke(layer.userId, stroke.id)
        }
      }
    }
  }
  const eraseAtRef = useRef(eraseAt)
  eraseAtRef.current = eraseAt

  const interactive = isDrawActive && canHighlight
  const erasingHere = eraseActive && !canEdit

  useEffect(() => {
    const svg = svgRef.current
    if (!interactive && !erasingHere && heldPointer.current !== null) {
      const pointer = heldPointer.current
      heldPointer.current = null
      if (svg?.hasPointerCapture(pointer)) svg.releasePointerCapture(pointer)
      setDraftStroke(null)
    }
    if (!eraseActive) {
      erasePointer.current = null
      erasedOwn.current = new Set()
      erasedPeers.current = new Set()
    }
  }, [interactive, erasingHere, eraseActive])

  useEffect(() => {
    const cancel = () => {
      const svg = svgRef.current
      const pointer = heldPointer.current
      heldPointer.current = null
      draftRef.current = null
      erasePointer.current = null
      setDraftStroke(null)
      if (svg && pointer !== null && svg.hasPointerCapture(pointer)) {
        svg.releasePointerCapture(pointer)
      }
    }
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [])

  useEffect(() => {
    if (!eraseActive || !canEdit) return
    const begin = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || erasePointer.current !== null) return
      const target = event.target as Element | null
      if (!target?.closest('.whiteboard-canvas-host')) return
      if (
        target.closest(
          '.graph-card, .equation-card, .math-toolbar, button, input, select, textarea, a, [role="menu"], [role="dialog"]',
        )
      ) {
        return
      }
      erasePointer.current = event.pointerId
      erasedOwn.current = new Set()
      erasedPeers.current = new Set()
      eraseAtRef.current(event.clientX, event.clientY)
    }
    const move = (event: globalThis.PointerEvent) => {
      if (erasePointer.current !== event.pointerId) return
      eraseAtRef.current(event.clientX, event.clientY)
    }
    const end = (event: globalThis.PointerEvent) => {
      if (erasePointer.current !== event.pointerId) return
      erasePointer.current = null
      erasedOwn.current = new Set()
      erasedPeers.current = new Set()
    }
    window.addEventListener('pointerdown', begin, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', end, true)
    window.addEventListener('lostpointercapture', end, true)
    return () => {
      window.removeEventListener('pointerdown', begin, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', end, true)
      window.removeEventListener('lostpointercapture', end, true)
      erasePointer.current = null
      erasedOwn.current = new Set()
      erasedPeers.current = new Set()
    }
  }, [eraseActive, canEdit])

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (erasingHere) {
      if (event.button !== 0 || heldPointer.current !== null) return
      heldPointer.current = event.pointerId
      event.currentTarget.setPointerCapture(event.pointerId)
      event.preventDefault()
      event.stopPropagation()
      erasedOwn.current = new Set()
      erasedPeers.current = new Set()
      eraseAt(event.clientX, event.clientY)
      return
    }
    if (!interactive || event.button !== 0 || heldPointer.current !== null) return
    const scenePt = toScenePoint(event.clientX, event.clientY)
    if (!scenePt) return

    heldPointer.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    const next: HighlightStroke = {
      id: `hl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      color: activeColor,
      width: activeWidth,
      points: [scenePt],
      createdAt: Date.now(),
      aboveGraphs: graphPlacements,
    }
    draftRef.current = next
    setDraftStroke(next)
  }

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (erasingHere) {
      if (heldPointer.current !== event.pointerId) return
      event.preventDefault()
      event.stopPropagation()
      eraseAt(event.clientX, event.clientY)
      return
    }
    if (!interactive || heldPointer.current !== event.pointerId) return
    const scenePt = toScenePoint(event.clientX, event.clientY)
    if (!scenePt) return

    // Read and write the ref, not React state: rapid samples in one frame must
    // all land in the same stroke regardless of render timing.
    const prev = draftRef.current
    if (!prev) return
    const points = appendHighlightPoint(prev.points, scenePt)
    if (points === prev.points) return
    const next = { ...prev, points }
    draftRef.current = next
    setDraftStroke(next)
  }

  const cancelDraftStroke = (event: PointerEvent<SVGSVGElement>) => {
    if (heldPointer.current !== event.pointerId) return
    heldPointer.current = null
    draftRef.current = null
    setDraftStroke(null)
    erasedOwn.current = new Set()
    erasedPeers.current = new Set()
  }

  const commitDraftStroke = (event: PointerEvent<SVGSVGElement>) => {
    if (heldPointer.current !== event.pointerId) return
    if (erasingHere) {
      cancelDraftStroke(event)
      return
    }
    const draft = draftRef.current
    heldPointer.current = null
    draftRef.current = null
    setDraftStroke(null)
    erasedOwn.current = new Set()
    erasedPeers.current = new Set()
    if (!interactive || !draft) return
    const end = toScenePoint(event.clientX, event.clientY)
    const points = end ? appendHighlightPoint(draft.points, end, 0.5) : draft.points
    const finalStroke: HighlightStroke = {
      ...draft, points, aboveGraphs: intersectedGraphPlacements(points, draft.aboveGraphs ?? []),
    }
    const current = latest.current
    if (current.onAddMyStroke) {
      // Operation-based: one stroke upserted by id. Concurrent quick strokes
      // can no longer overwrite each other with a stale whole-list snapshot.
      current.onAddMyStroke(finalStroke)
      return
    }
    const existing = current.highlightMap[current.currentUserId]?.strokes ?? []
    const replaced = existing.some((item) => item.id === finalStroke.id)
    current.onUpdateMyStrokes(
      replaced
        ? existing.map((item) => (item.id === finalStroke.id ? finalStroke : item))
        : [...existing, finalStroke],
    )
  }

  const zoomValue = excalidrawAPI ? excalidrawAPI.getAppState().zoom.value : 1

  /**
   * A stroke anchored to a graph is rendered by that graph's card, in the graph's
   * own coordinates. Drawing it here as well would place it at the wrong spot —
   * its points are data units, not scene units — and would put it *under* the card
   * (this overlay is at z-index 2, the graph layer at 7).
   */
  const layersToRender = useMemo(() => Object.values(highlightMap)
    .filter((layer) => {
      if (layer.userId === currentUserId) return true
      return showClassHighlights
    })
    .map((layer) => ({
      ...layer,
      strokes: layer.strokes.filter((stroke) => !stroke.graphId),
    }))
    .filter((layer) => layer.strokes.length > 0), [highlightMap, currentUserId, showClassHighlights])

  return (
    <svg
      ref={svgRef}
      className={[
        'highlight-overlay-svg',
        interactive || erasingHere ? 'is-interactive' : '',
        erasingHere ? 'is-erasing' : '',
      ]
        .filter(Boolean)
        .join(' ')}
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
                  data-highlight-stroke-id={stroke.id}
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
