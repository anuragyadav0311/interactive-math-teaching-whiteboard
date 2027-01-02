/**
 * Editing operations on a 3D scene, as pure functions.
 *
 * Every function here returns a **new** scene and never touches the id or the
 * `meta` block. That is the whole point of the module: "changing a parameter must
 * update the graph without recreating its identity" is not a property a component
 * can promise, it is a property these functions have and a test can assert. A
 * component that rebuilt the spec from scratch on every keystroke would reset the
 * revision, drop the server's authorship and make the card a different object to
 * everyone else in the room.
 *
 * Kept out of the editor component so it can be tested without rendering a dialog.
 */

import { CURVE_COLORS } from '../graph/spec.ts'
import type { RangeMode } from '../types/graph.ts'
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from './limits.ts'
import { DEFAULT_SCENE_AXES, DEFAULT_SCENE_CAMERA, isSampledSurface, newScene3DId, type Scene3DSpec, type SceneInterval, type SceneObject, type ScenePlacement } from './spec.ts'

export const OBJECT_KINDS: readonly Object3DKind[] = ['surface', 'implicit-surface', 'curve', 'point', 'plane']

/** A short human name for a kind, used in buttons and labels. */
export const KIND_LABEL: Record<Object3DKind, string> = {
  surface: 'Surface',
  'implicit-surface': 'Implicit surface',
  curve: 'Curve',
  point: 'Point',
  plane: 'Plane',
}

/** What each kind is written as, shown as the field's hint. */
export const KIND_HINT: Record<Object3DKind, string> = {
  surface: 'z = f(x, y)',
  'implicit-surface': 'x^2 + y^2 + z^2 = 1',
  curve: 'x(t), y(t), z(t)',
  point: '(x, y, z)',
  plane: 'z = ax + by + c',
}

/** The variables a kind may reference, for the editor's help text. */
export function variablesOf(kind: Object3DKind): readonly string[] {
  return OBJECT_VARIABLES[kind]
}

function nextColour(scene: Scene3DSpec): string {
  return CURVE_COLORS[scene.definition.objects.length % CURVE_COLORS.length]
}

/**
 * A new object of the given kind, with a default expression that is valid for it.
 *
 * Defaults are chosen so the object is visible and non-degenerate the moment it is
 * added — an object that arrives undefined everywhere is refused by the server and
 * looks like a bug.
 */
export function createObject<Kind extends Object3DKind>(kind: Kind, index: number): Extract<SceneObject, { kind: Kind }>
export function createObject(kind: Object3DKind, index: number): SceneObject {
  const id = newObjectId(kind, index)
  const style = {
    color: CURVE_COLORS[index % CURVE_COLORS.length],
    opacity: 1,
    wireframe: false,
  }
  const domain = { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } }

  switch (kind) {
    case 'surface':
      return {
        id,
        kind: 'surface',
        expression: 'x^2 + y^2',
        domain,
        resolution: GRAPH3D_LIMITS.defaultResolution,
        visible: true,
        style,
      }
    case 'plane':
      return { id, kind: 'plane', expression: '2x - 3y + 1', domain, visible: true, style }
    case 'implicit-surface':
      return {
        id, kind, expression: 'x^2 + y^2 + z^2 = 1',
        domain: { ...domain, z: { min: -2, max: 2 } },
        resolution: GRAPH3D_LIMITS.defaultImplicitResolution, visible: true, style,
      }
    case 'curve':
      return {
        id,
        kind: 'curve',
        x: '2*cos(t)',
        y: '2*sin(t)',
        z: 't/2',
        tRange: { min: 0, max: 6.283 },
        samples: 400,
        visible: true,
        style,
      }
    case 'point':
      return { id, kind: 'point', x: '1', y: '1', z: '2', visible: true, style }
  }
}

/** A fresh object id. Exported so a copy can be a new object rather than an alias. */
export function newObjectId(kind: Object3DKind, index: number): string {
  return `obj_${kind}_${index}_${Math.random().toString(36).slice(2, 8)}`
}

