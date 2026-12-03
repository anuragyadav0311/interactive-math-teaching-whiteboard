import { describe, expect, it } from 'vitest'
import type { EquationObject } from '../types/board.ts'
import {
  buildLessonPayload,
  canPersistLesson,
  canSendKeepalive,
  decideLessonRestore,
  describeLessonSave,
  initialLessonSaveState,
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
  it('allows only an authenticated educator who owns the room', () => {
    expect(
      canPersistLesson({ isAuthenticated: true, role: 'EDUCATOR', isOwner: true }),
    ).toBe(true)
  })

  it('refuses students even when they can write on the live board', () => {
    expect(
      canPersistLesson({ isAuthenticated: true, role: 'STUDENT', isOwner: false }),
    ).toBe(false)
    // A student can never own a room, but the role check alone must be enough.
    expect(
      canPersistLesson({ isAuthenticated: true, role: 'STUDENT', isOwner: true }),
    ).toBe(false)
  })

  it('refuses an educator viewing someone else\'s room', () => {
    expect(
      canPersistLesson({ isAuthenticated: true, role: 'EDUCATOR', isOwner: false }),
    ).toBe(false)
  })

  it('refuses a signed-out visitor', () => {
    expect(
      canPersistLesson({ isAuthenticated: false, role: 'EDUCATOR', isOwner: true }),
    ).toBe(false)
  })
})

describe('the saved payload', () => {
  const elements = [
    { id: 'rect-1', type: 'rectangle', x: 1, y: 2, version: 3 },
    { id: 'rect-2', type: 'rectangle', x: 5, y: 6, version: 1 },
  ]

  it('contains only board content and the base revision', () => {
    const payload = buildLessonPayload({
      elements,
      equations: [equation('eq-1')],
      baseRevision: 7,
    })
    expect(Object.keys(payload).sort()).toEqual(
      ['baseRevision', 'elements', 'equations', 'notes'].sort(),
    )
    expect(payload.baseRevision).toBe(7)
    expect(payload.notes).toBe('')
    expect(payload.elements).toEqual(elements)
    expect(payload.equations).toEqual([equation('eq-1')])
  })

  it('cannot carry transient collaboration state', () => {
    const payload = buildLessonPayload({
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
})

describe('unload-time saves', () => {
  it('skips keepalive for payloads above the browser cap', () => {
    const small = buildLessonPayload({ elements: [{ id: 'a' }], equations: [], baseRevision: 0 })
    expect(canSendKeepalive(small)).toBe(true)

    const huge = buildLessonPayload({
      elements: [{ id: 'a', blob: 'x'.repeat(MAX_KEEPALIVE_PAYLOAD_BYTES) }],
      equations: [],
      baseRevision: 0,
    })
    expect(canSendKeepalive(huge)).toBe(false)
  })
})
