import { describe, expect, it, beforeEach } from 'vitest'
import type { EquationObject } from '../types/board.ts'
import type { GraphAnnotation } from '../types/graph.ts'
import type { LessonScene } from './useLessonSync.ts'
import {
  cleanupRecoveryDrafts,
  clearRecoveryDraft,
  loadRecoveryDraft,
  recoveryDraftKey,
  saveRecoveryDraft,
} from './recoveryDrafts.ts'
import {
  buildLessonPayload,
  canPersistLesson,
  canSendKeepalive,
  classifyConflictReadback,
  classifySaveAnswer,
  decideLessonRestore,
  describeLessonSave,
  initialLessonSaveState,
  lessonMatchesSavedCopy,
  markLessonConflict,
  markLessonFailed,
  markLessonLoaded,
  markLessonPending,
  markLessonSaved,
  markLessonSaving,
  MAX_KEEPALIVE_PAYLOAD_BYTES,
  sceneSignature,
  shouldIgnoreSnapshot,
  shouldQueueSave,
} from './lessonPersistence.ts'

const equation = (id: string, overrides: Partial<EquationObject> = {}): EquationObject => ({
  id,
  type: 'equation',
  latex: 'x^2',
  x: 10,
  y: 20,
  scale: 1,
  rotation: 0,
  ...overrides,
})

const annotation = (
  id = 'ann_00000000-0000-4000-8000-000000000001',
  overrides: Partial<GraphAnnotation> = {},
): GraphAnnotation => ({
  id,
  schemaVersion: 1,
  graphId: 'grf_00000000-0000-4000-8000-000000000001',
  kind: 'pen',
  authorId: 'usr_1',
  authorName: 'Ada',
  color: '#e03131',
  width: 2,
  points: [
    [1, 2],
    [3, 4],
  ],
  createdAt: '2026-12-01T09:00:00Z',
  ...overrides,
})

describe('save-state transitions', () => {
  it('starts with nothing saved and claims nothing', () => {
    const state = initialLessonSaveState()
    expect(state.status).toBe('idle')
    expect(describeLessonSave(state).label).not.toMatch(/^saved$/i)
    expect(describeLessonSave(state).hasUnsavedChanges).toBe(false)
  })

  it('goes pending -> saving -> saved only after the server confirms', () => {
    const pending = markLessonPending(initialLessonSaveState())
    expect(describeLessonSave(pending).label).toBe('Unsaved changes')
    expect(describeLessonSave(pending).hasUnsavedChanges).toBe(true)

    const saving = markLessonSaving(pending)
    expect(describeLessonSave(saving).label).toBe('Saving…')
    expect(describeLessonSave(saving).isBusy).toBe(true)
    // A request on the wire is not a confirmed write.
    expect(describeLessonSave(saving).label).not.toBe('Saved')

    const saved = markLessonSaved(saving, 4, '2026-12-03T10:00:00Z')
    expect(saved.status).toBe('saved')
    expect(describeLessonSave(saved).label).toBe('Saved')
    expect(describeLessonSave(saved).hasUnsavedChanges).toBe(false)
    expect(saved.revision).toBe(4)
  })

  it('keeps the revision when a save fails and marks the work unsaved', () => {
    const loaded = markLessonLoaded(initialLessonSaveState(), 2, null)
    const failed = markLessonFailed(markLessonSaving(loaded), 'Backend unreachable.')
    expect(failed.status).toBe('failed')
    expect(failed.revision).toBe(2)
    expect(failed.message).toBe('Backend unreachable.')
    expect(describeLessonSave(failed).label).toBe('Save failed')
    expect(describeLessonSave(failed).canSaveNow).toBe(true)
    expect(describeLessonSave(failed).hasUnsavedChanges).toBe(true)
  })

  it('records the revision a conflict reported', () => {
    const conflict = markLessonConflict(
      markLessonSaving(markLessonLoaded(initialLessonSaveState(), 2, null)),
      5,
      'This lesson was saved by someone else.',
    )
    expect(conflict.status).toBe('conflict')
    expect(conflict.conflictRevision).toBe(5)
    expect(describeLessonSave(conflict).label).toBe('Save conflict')
    // Overwriting or reloading is a decision, not a "Save now" click.
    expect(describeLessonSave(conflict).canSaveNow).toBe(false)
  })

  it('does not let a new edit hide an unresolved conflict', () => {
    const conflict = markLessonConflict(initialLessonSaveState(), 5, 'stale')
    expect(markLessonPending(conflict).status).toBe('conflict')
  })

  it('labels a loaded copy without claiming the current edits are saved', () => {
    const loaded = markLessonLoaded(initialLessonSaveState(), 3, '2026-12-03T10:00:00Z')
    const description = describeLessonSave(loaded)
    expect(description.label).toBe('Loaded saved lesson')
    expect(description.label).not.toBe('Saved')
    expect(description.hasUnsavedChanges).toBe(false)
    expect(description.detail).toContain('Revision 3')
  })
})

