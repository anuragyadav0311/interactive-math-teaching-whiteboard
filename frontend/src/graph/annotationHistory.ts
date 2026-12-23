import type { AnnotationCommand, AnyAnnotationDraft, GraphAnnotation, SceneAnnotation } from '../types/graph.ts'

type EditableAnnotation = GraphAnnotation | SceneAnnotation

type Action = AnnotationCommand['action']
type Direction = 'undo' | 'redo'

export interface AnnotationHistoryEntry {
  id: string
  graphId: string
  before: EditableAnnotation | null
  after: EditableAnnotation | null
  revision: number
}

export interface AnnotationOperation {
  action: Action
  id: string
  graphId: string
  revision: number
  before: EditableAnnotation | null
  draft?: AnyAnnotationDraft
  history?: { direction: Direction; entry: AnnotationHistoryEntry }
}

function draftOf(mark: EditableAnnotation): AnyAnnotationDraft {
  const { id, graphId, kind, color, width, points, text } = mark
  const draft = { id, graphId, kind, color, width, points, text }
  if (mark.coordinateSpace === 'scene-surface') return { ...draft, schemaVersion: 2, coordinateSpace: 'scene-surface', surfaceId: mark.surfaceId }
  if (mark.coordinateSpace === 'scene-screen') return { ...draft, schemaVersion: 2, coordinateSpace: 'scene-screen', ...(mark.sourceAspect ? { sourceAspect: mark.sourceAspect } : {}) }
  return draft
}

export class AnnotationHistory {
  private undo: AnnotationHistoryEntry[] = []
  private redo: AnnotationHistoryEntry[] = []

  peek(graphId: string, direction: Direction): AnnotationHistoryEntry | undefined {
    return this[direction].findLast((entry) => entry.graphId === graphId)
  }

  operation(graphId: string, direction: Direction): AnnotationOperation | null {
    const entry = this.peek(graphId, direction)
    if (!entry) return null
    const desired = direction === 'undo' ? entry.before : entry.after
    const current = direction === 'undo' ? entry.after : entry.before
    return {
      id: entry.id,
      graphId,
      revision: entry.revision,
      action: desired === null ? 'remove' : current === null ? 'restore' : 'edit',
      draft: desired ? draftOf(desired) : undefined,
      before: current,
      history: { direction, entry },
    }
  }

  accept(operation: AnnotationOperation, after: EditableAnnotation | null, revision: number): void {
    const { id, graphId, before, history } = operation
    if (!history) {
      this.undo = [...this.undo, { id, graphId, before, after, revision }].slice(-128)
      this.redo = this.redo.filter((entry) => entry.graphId !== graphId)
      return
    }
    const { direction, entry } = history
    const destination = direction === 'undo' ? 'redo' : 'undo'
    this[direction] = this[direction].filter((candidate) => candidate !== entry)
    // Undoing a newer edit restores the preceding edit's expected state. Update
    // only that mark's next entry, leaving all unrelated revisions intact.
    const neighbor = this[direction].findLastIndex((candidate) => candidate.id === id)
    if (neighbor !== -1) {
      this[direction][neighbor] = { ...this[direction][neighbor], revision }
    }
    this[destination].push({ ...entry, revision })
  }

  reject(operation: AnnotationOperation): void {
    if (operation.history) {
      const { direction, entry } = operation.history
      this[direction] = this[direction].filter((candidate) => candidate !== entry)
    }
  }

  removeMarks(ids: ReadonlySet<string>): void {
    this.undo = this.undo.filter((entry) => !ids.has(entry.id))
    this.redo = this.redo.filter((entry) => !ids.has(entry.id))
  }

  removeGraph(graphId: string): void {
    this.undo = this.undo.filter((entry) => entry.graphId !== graphId)
    this.redo = this.redo.filter((entry) => entry.graphId !== graphId)
  }
}

export interface AnnotationEditing {
  canManage: (mark: Pick<GraphAnnotation, 'authorId'>) => boolean
  isPending: (id: string) => boolean
  edit: (before: EditableAnnotation, draft: AnyAnnotationDraft) => void
  canUndo: (graphId: string) => boolean
  canRedo: (graphId: string) => boolean
  undo: (graphId: string) => void
  redo: (graphId: string) => void
}
