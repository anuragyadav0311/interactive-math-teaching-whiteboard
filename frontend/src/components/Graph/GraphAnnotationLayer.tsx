import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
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

/**
 * Every tool a teacher can hold over a graph.
 *
 * `laser` and `eraser` are gestures, not stored kinds: the laser leaves a fading
 * trail and the eraser removes. `highlight` is the one tool a participant without
 * write permission gets, because it is non-destructive.
 */
export type AnnotationTool =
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
  onUpdateMyStrokes: (strokes: HighlightStroke[]) => void
}

interface Draft {
  kind: AnnotationKind
  points: LocalPoint[]
}

/** A laser point plus the moment it was emitted, so the trail can fade out. */
interface LaserPoint extends LocalPoint {
  at: number
}

const LASER_LIFETIME_MS = 450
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
  onUpdateMyStrokes,
}: GraphAnnotationLayerProps) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [laser, setLaser] = useState<LaserPoint[]>([])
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
  const highlighting = isHighlightActive && canHighlight
  const effectiveTool: AnnotationTool = highlighting ? 'highlight' : tool
  const drawing = canAnnotate || highlighting
  const size = { width, height }
  const projectable = canProject(view)

  useEffect(() => {
    if (laser.length === 0) return undefined
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - LASER_LIFETIME_MS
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

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!drawing || event.button !== 0 || !projectable) return
    // The card must not start a board selection behind the overlay, and the canvas
    // underneath must not start a pan.
    event.stopPropagation()
    event.preventDefault()
    const point = localFromEvent(event)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)

    if (effectiveTool === 'eraser') {
      const hit = findAnnotationAt(annotations, point, view, size, 6)
      if (hit) onErase(hit.id)
      return
    }
    if (effectiveTool === 'laser') {
      setLaser([{ ...point, at: nowMs() }])
      return
    }
    if (effectiveTool === 'text') {
      setPendingText({ at: point, value: '' })
      return
    }
    const kind: AnnotationKind =
      effectiveTool === 'highlight' ? 'highlight' : (effectiveTool as AnnotationKind)
    setDraft({ kind, points: [point, point] })
  }

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!drawing) return
    const point = localFromEvent(event)
    if (!point) return

    if (effectiveTool === 'eraser') {
      if (event.buttons !== 1) return
      const hit = findAnnotationAt(annotations, point, view, size, 6)
      if (hit) onErase(hit.id)
      return
    }
    if (effectiveTool === 'laser') {
      if (event.buttons !== 1) return
      setLaser((points) => [...points, { ...point, at: nowMs() }])
      return
    }
    if (!draft) return

    if (draft.kind === 'pen' || draft.kind === 'highlight') {
      const last = draft.points[draft.points.length - 1]
      // One point per ~1.5 px: dense enough to look hand-drawn, sparse enough that
      // a slow stroke does not spend the whole point budget on one finger wobble.
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1.5) return
      setDraft({ ...draft, points: [...draft.points, point] })
      return
    }
    setDraft({ ...draft, points: [draft.points[0], point] })
  }

  const finish = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (effectiveTool === 'laser') return
    if (!draft) return
    const { kind, points } = draft
    setDraft(null)

    // The highlighter is the participant path and is ephemeral: it goes over the
    // existing highlight channel, anchored to this graph, and never into the
    // durable collection. That is what keeps `can_highlight` from becoming a
    // write permission.
    if (kind === 'highlight') {
      const dataPoints = points.map((point) => {
        const data = toData(point, view, size)
        return { x: data.x, y: data.y }
      })
      onUpdateMyStrokes([
        ...myStrokes,
        {
          id: newAnnotationId(),
          color,
          width: 14,
          points: dataPoints,
          graphId,
        },
      ])
      return
    }
    commit(points, kind)
  }

  const submitText = () => {
    if (!pendingText) return
    const { at, value } = pendingText
    setPendingText(null)
    const text = value.trim()
    if (!text) return
    commit([at], 'text', text)
  }

  const toolLabel =
    effectiveTool === 'laser' ? 'laser pointer' : effectiveTool === 'eraser' ? 'eraser' : effectiveTool

  return (
    <>
      <svg
        ref={svgRef}
        className={`graph-annotation-svg${drawing ? ' is-drawing' : ''}`}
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
        onPointerCancel={() => setDraft(null)}
      >
        {annotations.map((annotation) => {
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
            <g key={annotation.id} data-annotation-id={annotation.id} data-kind={annotation.kind}>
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

        {draft ? (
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
          <polyline
            points={laser.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth={5}
            strokeOpacity={0.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
      </svg>

      {pendingText ? (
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
          onBlur={submitText}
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