describe('who may persist a lesson', () => {
  it('allows only an authenticated account that hosts the room', () => {
    expect(canPersistLesson({ isAuthenticated: true, isOwner: true })).toBe(true)
  })

  it('refuses a participant, even one who can write on the live board', () => {
    // can_write is a board permission, not ownership: the durable copy stays
    // with the host. The server enforces the same rule.
    expect(canPersistLesson({ isAuthenticated: true, isOwner: false })).toBe(false)
  })

  it('refuses a signed-out visitor', () => {
    expect(canPersistLesson({ isAuthenticated: false, isOwner: true })).toBe(false)
  })
})

describe('the saved payload', () => {
  const elements = [
    { id: 'rect-1', type: 'rectangle', x: 1, y: 2, version: 3 },
    { id: 'rect-2', type: 'rectangle', x: 5, y: 6, version: 1 },
  ]

  it('contains only board content and the base revision', () => {
    const payload = buildLessonPayload({
      graphs: [],
      graphAnnotations: [],
      elements,
      equations: [equation('eq-1')],
      baseRevision: 7,
    })
    // `graphs` joined this shape in M7 and `graphAnnotations` in PRE-M8.3.5. The
    // guard's purpose is unchanged: no transient state (cursors, presence,
    // selections) may appear here.
    expect(Object.keys(payload).sort()).toEqual(
      [
        'baseRevision',
        'elements',
        'equations',
        'graphAnnotations',
        'graphs',
      ].sort(),
    )
    expect(payload.baseRevision).toBe(7)
    expect(payload.notes).toBeUndefined()
    expect(payload.elements).toEqual(elements)
    expect(payload.equations).toEqual([equation('eq-1')])
  })

  it('cannot carry transient collaboration state', () => {
    const payload = buildLessonPayload({
      graphs: [],
      graphAnnotations: [],
      elements,
      equations: [],
      baseRevision: 0,
    })
    // Cursors, hand raises and presence are separate state in the page; the
    // payload shape is the proof that they have no route into a saved lesson.
    expect(JSON.stringify(payload)).not.toMatch(/cursor|hand|presence|onlineUserIds/i)
  })

  it('sends elements verbatim so a restored board keeps its shape', () => {
    const payload = buildLessonPayload({
      graphs: [],
      graphAnnotations: [],
      elements: [{ ...elements[0], customData: { teacherNote: 'keep me' } }],
      equations: [],
      baseRevision: 0,
    })
    expect(payload.elements[0]).toMatchObject({
      id: 'rect-1',
      customData: { teacherNote: 'keep me' },
    })
  })
})

