import { describe, expect, it } from 'vitest'
import { describeJoinPolicy, parseDomainList } from './joinPolicy.ts'

describe('parseDomainList', () => {
  it('accepts commas, spaces and newlines', () => {
    expect(parseDomainList('a.edu, b.edu\nc.edu  d.edu')).toEqual([
      'a.edu',
      'b.edu',
      'c.edu',
      'd.edu',
    ])
  })

  it('lower-cases, strips one trailing dot and drops duplicates', () => {
    expect(parseDomainList('A.EDU., a.edu, a.edu')).toEqual(['a.edu'])
  })

  it('keeps the host order', () => {
    expect(parseDomainList('z.edu a.edu m.edu')).toEqual(['z.edu', 'a.edu', 'm.edu'])
  })

  it('ignores empty pieces rather than emitting empty domains', () => {
    expect(parseDomainList('  ,, \n\n a.edu ,,')).toEqual(['a.edu'])
    expect(parseDomainList('')).toEqual([])
  })

  it('does not validate: the server owns that rule', () => {
    // Anything unusable is passed through and refused with a real message by the
    // API, so there is exactly one implementation of the rule.
    expect(parseDomainList('not a domain!')).toEqual(['not', 'a', 'domain!'])
  })
})

describe('describeJoinPolicy', () => {
  it('describes an open room', () => {
    expect(describeJoinPolicy('OPEN', [])).toBe('Anyone with an invite link')
  })

  it('names the allowed domains', () => {
    expect(describeJoinPolicy('EMAIL_DOMAIN', ['a.edu', 'b.edu'])).toBe(
      'Only verified addresses at a.edu, b.edu',
    )
  })

  it('does not claim a restricted room is open when its list is empty', () => {
    expect(describeJoinPolicy('EMAIL_DOMAIN', [])).not.toContain('Anyone')
  })
})
