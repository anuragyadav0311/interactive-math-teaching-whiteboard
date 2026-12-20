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
    slices: [],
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

describe('slice planes', () => {
  function withSlice(axis: 'x' | 'y' | 'z', value: number) {
    return definition([surface({ resolution: 32 })], {
      slices: [{ id: `slice_${axis}`, axis, value, visible: true, color: '#dc2626' }],
    })
  }

  it('adds the intersection as a drawable curve', () => {
    const { scene, slices } = buildScene(withSlice('x', 1))
    expect(slices).toHaveLength(1)
    expect(slices[0].kind).toBe('exact')
    // The curve is drawn in the scene as well, with the slice's own colour.
    const drawn = scene.objects.filter((object) => object.id.startsWith('slice:'))
    expect(drawn).toHaveLength(1)
    expect(drawn[0].style.color).toBe('#dc2626')
  })

  it('keeps the surface as well as the slice', () => {
    const { scene } = buildScene(withSlice('z', 2))
    expect(scene.objects.some((object) => object.kind === 'surface')).toBe(true)
  })

  it('marches a level set at the surface resolution', () => {
    const { stats, slices } = buildScene(withSlice('z', 2))
    expect(slices[0].kind).toBe('marching')
    expect(slices[0].work).toBeGreaterThan(32 * 32)
    expect(stats.evaluations).toBe(32 * 32 + slices[0].work)
    expect(stats.vertices).toBe(32 * 32 + 2 * slices[0].runs.length)
  })

  it('does not run a cross-section on an independent budget', () => {
    const budget = new EvaluationBudget(1_050)
    const { scene, stats, slices } = buildScene(withSlice('z', 2), { budget })
    expect(scene.objects.some(({ kind }) => kind === 'surface')).toBe(true)
    expect(budget.used).toBe(1_050)
    expect(slices[0].work).toBe(26)
    expect(slices[0].runs).toHaveLength(0)
    expect(stats.budgetExceeded).toBe(true)
  })

  it('draws nothing for a plane that misses the surface', () => {
    const { scene, slices } = buildScene(withSlice('z', 999))
    expect(slices[0].runs).toHaveLength(0)
    expect(scene.objects.filter((object) => object.id.startsWith('slice:'))).toHaveLength(0)
  })

  it('honours a hidden slice by omitting it entirely', () => {
    const spec = definition([surface()], {
      slices: [{ id: 'slice_z', axis: 'z', value: 2, visible: false, color: '#dc2626' }],
    })
    const { slices } = buildScene(spec)
    expect(slices).toHaveLength(0)
  })

  it('follows a parameter change, because the slice is recomputed each build', () => {
    const spec = definition([surface({ expression: 'a*x^2 + y^2', resolution: 32 })], {
      parameters: [{ name: 'a', value: 1 }],
      slices: [{ id: 'slice_z', axis: 'z', value: 2, visible: true, color: '#dc2626' }],
    })
    const narrow = buildScene(spec)
    const wide = buildScene(spec, { parameters: { a: 4 } })
    const extent = (built: ReturnType<typeof buildScene>) => {
      const run = built.slices[0].runs[0]
      let maxX = 0
      for (let index = 0; index < run.length; index += 3) maxX = Math.max(maxX, Math.abs(run[index]))
      return maxX
    }
    // a = 4 pulls the ellipse in along x.
    expect(extent(wide)).toBeLessThan(extent(narrow))
  })

  it('tolerates a scene stored before slices existed', () => {
    const spec = definition([surface()])
    delete (spec as { slices?: unknown }).slices
    expect(() => buildScene(spec)).not.toThrow()
    expect(buildScene(spec).slices).toHaveLength(0)
  })
})

