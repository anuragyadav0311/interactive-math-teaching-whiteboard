export type WorkspacePanelMode = 'board' | 'equations' | 'graph3d'

export interface BoardPermissionSummary {
  canWrite: boolean
  canHighlight: boolean
  isEducator: boolean
}

export interface HighlightPoint {
  x: number
  y: number
}

export interface HighlightStroke {
  id: string
  color: string
  width: number
  points: HighlightPoint[]
}

export interface UserHighlightLayer {
  userId: string
  userName: string
  strokes: HighlightStroke[]
}

export type HighlightLayerMap = Record<string, UserHighlightLayer>

export interface EquationObject {
  id: string
  type: 'equation'
  latex: string
  x: number
  y: number
  scale: number
  rotation: number
}
