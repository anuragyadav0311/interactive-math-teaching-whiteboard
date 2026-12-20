import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import { workspaceInk } from '../../graph/workspaceInk.ts'
import { ANNOTATION_LIMITS, localAnnotationPath, localArrowHead, newAnnotationId } from '../../graph/annotations.ts'
import {
  annotationSurfaces, annotationViewKey, paramsFromPoint, sceneAnnotationPath, scenePointerPath,
  type ScenePointer,
} from '../../graph3d/annotations3d.ts'
import type { SceneCamera, SceneDefinition } from '../../graph3d/spec.ts'
import type { SceneAnnotation, SceneAnnotationDraft } from '../../types/graph.ts'
import type { HighlightStroke } from '../../types/board.ts'
import { appendHighlightPoint } from '../../graph/boardStrokes.ts'
import { LASER_TRAIL_COLOR, laserTrailPath } from '../Whiteboard/laserTrail.ts'
import type { AnnotationViewport } from './Graph3DCanvas.tsx'

type Pair = [number, number]
type Mode = 'navigate' | 'view' | 'surface'
type Tool = SceneAnnotation['kind'] | 'laser' | 'select' | 'eraser'
const clip = (value: number) => Math.min(1, Math.max(0, value))

/** A pointer's samples as the native trail: taper and age fade over the tail. */
const laserShape = (points: { x: number; y: number }[]) =>
  points.length < 2 ? '' : laserTrailPath(
    // Stamped backwards from a fixed head: the trail's age is its distance from
    // the pointer, so the same shape renders without reading a clock in render.
    points.map((point, index) => ({ ...point, at: (index - (points.length - 1)) * 16 })),
    0,
  )

interface Props {
  sceneId: string
  definition: SceneDefinition
  camera: SceneCamera
  viewport: AnnotationViewport
  /** Shows the mark inspector; drawing itself is driven by the shared tool. */
  open: boolean
  /** The shared tool mapped to a scene tool, or null when it has no scene form. */
  tool: Tool | null
  /** Where the shared attachment control says marks belong. */
  mode: Exclude<Mode, 'navigate'>
  color: string
  width: number
  canWrite: boolean
  canHighlight: boolean
  marks: readonly SceneAnnotation[]
  pointers: readonly ScenePointer[]
  highlights: readonly { ownerId: string; stroke: HighlightStroke }[]
  currentUserId: string
  canEraseOthers: boolean
  onAddHighlight?: (stroke: HighlightStroke) => void
  onEraseHighlight?: (ownerId: string, strokeId: string) => void
  editing: AnnotationEditing
  onAdd: (draft: SceneAnnotationDraft) => void
  onErase: (id: string) => void
  onPointer: (pointer: ScenePointer) => void
  onClose: () => void
}

interface Gesture {
  id: number
  markId: string
  viewKey: string
  tool: Tool
  mode: Mode
  points: Pair[]
  surfaceId?: string
  ended: boolean
  lastClient: Pair
  lastRelay: number
  move?: SceneAnnotation
}

