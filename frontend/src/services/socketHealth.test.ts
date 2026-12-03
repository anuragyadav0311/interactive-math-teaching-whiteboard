import { describe, expect, it } from 'vitest'
import {
  canRetryReconnect,
  isHeartbeatStale,
  MAX_RECONNECT_ATTEMPTS,
  MAX_RECONNECT_DELAY_MS,
  nextReconnectDelay,
  PONG_TIMEOUT_MS,
} from './socketHealth.ts'

/**
 * Reconnect and heartbeat policy.
 *
 * Two defects are pinned here:
 *  - retries were unbounded (the attempt counter was never checked), and
 *  - a half-open socket was never detected, so the UI kept claiming "Live Sync"
 *    while nothing was being delivered.
 */

describe('reconnect backoff', () => {
  it('doubles from one second and then flattens at the ceiling', () => {
    expect(nextReconnectDelay(0)).toBe(1000)
    expect(nextReconnectDelay(1)).toBe(2000)
    expect(nextReconnectDelay(2)).toBe(4000)
    expect(nextReconnectDelay(3)).toBe(MAX_RECONNECT_DELAY_MS)
    expect(nextReconnectDelay(9)).toBe(MAX_RECONNECT_DELAY_MS)
  })

  it('never returns a negative or absurd delay for bad input', () => {
    expect(nextReconnectDelay(-5)).toBe(1000)
    expect(nextReconnectDelay(999)).toBe(MAX_RECONNECT_DELAY_MS)
  })
})

describe('reconnect is bounded', () => {
  it('allows attempts up to the cap and then stops', () => {
    expect(canRetryReconnect(0)).toBe(true)
    expect(canRetryReconnect(MAX_RECONNECT_ATTEMPTS - 1)).toBe(true)
    expect(canRetryReconnect(MAX_RECONNECT_ATTEMPTS)).toBe(false)
    expect(canRetryReconnect(MAX_RECONNECT_ATTEMPTS + 1)).toBe(false)
  })

  it('bounds total retry time to roughly a minute', () => {
    let total = 0
    for (let attempt = 0; attempt < MAX_RECONNECT_ATTEMPTS; attempt += 1) {
      total += nextReconnectDelay(attempt)
    }
    // 1+2+4+8*7 = 63s: long enough for a real blip, short enough to give up.
    expect(total).toBe(63_000)
  })
})

describe('heartbeat staleness', () => {
  it('is not stale while no ping is outstanding', () => {
    expect(isHeartbeatStale({ now: 10_000_000, awaitingPongSince: null })).toBe(false)
  })

  it('is not stale inside the tolerance window', () => {
    expect(
      isHeartbeatStale({ now: 1000 + PONG_TIMEOUT_MS, awaitingPongSince: 1000 }),
    ).toBe(false)
  })

  it('is stale once the tolerance is exceeded', () => {
    expect(
      isHeartbeatStale({ now: 1000 + PONG_TIMEOUT_MS + 1, awaitingPongSince: 1000 }),
    ).toBe(true)
  })
})
