import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

export type InspectorKind = 'graph-2d' | 'graph-3d' | 'equation' | 'annotation' | 'tool'

export interface InspectorRequest {
  /** Identifies the object, so only its owner renders the panel. */
  key: string
  kind: InspectorKind
  title: string
  /** True when the teacher opened it; auto-opened panels never steal focus. */
  focusOnOpen?: boolean
}

interface InspectorApi {
  request: InspectorRequest | null
  suppressed: boolean
  host: HTMLElement | null
  setHost: (node: HTMLElement | null) => void
  open: (request: InspectorRequest) => void
  close: () => void
}

const InspectorContext = createContext<InspectorApi | null>(null)

/**
 * One contextual inspector for the workspace (M8.P2).
 *
 * The selected object owns its panel content and portals it into one docked
 * host, so there is never a second properties panel competing with the first —
 * and no panel at all while a native board shape is selected, which is exactly
 * what Excalidraw's own element editing expects.
 *
 * Escape closes it and focus returns to the control that opened it. A panel that
 * opened itself (an annotation being selected) leaves focus where the teacher
 * put it.
 */
export function InspectorProvider({
  children,
  suppressed = false,
}: {
  children: ReactNode
  suppressed?: boolean
}) {
  const [request, setRequest] = useState<InspectorRequest | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)

  const open = useCallback((next: InspectorRequest) => {
    const active = document.activeElement
    triggerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    setRequest(next)
  }, [])

  const close = useCallback(() => {
    setRequest(null)
    const trigger = triggerRef.current
    triggerRef.current = null
    if (trigger?.isConnected) {
      requestAnimationFrame(() => trigger.focus())
    }
  }, [])

  useEffect(() => {
    if (!request) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [request, close])

  const value = useMemo<InspectorApi>(
    () => ({ request, suppressed, host, setHost, open, close }),
    [request, suppressed, host, open, close],
  )

  return <InspectorContext.Provider value={value}>{children}</InspectorContext.Provider>
}

/** The fallback keeps a card renderable on its own (tests, expanded view). */
const STANDALONE: InspectorApi = {
  request: null,
  suppressed: false,
  host: null,
  setHost: () => undefined,
  open: () => undefined,
  close: () => undefined,
}

export function useInspector(): InspectorApi {
  return useContext(InspectorContext) ?? STANDALONE
}

/** The single docked host every selected object portals its panel into. */
export function InspectorDock() {
  const { request, suppressed, setHost } = useInspector()
  // An app-owned object inspector (a selected graph, equation or annotation)
  // is a deliberate selection. It wins over a stale native Excalidraw selection
  // and the wrapper clears that selection in the same commit. The tool
  // inspector still yields to a selected native shape, whose own properties
  // panel is the right one to show.
  const open = Boolean(request) && (!suppressed || request?.kind !== 'tool')
  return (
    <aside
      className="workspace-inspector"
      aria-label="Inspector"
      data-open={open ? 'true' : 'false'}
      aria-hidden={open ? undefined : true}
      ref={setHost}
    />
  )
}
