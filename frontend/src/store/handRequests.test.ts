import { describe, expect, it } from 'vitest'
import { findOwnRequest, parseHandRequests } from './handRequests.ts'

/**
 * The hand queue arrives over the socket and is therefore untrusted. These
 * tests pin the parsing rules: a malformed or hostile payload must degrade to
 * "no requests", never to a broken or duplicated roster row.
 */

const valid = { userId: 'usr_1', userName: 'Sam', requestedAt: '2026-01-01T10:00:00Z' }

describe('parseHandRequests', () => {
  it('accepts a well-formed payload', () => {
    expect(parseHandRequests([valid])).toEqual([valid])
  })

  it('returns nothing for non-array payloads', () => {
    for (const bad of [null, undefined, 'nope', 42, { requests: [] }]) {
      expect(parseHandRequests(bad)).toEqual([])
    }
  })

  it('drops entries without a usable userId', () => {
    const parsed = parseHandRequests([
      { userName: 'No id' },
      { userId: '', userName: 'Blank' },
      { userId: 42, userName: 'Number' },
      null,
      'string-entry',
      valid,
    ])
    expect(parsed).toHaveLength(1)
    expect(parsed[0].userId).toBe('usr_1')
  })

  it('keeps only the first entry per student', () => {
    const parsed = parseHandRequests([
      { ...valid, requestedAt: '2026-01-01T10:00:00Z' },
      { ...valid, requestedAt: '2026-01-01T11:00:00Z' },
    ])
    expect(parsed).toHaveLength(1)
    expect(parsed[0].requestedAt).toBe('2026-01-01T10:00:00Z')
  })

  it('substitutes a safe display name rather than rendering a blank row', () => {
    const parsed = parseHandRequests([{ userId: 'usr_2', userName: '' }])
    expect(parsed[0].userName).toBe('Student')
  })

  it('orders oldest first', () => {
    const parsed = parseHandRequests([
      { userId: 'b', userName: 'B', requestedAt: '2026-01-01T12:00:00Z' },
      { userId: 'a', userName: 'A', requestedAt: '2026-01-01T09:00:00Z' },
    ])
    expect(parsed.map((r) => r.userId)).toEqual(['a', 'b'])
  })
})

describe('findOwnRequest', () => {
  it('finds only the caller’s own request', () => {
    const requests = parseHandRequests([
      { userId: 'other', userName: 'Other', requestedAt: '2026-01-01T10:00:00Z' },
      { userId: 'me', userName: 'Me', requestedAt: '2026-01-01T10:05:00Z' },
    ])
    expect(findOwnRequest(requests, 'me')?.userId).toBe('me')
    expect(findOwnRequest(requests, 'nobody')).toBeNull()
  })
})