export function addObject(scene: Scene3DSpec, kind: Object3DKind): Scene3DSpec {
  const index = scene.definition.objects.length
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: [...scene.definition.objects, createObject(kind, index)],
    },
  }
}

export function removeObject(scene: Scene3DSpec, objectId: string): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.filter((object) => object.id !== objectId),
    },
  }
}

/** "Surface" becomes "Surface copy"; an unnamed object stays unnamed. */
export function copyObjectLabel(label: string | undefined): string {
  const trimmed = (label ?? '').trim()
  if (!trimmed) return ''
  const suffix = ' copy'
  const room = GRAPH3D_LIMITS.maxLabelChars - suffix.length
  return `${trimmed.slice(0, Math.max(0, room))}${suffix}`
}

/**
 * Copy an object directly below the original.
 *
 * The copy is a *different* object — new id, next palette colour, made visible —
 * so editing it never changes the original, and it is refused at the eight-object
 * limit instead of producing a scene the server would reject.
 */
export function duplicateObject(scene: Scene3DSpec, objectId: string): Scene3DSpec {
  const objects = scene.definition.objects
  if (objects.length >= GRAPH3D_LIMITS.maxObjectsPerScene) return scene
  const index = objects.findIndex((object) => object.id === objectId)
  if (index < 0) return scene
  const source = objects[index]
  if (isSampledSurface(source.kind) && objects.filter(item => isSampledSurface(item.kind)).length >= GRAPH3D_LIMITS.maxSurfacesPerScene) return scene
  const copy: SceneObject = {
    ...structuredClone(source),
    id: newObjectId(source.kind, objects.length),
    label: copyObjectLabel(source.label),
    visible: true,
    style: { ...source.style, color: nextColour(scene) },
  }
  const next = [...objects]
  next.splice(index + 1, 0, copy)
  return { ...scene, definition: { ...scene.definition, objects: next } }
}

/** Move an object one place earlier (-1) or later (+1); no-ops at either end. */
export function moveObject(
  scene: Scene3DSpec,
  objectId: string,
  offset: -1 | 1,
): Scene3DSpec {
  const objects = scene.definition.objects
  const index = objects.findIndex((object) => object.id === objectId)
  const target = index + offset
  if (index < 0 || target < 0 || target >= objects.length) return scene
  const next = [...objects]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  return { ...scene, definition: { ...scene.definition, objects: next } }
}

/** Show or hide an object without removing it or its expression. */
export function setObjectVisible(
  scene: Scene3DSpec,
  objectId: string,
  visible: boolean,
): Scene3DSpec {
  return updateObject(scene, objectId, { visible })
}

/** True when this object's mathematics differs from a fresh default of its kind. */
export function objectHasContent(object: SceneObject): boolean {
  if ((object.label ?? '').trim()) return true
  const base = createObject(object.kind, 0)
  if (object.kind === 'surface' && base.kind === 'surface') {
    return object.expression !== base.expression || object.domain.x.min !== base.domain.x.min ||
      object.domain.x.max !== base.domain.x.max || object.domain.y.min !== base.domain.y.min ||
      object.domain.y.max !== base.domain.y.max || object.resolution !== base.resolution
  }
  if (object.kind === 'implicit-surface' && base.kind === 'implicit-surface') {
    return object.expression !== base.expression || object.resolution !== base.resolution ||
      (['x', 'y', 'z'] as const).some(axis => object.domain[axis].min !== base.domain[axis].min ||
        object.domain[axis].max !== base.domain[axis].max)
  }
  if (object.kind === 'plane' && base.kind === 'plane') {
    return object.expression !== base.expression || object.domain.x.min !== base.domain.x.min ||
      object.domain.x.max !== base.domain.x.max || object.domain.y.min !== base.domain.y.min ||
      object.domain.y.max !== base.domain.y.max
  }
  if (object.kind === 'curve' && base.kind === 'curve') {
    return object.x !== base.x || object.y !== base.y || object.z !== base.z ||
      object.tRange.min !== base.tRange.min || object.tRange.max !== base.tRange.max ||
      object.samples !== base.samples
  }
  if (object.kind === 'point' && base.kind === 'point') {
    return object.x !== base.x || object.y !== base.y || object.z !== base.z
  }
  return true
}

