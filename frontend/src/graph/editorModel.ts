/**
 * Pure operations behind the 2D graph editor (M8.U3).
 *
 * The editor used to offer only "add" and "remove". A teacher managing two or
 * three curves wants the same vocabulary as any list: hide it, copy it, move it
 * up. Each operation returns a new array and leaves every curve it was not asked
 * about untouched, so it can be tested without a dialog and a mistake cannot
 * silently rewrite an expression.
 */

import type { GraphCurve } from '../types/graph.ts'
import { GRAPH_LIMITS } from './limits.ts'
import { CURVE_COLORS, createCurve, newCurveId } from './spec.ts'

const COPY_SUFFIX = ' copy'

/** "f" becomes "f copy"; an empty label stays empty rather than inventing one. */
export function copyCurveLabel(label: string | undefined): string {
  const trimmed = (label ?? '').trim()
  if (!trimmed) return ''
  const room = GRAPH_LIMITS.maxLabelChars - COPY_SUFFIX.length
  return `${trimmed.slice(0, Math.max(0, room))}${COPY_SUFFIX}`
}

/**
 * Copy a curve directly below the original.
 *
 * The copy is visible even when the original is hidden (you copied it to use
 * it), gets the next palette colour so two identical graphs stay tellable
 * apart, and is refused at the six-curve limit rather than producing a draft the
 * server would reject.
 */
export function duplicateCurve(curves: readonly GraphCurve[], curveId: string): GraphCurve[] {
  if (curves.length >= GRAPH_LIMITS.maxCurves) return [...curves]
  const index = curves.findIndex((curve) => curve.id === curveId)
  if (index < 0) return [...curves]
  const source = curves[index]
  const copy: GraphCurve = {
    ...source,
    id: newCurveId(),
    label: copyCurveLabel(source.label),
    restriction: source.restriction ? { ...source.restriction } : source.restriction,
    visible: true,
    style: {
      ...source.style,
      color: CURVE_COLORS[curves.length % CURVE_COLORS.length],
    },
  }
  const next = [...curves]
  next.splice(index + 1, 0, copy)
  return next
}

/** Move a curve one place earlier (-1) or later (+1); no-ops at either end. */
export function moveCurve(
  curves: readonly GraphCurve[],
  curveId: string,
  offset: -1 | 1,
): GraphCurve[] {
  const index = curves.findIndex((curve) => curve.id === curveId)
  const target = index + offset
  if (index < 0 || target < 0 || target >= curves.length) return [...curves]
  const next = [...curves]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  return next
}

/** Show or hide a curve without removing it or its expression. */
export function setCurveVisible(
  curves: readonly GraphCurve[],
  curveId: string,
  visible: boolean,
): GraphCurve[] {
  return curves.map((curve) => (curve.id === curveId ? { ...curve, visible } : curve))
}

/**
 * A new curve at the end of the list, or the list unchanged at the limit.
 *
 * The default is `x`, the plain line the editor offered before M8.U3: an added
 * curve should be visible across the width of the plot, not a parabola that only
 * crosses the visible window near the origin.
 */
export function appendCurve(curves: readonly GraphCurve[], expression = 'x'): GraphCurve[] {
  if (curves.length >= GRAPH_LIMITS.maxCurves) return [...curves]
  return [...curves, createCurve(curves.length, expression)]
}