describe('whether the live board is the saved copy', () => {
  it('is true only for the two states the server confirmed', () => {
    const loaded = markLessonLoaded(initialLessonSaveState(), 2, null)
    const saved = markLessonSaved(markLessonSaving(markLessonPending(loaded)), 3, null)
    expect(lessonMatchesSavedCopy(loaded)).toBe(true)
    expect(lessonMatchesSavedCopy(saved)).toBe(true)
  })

  it('is false for work that is not on the server', () => {
    const loaded = markLessonLoaded(initialLessonSaveState(), 2, null)
    // Never saved, an edit waiting to go, a request in flight, a failed write,
    // an unresolved conflict: in every one of these the board on screen can
    // differ from the stored lesson.
    expect(lessonMatchesSavedCopy(initialLessonSaveState())).toBe(false)
    expect(lessonMatchesSavedCopy(markLessonPending(loaded))).toBe(false)
    expect(lessonMatchesSavedCopy(markLessonSaving(markLessonPending(loaded)))).toBe(false)
    expect(lessonMatchesSavedCopy(markLessonFailed(loaded, 'offline'))).toBe(false)
    expect(lessonMatchesSavedCopy(markLessonConflict(loaded, 9, 'stale'))).toBe(false)
  })
})

describe('restoring the saved copy', () => {
  it('restores when the live board is empty', () => {
    expect(decideLessonRestore({ liveItemCount: 0, lessonItemCount: 12 })).toBe(
      'restore',
    )
  })

  it('keeps newer live work instead of overwriting it with the saved copy', () => {
    expect(decideLessonRestore({ liveItemCount: 3, lessonItemCount: 12 })).toBe(
      'keep-live',
    )
  })

  it('does nothing when the saved copy is empty', () => {
    expect(decideLessonRestore({ liveItemCount: 0, lessonItemCount: 0 })).toBe(
      'keep-live',
    )
  })

  it('ignores an empty snapshot only while a restore is unacknowledged', () => {
    expect(
      shouldIgnoreSnapshot({ incomingCount: 0, restoreGuardUntil: 5_000, now: 1_000 }),
    ).toBe(true)
    // Expired guard: the live board really is empty and must be reported.
    expect(
      shouldIgnoreSnapshot({ incomingCount: 0, restoreGuardUntil: 500, now: 1_000 }),
    ).toBe(false)
    // A snapshot with content is the live room catching up, never a loss.
    expect(
      shouldIgnoreSnapshot({ incomingCount: 2, restoreGuardUntil: 5_000, now: 1_000 }),
    ).toBe(false)
  })
})

describe('queueing a save', () => {
  it('queues content that differs from the last confirmed save', () => {
    expect(
      shouldQueueSave({
        signature: 'b',
        lastSavedSignature: 'a',
        queuedSignature: null,
      }),
    ).toBe(true)
  })

  it('does not queue content the server already has', () => {
    expect(
      shouldQueueSave({
        signature: 'a',
        lastSavedSignature: 'a',
        queuedSignature: null,
      }),
    ).toBe(false)
  })

  it('does not re-queue the scene a failed save was about', () => {
    // Excalidraw re-reports the same scene on every prop sync; re-queuing it
    // would replace the visible "Save failed" state with "Unsaved changes".
    expect(
      shouldQueueSave({
        signature: 'a',
        lastSavedSignature: null,
        queuedSignature: 'a',
      }),
    ).toBe(false)
  })
})

describe('change detection', () => {
  it('changes when the scene version changes', () => {
    expect(sceneSignature(1, [])).not.toBe(sceneSignature(2, []))
  })

  it('changes when an equation moves', () => {
    const before = sceneSignature(1, [equation('eq-1')])
    const after = sceneSignature(1, [equation('eq-1', { x: 99 })])
    expect(after).not.toBe(before)
  })

  it('is stable for identical content', () => {
    expect(sceneSignature(3, [equation('eq-1')])).toBe(
      sceneSignature(3, [equation('eq-1')]),
    )
  })

  it('changes when a mark is drawn', () => {
    // Without this the autosave would never see a stroke as a change: the board
    // version does not move when something is drawn over a graph card.
    const before = sceneSignature(1, [], [], [])
    const after = sceneSignature(1, [], [], [annotation()])
    expect(after).not.toBe(before)
  })

  it('changes when a mark is erased', () => {
    const before = sceneSignature(1, [], [], [annotation(), annotation('ann_b')])
    const after = sceneSignature(1, [], [], [annotation('ann_b')])
    expect(after).not.toBe(before)
  })
})

