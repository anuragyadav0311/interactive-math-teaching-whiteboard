/**
 * The 3D annotation model, and the one distinction it exists to keep.
 *
 * Three kinds of mark, and they behave differently when the camera moves:
 *
 * | Kind | Stored as | On orbit |
 * | --- | --- | --- |
 * | `laser` | screen pixels, transient | follows the pointer, expires |
 * | `screen` | screen pixels | **stays put** — the mathematics moves under it |
 * | `world` | surface parameters `(u, v)` on a named object | **moves with the surface** |
 *
 * The brief forbids claiming a screen-space stroke is attached to a surface, so the
 * two are different types with different storage, and `kind` is what a renderer must
 * branch on. There is no conversion between them: a screen stroke has no surface
 * point, and inventing one at the moment of drawing would be exactly the false claim
 * the distinction exists to prevent.
 *
 * `world` strokes are re-projected on every frame, which is what keeps them on their
 * surface point while the camera turns. A stroke whose object has been deleted is
 * skipped rather than drawn at a stale position.
 */

export interface ScreenPoint {
  x: number
  y: number
}

/** Something that can turn a scene coordinate into client pixels. */
export interface Projector {
  project: (point: { x: number; y: number; z: number }) => { x: number; y: number; visible: boolean }
}

export interface LaserAnnotation {
  kind: 'laser'
  id: string
  points: ScreenPoint[]
  bornAt: number
}

export interface ScreenAnnotation {
  kind: 'screen'
  id: string
  tool: 'pen' | 'highlighter'
  points: ScreenPoint[]
  color: string
  width: number
}

/**
 * A stroke anchored to a surface.
 *
 * `params` are `(u, v)` in the surface's own domain — not scene coordinates — so the
 * stroke survives a parameter change that moves the surface: it stays at the same
 * *place on the surface*, which is what "attached" has to mean when the surface
 * itself moves.
 */
export interface WorldAnnotation {
  kind: 'world'
  id: string
  objectId: string
  params: Array<[number, number]>
  color: string
  width: number
}

export type Annotation3D = LaserAnnotation | ScreenAnnotation | WorldAnnotation

/** How long a laser trail lives. Long enough to read, short enough to fade. */
export const LASER_TTL_MS = 900

export function laserVisible(laser: LaserAnnotation, now: number): boolean {
  return now - laser.bornAt < LASER_TTL_MS
}

/**
 * The screen path of a world stroke, for the current camera.
 *
 * Returns `null` for a stroke whose object is gone or whose height is undefined at a
 * sample: half a stroke drawn across a hole would be a false mark.
 */
export function worldStrokePath(
  stroke: WorldAnnotation,
  height: (u: number, v: number) => number,
  projector: Projector,
): ScreenPoint[] | null {
  const points: ScreenPoint[] = []
  for (const [u, v] of stroke.params) {
    const z = height(u, v)
    if (!Number.isFinite(z)) return null
    const projected = projector.project({ x: u, y: v, z })
    if (!projected.visible) return null
    points.push({ x: projected.x, y: projected.y })
  }
  return points.length > 0 ? points : null
}

/**
 * The path a screen stroke draws, which is its stored pixels unchanged.
 *
 * Written as a function rather than left implicit so the two cases look alike at a
 * call site and the difference is visible: this one ignores the camera entirely.
 */
export function screenStrokePath(stroke: ScreenAnnotation): ScreenPoint[] {
  return stroke.points
}

/** Distance in `(u, v)` space, for checking that a re-pick landed on the same point. */
export function paramsDistance(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

/** Convert a scene hit into the surface parameters a world stroke stores. */
export function paramsFromPoint(point: { x: number; y: number }): [number, number] {
  return [point.x, point.y]
}

/** Convert stored parameters back to a scene coordinate, given the surface height. */
export function pointFromParams(params: [number, number], height: number): { x: number; y: number; z: number } {
  return { x: params[0], y: params[1], z: height }
}

/**
 * Drop marks that can no longer be drawn.
 *
 * A world stroke whose surface was deleted, and a laser that has expired, are both
 * gone — keeping them would mean carrying state no renderer can use.
 */
export function pruneAnnotations(
  annotations: readonly Annotation3D[],
  liveObjectIds: ReadonlySet<string>,
  now: number,
): Annotation3D[] {
  return annotations.filter((annotation) => {
    if (annotation.kind === 'laser') return laserVisible(annotation, now)
    if (annotation.kind === 'world') return liveObjectIds.has(annotation.objectId)
    return true
  })
}

/** A short description, for a screen reader and for the mark list. */
export function describeAnnotation(annotation: Annotation3D): string {
  switch (annotation.kind) {
    case 'laser':
      return 'Laser trail'
    case 'screen':
      return `${annotation.tool === 'pen' ? 'Pen' : 'Highlighter'} mark on the view`
    case 'world':
      return `Mark attached to ${annotation.objectId}`
  }
}
