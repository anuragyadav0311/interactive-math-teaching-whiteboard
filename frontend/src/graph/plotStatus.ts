import type { SampledGraph } from './sampler.ts'

export function plotStatus(sampled: SampledGraph, hasVisibleGeometry: boolean): string | undefined {
  const issues = new Set(sampled.curves.flatMap((curve) => curve.issues ?? []))
  if (issues.has('resolution') && issues.has('numeric')) return 'Plot limited by resolution and numeric range.'
  if (issues.has('resolution')) return 'Some detail is unresolved. Zoom in to inspect.'
  if (issues.has('numeric')) return 'Some values exceed the numeric range.'
  if (hasVisibleGeometry) return undefined

  if (sampled.curves.some((curve) => curve.error)) return 'This graph cannot be drawn: check the expression.'
  if (!sampled.curves.length) return 'No functions are marked visible.'
  if (sampled.curves.some((curve) => curve.runs.length) || sampled.curves.every((curve) => curve.outside)) {
    return 'No curve intersects this window.'
  }
  if (issues.has('undefined')) return 'No defined points were found in this window.'
  return 'No drawable segment was found in this window.'
}
