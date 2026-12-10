import type { BoardProjection, BoardStroke } from '../../graph/boardStrokes.ts'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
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
import type { HighlightStroke } from '../../types/board.ts'
import { LASER_TRAIL_LIFETIME_MS, laserTrailPath } from '../Whiteboard/laserTrail.ts'

/**
 * Every tool a teacher can hold over a graph.
 *
 * `laser` and `eraser` are gestures, not stored kinds: the laser leaves a fading
 * trail and the eraser removes. `highlight` is the one tool a participant without
 * write permission gets, because it is non-destructive.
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

/**
 * The current time, read at event time rather than at render time.
 *
 * Module scope, not an expression in the component body: a laser point has to
 * carry the moment it was drawn, so the call is genuinely impure, and leaving it
 * inline makes the React Compiler refuse to optimise this component.
 */
function nowMs(): number {
  return Date.now()
}

interface GraphAnnotationLayerProps {
  graphId: string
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
  peerStrokes: readonly { userName: string; stroke: HighlightStroke }[]
  /** Write permission: every tool, and durable results. */
  canAnnotate: boolean
  /** Highlight permission: the highlighter and the laser, never durable. */
  canHighlight: boolean
  /** True while the board is in highlighter mode. */
  isHighlightActive: boolean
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
  boardStrokes: readonly BoardStroke[]
  boardProjection?: BoardProjection
}

interface Draft {
  kind: AnnotationKind
  points: LocalPoint[]
}

/** A laser point plus the moment it was emitted, so the trail can fade out. */
interface LaserPoint extends LocalPoint {
  at: number
}