describe('constructions (M8.U5.2)', () => {
  function withObject(object: SceneObject, constructions: unknown[], overrides: Partial<SceneDefinition> = {}) {
    return definition([object], { ...overrides, constructions: constructions as never })
  }

  const unit = { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } }

  it('measures volume under z=1 over the unit square as 1', () => {
    const built = buildScene(
      withObject(surface({ expression: '1', domain: unit }), [
        { id: 'con_vol', kind: 'volume-under', surfaceId: 'obj_s1', x: unit.x, y: unit.y, reference: 0, visible: true },
      ]),
    )
    expect(built.constructionReadouts).toHaveLength(1)
    expect(built.constructionReadouts[0].text).toContain('≈ 1')
    expect(built.constructionReadouts[0].tone).toBe('ok')
    const meshes = built.scene.objects.filter((object) => object.id.startsWith('con:'))
    expect(meshes.length).toBeGreaterThan(0)
  })

  it('changes only the selected construction material, without changing its numeric result', () => {
    const constructions = [
      { id: 'con_vol', kind: 'volume-under', surfaceId: 'obj_s1', ...unit, reference: 0, visible: true },
      { id: 'con_patch', kind: 'patch', surfaceId: 'obj_s1', ...unit, visible: true },
      { id: 'con_plane', kind: 'tangent-plane', surfaceId: 'obj_s1', at: { x: 0.5, y: 0.5 }, visible: true },
    ]
    const source = surface({ expression: 'x + 1', domain: unit })
    const before = buildScene(withObject(source, constructions))
    const after = buildScene(withObject(source, [
      { ...constructions[0], color: '#c026d3' }, constructions[1], { ...constructions[2], color: '#0d9488' },
    ]))
    expect(after.constructionReadouts).toEqual(before.constructionReadouts)
    const styles = (built: typeof before, id: string) => built.scene.objects
      .filter((object) => object.id.startsWith(id))
      .flatMap((object) => 'style' in object ? [object.style.color] : [])
    expect(styles(before, 'con:con_vol:')).toEqual(['#0ea5e9'])
    expect(styles(after, 'con:con_vol:')).toEqual(['#c026d3'])
    expect(styles(after, 'con:con_patch:')).toEqual(['#f59e0b'])
    expect(styles(after, 'con:con_plane:')).toEqual(['#0d9488', '#0d9488'])
    expect(styles(after, 'obj_s1')).toEqual(styles(before, 'obj_s1'))
  })

  it('integrates z=x+y over the unit square to 1', () => {
    const built = buildScene(
      withObject(surface({ expression: 'x + y', domain: unit }), [
        { id: 'con_sum', kind: 'volume-under', surfaceId: 'obj_s1', x: unit.x, y: unit.y, reference: 0, visible: true },
      ]),
    )
    expect(built.constructionReadouts[0].text).toContain('≈ 1')
    expect(built.constructionReadouts[0].tone).toBe('ok')
  })

  const volumeOver = (expression: string, reference = 0, rect = unit) => buildScene(
    withObject(surface({ expression, domain: unit }), [
      { id: 'con_vol', kind: 'volume-under', surfaceId: 'obj_s1', ...rect, reference, visible: true },
    ]),
  )

  it.each([
    ['3', 2, '1', '1', false],
    ['1', 2, '-1', '1', false],
    ['2*x', 1, '0', '0.5', true],
    ['2*y', 1, '0', '0.5', true],
    ['-3', -2, '-1', '1', false],
    ['2', 2, '0', '0', false],
    ['x^2 + y^2', 0, '0.66667', '0.66667', false],
    ['sin(48*pi*x)^2', 0, '0.5', '0.5', false],
  ] as const)('calculates %s against z=%s before reporting signed and geometric values', (
    expression, reference, signed, geometric, cancellation,
  ) => {
    const built = volumeOver(expression, reference)
    const readout = built.constructionReadouts[0]
    const z = reference < 0 ? `(${reference})` : reference
    expect(readout).toMatchObject({
      tone: 'ok', text: `∫∫(f − ${z}) dA ≈ ${signed} · geometric volume ≈ ${geometric}`,
    })
    expect(readout.detail?.includes('cancel')).toBe(cancellation)
    expect(built.scene.objects.some(object => object.id === 'con:con_vol:region')).toBe(true)
  })

  it.each([
    '200*(1-200*abs(x-.5)+abs(1-200*abs(x-.5)))/2',
    'sqrt(16000000/pi)*exp(-16000000*(x-.5)^2)',
    '1+1e12/pi*exp(-1e12*((x-.34321)^2+(y-.6213)^2))',
  ])('does not display a false numeric estimate for the narrow peak %s', expression => {
    const readout = volumeOver(expression).constructionReadouts[0]
    expect(readout).toMatchObject({ tone: 'warn', text: expect.stringContaining('no volume estimate') })
    expect(readout.detail).toMatch(/insufficient resolution/i)
  })

  it.each([
    ['999999999', '1.000e+9', true],
    ['1000000000', '1.000e+9', true],
    ['1000000001', '1.000e+9', false],
    ['-1000000001', '-1.000e+9', false],
    ['2000000000', '2.000e+9', false],
    ['-2000000000', '-2.000e+9', false],
  ] as const)('keeps the finite value %s separate from the renderer coordinate cap', (input, expected, canDraw) => {
    const built = volumeOver(input)
    const readout = built.constructionReadouts[0]
    expect(readout.text).toContain(`dA ≈ ${expected} · geometric volume`)
    expect(readout.detail?.includes('outside the drawing range')).toBe(!canDraw)
    expect(built.scene.objects.some(object => object.id === 'con:con_vol:region')).toBe(canDraw)
  })

  it('reports actual undefined, numerical overflow and invalid bounds separately', () => {
    expect(volumeOver('sqrt(-1)').constructionReadouts[0]).toMatchObject({
      tone: 'error', detail: expect.stringContaining('undefined'),
    })
    expect(volumeOver('exp(1000)').constructionReadouts[0]).toMatchObject({
      tone: 'warn', detail: expect.stringContaining('numerical range'),
    })
    expect(volumeOver('3', 2, { ...unit, y: { min: 1, max: 0 } }).constructionReadouts[0])
      .toMatchObject({ tone: 'warn', text: expect.stringContaining('lower bound') })
  })

  const surfaceComparison = (first: string, second: string) => buildScene(definition([
    surface({ id: 'obj_s1', expression: first, domain: unit }),
    surface({ id: 'obj_s2', expression: second, domain: unit }),
  ], { constructions: [
    { id: 'con_compare', kind: 'volume-between', surfaceId: 'obj_s1',
      compareSurfaceId: 'obj_s2', ...unit, visible: true },
  ] }))

  it.each([
    ['3', '1', '2', 'first'],
    ['1', '3', '-2', 'second'],
  ] as const)('separates net surface height from crossing when comparing z=%s with z=%s', (a, b, signed, higher) => {
    const built = surfaceComparison(a, b)
    const readout = built.constructionReadouts[0]
    expect(readout.detail).not.toMatch(/exchange order|values cancel|value cancels/i)
    expect(readout).toMatchObject({
      tone: 'ok', text: '∫∫ |f₁ − f₂| dA ≈ 2 · signed ∫∫(f₁ − f₂) dA ≈ ' + signed,
      detail: expect.stringContaining('The ' + higher + ' surface is higher on average in the samples.'),
    })
    expect(built.scene.objects.some(object => object.id === 'con:con_compare:between')).toBe(true)
  })

  it.each([
    ['2*x', '1', '0.5'],
    ['2*floor(x+0.5)-1', '0', '1'],
    ['1e-6*(2*x-1)', '0', '5.000e-7'],
  ] as const)('describes mixed signs for %s vs %s without asserting an intersection', (first, second, geometric) => {
    const { constructionReadouts: [readout] } = surfaceComparison(first, second)
    expect(readout).toMatchObject({
      tone: 'ok', text: '∫∫ |f₁ − f₂| dA ≈ ' + geometric + ' · signed ∫∫(f₁ − f₂) dA ≈ 0',
    })
    expect(readout.detail).toMatch(/sampled height differences have both signs.*cancel.*not.*prove.*intersection/i)
    expect(readout.detail).not.toMatch(/the surfaces exchange order/i)
  })

  it('does not infer tangency, disjointness or exact coincidence from an integral', () => {
    const tangential = surfaceComparison('(2*x-1)^2', '0').constructionReadouts[0]
    expect(tangential.text).toContain('0.33333 · signed')
    expect(tangential.detail).toContain('higher on average')
    expect(tangential.detail).not.toMatch(/intersect|never meet|tangent|cancel/i)
    const coincident = surfaceComparison('1', '1').constructionReadouts[0]
    expect(coincident.text).toBe('∫∫ |f₁ − f₂| dA ≈ 0 · signed ∫∫(f₁ − f₂) dA ≈ 0')
    expect(coincident.detail).toMatch(/estimated geometric volume is zero.*not prove.*coincide/i)
    // The existing numerical gate does not do symbolic cancellation of two
    // identical nonconstant ASTs. It must still decline when its bounded
    // feature enclosures cannot resolve the comparison.
    const undecided = surfaceComparison('x+y', 'x+y').constructionReadouts[0]
    expect(undecided.text).toContain('no volume estimate')
    expect(undecided.detail).toMatch(/insufficient resolution/i)
    expect(undecided.detail).not.toMatch(/coincide|exchange order|intersect/i)
  })

  it.each([
    ['sqrt(x-0.25)', 'partial', 'warn'],
    ['sqrt(x-1.5)', 'undefined', 'error'],
    ['sqrt(16000000/pi)*exp(-16000000*(x-.5)^2)', 'unresolved', 'warn'],
  ] as const)('reports %s without inferring surface order from a %s result', (expression, status, tone) => {
    const { constructionReadouts: [readout] } = surfaceComparison(expression, '0.1')
    expect(readout.tone).toBe(tone)
    expect(readout.detail).not.toMatch(/higher on average|both signs|cross|intersect|coincide|cancel|exchange order/i)
    if (status === 'partial') {
      expect(readout.detail).toMatch(/defined samples/)
      expect(readout.text).toContain(' · signed ')
    } else {
      expect(readout.text).toContain('no volume estimate')
      expect(readout.detail).toMatch(status === 'undefined' ? /undefined/ : /insufficient resolution/i)
    }
  })

  it('measures the region between z=2 and z=1 over the unit square as 1', () => {
    const spec = definition(
      [
        surface({ id: 'obj_s1', expression: '2', domain: unit }),
        surface({ id: 'obj_s2', expression: '1', domain: unit }),
      ],
      {
        constructions: [
          {
            id: 'con_between',
            kind: 'volume-between',
            surfaceId: 'obj_s1',
            compareSurfaceId: 'obj_s2',
            x: unit.x,
            y: unit.y,
            visible: true,
          },
        ],
      },
    )
    const built = buildScene(spec)
    expect(built.constructionReadouts[0].text).toContain('≈ 1')
    expect(built.constructionReadouts[0].tone).toBe('ok')
  })

  it('measures the difference of two finite off-scale surfaces without emitting their mesh', () => {
    const built = buildScene(definition([
      surface({ id: 'obj_s1', expression: '2000000004', domain: unit }),
      surface({ id: 'obj_s2', expression: '2000000000', domain: unit }),
    ], { constructions: [
      { id: 'con_between', kind: 'volume-between', surfaceId: 'obj_s1',
        compareSurfaceId: 'obj_s2', ...unit, visible: true },
    ] }))
    expect(built.constructionReadouts[0]).toMatchObject({
      text: '∫∫ |f₁ − f₂| dA ≈ 4 · signed ∫∫(f₁ − f₂) dA ≈ 4', tone: 'warn',
      detail: expect.stringContaining('outside the drawing range'),
    })
    expect(built.scene.objects.some(object => object.id === 'con:con_between:between')).toBe(false)
  })

  it('sweeps y=x over [0,1] about the x-axis into a solid of volume pi/3', () => {
    const curve: SceneObject = {
      id: 'obj_c1',
      kind: 'curve',
      x: 't',
      y: 't',
      z: '0',
      tRange: { min: 0, max: 1 },
      samples: 32,
      visible: true,
      style,
    }
    const built = buildScene(
      definition([curve], {
        constructions: [
          { id: 'con_rev', kind: 'revolution', curveId: 'obj_c1', interval: { min: 0, max: 1 }, axis: 'x', visible: true },
        ],
      }),
    )
    expect(built.constructionReadouts[0].tone).toBe('ok')
    expect(built.constructionReadouts[0].text).toContain('1.0472')
    const solid = built.scene.objects.find((object) => object.id === 'con:con_rev:solid')
    expect(solid).toBeDefined()
    if (solid?.kind === 'surface') {
      // Rotation is closed in theta: vertices are finite and the mesh has triangles.
      expect(solid.indices.length).toBeGreaterThan(0)
      for (const value of solid.positions) expect(Number.isFinite(value)).toBe(true)
    }
  })

  function revolveExpression(x: string, y: string, min: number, max: number, axis: 'x' | 'y') {
    const interval = { min, max }
    const curve: SceneObject = {
      kind: 'curve', id: 'obj_revolve', x, y, z: '0', tRange: interval,
      samples: 80, style, visible: true,
    }
    const built = buildScene(withObject(curve, [
      { id: 'con_rev', kind: 'revolution', curveId: curve.id, interval, axis, visible: true },
    ]))
    const readout = built.constructionReadouts[0]
    const mesh = built.scene.objects.find(object => object.id === 'con:con_rev:solid')
    return { readout, mesh: mesh?.kind === 'surface' ? mesh : undefined }
  }

  function checkClosedSolid(mesh: NonNullable<ReturnType<typeof revolveExpression>['mesh']>, volume: number) {
    const counts = new Map<string, number>()
    let signedVolume = 0
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const ids = [...mesh.indices.slice(i, i + 3)]
      expect(new Set(ids).size).toBe(3)
      for (let edge = 0; edge < 3; edge += 1) {
        const [a, b] = [ids[edge], ids[(edge + 1) % 3]].sort((a, b) => a - b)
        const key = a + ':' + b
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const [a, b, c] = ids.map(id => [...mesh.positions.slice(id * 3, id * 3 + 3)])
      signedVolume += (a[0] * (b[1] * c[2] - b[2] * c[1]) +
                       a[1] * (b[2] * c[0] - b[0] * c[2]) +
                       a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    }
    expect([...counts.values()].every(count => count === 2)).toBe(true)
    expect(signedVolume / volume).toBeGreaterThan(.99)
    expect(signedVolume / volume).toBeLessThan(1.01)
  }

  it.each([
    ['1', -1, 1, 0, 1, Math.PI, '3.1416'],
    ['1', 0, 1, 0, 1, Math.PI, '3.1416'],
    ['1', 1, 2, 0, 1, 3*Math.PI, '9.4248'],
    ['-1', -2, -1, -1, 0, 3*Math.PI, '9.4248'],
    ['2+t', -1, 1, 0, 3, 8*Math.PI/3, '8.3776'],
    ['4-t', -1, 2, 0, 5, 12*Math.PI, '37.699'],
    ['t', -1, 1, -1, 1, 4*Math.PI/3, '4.1888'],
  ] as const)('draws the physical y-axis solid for y=%s on [%s,%s]', (y, min, max, low, high, volume, label) => {
    const { readout, mesh } = revolveExpression('t', y, min, max, 'y')
    expect(readout).toMatchObject({ tone: 'ok', text: expect.stringContaining(label) })
    expect(mesh).toBeDefined()
    if (!mesh) return
    const axial = [...mesh.positions].filter((_, i) => i % 3 === 1)
    expect(Math.min(...axial)).toBeCloseTo(low)
    expect(Math.max(...axial)).toBeCloseTo(high)
    checkClosedSolid(mesh, volume)
  })

  it('closes the x-axis cylinder with opposite outward disk orientations', () => {
    const { mesh } = revolveExpression('1-t', '-2', 0, 1, 'x')
    expect(mesh).toBeDefined()
    if (mesh) checkClosedSolid(mesh, 4*Math.PI)
  })

  it.each([
    ['sin(192*pi*t)', Math.PI/2],
    ['1+.5*cos(384*pi*t)', 9*Math.PI/8],
  ] as const)('does not falsely settle the audited x-axis radius %s', (y, exact) => {
    const { readout, mesh } = revolveExpression('t', y, 0, 1, 'x')
    if (readout.tone === 'ok') {
      expect(Number(readout.text.split('≈').at(-1))).toBeCloseTo(exact, 4)
      expect(mesh).toBeDefined()
    } else {
      expect(readout.detail).toMatch(/insufficient resolution/i)
      expect(readout.text).not.toContain('≈')
      expect(mesh).toBeUndefined()
    }
  })

  it('reports the tangent plane and partial derivatives of z=x²+y² at (1,1)', () => {
    const built = buildScene(
      withObject(surface({ expression: 'x^2 + y^2' }), [
        { id: 'con_tan', kind: 'tangent-plane', surfaceId: 'obj_s1', at: { x: 1, y: 1 }, visible: true },
      ]),
    )
    const readout = built.constructionReadouts[0]
    expect(readout.tone).toBe('ok')
    expect(readout.text).toContain('2(x − 1)')
    expect(readout.text).toContain('2(y − 1)')
    expect(readout.detail).toContain('∂z/∂x ≈ 2')
    expect(built.scene.objects.some((object) => object.id === 'con:con_tan:plane')).toBe(true)
    expect(built.scene.objects.some((object) => object.id === 'con:con_tan:point')).toBe(true)
  })

  it('does not fill through a singular surface, and says what is missing', () => {
    const built = buildScene(
      withObject(surface({ expression: 'sqrt(1 - x^2 - y^2)', domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } } }), [
        {
          id: 'con_partial',
          kind: 'volume-under',
          surfaceId: 'obj_s1',
          x: { min: -2, max: 2 },
          y: { min: -2, max: 2 },
          reference: 0,
          visible: true,
        },
      ]),
    )
    expect(built.constructionReadouts[0].tone).toBe('warn')
    expect(built.constructionReadouts[0].detail).toMatch(/undefined/i)
    const mesh = built.scene.objects.find((object) => object.id.startsWith('con:'))
    if (mesh?.kind === 'surface') {
      for (const value of mesh.positions) expect(Number.isFinite(value)).toBe(true)
    }
  })

  it('keeps a non-intersecting cross-section empty without disturbing constructions', () => {
    const built = buildScene(
      definition([surface({ resolution: 16 })], {
        slices: [{ id: 'slice_high', axis: 'z', value: 1000, visible: true, color: '#dc2626' }],
        constructions: [
          { id: 'con_patch', kind: 'patch', surfaceId: 'obj_s1', x: unit.x, y: unit.y, visible: true },
        ],
      }),
    )
    expect(built.slices[0].runs).toHaveLength(0)
    expect(built.scene.objects.some((object) => object.id.startsWith('slice:'))).toBe(false)
    expect(built.constructionReadouts).toHaveLength(1)
    expect(built.constructionReadouts[0].tone).toBe('ok')
  })

  it('recomputes when a parameter changes', () => {
    const spec = definition([surface({ expression: 'a', domain: unit })], {
      parameters: [{ name: 'a', value: 1 }],
      constructions: [
        { id: 'con_par', kind: 'volume-under', surfaceId: 'obj_s1', x: unit.x, y: unit.y, reference: 0, visible: true },
      ],
    })
    const one = buildScene(spec)
    const three = buildScene(spec, { parameters: { a: 3 } })
    expect(one.constructionReadouts[0].text).toContain('≈ 1')
    expect(three.constructionReadouts[0].text).toContain('≈ 3')
  })

  it('reports a construction whose source object was deleted instead of drawing it', () => {
    const built = buildScene(
      definition([], {
        constructions: [
          { id: 'con_orphan', kind: 'volume-under', surfaceId: 'obj_gone', x: unit.x, y: unit.y, reference: 0, visible: true },
        ],
      }),
    )
    expect(built.constructionReadouts[0].tone).toBe('error')
    expect(built.scene.objects).toHaveLength(0)
  })

  it('tolerates a scene stored before constructions existed', () => {
    const spec = definition([surface()])
    delete (spec as { constructions?: unknown }).constructions
    const built = buildScene(spec)
    expect(built.constructionReadouts).toHaveLength(0)
  })

  it('survives a JSON round-trip, as persistence and sync deliver it', () => {
    const spec = withObject(surface({ expression: '1', domain: unit }), [
      { id: 'con_round', kind: 'volume-under', surfaceId: 'obj_s1', x: unit.x, y: unit.y, reference: 0, visible: true },
    ])
    const revived = JSON.parse(JSON.stringify(spec)) as SceneDefinition
    expect(buildScene(revived).constructionReadouts[0].text).toContain('≈ 1')
  })
})

