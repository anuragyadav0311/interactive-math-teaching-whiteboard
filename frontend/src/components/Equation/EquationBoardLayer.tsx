import { sceneCoordsToViewportCoords } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import type { EquationObject } from '../../types/board.ts'
import { InspectorFrame } from '../Inspector/InspectorFrame.tsx'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { Icon } from '../ui/Icon.tsx'
import { EquationRenderer } from './EquationRenderer.tsx'

type EquationTab = 'math' | 'style'

interface EquationBoardLayerProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null
  equations: EquationObject[]
  canWrite: boolean
  isHighlightActive: boolean
  onPreviewMove: (id: string, x: number, y: number) => void
  onCommitUpdate: (
    id: string,
    patch: Partial<Omit<EquationObject, 'id' | 'type'>>,
  ) => void
  onEditEquation: (equation: EquationObject) => void
  onDeleteEquation: (id: string) => void
}

interface ActiveDragState {
  id: string
  startClientX: number
  startClientY: number
  originX: number
  originY: number
  lastX: number
  lastY: number
  lastSentAt: number
}

export function EquationBoardLayer({
  excalidrawAPI,
  equations,
  canWrite,
  isHighlightActive,
  onPreviewMove,
  onCommitUpdate,
  onEditEquation,
  onDeleteEquation,
}: EquationBoardLayerProps) {
  const [, setViewportTick] = useState(0)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const dragRef = useRef<ActiveDragState | null>(null)
  const inspector = useInspector()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tab, setTab] = useState<EquationTab>('math')
  const selectedEquation = equations.find((eq) => `equation:${eq.id}` === inspector.request?.key) ?? null

  const selectEquation = (eq: EquationObject) => {
    setSelectedId(eq.id)
    setTab('math')
    inspector.open({
      key: `equation:${eq.id}`,
      kind: 'equation',
      title: `Equation ${eq.latex}`,
    })
  }

  useEffect(() => {
    if (!excalidrawAPI) return

    const unsubScroll = excalidrawAPI.onScrollChange(() => {
      setViewportTick((n) => n + 1)
    })

    const handleResize = () => {
      setViewportTick((n) => n + 1)
    }
    window.addEventListener('resize', handleResize)

    return () => {
      unsubScroll()
      window.removeEventListener('resize', handleResize)
    }
  }, [excalidrawAPI])

  const appState = excalidrawAPI ? excalidrawAPI.getAppState() : null
  const zoom = appState?.zoom?.value ?? 1

  const toLocalPixel = (sceneX: number, sceneY: number) => {
    if (!appState) {
      return { x: sceneX, y: sceneY }
    }
    const viewport = sceneCoordsToViewportCoords({ sceneX, sceneY }, appState)
    return {
      x: viewport.x - (appState.offsetLeft || 0),
      y: viewport.y - (appState.offsetTop || 0),
    }
  }

  const handleDragPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    eq: EquationObject,
  ) => {
    if (!canWrite || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)

    dragRef.current = {
      id: eq.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: eq.x,
      originY: eq.y,
      lastX: eq.x,
      lastY: eq.y,
      lastSentAt: performance.now(),
    }
    setDraggingId(eq.id)
  }

  const handleDragPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag) return

    const dxScene = (e.clientX - drag.startClientX) / zoom
    const dyScene = (e.clientY - drag.startClientY) / zoom
    const nextX = Math.round(drag.originX + dxScene)
    const nextY = Math.round(drag.originY + dyScene)

    if (nextX === drag.lastX && nextY === drag.lastY) return
    drag.lastX = nextX
    drag.lastY = nextY

    onPreviewMove(drag.id, nextX, nextY)

    const now = performance.now()
    if (now - drag.lastSentAt >= 60) {
      drag.lastSentAt = now
      onCommitUpdate(drag.id, { x: nextX, y: nextY })
    }
  }

  const finishDrag = () => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setDraggingId(null)
    onCommitUpdate(drag.id, { x: drag.lastX, y: drag.lastY })
    setLiveAnnouncement(`Moved equation to ${drag.lastX}, ${drag.lastY}`)
  }

  const handleDragKeyDown = (
    e: ReactKeyboardEvent<HTMLButtonElement>,
    eq: EquationObject,
  ) => {
    if (!canWrite) return
    const step = e.shiftKey ? 24 : 8
    let dx = 0
    let dy = 0
    if (e.key === 'ArrowLeft') dx = -step
    else if (e.key === 'ArrowRight') dx = step
    else if (e.key === 'ArrowUp') dy = -step
    else if (e.key === 'ArrowDown') dy = step
    else return

    e.preventDefault()
    const nextX = Math.round(eq.x + dx)
    const nextY = Math.round(eq.y + dy)
    onPreviewMove(eq.id, nextX, nextY)
    onCommitUpdate(eq.id, { x: nextX, y: nextY })
    setLiveAnnouncement(`Moved equation to ${nextX}, ${nextY}`)
  }

  const adjustScale = (eq: EquationObject, delta: number) => {
    if (!canWrite) return
    const nextScale = Math.max(0.6, Math.min(3.0, Number((eq.scale + delta).toFixed(2))))
    if (nextScale === eq.scale) return
    onCommitUpdate(eq.id, { scale: nextScale })
    setLiveAnnouncement(`Scaled equation to ${Math.round(nextScale * 100)} percent`)
  }

  return (
    <div
      className={`equation-board-layer ${isHighlightActive ? 'is-passthru' : ''}`}
      role="region"
      aria-label="Board equations layer"
    >
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {equations.map((eq) => {
        const pos = toLocalPixel(eq.x, eq.y)
        const isDragging = draggingId === eq.id
        const renderScale = eq.scale * zoom

        return (
          <div
            key={eq.id}
            className={`equation-card ${pos.y < 46 ? 'toolbar-below' : ''} ${canWrite ? 'is-editable' : 'is-readonly'} ${
              isDragging ? 'is-dragging' : ''
            } ${selectedId === eq.id ? 'is-selected' : ''}`}
            style={{
              transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${renderScale})`,
            }}
            onPointerDown={(e) => {
              if (e.button === 0) selectEquation(eq)
            }}
          >
            {canWrite ? (
              <div className="equation-card-toolbar" style={{transform: `scale(${1 / renderScale})`}}>
                <button
                  type="button"
                  className="equation-drag-handle"
                  aria-label={`Move equation ${eq.latex}. Use arrow keys to nudge.`}
                  title="Drag to move or use arrow keys"
                  onPointerDown={(e) => handleDragPointerDown(e, eq)}
                  onPointerMove={handleDragPointerMove}
                  onPointerUp={finishDrag}
                  onLostPointerCapture={finishDrag}
                  onKeyDown={(e) => handleDragKeyDown(e, eq)}
                >
                  <Icon name="grip" size={15} />
                  <span>Move</span>
                </button>
                <div className="equation-card-actions">
                  <button
                    type="button"
                    className="equation-mini-btn"
                    title="Decrease size"
                    aria-label="Decrease equation size"
                    onClick={() => adjustScale(eq, -0.15)}
                  >
                    <Icon name="minus" size={16} />
                  </button>
                  <button
                    type="button"
                    className="equation-mini-btn"
                    title="Increase size"
                    aria-label="Increase equation size"
                    onClick={() => adjustScale(eq, 0.15)}
                  >
                    <Icon name="plus" size={16} />
                  </button>
                  <button
                    type="button"
                    className="equation-mini-btn"
                    title="Edit equation"
                    aria-label="Edit equation"
                    onClick={() => onEditEquation(eq)}
                  >
                    <Icon name="pencil" size={16} />
                  </button>
                  <button
                    type="button"
                    className="equation-mini-btn is-danger"
                    title="Delete equation"
                    aria-label="Delete equation"
                    onClick={() => onDeleteEquation(eq.id)}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              </div>
            ) : null}

            <div className="equation-card-body">
              <EquationRenderer latex={eq.latex} displayMode />
            </div>
          </div>
        )
      })}

      {selectedEquation && inspector.host
        ? createPortal(
          <InspectorFrame
            kind="Equation"
            title={selectedEquation.latex}
            tabs={[
              { id: 'math', label: 'Math' },
              { id: 'style', label: 'Style' },
            ]}
            active={tab}
            onTab={(id) => setTab(id as EquationTab)}
            onClose={() => {
              setSelectedId(null)
              inspector.close()
            }}
          >
            {tab === 'math' ? (
              <>
                <p className="workspace-inspector-note">
                  LaTeX source for this equation. Editing keeps its place on the board.
                </p>
                <code className="workspace-inspector-code">{selectedEquation.latex}</code>
                <button
                  type="button"
                  className="workspace-inspector-action is-primary"
                  disabled={!canWrite}
                  onClick={() => onEditEquation(selectedEquation)}
                >
                  <Icon name="pencil" />
                  Edit equation
                </button>
              </>
            ) : (
              <>
                <p className="workspace-inspector-note">
                  Rendered size <span className="workspace-inspector-value">{Math.round(selectedEquation.scale * 100)}%</span>
                </p>
                <div className="workspace-inspector-row">
                  <button
                    type="button"
                    className="workspace-inspector-action"
                    aria-label="Decrease equation size"
                    disabled={!canWrite || selectedEquation.scale <= 0.6}
                    onClick={() => adjustScale(selectedEquation, -0.15)}
                  >
                    <Icon name="minus" />
                    Smaller
                  </button>
                  <button
                    type="button"
                    className="workspace-inspector-action"
                    aria-label="Increase equation size"
                    disabled={!canWrite || selectedEquation.scale >= 3}
                    onClick={() => adjustScale(selectedEquation, 0.15)}
                  >
                    <Icon name="plus" />
                    Larger
                  </button>
                </div>
              </>
            )}
          </InspectorFrame>,
          inspector.host,
        )
        : null}
    </div>
  )
}
