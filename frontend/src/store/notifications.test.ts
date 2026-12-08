import { describe, expect, it } from 'vitest'
import {
  EMPTY_NOTICES,
  addNotice,
  clearNoticeKey,
  clearNotices,
  dismissNotice,
  expireNotices,
  hasBlockingNotice,
  visibleNotices,
} from './notifications.ts'

const T0 = 1_000_000

describe('adding a notice', () => {
  it('collapses an identical unresolved notice', () => {
    const first = addNotice(EMPTY_NOTICES, { kind: 'connection', message: 'Reconnecting…' }, T0)
    const second = addNotice(first, { kind: 'connection', message: 'Reconnecting…' }, T0 + 500)
    // Same object: a reconnect loop must not repaint the board on every attempt.
    expect(second).toBe(first)
    expect(first.items).toHaveLength(1)
  })

  it('keeps notices that differ', () => {
    const first = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    const second = addNotice(first, { kind: 'status', message: 'Exported 2 pages.' }, T0 + 1)
    expect(second.items).toHaveLength(2)
  })

  it('lets a caller dedupe on a key of its own', () => {
    const first = addNotice(
      EMPTY_NOTICES,
      { kind: 'connection', message: 'Attempt 1', dedupeKey: 'socket' },
      T0,
    )
    const second = addNotice(first, { kind: 'connection', message: 'Attempt 2', dedupeKey: 'socket' }, T0 + 1)
    expect(second).toBe(first)
  })
})

describe('expiry', () => {
  it('removes a status notice once its lifetime is over', () => {
    const state = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    expect(expireNotices(state, T0 + 3_000).items).toHaveLength(1)
    expect(expireNotices(state, T0 + 5_000).items).toHaveLength(0)
  })

  it('never expires a data-loss warning on a timer', () => {
    const state = addNotice(EMPTY_NOTICES, { kind: 'data-loss', message: 'Board may be lost.' }, T0)
    expect(expireNotices(state, T0 + 86_400_000).items).toHaveLength(1)
  })

  it('never expires a conflict, because it is a question', () => {
    const state = addNotice(EMPTY_NOTICES, { kind: 'conflict', message: 'Choose a version.' }, T0)
    expect(expireNotices(state, T0 + 86_400_000).items).toHaveLength(1)
  })

  it('expires only the notices that can expire', () => {
    let state = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    state = addNotice(state, { kind: 'data-loss', message: 'Unsaved board.' }, T0)
    const later = expireNotices(state, T0 + 60_000)
    expect(later.items.map((item) => item.kind)).toEqual(['data-loss'])
  })
})

describe('resolution', () => {
  it('dismisses one notice by id', () => {
    const state = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    const [notice] = state.items
    expect(dismissNotice(state, notice.id).items).toHaveLength(0)
  })

  it('clears every notice of a kind when the condition is gone', () => {
    let state = addNotice(EMPTY_NOTICES, { kind: 'connection', message: 'Reconnecting…' }, T0)
    state = addNotice(state, { kind: 'connection', message: 'Slow network.' }, T0)
    state = addNotice(state, { kind: 'data-loss', message: 'Unsaved board.' }, T0)
    const cleared = clearNotices(state, 'connection')
    expect(cleared.items.map((item) => item.kind)).toEqual(['data-loss'])
  })

  it('clears a specific incident by its key', () => {
    let state = addNotice(
      EMPTY_NOTICES,
      { kind: 'rejected', message: 'Edit was refused.', dedupeKey: 'rejected:grf_1' },
      T0,
    )
    state = addNotice(state, { kind: 'status', message: 'Saved.' }, T0)
    const cleared = clearNoticeKey(state, 'rejected:grf_1')
    expect(cleared.items).toHaveLength(1)
    expect(cleared.items[0].message).toBe('Saved.')
  })
})

describe('what the user sees', () => {
  it('puts the most serious notice first', () => {
    let state = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    state = addNotice(state, { kind: 'data-loss', message: 'Board may be lost.' }, T0 + 1)
    state = addNotice(state, { kind: 'conflict', message: 'Choose a version.' }, T0 + 2)
    state = addNotice(state, { kind: 'connection', message: 'Reconnecting…' }, T0 + 3)
    expect(visibleNotices(state, T0 + 10).map((item) => item.kind)).toEqual([
      'data-loss',
      'conflict',
      'connection',
      'status',
    ])
  })

  it('does not show what has expired', () => {
    const state = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    expect(visibleNotices(state, T0 + 60_000)).toHaveLength(0)
  })

  it('treats an unresolved conflict or data-loss as blocking', () => {
    const quiet = addNotice(EMPTY_NOTICES, { kind: 'status', message: 'Saved.' }, T0)
    expect(hasBlockingNotice(quiet)).toBe(false)
    const conflicted = addNotice(quiet, { kind: 'conflict', message: 'Choose.' }, T0)
    expect(hasBlockingNotice(conflicted)).toBe(true)
  })
})
