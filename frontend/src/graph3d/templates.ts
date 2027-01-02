/**
 * The starting points offered by the 3D editor (M8.U3).
 *
 * A first-time user should not have to know what a "height field over a
 * rectangular domain" is to draw a bowl. Each template builds a complete,
 * already-valid object: the editor adds it to the scene and opens the normal
 * form on it, so a template is a shortcut through the same path as typing,
 * not a separate document type.
 */

import type { Object3DKind } from './limits.ts'
import { createObject } from './editorModel.ts'
import type { SceneObject } from './spec.ts'

export interface ObjectKindCard {
  kind: Object3DKind
  label: string
  /** What the equations look like, in the form the input accepts. */
  formula: string
  description: string
}

/** Object kinds in the order the picker shows them. */
export const OBJECT_KIND_CARDS: readonly ObjectKindCard[] = [
  {
    kind: 'surface',
    label: 'Surface',
    formula: 'z = f(x, y)',
    description: 'A shape whose height is a formula, like a bowl or a wave.',
  },
  {
    kind: 'implicit-surface',
    label: 'Implicit surface',
    formula: 'x^2 + y^2 + z^2 = 1',
    description: 'An equation in x, y and z, such as a sphere.',
  },
  {
    kind: 'curve',
    label: 'Parametric curve',
    formula: 'x(t), y(t), z(t)',
    description: 'A path through space traced as t runs along the curve.',
  },
  {
    kind: 'point',
    label: 'Point',
    formula: '(x, y, z)',
    description: 'One coordinate in space — useful for labelling a result.',
  },
  {
    kind: 'plane',
    label: 'Plane',
    formula: 'z = ax + by + c',
    description: 'A flat, tilted surface — the reference a solid can sit above.',
  },
]

export interface SceneTemplate {
  id: string
  label: string
  description: string
  kind: Object3DKind
  build: (index: number) => SceneObject
}

/**
 * Named examples. The expressions are ordinary editable defaults, not presets:
 * after adding one, every field is the teacher's to change.
 */
export const SCENE_TEMPLATES: readonly SceneTemplate[] = [
  {
    id: 'paraboloid',
    label: 'Paraboloid',
    description: 'z = x² + y²',
    kind: 'surface',
    build: (index) => ({ ...createObject('surface', index), label: 'Paraboloid' }),
  },
  {
    id: 'sphere',
    label: 'Sphere',
    description: 'x² + y² + z² = 1',
    kind: 'implicit-surface',
    build: (index) => ({ ...createObject('implicit-surface', index), label: 'Sphere' }),
  },
  {
    id: 'wave',
    label: 'Wave surface',
    description: 'z = sin(2x) · cos(2y)',
    kind: 'surface',
    build: (index) => ({
      ...createObject('surface', index),
      expression: 'sin(2x) * cos(2y)',
      domain: { x: { min: -3, max: 3 }, y: { min: -3, max: 3 } },
      label: 'Wave',
    }),
  },
  {
    id: 'helix',
    label: 'Helix',
    description: 'x = 2cos t, y = 2sin t, z = t/2',
    kind: 'curve',
    build: (index) => ({ ...createObject('curve', index), label: 'Helix' }),
  },
  {
    id: 'plane',
    label: 'Plane',
    description: 'z = 2x − 3y + 1',
    kind: 'plane',
    build: (index) => ({ ...createObject('plane', index), label: 'Plane' }),
  },
]

export function findTemplate(id: string): SceneTemplate | undefined {
  return SCENE_TEMPLATES.find((template) => template.id === id)
}
