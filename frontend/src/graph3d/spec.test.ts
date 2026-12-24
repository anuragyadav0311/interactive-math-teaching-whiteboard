import validationCases from '../../../backend/tests/fixtures/scene3d-validation.json' with { type: 'json' }
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCENE_AXES,
  DEFAULT_SCENE_CAMERA,
  SCENE3D_SCHEMA_VERSION,
  SCENE_3D_KIND,
  createDefaultScene3D,
  newScene3DId,
  validateScene,
  type Scene3DSpec,
} from './spec.ts'
import { summariseScene } from './summary.ts'
import { GRAPH3D_LIMITS } from './limits.ts'

/**
 * The client half of scene validation.
 *
 * These cases mirror `backend/tests/test_scene3d_specs.py` on purpose: the same
 * malformed scene should produce the same code on both sides, so an editor that
 * underlines a mistake agrees with the server that will refuse it.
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
    expect(errors[0].path).toBe('scene.definition.objects.0.expression')
    expect(errors[0].position).toBeDefined()
  })

  it('refuses a variable of the wrong kind', () => {
    expect(codes(withSurface({ expression: 't' }))).toEqual(['UNDECLARED_PARAMETER'])
  })

  it('refuses an undeclared parameter', () => {
    expect(codes(withSurface({ expression: 'a*x' }))).toEqual(['UNDECLARED_PARAMETER'])
  })

  it('rejects proven empty geometry and accepts uncertain narrow geometry', () => {
    expect(codes(withSurface({ expression: 'sqrt(-1 - x^2 - y^2)' }))).toEqual(['EMPTY_SURFACE'])
    expect(codes(withSurface({ expression: 'sqrt(0.0001-(x-1.3)^2-(y-0.7)^2)' }))).toEqual([])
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

/**
 * The integration surface: the default scene a teacher gets, the summary a card
 * header shows, and the id shape the server will accept.
 *
 * Every one of these sits between the board and the renderer, so a wrong id shape or
 * a default that does not validate would surface as a card that fails to save rather
 * than as a unit-test failure.
 */

describe('newScene3DId', () => {
  it('matches the shape the server enforces', () => {
    const id = newScene3DId()
    expect(id).toMatch(/^scn_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('does not repeat', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newScene3DId()))
    expect(ids.size).toBe(200)
  })
})

describe('createDefaultScene3D', () => {
  it('produces a scene the client validator accepts', () => {
    expect(validateScene(createDefaultScene3D())).toEqual([])
  })

  it('opens with a surface, so a new card is not empty', () => {
    const scene = createDefaultScene3D()
    expect(scene.definition.objects).toHaveLength(1)
    expect(scene.definition.objects[0].kind).toBe('surface')
  })

  it('shows more range than the surface occupies, so the axes extend past it', () => {
    // The brief is explicit that axes span the workspace rather than stopping at the
    // function's own domain.
    const scene = createDefaultScene3D()
    const surface = scene.definition.objects[0]
    if (surface.kind !== 'surface') throw new Error('expected a surface')
    expect(scene.definition.range.x.max).toBeGreaterThan(surface.domain.x.max)
    expect(scene.definition.range.z.max).toBeGreaterThan(0)
  })

  it('carries the declared schema version and kind', () => {
    const scene = createDefaultScene3D()
    expect(scene.schemaVersion).toBe(SCENE3D_SCHEMA_VERSION)
    expect(scene.kind).toBe(SCENE_3D_KIND)
  })

  it('places a new card where it was asked to', () => {
    const scene = createDefaultScene3D({ x: 140, y: 90, zIndex: 12 })
    expect(scene.placement).toMatchObject({ x: 140, y: 90, zIndex: 12 })
  })
})

describe('summariseScene', () => {
  it('names a single object by its kind', () => {
    expect(summariseScene(createDefaultScene3D())).toBe('3D: surface')
  })

  it('counts repeated kinds', () => {
    const scene = createDefaultScene3D()
    const surface = scene.definition.objects[0]
    scene.definition.objects = [surface, { ...surface, id: 'obj_surface_2' }]
    expect(summariseScene(scene)).toBe('3D: 2 surfaces')
  })

  it('handles an empty scene without claiming an object', () => {
    const scene = createDefaultScene3D()
    scene.definition.objects = []
    expect(summariseScene(scene)).toBe('3D scene')
  })
})

