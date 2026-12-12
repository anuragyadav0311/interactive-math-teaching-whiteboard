import { createContext, useContext } from 'react'
import type { Attachment2D, Attachment3D, DrawingTarget, PrimaryTool } from './drawingTools.ts'

export interface SelectedGraph {
  kind: '2d' | '3d'
  id: string
}

export interface DrawingToolsValue {
  tool: PrimaryTool
  setTool: (tool: PrimaryTool) => void
  attachment2D: Attachment2D
  setAttachment2D: (attachment: Attachment2D) => void
  attachment3D: Attachment3D
  setAttachment3D: (attachment: Attachment3D) => void
  /**
   * Colour and width for every new mark. Excalidraw's properties panel is the
   * normal source (the wrapper adopts it on change); these defaults cover the
   * first frame, before the board has reported a style.
   */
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

export const DrawingToolsContext = createContext<DrawingToolsValue | null>(null)

export function useDrawingTools(): DrawingToolsValue {
  const value = useContext(DrawingToolsContext)
  if (!value) throw new Error('useDrawingTools must be used inside DrawingToolsProvider')
  return value
}
