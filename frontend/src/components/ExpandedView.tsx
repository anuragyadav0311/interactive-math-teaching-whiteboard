import { useContext, useEffect, useRef, useState } from 'react'
import { useClassPresentation } from '../store/classInspection.ts'
import { cursorColorFor } from '../store/cursors.ts'
import { createPortal } from 'react-dom'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useInspector } from './Inspector/inspectorContext.tsx'
import { Icon } from './ui/Icon.tsx'
import { BoardLaserOverlay } from './Whiteboard/BoardLaserOverlay.tsx'
import { DrawingToolsContext } from '../tools/useDrawingTools.ts'
import { toolDefinition, type PrimaryTool } from '../tools/drawingTools.ts'

/**
 * A full-viewport reading of one card.
 *
 * The card normally lives inside the board's zoomed, transformed container, so a
 * `position: fixed` panel inside it would be positioned against Excalidraw's
 * transform rather than the window. The overlay therefore renders at the top of
 * the app and owns the usual dialog contract itself: focus moves in when it
 * opens, Tab stays inside, Escape closes, and focus goes back to what opened it.
 */
export function ExpandedView({
  label,
  graphId,
  onClose,
  laser,
  canWrite = false,
  children,
}: {
  label: string
  graphId?:string
  onClose: () => void
  /** The laser trail lives above the lifted card, where the board one cannot reach. */
  laser?: { active: boolean; enabled: boolean }
  canWrite?: boolean
  children: ReactNode
}) {
  const presentation=useClassPresentation()
  const panelRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const drawing = useContext(DrawingToolsContext)
  const inspector = useInspector()
  const tools: PrimaryTool[] = ['select', 'hand']
  if (canWrite) tools.push('pen', 'line', 'arrow', 'rectangle', 'ellipse', 'text')
  if (laser?.enabled) tools.push('laser', 'highlighter')
  if (canWrite || laser?.enabled) tools.push('eraser')

  useEffect(() => {
    const previous = document.activeElement
    returnFocus.current = previous instanceof HTMLElement ? previous : null
    const panel = panelRef.current
    const first = panel?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    )
    ;(first ?? panel)?.focus()
    return () => {
      returnFocus.current?.focus()
    }
  }, [])

  const focusables = (): HTMLElement[] =>
    Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((element) => element.offsetParent !== null || element === document.activeElement)

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (drawing && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]'))) {
      const shortcut: Record<string, PrimaryTool> = { k: 'laser', h: 'hand', v: 'select', p: 'pen', e: 'eraser' }
      const next = shortcut[event.key.toLowerCase()]
      if (next && tools.includes(next)) {
        event.preventDefault()
        event.stopPropagation()
        drawing.setTool(next)
        return
      }
    }
    if (event.key === 'Escape') {
      // The canvas clears a pinned inspection first and stops propagation while it
      // has one, so Escape here means "nothing pinned: close the view".
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const items = focusables()
    if (items.length === 0) {
      event.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === first || !panelRef.current?.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const sharePlotPointer = (event: ReactPointerEvent<HTMLDivElement>, ended = false) => {
    if (!graphId || !(event.target instanceof Element) ||
      event.target.closest('.workspace-inspector, button, input, select, textarea')) return
    const plot = event.currentTarget.querySelector('.graph-canvas-svg, .graph3d-viewport')
    const box = plot?.getBoundingClientRect()
    if (!box || box.width <= 0 || box.height <= 0) return
    const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) presentation.moveCursor({ graphId, x, y,
      erasing: !ended && drawing?.tool === 'eraser' && Boolean(canWrite || laser?.enabled) && Boolean(event.buttons & 1) })
  }

  return createPortal(
    <div className="expanded-view" role="dialog" aria-modal="true" aria-label={label} onPointerDown={(event) => event.stopPropagation()}>
      <div className="expanded-view-panel" ref={panelRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="expanded-view-bar">
          <h2>{label}</h2>
          {drawing && <div className="expanded-view-tools" role="toolbar" aria-label="Expanded drawing tools">
            {tools.map((tool) => <button key={tool} type="button" className="graph-mini-btn"
              aria-pressed={drawing.tool === tool} onClick={() => drawing.setTool(tool)}>{toolDefinition(tool).label}</button>)}
          </div>}
          <button type="button" className="graph-mini-btn is-icon" aria-expanded={inspector.propertiesVisible}
            aria-label={inspector.propertiesVisible ? 'Hide properties' : 'Show properties'}
            onClick={inspector.toggleProperties}><Icon name="palette" size={15} /></button>
          <button
            type="button"
            className="graph-mini-btn"
            data-expanded-close
            aria-label={`Close the expanded ${label.toLowerCase()}`}
            onClick={onClose}
          >
            Close
          </button>
        </div>
        <div className="expanded-view-body"
          onPointerDownCapture={event => sharePlotPointer(event)}
          onPointerMoveCapture={event => sharePlotPointer(event)}
          onPointerUpCapture={event => sharePlotPointer(event, true)}
          onPointerCancelCapture={event => sharePlotPointer(event, true)}
          onPointerMove={event=>event.stopPropagation()}>
          <div className="expanded-properties-anchor" ref={inspector.setExpandedDockAnchor} />
          {children}
          {graphId && <ExpandedGraphCursors graphId={graphId} panelRef={panelRef} />}
          {laser ? <BoardLaserOverlay dialog enabled={laser.enabled} active={laser.active} /> : null}
        </div>
      </div>
    </div>, document.body,
  )
}


function ExpandedGraphCursors({graphId,panelRef}:{graphId:string;panelRef:React.RefObject<HTMLDivElement|null>}){
  const {cursors}=useClassPresentation()
  const [box,setBox]=useState<DOMRect|null>(null)
  useEffect(()=>{
    const panel=panelRef.current
    if(!panel)return
    const body=panel.querySelector('.expanded-view-body')
    const plot=body?.querySelector('.graph-canvas-svg, .graph3d-viewport')
    if(!plot)return
    const update=()=>setBox(plot.getBoundingClientRect())
    const ro=new ResizeObserver(update);ro.observe(plot);update()
    window.addEventListener('resize',update)
    return()=>{ro.disconnect();window.removeEventListener('resize',update)}
  },[panelRef])
  if(!box)return null
  return createPortal(<div className="graph-lifted-cursor-layer" aria-hidden="true"
      style={{position:'fixed',left:box.left,top:box.top,width:box.width,height:box.height,pointerEvents:'none',zIndex:10001}}>
    {Object.values(cursors).filter(c=>c.graphId===graphId).map(c=>{
      const color=cursorColorFor(c.userId)
      return <div key={c.userId}>
        {c.eraseTrail && c.eraseTrail.length > 1 && <svg className="remote-eraser-overlay" aria-hidden="true">
          <polyline data-remote-eraser points={c.eraseTrail.map(p => p.x * box.width + ',' + p.y * box.height).join(' ')} />
        </svg>}
        <div className="remote-cursor graph-remote-cursor"
        style={{transform:`translate(${c.x*box.width}px, ${c.y*box.height}px)`,color}}>
        <svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 1.5 L13 8 L7.6 9.2 L5.2 14 Z" fill="currentColor" stroke="#fff" strokeWidth="1"/></svg>
        <span className="remote-cursor-name" style={{backgroundColor:color}}>{c.userName}</span>
        </div>
      </div>
    })}
  </div>,document.body)
}
