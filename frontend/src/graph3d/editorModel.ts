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
import { GRAPH3D_LIMITS, OBJECT_VARIABLES, type Object3DKind } from './limits.ts'
import { newScene3DId, type Scene3DSpec, type SceneInterval, type SceneObject } from './spec.ts'

export const OBJECT_KINDS: readonly Object3DKind[] = ['surface', 'curve', 'point', 'plane']

/** A short human name for a kind, used in buttons and labels. */
export const KIND_LABEL: Record<Object3DKind, string> = {
  surface: 'Surface',
  curve: 'Curve',
  point: 'Point',
  plane: 'Plane',
}

/** What each kind is written as, shown as the field's hint. */
export const KIND_HINT: Record<Object3DKind, string> = {
  surface: 'z = f(x, y)',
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
export function createObject(kind: Object3DKind, index: number): SceneObject {
  const id = `obj_${kind}_${index}_${Math.random().toString(36).slice(2, 8)}`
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

/**
 * Named starting points for a new object.
 *
 * The defaults are already valid, but "x^2 + y^2" does not tell a newcomer what
 * a surface can *be*. Each template is an ordinary object built by the same
 * `createObject` path, so nothing here is a second way to make geometry.
 */
export interface SceneTemplate {
  id: string
  label: string
  kind: Object3DKind
  /** What the example is, in one line. */
  note: string
  build: (index: number) => SceneObject
}

export const SCENE_TEMPLATES: readonly SceneTemplate[] = [
  {
    id: 'paraboloid',
    label: 'Paraboloid',
    kind: 'surface',
    note: 'z = x² + y², a bowl',
    build: (index) => createObject('surface', index),
  },
  {
    id: 'wave',
    label: 'Wave surface',
    kind: 'surface',
    note: 'z = sin x · cos y',
    build: (index) => ({
      ...(createObject('surface', index) as Extract<SceneObject, { kind: 'surface' }>),
      expression: 'sin(x)*cos(y)',
      domain: { x: { min: -6.283, max: 6.283 }, y: { min: -6.283, max: 6.283 } },
    }),
  },
  {
    id: 'saddle',
    label: 'Saddle',
    kind: 'surface',
    note: 'z = x² − y²',
    build: (index) => ({
      ...(createObject('surface', index) as Extract<SceneObject, { kind: 'surface' }>),
      expression: 'x^2 - y^2',
    }),
  },
  {
    id: 'helix',
    label: 'Helix',
    kind: 'curve',
    note: '(cos t, sin t, t/2)',
    build: (index) => createObject('curve', index),
  },
  {
    id: 'plane',
    label: 'Plane',
    kind: 'plane',
    note: '2x − 3y + z = 1',
    build: (index) => createObject('plane', index),
  },
  {
    id: 'point',
    label: 'Point',
    kind: 'point',
    note: 'A single marked place',
    build: (index) => createObject('point', index),
  },
]

/** Add a template's object to the scene. */
export function addTemplateObject(scene: Scene3DSpec, template: SceneTemplate): Scene3DSpec {
  const index = scene.definition.objects.length
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: [...scene.definition.objects, template.build(index)],
    },
  }
}

export function addObject(scene: Scene3DSpec, kind: Object3DKind): Scene3DSpec {  const index = scene.definition.objects.length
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
        if (object.kind === 'surface' && field === 'expression') {
          return { ...object, expression: value }
        }
        if (object.kind === 'plane' && field === 'expression') {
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
  axis: 'x' | 'y',
  interval: SceneInterval,
): Scene3DSpec {
  return {
    ...scene,
    definition: {
      ...scene.definition,
      objects: scene.definition.objects.map((object) => {
        if (object.id !== objectId) return object
        if (object.kind !== 'surface' && object.kind !== 'plane') return object
        return { ...object, domain: { ...object.domain, [axis]: interval } }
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

export function setAxes(scene: Scene3DSpec, patch: Partial<Scene3DSpec['definition']['axes']>): Scene3DSpec {
  return {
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
