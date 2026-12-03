/**
 * Socket health policy: heartbeat pacing and reconnect bounds.
 *
 * Kept pure and free of timers so the rules can be asserted directly. The
 * defects this closes:
 *
 * 1. **Silent death.** A half-open TCP connection keeps `readyState === OPEN`,
 *    so the UI reported "Live Sync" while nothing was actually flowing. The
 *    server already answers `PING` with `PONG`; the client simply never asked.
 * 2. **Unbounded retries.** Backoff was capped at 8s but the attempt counter was
 *    never bounded, so a client could retry forever with no terminal state.
 */

/** How often a connected client asks the server whether it is still there. */
export const PING_INTERVAL_MS = 25_000

/** How long an unanswered ping is tolerated before the socket is declared dead. */
export const PONG_TIMEOUT_MS = 60_000

/** Hard ceiling on reconnect attempts before the client gives up visibly. */
export const MAX_RECONNECT_ATTEMPTS = 10

/** Backoff ceiling; retries never wait longer than this between attempts. */
export const MAX_RECONNECT_DELAY_MS = 8_000

/**
 * Exponential backoff: 1s, 2s, 4s, 8s, then flat 8s.
 * Bounded so a burst of failures cannot spin the event loop.
 */
export function nextReconnectDelay(attempt: number): number {
  const safeAttempt = Math.max(0, Math.floor(attempt))
  return Math.min(1000 * 2 ** safeAttempt, MAX_RECONNECT_DELAY_MS)
}

/** Whether another attempt is still allowed at this attempt count. */
export function canRetryReconnect(attempt: number): boolean {
  return Math.max(0, Math.floor(attempt)) < MAX_RECONNECT_ATTEMPTS
}

/**
 * A ping is outstanding and has gone unanswered past the tolerance.
 *
 * `awaitingPongSince` is the timestamp of the *oldest* unanswered ping, so a
 * socket that stops answering is detected even though pings keep being sent.
 */
export function isHeartbeatStale(input: {
  now: number
  awaitingPongSince: number | null
}): boolean {
  if (input.awaitingPongSince === null) return false
  return input.now - input.awaitingPongSince > PONG_TIMEOUT_MS
}