export function Graph3DAnnotationLayer({
  sceneId, definition, camera, viewport, open, tool: sharedTool, mode: sharedMode,
  color, width, canWrite, canHighlight, marks, pointers,
  highlights, currentUserId, canEraseOthers, onAddHighlight, onEraseHighlight,
  editing, onAdd, onErase, onPointer, onClose,
}: Props) {
  const tool = sharedTool
  const mode: Mode = sharedMode
  const [selectedId, setSelectedId] = useState('')
  const [preview, setPreview] = useState<SceneAnnotationDraft>()
  const [textDraft, setTextDraft] = useState<SceneAnnotationDraft>()
  const [keyboardPoint, setKeyboardPoint] = useState<Pair>()
  const [localHighlight, setLocalHighlight] = useState<ScenePointer>()
  const svg = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | null>(null)
  // Peers with the same camera receive the shared pointer. The local
  // highlighter preview is echoed here because the socket list carries other
  // sessions only; the laser is not echoed, since this client paints its own
  // trail above the whole board in BoardLaserOverlay.
  const surfaces = useMemo(() => annotationSurfaces(definition), [definition])
  const viewKey = annotationViewKey(camera, viewport.width / viewport.height)
  const temporary = tool === 'laser' || tool === 'highlight'
  // Drawing is live whenever the shared toolbar holds a tool that has a scene
  // form; select and hand leave the canvas to orbit and navigation.
  const active = tool !== null && tool !== 'select' && (temporary ? canHighlight : tool === 'eraser' ? canWrite || canHighlight : canWrite)
    && (mode !== 'surface' || canWrite || tool === 'eraser')
  const selected = marks.find((mark) => mark.id === selectedId)
  const pointAt = (x: number, y: number): Pair => {
    const rect = svg.current!.getBoundingClientRect()
    return [clip((x - rect.left) / rect.width), clip((y - rect.top) / rect.height)]
  }

  const cancel = useCallback(() => {
    const id = gesture.current?.id
    gesture.current = null
    if (id !== undefined && svg.current?.hasPointerCapture(id)) svg.current.releasePointerCapture(id)
    setPreview(undefined)
    setTextDraft(undefined)
    setKeyboardPoint(undefined)
    setLocalHighlight(undefined)
  }, [])

  useEffect(() => {
    const current = gesture.current
    if (
      !active ||
      (current && (current.viewKey !== viewKey || current.tool !== tool || current.mode !== mode))
    ) {
      cancel()
    }
  }, [active, cancel, viewKey, tool, mode])
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [cancel])

  const pickSurface = (x: number, y: number) => {
    const hit = viewport.pick(x, y)
    if (hit?.kind !== 'surface') return null
    const pair = paramsFromPoint(hit.point)
    const surface = surfaces.get(hit.objectId)
    return surface && Number.isFinite(surface.height(...pair)) ? { id: hit.objectId, pair } : null
  }

  const annotationDraft = (stroke: Gesture, points = stroke.points): SceneAnnotationDraft => {
    const kind = stroke.tool as SceneAnnotationDraft['kind']
    const draft = { id: stroke.markId, graphId: sceneId, schemaVersion: 2 as const,
      kind: stroke.move?.kind ?? kind, color: stroke.move?.color ?? color, width: stroke.move?.width ?? width,
      text: stroke.move?.text, points }
    return stroke.surfaceId
      ? { ...draft, coordinateSpace: 'scene-surface', surfaceId: stroke.surfaceId }
      : { ...draft, coordinateSpace: 'scene-screen' }
  }

  const hitMark = (x: number, y: number) => {
    const position = pointAt(x, y)
    const cursor = new DOMPoint(position[0] * viewport.width, position[1] * viewport.height)
    const marksAtPoint = [...(svg.current?.querySelectorAll<SVGGraphicsElement>('[data-scene-mark-shape]') ?? [])]
      .reverse().find((node) => {
        if (node instanceof SVGGeometryElement) return node.isPointInStroke(cursor)
        const box = node.getBBox()
        return cursor.x >= box.x - 4 && cursor.x <= box.x + box.width + 4 &&
          cursor.y >= box.y - 4 && cursor.y <= box.y + box.height + 4
      })
    return marks.find((mark) => mark.id === marksAtPoint?.getAttribute('data-scene-mark-shape'))
  }

  const relay = (stroke: Gesture, force = false) => {
    if (!canHighlight || stroke.viewKey !== viewKey || stroke.points.length < 2) return
    if (stroke.tool !== 'laser' && stroke.tool !== 'highlight') return
    // Physical laser gestures use the shared batched overlay. Keyboard
    // pointers retain the existing view-keyed keyboard accessibility path.
    if (stroke.tool === 'laser' && stroke.id !== -1) return
    const pointer = {
      sceneId,
      viewKey,
      kind: stroke.tool,
      color: stroke.tool === 'laser' ? LASER_TRAIL_COLOR : '#f59e0b',
      points: stroke.points.slice(-96),
    } satisfies ScenePointer
    if (pointer.kind === 'highlight') {
      setLocalHighlight({ ...pointer, color, points: stroke.points })
      return
    }
    if (force || performance.now() - stroke.lastRelay > 95) {
      stroke.lastRelay = performance.now()
      onPointer(pointer)
    }
  }

  const start = (id: number, x: number, y: number) => {
    if (!active || gesture.current) return false
    // Select is the orbit tool in 3D; marks are picked from the inspector list.
    const mark = tool === 'eraser' ? hitMark(x, y) : undefined
    if (tool === 'eraser') {
      if (canWrite && mark && editing.canManage(mark)) onErase(mark.id)
      const position = pointAt(x, y)
      const cursor = new DOMPoint(position[0] * viewport.width, position[1] * viewport.height)
      for (const entry of highlights) {
        if (entry.ownerId !== currentUserId && !canEraseOthers) continue
        if (entry.ownerId === currentUserId && !canHighlight && !canEraseOthers) continue
        const path = [...(svg.current?.querySelectorAll<SVGGeometryElement>('[data-view-highlight]') ?? [])]
          .find((node) => node.getAttribute('data-view-highlight') === entry.stroke.id && node.getAttribute('data-view-owner') === entry.ownerId)
        if (path?.isPointInStroke(cursor)) onEraseHighlight?.(entry.ownerId, entry.stroke.id)
      }
      return false
    }
    const surfaceMode = mark ? mark.coordinateSpace === 'scene-surface' : mode === 'surface'
    const picked = surfaceMode ? pickSurface(x, y) : null
    if (surfaceMode && (!picked || (mark?.coordinateSpace === 'scene-surface' && picked.id !== mark.surfaceId))) return false
    const point = picked?.pair ?? pointAt(x, y)
    const stroke: Gesture = {
      id, markId: mark?.id ?? newAnnotationId(), viewKey, tool, mode, points: [point], surfaceId: picked?.id,
      ended: false, lastClient: [x, y], lastRelay: 0, move: mark,
    }
    if (tool === 'text') {
      setTextDraft(annotationDraft(stroke))
      return false
    }
    gesture.current = stroke
    return true
  }

  const translate = (stroke: Gesture) => {
    const mark = stroke.move
    if (!mark || stroke.points.length < 2) return undefined
    const [origin, to] = stroke.points
    const dx = to[0] - origin[0]
    const dy = to[1] - origin[1]
    const surface = stroke.surfaceId ? surfaces.get(stroke.surfaceId) : undefined
    const points = mark.points.map(([x, y]): Pair => [x + dx, y + dy])
    if (surface) {
      if (points.some((point, i) => !Number.isFinite(surface.height(...point)) ||
        (i > 0 && !surface.connected(points[i - 1], point)))) return undefined
    } else if (points.some((point) => point.some((axis) => axis < 0 || axis > 1))) {
      return undefined
    }
    return annotationDraft(stroke, points)
  }

  const move = (id: number, x: number, y: number) => {
    const stroke = gesture.current
    if (!stroke || stroke.id !== id || stroke.ended) return
    if (!active || stroke.mode !== mode || stroke.tool !== tool || stroke.viewKey !== viewKey) {
      cancel()
      return
    }
    const [lastX, lastY] = stroke.lastClient
    const distance = Math.hypot(x - lastX, y - lastY)
    if (distance < 1.5) return
    if (stroke.surfaceId) {
      const surface = surfaces.get(stroke.surfaceId)
      const count = Math.ceil(distance / 6)
      if (count > 40) stroke.ended = true
      for (let step = 1; step <= count && !stroke.ended; step += 1) {
        const t = step / count
        const hit = pickSurface(lastX + (x - lastX) * t, lastY + (y - lastY) * t)
        if (!hit || hit.id !== stroke.surfaceId ||
          !surface?.connected(stroke.points[stroke.points.length - 1], hit.pair)) {
          stroke.ended = true
        } else if (stroke.points.length < ANNOTATION_LIMITS.maxPointsPerStroke) {
          if (stroke.move) stroke.points[1] = hit.pair
          else stroke.points.push(hit.pair)
        }
      }
    } else if (stroke.move || (tool !== 'pen' && !temporary)) {
      stroke.points[1] = pointAt(x, y)
    } else if (stroke.tool === 'highlight') {
      const next = pointAt(x, y)
      stroke.points = appendHighlightPoint(stroke.points.map(([px, py]) => ({ x: px, y: py })),
        { x: next[0], y: next[1] }, 0).map(({ x, y }) => [x, y])
    } else if (stroke.points.length < ANNOTATION_LIMITS.maxPointsPerStroke) {
      stroke.points.push(pointAt(x, y))
    } else if (temporary) {
      stroke.points = [...stroke.points.slice(-95), pointAt(x, y)]
    }
    stroke.lastClient = [x, y]
    if (temporary) relay(stroke)
    else if (stroke.move) setPreview(translate(stroke))
    else if (stroke.points.length > 1) setPreview(annotationDraft(stroke))
  }

  const finish = (id: number, x: number, y: number) => {
    move(id, x, y)
    const stroke = gesture.current
    if (!stroke || stroke.id !== id) return
    if (active && stroke.tool === tool && stroke.viewKey === viewKey && stroke.points.length > 1) {
      if (stroke.tool === 'highlight') onAddHighlight?.({ id: stroke.markId, graphId: sceneId, viewKey: stroke.viewKey,
        color, width, points: stroke.points.map(([px, py]) => ({ x: px, y: py })) })
      else if (temporary) relay(stroke, true)
      else if (stroke.move) {
        const translated = translate(stroke)
        if (translated) editing.edit(stroke.move, translated)
      } else onAdd(annotationDraft(stroke))
    }
    cancel()
  }

  const keyboard = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      cancel()
      onClose()
      return
    }
    if (!active) return
    const delta: Record<string, Pair> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    if (!delta[event.key] && event.key !== 'Enter') return
    event.stopPropagation()
    event.preventDefault()
    const [x, y] = keyboardPoint ?? [0.5, 0.5]
    const [dx, dy] = delta[event.key] ?? [0, 0]
    const step = event.shiftKey ? 0.005 : 0.025
    const next: Pair = [clip(x + dx * step), clip(y + dy * step)]
    setKeyboardPoint(next)
    const rect = event.currentTarget.getBoundingClientRect()
    const client: Pair = [rect.left + next[0] * rect.width, rect.top + next[1] * rect.height]
    if (event.key === 'Enter') {
      if (gesture.current?.id === -1) finish(-1, ...client)
      else start(-1, ...client)
    } else move(-1, ...client)
  }

  const renderMark = (mark: SceneAnnotation | SceneAnnotationDraft, draft = false) => {
    const points = sceneAnnotationPath(mark, viewport, surfaces)
    if (!points) return null
    const ink = mark.kind === 'highlight' ? mark.color : workspaceInk(mark.color)
    const data = draft ? {} : { 'data-scene-mark-shape': mark.id }
    return (
      <g key={mark.id} data-scene-annotation={draft ? undefined : mark.id}
        data-coordinate-space={mark.coordinateSpace} data-kind={mark.kind}
        data-selected={!draft && mark.id === selectedId || undefined}>
        {mark.kind === 'text' ? (
          <text {...data} x={points[0].x} y={points[0].y} fill={mark.color}
            paintOrder="stroke" stroke="#fff" strokeWidth="3" fontSize={Math.max(12, mark.width)}>{mark.text}</text>
        ) : (
          <>
            <path d={localAnnotationPath(mark.kind, points)} strokeWidth={mark.width} stroke={ink} />
            {mark.kind === 'arrow' && <path d={localArrowHead(points, mark.width)} stroke={ink} strokeWidth={mark.width} />}
            {!draft && <path {...data} d={localAnnotationPath(mark.kind, points)} stroke="transparent" strokeWidth={Math.max(12, mark.width + 8)} />}
          </>
        )}
      </g>
    )
  }

  const signals = (localHighlight && canHighlight ? [...pointers, localHighlight] : pointers)
    .filter((pointer) => pointer.sceneId === sceneId)
    .flatMap((pointer) => {
      const points = scenePointerPath(pointer, viewKey, viewport.width, viewport.height)
      return points ? [{ pointer, points }] : []
    })

  return (
    <>
      <svg ref={svg} className={`scene-annotation-layer${active ? ' is-active' : ''}`}
        data-laser-space="scene-view" data-laser-graph-id={sceneId}
        viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none"
        tabIndex={active ? 0 : undefined} role={active ? 'application' : undefined}
        aria-label={active ? '3D annotation canvas. Arrow keys move the pointer. Enter starts or finishes. Escape exits.' : undefined}
        aria-hidden={!active}
        onKeyDown={keyboard}
        onPointerDown={(event: PointerEvent<SVGSVGElement>) => {
          if (!active || event.button !== 0) return
          event.stopPropagation()
          event.currentTarget.focus()
          if (start(event.pointerId, event.clientX, event.clientY)) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => { if (active) event.stopPropagation(); move(event.pointerId, event.clientX, event.clientY) }}
        onPointerUp={(event) => { if (active) event.stopPropagation(); finish(event.pointerId, event.clientX, event.clientY) }}
        onPointerCancel={cancel} onLostPointerCapture={() => { if (gesture.current) cancel() }}>
        {marks.filter((mark) => !active || !preview || preview.id !== mark.id).map((mark) => renderMark(mark))}
        {active && preview && renderMark(preview, true)}
        {highlights.map(({ ownerId, stroke }) => {
          if (!stroke.viewKey) return null
          const points = scenePointerPath({ sceneId, viewKey: stroke.viewKey, kind: 'highlight', color: stroke.color,
            points: stroke.points.map(({ x, y }) => [x, y]) }, viewKey, viewport.width, viewport.height)
          return points ? <path key={`${ownerId}:${stroke.id}`} data-view-highlight={stroke.id} data-view-owner={ownerId} d={localAnnotationPath('pen', points)}
            stroke={stroke.color} fill="none" strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" opacity={0.52} /> : null
        })}
        {signals.map(({ pointer, points }, index) => {
          const laser = pointer.kind === 'laser'
          return <path key={index} data-scene-pointer={pointer.kind}
            d={laser ? laserShape(points) : localAnnotationPath('pen', points)}
            stroke={pointer.color || LASER_TRAIL_COLOR} fill={laser ? pointer.color || LASER_TRAIL_COLOR : 'none'}
            strokeWidth={laser ? 1 : pointer === localHighlight ? width : 13}
            opacity={laser ? 1 : 0.52} />
        })}
        {active && keyboardPoint && <circle cx={keyboardPoint[0] * viewport.width}
          cy={keyboardPoint[1] * viewport.height} r="4" fill="#fff" stroke="#1d4ed8" strokeWidth="2" />}
      </svg>
      {(selected || (textDraft && active) || (open && marks.length > 0)) && (
        <div className="scene-annotation-tools" role="group" aria-label="3D annotations"
          onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
            if (event.key === 'Escape') { event.stopPropagation(); cancel(); onClose() }
            else event.stopPropagation()
          }}>
          {open && marks.length > 0 && (
            <div className="graph-toolstrip">
              <select aria-label="Inspect 3D annotation" value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}>
                <option value="">Choose mark</option>
                {marks.map((mark) => <option key={mark.id} value={mark.id}>
                  {mark.coordinateSpace === 'scene-screen' ? 'View' : 'Surface'} · {mark.text || mark.kind} · {mark.authorName}
                </option>)}
              </select>
            </div>
          )}
          {selected && <SceneMarkEditor key={`${selected.id}:${selected.revision}`} mark={selected}
            available={Boolean(sceneAnnotationPath(selected, viewport, surfaces))}
            editable={editing.canManage(selected) && !editing.isPending(selected.id)}
            onApply={(draft) => editing.edit(selected, draft)} onDelete={() => onErase(selected.id)} />}
          {textDraft && active && (
            <form className="graph-toolstrip" onSubmit={(event) => {
              event.preventDefault()
              const text = String(new FormData(event.currentTarget).get('text') ?? '').trim()
              if (text && canWrite) onAdd({ ...textDraft, text })
              setTextDraft(undefined)
            }}>
              <input name="text" aria-label="3D annotation text" maxLength={200} required ref={(node) => node?.focus()} />
              <button className="graph-mini-btn">Add label</button>
            </form>
          )}

        </div>
      )}
    </>
  )
}