describe('shared 3D validation corpus', () => {
  for (const { kind, expression, parameters, codes: expected } of validationCases) {
    it(`${kind}: ${expression}`, () => {
      const spec = scene()
      spec.definition.parameters = parameters ?? []
      const base = spec.definition.objects[0]
      const range = { min: -10, max: 10 }
      const domain = { x: range, y: range }
      if (kind === 'curve') {
        spec.definition.objects = [{ ...base, kind, x: 't', y: expression, z: '0', samples: 64, tRange: { min: -2, max: 2 } }]
      } else if (kind === 'plane') {
        spec.definition.objects = [{ ...base, kind, expression, domain }]
      } else {
        spec.definition.objects = [{ ...base, kind: 'surface', expression, domain, resolution: 64 }]
      }
      expect(codes(spec)).toEqual(expected)
    })
  }
})

describe('construction validation (M8.U5.2)', () => {
  function withConstructions(constructions: unknown[]): Scene3DSpec {
    const spec = scene()
    spec.definition.constructions = constructions as never
    return spec
  }

  const volumeUnder = {
    id: 'con_ok',
    kind: 'volume-under',
    surfaceId: 'obj_s1',
    x: { min: 0, max: 1 },
    y: { min: 0, max: 1 },
    reference: 0,
    visible: true,
  }

  it('accepts a well-formed construction', () => {
    expect(validateScene(withConstructions([volumeUnder]))).toEqual([])
  })

  it('rejects a construction that points at a missing surface', () => {
    expect(codes(withConstructions([{ ...volumeUnder, surfaceId: 'obj_missing' }]))).toContain('MISSING_SOURCE')
  })

  it('rejects bounds that are not increasing', () => {
    const broken = { ...volumeUnder, x: { min: 2, max: 1 } }
    expect(codes(withConstructions([broken]))).toContain('INVALID_INTERVAL')
  })

  it('rejects a revolution interval outside the curve', () => {
    const spec = scene()
    spec.definition.objects = [
      {
        id: 'obj_c1',
        kind: 'curve',
        x: 't',
        y: 't',
        z: '0',
        tRange: { min: 0, max: 1 },
        samples: 32,
        visible: true,
        style: { color: '#2563eb', opacity: 1, wireframe: false },
      },
    ] as never
    spec.definition.constructions = [
      { id: 'con_rev', kind: 'revolution', curveId: 'obj_c1', interval: { min: 0, max: 2 }, axis: 'x', visible: true },
    ] as never
    expect(validateScene(spec).map((error) => error.code)).toContain('OUT_OF_CURVE')
  })

  it('rejects a future construction (server and client agree on the family)', () => {
    const spec = scene()
    spec.definition.constructions = [
      { id: 'con_x', kind: 'implicit-surface', surfaceId: 'obj_s1', visible: true },
    ] as never
    expect(validateScene(spec).length).toBeGreaterThan(0)
  })

  it('caps the number of constructions per scene', () => {
    const many = Array.from({ length: GRAPH3D_LIMITS.maxConstructionsPerScene + 1 }, (_, index) => ({
      ...volumeUnder,
      id: `con_${index}`,
    }))
    expect(codes(withConstructions(many))).toContain('TOO_MANY_CONSTRUCTIONS')
  })

  it('still validates a scene stored before constructions existed', () => {
    const spec = scene()
    delete (spec.definition as { constructions?: unknown }).constructions
    expect(validateScene(spec)).toEqual([])
  })
})

describe('a scene carrying a slice (M8.U2 regression)', () => {
  it('validates, so Save is not blocked by the slice it just added', () => {
    const scene = createDefaultScene3D()
    const withSlice = {
      ...scene,
      definition: {
        ...scene.definition,
        slices: [{ id: 'slice_z_1', axis: 'z' as const, value: 2, visible: true, color: '#2563eb' }],
      },
    }
    expect(validateScene(withSlice)).toEqual([])
  })
})

describe('optional plain-text scene title',()=>{
  it('recognises explicit graph names while preserving the default kind summary',()=>{
    const spec={...scene(),title:'Paraboloid · Section A'}
    expect(validateScene(spec)).toEqual([])
    expect(summariseScene(spec)).toBe('Paraboloid · Section A')
    expect(summariseScene(scene())).toBe('3D: surface')
  })
  it.each([42,'x'.repeat(81),'line\nbreak','\u202Ehidden','\u200B'])('rejects invalid bounded title %j',(title)=>{
    expect(validateScene({...scene(),title}).some(error=>error.path==='scene.title')).toBe(true)
  })
})
