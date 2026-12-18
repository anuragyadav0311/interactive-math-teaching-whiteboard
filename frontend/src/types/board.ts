export type WorkspacePanelMode = 'board' | 'equations' | 'graph3d'

export interface BoardPermissionSummary {
  canWrite: boolean
  canHighlight: boolean
  isEducator: boolean
}

/** A selectable pen colour for the personal highlight layer. */
export interface HighlightColorOption {
  name: string
  hex: string
}

export interface HighlightPoint {
  x: number
  y: number
}

/** Graph placements that a board-space stroke was deliberately drawn across. */
export interface StrokeGraphPlacement {
  graphId: string
  /** x, y, width, height, z-index in board scene coordinates. */
  placement: [number, number, number, number, number]
}

export interface HighlightStroke {
  id: string
  color: string
  width: number
  points: HighlightPoint[]
  /**
   * Set when the stroke was drawn **over a graph**.
   *
   * For a 2D graph the points are in its *data* coordinates, and the stroke is
   * rendered by the graph card rather than by the board overlay — which is what
   * makes a participant's highlight stay on the curve it was drawn on when the
   * graph is panned or zoomed. A 3D view stroke also carries a viewKey.
   * Absent graphId means board-scene coordinates.
   *
   * The highlight channel is the right home for this: it is already permissioned
   * by `can_highlight`, already per-user, already broadcast, and already
   * non-destructive. Persisting a participant's pointing as board content would
   * quietly turn `can_highlight` into a write permission.
   */
  graphId?: string
  aboveGraphs?: StrokeGraphPlacement[]
  /** A normalized screen/view stroke attached to a 3D scene. */
  viewKey?: string
  /**
   * Optional creation time retained for session payload compatibility.
   * Layering uses aboveGraphs rather than timestamps.
   */
  createdAt?: number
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
