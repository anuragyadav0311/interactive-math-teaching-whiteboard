import { useClassPresentation } from '../../store/classInspection.ts'
import type { BoardProjection, BoardStroke, PositionedGraph } from '../../graph/boardStrokes.ts'
import { BoardStrokesOnPlot } from './BoardStrokesOnPlot.tsx'
import { workspaceInk } from '../../graph/workspaceInk.ts'
import { appendHighlightPoint, intersectedGraphPlacements, MAX_HIGHLIGHT_POINTS } from '../../graph/boardStrokes.ts'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ANNOTATION_LIMITS,
  annotationPath,
  arrowHead,
  canProject,
  draftFromGesture,
  findAnnotationAt,
  newAnnotationId,
  textAnchor,
  toData,
  toLocal,
  type LocalPoint,
} from '../../graph/annotations.ts'
import type { AnnotationDraft, AnnotationKind, GraphAnnotation, GraphView } from '../../types/graph.ts'
import type { HighlightStroke, StrokeGraphPlacement } from '../../types/board.ts'

/**
 * Every tool a teacher can hold over a graph.
 *
 * `laser` and `eraser` are gestures, not stored kinds: the eraser removes while
 * the laser paints a transient trail above the whole board. `highlight` is the
 * one tool a participant without write permission gets, because it is
 * non-destructive.
 */
export type AnnotationTool =
  | 'select'
  | 'pen'
  | 'highlight'
  | 'laser'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'ellipse'
  | 'text'
  | 'eraser'

interface GraphAnnotationLayerProps {
  graphId: string
  placement: PositionedGraph['placement']
  view: GraphView
  /** Plot size in scene units. */
  width: number
  height: number
  /** Board zoom, so a client-space pointer becomes a plot-local pixel. */
  scale: number
  /** Durable marks for this graph. */
  annotations: readonly GraphAnnotation[]
  /** This participant's own ephemeral strokes, already anchored to this graph. */
  myStrokes: readonly HighlightStroke[]
  /** Other participants' ephemeral strokes, anchored to this graph. */
  peerStrokes: readonly { userId: string; userName: string; stroke: HighlightStroke }[]
  /** Write permission: every tool, and durable results. */
  canAnnotate: boolean
  /** Highlight permission: the highlighter and the laser, never durable. */
  canHighlight: boolean
  /** True while the board is in highlighter mode. */
  isHighlightActive: boolean
  canEraseOthers?: boolean
  onErasePeerStroke?: (ownerId: string, strokeId: string) => void
  currentUserId?: string
  tool: AnnotationTool
  color: string
  strokeWidth: number
  onAdd: (draft: AnnotationDraft) => void
  onErase: (annotationId: string) => void
  selectedMarkId: string | null
  /** True for the select tool: marks take the pointer, the rest of the plot does not. */
  selecting?: boolean
  onSelectMark: (id: string | null) => void
  onEditMark: (before: GraphAnnotation, draft: AnnotationDraft) => void
  canManage: (mark: GraphAnnotation) => boolean
  onUpdateMyStrokes: (strokes: HighlightStroke[]) => void
  /** Operation-based highlighter commit (M8.S3, race-safe). */
  onAddMyStroke?: (stroke: HighlightStroke) => void
  boardStrokes: readonly BoardStroke[]
  graphPlacements?: StrokeGraphPlacement[]
  boardProjection?: BoardProjection
}

interface Draft {
  kind: AnnotationKind
  points: LocalPoint[]
}

/**
 * The annotation surface: an SVG the exact size of the plot, above the curves.
 *
 * It exists because Excalidraw cannot draw here. The graph layer is a DOM overlay
 * *above* Excalidraw's canvas (z-index 7 against 1/2), the plot is opaque, and an
 * editable card captures the pointer — so a stroke drawn with an Excalidraw tool
 * would be painted behind the graph and would never see the pointer in the first
 * place. Routing events into Excalidraw would mean making the plot translucent
 * (unreadable) or promoting the canvas above the cards (which would eat every
 * click aimed at a card, since the canvas is one element with no per-card hit
 * regions). See docs/graphs.md §6a for the full comparison.
 *
 * So the tools live here, and they store **graph data coordinates**. That single
 * choice is what makes a mark follow its curve through a pan, a zoom, a resize and
 * a move: there is no pixel offset to keep in sync, only a projection.
 */
