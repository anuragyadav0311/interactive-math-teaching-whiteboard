import { cancelActiveGraphDrag } from '../../graph/cardPlacement.ts'
import { createPortal } from 'react-dom'
import { Icon } from '../ui/Icon.tsx'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

export type InspectorKind = 'graph-2d' | 'graph-3d' | 'equation' | 'annotation' | 'math-assistance'

export interface InspectorRequest {
  /** Identifies the object, so only its owner renders the panel. */
  key: string
  kind: InspectorKind
  title: string
  /** True when the teacher opened it; auto-opened panels never steal focus. */
  focusOnOpen?: boolean
  /** An explicit properties command may reveal a previously hidden dock. */
  reveal?: boolean
}

interface InspectorApi {
  request: InspectorRequest | null
  drawingHost: HTMLElement | null
  drawingExpanded: boolean
  drawingRelevant: boolean
  nativePropertiesPresent: boolean
  setNativePropertiesPresent: (present: boolean) => void
  setDrawingRelevant: (relevant: boolean) => void
  propertiesVisible: boolean
  setToolPropertiesDeferred: (deferred: boolean) => void
  setDrawingExpanded: (expanded: boolean) => void
  toggleProperties: () => void
  setDockAnchor: (node: HTMLElement | null) => void
  dockAnchor: HTMLElement | null
  expandedDockAnchor: HTMLElement | null
  setExpandedDockAnchor: (node: HTMLElement | null) => void
  setDrawingHost: (node: HTMLElement | null) => void
  host: HTMLElement | null
  setHost: (node: HTMLElement | null) => void
  open: (request: InspectorRequest) => void
  close: () => void
}

const InspectorContext = createContext<InspectorApi | null>(null)

/** One properties dock contains independent drawing and selected-object sections.
 * The editor supplies a layout anchor. Expanded graph views temporarily supply
 * their own anchor so the same controls remain usable inside the dialog.
 */
