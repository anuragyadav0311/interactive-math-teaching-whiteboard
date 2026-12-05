/**
 * A stored scene plus its parameters, turned into geometry a renderer can draw.
 *
 * This is the only place that connects the *contract* to the *sampler*. It runs on
 * every change — an expression edit, a parameter drag, a range change — because the
 * alternative (caching triangles in the spec) is how a stored scene drifts from what
 * is drawn.
 *
 * It is deliberately not a React component and not a renderer: given a scene and a
 * set of parameter values it returns arrays, which is what makes it testable in
 * Node with no canvas.
 */

import type { EvaluationBudget } from './evaluate.ts'
import {
  EvaluationBudget as Budget,
  checkSceneBudget,
  compileExpression,
  evaluatePoint,
  planeGeometry,
  sampleCurve,
  sampleSurface,
} from './evaluate.ts'
import type { Object3DKind } from './limits.ts'
import { sliceSurface, type SliceCurve } from './crossSection.ts'
import type { RenderCurve, RenderObject, RenderScene, SceneStats } from './renderTypes.ts'
import type { SceneDefinition, SceneObject } from './spec.ts'

export interface BuildOptions {
  /**
   * Parameter values to use, overriding the stored defaults. A slider drag passes
   * these so the scene updates without a spec write per frame.
   */
  parameters?: Record<string, number>
  /**
   * Multiplies every surface resolution. Interactive LOD: while a slider is being
   * dragged the card can ask for half the grid, then the full grid on release.
   */
  resolutionScale?: number
  budget?: EvaluationBudget
}

export interface BuiltScene {
  scene: RenderScene
  stats: SceneStats
  /**
   * The slice curves, in the form a 2D plot wants.
   *
   * Returned separately from the render scene because the two consumers need
   * different things: the renderer wants polylines in space, and the side panel
   * wants the two coordinates the plane keeps.
   */
  slices: SliceCurve[]
}

function parameterBindings(
  definition: SceneDefinition,
  overrides: Record<string, number> | undefined,
): Array<{ name: string; value: number }> {
  return definition.parameters.map((parameter) => ({
    name: parameter.name,
    value: overrides?.[parameter.name] ?? parameter.value,
  }))
}

