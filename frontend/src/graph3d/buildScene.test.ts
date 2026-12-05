import { describe, expect, it } from 'vitest'
import { buildScene } from './buildScene.ts'
import { EvaluationBudget } from './evaluate.ts'
import type { SceneDefinition, SceneObject } from './spec.ts'

/**
 * The scene builder: a stored definition plus parameters in, geometry out.
 *
 * This is the layer that runs on every expression edit and every slider frame, so
 * the tests are as much about *not* doing work as about the numbers: an invisible
 * object is skipped, an unparseable one is omitted without taking the others down,
 * and the resolution scale is honoured so an interactive drag can ask for less.
 */

function definition(objects: SceneObject[], overrides: Partial<SceneDefinition> = {}): SceneDefinition {
  return {
    range: { x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -2, max: 6 } },
    parameters: [],
    objects,
    camera: {
      position: [8, -8, 6],
      target: [0, 0, 0],
      up: [0, 0, 1],
      projection: 'perspective',
      fov: 45,
    },
    axes: { show: true, grid: true, labels: true, ticks: true },
    ...overrides,
  }
}

const style = { color: '#2563eb', opacity: 1, wireframe: false }

function surface(overrides: Partial<SceneObject> = {}): SceneObject {
  return {
    id: 'obj_s1',
    kind: 'surface',
    expression: 'x^2 + y^2',
    domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
    resolution: 32,
    visible: true,
    style,
    ...overrides,
  } as SceneObject
}

describe('surfaces', () => {
  it('produces a mesh with indices', () => {
    const { scene, stats } = buildScene(definition([surface()]))
    expect(scene.objects).toHaveLength(1)
    const mesh = scene.objects[0]
    expect(mesh.kind).toBe('surface')
    if (mesh.kind !== 'surface') return
    expect(mesh.positions.length).toBe(32 * 32 * 3)
    // 31 x 31 cells, two triangles each.
    expect(mesh.indices.length).toBe(31 * 31 * 6)
    expect(stats.triangles).toBe(2 * 31 * 31)
  })

  it('leaves a hole where the expression is undefined', () => {
    const { scene } = buildScene(definition([surface({ expression: 'sqrt(x)' })]))
    const mesh = scene.objects[0]
    if (mesh.kind !== 'surface') throw new Error('expected a surface')
    // The full grid is 961 cells; a half-plane of undefined corners removes some.
    expect(mesh.indices.length).toBeLessThan(31 * 31 * 6)
  })

  it('honours the resolution scale for an interactive drag', () => {
    const { scene } = buildScene(definition([surface({ resolution: 64 })]), { resolutionScale: 0.5 })
    const mesh = scene.objects[0]
    if (mesh.kind !== 'surface') throw new Error('expected a surface')
    expect(mesh.resolution).toBe(32)
  })

  it('updates when a parameter changes', () => {
    const spec = definition([surface({ expression: 'a*x^2 + y^2' })], {
      parameters: [{ name: 'a', value: 1 }],
    })
    const low = buildScene(spec)
    const high = buildScene(spec, { parameters: { a: 4 } })

    const peakOf = (built: ReturnType<typeof buildScene>): number => {
      const mesh = built.scene.objects[0]
      if (mesh.kind !== 'surface') throw new Error('expected a surface')
      let peak = -Infinity
      for (let index = 2; index < mesh.positions.length; index += 3) {
        peak = Math.max(peak, mesh.positions[index])
      }
      return peak
    }

    expect(peakOf(high)).toBeGreaterThan(peakOf(low))
  })

  it('reports an empty surface rather than drawing nothing silently', () => {
    const { scene, stats } = buildScene(definition([surface({ expression: 'sqrt(-1 - x^2 - y^2)' })]))
    expect(scene.objects).toHaveLength(0)
    expect(stats.emptyObjectIds).toEqual(['obj_s1'])
  })
})

describe('curves', () => {
  it('produces one run per contiguous segment', () => {
    const { scene } = buildScene(
      definition([
        {
          id: 'obj_c1',
          kind: 'curve',
          x: '2*cos(t)',
          y: '2*sin(t)',
          z: 't/3',
          tRange: { min: 0, max: 6.28 },
          samples: 64,
          visible: true,
          style,
        },
      ]),
    )
    const curve = scene.objects[0]
    expect(curve.kind).toBe('curve')
    if (curve.kind !== 'curve') return
    expect(curve.runs).toHaveLength(1)
    expect(curve.runs[0].length).toBe(64 * 3)
  })

  it('breaks where the curve is undefined', () => {
    const { scene } = buildScene(
      definition([
        {
          id: 'obj_c1',
          kind: 'curve',
          x: 'cos(t)',
          y: 'sin(t)',
          z: 'sqrt(t - pi)',
          tRange: { min: 0, max: 6.28 },
          samples: 64,
          visible: true,
          style,
        },
      ]),
    )
    const curve = scene.objects[0]
    if (curve.kind !== 'curve') throw new Error('expected a curve')
    expect(curve.runs).toHaveLength(1)
    expect(curve.runs[0].length).toBeLessThan(64 * 3)
  })
})

describe('points and planes', () => {
  it('places a point', () => {
    const { scene } = buildScene(
      definition([
        { id: 'obj_p1', kind: 'point', x: '1', y: '2', z: '3', visible: true, style },
      ]),
    )
    const point = scene.objects[0]
    if (point.kind !== 'point') throw new Error('expected a point')
    expect(point.position).toEqual({ x: 1, y: 2, z: 3 })
  })

  it('omits a point that has no finite coordinate', () => {
    const { scene, stats } = buildScene(
      definition([
        { id: 'obj_p1', kind: 'point', x: 'sqrt(-1)', y: '0', z: '0', visible: true, style },
      ]),
    )
    expect(scene.objects).toHaveLength(0)
    expect(stats.emptyObjectIds).toEqual(['obj_p1'])
  })

  it('gives a plane four corners', () => {
    const { scene } = buildScene(
      definition([
        {
          id: 'obj_pl1',
          kind: 'plane',
          expression: '2x - 3y + 1',
          domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
          visible: true,
          style,
        },
      ]),
    )
    const plane = scene.objects[0]
    if (plane.kind !== 'plane') throw new Error('expected a plane')
    expect(plane.positions).toHaveLength(12)
    expect(plane.indices).toHaveLength(6)
  })
})

describe('robustness', () => {
  it('skips an invisible object without evaluating it', () => {
    const { scene, stats } = buildScene(
      definition([surface({ visible: false }), surface({ id: 'obj_s2', resolution: 16 })]),
    )
    expect(scene.objects.map((object) => object.id)).toEqual(['obj_s2'])
    expect(stats.errors).toEqual([])
  })

  it('omits one unparseable object and keeps the rest', () => {
    const { scene, stats } = buildScene(
      definition([
        surface({ id: 'obj_bad', expression: 'x +' }),
        surface({ id: 'obj_good', resolution: 16 }),
      ]),
    )
    expect(scene.objects.map((object) => object.id)).toEqual(['obj_good'])
    expect(stats.errors).toHaveLength(1)
    expect(stats.errors[0].objectId).toBe('obj_bad')
  })

  it('reports a budget overrun instead of truncating quietly', () => {
    const { stats } = buildScene(definition([surface({ resolution: 192 })]), {
      budget: new EvaluationBudget(50),
    })
    expect(stats.budgetExceeded).toBe(true)
  })

  it('passes the visible range through for the renderer to draw axes on', () => {
    const { scene } = buildScene(definition([surface()]))
    expect(scene.range).toEqual({ x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -2, max: 6 } })
  })
})
