import { describe, expect, it } from 'vitest'
import { buildSceneCaption, sceneCaptionLines, sceneSupplement } from './scene3dRaster.ts'
import { unsupportedGraphs } from './graphRaster.ts'
import { createDefaultScene3D, type Scene3DSpec } from '../graph3d/spec.ts'

/**
 * What a printed page has to say about a 3D scene.
 *
 * The brief requires the export to carry the mathematical definition, the parameter
 * values and the range, because a picture of a surface with no equation is not a
 * lesson handout — it is a screenshot. These are the strings that make the page
 * self-contained, tested without a canvas.
 */

function scene(overrides: Partial<Scene3DSpec> = {}): Scene3DSpec {
  return { ...createDefaultScene3D(), ...overrides }
}

describe('caption lines', () => {
  it('prints the equation of a surface', () => {
    const lines = sceneCaptionLines(scene())
    expect(lines[0]).toBe('z = x^2 + y^2')
  })

  it('prints every visible object, and skips hidden ones', () => {
    const spec = scene()
    spec.definition.objects = [
      ...spec.definition.objects,
      {
        id: 'obj_curve',
        kind: 'curve',
        x: '2*cos(t)',
        y: '2*sin(t)',
        z: 't/3',
        tRange: { min: 0, max: 6.28 },
        samples: 200,
        visible: true,
        style: { color: '#dc2626', opacity: 1, wireframe: false },
      },
      {
        id: 'obj_hidden',
        kind: 'point',
        x: '9',
        y: '9',
        z: '9',
        visible: false,
        style: { color: '#111827', opacity: 1, wireframe: false },
      },
    ]
    const lines = sceneCaptionLines(spec)
    expect(lines.some((line) => line.includes('2*cos(t)'))).toBe(true)
    expect(lines.some((line) => line.includes('9'))).toBe(false)
  })

  it('uses the label when the author gave one', () => {
    const spec = scene()
    spec.definition.objects[0].label = 'Bowl'
    expect(sceneCaptionLines(spec)[0]).toBe('Bowl: z = x^2 + y^2')
  })

  it('prints parameter values, because a printed surface is ambiguous without them', () => {
    const spec = scene()
    spec.definition.parameters = [
      { name: 'a', value: 1.5 },
      { name: 'b', value: -2 },
    ]
    expect(sceneCaptionLines(spec).some((line) => line === 'a = 1.5, b = -2')).toBe(true)
  })

  it('prints the visible range', () => {
    const lines = sceneCaptionLines(scene())
    expect(lines.some((line) => line.startsWith('x ∈ [-3, 3]'))).toBe(true)
  })

  it('prints each visible slice', () => {
    const spec = scene()
    spec.definition.slices = [
      { id: 'slice_z', axis: 'z', value: 2, visible: true, color: '#dc2626' },
      { id: 'slice_x', axis: 'x', value: 1, visible: false, color: '#0f766e' },
    ]
    const lines = sceneCaptionLines(spec)
    expect(lines).toContain('slice z = 2')
    expect(lines.some((line) => line.includes('slice x'))).toBe(false)
  })

  it('says so when nothing is visible, rather than printing an empty caption', () => {
    const spec = scene()
    spec.definition.objects[0].visible = false
    expect(sceneCaptionLines(spec)[0]).toBe('No visible objects')
  })

  it('never prints NaN', () => {
    const spec = scene()
    spec.definition.parameters = [{ name: 'a', value: Number.NaN }]
    expect(sceneCaptionLines(spec).join(' ')).not.toMatch(/NaN/)
  })
})

describe('caption markup', () => {
  it('escapes an expression so it cannot break the SVG', () => {
    const spec = scene()
    // A teacher cannot type `<` in the grammar, but a label can be anything.
    spec.definition.objects[0].label = '<script>'
    const caption = buildSceneCaption(spec, { x: 0, y: 0, width: 100, height: 0 })
    expect(caption).toContain('&lt;script&gt;')
    expect(caption).not.toContain('<script>')
  })

  it('keeps the mathematical caption compact without projection filler (owner requested)', () => {
    const spec = scene()
    spec.definition.camera = { ...spec.definition.camera, projection: 'orthographic' }
    const markup=buildSceneCaption(spec, { x: 0, y: 0, width: 100, height: 0 })
    expect(markup).not.toMatch(/Orthographic|Perspective/)
    expect(markup).toContain('Equation:')
    expect(markup).toContain('Range:')
  })
})

describe('the export no longer calls a 3D scene unsupported', () => {
  it('excludes scenes from the unsupported list', () => {
    const graphs = [scene()]
    expect(unsupportedGraphs(graphs)).toHaveLength(0)
  })

  it('still reports a genuinely unknown kind', () => {
    const future = { id: 'x', schemaVersion: 9, kind: 'parametric-surface' }
    expect(unsupportedGraphs([future])).toHaveLength(1)
  })
})

