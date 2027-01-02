/**
 * The visible range a scene gets in `auto` mode (M8.U2).
 *
 * Auto is a *view*, not a statement about the mathematics: it answers "what is worth
 * looking at here" and nothing else. Two decisions follow from that.
 *
 * **Undefined regions do not count.** The bounds are taken from the vertices that
 * were actually produced, so a hole or a domain restriction narrows the view instead
 * of dragging it towards a value that was never defined.
 *
 * **A pole does not stretch the view.** Sampling near a singularity produces a few
 * enormous finite values; taking the raw min/max would leave the interesting part of
 * the surface as a flat smear at the origin. The z bounds are therefore a percentile
 * window over the finite samples, which cuts the runaway tail while keeping the
 * shape a teacher is actually trying to show. It is a view, so the honest thing is
 * to say so rather than to pretend it is the function's true range.
 */

import type { RenderObject } from './renderTypes.ts'
import type { SceneDefinition, SceneInterval, SceneRange3 } from './spec.ts'

/** Share of samples trimmed from each tail of z before the view is taken. */
export const AUTO_TRIM = 0.02
/** Upper bound on how many samples the percentile pass reads. */
const MAX_SAMPLES = 40_000
/** Above this many z values a surface is read with a stride. */
const STRIDE_ABOVE = 20_000

/** Outward-round a bound to two significant figures, so the axis labels stay readable. */
export function niceBound(value: number, direction: 'min' | 'max'): number {
  if (!Number.isFinite(value) || value === 0) return value
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.abs(value))) - 1)
  const scaled = value / magnitude
  const rounded = direction === 'min' ? Math.floor(scaled) : Math.ceil(scaled)
  return rounded * magnitude
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))))
  return sorted[index]
}

function bounds(values: readonly number[], fallback: SceneInterval): SceneInterval {
  const finite = values.filter((value) => Number.isFinite(value))
  if (finite.length === 0) return fallback
  const min = Math.min(...finite)
  const max = Math.max(...finite)
  if (min === max) {
    const pad = Math.max(1, Math.abs(min) * 0.1)
    return { min: niceBound(min - pad, 'min'), max: niceBound(max + pad, 'max') }
  }
  return { min: niceBound(min, 'min'), max: niceBound(max, 'max') }
}

export function autoRange(definition: SceneDefinition, objects: readonly RenderObject[]): SceneRange3 {
  const xs: number[] = []
  const ys: number[] = []
  const zs: number[] = []
  let implicitLow = Infinity, implicitHigh = -Infinity

  for (const object of definition.objects) {
    if (!object.visible) continue
    if (object.kind === 'surface') {
      xs.push(object.domain.x.min, object.domain.x.max)
      ys.push(object.domain.y.min, object.domain.y.max)
    }
  }

  for (const object of objects) {
    if (object.kind === 'implicit-surface') {
      // Keep the whole mesh in the auto viewport, including the extrema that a
      // percentile range tuned for unbounded height fields might discard.
      const { positions, indices } = object
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const index of indices) {
        const x = positions[index * 3], y = positions[index * 3 + 1], z = positions[index * 3 + 2]
        minX = Math.min(minX, x); maxX = Math.max(maxX, x)
        minY = Math.min(minY, y); maxY = Math.max(maxY, y)
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
      }
      xs.push(minX, maxX)
      ys.push(minY, maxY)
      implicitLow = Math.min(implicitLow, minZ)
      implicitHigh = Math.max(implicitHigh, maxZ)
      zs.push(minZ, maxZ)
    } else if (object.kind === 'surface') {
      const positions = object.positions
      const vertices = positions.length / 3
      const step = vertices > STRIDE_ABOVE ? Math.ceil(vertices / MAX_SAMPLES) : 1
      for (let v = 0; v < vertices; v += step) {
        const x = positions[v * 3]
        const y = positions[v * 3 + 1]
        const z = positions[v * 3 + 2]
        if (Number.isFinite(z)) {
          zs.push(z)
          xs.push(x)
          ys.push(y)
        }
      }
    } else if (object.kind === 'curve') {
      for (const run of object.runs) {
        for (let i = 0; i < run.length; i += 3) {
          const z = run[i + 2]
          if (Number.isFinite(z)) zs.push(z)
        }
      }
    } else if (object.kind === 'point') {
      // Evaluated coordinates: the stored ones are expressions, and a parameterised
      // point has no single position to read from the definition.
      xs.push(object.position.x)
      ys.push(object.position.y)
      zs.push(object.position.z)
    } else if (object.kind === 'plane') {
      for (let i = 2; i < object.positions.length; i += 3) {
        const z = object.positions[i]
        if (Number.isFinite(z)) zs.push(z)
      }
    }
  }

  const sorted = zs.slice().sort((a, b) => a - b)
  let z: SceneInterval
  if (sorted.length === 0) {
    z = definition.range.z
  } else {
    const low = Math.min(implicitLow, percentile(sorted, AUTO_TRIM))
    const high = Math.max(implicitHigh, percentile(sorted, 1 - AUTO_TRIM))
    // A pad of 5% keeps a flat surface off the box walls.
    const pad = Math.max((high - low) * 0.05, 0.5)
    z = { min: niceBound(low - pad, 'min'), max: niceBound(high + pad, 'max') }
  }

  return {
    x: bounds(xs, definition.range.x),
    y: bounds(ys, definition.range.y),
    z,
  }
}
