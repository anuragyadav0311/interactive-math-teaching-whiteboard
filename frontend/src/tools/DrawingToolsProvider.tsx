import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Attachment2D, Attachment3D, DrawingTarget, PrimaryTool } from './drawingTools.ts'

export interface SelectedGraph {
  kind: '2d' | '3d'
  id: string
}

interface DrawingToolsValue {
  tool: PrimaryTool
  setTool: (tool: PrimaryTool) => void
  attachment2D: Attachment2D
  setAttachment2D: (attachment: Attachment2D) => void
  attachment3D: Attachment3D
  setAttachment3D: (attachment: Attachment3D) => void
  /** Colour and width for new graph/scene marks; the board keeps Excalidraw's defaults. */
  color: string
  setColor: (color: string) => void
  width: number
  setWidth: (width: number) => void
  /** The last surface a gesture touched, so one Undo button targets the right history. */
  lastTarget: DrawingTarget
  noteTarget: (target: DrawingTarget) => void
  /** The graph selected on the board, for contextual attachment controls. */
  selectedGraph: SelectedGraph | null
  setSelectedGraph: (graph: SelectedGraph | null) => void
}

const DrawingToolsContext = createContext<DrawingToolsValue | null>(null)

export function DrawingToolsProvider({ children }: { children: ReactNode }) {
  const [tool, setToolState] = useState<PrimaryTool>('select')
  const [attachment2D, setAttachment2D] = useState<Attachment2D>('graph')
  const [attachment3D, setAttachment3D] = useState<Attachment3D>('view')
  const [color, setColor] = useState('#2563eb')
  const [width, setWidth] = useState(3)
  const [selectedGraph, setSelectedGraph] = useState<SelectedGraph | null>(null)
  const [lastTarget, setLastTarget] = useState<DrawingTarget>({ kind: 'board' })

  // A gesture that ends mid-flight (revocation, Escape) must not leave the
  // pointer stuck in the previous target's history.
  const targetRef = useRef(lastTarget)
  const noteTarget = useCallback((target: DrawingTarget) => {
    targetRef.current = target
    setLastTarget(target)
  }, [])

  const setTool = useCallback((next: PrimaryTool) => setToolState(next), [])

  const value = useMemo<DrawingToolsValue>(() => ({
    tool, setTool, attachment2D, setAttachment2D, attachment3D, setAttachment3D,
    color, setColor, width, setWidth, lastTarget, noteTarget, selectedGraph, setSelectedGraph,
  }), [tool, setTool, attachment2D, attachment3D, color, width, lastTarget, noteTarget, selectedGraph])

  return <DrawingToolsContext.Provider value={value}>{children}</DrawingToolsContext.Provider>
}

export function useDrawingTools(): DrawingToolsValue {
  const value = useContext(DrawingToolsContext)
  if (!value) throw new Error('useDrawingTools must be used inside DrawingToolsProvider')
  return value
}