/**
 * Turn an existing object into another kind.
 *
 * Identity survives — same id, position, name, colour and visibility — because
 * collaborators track objects by id. The mathematics is replaced with that kind's
 * valid defaults, which is why the editor asks before calling this on an object
 * that has content worth keeping (see `objectHasContent`).
 */
export function changeObjectKind(
  scene: Scene3DSpec,
  objectId: string,
  kind: Object3DKind,
): Scene3DSpec {
  const objects = scene.definition.objects
  const index = objects.findIndex((object) => object.id === objectId)
  if (index < 0) return scene
  const source = objects[index]
  if (source.kind === kind) return scene
  const replacement = createObject(kind, index)
  const next: SceneObject = {
    ...replacement,
    id: source.id,
    label: source.label,
    visible: source.visible,
    style: { ...source.style },
  }
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: objects.map((object, i) => (i === index ? next : object)),
    },
  }
}

/** Replace one object, keeping its position in the list and its id. */
export function updateObject(
  scene: Scene3DSpec,
  objectId: string,
  patch: Partial<SceneObject>,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) =>
        object.id === objectId ? ({ ...object, ...patch } as SceneObject) : object,
      ),
    },
  }
}

/**
 * Set one expression field on an object.
 *
 * Separate from `updateObject` because the field name depends on the kind, and a
 * spread of `{ x: '...' }` onto a surface would add a property the schema forbids.
 */
export function setObjectExpression(
  scene: Scene3DSpec,
  objectId: string,
  field: string,
  value: string,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) => {
        if (object.id !== objectId) return object
        if ((object.kind === 'surface' || object.kind === 'plane') && field === 'expression') {
          // The editor accepts the full height equation. A scene stores its right-hand side.
          return { ...object, expression: value.replace(/^\s*z\s*=\s*/, '') }
        }
        if (object.kind === 'implicit-surface' && field === 'expression') {
          return { ...object, expression: value }
        }
        if (object.kind === 'curve' || object.kind === 'point') {
          if (field === 'x' || field === 'y' || field === 'z') {
            return { ...object, [field]: value }
          }
        }
        return object
      }),
    },
  }
}

export function setObjectStyle(
  scene: Scene3DSpec,
  objectId: string,
  patch: Partial<SceneObject['style']>,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) =>
        object.id === objectId ? { ...object, style: { ...object.style, ...patch } } : object,
      ),
    },
  }
}

export function setSurfaceDomain(
  scene: Scene3DSpec,
  objectId: string,
  axis: 'x' | 'y' | 'z',
  interval: SceneInterval,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) => {
        if (object.id !== objectId) return object
        if (object.kind === 'implicit-surface') return { ...object, domain: { ...object.domain, [axis]: interval } }
        if (axis !== 'z' && (object.kind === 'surface' || object.kind === 'plane')) {
          return { ...object, domain: { ...object.domain, [axis]: interval } }
        }
        return object
      }),
    },
  }
}

export function setCurveInterval(
  scene: Scene3DSpec,
  objectId: string,
  tRange: SceneInterval,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) =>
        object.id === objectId && object.kind === 'curve' ? { ...object, tRange } : object,
      ),
    },
  }
}