describe('slice emphasis (M8.U5.2)', () => {
  it('dims the slices that are not selected and keeps the selected one solid', () => {
    const spec = definition([surface({ resolution: 16 })], {
      slices: [
        { id: 'slice_a', axis: 'x', value: 0.5, visible: true, color: '#dc2626' },
        { id: 'slice_b', axis: 'y', value: 0.5, visible: true, color: '#0f766e' },
      ],
    })
    const plain = buildScene(spec)
    for (const object of plain.scene.objects) {
      if (object.kind === 'curve' && object.id.startsWith('slice:')) {
        expect(object.style.opacity).toBe(1)
      }
    }
    const emphasised = buildScene(spec, { emphasisSliceId: 'slice_a' })
    const curves = emphasised.scene.objects.filter(
      (object): object is Extract<typeof object, { kind: 'curve' }> =>
        object.kind === 'curve' && object.id.startsWith('slice:'),
    )
    const a = curves.find((curve) => curve.id.endsWith(':slice_a'))
    const b = curves.find((curve) => curve.id.endsWith(':slice_b'))
    expect(a?.style.opacity).toBe(1)
    expect(b?.style.opacity).toBe(0.35)
  })
})

// --- M8.U2: range modes ----------------------------------------------------

describe('explore range mode', () => {
  it('resamples only where the camera is looking, while the domain still bounds it', () => {
    const wide = buildScene(definition([surface()], { rangeMode: 'explore' }))
    const narrow = buildScene(definition([surface()], { rangeMode: 'explore' }), {
      window: { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } },
    })
    const extent = (scene: typeof wide) => {
      const positions = scene.scene.objects[0].kind === 'surface' ? scene.scene.objects[0].positions : []
      let min = Infinity
      let max = -Infinity
      for (let i = 0; i < positions.length; i += 3) {
        min = Math.min(min, positions[i])
        max = Math.max(max, positions[i])
      }
      return { min, max }
    }
    expect(extent(wide)).toEqual({ min: -2, max: 2 })
    const windowed = extent(narrow)
    // Never past the declared domain, and never wider than the camera window.
    expect(windowed.min).toBeGreaterThanOrEqual(0 - 1e-9)
    expect(windowed.max).toBeLessThanOrEqual(2 + 1e-9)
    expect(windowed.max - windowed.min).toBeLessThan(4)
  })

  it('draws nothing for a window that misses the domain entirely', () => {
    const scene = buildScene(definition([surface()], { rangeMode: 'explore' }), {
      window: { x: { min: 10, max: 12 }, y: { min: 10, max: 12 } },
    })
    expect(scene.scene.objects).toHaveLength(0)
    expect(scene.stats.emptyObjectIds).toContain('obj_s1')
  })

  it('ignores the window outside explore mode, so fixed scenes are unaffected', () => {
    const shipped = buildScene(definition([surface()], { rangeMode: 'fixed' }))
    const withWindow = buildScene(definition([surface()], { rangeMode: 'fixed' }), {
      window: { x: { min: 0, max: 1 }, y: { min: 0, max: 1 } },
    })
    expect(withWindow.scene.objects[0]).toMatchObject({ kind: 'surface' })
    expect((withWindow.scene.objects[0] as { positions: number[] }).positions.length)
      .toBe((shipped.scene.objects[0] as { positions: number[] }).positions.length)
  })
})

