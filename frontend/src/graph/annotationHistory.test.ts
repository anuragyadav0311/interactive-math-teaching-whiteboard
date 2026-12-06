import { describe, expect, it } from 'vitest'
import { AnnotationHistory } from './annotationHistory.ts'
import type { GraphAnnotation } from '../types/graph.ts'

function mark(id: string, revision: number, color = '#2563eb'): GraphAnnotation {
  return { id, graphId: 'plot', schemaVersion: 2, coordinateSpace: 'graph-data', revision,
    kind: 'pen', authorId: 'user', authorName: 'Writer', createdAt: '', points: [[0, 0], [1, 1]], color, width: 2 }
}

describe('server-confirmed annotation history', () => {
  it('undoes multiple edits of one mark without touching a neighboring mark', () => {
    const history = new AnnotationHistory()
    const original = mark('a', 1)
    const unrelated = mark('b', 1)
    const red = mark('a', 2, '#dc2626')
    history.accept({ id: 'a', graphId: 'plot', action: 'create', before: null, revision: 0 }, original, 1)
    history.accept({ id: 'b', graphId: 'plot', action: 'create', before: null, revision: 0 }, unrelated, 1)
    history.accept({ id: 'a', graphId: 'plot', action: 'edit', before: original, revision: 1 }, red, 2)

    const undo = history.operation('plot', 'undo')!
    expect(undo).toMatchObject({ id: 'a', action: 'edit', revision: 2, draft: { color: '#2563eb' } })
    history.accept(undo, original, 3)
    expect(history.operation('plot', 'undo')).toMatchObject({ id: 'b', action: 'remove', revision: 1 })
    expect(history.operation('plot', 'redo')).toMatchObject({ id: 'a', action: 'edit', revision: 3 })
  })

  it('restores a removed mark against the server tombstone revision', () => {
    const history = new AnnotationHistory()
    const original = mark('a', 7)
    history.accept({ id: 'a', graphId: 'plot', action: 'remove', before: original, revision: 7 }, null, 8)
    const undo = history.operation('plot', 'undo')!
    expect(undo).toMatchObject({ id: 'a', action: 'restore', revision: 8 })
    history.reject(undo)
    expect(history.operation('plot', 'undo')).toBeNull()
    expect(history.operation('plot', 'redo')).toBeNull()
  })
})