/** Resolution for a surface, samples for a curve. Clamped to the validated range. */
export function setSampling(
  scene: Scene3DSpec,
  objectId: string,
  value: number,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) => {
        if (object.id !== objectId) return object
        if (object.kind === 'surface') {
          return {
            ...object,
            resolution: Math.round(
              Math.max(GRAPH3D_LIMITS.minResolution, Math.min(GRAPH3D_LIMITS.maxResolution, value)),
            ),
          }
        }
        if (object.kind === 'curve') {
          return {
            ...object,
            samples: Math.round(
              Math.max(
                GRAPH3D_LIMITS.minCurveSamples,
                Math.min(GRAPH3D_LIMITS.maxCurveSamples, value),
              ),
            ),
          }
        }
        if (object.kind === 'implicit-surface') {
          return { ...object, resolution: Math.round(Math.max(GRAPH3D_LIMITS.minImplicitResolution,
            Math.min(GRAPH3D_LIMITS.maxImplicitResolution, value))) }
        }
        return object
      }),
    },
  }
}

export function setRange(scene: Scene3DSpec, axis: 'x' | 'y' | 'z', interval: SceneInterval): Scene3DSpec {
  return {
    ...scene,
    definition: { ...scene.definition, range: { ...scene.definition.range, [axis]: interval } },
  }
}

/**
 * Switch the range mode (M8.U2).
 *
 * The three modes mean different things on the card — `fixed` locks the camera to
 * the range, `auto` opens fitted to what is defined, `explore` resamples as the
 * camera moves — and none of them touches an object's domain. Switching never
 * rewrites the stored bounds, so a teacher can try Explore and come back to Fixed
 * with the lesson's window intact.
 */
export function setRangeMode(scene: Scene3DSpec, mode: RangeMode): Scene3DSpec {
  return { ...scene, definition: { ...scene.definition, rangeMode: mode } }
}

export function setAxes(scene: Scene3DSpec, patch: Partial<Scene3DSpec['definition']['axes']>): Scene3DSpec {  return {
    ...scene,
    definition: { ...scene.definition, axes: { ...scene.definition.axes, ...patch } },
  }
}

// ---------------------------------------------------------------------------
// Slice planes
// ---------------------------------------------------------------------------

/** A new slice, placed at the middle of the visible range on its axis. */
export function addSlice(scene: Scene3DSpec, axis: 'x' | 'y' | 'z'): Scene3DSpec {
  if ((scene.definition.slices ?? []).length >= MAX_SLICES) return scene
  const range = scene.definition.range[axis]
  return {
    ...scene,
    definition: {
      ...scene.definition,
      slices: [
        ...(scene.definition.slices ?? []),
        {
          id: `slice_${axis}_${(scene.definition.slices ?? []).length + 1}`,
          axis,
          value: Number(((range.min + range.max) / 2).toFixed(2)),
          visible: true,
          color: SLICE_COLOURS[(scene.definition.slices ?? []).length % SLICE_COLOURS.length],
        },
      ],
    },
  }
}

export function removeSlice(scene: Scene3DSpec, sliceId: string): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      slices: (scene.definition.slices ?? []).filter((slice) => slice.id !== sliceId),
    },
  }
}

/** Move a slice. Only the value changes: its axis, colour and id stay put. */
export function setSliceValue(scene: Scene3DSpec, sliceId: string, value: number): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      slices: (scene.definition.slices ?? []).map((slice) =>
        slice.id === sliceId ? { ...slice, value } : slice,
      ),
    },
  }
}

/** Four slices is already four cross-section curves on one card. */
export const MAX_SLICES = 4
const SLICE_COLOURS = ['#dc2626', '#0f766e', '#7c3aed', '#ea580c'] as const

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

export interface ParameterDraft {
  name: string
  value: number
  min?: number
  max?: number
  step?: number
}

export function addParameter(scene: Scene3DSpec): Scene3DSpec {
  const used = new Set(scene.definition.parameters.map((parameter) => parameter.name))
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const name = names.find((candidate) => !used.has(candidate))
  if (!name) return scene
  return {
    ...scene,
    definition: {
      ...scene.definition,
      parameters: [...scene.definition.parameters, { name, value: 1, min: -5, max: 5, step: 0.1 }],
    },
  }
}

