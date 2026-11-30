export type WorkspacePanelMode = 'board' | 'graph3d' | 'split'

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

export interface Graph3DDomain {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export interface Graph3DVector3 {
  x: number
  y: number
  z: number
}

export interface Graph3DPoint2D {
  x: number
  y: number
}

export interface Graph3DCameraState {
  position: Graph3DVector3
  target: Graph3DVector3
}

export interface Graph3DObject {
  id: string
  equation: string
  domain: Graph3DDomain
  scale: number
  position: Graph3DVector3
  rotation: Graph3DVector3
  visible: boolean
  showAxes?: boolean
  showGrid?: boolean
  wireframe?: boolean
  selectedPoint?: Graph3DPoint2D | null
  showTangentPlane?: boolean
  showGradient?: boolean
  showDoubleIntegral?: boolean
  showVectorField?: boolean
  vectorFieldP?: string
  vectorFieldQ?: string
  camera?: Graph3DCameraState
}
