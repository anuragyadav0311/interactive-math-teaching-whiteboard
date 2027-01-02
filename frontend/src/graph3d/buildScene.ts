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

import { evaluateIn } from '../graph/expr.ts'
import type { EvaluationBudget, GeometryIssue } from './evaluate.ts'
import {
  EvaluationBudget as Budget,
  compileExpression,
  evaluatePoint,
  isRenderCoordinate,
  planeGeometry,
  sampleCurve,
  sampleSurface,
} from './evaluate.ts'
import { isAffinePlane } from './validationMath.ts'
import { sampleImplicitMesh } from './implicitMesh.ts'
import { GRAPH3D_LIMITS, type Object3DKind } from './limits.ts'
import { autoRange } from './autoRange.ts'
import type { ViewWindow } from './camera.ts'
import { sliceSurface, type SliceCurve } from './crossSection.ts'
import { buildConstructionGeometry, type ConstructionReadout } from './constructionGeometry.ts'
import type { RenderCurve, RenderObject, RenderScene, SceneStats } from './renderTypes.ts'
import type { SceneDefinition, SceneInterval, SceneObject } from './spec.ts'

type SceneInterval2D = { x: SceneInterval; y: SceneInterval }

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
  /**
   * The slice a reader has selected in the side panel. Every other slice is dimmed
   * so the highlighted one reads as "this is the section I asked for" (M8.U5.2).
   */
  emphasisSliceId?: string
  /**
   * The camera's coverage of the sampling plane (`visibleWindow`). Used only in
   * `explore` range mode: surfaces are resampled over the intersection of this
   * window with their declared domain, so the render follows the camera. Absent —
   * or a scene in `auto`/`fixed` mode — changes nothing.
   */
  window?: ViewWindow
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
  /**
   * One honest sentence per mathematical construction: what was integrated, to
   * what tolerance, and whether anything was refused or left incomplete.
   */
  constructionReadouts: ConstructionReadout[]
  implicitNotices: string[]
  /** Evaluate one field at approximate x/y coordinates from a mesh hit. */
  heightAt: (objectId: string, x: number, y: number) => number | null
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
 * Build every object of a scene.
 *
 * A compile failure omits that object and records the reason rather than throwing:
 * a scene that has just been edited may briefly hold an unparseable expression, and
 * losing the other three surfaces because of it would be worse than showing them.
 * The server refuses such a scene on save, so this is a transient state only.
 */
