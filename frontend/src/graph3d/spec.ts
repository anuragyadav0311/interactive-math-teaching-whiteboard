/**
 * The 3D scene contract — the TypeScript mirror of `backend/app/graph3d/schemas.py`.
 *
 * A `scene-3d` is a **new card kind**, not a variant of `cartesian-function-2d`.
 * That is what keeps M7's contract untouched: a 2D graph is still exactly what it
 * was, and a 3D scene is a separate object with its own schema version, its own
 * limits and its own validator.
 *
 * Nothing rendered belongs here — no triangles, no camera matrices, no sampled
 * points. Those are derived on every render, so a stored scene can never drift from
 * what is drawn. The same rule as `types/graph.ts`.
 *
 * The client mirrors the server's conservative validation. A sparse probe
 * missing every valid point cannot establish an empty mathematical domain.
 */

import { cameraCoordinateOutOfRange, cameraFovValid, cameraGeometryIssue, cameraVector } from './cameraGeometry.ts'
import { evaluateIn } from '../graph/expr.ts'
import { ExpressionError } from '../graph/errors.ts'
import { isAffinePlane, provedUndefined } from './validationMath.ts'
import { compileExpression, evaluatePoint } from './evaluate.ts'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from './limits.ts'
import type { RangeMode } from '../types/graph.ts'
import { validateSceneConstructions, type SceneConstruction } from './constructions.ts'

export const SCENE3D_SCHEMA_VERSION = 1
export const SCENE_3D_KIND = 'scene-3d'

export const RANGE_MODES: RangeMode[] = ['auto', 'fixed', 'explore']

export interface SceneInterval {
  min: number
  max: number
}

/** A domain on the `x`/`y` plane. Surfaces and planes both use one. */
export interface PlanarInterval {
  x: SceneInterval
  y: SceneInterval
}

/** The visible box. Display state, not mathematics — it never decides geometry. */
export interface SceneRange3 {
  x: SceneInterval
  y: SceneInterval
  z: SceneInterval
}

export interface SceneParameter {
  name: string
  value: number
  min?: number
  max?: number
  step?: number
}

export interface ObjectStyle {
  /** `#rrggbb`. Rendered as a value, never as markup. */
  color: string
  opacity: number
  wireframe: boolean
}

interface ObjectBase {
  id: string
  label?: string
  visible: boolean
  style: ObjectStyle
}

/** `z = f(x, y)` over its own domain, on its own grid. */
export interface SurfaceObject extends ObjectBase {
  kind: 'surface'
  expression: string
  domain: PlanarInterval
  resolution: number
}

/** A parametric curve: three expressions in `t`, plus the interval of `t`. */
export interface CurveObject extends ObjectBase {
  kind: 'curve'
  x: string
  y: string
  z: string
  tRange: SceneInterval
  samples: number
}

/** A fixed coordinate. Three expressions with no variable in scope. */
export interface PointObject extends ObjectBase {
  kind: 'point'
  x: string
  y: string
  z: string
}

/** An affine height plane over a rectangular mathematical domain. */
export interface PlaneObject extends ObjectBase {
  kind: 'plane'
  expression: string
  domain: PlanarInterval
}

export interface ImplicitSurfaceObject extends ObjectBase {
  kind: 'implicit-surface'
  expression: string
  domain: SceneRange3
  resolution: number
}

export type SceneObject = SurfaceObject | ImplicitSurfaceObject | CurveObject | PointObject | PlaneObject

export function isSampledSurface(kind: string): boolean {
  return kind === 'surface' || kind === 'implicit-surface'
}

export interface SceneCamera {
  position: [number, number, number]
  target: [number, number, number]
  up: [number, number, number]
  projection: 'perspective' | 'orthographic'
  fov: number
}

export interface SceneAxes {
  show: boolean
  grid: boolean
  labels: boolean
  ticks: boolean
}

/**
 * One slice plane: `x = value`, `y = value` or `z = value`.
 *
 * A slice is part of the *lesson*, not of the view: a teacher who sets up a
 * cross-section demonstration wants it to survive a reload and to reach everyone in
 * the room. That is why it lives in the spec and not beside the camera.
 */