describe('constructions in the printed caption (M8.U5.2)', () => {
  it('prints each construction with its approximate value and semantics', () => {
    const spec = scene()
    spec.definition.constructions = [
      {
        id: 'con_vol',
        kind: 'volume-under',
        surfaceId: spec.definition.objects[0].id,
        x: { min: -1, max: 1 },
        y: { min: -1, max: 1 },
        reference: 0,
        visible: true,
      },
    ]
    const lines = sceneCaptionLines(spec)
    const line = lines.find((entry) => entry.includes('∫∫'))
    expect(line).toBeDefined()
    expect(line).toContain('geometric volume')
    // The caption markup carries the same line, so the exported page is self-contained.
    const caption = buildSceneCaption(spec, { x: 0, y: 0, width: 480, height: 320 })
    expect(caption).toContain('geometric volume')
  })

  it('skips hidden constructions', () => {
    const spec = scene()
    spec.definition.constructions = [
      {
        id: 'con_hidden',
        kind: 'patch',
        surfaceId: spec.definition.objects[0].id,
        x: { min: -1, max: 1 },
        y: { min: -1, max: 1 },
        visible: false,
      },
    ]
    expect(sceneCaptionLines(spec).some((entry) => entry.includes('Highlighted patch'))).toBe(false)
  })
})

it('uses the actual scene title in its static caption, with escaped plain text and no vague custom preview',()=>{
  const spec={...scene(),title:'Bowl <class>'}
  const caption=buildSceneCaption(spec,{x:0,y:0,width:520,height:0})
  expect(caption).toContain('Bowl &lt;class&gt;')
  expect(caption).not.toContain('Bowl <class>')
  expect(caption).not.toMatch(/custom (?:view|preview)/i)
  expect(caption).toContain('z = x^2 + y^2')
  expect(caption).toContain('x ∈ [-3, 3]')
})

it('wraps a long Unicode scene name without breaking a surrogate pair or changing its text',()=>{
  const title='🧮'.repeat(40)
  const spec=scene({title})
  const supplement=sceneSupplement(spec,240)
  expect(supplement.titleLines.join('')).toBe(title)
  expect(supplement.titleLines.every(row=>!/[\ud800-\udfff]/u.test(row))).toBe(true)
})

it('prints top title and exactly two compact mathematical footer rows for a normal card',()=>{
  const spec=scene({title:'Paraboloid study'})
  const detail=sceneSupplement(spec,520)
  expect(detail.titleLines).toEqual(['Paraboloid study'])
  expect(detail.headerHeight).toBe(23)
  expect(detail.height).toBe(40)
  expect(detail.body.map(row=>row.text)).toEqual(['Equation: z = x^2 + y^2','Range: x ∈ [-3, 3], y ∈ [-3, 3], z ∈ [-2, 10]'])
})

it('gives every visible equation its own real source-color legend line on the left',()=>{
  const spec=scene({title:'Surface and curve'})
  spec.definition.objects[0].style.color='#2563eb'
  spec.definition.objects.push({id:'obj_curve',kind:'curve',x:'2*cos(t)',y:'2*sin(t)',z:'t/3',
    tRange:{min:0,max:6.28},samples:200,visible:true,style:{color:'#dc2626',opacity:1,wireframe:false}})
  const detail=sceneSupplement(spec,520)
  expect(detail.body).toEqual([
    {text:'Equations: z = x^2 + y^2',swatch:'#2563eb'},
    {text:'(2*cos(t), 2*sin(t), t/3)',swatch:'#dc2626'},
    {text:'Range: x ∈ [-3, 3], y ∈ [-3, 3], z ∈ [-2, 10]'},
  ])
  const svg=buildSceneCaption(spec,{x:0,y:0,width:520,height:0})
  expect(svg).toMatch(/<line x1="10"[^>]*x2="22"[^>]*stroke="#2563eb" stroke-width="2.5"/)
  expect(svg).toMatch(/<line x1="10"[^>]*x2="22"[^>]*stroke="#dc2626" stroke-width="2.5"/)
})

it('matches the original 2D printed legend inset, marker length, color and typography',async()=>{
  const {buildGraphGroup}=await import('./graphRaster.ts')
  const {createGraphSpec,createCurve}=await import('../graph/spec.ts')
  const curve=createCurve(0,'x^2');curve.style.color='#2563eb'
  const two=buildGraphGroup(createGraphSpec({curves:[curve]}),'print-match')
  const three=buildSceneCaption(scene(),{x:0,y:0,width:520,height:0})
  for(const svg of [two,three]){
    expect(svg).toMatch(/<line x1="10"[^>]*x2="22(?:\.00)?"[^>]*stroke="#2563eb" stroke-width="2.5"/)
    expect(svg).toMatch(/<text x="26(?:\.00)?"[^>]*font-family="Helvetica, Arial, sans-serif"/)
    expect(svg).toContain('stroke="#cbd5e1"')
    expect(svg).toContain('rx="10"')
  }
})