const LASER_TICK_MS = 90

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
  boardStrokes,
  boardProjection,
}: GraphAnnotationLayerProps) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const [moved, setMoved] = useState<GraphAnnotation | null>(null)
  const active = useRef<{
    id: number
    tool: AnnotationTool
    erased: Set<string>
    move?: { mark: GraphAnnotation; start: LocalPoint }
  } | null>(null)
  const [laser, setLaser] = useState<LaserPoint[]>([])
  const [pendingText, setPendingText] = useState<{ at: LocalPoint; value: string } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const laserPathRef = useRef<SVGPathElement>(null)
  const laserRef = useRef(laser)
  useLayoutEffect(() => {
    laserRef.current = laser
  }, [laser])

  // The trail is repainted every frame — streamline, taper and eased fade —
  // so the gesture keeps the fluid look the native canvas used to give it.
  useEffect(() => {
    if (laser.length === 0) {
      laserPathRef.current?.removeAttribute('d')
      return undefined
    }
    let frame = window.requestAnimationFrame(function draw() {
      const points = laserRef.current
      laserPathRef.current?.setAttribute(
        'd',
        points.length > 1 ? laserTrailPath(points, Date.now()) : '',
      )
      if (points.length > 0) frame = window.requestAnimationFrame(draw)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [laser.length])

  /**
   * Highlighter mode is the participant path.
   *
   * A participant without write permission cannot choose a tool, so the board's
   * existing highlighter mode decides for them — the same gesture that highlights
   * the rest of the board highlights a graph, and it is captured here so the stroke
   * is anchored to the graph rather than to the board behind it.
   */
  const highlighting = isHighlightActive && canHighlight
  const effectiveTool: AnnotationTool = highlighting ? 'highlight' : tool
  const ephemeral = effectiveTool === 'highlight' || effectiveTool === 'laser'
  /** The laser is a temporary gesture too: highlight permission, never write. */
  const laserReady = effectiveTool === 'laser' && canHighlight
  const drawing = (canAnnotate || highlighting || laserReady) && (!ephemeral || canHighlight)
  const size = { width, height }
  const projectable = canProject(view)

  const [boardPlot, setBoardPlot] = useState<{ x: number; y: number; sx: number; sy: number } | null>(null)
  useLayoutEffect(() => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect?.width || !rect.height || !boardProjection || !boardStrokes.length) return
    const origin = boardProjection.toScene(rect.left, rect.top)
    const next = {
      ...origin,
      sx: boardProjection.zoom * width / rect.width,
      sy: boardProjection.zoom * height / rect.height,
    }
    setBoardPlot((previous) => previous && previous.x === next.x && previous.y === next.y &&
      previous.sx === next.sx && previous.sy === next.sy ? previous : next)
  }, [boardProjection, boardStrokes.length, width, height])

  useEffect(() => {
    if (laser.length === 0) return undefined
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - LASER_TRAIL_LIFETIME_MS
      setLaser((points) => {
        const next = points.filter((point) => point.at >= cutoff)
        return next.length === points.length ? points : next
      })
    }, LASER_TICK_MS)
    return () => window.clearInterval(timer)
  }, [laser.length])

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

  const commit = (points: LocalPoint[], kind: AnnotationKind, text?: string) => {
    const built = draftFromGesture({
      graphId,
      kind,
      color,
      width: kind === 'highlight' ? Math.max(strokeWidth, 12) : strokeWidth,
      points,
      view,
      size,
      text,
    })
    if (built) onAdd(built)
  }

  const setGestureDraft = (next: Draft | null) => {
    draftRef.current = next
    setDraft(next)
  }

  const resetGesture = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (active.current?.id !== event.pointerId) return
    active.current = null
    setGestureDraft(null)
    setMoved(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const erase = (point: LocalPoint, seen: Set<string>) => {
    const hit = findAnnotationAt(annotations, point, view, size, 6)
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id)
      onErase(hit.id)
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
    active.current = { id: event.pointerId, tool: effectiveTool, erased: new Set() }
    event.currentTarget.setPointerCapture(event.pointerId)

    if (effectiveTool === 'select') {
      const hit = findAnnotationAt(annotations, point, view, size, 6)
      onSelectMark(hit?.id ?? null)
      if (hit && canManage(hit)) active.current.move = { mark: hit, start: point }
      return
    }
    if (effectiveTool === 'eraser') return erase(point, active.current.erased)
    if (effectiveTool === 'laser') {
      setLaser([{ ...point, at: nowMs() }])
      return
    }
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
    if (effectiveTool === 'eraser') return erase(point, gesture.erased)
    if (effectiveTool === 'laser') {
      setLaser((points) => [...points.slice(-199), { ...point, at: nowMs() }])
      return
    }
    const pending = draftRef.current
    if (!pending) return
    if (pending.kind === 'pen' || pending.kind === 'highlight') {
      const last = pending.points[pending.points.length - 1]
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1.5) return
      const keep = pending.points.length < ANNOTATION_LIMITS.maxPointsPerStroke
        ? pending.points : pending.points.slice(0, -1)
      setGestureDraft({ ...pending, points: [...keep, point] })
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
      ? [...pending.points, end] : [pending.points[0], end]
    if (kind === 'highlight') {
      const samples = points.slice(0, ANNOTATION_LIMITS.maxPointsPerStroke)
      const rect = svgRef.current?.getBoundingClientRect()
      // Crossing strokes use board coordinates from end to end. Fully contained
      // strokes stay attached to the plot's mathematical data.
      const crosses = rect && boardProjection && samples.some(({ x, y }) => x < 0 || x > width || y < 0 || y > height)
      const dataPoints = crosses
        ? samples.map(({ x, y }) => boardProjection.toScene(rect.left + x * scale, rect.top + y * scale))
        : samples.map((point) => toData(point, view, size))
      onUpdateMyStrokes([...myStrokes, {
        id: newAnnotationId(), color, width: 14, points: dataPoints, ...(crosses ? {} : { graphId }),
      }])
      return
    }
    if (canAnnotate) commit(points, kind)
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
        {boardPlot && boardStrokes.map((stroke) => {
          const { x, y, sx, sy } = boardPlot
          const points = stroke.points.map((point) => ({ x: (point.x - x) * sx, y: (point.y - y) * sy }))
          if (!points.length || points.every((p) => p.x < -stroke.width) ||
              points.every((p) => p.x > width + stroke.width) || points.every((p) => p.y < -stroke.width) ||
              points.every((p) => p.y > height + stroke.width)) return null
          const path = points.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ')
          return <path key={stroke.id} d={path} data-board-stroke={stroke.source}
            fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeOpacity={stroke.opacity}
            strokeLinecap="round" strokeLinejoin="round" />
        })}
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
                stroke={annotation.color}
                strokeWidth={annotation.width}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={annotation.kind === 'highlight' ? 0.4 : 1}
              />
              {annotation.kind === 'arrow' ? (
                <path
                  d={arrowHead(annotation, view, size)}
                  fill="none"
                  stroke={annotation.color}
                  strokeWidth={annotation.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
            </g>
          )
        })}

        {peerStrokes.map(({ userName, stroke }) => (
          <path
            key={stroke.id}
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
            stroke={color}
            strokeWidth={draft.kind === 'highlight' ? Math.max(strokeWidth, 12) : strokeWidth}
            strokeOpacity={draft.kind === 'highlight' ? 0.4 : 0.85}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={draft.kind === 'pen' || draft.kind === 'highlight' ? undefined : '4 3'}
          />
        ) : null}

        {laser.length > 0 ? (
          <path ref={laserPathRef} data-laser-trail="true" fill={color} />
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
