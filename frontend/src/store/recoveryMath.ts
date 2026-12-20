import type { EquationObject } from '../types/board.ts'
import type { AnyGraphAnnotation, AnyGraphSpec } from '../types/graph.ts'

export interface RecoveryMath {
  equations: readonly EquationObject[]
  graphs: readonly AnyGraphSpec[]
  graphAnnotations: readonly AnyGraphAnnotation[]
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  )
}

function contains<T extends { id: string }>(
  local: readonly T[], live: readonly T[], comparable: (item: T) => unknown,
): boolean {
  const byId = new Map(live.map((item) => [item.id, item]))
  return local.every((item) => {
    const actual = byId.get(item.id)
    return actual !== undefined && stable(comparable(actual)) === stable(comparable(item))
  })
}

/** Confirm the actual captured content, not just IDs or accepted native strokes. */
export function roomHasRecoveryMath(local: RecoveryMath, live: RecoveryMath): boolean {
  return contains(local.equations, live.equations, (equation) => equation) &&
    contains(local.graphs, live.graphs, ({ meta: _meta, ...content }) => content) &&
    contains(local.graphAnnotations, live.graphAnnotations, (mark) => ({
      id: mark.id, graphId: mark.graphId, authorId: mark.authorId, kind: mark.kind,
      color: mark.color, width: mark.width, points: mark.points, text: mark.text ?? null,
      coordinateSpace: mark.coordinateSpace ?? 'graph-data',
      surfaceId: mark.coordinateSpace === 'scene-surface' ? mark.surfaceId : null,
    }))
}
