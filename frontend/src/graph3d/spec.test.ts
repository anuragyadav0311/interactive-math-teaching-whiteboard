import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCENE_AXES,
  DEFAULT_SCENE_CAMERA,
  SCENE3D_SCHEMA_VERSION,
  validateScene,
  type Scene3DSpec,
} from './spec.ts'
import { GRAPH3D_LIMITS } from './limits.ts'

/**
 * The client half of scene validation.
 *
 * These cases mirror `backend/tests/test_scene3d_specs.py` on purpose: the same
 * malformed scene should produce the same code on both sides, so an editor that
 * underlines a mistake agrees with the server that will refuse it. Where the two
 * legitimately differ is documented — the client cannot probe whether a surface is
 * defined anywhere, so it never emits `EMPTY_SURFACE`.
 */

function scene(overrides: Partial<Scene3DSpec> = {}): Scene3DSpec {
  return {
    id: 'scn_1234abcd-1234-4234-8234-123456789abc',
    schemaVersion: SCENE3D_SCHEMA_VERSION,
    kind: 'scene-3d',
    definition: {
      range: {
        x: { min: -3, max: 3 },
        y: { min: -3, max: 3 },
        z: { min: -2, max: 6 },
      },
      parameters: [],
      objects: [
        {
          id: 'obj_s1',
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
    },
    placement: { x: 0, y: 0, width: 640, height: 480, zIndex: 0 },
    ...overrides,
  }
}

function codes(value: unknown): string[] {
  return validateScene(value).map((error) => error.code)
}

/** Replace the single surface with whatever the test needs. */
function withSurface(overrides: Record<string, unknown>): Scene3DSpec {
  const spec = scene()
  spec.definition.objects = [
    { ...(spec.definition.objects[0] as Record<string, unknown>), ...overrides } as never,
  ]
  return spec
}

describe('a well-formed scene', () => {
  it('validates', () => {
    expect(validateScene(scene())).toEqual([])
  })

  it('accepts every object kind together', () => {
    const spec = scene()
    spec.definition.objects = [
      ...spec.definition.objects,
      {
        id: 'obj_c1',
        kind: 'curve',
        x: '2*cos(t)',
        y: '2*sin(t)',
        z: 't/3',
        tRange: { min: 0, max: 6.28 },
        samples: 400,
        visible: true,
        style: { color: '#dc2626', opacity: 1, wireframe: false },
      },
      {
        id: 'obj_p1',
        kind: 'point',
        x: '1',
        y: '-2',
        z: '3',
        visible: true,
        style: { color: '#111827', opacity: 1, wireframe: false },
      },
      {
        id: 'obj_pl1',
        kind: 'plane',
        expression: '2x - 3y + 1',
        domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
        visible: true,
        style: { color: '#059669', opacity: 1, wireframe: false },
      },
    ]
    expect(validateScene(spec)).toEqual([])
  })
})

describe('the envelope', () => {
  it('refuses a non-object', () => {
    expect(codes(null)).toEqual(['INVALID_FIELD'])
    expect(codes('scene')).toEqual(['INVALID_FIELD'])
  })

  it('refuses a missing id', () => {
    expect(codes({ schemaVersion: 1, kind: 'scene-3d' })).toEqual(['MISSING_FIELD'])
  })

  it('refuses a future schema version', () => {
    expect(codes(scene({ schemaVersion: 2 }))).toEqual(['UNSUPPORTED_SCHEMA_VERSION'])
  })

  it('refuses another kind', () => {
    expect(codes(scene({ kind: 'cartesian-function-2d' }))).toEqual(['UNSUPPORTED_SCENE_KIND'])
  })

  it('refuses a malformed id', () => {
    expect(codes(scene({ id: 'graph-1' }))).toEqual(['INVALID_FIELD'])
  })
})

describe('limits the client can check', () => {
  it('refuses a resolution outside the range', () => {
    expect(codes(withSurface({ resolution: 2 }))).toContain('OUT_OF_RANGE')
    expect(codes(withSurface({ resolution: 500 }))).toContain('OUT_OF_RANGE')
  })

  it('refuses curve samples outside the range', () => {
    const spec = scene()
    spec.definition.objects = [
      {
        id: 'obj_c1',
        kind: 'curve',
        x: 'cos(t)',
        y: 'sin(t)',
        z: 't',
        tRange: { min: 0, max: 1 },
        samples: 1,
        visible: true,
        style: { color: '#dc2626', opacity: 1, wireframe: false },
      },
    ]
    expect(codes(spec)).toContain('OUT_OF_RANGE')
  })

  it('refuses an inverted domain', () => {
    expect(codes(withSurface({ domain: { x: { min: 2, max: -2 }, y: { min: -2, max: 2 } } }))).toContain(
      'INVALID_DOMAIN',
    )
  })

  it('refuses too many surfaces', () => {
    const spec = scene()
    spec.definition.objects = Array.from({ length: GRAPH3D_LIMITS.maxSurfacesPerScene + 1 }, (_, index) => ({
      id: `obj_s${index}`,
      kind: 'surface' as const,
      expression: 'x^2 + y^2',
      domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
      resolution: 32,
      visible: true,
      style: { color: '#2563eb', opacity: 1, wireframe: false },
    }))
    expect(codes(spec)).toContain('TOO_MANY_SURFACES')
  })

  it('refuses a scene whose grids exceed the vertex ceiling', () => {
    const spec = scene()
    spec.definition.objects = Array.from({ length: 3 }, (_, index) => ({
      id: `obj_s${index}`,
      kind: 'surface' as const,
      expression: 'x^2 + y^2',
      domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
      resolution: GRAPH3D_LIMITS.maxResolution,
      visible: true,
      style: { color: '#2563eb', opacity: 1, wireframe: false },
    }))
    expect(codes(spec)).toContain('TOO_MUCH_GEOMETRY')
  })

  it('accepts three moderate surfaces', () => {
    const spec = scene()
    spec.definition.objects = Array.from({ length: 3 }, (_, index) => ({
      id: `obj_s${index}`,
      kind: 'surface' as const,
      expression: 'x^2 + y^2',
      domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } },
      resolution: 128,
      visible: true,
      style: { color: '#2563eb', opacity: 1, wireframe: false },
    }))
    expect(validateScene(spec)).toEqual([])
  })

  it('refuses a duplicated object id', () => {
    const spec = scene()
    spec.definition.objects = [spec.definition.objects[0], { ...spec.definition.objects[0] }]
    expect(codes(spec)).toContain('DUPLICATE_OBJECT_ID')
  })

  it('refuses a duplicated parameter', () => {
    const spec = scene()
    spec.definition.parameters = [
      { name: 'a', value: 1 },
      { name: 'a', value: 2 },
    ]
    expect(codes(spec)).toContain('DUPLICATE_PARAMETER')
  })
})

