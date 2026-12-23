import { evaluateIn } from '../graph/expr.ts'
import { inspectBox } from '../graph/interval.ts'
import { compileExpression, isRenderCoordinate } from './evaluate.ts'
import type { SceneAnnotation, SceneAnnotationDraft } from '../types/graph.ts'
import type { SceneCamera, SceneDefinition } from './spec.ts'

/**
 * Scene annotations keep viewport coordinates and mathematical attachments
 * distinct. The versioned room contract stores normalized view points or
 * (x, y) on a named height field. Projection happens against each viewer's
 * live camera. The original projection helpers also serve the prototype models
 * kept below for older callers and the geometry tests.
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


type Pair = [number, number]
export interface AnnotationSurface {
  height: (x: number, y: number) => number
  connected: (from: Pair, to: Pair) => boolean
}

export function annotationSurfaces(definition: SceneDefinition): Map<string, AnnotationSurface> {
  const bindings = Object.fromEntries(definition.parameters.map(({ name, value }) => [name, value]))
  const result = new Map<string, AnnotationSurface>()
  for (const surface of definition.objects) {
    if (surface.kind !== 'surface' || !surface.visible) continue
    try {
      const { ast } = compileExpression(surface.expression, 'surface', Object.keys(bindings))
      const { x, y } = surface.domain
      const height = (u: number, v: number) => {
        if (u < x.min - 1e-7 || u > x.max + 1e-7 || v < y.min - 1e-7 || v > y.max + 1e-7) return NaN
        const value = evaluateIn(ast, { x: u, y: v }, bindings)
        return isRenderCoordinate(value) ? value : NaN
      }
      const connected = (from: Pair, to: Pair, depth = 0): boolean => {
        const box = inspectBox(ast, {
          x: [Math.min(from[0], to[0]), Math.max(from[0], to[0])],
          y: [Math.min(from[1], to[1]), Math.max(from[1], to[1])],
        }, bindings)
        if (!box.boundary && !box.numeric && box.enclosure?.every(isRenderCoordinate)) return true
        const middle: Pair = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]
        return depth < 4 && Number.isFinite(height(...middle)) &&
          connected(from, middle, depth + 1) && connected(middle, to, depth + 1)
      }
      result.set(surface.id, { height, connected })
    } catch {
      // An unavailable expression yields no attachment until it becomes drawable.
    }
  }
  return result
}

export function sceneAnnotationPath(
  mark: SceneAnnotation | SceneAnnotationDraft,
  viewport: Projector & { width: number; height: number },
  surfaces: ReadonlyMap<string, AnnotationSurface>,
): ScreenPoint[] | null {
  if (mark.coordinateSpace === 'scene-screen') {
    // Legacy marks have no original framing; preserve their original scaling.
    const span = mark.sourceAspect ? mark.sourceAspect * viewport.height : viewport.width
    return mark.points.map(([x, y]) => ({ x: viewport.width / 2 + (x - 0.5) * span, y: y * viewport.height }))
  }
  const surface = surfaces.get(mark.surfaceId)
  if (!surface || mark.points.some((point, index) => index > 0 && !surface.connected(mark.points[index - 1], point))) {
    return null
  }
  const { id, color, width } = mark
  return worldStrokePath({ kind: 'world', id, objectId: mark.surfaceId, params: mark.points, color, width },
    surface.height, viewport)
}

export function annotationViewKey(camera: SceneCamera, aspect: number): string {
  return [camera.projection, ...[...camera.position, ...camera.target, ...camera.up, camera.fov, aspect]
    .map((value) => value.toFixed(4))].join(',')
}

export interface ScenePointer {
  sceneId: string
  viewKey: string
  kind: 'laser' | 'highlight'
  points: Pair[]
  color: string
}

/** A wider camera shows more horizontally at the same vertical field of view. */
export function scenePointerPath(pointer: ScenePointer, viewKey: string, width: number, height: number): ScreenPoint[] | null {
  const separator = viewKey.lastIndexOf(',')
  const sourceSeparator = pointer.viewKey.lastIndexOf(',')
  if (pointer.viewKey.slice(0, sourceSeparator) !== viewKey.slice(0, separator)) return null
  const sourceAspect = Number(pointer.viewKey.slice(sourceSeparator + 1))
  if (!(sourceAspect > 0) || !(height > 0)) return null
  return pointer.points.map(([x, y]) => ({ x: width / 2 + (x - 0.5) * sourceAspect * height, y: y * height }))
}
