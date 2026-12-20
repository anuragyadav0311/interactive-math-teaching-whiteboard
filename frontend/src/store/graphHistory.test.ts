import { describe, expect, it } from 'vitest'
import { createDefaultScene3D } from '../graph3d/spec.ts'
import { createGraphSpec } from '../graph/spec.ts'
import type { AnyGraphSpec, GraphSpec } from '../types/graph.ts'
import {
  canRedo,
  canUndo,
  clearHistory,
  confirmHistoryReplay,
  dropGraphHistory,
  EMPTY_HISTORY,
  MAX_HISTORY,
  recordEntry,
  redo,
  redoLabel,
  sameGraphContent,
  undo,
  undoLabel,
} from './graphHistory.ts'

/**
 * Graph undo/redo.
 *
 * The point of these tests is not that an array pops: it is that undo returns an
 * *action* which the caller replays through the normal edit path, and that a
 * no-op edit or a remote change cannot make Undo do something surprising.
 */

function specWith(expression: string, id = 'grf_test'): GraphSpec {
  const spec = createGraphSpec()
  return {
    ...spec,
    // A stable id: `createGraphSpec` mints a fresh one, and before/after must
    // describe the *same* graph or undo would target the wrong card.
    id,
    definition: {
      ...spec.definition,
      curves: [{ ...spec.definition.curves[0], expression }],
    },
  }
}

function record(
  history: ReturnType<typeof clearHistory>,
  before: AnyGraphSpec | null,
  after: AnyGraphSpec | null,
  label = 'edit',
) {
  const graphId = (after ?? before)!.id
  return recordEntry(history, { graphId, before, after, label })
}

describe('recording', () => {
  it('starts empty and offers nothing to undo', () => {
    expect(canUndo(EMPTY_HISTORY)).toBe(false)
    expect(canRedo(EMPTY_HISTORY)).toBe(false)
    expect(undo(EMPTY_HISTORY)).toBeNull()
    expect(redo(EMPTY_HISTORY)).toBeNull()
  })

  it('records an edit and exposes what it would undo', () => {
    const before = specWith('x')
    const after = specWith('x^2')
    const history = record(EMPTY_HISTORY, before, after, 'change expression')
    expect(canUndo(history)).toBe(true)
    expect(undoLabel(history)).toBe('change expression')
  })

  it('ignores an edit that changed nothing', () => {
    const spec = specWith('x')
    const history = record(EMPTY_HISTORY, spec, { ...spec })
    // A click that changed nothing must not leave a no-op on the undo stack.
    expect(canUndo(history)).toBe(false)
  })

  it('drops the oldest entry past the limit', () => {
    let history = EMPTY_HISTORY
    for (let index = 0; index < MAX_HISTORY + 10; index += 1) {
      history = record(history, specWith(`x + ${index}`), specWith(`x + ${index + 1}`))
    }
    expect(history.past).toHaveLength(MAX_HISTORY)
  })
})

describe('undo', () => {
  it('returns the previous content as an update', () => {
    const before = specWith('x')
    const after = specWith('x^2')
    const history = record(EMPTY_HISTORY, before, after)
    const result = undo(history)!
    expect(result.action).toMatchObject({ type: 'update', graphId: before.id })
    expect((result.action as { spec: GraphSpec }).spec.definition.curves[0].expression).toBe('x')
  })

  it('turns undoing a creation into a delete', () => {
    const created = specWith('x')
    const history = record(EMPTY_HISTORY, null, created)
    expect(undo(history)!.action).toEqual({ type: 'delete', graphId: created.id })
  })

  it('turns undoing a deletion into a recreation of the deleted graph', () => {
    const before = specWith('x')
    const history = record(EMPTY_HISTORY, before, null)
    expect(undo(history)!.action).toMatchObject({ type: 'create', graphId: before.id })
  })

  it('moves the entry to the redo stack', () => {
    const history = record(EMPTY_HISTORY, specWith('x'), specWith('x^2'))
    const result = undo(history)!
    expect(canUndo(result.history)).toBe(false)
    expect(canRedo(result.history)).toBe(true)
    expect(redoLabel(result.history)).toBe('edit')
  })
})

