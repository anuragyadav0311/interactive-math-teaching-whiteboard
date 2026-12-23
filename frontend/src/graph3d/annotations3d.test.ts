import { createDefaultScene3D } from './spec.ts'
import { describe, expect, it } from 'vitest'
import {
  LASER_TTL_MS,
  annotationSurfaces,
  annotationViewKey,
  sceneAnnotationPath,
  scenePointerPath,
  describeAnnotation,
  laserVisible,
  paramsDistance,
  paramsFromPoint,
  pointFromParams,
  pruneAnnotations,
  screenStrokePath,
  worldStrokePath,
  type Projector,
  type ScreenAnnotation,
  type WorldAnnotation,
} from './annotations3d.ts'

/**
 * The annotation model, and the claim it has to keep: a screen-space stroke is not
 * attached to a surface, and a world-space stroke is.
 *
 * The two are tested against the *same* camera change, so the difference is measured
 * rather than asserted in a comment.
 */

/**
 * A projector that behaves like a rotating camera: a point's screen position depends
 * on its `y`, so moving the camera changes where every point lands.
 */
function projectorWith(shift: number): Projector {
  return {
    project: ({ x, y, z }) => ({ x: x + y * shift, y: z + y * shift * 0.5, visible: true }),
  }
}

const height = (u: number, v: number) => u * u + v * v

function worldStroke(params: Array<[number, number]>): WorldAnnotation {
  return { kind: 'world', id: 'w1', objectId: 'obj_s1', params, color: '#2563eb', width: 3 }
}

function screenStroke(): ScreenAnnotation {
  return {
    kind: 'screen',
    id: 's1',
    tool: 'pen',
    points: [{ x: 10, y: 10 }, { x: 20, y: 30 }],
    color: '#111827',
    width: 2,
  }
}

describe('a world stroke is attached', () => {
  it('projects through the surface height, not through a stored pixel', () => {
    const path = worldStrokePath(worldStroke([[1, 2]]), height, projectorWith(0))
    // The point is (1, 2, 1^2 + 2^2 = 5), projected with shift 0.
    expect(path).toEqual([{ x: 1, y: 5 }])
  })

  it('moves when the camera moves', () => {
    const stroke = worldStroke([[1, 2], [0, 1]])
    const before = worldStrokePath(stroke, height, projectorWith(0))!
    const after = worldStrokePath(stroke, height, projectorWith(3))!
    expect(after).not.toEqual(before)
  })

  it('moves by exactly as much as the surface point it stores', () => {
    // This is what "attached" means: the stroke and its surface point are the same
    // point, so they cannot drift apart.
    const params: [number, number] = [1.5, -0.5]
    const before = worldStrokePath(worldStroke([params]), height, projectorWith(0))![0]
    const after = worldStrokePath(worldStroke([params]), height, projectorWith(2))![0]
    const pointBefore = projectorWith(0).project(pointFromParams(params, height(...params)))
    const pointAfter = projectorWith(2).project(pointFromParams(params, height(...params)))
    expect(after.x - before.x).toBeCloseTo(pointAfter.x - pointBefore.x, 12)
    expect(after.y - before.y).toBeCloseTo(pointAfter.y - pointBefore.y, 12)
  })

  it('refuses to draw across a hole', () => {
    // A stroke that passes over a point where the surface is undefined is not drawn
    // at all: half a mark across a gap would be a false claim.
    const broken = (u: number, v: number) => (u > 0 ? Number.NaN : u + v)
    expect(worldStrokePath(worldStroke([[-1, 0], [1, 0]]), broken, projectorWith(0))).toBeNull()
  })

  it('refuses to draw what the camera cannot see', () => {
    const behind: Projector = { project: () => ({ x: 0, y: 0, visible: false }) }
    expect(worldStrokePath(worldStroke([[0, 0]]), height, behind)).toBeNull()
  })
})

describe('a screen stroke is not attached', () => {
  it('is its stored pixels, unchanged', () => {
    const stroke = screenStroke()
    expect(screenStrokePath(stroke)).toEqual(stroke.points)
  })

  it('does not move when the camera does', () => {
    // The same camera change that moved the world stroke leaves this one identical.
    const stroke = screenStroke()
    const before = screenStrokePath(stroke)
    const after = screenStrokePath(stroke)
    expect(after).toEqual(before)

    const worldBefore = worldStrokePath(worldStroke([[1, 2]]), height, projectorWith(0))!
    const worldAfter = worldStrokePath(worldStroke([[1, 2]]), height, projectorWith(3))!
    expect(worldAfter).not.toEqual(worldBefore)
  })

  it('cannot be converted into a world stroke', () => {
    // There is deliberately no function that does this: a screen stroke has no
    // surface point, and inventing one at draw time is the false claim the model
    // exists to prevent. The type system is the guarantee.
    const stroke = screenStroke()
    expect('objectId' in stroke).toBe(false)
    expect('params' in stroke).toBe(false)
  })
})

