/**
 * The canonical graph contract — the mirror of `backend/app/graphs/schemas.py`.
 *
 * Field names are camelCase because the spec is a wire contract that travels on
 * both HTTP and the WebSocket envelope (which is already camelCase). The lesson
 * payload around it stays snake_case, exactly as `elements` and `equations` do.
 *
 * Nothing rendered belongs here: no SVG, no sampled points, no AST. Those are
 * derived on every render so a stored graph can never drift from what is drawn.
 */

import type { Scene3DSpec } from '../graph3d/spec.ts'

export type GraphKind = 'cartesian-function-2d'

/**
 * How a card's framing relates to the mathematics: the app chooses a starting
 * frame (`auto`), the stored bounds are the domain and navigation is locked
 * (`fixed`), or navigation is free within documented limits (`explore`).
 */
export type RangeMode = 'auto' | 'fixed' | 'explore'

export interface GraphInterval {
  min: number
  max: number
}

export interface GraphParameter {
  name: string
  value: number
  min?: number
  max?: number
  step?: number
}

export type CurveDash = 'solid' | 'dashed' | 'dotted'

export interface GraphCurveStyle {
  /** `#rrggbb`. Rendered as a value, never as markup. */
  color: string
  width: number
  dash: CurveDash
}

export type IndependentVariable = 'x' | 'y'

export interface GraphCurve {
  id: string
  /** Absent on legacy curves: x means y=f(x), y means x=f(y). */
  independentVariable?: IndependentVariable
  /** Source text exactly as typed. Never rewritten by the app. */
  expression: string
  label?: string
  /** Optional closed independent-variable interval for this curve. */
  restriction?: GraphInterval | null
  visible: boolean
  style: GraphCurveStyle
}

/**
 * A mathematical construction on a graph (M8.U5.1).
 *
 * Constructions are typed objects, not freehand marks: each one references a
 * stable curve id and mathematical parameters, is recomputed on every render and
 * is stored with the graph. They are deliberately *not* annotations — an
 * annotation is a stroke in screen coordinates with its own history, while a
 * construction is a statement about functions that must follow the curves when
 * they change.
 *
 * `definition.constructions` is optional so a graph written before this version
 * — or by an older client — still validates.
 */
export type GraphConstructionKind =
  | 'integral'
  | 'area-between'
  | 'inequality'
  | 'tangent'
  | 'derivative'
  | 'riemann'
  | 'intersections'

export type RiemannMethod = 'left' | 'right' | 'midpoint'

export type InequalityRelation = 'above' | 'below' | 'between'

interface ConstructionCommon {
  id: string
  visible: boolean
  /** `#rrggbb`, or absent for the kind's default. */
  color?: string
}

export interface IntegralConstruction extends ConstructionCommon {
  kind: 'integral'
  curveId: string
  from: number
  to: number
  /** Show the numeric signed/geometric readout next to the region. */
  showValue: boolean
}

export interface AreaBetweenConstruction extends ConstructionCommon {
  kind: 'area-between'
  curveId: string
  compareCurveId: string
  from: number
  to: number
  showValue: boolean
}

/** The supported inequality family: one curve's half-plane or the band between two. */
export interface InequalityConstruction extends ConstructionCommon {
  kind: 'inequality'
  curveId: string
  relation: InequalityRelation
  /** Required for `between`. */
  compareCurveId?: string
  from: number
  to: number
}

export interface TangentConstruction extends ConstructionCommon {
  kind: 'tangent'
  curveId: string
  mode: 'tangent' | 'secant'
  at: number
  /** Second point of a secant. */
  at2?: number
}

export interface DerivativeConstruction extends ConstructionCommon {
  kind: 'derivative'
  curveId: string
}

export interface RiemannConstruction extends ConstructionCommon {
  kind: 'riemann'
  curveId: string
  from: number
  to: number
  count: number
  method: RiemannMethod
}

export interface IntersectionsConstruction extends ConstructionCommon {
  kind: 'intersections'
  curveId: string
  compareCurveId: string
  from: number
  to: number
}

export type GraphConstruction =
  | IntegralConstruction
  | AreaBetweenConstruction
  | InequalityConstruction
  | TangentConstruction
  | DerivativeConstruction
  | RiemannConstruction
  | IntersectionsConstruction

export interface GraphDefinition {
  independentVariable: 'x'
  /** Initial authoring interval and Fit range. */
  domain: GraphInterval
  yRange: GraphInterval | null
  parameters: GraphParameter[]
  curves: GraphCurve[]
  /** Optional: absent means "no constructions" for every reader. */
  constructions?: GraphConstruction[]
}

export interface GraphPlacement {
  x: number
  y: number
  width: number
  height: number
  zIndex: number
}

export interface GraphView {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  showAxes: boolean
  showGrid: boolean
  showAxisLabels: boolean
  showLegend: boolean
  lockAspect: boolean
  /**
   * M8.U2 range mode. `auto`: the stored view is a starting frame the card may
   * re-fit from content. `fixed`: the stored bounds are the lesson's domain —
   * pan and zoom are disabled and Fit is a no-op. `explore`: free navigation
   * within the documented numeric limits (clampView's budget).
   */
  rangeMode?: RangeMode
}