function expressionsFor(object: SceneObject): Array<[string, string]> {
  switch (object.kind) {
    case 'surface':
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
 * Build every object of a scene.
 *
 * A compile failure omits that object and records the reason rather than throwing:
 * a scene that has just been edited may briefly hold an unparseable expression, and
 * losing the other three surfaces because of it would be worse than showing them.
 * The server refuses such a scene on save, so this is a transient state only.
 */
export function buildScene(definition: SceneDefinition, options: BuildOptions = {}): BuiltScene {
  const bindings = parameterBindings(definition, options.parameters)
  const parameterNames = bindings.map((binding) => binding.name)
  const budget = options.budget ?? new Budget()
  const scale = Math.max(0.1, Math.min(1, options.resolutionScale ?? 1))
  const zSpan = Math.max(1e-6, definition.range.z.max - definition.range.z.min)

  const objects: RenderObject[] = []
  const errors: SceneStats['errors'] = []
  const emptyObjectIds: string[] = []
  let budgetExceeded = false
  const geometryForBudget: Array<{ vertices: number; triangles: number }> = []

  for (const object of definition.objects) {
    if (!object.visible) continue

    const compiled = new Map<string, ReturnType<typeof compileExpression>>()
    let failed = false
    for (const [field, expression] of expressionsFor(object)) {
      try {
        compiled.set(
          field,
          compileExpression(expression, object.kind as Object3DKind, parameterNames),
        )
      } catch (error) {
        failed = true
        errors.push({
          objectId: object.id,
          message: error instanceof Error ? error.message : 'Invalid expression.',
        })
      }
    }
    if (failed) continue

    if (object.kind === 'surface') {
      const resolution = Math.max(2, Math.round(object.resolution * scale))
      const geometry = sampleSurface(compiled.get('expression')!.ast, {
        x: object.domain.x,
        y: object.domain.y,
        resolution,
        // The visible z span drives both the magnitude cut and the pole rule, so a
        // surface is clipped to what can actually be seen rather than to a constant.
        zSpan,
        parameters: bindings,
        budget,
      })
      if (geometry.budgetExceeded) budgetExceeded = true
      if (geometry.triangles === 0) {
        emptyObjectIds.push(object.id)
        continue
      }
      objects.push({
        kind: 'surface',
        id: object.id,
        positions: geometry.positions,
        indices: geometry.indices,
        style: object.style,
        resolution: geometry.resolution,
      })
      geometryForBudget.push({
        vertices: geometry.gridVertices,
        triangles: geometry.triangles,
      })
    } else if (object.kind === 'curve') {
      const components = [
        compiled.get('x')!.ast,
        compiled.get('y')!.ast,
        compiled.get('z')!.ast,
      ] as const
      const geometry = sampleCurve(components, {
        t: object.tRange,
        samples: Math.max(2, Math.round(object.samples * scale)),
        parameters: bindings,
        budget,
      })
      if (geometry.budgetExceeded) budgetExceeded = true
      if (geometry.points === 0) {
        emptyObjectIds.push(object.id)
        continue
      }
      const curve: RenderCurve = {
        kind: 'curve',
        id: object.id,
        runs: geometry.runs,
        style: object.style,
      }
      objects.push(curve)
      geometryForBudget.push({ vertices: geometry.points, triangles: 0 })
    } else if (object.kind === 'point') {
      const components = [
        compiled.get('x')!.ast,
        compiled.get('y')!.ast,
        compiled.get('z')!.ast,
      ] as const
      const result = evaluatePoint(components, bindings)
      if (!result.point) {
        emptyObjectIds.push(object.id)
        continue
      }
      objects.push({ kind: 'point', id: object.id, position: result.point, style: object.style })
      geometryForBudget.push({ vertices: 1, triangles: 0 })
    } else {
      const geometry = planeGeometry(compiled.get('expression')!.ast, object.domain, bindings)
      if (!geometry) {
        emptyObjectIds.push(object.id)
        continue
      }
      objects.push({
        kind: 'plane',
        id: object.id,
        positions: geometry.positions,
        indices: geometry.indices,
        style: object.style,
      })
      geometryForBudget.push({ vertices: 4, triangles: 2 })
    }
  }

  // --- slice planes ------------------------------------------------------
  //
  // A slice is computed per surface, because two surfaces in one scene can have
  // different domains and the same plane cuts them differently.
  const slices: SliceCurve[] = []
  for (const slice of definition.slices ?? []) {
    if (!slice.visible) continue
    for (const object of definition.objects) {
      if (object.kind !== 'surface' || !object.visible) continue
      let ast
      try {
        ast = compileExpression(object.expression, 'surface', parameterNames).ast
      } catch {
        continue
      }
      const curve = sliceSurface(ast, object.id, slice.axis, {
        domain: object.domain,
        value: slice.value,
        // A level set is marched on a grid, so it is bounded by the surface's own
        // resolution; an exact slice is one evaluation per sample.
        resolution: slice.axis === 'z' ? object.resolution : Math.max(64, object.resolution * 2),
        parameters: bindings,
      })
      slices.push(curve)
      if (curve.runs.length > 0) {
        objects.push({
          kind: 'curve',
          id: `slice:${object.id}:${slice.id}`,
          runs: curve.runs,
          style: { color: slice.color, opacity: 1, wireframe: false },
        })
      }
    }
  }

  const totals = checkSceneBudget(geometryForBudget)

  return {
    scene: {
      objects,
      range: definition.range,
      axes: definition.axes,
    },
    slices,
    stats: {
      vertices: totals.vertices,
      triangles: totals.triangles,
      emptyObjectIds,
      budgetExceeded,
      errors,
    },
  }
}
