import { describe, expect, it } from 'vitest'
import {
  addObject,
  addParameter,
  createObject,
  removeObject,
  removeParameter,
  renameParameter,
  setAxes,
  setCurveInterval,
  setObjectExpression,
  setObjectStyle,
  setParameterValue,
  setRange,
  setSampling,
  setSurfaceDomain,
  updateObject,
  addSlice,
  removeSlice,
  setSliceValue,
  updateParameter,
  withNextRevision,
  createBlankScene,
} from './editorModel.ts'
import { GRAPH3D_LIMITS } from './limits.ts'
import { createDefaultScene3D, validateScene, type Scene3DSpec } from './spec.ts'

/**
 * Editing operations, and the property the brief asks for in §3: *"changing a
 * parameter must update the graph without recreating its identity."*
 *
 * That is not something a component can promise, so it is asserted here on the
 * functions: the id survives, the server-authored `meta` survives, and the objects
 * survive. A component that rebuilt the spec on every keystroke would reset the
 * revision and make the card a different object to everyone else in the room.
 */

function scene(): Scene3DSpec {
  const base = createDefaultScene3D()
  return {
    ...base,
    meta: { createdBy: 'user-1', createdAt: '2026-12-05T00:00:00Z', revision: 7 },
  }
}

function surfaceId(spec: Scene3DSpec): string {
  const object = spec.definition.objects[0]
  if (object.kind !== 'surface') throw new Error('expected a surface')
  return object.id
}

describe('identity', () => {
  it('a parameter change keeps the id, the meta and the objects', () => {
    const before = scene()
    const after = setParameterValue(before, 'a', 3)
    expect(after.id).toBe(before.id)
    expect(after.meta).toEqual(before.meta)
    expect(after.definition.objects).toEqual(before.definition.objects)
  })

  it('an expression change keeps the id and the meta', () => {
    const before = scene()
    const after = setObjectExpression(before, surfaceId(before), 'expression', 'sin(x)*cos(y)')
    expect(after.id).toBe(before.id)
    expect(after.meta).toEqual(before.meta)
  })

  it.each([
    ['surface', 'x^2 + y^2'],
    ['plane', '2*x - y + 1'],
  ] as const)('stores the right-hand expression when entering a %s equation', (kind, expression) => {
    const before = scene()
    const object = createObject(kind, 0)
    before.definition.objects = [object]
    const after = setObjectExpression(before, object.id, 'expression', ` z = ${expression}`)
    expect(after.definition.objects[0]).toMatchObject({ id: object.id, expression })
    expect(validateScene(after)).toEqual([])

    const implicit = setObjectExpression(after, object.id, 'expression', 'x^2 + y^2 + z^2 = 1')
    expect(validateScene(implicit).some(error => error.path.endsWith('.expression'))).toBe(true)
  })

  it('does not mutate the scene it was given', () => {
    const before = scene()
    const snapshot = structuredClone(before)
    setObjectExpression(before, surfaceId(before), 'expression', 'x + y')
    setRange(before, 'x', { min: -9, max: 9 })
    setAxes(before, { grid: false })
    expect(before).toEqual(snapshot)
  })

  it('keeps the object in place in the list', () => {
    const before = addObject(scene(), 'curve')
    const first = before.definition.objects[0].id
    const after = setObjectExpression(before, first, 'expression', 'x*y')
    expect(after.definition.objects[0].id).toBe(first)
    expect(after.definition.objects).toHaveLength(2)
  })
})

