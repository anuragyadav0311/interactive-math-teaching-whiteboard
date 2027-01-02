/**
 * A one-line description of a scene, for a card header and an aria-label.
 *
 * In its own module because a React component file that also exports a function
 * breaks fast refresh, and because this is a pure function on a spec that a test can
 * call without a renderer.
 */

import type { Scene3DSpec } from './spec.ts'

export function summariseScene(spec: Scene3DSpec): string {
  if (spec.title?.trim()) return spec.title.trim()
  const counts = new Map<string, number>()
  for (const object of spec.definition.objects) {
    const kind = object.kind === 'implicit-surface' ? 'implicit surface' : object.kind
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const parts = [...counts.entries()].map(([kind, count]) =>
    count === 1 ? kind : `${count} ${kind}s`,
  )
  return parts.length > 0 ? `3D: ${parts.join(', ')}` : '3D scene'
}