describe('redo', () => {
  it('returns the edited content again', () => {
    const before = specWith('x')
    const after = specWith('x^2')
    const undone = undo(record(EMPTY_HISTORY, before, after))!
    const redone = redo(undone.history)!
    expect(redone.action).toMatchObject({ type: 'update', graphId: before.id })
    expect((redone.action as { spec: GraphSpec }).spec.definition.curves[0].expression).toBe('x^2')
  })

  it('re-creates a graph whose creation was undone', () => {
    const created = specWith('x')
    const undone = undo(record(EMPTY_HISTORY, null, created))!
    expect(redo(undone.history)!.action).toMatchObject({ type: 'create', graphId: created.id })
  })

  it('deletes again when redoing a deletion', () => {
    const before = specWith('x')
    const undone = undo(record(EMPTY_HISTORY, before, null))!
    expect(redo(undone.history)!.action).toEqual({ type: 'delete', graphId: before.id })
  })

  it('is discarded by a new edit', () => {
    const before = specWith('x')
    const undone = undo(record(EMPTY_HISTORY, before, specWith('x^2')))!
    expect(canRedo(undone.history)).toBe(true)
    const branched = record(undone.history, before, specWith('sin(x)'))
    // A new edit invalidates the redo branch, as in any text editor.
    expect(canRedo(branched)).toBe(false)
  })
})

describe('remote changes', () => {
  it('forgets one graph without touching the others', () => {
    const first = specWith('x', 'grf_a')
    const second = specWith('t', 'grf_b')
    let history = record(EMPTY_HISTORY, first, specWith('x^2', 'grf_a'))
    history = record(history, second, specWith('t^2', 'grf_b'))
    const pruned = dropGraphHistory(history, first.id)
    expect(pruned.past).toHaveLength(1)
    expect(pruned.past[0].graphId).toBe(second.id)
  })

  it('forgets entries on both stacks', () => {
    const spec = specWith('x')
    const undone = undo(record(EMPTY_HISTORY, spec, specWith('x^2')))!
    expect(dropGraphHistory(undone.history, spec.id)).toEqual(EMPTY_HISTORY)
  })

  it('returns the same object when nothing matched', () => {
    const history = record(EMPTY_HISTORY, specWith('x'), specWith('x^2'))
    expect(dropGraphHistory(history, 'grf_missing')).toBe(history)
  })
})

describe('sameGraphContent', () => {
  /** A no-op save must not enter history, or the next edit's undo is lost. */
  it('ignores meta (revision, timestamps) differences', () => {
    const before = specWith('x')
    const after: GraphSpec = {
      ...before,
      meta: { createdBy: 'u', createdAt: 't', updatedBy: 'u', updatedAt: '2030-01-01T00:00:00.000Z', revision: 7 },
    }
    expect(sameGraphContent(before, after)).toBe(true)
  })

  it('sees real content changes, including null on the created side', () => {
    expect(sameGraphContent(specWith('x'), specWith('sin(x)'))).toBe(false)
    expect(sameGraphContent(null, specWith('x'))).toBe(false)
    expect(sameGraphContent(specWith('x'), null)).toBe(false)
  })

  it('records 3D edits to the same existing scene and replays the real placement', () => {
    const scene = createDefaultScene3D()
    const moved = { ...scene, placement: { ...scene.placement, x: scene.placement.x + 99 } }
    const changed = record(EMPTY_HISTORY, scene, moved, 'move 3D graph')
    const step = undo(changed)
    expect(step?.action).toEqual({ type: 'update', graphId: scene.id, spec: scene })
    expect(redo(step!.history)?.action).toEqual({ type: 'update', graphId: scene.id, spec: moved })
  })

  it('treats identical specs as the same content', () => {
    const spec = specWith('x')
    expect(sameGraphContent(spec, { ...spec })).toBe(true)
  })
})

describe('confirmed graph lifecycle history', () => {
  it('reuses only the latest server delete receipt and guards redo after a restore', () => {
    const graph = specWith('x')
    const earlier = record(EMPTY_HISTORY, null, specWith('x^2', 'other'), 'other graph')
    const deleted = recordEntry(earlier, {
      graphId: graph.id, before: graph, after: null, label: 'delete graph', deletionOperationId: 'delete-1',
    })
    const restore = undo(deleted)!
    expect(restore.action).toMatchObject({ type: 'create', deletionOperationId: 'delete-1' })
    const established = confirmHistoryReplay(restore, 'undo', { restoredAnnotationRevision: 12, restoredGraphObjectRevision: 3 })
    const again = redo(established)!
    expect(again.action).toMatchObject({ type: 'delete', restoredAnnotationRevision: 12, restoredGraphObjectRevision: 3 })
    const removed = confirmHistoryReplay(again, 'redo', {
      deletionOperationId: 'delete-2', restoredAnnotationRevision: undefined,
    })
    expect(undo(removed)!.action).toMatchObject({ type: 'create', deletionOperationId: 'delete-2' })
    expect(removed.past[0]).toBe(earlier.past[0])
  })
})