function SceneMarkEditor({ mark, available, editable, onApply, onDelete }: {
  mark: SceneAnnotation
  available: boolean
  editable: boolean
  onApply: (draft: SceneAnnotationDraft) => void
  onDelete: () => void
}) {
  return (
    <form className="graph-toolstrip" onSubmit={(event) => {
      event.preventDefault()
      if (!editable) return
      const fields = new FormData(event.currentTarget)
      const { id, schemaVersion, graphId, coordinateSpace, surfaceId, kind, points } = mark
      const color = String(fields.get('color'))
      const width = Number(fields.get('width'))
      const text = kind === 'text' ? String(fields.get('text')).trim() : undefined
      const values = { id, schemaVersion, graphId, kind, points, color, width, text }
      onApply(coordinateSpace === 'scene-surface' ? { ...values, coordinateSpace, surfaceId }
        : { ...values, coordinateSpace })
    }}>
      {!available && <span role="status">Attachment unavailable in this view.</span>}
      {mark.kind === 'text' && <input name="text" aria-label="Edit 3D annotation text" disabled={!editable}
        required maxLength={200} defaultValue={mark.text ?? ''} />}
      <input type="color" name="color" aria-label="Edit 3D annotation colour" defaultValue={mark.color} disabled={!editable} />
      <input type="number" name="width" aria-label="Edit 3D annotation width" defaultValue={mark.width}
        min="0.5" max="40" step="0.5" required disabled={!editable} />
      <button className="graph-mini-btn" disabled={!editable}>Apply</button>
      <button className="graph-mini-btn is-danger" type="button" disabled={!editable} onClick={onDelete}>Delete mark</button>
    </form>
  )
}