export interface SceneSlice {
  id: string
  axis: 'x' | 'y' | 'z'
  value: number
  visible: boolean
  color: string
}

export interface SceneDefinition {
  range: SceneRange3
  parameters: SceneParameter[]
  objects: SceneObject[]
  camera: SceneCamera
  axes: SceneAxes
  /**
   * Optional, and read with `?? []` everywhere.
   *
   * A scene stored before slices existed has no `slices` key at all, and the client
   * reads stored JSON directly. Making the field required would be a type-level lie
   * that crashes on the first older scene a teacher opens.
   */
  slices?: SceneSlice[]
  /**
   * Mathematical constructions (M8.U5.2), optional and read with `?? []` for the
   * same reason as `slices`: an older stored scene must not crash.
   */
  constructions?: SceneConstruction[]
  /**
   * M8.U2 range mode. Absent means `fixed`, the pre-mode behaviour in which the
   * declared range is the sampled domain — so older scenes keep their semantics.
   * In `explore`, the render window follows the camera and the declared range is
   * only the starting view; parameter intervals and explicit restrictions still
   * bound what is drawn.
   */
  rangeMode?: RangeMode
}

export interface ScenePlacement {
  x: number
  y: number
  width: number
  height: number
  zIndex: number
}

export interface SceneMeta {
  createdBy: string
  createdAt: string
  updatedBy?: string
  updatedAt?: string
  revision: number
}

export interface Scene3DSpec {
  id: string
  schemaVersion: number
  kind: string
  /** An explicit display name; absent/null retains the original derived name. */
  title?: string | null
  definition: SceneDefinition
  /** Last host-presented pose. Private exploration never writes this. */
  presentationCamera?: SceneCamera
  presentationRevision?: number
  placement: ScenePlacement
  meta?: SceneMeta | null
}

/** Mirror the server's Unicode code-point bound and control exclusion.
 * A blank single-line name intentionally resets to the derived default. */
export function normalizeSceneTitle(raw: unknown):
  {valid: true; title?: string} | {valid: false} {
  if (raw == null) return {valid:true}
  if (typeof raw !== 'string' || [...raw].length > GRAPH3D_LIMITS.maxLabelChars ||
      /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060\u2066-\u2069\ud800-\udfff\ufeff]/u.test(raw)) return {valid:false}
  return {valid:true,title:raw.trim()||undefined}
}

/** One validation problem, in the same shape the server emits. */
export interface SceneValidationError {
  code: string
  message: string
  path: string
  position?: number
  length?: number
}

export const DEFAULT_SCENE_CAMERA: SceneCamera = {
  position: [8, -8, 6],
  target: [0, 0, 0],
  up: [0, 0, 1],
  projection: 'perspective',
  fov: 45,
}

export const DEFAULT_SCENE_AXES: SceneAxes = {
  show: true,
  grid: true,
  labels: true,
  ticks: true,
}

const IDENTIFIER = /^[a-z][a-z0-9_]{0,15}$/
const COLOR = /^#[0-9a-fA-F]{6}$/
const SCENE_ID = /^scn_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const OBJECT_ID = /^obj_[A-Za-z0-9_-]{1,32}$/

