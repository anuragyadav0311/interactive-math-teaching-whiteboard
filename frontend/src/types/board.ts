export type WorkspacePanelMode = 'board' | 'equations' | 'graph3d'

export interface BoardPermissionSummary {
  canWrite: boolean
  canHighlight: boolean
  isEducator: boolean
}
