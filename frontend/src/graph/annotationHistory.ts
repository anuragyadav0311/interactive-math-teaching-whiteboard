import type { AnnotationCommand, AnnotationDraft, GraphAnnotation } from '../types/graph.ts'

type Action = AnnotationCommand['action']
type Direction = 'undo' | 'redo'

export interface AnnotationHistoryEntry {
  id: string
  graphId: string
  before: GraphAnnotation | null
  after: GraphAnnotation | null
  revision: number
}

export interface AnnotationOperation {
  action: Action
  id: string
  graphId: string
  revision: number
  before: GraphAnnotation | null
  draft?: AnnotationDraft
  history?: { direction: Direction; entry: AnnotationHistoryEntry }
}

function draftOf(mark: GraphAnnotation): AnnotationDraft {
  const { id, graphId, kind, color, width, points, text } = mark
  return { id, graphId, kind, color, width, points, text }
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

  accept(operation: AnnotationOperation, after: GraphAnnotation | null, revision: number): void {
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

  removeGraph(graphId: string): void {
    this.undo = this.undo.filter((entry) => entry.graphId !== graphId)
    this.redo = this.redo.filter((entry) => entry.graphId !== graphId)
  }
}

export interface AnnotationEditing {
  canManage: (mark: GraphAnnotation) => boolean
  isPending: (id: string) => boolean
  edit: (before: GraphAnnotation, draft: AnnotationDraft) => void
  canUndo: (graphId: string) => boolean
  canRedo: (graphId: string) => boolean
  undo: (graphId: string) => void
  redo: (graphId: string) => void
}
