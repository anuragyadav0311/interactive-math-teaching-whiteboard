import { describe, expect, it } from 'vitest'
import { describeVerificationOutcome } from '../store/verificationOutcome.ts'

const STATES = ['pending', 'verified', 'already_verified', 'expired', 'invalid'] as const

describe('describeVerificationOutcome', () => {
  it('gives every state its own heading', () => {
    const headings = STATES.map((state) => describeVerificationOutcome(state).heading)
    expect(new Set(headings).size).toBe(STATES.length)
  })

  it('never claims success for a failure', () => {
    for (const state of ['expired', 'invalid'] as const) {
      expect(describeVerificationOutcome(state).tone).not.toBe('success')
    }
  })

  it('treats an expired link differently from an unusable one', () => {
    // The remedy differs: an expired link means "ask for another", an invalid one
    // may mean the link was already used or copied incompletely.
    expect(describeVerificationOutcome('expired').body).not.toBe(
      describeVerificationOutcome('invalid').body,
    )
    expect(describeVerificationOutcome('expired').tone).toBe('warning')
    expect(describeVerificationOutcome('invalid').tone).toBe('error')
  })

  it('tells the reader what to do next on failure', () => {
    for (const state of ['expired', 'invalid'] as const) {
      expect(describeVerificationOutcome(state).body).toMatch(/fresh one|classrooms page/)
    }
  })

  it('says a re-opened link did nothing rather than implying a second change', () => {
    expect(describeVerificationOutcome('already_verified').body).toMatch(
      /nothing left to do/i,
    )
  })
})