export function buildScene(definition: SceneDefinition, options: BuildOptions = {}): BuiltScene {
  const bindings = parameterBindings(definition, options.parameters)
  const parametersByName = Object.fromEntries(bindings.map(({ name, value }) => [name, value]))
  const parameterNames = bindings.map((binding) => binding.name)
  const budget = options.budget ?? new Budget()
  const scale = Math.max(0.1, Math.min(1, options.resolutionScale ?? 1))
  // Explore mode (M8.U2): when a camera window is given, surfaces sample the
  // intersection of that window with their declared domain. The declared domain is
  // still the outer boundary — explore never draws outside what the teacher
  // declared, it only narrows what is *resolved* to what the camera can see.
  const explore = options.window
  const clippedDomain = (domain: SceneInterval2D): SceneInterval2D | null => {
    if (!explore) return domain
    const x = { min: Math.max(domain.x.min, explore.x.min), max: Math.min(domain.x.max, explore.x.max) }
    const y = { min: Math.max(domain.y.min, explore.y.min), max: Math.min(domain.y.max, explore.y.max) }
    return x.min < x.max && y.min < y.max ? { x, y } : null
  }

  const objects: RenderObject[] = []
  const errors: SceneStats['errors'] = []
  const emptyObjectIds: string[] = []
  const implicitNotices: string[] = []
  let budgetExceeded = false
  const issues = new Set<GeometryIssue>()
  const fields = new Map<string, ReturnType<typeof compileExpression>['ast']>()
  let vertices = 0
  let triangles = 0
  const roomForGeometry = () => ({
    maxVertices: GRAPH3D_LIMITS.maxTotalVertices - vertices,
    maxTriangles: GRAPH3D_LIMITS.maxTotalTriangles - triangles,
  })
  const record = (count: number, faces = 0) => {
    vertices += count
    triangles += faces
  }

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
      const ast = compiled.get('expression')!.ast
      fields.set(object.id, ast)
      const domain = clippedDomain(object.domain)
      if (!domain) {
        emptyObjectIds.push(object.id)
        continue
      }
      const geometry = sampleSurface(ast, {
        ...roomForGeometry(),
        x: domain.x,
        y: domain.y,
        resolution,
        parameters: bindings,
        budget,
      })
      if (geometry.budgetExceeded) budgetExceeded = true
      for (const issue of geometry.issues) issues.add(issue)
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
      record(geometry.positions.length / 3, geometry.triangles)
    } else if (object.kind === 'implicit-surface') {
      const resolution = Math.max(GRAPH3D_LIMITS.minImplicitResolution, Math.round(object.resolution * scale))
      const mesh = sampleImplicitMesh(compiled.get('expression')!.ast, {
        ...roomForGeometry(), domain: object.domain, resolution, bindings: parametersByName, budget,
      })
      budgetExceeded ||= mesh.budgetExceeded
      const name = object.label || 'Implicit surface'
      if (mesh.budgetExceeded) implicitNotices.push(`${name}: the mesh reached the rendering limit.`)
      if (mesh.touchesBoundary) implicitNotices.push(`${name}: the surface reaches the sampling bounds.`)
      if (mesh.skippedCells) implicitNotices.push(`${name}: some regions were undefined or too fine to sample.`)
      if (!mesh.indices.length) {
        emptyObjectIds.push(object.id)
        if (!mesh.budgetExceeded) implicitNotices.push(`${name}: no surface was resolved within these bounds.`)
        continue
      }
      objects.push({ kind: object.kind, id: object.id, positions: mesh.positions, indices: mesh.indices, style: object.style, resolution })
      record(mesh.positions.length / 3, mesh.indices.length / 3)
    } else if (object.kind === 'curve') {
      const components = [
        compiled.get('x')!.ast,
        compiled.get('y')!.ast,
        compiled.get('z')!.ast,
      ] as const
      const geometry = sampleCurve(components, {
        ...roomForGeometry(),
        t: object.tRange,
        samples: Math.max(2, Math.round(object.samples * scale)),
        parameters: bindings,
        budget,
      })
      if (geometry.budgetExceeded) budgetExceeded = true
      for (const issue of geometry.issues) issues.add(issue)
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
      record(geometry.points)
    } else if (object.kind === 'point') {
      const components = [
        compiled.get('x')!.ast,
        compiled.get('y')!.ast,
        compiled.get('z')!.ast,
      ] as const
      if (roomForGeometry().maxVertices < 1 || !budget.spend(3)) {
        budgetExceeded = true
        continue
      }
      const result = evaluatePoint(components, bindings)
      if (result.reason === 'out-of-range') issues.add('numeric-range')
      if (!result.point) {
        emptyObjectIds.push(object.id)
        continue
      }
      objects.push({ kind: 'point', id: object.id, position: result.point, style: object.style })
      record(1)
    } else {
      const ast = compiled.get('expression')!.ast
      if (!isAffinePlane(ast)) {
        errors.push({ objectId: object.id, message: 'Convert this nonlinear plane to a surface to draw it.' })
        continue
      }
      const available = roomForGeometry()
      if (available.maxVertices < 4 || available.maxTriangles < 2) {
        budgetExceeded = true
        continue
      }
      const geometry = planeGeometry(ast, object.domain, bindings, budget)
      if (!geometry && !budget.exceeded) issues.add('numeric-range')
      if (!geometry) {
        emptyObjectIds.push(object.id)
        continue
      }
      fields.set(object.id, ast)
      objects.push({
        kind: 'plane',
        id: object.id,
        positions: geometry.positions,
        indices: geometry.indices,
        style: object.style,
      })
      record(4, 2)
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
      const ast = fields.get(object.id)
      if (!ast) continue
      const sliceDomain = clippedDomain(object.domain)
      if (!sliceDomain) continue
      const curve = sliceSurface(ast, object.id, slice.axis, {
        ...roomForGeometry(),
        budget,
        domain: sliceDomain,
        value: slice.value,
        // A level set is marched on a grid, so it is bounded by the surface's own
        // resolution; an exact slice is one evaluation per sample.
        resolution: slice.axis === 'z' ? Math.max(8, Math.round(object.resolution * scale)) : Math.max(32, Math.round(object.resolution * scale * 2)),
        parameters: bindings,
      })
      slices.push({ ...curve, sliceId: slice.id })
      budgetExceeded ||= curve.budgetExceeded
      for (const issue of curve.issues) issues.add(issue)
      record(curve.runs.reduce((count, run) => count + run.length / 3, 0))
      if (curve.runs.length > 0) {
        const emphasized = options.emphasisSliceId === slice.id
        objects.push({
          kind: 'curve',
          id: `slice:${object.id}:${slice.id}`,
          runs: curve.runs,
          style: {
            color: slice.color,
            opacity: emphasized ? 1 : options.emphasisSliceId ? 0.35 : 1,
            wireframe: false,
          },
        })
      }
    }
  }

  // --- mathematical constructions ----------------------------------------
  //
  // Constructions add both geometry and readouts; their work comes out of the same
  // budget, so a scene full of volumes still renders bounded.
  const construction = buildConstructionGeometry(definition, {
    definition,
    bindings: parametersByName,
    parameterNames,
    budget,
    scale,
    roomForGeometry,
    record,
  })
  objects.push(...construction.objects)
  budgetExceeded ||= construction.budgetExceeded

  // `auto` derives the visible box from what was actually drawn (see autoRange.ts);
  // every other mode shows the declared range. `heightAt` must agree with whichever
  // box is on screen, or an inspection could report a height that is not visible.
  const viewRange = definition.rangeMode === 'auto'
    ? autoRange(definition, objects)
    : definition.range

  return {
    scene: {
      objects,
      range: viewRange,
      axes: definition.axes,
    },
    slices,
    constructionReadouts: construction.readouts,
    implicitNotices,
    heightAt: (objectId, x, y) => {
      const field = fields.get(objectId)
      if (!field) return null
      const height = evaluateIn(field, { x, y }, parametersByName)
      return isRenderCoordinate(height) && height >= viewRange.z.min && height <= viewRange.z.max
        ? height : null
    },
    stats: {
      vertices,
      triangles,
      evaluations: budget.used,
      inspections: budget.inspected,
      issues: [...issues],
      emptyObjectIds,
      budgetExceeded: budgetExceeded || budget.exceeded,
      errors,
    },
  }
}