describe('laser', () => {
  it('is visible until its time is up', () => {
    const laser = { kind: 'laser' as const, id: 'l1', points: [{ x: 0, y: 0 }], bornAt: 1_000 }
    expect(laserVisible(laser, 1_000 + LASER_TTL_MS - 1)).toBe(true)
    expect(laserVisible(laser, 1_000 + LASER_TTL_MS)).toBe(false)
  })

  it('is never persisted by the pruning rule', () => {
    const laser = { kind: 'laser' as const, id: 'l1', points: [], bornAt: 0 }
    expect(pruneAnnotations([laser], new Set(), LASER_TTL_MS + 1)).toHaveLength(0)
  })
})

describe('pruning', () => {
  it('drops a world stroke whose surface was deleted', () => {
    const kept = pruneAnnotations([worldStroke([[0, 0]])], new Set(['obj_other']), 0)
    expect(kept).toHaveLength(0)
  })

  it('keeps a world stroke whose surface is still there', () => {
    const kept = pruneAnnotations([worldStroke([[0, 0]])], new Set(['obj_s1']), 0)
    expect(kept).toHaveLength(1)
  })

  it('keeps screen strokes regardless of the scene', () => {
    expect(pruneAnnotations([screenStroke()], new Set(), 0)).toHaveLength(1)
  })
})

describe('parameter round trip', () => {
  it('survives a hit to parameters and back', () => {
    const hit = { x: 1.25, y: -0.5 }
    const params = paramsFromPoint(hit)
    const point = pointFromParams(params, height(...params))
    expect(paramsDistance(paramsFromPoint(point), params)).toBe(0)
    expect(point.z).toBeCloseTo(height(hit.x, hit.y), 12)
  })
})

describe('descriptions', () => {
  it('distinguishes the three kinds for a screen reader', () => {
    expect(describeAnnotation({ kind: 'laser', id: 'l', points: [], bornAt: 0 })).toMatch(/laser/i)
    expect(describeAnnotation(screenStroke())).toMatch(/view/i)
    expect(describeAnnotation(worldStroke([[0, 0]]))).toMatch(/attached/i)
  })
})

describe('versioned scene annotation projection', () => {
  it('refuses a connection across an off-centre pole, even with finite sampled endpoints', () => {
    const { definition } = createDefaultScene3D()
    const object = definition.objects[0]
    if (object.kind !== 'surface') throw new Error('expected a surface')
    object.expression = '1/(x-0.37)'
    const result = annotationSurfaces(definition).get(object.id)!
    expect(result.connected([0.6, 0], [0.8, 0])).toBe(true)
    expect(result.connected([0, 0], [1, 0])).toBe(false)
  })

  it('scales view marks with their viewport independently of projection', () => {
    const scene = createDefaultScene3D()
    const mark = { id: 'mark', graphId: scene.id, schemaVersion: 2 as const,
      coordinateSpace: 'scene-screen' as const, color: '#ef233c', width: 3, kind: 'pen' as const,
      points: [[0.25, 0.4], [0.75, 0.5]] as [number, number][] }
    const viewport = { width: 200, height: 100, project: () => { throw new Error('view mark should not project') } }
    expect(sceneAnnotationPath(mark, viewport, new Map())).toEqual([{ x: 50, y: 40 }, { x: 150, y: 50 }])
    expect(sceneAnnotationPath(mark, { ...viewport, width: 400 }, new Map())?.[0]?.x).toBe(100)
    // A new mark at x=50 in a 200x100 authored frame hits x=150, not x=100,
    // in a 400x100 viewport viewing the same camera and world point.
    expect(sceneAnnotationPath({ ...mark, sourceAspect: 2 }, { ...viewport, width: 400 }, new Map())?.[0]?.x).toBe(150)
    const camera = scene.definition.camera
    const pointer = { sceneId: scene.id, viewKey: annotationViewKey(camera, 2), kind: 'laser' as const,
      points: mark.points, color: mark.color }
    expect(scenePointerPath(pointer, annotationViewKey(camera, 1), 100, 100))
      .toEqual([{ x: 0, y: 40 }, { x: 100, y: 50 }])
    expect(scenePointerPath(pointer, annotationViewKey({ ...camera, projection: 'orthographic' }, 1), 100, 100)).toBeNull()
    expect(annotationViewKey(scene.definition.camera, 2)).not.toBe(annotationViewKey({
      ...scene.definition.camera, projection: 'orthographic',
    }, 2))
  })
})