describe('graphs in the payload', () => {
  it('carries the graph list, not an empty one', () => {
    // A regression guard: the payload used to omit `graphs`, so every autosave
    // wrote `[]` and silently deleted the teacher's graphs while the save pill
    // still said "Saved". The reload check did not catch it because the live
    // room still held the graph in memory.
    const graph = {
      id: 'grf_00000000-0000-4000-8000-000000000001',
      schemaVersion: 1 as const,
      kind: 'cartesian-function-2d' as const,
      definition: {
        independentVariable: 'x' as const,
        domain: { min: -10, max: 10 },
        yRange: null,
        parameters: [],
        curves: [],
      },
      placement: { x: 1, y: 2, width: 480, height: 360, zIndex: 1 },
      view: {
        xMin: -10,
        xMax: 10,
        yMin: -10,
        yMax: 10,
        showAxes: true,
        showGrid: true,
        showAxisLabels: true,
        showLegend: true,
        lockAspect: true,
      },
    }
    const payload = buildLessonPayload({
      elements: [],
      equations: [],
      graphs: [graph],
      graphAnnotations: [],
      baseRevision: 3,
    })
    expect(payload.graphs).toHaveLength(1)
    expect(payload.graphs[0].id).toBe(graph.id)
  })

  it('copies the graph rather than holding a reference to it', () => {
    const graph = {
      id: 'grf_00000000-0000-4000-8000-000000000002',
      schemaVersion: 1 as const,
      kind: 'cartesian-function-2d' as const,
      definition: {
        independentVariable: 'x' as const,
        domain: { min: -1, max: 1 },
        yRange: null,
        parameters: [],
        curves: [],
      },
      placement: { x: 0, y: 0, width: 480, height: 360, zIndex: 1 },
      view: {
        xMin: -1,
        xMax: 1,
        yMin: -1,
        yMax: 1,
        showAxes: true,
        showGrid: true,
        showAxisLabels: true,
        showLegend: true,
        lockAspect: true,
      },
    }
    const payload = buildLessonPayload({
      elements: [],
      equations: [],
      graphs: [graph],
      graphAnnotations: [],
      baseRevision: 0,
    })
    expect(payload.graphs[0]).not.toBe(graph)
    expect(payload.graphs[0].definition).not.toBe(graph.definition)
  })
})

