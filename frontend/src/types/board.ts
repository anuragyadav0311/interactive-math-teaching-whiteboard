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

export interface HighlightStroke {
  id: string
  color: string
  width: number
  points: HighlightPoint[]
  /**
   * Set when the stroke was drawn **over a graph**.
   *
   * Such a stroke's points are in that graph's *data* coordinates, and it is
   * rendered by the graph card rather than by the board overlay — which is what
   * makes a participant's highlight stay on the curve it was drawn on when the
   * graph is panned or zoomed. Absent means scene coordinates, as before.
   *
   * The highlight channel is the right home for this: it is already permissioned
   * by `can_highlight`, already per-user, already broadcast, and already
   * non-destructive. Persisting a participant's pointing as board content would
   * quietly turn `can_highlight` into a write permission.
   */
  graphId?: string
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
