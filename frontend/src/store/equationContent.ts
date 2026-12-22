import type { EquationObject } from '../types/board.ts'

/** OBJECT_MOVED acknowledges a mutation using the same envelope as the
 * equation. These three protocol fields are not part of the equation. Keep
 * every other field, including future editable data we do not understand. */
export function equationContent<T extends EquationObject>(equation: T): T {
  const transportKeys = ['acknowledged', 'duplicate', 'operationId'] as const
  if (!transportKeys.some((key) => key in equation)) return equation
  const clean = { ...equation } as T & Partial<Record<typeof transportKeys[number], unknown>>
  for (const key of transportKeys) delete clean[key]
  return clean
}
