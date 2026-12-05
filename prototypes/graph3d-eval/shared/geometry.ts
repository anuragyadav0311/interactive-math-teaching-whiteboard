/**
 * Geometry generation — ours, renderer-independent, and identical for both
 * candidates. This is the module the M8.1 contract calls `geometry3d.ts`.
 *
 * A candidate that receives these arrays cannot disagree with the other one about
 * what the surface *is*; the comparison is then about drawing, which is the point.
 */

import type { Interval } from './types.ts'

export interface SurfaceGeometry {
  positions: Float32Array
  indices: Uint32Array
  gridVertices: number
  triangles: number
  skippedCells: number
  poleCells: number
  elapsedMs: number
}

export interface SurfaceOptions {
  x: Interval
  y: Interval
  resolution: number
  /** Values beyond this are undefined, like the 2D magnitude cut. */
  clipZ?: number
}

/**
 * Build a triangle mesh for `z = f(x, y)`.
 *
 * Two rules, both inherited from the 2D sampler's reasoning:
 * 1. **Undefined is a hole** — a non-finite or clipped corner drops the cell.
 * 2. **A pole is a break** — a cell whose corners differ by more than `clipZ` is
 *    dropped, because that is a wall, not a surface.
 */
export function sampleSurface(
  height: (x: number, y: number) => number,
  options: SurfaceOptions,
): SurfaceGeometry {
  const started = performance.now()
  const n = Math.max(2, Math.min(256, Math.floor(options.resolution)))
  const { x, y } = options
  const clipZ = options.clipZ ?? 1e6

  const positions = new Float32Array(n * n * 3)
  const valid = new Uint8Array(n * n)
  const heights = new Float64Array(n * n)

  const dx = (x.max - x.min) / (n - 1)
  const dy = (y.max - y.min) / (n - 1)

  for (let j = 0; j < n; j += 1) {
    const yv = y.min + j * dy
    for (let i = 0; i < n; i += 1) {
      const xv = x.min + i * dx
      const z = height(xv, yv)
      const index = j * n + i
      if (!Number.isFinite(z) || Math.abs(z) > clipZ) continue
      valid[index] = 1
      heights[index] = z
      positions[index * 3] = xv
      positions[index * 3 + 1] = yv
      positions[index * 3 + 2] = z
    }
  }

  const indices = new Uint32Array((n - 1) * (n - 1) * 6)
  let cursor = 0
  let skippedCells = 0
  let poleCells = 0

  for (let j = 0; j < n - 1; j += 1) {
    for (let i = 0; i < n - 1; i += 1) {
      const a = j * n + i
      const b = a + 1
      const c = a + n
      const d = c + 1
      if (!(valid[a] && valid[b] && valid[c] && valid[d])) {
        skippedCells += 1
        continue
      }
      const low = Math.min(heights[a], heights[b], heights[c], heights[d])
      const high = Math.max(heights[a], heights[b], heights[c], heights[d])
      if (high - low > clipZ) {
        poleCells += 1
        continue
      }
      indices[cursor] = a
      indices[cursor + 1] = b
      indices[cursor + 2] = d
      indices[cursor + 3] = a
      indices[cursor + 4] = d
      indices[cursor + 5] = c
      cursor += 6
    }
  }

  return {
    positions,
    indices: indices.subarray(0, cursor),
    gridVertices: n * n,
    triangles: cursor / 3,
    skippedCells,
    poleCells,
    elapsedMs: performance.now() - started,
  }
}

export interface CurveGeometry {
  positions: Float32Array
  points: number
  /** Runs of consecutive finite samples, so a curve can break. */
  runs: number
  elapsedMs: number
}

export function sampleCurve(
  point: (t: number) => [number, number, number],
  tRange: Interval,
  samples: number,
): CurveGeometry {
  const started = performance.now()
  const count = Math.max(2, Math.min(20_000, Math.floor(samples)))
  const positions = new Float32Array(count * 3)
  const step = (tRange.max - tRange.min) / (count - 1)
  let written = 0
  for (let i = 0; i < count; i += 1) {
    const t = tRange.min + i * step
    const [x, y, z] = point(t)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
    positions[written * 3] = x
    positions[written * 3 + 1] = y
    positions[written * 3 + 2] = z
    written += 1
  }
  return {
    positions: positions.subarray(0, written * 3),
    points: written,
    runs: written === count ? 1 : 2,
    elapsedMs: performance.now() - started,
  }
}

/** A quad on one of the coordinate planes, spanning the visible box. */
export function planeQuad(
  which: 'xy' | 'xz' | 'yz',
  box: { x: Interval; y: Interval; z: Interval },
): { positions: Float32Array; indices: Uint32Array } {
  const corners: [number, number, number][] =
    which === 'xy'
      ? [
          [box.x.min, box.y.min, 0],
          [box.x.max, box.y.min, 0],
          [box.x.max, box.y.max, 0],
          [box.x.min, box.y.max, 0],
        ]
      : which === 'xz'
        ? [
            [box.x.min, 0, box.z.min],
            [box.x.max, 0, box.z.min],
            [box.x.max, 0, box.z.max],
            [box.x.min, 0, box.z.max],
          ]
        : [
            [0, box.y.min, box.z.min],
            [0, box.y.max, box.z.min],
            [0, box.y.max, box.z.max],
            [0, box.y.min, box.z.max],
          ]

  const positions = new Float32Array(12)
  corners.forEach((corner, index) => {
    positions[index * 3] = corner[0]
    positions[index * 3 + 1] = corner[1]
    positions[index * 3 + 2] = corner[2]
  })
  return { positions, indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }
}
