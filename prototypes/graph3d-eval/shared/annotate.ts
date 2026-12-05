/**
 * The annotation model, kept pure so the difference between the two kinds is a
 * type, not a comment.
 *
 * The brief is explicit: *"Do not claim that a stroke is surface-attached if it is
 * only a 2D screen overlay."* So the two are different types and they are stored
 * in different spaces:
 *
 * - `ScreenStroke` stores **CSS pixels**. It is a mark on the glass: it stays
 *   where it was drawn while the world turns underneath it. This is what a pen and
 *   a highlighter are for — circling "this part of the picture".
 * - `WorldStroke` stores **(u, v) parameters on a named object**, never pixels.
 *   Each frame it is re-projected through the current camera, so it stays attached
 *   to the surface point it was drawn on, through orbit, pan, zoom and resize.
 *   This is the only kind that may be described as surface-attached.
 * - `Laser` stores pixels and a timestamp and is never persisted: it is a pointer
 *   effect, exactly as the 2D laser is.
 *
 * The test that proves the distinction is `annotationDrift`: draw the same stroke
 * in both spaces, orbit, and measure how far each one's pixels moved relative to
 * the surface point that was under it.
 */

import type { Vec3 } from './types.ts'

export interface ScreenStroke {
  kind: 'screen'
  id: string
  tool: 'pen' | 'highlighter'
  /** CSS pixels relative to the card's top-left corner. */
  points: [number, number][]
  color: string
  width: number
  alpha: number
}

export interface WorldStroke {
  kind: 'world'
  id: string
  /** The object the stroke was drawn on. */
  objectId: string
  /**
   * Surface parameters, one per point: for a height surface these are `(x, y)`.
   * Storing parameters rather than the picked `(x, y, z)` keeps the stroke
   * attached even if the surface changes shape (a parameter drag).
   */
  params: [number, number][]
  color: string
  width: number
}

export interface Laser {
  kind: 'laser'
  points: [number, number][]
  bornAt: number
}

export type Annotation = ScreenStroke | WorldStroke

/** A picked world point on a height surface → its `(u, v)` parameters. */
export function paramsFromPoint(point: Vec3): [number, number] {
  return [point[0], point[1]]
}

/** `(u, v)` parameters on a height surface → the world point, using `f`. */
export function pointFromParams(
  params: [number, number],
  height: (x: number, y: number) => number,
): Vec3 {
  return [params[0], params[1], height(params[0], params[1])]
}

/** Distance between two parameter pairs, in surface units. */
export function paramsDistance(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

/** How far a screen stroke's pixels moved between two measurements. */
export function screenDrift(before: [number, number][], after: [number, number][]): number {
  let worst = 0
  const count = Math.min(before.length, after.length)
  for (let index = 0; index < count; index += 1) {
    worst = Math.max(
      worst,
      Math.hypot(after[index][0] - before[index][0], after[index][1] - before[index][1]),
    )
  }
  return worst
}

/** A laser fades out; past its life it is not drawn and not stored. */
export function laserVisible(laser: Laser, now: number, lifeMs = 900): boolean {
  return now - laser.bornAt < lifeMs
}
