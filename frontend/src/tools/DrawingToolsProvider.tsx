import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Attachment2D, Attachment3D, DrawingTarget, PrimaryTool } from './drawingTools.ts'
import { DrawingToolsContext, type DrawingToolsValue, type SelectedGraph } from './useDrawingTools.ts'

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