describe('objects', () => {
  it('creates an object of each kind that validates', () => {
    for (const kind of ['surface', 'curve', 'point', 'plane'] as const) {
      const spec = scene()
      spec.definition.objects = [createObject(kind, 0)]
      expect(validateScene(spec), kind).toEqual([])
    }
  })

  it('gives each kind its own variable set in the default expression', () => {
    // A curve default that used `x` would be refused by the parser, which is the
    // kind of mistake a default is supposed to prevent.
    const curve = createObject('curve', 0)
    if (curve.kind !== 'curve') throw new Error('expected a curve')
    expect(curve.x).toContain('t')
    expect(curve.x).not.toContain('x')
  })

  it('adds and removes without disturbing the others', () => {
    const before = scene()
    const withCurve = addObject(before, 'curve')
    expect(withCurve.definition.objects).toHaveLength(2)
    const curveId = withCurve.definition.objects[1].id
    const after = removeObject(withCurve, curveId)
    expect(after.definition.objects).toHaveLength(1)
    expect(after.definition.objects[0].id).toBe(surfaceId(before))
  })

  it('refuses to write an expression field the kind does not have', () => {
    // A surface has no `x` field; spreading one on would add a property the schema
    // forbids, so the update must be a no-op rather than a silent extra key.
    const before = scene()
    const after = setObjectExpression(before, surfaceId(before), 'x', 'cos(t)')
    expect(after.definition.objects[0]).toEqual(before.definition.objects[0])
  })

  it('sets style without touching the expression', () => {
    const before = scene()
    const after = setObjectStyle(before, surfaceId(before), { wireframe: true, opacity: 0.5 })
    const object = after.definition.objects[0]
    expect(object.style).toMatchObject({ wireframe: true, opacity: 0.5 })
    if (object.kind !== 'surface') throw new Error('expected a surface')
    expect(object.expression).toBe('x^2 + y^2')
  })

  it('clamps the resolution into the validated range', () => {
    const before = scene()
    const low = setSampling(before, surfaceId(before), 1)
    const high = setSampling(before, surfaceId(before), 10_000)
    const resolutionOf = (spec: Scene3DSpec) => {
      const object = spec.definition.objects[0]
      return object.kind === 'surface' ? object.resolution : -1
    }
    expect(resolutionOf(low)).toBe(GRAPH3D_LIMITS.minResolution)
    expect(resolutionOf(high)).toBe(GRAPH3D_LIMITS.maxResolution)
  })

  it('clamps curve samples separately from surface resolution', () => {
    const spec = addObject(scene(), 'curve')
    const curveId = spec.definition.objects[1].id
    const after = setSampling(spec, curveId, 99_999)
    const curve = after.definition.objects[1]
    if (curve.kind !== 'curve') throw new Error('expected a curve')
    expect(curve.samples).toBe(GRAPH3D_LIMITS.maxCurveSamples)
  })

  it('updates a domain on one axis only', () => {
    const before = scene()
    const after = setSurfaceDomain(before, surfaceId(before), 'x', { min: -4, max: 4 })
    const object = after.definition.objects[0]
    if (object.kind !== 'surface') throw new Error('expected a surface')
    expect(object.domain.x).toEqual({ min: -4, max: 4 })
    expect(object.domain.y).toEqual({ min: -2, max: 2 })
  })

  it('updates a curve interval only on a curve', () => {
    const before = scene()
    const unchanged = setCurveInterval(before, surfaceId(before), { min: 0, max: 1 })
    expect(unchanged.definition.objects[0]).toEqual(before.definition.objects[0])
  })

  it('patches an object through updateObject', () => {
    const before = scene()
    const after = updateObject(before, surfaceId(before), { label: 'Bowl' })
    expect(after.definition.objects[0].label).toBe('Bowl')
  })
})

describe('range and axes', () => {
  it('changes one axis of the visible range', () => {
    const after = setRange(scene(), 'z', { min: -10, max: 10 })
    expect(after.definition.range.z).toEqual({ min: -10, max: 10 })
    expect(after.definition.range.x).toEqual({ min: -3, max: 3 })
  })

  it('toggles one axes flag at a time', () => {
    const after = setAxes(scene(), { grid: false })
    expect(after.definition.axes.grid).toBe(false)
    expect(after.definition.axes.show).toBe(true)
    expect(after.definition.axes.labels).toBe(true)
  })

  it('never touches the camera', () => {
    // The camera is view state. Editing a range must not move it, or a teacher
    // would lose their angle every time they adjusted what they can see.
    const before = scene()
    const after = setRange(before, 'x', { min: -20, max: 20 })
    expect(after.definition.camera).toEqual(before.definition.camera)
  })
})

describe('parameters', () => {
  it('adds a parameter with a name that is not taken', () => {
    let spec = scene()
    spec = addParameter(spec)
    spec = addParameter(spec)
    expect(spec.definition.parameters.map((parameter) => parameter.name)).toEqual(['a', 'b'])
  })

  it('stops adding when the limit is reached', () => {
    let spec = scene()
    for (let index = 0; index < GRAPH3D_LIMITS.maxParameters + 2; index += 1) {
      spec = addParameter(spec)
    }
    expect(spec.definition.parameters).toHaveLength(GRAPH3D_LIMITS.maxParameters)
  })

  it('removes a parameter by name', () => {
    const spec = addParameter(addParameter(scene()))
    const after = removeParameter(spec, 'a')
    expect(after.definition.parameters.map((parameter) => parameter.name)).toEqual(['b'])
  })

  it('refuses a rename that collides with another parameter', () => {
    const spec = addParameter(addParameter(scene()))
    const after = renameParameter(spec, 1, 'a')
    expect(after.definition.parameters.map((parameter) => parameter.name)).toEqual(['a', 'b'])
  })

  it('renames when the name is free', () => {
    const spec = addParameter(scene())
    const after = renameParameter(spec, 0, 'k')
    expect(after.definition.parameters[0].name).toBe('k')
  })

  it('updates bounds without changing the value', () => {
    const spec = addParameter(scene())
    const after = updateParameter(spec, 0, { min: -10, max: 10, step: 0.5 })
    expect(after.definition.parameters[0]).toMatchObject({ min: -10, max: 10, step: 0.5, value: 1 })
  })

  it('a scene with a parameter still validates', () => {
    let spec = scene()
    spec = addParameter(spec)
    spec = setObjectExpression(spec, surfaceId(spec), 'expression', 'a*x^2 + y^2')
    expect(validateScene(spec)).toEqual([])
  })
})