export interface GraphMeta {
  createdBy: string
  createdAt: string
  updatedBy?: string
  updatedAt?: string
  /** Server-assigned, monotonic **within one server epoch**. */
  revision: number
}

export interface GraphSpec {
  id: string
  schemaVersion: 1
  kind: GraphKind
  definition: GraphDefinition
  placement: GraphPlacement
  view: GraphView
  presentationView?: GraphView
  presentationRevision?: number
  meta?: GraphMeta
}

/**
 * A spec this build does not understand (a future kind, or a newer version).
 * Carried opaquely so a save never destroys it, and never rendered.
 */
export interface OpaqueGraphSpec {
  id: string
  schemaVersion: number
  kind: string
  [key: string]: unknown
}

/**
 * A 3D scene lives in the **same collection** as a 2D graph.
 *
 * That is the storage decision M8.3 left open, and this is it: one list, two kinds,
 * a dispatcher at every boundary. Reusing the collection means placement, revisions,
 * conflict detection, undo and the socket envelope all work for a 3D card without a
 * second implementation — and `isGraphSpec` still narrows to 2D only, so every
 * existing code path continues to ignore 3D rather than mishandle it.
 */
export type AnyGraphSpec = GraphSpec | Scene3DSpec | OpaqueGraphSpec

export function isGraphSpec(spec: AnyGraphSpec): spec is GraphSpec {
  return spec.schemaVersion === 1 && spec.kind === 'cartesian-function-2d'
}

export function isScene3DSpec(spec: AnyGraphSpec): spec is Scene3DSpec {
  return spec.schemaVersion === 1 && spec.kind === 'scene-3d'
}

/** Revision the client last saw, or 0 when the spec has never been acknowledged. */
export function graphRevisionOf(spec: AnyGraphSpec): number {
  if (!isGraphSpec(spec) && !isScene3DSpec(spec)) return 0
  return spec.meta?.revision ?? 0
}

/**
 * Annotation kinds that are **stored**.
 *
 * The laser and the eraser are deliberately absent: the laser is a transient
 * pointer effect and the eraser is a gesture that removes. Neither has a durable
 * form, so a payload that claims one is rejected rather than stored as something
 * no renderer can show.
 */
export type AnnotationKind =
  | 'pen'
  | 'highlight'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'ellipse'
  | 'text'

/**
 * One durable mark over one graph.
 *
 * `points` are **graph data coordinates**, not pixels. That is what keeps a mark
 * attached to the curve it was drawn on when the graph is panned, zoomed, resized
 * or moved on the board. `width` is in scene pixels, so a pen keeps its weight as
 * the graph zooms underneath it.
 *
 * Pairs rather than objects: this is the payload-size-sensitive part of the
 * collection, and a pair costs about a third of `{x, y}`.
 */
export interface GraphAnnotation {
  id: string
  schemaVersion: 1 | 2
  coordinateSpace?: 'graph-data'
  revision?: number
  graphId: string
  kind: AnnotationKind
  /** Server-authored. A client may send it; it is replaced. */
  authorId: string
  authorName: string
  color: string
  width: number
  points: [number, number][]
  /** Only `text` carries text. */
  text?: string | null
  createdAt: string
}

/** What a client sends: authorship and timestamps are the server's business. */
export type AnnotationDraft = Omit<
  GraphAnnotation,
  'schemaVersion' | 'coordinateSpace' | 'revision' | 'authorId' | 'authorName' | 'createdAt'
>


export type SceneAnnotation = Omit<GraphAnnotation, 'schemaVersion' | 'coordinateSpace'> & {
  schemaVersion: 2
} & (
  | { coordinateSpace: 'scene-screen'; surfaceId?: never; sourceAspect?: number }
  | { coordinateSpace: 'scene-surface'; surfaceId: string }
)

export type GraphDataAnnotation =
  | (GraphAnnotation & { schemaVersion: 1; coordinateSpace?: never; revision?: never })
  | (GraphAnnotation & { schemaVersion: 2; coordinateSpace: 'graph-data' })

export type AnyGraphAnnotation = GraphDataAnnotation | SceneAnnotation

export type SceneAnnotationDraft = SceneAnnotation extends infer Mark
  ? Mark extends SceneAnnotation ? Omit<Mark, 'authorId' | 'authorName' | 'createdAt' | 'revision'> : never
  : never

export type AnyAnnotationDraft = AnnotationDraft | SceneAnnotationDraft

export function isGraphDataAnnotation(mark: AnyGraphAnnotation): mark is GraphDataAnnotation {
  return mark.coordinateSpace === undefined || mark.coordinateSpace === 'graph-data'
}

export interface AnnotationCommand {
  lease: string
  sequence: number
  action: 'create' | 'edit' | 'remove' | 'restore'
  baseRevision: number
  annotationId: string
  annotation?:
    | (AnnotationDraft & { schemaVersion: 2; coordinateSpace: 'graph-data' })
    | SceneAnnotationDraft
}