export function GraphAnnotationLayer({
  graphId,
  placement,
  view,
  width,
  height,
  scale,
  annotations,
  myStrokes,
  peerStrokes,
  canAnnotate,
  canHighlight,
  isHighlightActive,
  canEraseOthers = false,
  onErasePeerStroke,
  currentUserId,
  tool,
  color,
  strokeWidth,
  onAdd,
  onErase,
  selectedMarkId,
  selecting,
  onSelectMark,
  onEditMark,
  canManage,
  onUpdateMyStrokes,
  onAddMyStroke,
  boardStrokes,
  graphPlacements = [],
  boardProjection,
}: GraphAnnotationLayerProps) {
  const presentation=useClassPresentation()
  const previewSender=useRef(presentation.preview)
  const previousPreviewAt=useRef(0)
  useEffect(()=>{previewSender.current=presentation.preview},[presentation.preview])
  const [draft, setDraft] = useState<Draft | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const [moved, setMoved] = useState<GraphAnnotation | null>(null)
  const active = useRef<{
    id: number
    markId:string
    tool: AnnotationTool
    erased: Set<string>
    erasedOwn: Set<string>
    erasedPeers: Set<string>
    placements: StrokeGraphPlacement[]
    move?: { mark: GraphAnnotation; start: LocalPoint }
  } | null>(null)
  const [pendingText, setPendingText] = useState<{ at: LocalPoint; value: string } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  /**
   * Highlighter mode is the participant path.
   *
   * A participant without write permission cannot choose a tool, so the board's
   * existing highlighter mode decides for them — the same gesture that highlights
   * the rest of the board highlights a graph, and it is captured here so the stroke
   * is anchored to the graph rather than to the board behind it.
   */
  const highlighting = (tool === 'highlight' || (tool === 'select' && isHighlightActive)) && canHighlight
  const effectiveTool: AnnotationTool = highlighting ? 'highlight' : tool
  const ephemeral = effectiveTool === 'highlight' || effectiveTool === 'laser'
  /**
   * The laser takes the pointer here only to keep the plot from panning under
   * it: the trail itself is painted above the whole board by the laser overlay,
   * which is the one renderer for the board, the plots and an expanded graph.
   */
  const laserCapture = effectiveTool === 'laser' && canHighlight
  const erasing = effectiveTool === 'eraser' && (canAnnotate || canHighlight)
  const drawing = (canAnnotate || highlighting || laserCapture || erasing) && (!ephemeral || canHighlight)

  useEffect(() => {
    const cancel = () => {
      const pointerId = active.current?.id
      if(pointerId!==undefined)previewSender.current(null,graphId)
      active.current = null
      draftRef.current = null
      setDraft(null)
      setMoved(null)
      setPendingText(null)
      if (pointerId !== undefined && svgRef.current?.hasPointerCapture(pointerId)) {
        svgRef.current.releasePointerCapture(pointerId)
      }
    }
    cancel()
    window.addEventListener('blur', cancel)
    return () => {window.removeEventListener('blur', cancel);if(active.current)previewSender.current(null,graphId)}
  }, [drawing, effectiveTool, canAnnotate, canHighlight,graphId])
  const size = { width, height }
  const projectable = canProject(view)

  const localFromEvent = (event: { clientX: number; clientY: number }): LocalPoint | null => {
    const element = svgRef.current
    if (!element) return null
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1
    return {
      x: (event.clientX - rect.left) / safeScale,
      y: (event.clientY - rect.top) / safeScale,
    }
  }

  const commit = (points: LocalPoint[], kind: AnnotationKind, text?: string, markId?:string) => {
    const built = draftFromGesture({
      graphId,
      kind,
      color,
      width: strokeWidth,
      points,
      view,
      size,
      text,
    })
    if (built) onAdd(markId?{...built,id:markId}:built)
  }

  const setGestureDraft = (next: Draft | null) => {
    draftRef.current = next
    setDraft(next)
    const gesture=active.current
    if(next&&gesture&&(next.kind==='highlight'?canHighlight:canAnnotate)&&next.kind!=='text'){
      const now=Date.now()
      if(now-previousPreviewAt.current<125)return
      // Resample before data-space conversion, not after: thousands of local
      // stroke points must not turn an 8 Hz preview into per-move O(n) work.
      const points=next.points.length<=64?next.points:Array.from({length:64},(_,i)=>next.points[Math.round(i*(next.points.length-1)/63)])
      if(!points.some(point=>point.x!==points[0].x||point.y!==points[0].y))return
      const built=draftFromGesture({graphId,kind:next.kind,color,width:strokeWidth,points,view,size})
      if(built){previousPreviewAt.current=now;previewSender.current({...built,id:gesture.markId},graphId)}
    }
  }

  const resetGesture = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (active.current?.id !== event.pointerId) return
    previewSender.current(null,graphId)
    active.current = null
    setGestureDraft(null)
    setMoved(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const erase = (point: LocalPoint, gesture: NonNullable<typeof active.current>) => {
    // A highlight-only participant cannot erase durable board or graph marks.
    if (canAnnotate) {
      const hit = findAnnotationAt(annotations, point, view, size, 6)
      if (hit && !gesture.erased.has(hit.id)) {
        gesture.erased.add(hit.id)
        onErase(hit.id)
      }
    }
    const ownHits = myStrokes.filter(
      (stroke) => !gesture.erasedOwn.has(stroke.id) && highlightHit(stroke, point, view, size),
    )
    if (ownHits.length > 0) {
      ownHits.forEach((stroke) => gesture.erasedOwn.add(stroke.id))
      if (onErasePeerStroke && currentUserId) ownHits.forEach((stroke) => onErasePeerStroke(currentUserId, stroke.id))
      else onUpdateMyStrokes(myStrokes.filter((stroke) => !gesture.erasedOwn.has(stroke.id)))
    }
    if (canEraseOthers && onErasePeerStroke) {
      for (const peer of peerStrokes) {
        if (gesture.erasedPeers.has(peer.stroke.id)) continue
        if (!highlightHit(peer.stroke, point, view, size)) continue
        gesture.erasedPeers.add(peer.stroke.id)
        onErasePeerStroke(peer.userId, peer.stroke.id)
      }
    }
  }

  const positionMark = (mark: GraphAnnotation, from: LocalPoint, to: LocalPoint): GraphAnnotation => {
    const start = toData(from, view, size)
    const end = toData(to, view, size)
    const bound = ANNOTATION_LIMITS.maxCoordinate
    const xs = mark.points.map(([x]) => x)
    const ys = mark.points.map(([, y]) => y)
    const dx = Math.max(-bound - Math.min(...xs), Math.min(bound - Math.max(...xs), end.x - start.x))
    const dy = Math.max(-bound - Math.min(...ys), Math.min(bound - Math.max(...ys), end.y - start.y))
    return { ...mark, points: mark.points.map(([x, y]) => [x + dx, y + dy]) }
  }

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (active.current || event.button !== 0 || !projectable) return
    if (!drawing && !(selecting && effectiveTool === 'select')) return
    event.stopPropagation()
    event.preventDefault()
    const point = localFromEvent(event)
    if (!point) return
    active.current = {
      id: event.pointerId,
      markId:newAnnotationId(),
      tool: effectiveTool,
      erased: new Set(),
      erasedOwn: new Set(),
      erasedPeers: new Set(),
      placements: graphPlacements,
    }
    event.currentTarget.setPointerCapture(event.pointerId)

    if (effectiveTool === 'select') {
      const hit = findAnnotationAt(annotations, point, view, size, 6)
      onSelectMark(hit?.id ?? null)
      if (hit && canManage(hit)) active.current.move = { mark: hit, start: point }
      return
    }
    if (effectiveTool === 'eraser') return erase(point, active.current)
    if (effectiveTool === 'laser') return
    if (effectiveTool === 'text') {
      setPendingText({ at: point, value: '' })
      return
    }
    setGestureDraft({ kind: effectiveTool, points: [point, point] })
  }

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const gesture = active.current
    if (!gesture || gesture.id !== event.pointerId) return
    if (!drawing && !(selecting && gesture.tool === 'select')) return resetGesture(event)
    if (gesture.tool !== effectiveTool) return resetGesture(event)
    const point = localFromEvent(event)
    if (!point) return

    if (effectiveTool === 'select' && gesture.move) {
      const { mark, start } = gesture.move
      if (Math.hypot(point.x - start.x, point.y - start.y) >= 2) setMoved(positionMark(mark, start, point))
      return
    }
    if (effectiveTool === 'eraser') return erase(point, gesture)
    if (effectiveTool === 'laser') return
    const pending = draftRef.current
    if (!pending) return
    if (pending.kind === 'pen' || pending.kind === 'highlight') {
      const last = pending.points[pending.points.length - 1]
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1.5) return
      const appended = appendHighlightPoint(pending.points, point, 1.5, MAX_HIGHLIGHT_POINTS)
      if (appended !== pending.points) setGestureDraft({ ...pending, points: appended })
    } else {
      setGestureDraft({ ...pending, points: [pending.points[0], point] })
    }
  }

  const finish = (event: ReactPointerEvent<SVGSVGElement>) => {
    const gesture = active.current
    if (!gesture || gesture.id !== event.pointerId) return
    const pending = draftRef.current
    const end = localFromEvent(event)
    resetGesture(event)
    if (!end || gesture.tool !== effectiveTool) return
    if (!drawing && !(selecting && gesture.tool === 'select')) return

    if (gesture.move) {
      const { mark, start } = gesture.move
      if (canManage(mark) && Math.hypot(end.x - start.x, end.y - start.y) >= 2) {
        const { id, graphId, kind, color, width, points, text } = positionMark(mark, start, end)
        onEditMark(mark, { id, graphId, kind, color, width, points, text })
      }
      return
    }
    if (!pending) return
    const { kind } = pending
    const points = kind === 'pen' || kind === 'highlight'
      ? appendHighlightPoint(pending.points, end, 0.5, MAX_HIGHLIGHT_POINTS) : [pending.points[0], end]
    if (kind === 'highlight') {
      const samples = points.slice(0, MAX_HIGHLIGHT_POINTS)
      const rect = svgRef.current?.getBoundingClientRect()
      // Crossing strokes use board coordinates from end to end. Fully contained
      // strokes stay attached to the plot's mathematical data.
      const crosses = rect && boardProjection && samples.some(({ x, y }) => x < 0 || x > width || y < 0 || y > height)
      const dataPoints = crosses
        ? samples.map(({ x, y }) => boardProjection.toScene(rect.left + x * scale, rect.top + y * scale))
        : samples.map((point) => toData(point, view, size))
      const stroke: HighlightStroke = {
        id: newAnnotationId(), color, width: strokeWidth, points: dataPoints, createdAt: Date.now(),
        ...(crosses ? { aboveGraphs: intersectedGraphPlacements(dataPoints, gesture.placements) } : { graphId }),
      }
      if (onAddMyStroke) {
        onAddMyStroke(stroke)
        return
      }
      const replaced = myStrokes.some((item) => item.id === stroke.id)
      onUpdateMyStrokes(replaced
        ? myStrokes.map((item) => (item.id === stroke.id ? stroke : item))
        : [...myStrokes, stroke])
      return
    }
    if (canAnnotate) commit(points, kind,undefined,gesture.markId)
  }

  const submitText = () => {
    if (!pendingText) return
    const { at, value } = pendingText
    setPendingText(null)
    const text = value.trim()
    if (!text || !canAnnotate || effectiveTool !== 'text') return
    commit([at], 'text', text)
  }

  const toolLabel =
    effectiveTool === 'laser' ? 'laser pointer' : effectiveTool === 'eraser' ? 'eraser' : effectiveTool

  return (
    <>
      <svg
        ref={svgRef}
        data-laser-space="graph-data"
        data-laser-graph-id={graphId}
        data-laser-view={[view.xMin, view.xMax, view.yMin, view.yMax].join(',')}
        className={`graph-annotation-svg${drawing ? ' is-drawing' : ''}${selecting && !drawing ? ' is-selecting' : ''}`}
        viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
        preserveAspectRatio="none"
        aria-label={
          drawing
            ? `Graph annotations, ${toolLabel} tool active`
            : 'Graph annotations'
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finish}
        onPointerCancel={resetGesture}
        onLostPointerCapture={resetGesture}
      >
        <BoardStrokesOnPlot graph={{ id: graphId, placement }}
          width={width} height={height} strokes={boardStrokes} projection={boardProjection} />
        {annotations.map((stored) => {
          const annotation = drawing && effectiveTool === 'select' && moved?.id === stored.id ? moved : stored
          const d = annotationPath(annotation, view, size)
          if (!d) return null
          if (annotation.kind === 'text') {
            const anchor = textAnchor(annotation, view, size)
            return (
              <text
                key={annotation.id}
                // A label is a mark like any other: it carries its identity so the
                // DOM and the model agree about what is on the plot. Leaving these
                // off made a text label the one kind that could not be named from
                // the outside — invisible to the eraser's DOM-facing cousins and to
                // anything that asks "what marks are on this graph?".
                data-annotation-id={annotation.id}
                data-kind={annotation.kind}
                data-selected={annotation.id === selectedMarkId || undefined}
                data-annotation-revision={annotation.revision ?? 0}
                x={anchor.x}
                y={anchor.y}
                fill={annotation.color}
                fontSize={Math.max(11, annotation.width)}
                fontFamily="system-ui, sans-serif"
                paintOrder="stroke"
                stroke="#ffffff"
                strokeWidth={3}
                strokeLinejoin="round"
              >
                {annotation.text}
              </text>
            )
          }
          return (
            <g key={annotation.id} data-annotation-id={annotation.id} data-kind={annotation.kind}
              data-selected={annotation.id === selectedMarkId || undefined} data-annotation-revision={annotation.revision ?? 0}>
              <path
                d={d}
                fill="none"
                stroke={annotation.kind === 'highlight' ? annotation.color : workspaceInk(annotation.color)}
                strokeWidth={annotation.width}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={annotation.kind === 'highlight' ? 0.4 : 1}
              />
              {annotation.kind === 'arrow' ? (
                <path
                  d={arrowHead(annotation, view, size)}
                  fill="none"
                  stroke={workspaceInk(annotation.color)}
                  strokeWidth={annotation.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
            </g>
          )
        })}

        {Object.values(presentation.previews).flatMap(({mark})=>{
          if(mark.graphId!==graphId || (mark.coordinateSpace!==undefined&&mark.coordinateSpace!=='graph-data') || annotations.some(a=>a.id===mark.id))return []
          const d=annotationPath(mark,view,size)
          return d?[<g key={mark.id} data-graph-preview={mark.id} pointerEvents="none" opacity={mark.kind==='highlight'?.42:.82}>
            <path d={d} fill="none" stroke={mark.kind==='highlight'?mark.color:workspaceInk(mark.color)} strokeWidth={mark.width} strokeLinecap="round" strokeLinejoin="round"/>
            {mark.kind==='arrow'&&<path d={arrowHead(mark,view,size)} fill="none" stroke={workspaceInk(mark.color)} strokeWidth={mark.width}/>}
          </g>]:[]
        })}
        {peerStrokes.map(({ userId, userName, stroke }) => (
          <path
            key={`${userId}:${stroke.id}`}
            data-highlight-stroke-id={stroke.id}
            d={strokePath(stroke, view, size)}
            fill="none"
            stroke={stroke.color}
            strokeWidth={Math.max(4, stroke.width)}
            strokeOpacity={0.42}
            strokeLinecap="round"
            strokeLinejoin="round"
            data-peer-highlight={userName}
          />
        ))}

        {myStrokes.map((stroke) => (
          <path
            key={stroke.id}
            data-highlight-stroke-id={stroke.id}
            d={strokePath(stroke, view, size)}
            fill="none"
            stroke={stroke.color}
            strokeWidth={Math.max(4, stroke.width)}
            strokeOpacity={0.48}
            strokeLinecap="round"
            strokeLinejoin="round"
            data-my-highlight="true"
          />
        ))}

        {draft && drawing && draft.kind === effectiveTool ? (
          <path
            d={draftPath(draft, view, size)}
            fill="none"
            stroke={draft.kind === 'highlight' ? color : workspaceInk(color)}
            strokeWidth={strokeWidth}
            strokeOpacity={draft.kind === 'highlight' ? 0.4 : 0.85}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={draft.kind === 'pen' || draft.kind === 'highlight' ? undefined : '4 3'}
          />
        ) : null}
      </svg>

      {pendingText && canAnnotate && effectiveTool === 'text' ? (
        <input
          className="graph-annotation-text-input"
          style={{ left: `${pendingText.at.x}px`, top: `${pendingText.at.y}px` }}
          value={pendingText.value}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- the input exists only
          // because the user just clicked where the label goes.
          autoFocus
          maxLength={200}
          aria-label="Annotation text"
          placeholder="Label"
          onChange={(event) => setPendingText({ ...pendingText, value: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submitText()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setPendingText(null)
            }
          }}
          onBlur={() => setPendingText(null)}
        />
      ) : null}
    </>
  )
}

function strokePath(stroke: HighlightStroke, view: GraphView, size: { width: number; height: number }): string {
  if (stroke.points.length === 0) return ''
  return stroke.points
    .map((point, index) => {
      const local = toLocal(point, view, size)
      return `${index === 0 ? 'M' : 'L'} ${local.x.toFixed(1)} ${local.y.toFixed(1)}`
    })
    .join(' ')
}

function highlightHit(
  stroke: HighlightStroke,
  point: LocalPoint,
  view: GraphView,
  size: { width: number; height: number },
): boolean {
  const radius = Math.max(4, stroke.width) / 2 + 8
  const points = stroke.points.map((entry) => toLocal(entry, view, size))
  if (points.length === 1) return Math.hypot(points[0].x - point.x, points[0].y - point.y) <= radius
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]
    const end = points[index]
    const dx = end.x - start.x
    const dy = end.y - start.y
    const lengthSq = dx * dx + dy * dy
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq))
    if (Math.hypot(point.x - (start.x + dx * t), point.y - (start.y + dy * t)) <= radius) return true
  }
  return false
}

