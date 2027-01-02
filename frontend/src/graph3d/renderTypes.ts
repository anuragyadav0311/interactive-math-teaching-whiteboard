/**
 * What a renderer is allowed to receive.
 *
 * The boundary the M8.1 contract drew, made concrete: a renderer gets positions,
 * indices and style — never an expression, never an AST, never a user string. That
 * is what lets `threeScene.ts` be replaced by another renderer without the
 * mathematics moving, and it is what keeps the evaluator free of any drawing
 * dependency.
 *
 * These types import nothing from Three.js on purpose. `buildScene.ts` produces
 * them, `threeScene.ts` consumes them, and the two can be tested separately.
 */

import type { GeometryIssue, Vec3 } from './evaluate.ts'
import type { ObjectStyle, SceneAxes, SceneRange3 } from './spec.ts'

export interface RenderSurface {
  kind: 'surface'
  id: string
  /** `x, y, z` triples. Adaptive vertices can follow the base grid. */
  positions: Float32Array
  indices: Uint32Array
  style: ObjectStyle
  /** Grid side length, so the renderer can report what it drew. */
  resolution: number
}

interface RenderImplicitSurface extends Omit<RenderSurface, 'kind'> {
  kind: 'implicit-surface'
}

export interface RenderCurve {
  kind: 'curve'
  id: string
  /** Polylines or independent contour segments. */
  runs: Float32Array[]
  style: ObjectStyle
}

export interface RenderPoint {
  kind: 'point'
  id: string
  position: Vec3
  style: ObjectStyle
}

export interface RenderPlane {
  kind: 'plane'
  id: string
  positions: Float32Array
  indices: Uint32Array
  style: ObjectStyle
}

export type RenderObject = RenderSurface | RenderImplicitSurface | RenderCurve | RenderPoint | RenderPlane

export interface RenderScene {
  objects: RenderObject[]
  /** The visible box. Axes span this, not any object's own domain. */
  range: SceneRange3
  axes: SceneAxes
}

export interface PickHit {
  objectId: string
  kind: RenderObject['kind']
  /** The point on the rendered geometry, in scene coordinates. */
  point: Vec3
  /** Distance from the camera along the ray, for choosing between overlapping hits. */
  distance: number
}

export interface SceneStats {
  vertices: number
  triangles: number
  evaluations: number
  inspections: number
  issues: GeometryIssue[]
  /** Objects whose geometry came back empty, with the reason. */
  emptyObjectIds: string[]
  /** True when any object stopped early because its evaluation budget ran out. */
  budgetExceeded: boolean
  /** Expressions that could not be compiled. Should be empty after validation. */
  errors: Array<{ objectId: string; message: string }>
}
