/** Integral of x² from zero to a bound in tenths, as used by the Home slider. */
export function evaluateParabolaIntegral(bound: number): { exact: boolean; text: string; value: number } {
  const tenths = Math.round(bound * 10)
  const value = (bound * bound * bound) / 3
  const exact = tenths % 3 === 0
  if (exact) {
    const fixed = Number(value.toFixed(3))
    return { exact: true, text: String(fixed), value }
  }
  return { exact: false, text: value.toFixed(3), value }
}