function draftPath(draft: Draft, view: GraphView, size: { width: number; height: number }): string {
  if (draft.points.length === 0) return ''
  const local = draft.points
  if (local.length === 1) return `M ${local[0].x.toFixed(1)} ${local[0].y.toFixed(1)}`

  if (draft.kind === 'line' || draft.kind === 'arrow') {
    return `M ${local[0].x.toFixed(1)} ${local[0].y.toFixed(1)} L ${local[1].x.toFixed(1)} ${local[1].y.toFixed(1)}`
  }
  if (draft.kind === 'rectangle') {
    const x = Math.min(local[0].x, local[1].x)
    const y = Math.min(local[0].y, local[1].y)
    const w = Math.abs(local[1].x - local[0].x)
    const h = Math.abs(local[1].y - local[0].y)
    return `M ${x.toFixed(1)} ${y.toFixed(1)} h ${w.toFixed(1)} v ${h.toFixed(1)} h ${(-w).toFixed(1)} Z`
  }
  if (draft.kind === 'ellipse') {
    const cx = (local[0].x + local[1].x) / 2
    const cy = (local[0].y + local[1].y) / 2
    const rx = Math.abs(local[1].x - local[0].x) / 2
    const ry = Math.abs(local[1].y - local[0].y) / 2
    return `M ${(cx - rx).toFixed(1)} ${cy.toFixed(1)} a ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 0 ${(rx * 2).toFixed(1)} 0 a ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 0 ${(-rx * 2).toFixed(1)} 0`
  }
  void view
  void size
  return local
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(' ')
}