describe('graph annotations in the payload', () => {
  it('carries the marks, not an empty collection', () => {
    // The same regression the graph list had: a save at this version replaces the
    // stored collection, so omitting it would erase every mark a teacher drew.
    const payload = buildLessonPayload({
      elements: [],
      equations: [],
      graphs: [],
      graphAnnotations: [annotation()],
      baseRevision: 3,
    })
    expect(payload.graphAnnotations).toHaveLength(1)
    expect(payload.graphAnnotations[0].id).toBe(annotation().id)
    expect(payload.graphAnnotations[0].points).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it('copies the points rather than holding a reference to the array', () => {
    // The overlay appends to the array it is drawing from, so a payload that held
    // the same array would serialize whatever it had become by the time the
    // request left.
    const source = annotation()
    const payload = buildLessonPayload({
      elements: [],
      equations: [],
      graphs: [],
      graphAnnotations: [source],
      baseRevision: 0,
    })
    expect(payload.graphAnnotations[0]).not.toBe(source)
    expect(payload.graphAnnotations[0].points).not.toBe(source.points)
    source.points.push([9, 9])
    expect(payload.graphAnnotations[0].points).toHaveLength(2)
  })
})

describe('unload-time saves', () => {
  it('skips keepalive for payloads above the browser cap', () => {
    const small = buildLessonPayload({
      elements: [{ id: 'a' }],
      equations: [],
      graphs: [],
      graphAnnotations: [],
      baseRevision: 0,
    })
    expect(canSendKeepalive(small)).toBe(true)

    const huge = buildLessonPayload({
      graphs: [],
      graphAnnotations: [],
      elements: [{ id: 'a', blob: 'x'.repeat(MAX_KEEPALIVE_PAYLOAD_BYTES) }],
      equations: [],
      baseRevision: 0,
    })
    expect(canSendKeepalive(huge)).toBe(false)
  })
})

describe('recovery drafts are scoped, bounded and expire (C-08/C-09)', () => {
  const sceneOf = (id: string) => ({
    elements: [{ id }],
    equations: [],
    graphs: [],
    graphAnnotations: [],
  })

  let storage: Storage
  beforeEach(() => {
    const backing = new Map<string, string>()
    storage = {
      get length() {
        return backing.size
      },
      key: (index: number) => Array.from(backing.keys())[index] ?? null,
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
      clear: () => backing.clear(),
    } as Storage
  })

  it('round-trips a draft only for the owning account and room', () => {
    expect(saveRecoveryDraft('host-1', 'ROOM-A', sceneOf('e1'), storage)).toBe(true)

    expect(loadRecoveryDraft('host-1', 'ROOM-A', storage)?.scene.elements).toEqual([{ id: 'e1' }])
    // Another account must never see it.
    expect(loadRecoveryDraft('host-2', 'ROOM-A', storage)).toBeNull()
    // Another room of the same account must never see it.
    expect(loadRecoveryDraft('host-1', 'ROOM-B', storage)).toBeNull()
  })

  it('drops drafts past the 24 hour retention window', () => {
    const savedAt = Date.now() - 25 * 60 * 60 * 1000
    storage.setItem(
      recoveryDraftKey('host-1', 'ROOM-A'),
      JSON.stringify({ savedAt, roomCode: 'ROOM-A', scene: sceneOf('e1') }),
    )
    expect(loadRecoveryDraft('host-1', 'ROOM-A', storage)).toBeNull()
    expect(storage.getItem(recoveryDraftKey('host-1', 'ROOM-A'))).toBeNull()
  })

  it('keeps only the newest drafts per owner during cleanup', () => {
    const older = Date.now() - 60 * 60 * 1000
    saveRecoveryDraft('host-1', 'ROOM-0', sceneOf('keep-oldest'), storage, older)
    for (let index = 1; index <= 5; index += 1) {
      saveRecoveryDraft('host-1', `ROOM-${index}`, sceneOf(`e${index}`), storage, older + index)
    }
    cleanupRecoveryDrafts('host-1', storage)
    expect(loadRecoveryDraft('host-1', 'ROOM-0', storage)).toBeNull()
    expect(loadRecoveryDraft('host-1', 'ROOM-5', storage)?.scene.elements).toEqual([{ id: 'e5' }])
  })

  it('clears on demand and refuses oversized payloads', () => {
    expect(saveRecoveryDraft('host-1', 'ROOM-A', sceneOf('e1'), storage)).toBe(true)
    clearRecoveryDraft('host-1', 'ROOM-A', storage)
    expect(loadRecoveryDraft('host-1', 'ROOM-A', storage)).toBeNull()

    const hugeScene = {
      elements: [{ id: 'blob', data: 'x'.repeat(400_001) }],
      equations: [],
      graphs: [],
      graphAnnotations: [],
    } as unknown as LessonScene
    expect(saveRecoveryDraft('host-1', 'ROOM-A', hugeScene, storage)).toBe(false)
  })
})

describe('what a save answer is allowed to change', () => {
  const base = {
    disposed: false,
    sameRoom: true,
    sameEpoch: true,
    savedSignature: 'v1',
    currentSignature: 'v1',
  }

  it('marks the stored copy saved when nothing changed while the request was out', () => {
    expect(classifySaveAnswer(base)).toBe('saved')
  })

  it('keeps the state pending when the board moved on during the request', () => {
    // The ack is for the content that was sent, not for what is on the board
    // now. Calling that "Saved" would retire a queued save of newer work.
    expect(classifySaveAnswer({ ...base, currentSignature: 'v2' })).toBe(
      'still-pending',
    )
  })

  it('ignores an answer from a room that is no longer open', () => {
    expect(
      classifySaveAnswer({ ...base, sameRoom: false, currentSignature: 'v2' }),
    ).toBe('ignore')
  })

  it('ignores an answer from a stored copy that was replaced', () => {
    expect(classifySaveAnswer({ ...base, sameEpoch: false })).toBe('ignore')
  })

  it('ignores an answer that arrives after the page was left', () => {
    expect(classifySaveAnswer({ ...base, disposed: true })).toBe('ignore')
  })
})

describe('saves whose referenced images are not stored yet (B-07)', () => {
  it('never says Saved while the server reports missing image bytes', () => {
    const saving = markLessonSaving(markLessonPending(initialLessonSaveState()))
    const incomplete = markLessonSaved(saving, 3, '2026-12-17T00:00:00Z', [
      'file-a',
      'file-b',
    ])
    expect(incomplete.status).toBe('incomplete')
    expect(incomplete.revision).toBe(3)
    expect(incomplete.missingFileIds).toEqual(['file-a', 'file-b'])
    expect(lessonMatchesSavedCopy(incomplete)).toBe(false)

    const label = describeLessonSave(incomplete)
    expect(label.label).not.toBe('Saved')
    expect(label.label.toLowerCase()).not.toContain('saved')
    expect(label.hasUnsavedChanges).toBe(true)
  })

  it('becomes Saved only when a later save reports no missing bytes', () => {
    const incomplete = markLessonSaved(
      markLessonSaving(markLessonPending(initialLessonSaveState())),
      3,
      '2026-12-17T00:00:00Z',
      ['file-a'],
    )
    const complete = markLessonSaved(
      markLessonSaving(markLessonPending(incomplete)),
      4,
      '2026-12-17T00:01:00Z',
    )
    expect(complete.status).toBe('saved')
    expect(complete.missingFileIds).toEqual([])
    expect(describeLessonSave(complete).label).toBe('Saved')
    expect(lessonMatchesSavedCopy(complete)).toBe(true)
  })
})


describe('a rejected revision can prove only an already-durable exact scene', () => {
  const receipt = { roomCode: 'MATH-1234', archived: false, schemaVersion: 3, revision: 2, signature: 'complete-ink' }
  const input = { currentScope: true, expectedRoom: receipt.roomCode, reportedRevision: 2,
    attemptedSignature: receipt.signature, currentSignature: receipt.signature, record: receipt }
  it('accepts a fresh exact receipt without retrying the rejected write', () => {
    expect(classifyConflictReadback(input)).toBe('confirmed')
    expect(classifyConflictReadback({ ...input, record: { ...receipt, revision: 3 } })).toBe('confirmed')
  })
  it('ignores old room, owner, permission or save-epoch scope after a delayed response', () => {
    expect(classifyConflictReadback({ ...input, currentScope: false })).toBe('ignore')
  })
  it('does not settle missing, denied, stale or wrong-room receipt data', () => {
    for (const record of [null, { ...receipt, revision: 1 }, { ...receipt, revision: 0 },
      { ...receipt, revision: NaN }, { ...receipt, archived: true }, { ...receipt, schemaVersion: 2 },
      { ...receipt, roomCode: 'MATH-9999' }]) {
      expect(classifyConflictReadback({ ...input, record })).toBe('conflict')
    }
    expect(classifyConflictReadback({ ...input, reportedRevision: -1 })).toBe('conflict')
    expect(classifyConflictReadback({ ...input, reportedRevision: Infinity })).toBe('conflict')
  })
  it('keeps divergence or a later differing draft as an explicit conflict', () => {
    expect(classifyConflictReadback({ ...input, record: { ...receipt, signature: 'other-writer' } })).toBe('conflict')
    expect(classifyConflictReadback({ ...input, currentSignature: 'new-local-ink' })).toBe('conflict')
    expect(classifyConflictReadback({ ...input, currentSignature: 'other-writer',
      record: { ...receipt, signature: 'other-writer' } })).toBe('conflict')
  })
  it('an exact incomplete-manifest readback is still not saved', () => {
    expect(classifyConflictReadback(input)).toBe('confirmed')
    expect(markLessonSaved(initialLessonSaveState(), receipt.revision, null, ['asset-missing']).status).toBe('incomplete')
  })
})