describe('expressions', () => {
  it('reports a syntax error with a position and a path', () => {
    const errors = validateScene(withSurface({ expression: 'x +' }))
    expect(errors).toHaveLength(1)
    expect(errors[0].code).toBe('UNEXPECTED_TOKEN')
    expect(errors[0].path).toBe('scene.definition.objects[0].expression')
    expect(errors[0].position).toBeDefined()
  })

  it('refuses a variable of the wrong kind', () => {
    expect(codes(withSurface({ expression: 't' }))).toEqual(['UNDECLARED_PARAMETER'])
  })

  it('refuses an undeclared parameter', () => {
    expect(codes(withSurface({ expression: 'a*x' }))).toEqual(['UNDECLARED_PARAMETER'])
  })

  it('does not claim a surface is empty — only the server can know that', () => {
    // `sqrt(-1 - x^2 - y^2)` has no value anywhere, which the server reports as
    // EMPTY_SURFACE. The client has no evaluator budget and does not guess.
    expect(codes(withSurface({ expression: 'sqrt(-1 - x^2 - y^2)' }))).toEqual([])
  })
})

describe('reserved parameter names', () => {
  it('follows the scene, not the application', () => {
    const spec = scene()
    spec.definition.parameters = [{ name: 'y', value: 1 }]
    expect(codes(spec)).toContain('RESERVED_IDENTIFIER')
  })

  it('lets a curve-only scene use y as a parameter', () => {
    const spec = scene()
    spec.definition.objects = [
      {
        id: 'obj_c1',
        kind: 'curve',
        x: 'y*cos(t)',
        y: 'y*sin(t)',
        z: 't',
        tRange: { min: 0, max: 1 },
        samples: 64,
        visible: true,
        style: { color: '#dc2626', opacity: 1, wireframe: false },
      },
    ]
    spec.definition.parameters = [{ name: 'y', value: 2 }]
    expect(validateScene(spec)).toEqual([])
  })
})

describe('camera', () => {
  it('refuses a camera sitting on its target', () => {
    const spec = scene()
    spec.definition.camera = { ...DEFAULT_SCENE_CAMERA, position: [0, 0, 0], target: [0, 0, 0] }
    expect(codes(spec)).toContain('INVALID_CAMERA')
  })

  it('refuses a zero up vector', () => {
    const spec = scene()
    spec.definition.camera = { ...DEFAULT_SCENE_CAMERA, up: [0, 0, 0] }
    expect(codes(spec)).toContain('INVALID_CAMERA')
  })
})