describe('optimistic revision', () => {
  /**
   * The server does not echo an update to its sender, so the sender must advance its
   * own copy. Skipping this made the *second* commit carry a stale `baseRevision`
   * and be refused as `STALE_GRAPH` — the resize or slider move reverted itself.
   * It was found by the browser suite, after every unit test passed.
   */
  it('advances by exactly one from the base revision', () => {
    const spec = scene()
    expect(withNextRevision(spec, 7, 'user-1').meta?.revision).toBe(8)
  })

  it('never drifts when the base is behind the local copy', () => {
    // Two commits in one tick both read revision 7; both must produce 8, not 8 and 9.
    const spec = scene()
    const first = withNextRevision(spec, 7, 'user-1')
    const second = withNextRevision(spec, 7, 'user-1')
    expect(first.meta?.revision).toBe(8)
    expect(second.meta?.revision).toBe(8)
  })

  it('keeps authorship and records the editor', () => {
    const spec = scene()
    const next = withNextRevision(spec, 7, 'user-2', '2026-12-05T10:00:00Z')
    expect(next.meta?.createdBy).toBe('user-1')
    expect(next.meta?.updatedBy).toBe('user-2')
    expect(next.meta?.updatedAt).toBe('2026-12-05T10:00:00Z')
  })

  it('leaves the mathematics untouched', () => {
    const spec = scene()
    const next = withNextRevision(spec, 7, 'user-1')
    expect(next.definition).toEqual(spec.definition)
    expect(next.id).toBe(spec.id)
  })
})

describe('slice planes', () => {
  it('adds a slice at the middle of the visible range', () => {
    const spec = addSlice(scene(), 'z')
    expect(spec.definition.slices).toHaveLength(1)
    expect(spec.definition.slices?.[0].axis).toBe('z')
    // The default scene's z range is -2..10.
    expect(spec.definition.slices?.[0].value).toBe(4)
  })

  it('moves only the value', () => {
    const spec = addSlice(scene(), 'z')
    const id = spec.definition.slices![0].id
    const moved = setSliceValue(spec, id, 7)
    expect(moved.definition.slices?.[0]).toMatchObject({ id, axis: 'z', value: 7 })
  })

  it('removes by id', () => {
    let spec = addSlice(scene(), 'x')
    spec = addSlice(spec, 'y')
    const first = spec.definition.slices![0].id
    expect(removeSlice(spec, first).definition.slices).toHaveLength(1)
  })

  it('stops at four, which is already four curves on one card', () => {
    let spec = scene()
    for (const axis of ['x', 'y', 'z', 'x', 'y'] as const) spec = addSlice(spec, axis)
    expect(spec.definition.slices).toHaveLength(4)
  })

  it('keeps identity: a slice edit does not touch the id, meta or objects', () => {
    const before = scene()
    const withSlice = addSlice(before, 'z')
    const moved = setSliceValue(withSlice, withSlice.definition.slices![0].id, 1)
    expect(moved.id).toBe(before.id)
    expect(moved.meta).toEqual(before.meta)
    expect(moved.definition.objects).toEqual(before.definition.objects)
  })

  it('a scene with a slice still validates', () => {
    expect(validateScene(addSlice(scene(), 'z'))).toEqual([])
  })
})

describe('blank scene placement (M8.U5.1 regression)', () => {
  it('cascades a second scene clear of the first instead of stacking on it', () => {
    const first = createBlankScene(0)
    const second = createBlankScene(1)
    expect(second.placement.x).toBeGreaterThan(first.placement.x)
    expect(second.placement.y).toBeGreaterThan(first.placement.y)
    expect(second.placement.zIndex).toBeGreaterThan(first.placement.zIndex)
  })

  it('a caller-provided visible placement wins, so a phone opens the card on screen', () => {
    const spec = createBlankScene(0, { x: 12, y: 20, width: 340, height: 300 })
    expect(spec.placement).toMatchObject({ x: 12, y: 20, width: 340, height: 300 })
  })

  it('a blank scene gets an id the server accepts', () => {
    expect(createBlankScene(3).id).toMatch(/^scn_/)
  })
})