describe('auto range mode', () => {
  it('frames the defined surface instead of trusting a stale stored range', () => {
    const scene = buildScene(definition([surface()], {
      rangeMode: 'auto',
      // Deliberately wrong: a stored range that would clip this bowl.
      range: { x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -1, max: 1 } },
    }))
    expect(scene.scene.range.z.max).toBeGreaterThan(4)
    expect(scene.scene.range.z.min).toBeLessThan(0)
  })

  it('does not stretch to a pole', () => {
    const steep = surface({ expression: '1 / (x^2 + y^2)', domain: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 } } })
    const scene = buildScene(definition([steep], { rangeMode: 'auto' }))
    // The raw maximum near the origin runs to thousands; a percentile view must not.
    expect(scene.scene.range.z.max).toBeLessThan(200)
  })

  it('falls back to the stored range when nothing is defined', () => {
    const scene = buildScene(definition([], { rangeMode: 'auto' }))
    expect(scene.scene.range).toEqual({ x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, z: { min: -2, max: 6 } })
  })
})

describe('slice planes reach the card (M8.U2 regression)', () => {
  it('produces a slice curve from a slice on a visible surface', () => {
    const scene = buildScene(definition([surface()], {
      rangeMode: 'fixed',
      slices: [{ id: 'slc_1', objectId: 'obj_s1', axis: 'z', value: 1, visible: true }],
    }))
    expect(scene.slices).toHaveLength(1)
    expect(scene.slices[0].sliceId).toBe('slc_1')
  })
})