export function InspectorProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<InspectorRequest | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [drawingHost, setDrawingHost] = useState<HTMLElement | null>(null)
  const [drawingExpanded, setDrawingExpanded] = useState(true)
  const [drawingRelevant, setDrawingRelevant] = useState(false)
  const [nativePropertiesPresent, setNativePropertiesPresent] = useState(false)
  const [propertiesWanted, setPropertiesWanted] = useState(true)
  const [toolPropertiesDeferred, setToolPropertiesDeferred] = useState(false)
  const propertiesVisible = propertiesWanted && !toolPropertiesDeferred
  const [dockAnchor, setDockAnchor] = useState<HTMLElement | null>(null)
  const [expandedDockAnchor, setExpandedDockAnchor] = useState<HTMLElement | null>(null)
  const toggleProperties = useCallback(() => {
    if (toolPropertiesDeferred) {
      setToolPropertiesDeferred(false)
      setPropertiesWanted(true)
    } else setPropertiesWanted(visible => !visible)
  }, [toolPropertiesDeferred])
  const triggerRef = useRef<HTMLElement | null>(null)
  const focusGeneration = useRef(0)

  const open = useCallback((next: InspectorRequest) => {
    focusGeneration.current += 1
    const active = document.activeElement
    triggerRef.current = next.reveal && active instanceof HTMLElement && active !== document.body ? active : null
    if (next.reveal) {
      setToolPropertiesDeferred(false)
      setPropertiesWanted(true)
    }
    setRequest(next)
  }, [])

  const close = useCallback(() => {
    setRequest(null)
    const trigger = triggerRef.current
    triggerRef.current = null
    if (trigger?.isConnected) {
      const document = trigger.ownerDocument
      const closingFocus = document.activeElement
      const generation = ++focusGeneration.current
      requestAnimationFrame(() => {
        // Let the dock unmount, but never take back focus after a newer
        // inspector opens or the user has already moved to another control.
        if (generation !== focusGeneration.current || !trigger.isConnected) return
        const active = document.activeElement
        if (!active || active === document.body || active === closingFocus) {
          trigger.focus()
        }
      })
    }
  }, [])

  useEffect(() => {
    if (nativePropertiesPresent) setDrawingExpanded(true)
  }, [nativePropertiesPresent])

  useEffect(() => {
    const hasDrawing = drawingExpanded && (drawingRelevant || nativePropertiesPresent)
    if (!propertiesVisible || (!request && !hasDrawing)) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (cancelActiveGraphDrag()) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      const target = event.target instanceof Element ? event.target : null
      // A focused private two-step decision owns Escape until the teacher
      // chooses to leave it. Let the assistance panel cancel the decision
      // instead of retiring the whole draft in the global capture handler.
      // Ordinary inspector Escape and graph-drag cancellation remain intact.
      if (request?.kind === 'math-assistance' && target?.closest('[data-private-tool-switch="true"]')) return
      if (target?.closest('input, textarea, select, math-field, [contenteditable="true"]')) return
      if (document.querySelector('dialog[open], .row-menu-panel, .menu-popover, .workspace-board-menu[data-open="true"], .dropdown-menu-container')) return
      if (expandedDockAnchor && !expandedDockAnchor.contains(event.target as Node)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (request) close()
      else setDrawingExpanded(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [request, close, drawingExpanded, drawingRelevant, nativePropertiesPresent, propertiesVisible, expandedDockAnchor])

  const value = useMemo<InspectorApi>(
    () => ({ request, host, setHost, open, close, drawingHost, drawingExpanded, drawingRelevant, setDrawingRelevant, nativePropertiesPresent, setNativePropertiesPresent,
      propertiesVisible, setToolPropertiesDeferred, setDrawingExpanded, toggleProperties, setDockAnchor, dockAnchor, setDrawingHost, expandedDockAnchor, setExpandedDockAnchor }),
    [request, host, open, close, drawingHost, drawingExpanded, drawingRelevant, nativePropertiesPresent, propertiesVisible, toggleProperties, dockAnchor, expandedDockAnchor],
  )

  return <InspectorContext.Provider value={value}>{children}</InspectorContext.Provider>
}

/** The fallback keeps a card renderable on its own (tests, expanded view). */
const STANDALONE: InspectorApi = {
  request: null,
  drawingHost: null,
  drawingExpanded: true,
  drawingRelevant: false,
  nativePropertiesPresent: false,
  setNativePropertiesPresent: () => undefined,
  setDrawingRelevant: () => undefined,
  propertiesVisible: true,
  setToolPropertiesDeferred: () => undefined,
  setDrawingExpanded: () => undefined,
  toggleProperties: () => undefined,
  setDockAnchor: () => undefined,
  dockAnchor: null,
  expandedDockAnchor: null,
  setExpandedDockAnchor: () => undefined,
  setDrawingHost: () => undefined,
  host: null,
  setHost: () => undefined,
  open: () => undefined,
  close: () => undefined,
}

export function useInspector(): InspectorApi {
  return useContext(InspectorContext) ?? STANDALONE
}

/** The pinned native editor supplies the dock anchor on desktop and mobile. */
export function InspectorDock() {
  const { propertiesVisible, setHost, setDrawingHost, dockAnchor, expandedDockAnchor, drawingRelevant, request, nativePropertiesPresent, drawingExpanded, setDrawingExpanded } = useInspector()
  const hasNative = nativePropertiesPresent && !expandedDockAnchor &&
    !(import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1' && request?.kind === 'math-assistance')
  // Keep the portal target and both section hosts stable while Excalidraw
  // swaps its desktop and mobile layout trees or the graph expands.
  const [mount] = useState(() => {
    const element = document.createElement('div')
    element.className = 'workspace-inspector-mount'
    return element
  })
  const fallback = useRef<HTMLDivElement>(null)
  const anchor = expandedDockAnchor ?? dockAnchor
  useLayoutEffect(() => {
    const parent = anchor ?? fallback.current
    if (!parent) return
    parent.appendChild(mount)
    return () => { if (mount.parentElement === parent) mount.remove() }
  }, [anchor, mount])
  const dock = (
    <>
      {hasNative && propertiesVisible ? (
        <button className="workspace-native-properties-toggle" type="button" aria-expanded={drawingExpanded}
          onClick={() => setDrawingExpanded(!drawingExpanded)}>
          <Icon name="pen" size={16} />
          <span>Drawing properties</span>
          <Icon name="chevronDown" size={14} />
        </button>
      ) : null}
      <aside className="workspace-inspector" aria-label="Properties" data-open={propertiesVisible && (drawingRelevant || request || hasNative) ? 'true' : 'false'} hidden={!propertiesVisible}>
        <div className="workspace-drawing-properties" ref={setDrawingHost} />
        <div className="workspace-object-properties" ref={setHost} />
      </aside>
    </>
  )
  return <><div className="workspace-inspector-fallback" ref={fallback} />{createPortal(dock, mount)}</>
}
