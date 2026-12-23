/** A bound on the whole production-browser suite, NOT any assertion timeout.
 * Hosted #123 completed the same full suite in 402s; #124 reached the final
 * graph mark scenario at 417s and the old 420s gate interrupted real progress.
 * Keep a ten-minute bound within the existing 20-minute outer CI job. Explicit
 * local budget overrides remain bounded by the original thirty-minute cap.
 */
export const PRODUCTION_BROWSER_DEFAULT_MINUTES = 10
export function productionBrowserBudget(configured) {
  const minutes = Number(configured ?? PRODUCTION_BROWSER_DEFAULT_MINUTES)
  return Number.isFinite(minutes) && minutes > 0
    ? Math.min(minutes, 30)
    : PRODUCTION_BROWSER_DEFAULT_MINUTES
}

export function startProductionBrowserWatchdog(configured, onDeadline) {
  const minutes = productionBrowserBudget(configured)
  let settled = false
  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    onDeadline(minutes)
  }, minutes * 60_000)
  timer.unref?.()
  return {
    minutes,
    cancel() {
      if (settled) return
      settled = true
      clearTimeout(timer)
    },
  }
}