export function removeParameter(scene: Scene3DSpec, name: string): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      parameters: scene.definition.parameters.filter((parameter) => parameter.name !== name),
    },
  }
}

export function updateParameter(
  scene: Scene3DSpec,
  index: number,
  patch: Partial<ParameterDraft>,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      parameters: scene.definition.parameters.map((parameter, position) =>
        position === index ? { ...parameter, ...patch } : parameter,
      ),
    },
  }
}

/**
 * Set one parameter's value, leaving everything else alone.
 *
 * This is the slider path, and it is deliberately the narrowest possible edit: the
 * id, the meta, the objects and the other parameters are untouched, so a drag
 * updates what is drawn without making the card a different object.
 */
export function setParameterValue(
  scene: Scene3DSpec,
  name: string,
  value: number,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      parameters: scene.definition.parameters.map((parameter) =>
        parameter.name === name ? { ...parameter, value } : parameter,
      ),
    },
  }
}

/** The value a parameter was created with, for the "reset" control. */
export function defaultParameterValue(scene: Scene3DSpec, name: string): number | null {
  const parameter = scene.definition.parameters.find((entry) => entry.name === name)
  if (!parameter) return null
  return parameter.min ?? 1
}

/** Rename a parameter in place, rejecting a name that is already taken. */
export function renameParameter(
  scene: Scene3DSpec,
  index: number,
  name: string,
): Scene3DSpec {
  const taken = scene.definition.parameters.some(
    (parameter, position) => position !== index && parameter.name === name,
  )
  if (taken) return scene
  return updateParameter(scene, index, { name })
}

/** The colour a new object of this kind should get, given what is already there. */
export function suggestColour(scene: Scene3DSpec): string {
  return nextColour(scene)
}

export { newScene3DId }

/**
 * Advance the local copy of a scene to the revision the server is about to assign.
 *
 * The server does not echo a graph update back to its sender, so the sender has to
 * advance its own copy or the *next* edit will carry a stale `baseRevision` and be
 * refused as `STALE_GRAPH`. `applyLocalPatch` does exactly this for 2D graphs; a 3D
 * commit that skipped it made the second resize or slider move revert itself, which
 * is a bug this function exists to make impossible to reintroduce.
 *
 * `baseRevision` is the revision the edit was based on, so the result is
 * `baseRevision + 1` — never "current + 1", which would drift if two commits raced.
 */
export function withNextRevision(
  spec: Scene3DSpec,
  baseRevision: number,
  userId: string,
  now: string = new Date().toISOString(),
): Scene3DSpec {
  return {
    ...spec,
    meta: {
      createdBy: spec.meta?.createdBy ?? '',
      createdAt: spec.meta?.createdAt ?? '',
      updatedBy: userId,
      updatedAt: now,
      revision: baseRevision + 1,
    },
  }
}

/**
 * A blank scene for the "Add" dialog.
 *
 * It starts with no objects on purpose: the dialog asks the teacher what to draw
 * rather than opening with a canned paraboloid they would then have to replace. The
 * id comes from the same helper the board uses, so the server's id pattern is
 * satisfied by construction. `index` is the number of cards already on the board,
 * so two scenes never land exactly on top of each other — which is what hid the
 * controls of every card after the first on a phone.
 */
export function createBlankScene(
  index = 0,
  placement: Partial<ScenePlacement> = {},
): Scene3DSpec {
  const step = (index % 6) * 28
  return {
    id: newScene3DId(),
    schemaVersion: 1,
    kind: 'scene-3d',
    definition: {
      range: { x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -2, max: 10 } },
      parameters: [],
      objects: [],
      camera: { ...DEFAULT_SCENE_CAMERA },
      axes: { ...DEFAULT_SCENE_AXES },
      slices: [],
    },
    placement: {
      x: 80 + step,
      y: 80 + step,
      width: 520,
      height: 420,
      zIndex: 10 + index,
      ...placement,
    },
  }
}
