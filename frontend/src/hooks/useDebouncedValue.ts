import { useEffect, useState } from 'react'

/**
 * A copy of `value` that lags behind it.
 *
 * The graph editors use this for the *preview only*: typing re-renders the
 * inputs immediately, while the SVG/Three.js rebuild waits for a pause. The
 * caller can tell "the preview is behind" by comparing references, which is what
 * the "Updating preview…" status reports — so a stale frame is never shown as
 * if it were current.
 */
export function useDebouncedValue<T>(value: T, delayMs = 220): T {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    if (Object.is(settled, value)) return undefined
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [delayMs, settled, value])

  return settled
}