function problem(code: string, message: string, path: string): SceneValidationError {
  return { code, message, path }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function checkInterval(
  value: unknown,
  path: string,
  name: string,
): SceneValidationError[] {
  if (typeof value !== 'object' || value === null) {
    return [problem('INVALID_FIELD', `${name} must be an interval.`, path)]
  }
  const interval = value as Partial<SceneInterval>
  if (!isFiniteNumber(interval.min) || !isFiniteNumber(interval.max)) {
    return [problem('NOT_FINITE', `${name} bounds must be finite.`, path)]
  }
  if (interval.min >= interval.max) {
    return [problem('INVALID_DOMAIN', `${name} must satisfy min < max.`, path)]
  }
  const errors: SceneValidationError[] = []
  const width = interval.max - interval.min
  if (width < GRAPH3D_LIMITS.minRangeWidth) {
    errors.push(
      problem('INVALID_DOMAIN', `${name} is too narrow.`, path),
    )
  }
  if (width > GRAPH3D_LIMITS.maxRangeWidth) {
    errors.push(problem('INVALID_DOMAIN', `${name} is too wide.`, path))
  }
  if (
    Math.abs(interval.min) > GRAPH3D_LIMITS.maxAbsCoordinate ||
    Math.abs(interval.max) > GRAPH3D_LIMITS.maxAbsCoordinate
  ) {
    errors.push(
      problem(
        'OUT_OF_RANGE',
        `${name} must stay within +/-${GRAPH3D_LIMITS.maxAbsCoordinate}.`,
        path,
      ),
    )
  }
  return errors
}

function expressionsOf(object: SceneObject): Array<[string, string]> {
  switch (object.kind) {
    case 'surface':
    case 'implicit-surface':
    case 'plane':
      return [['expression', object.expression]]
    case 'curve':
    case 'point':
      return [
        ['x', object.x],
        ['y', object.y],
        ['z', object.z],
      ]
  }
}

/**
 * Validate one scene the way the client can: shape, limits, and parseability.
 *
 * Returns every problem it finds rather than the first, because an editor that
 * reports one error at a time makes a teacher fix a form one field per attempt.
 */
export function validateScene(raw: unknown): SceneValidationError[] {
  if (typeof raw !== 'object' || raw === null) {
    return [problem('INVALID_FIELD', 'A scene must be an object.', 'scene')]
  }
  const spec = raw as Partial<Scene3DSpec>

  if (typeof spec.id !== 'string') {
    return [problem('MISSING_FIELD', 'A 3D scene needs a string id.', 'scene.id')]
  }
  if (spec.schemaVersion !== SCENE3D_SCHEMA_VERSION) {
    return [
      problem(
        'UNSUPPORTED_SCHEMA_VERSION',
        `Unsupported schemaVersion ${String(spec.schemaVersion)}; this client understands ${SCENE3D_SCHEMA_VERSION}.`,
        'scene.schemaVersion',
      ),
    ]
  }
  if (spec.kind !== SCENE_3D_KIND) {
    return [problem('UNSUPPORTED_SCENE_KIND', `Unsupported scene kind ${String(spec.kind)}.`, 'scene.kind')]
  }
  if (!SCENE_ID.test(spec.id)) {
    return [problem('INVALID_FIELD', 'Scene id must be a scn_ UUID.', 'scene.id')]
  }

  const definition = spec.definition
  if (typeof definition !== 'object' || definition === null) {
    return [problem('MISSING_FIELD', 'A scene needs a definition.', 'scene.definition')]
  }

  const errors: SceneValidationError[] = []
  if (!normalizeSceneTitle(spec.title).valid) errors.push(problem('INVALID_FIELD','Scene name must be single-line plain text of at most 80 characters.','scene.title'))
  const base = 'scene.definition'

  // --- visible range ----------------------------------------------------
  for (const axis of ['x', 'y', 'z'] as const) {
    errors.push(...checkInterval(definition.range?.[axis], `${base}.range.${axis}`, axis))
  }
  if (definition.rangeMode != null && !RANGE_MODES.includes(definition.rangeMode)) {
    errors.push({
      code: 'OUT_OF_RANGE',
      message: 'Range mode must be auto, fixed or explore.',
      path: `${base}.rangeMode`,
    })
  }

  // --- parameters -------------------------------------------------------
  const parameters = definition.parameters ?? []
  if (parameters.length > GRAPH3D_LIMITS.maxParameters) {
    errors.push(
      problem(
        'TOO_MANY_PARAMETERS',
        `A scene may declare at most ${GRAPH3D_LIMITS.maxParameters} parameters.`,
        `${base}.parameters`,
      ),
    )
  }

  // The reserved set follows the scene, not the application: `y` is still a legal
  // parameter name in a 2D graph, and in a scene whose only object is a curve.
  const sceneVariables = new Set<string>()
  for (const object of definition.objects ?? []) {
    for (const variable of OBJECT_VARIABLES[object.kind] ?? []) sceneVariables.add(variable)
  }

  const seen = new Set<string>()
  for (const [index, parameter] of parameters.entries()) {
    const path = `${base}.parameters.${index}.name`
    if (!IDENTIFIER.test(parameter.name)) {
      errors.push(problem('INVALID_PARAMETER_NAME', `${parameter.name} is not a valid name.`, path))
    }
    if (sceneVariables.has(parameter.name)) {
      errors.push(
        problem('RESERVED_IDENTIFIER', `${parameter.name} is reserved and cannot be a parameter.`, path),
      )
    }
    if (seen.has(parameter.name)) {
      errors.push(problem('DUPLICATE_PARAMETER', `${parameter.name} is declared twice.`, path))
    }
    seen.add(parameter.name)
    if (!isFiniteNumber(parameter.value) || Math.abs(parameter.value) > GRAPH3D_LIMITS.maxParameterMagnitude) {
      errors.push(
        problem(
          'OUT_OF_RANGE',
          `${parameter.name} must be finite and within +/-${GRAPH3D_LIMITS.maxParameterMagnitude}.`,
          `${base}.parameters.${index}.value`,
        ),
      )
    }
  }

  // --- objects ----------------------------------------------------------
  const objects = definition.objects ?? []
  if (objects.length === 0) {
    errors.push(problem('MISSING_FIELD', 'A scene needs at least one object.', `${base}.objects`))
  }
  if (objects.length > GRAPH3D_LIMITS.maxObjectsPerScene) {
    errors.push(
      problem(
        'TOO_MANY_OBJECTS',
        `A scene may hold at most ${GRAPH3D_LIMITS.maxObjectsPerScene} objects.`,
        `${base}.objects`,
      ),
    )
  }
  if (objects.filter((object) => isSampledSurface(object.kind)).length > GRAPH3D_LIMITS.maxSurfacesPerScene) {
    errors.push(
      problem(
        'TOO_MANY_SURFACES',
        `A scene may hold at most ${GRAPH3D_LIMITS.maxSurfacesPerScene} surfaces; each one is a full grid.`,
        `${base}.objects`,
      ),
    )
  }

  const bindings = Object.fromEntries(parameters.map(({ name, value }) => [name, value]))
  const parameterNames = parameters.map((parameter) => parameter.name)
  const seenObjects = new Set<string>()
  const surfaces: number[] = []
  const curves: number[] = []

  for (const [index, object] of objects.entries()) {
    const path = `${base}.objects.${index}`
    if (!OBJECT_ID.test(object.id)) {
      errors.push(problem('INVALID_FIELD', 'Object id must be an obj_ id.', `${path}.id`))
    }
    if (seenObjects.has(object.id)) {
      errors.push(problem('DUPLICATE_OBJECT_ID', `${object.id} is used twice.`, `${path}.id`))
    }
    seenObjects.add(object.id)
    if (!COLOR.test(object.style?.color ?? '')) {
      errors.push(problem('INVALID_FIELD', 'Colour must be #rrggbb.', `${path}.style.color`))
    }

    if ('domain' in object) {
      errors.push(...checkInterval(object.domain?.x, `${path}.domain.x`, 'x'))
      errors.push(...checkInterval(object.domain?.y, `${path}.domain.y`, 'y'))
    }
    if (object.kind === 'implicit-surface') {
      errors.push(...checkInterval(object.domain?.z, `${path}.domain.z`, 'z'))
      if (!Number.isInteger(object.resolution) || object.resolution < GRAPH3D_LIMITS.minImplicitResolution ||
          object.resolution > GRAPH3D_LIMITS.maxImplicitResolution) {
        errors.push(problem('OUT_OF_RANGE',
          `Resolution must be between ${GRAPH3D_LIMITS.minImplicitResolution} and ${GRAPH3D_LIMITS.maxImplicitResolution}.`, `${path}.resolution`))
      }
    }
    if (object.kind === 'curve') {
      errors.push(...checkInterval(object.tRange, `${path}.tRange`, 'tRange'))
      if (
        object.samples < GRAPH3D_LIMITS.minCurveSamples ||
        object.samples > GRAPH3D_LIMITS.maxCurveSamples
      ) {
        errors.push(
          problem(
            'OUT_OF_RANGE',
            `samples must be between ${GRAPH3D_LIMITS.minCurveSamples} and ${GRAPH3D_LIMITS.maxCurveSamples}.`,
            `${path}.samples`,
          ),
        )
      } else {
        curves.push(object.samples)
      }
    }
    if (object.kind === 'surface') {
      if (
        object.resolution < GRAPH3D_LIMITS.minResolution ||
        object.resolution > GRAPH3D_LIMITS.maxResolution
      ) {
        errors.push(
          problem(
            'OUT_OF_RANGE',
            `resolution must be between ${GRAPH3D_LIMITS.minResolution} and ${GRAPH3D_LIMITS.maxResolution}.`,
            `${path}.resolution`,
          ),
        )
      } else {
        surfaces.push(object.resolution)
      }
    }

    const compiled = []
    for (const [field, expression] of expressionsOf(object)) {
      try {
        const { ast } = compileExpression(expression, object.kind as Object3DKind, parameterNames)
        compiled.push(ast)
        if (object.kind === 'plane') {
          if (!isAffinePlane(ast)) {
            errors.push(problem('NON_AFFINE_PLANE',
              'Use an affine expression in x and y, or convert this plane to a surface.', `${path}.expression`))
          } else if (object.domain?.x && object.domain?.y &&
                     [object.domain.x.min, object.domain.x.max].some((x) =>
                       [object.domain.y.min, object.domain.y.max].some((y) =>
                         !Number.isFinite(evaluateIn(ast, { x, y }, bindings))))) {
            errors.push(problem('UNDEFINED_PLANE',
              'This plane must have finite coordinates at the current parameter values.', `${path}.expression`))
          }
        }
        if (object.kind === 'surface' && object.domain?.x && object.domain?.y && provedUndefined(ast, {
          x: [object.domain.x.min, object.domain.x.max], y: [object.domain.y.min, object.domain.y.max],
        })) {
          errors.push(problem('EMPTY_SURFACE', 'This surface has no defined value on its domain.', `${path}.expression`))
        }
        if (object.kind === 'implicit-surface' && object.domain?.x && object.domain?.y && object.domain?.z && provedUndefined(ast, {
          x: [object.domain.x.min, object.domain.x.max], y: [object.domain.y.min, object.domain.y.max],
          z: [object.domain.z.min, object.domain.z.max],
        })) {
          errors.push(problem('EMPTY_SURFACE', 'One side of this equation is undefined throughout the sampling box.', `${path}.expression`))
        }
      } catch (error) {
        if (error instanceof ExpressionError) {
          errors.push({
            code: error.detail.code,
            message: error.detail.message,
            path: `${path}.${field}`,
            position: error.detail.position,
            length: error.detail.length,
          })
        } else {
          errors.push(problem('INVALID_FIELD', 'This expression could not be parsed.', `${path}.${field}`))
        }
      }
    }
    if (object.kind === 'curve' && object.tRange && compiled.length === 3 &&
        compiled.some((ast) => provedUndefined(ast, { t: [object.tRange.min, object.tRange.max] }))) {
      errors.push(problem('EMPTY_CURVE', 'This curve has no defined point on its interval.', `${path}.x`))
    }
    if (object.kind === 'point' && compiled.length === 3) {
      const point = evaluatePoint([compiled[0], compiled[1], compiled[2]], parameters)
      if (point.reason === 'undefined') {
        errors.push(problem('EMPTY_POINT', 'This point has no finite coordinate.', `${path}.x`))
      } else if (point.reason === 'out-of-range') {
        errors.push(problem('OUT_OF_RANGE', 'This point lies outside the supported coordinate range.', `${path}.x`))
      }
    }

  }

  // --- aggregate geometry ----------------------------------------------
  const vertices =
    surfaces.reduce((total, resolution) => total + resolution * resolution, 0) +
    curves.reduce((total, samples) => total + samples, 0)
  if (vertices > GRAPH3D_LIMITS.maxTotalVertices) {
    errors.push(
      problem(
        'TOO_MUCH_GEOMETRY',
        `This scene would build ${vertices} vertices; the limit is ${GRAPH3D_LIMITS.maxTotalVertices}.`,
        `${base}.objects`,
      ),
    )
  }

  // --- constructions ----------------------------------------------------
  //
  // Constructions reference objects by id, so they are checked after the objects
  // themselves: a construction on a deleted surface is a save-time error, and the
  // editor also drops those references when an object is deleted.
  errors.push(
    ...validateSceneConstructions(
      objects,
      (definition.constructions ?? []) as SceneConstruction[],
      `${base}.constructions`,
    ),
  )

  // --- camera -----------------------------------------------------------
  const cameras = [[definition.camera, base + '.camera']] as Array<[SceneCamera | undefined, string]>
  if (spec.presentationCamera !== undefined) cameras.push([spec.presentationCamera, 'scene.presentationCamera'])
  for (const [camera, path] of cameras) {
    if (!camera || !cameraVector(camera.position) || !cameraVector(camera.target) || !cameraVector(camera.up)) {
      errors.push(problem('NOT_FINITE', 'Camera vectors must be finite triples.', path))
    } else if ([camera.position, camera.target, camera.up].some(cameraCoordinateOutOfRange)) {
      errors.push(problem('OUT_OF_RANGE', 'Camera vectors exceed the supported coordinate range.', path))
    } else {
      const geometry = cameraGeometryIssue(camera.position, camera.target, camera.up)
      if (geometry === 'distance') errors.push(problem('INVALID_CAMERA', 'Camera position is too close to its target.', path))
      if (geometry === 'up') errors.push(problem('INVALID_CAMERA', 'Camera up vector must be nonzero and not parallel to the view.', `${path}.up`))
      if (!cameraFovValid(camera.fov) || !['perspective', 'orthographic'].includes(camera.projection)) {
        errors.push(problem('INVALID_CAMERA', 'Camera projection or field of view is outside the supported range (1° to 120°).', path))
      }
    }
  }

  return errors
}

/**
 * A uuid4 with the documented prefix, minted on the client.
 *
 * Same fallback as `newAnnotationId`: `crypto.randomUUID` is unavailable on a plain
 * HTTP origin, and a classroom on a LAN address is exactly that.
 */
export function newScene3DId(): string {
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `scn_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * A new 3D card: one paraboloid, which is the example every 3D graphing tool opens
 * with because it shows curvature, a minimum and symmetry in one picture.
 *
 * The range is wider than the surface's domain on purpose: the axes must extend past
 * the function so a teacher can see where it ends.
 */
export function createDefaultScene3D(options: {
  x?: number
  y?: number
  zIndex?: number
} = {}): Scene3DSpec {
  return {
    id: newScene3DId(),
    schemaVersion: SCENE3D_SCHEMA_VERSION,
    kind: SCENE_3D_KIND,
    definition: {
      range: { x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -2, max: 10 } },
      parameters: [],
      objects: [
        {
          id: 'obj_surface_1',
          kind: 'surface',
          expression: 'x^2 + y^2',
          domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
          resolution: 64,
          visible: true,
          style: { color: '#2563eb', opacity: 1, wireframe: false },
        },
      ],
      camera: { ...DEFAULT_SCENE_CAMERA },
      axes: { ...DEFAULT_SCENE_AXES },
      slices: [],
    },
    placement: {
      // Clear of Excalidraw's floating toolbar island (~200 px wide): the
      // anchor is the card's true scene position, so an x of 80 would open the
      // card — and the left part of its viewport — underneath the chrome.
      x: options.x ?? 232,
      y: options.y ?? 96,
      width: 520,
      height: 420,
      zIndex: options.zIndex ?? 10,
    },
  }
}
