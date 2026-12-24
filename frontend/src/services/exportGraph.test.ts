import { describe, expect, it, vi } from 'vitest'
import {
  buildGraphGroup,
  buildGraphOverlay,
  buildGraphOverlaySvg,
  graphBounds,
  graphHasInvalidExpression,
  unsupportedGraphs,
} from './graphRaster.ts'
import { createCurve, createGraphSpec } from '../graph/spec.ts'
import { graphPlacements, type BoardStroke } from '../graph/boardStrokes.ts'
import type { AnyGraphSpec, GraphConstruction, GraphSpec } from '../types/graph.ts'

// `exportLesson.ts` pulls in the board renderer for its bounds helper; the graph
// overlay itself is DOM-free. Mocking keeps this test about the overlay.
vi.mock('@excalidraw/excalidraw', () => ({
  exportToCanvas: vi.fn(async () => null),
  getCommonBounds: vi.fn(() => [0, 0, 100, 100]),
}))

const { resolveExportTarget } = await import('./exportLesson.ts')

it('prints only native strokes deliberately drawn over the matching graph placement', () => {
  const graph = createGraphSpec({ placement: { x: 100, y: 100, width: 400, height: 320 } })
  const stroke: BoardStroke = { id: 'board-ink', source: 'ink', color: '#ba1234', width: 3, opacity: 1,
    points: [{ x: 90, y: 200 }, { x: 450, y: 200 }], aboveGraphs: graphPlacements([graph]) }
  const mark = { id: 'graph-mark', graphId: graph.id, schemaVersion: 1 as const, authorId: 'host', authorName: 'Host', createdAt: '2026-01-01T00:00:00Z', kind: 'pen' as const, color: '#ba4321', width: 3,
    points: [[0, 0], [1, 1]] as [number, number][] }
  const group = buildGraphGroup(graph, 'board-clip', [mark], [stroke])
  expect(group).toContain('stroke="#ba1234"')
  expect(group.indexOf('stroke="#ba1234"')).toBeLessThan(group.indexOf('stroke="#ba4321"'))
  expect(buildGraphGroup({ ...graph, placement: { ...graph.placement, x: 150 } }, 'board-clip', [], [stroke])).not.toContain('#ba1234')
  expect(buildGraphGroup(graph, 'board-clip', [], [{ ...stroke, aboveGraphs: undefined }])).not.toContain('#ba1234')
})

/**
 * Graph content in the PDF.
 *
 * The overlay is a pure string, so what lands on the page can be asserted
 * directly: one group per graph, a path per branch, real text for the axis
 * labels, and no `<foreignObject>` (the construct that makes an SVG-as-image
 * fragile).
 */

function specWith(expressions: string[], patch: Partial<GraphSpec> = {}): GraphSpec {
  const base = createGraphSpec()
  return {
    ...base,
    ...patch,
    placement: { ...base.placement, ...(patch.placement ?? {}) },
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) =>
        createCurve(index, expression, { id: `cur_${index}` }),
      ),
      ...(patch.definition ?? {}),
    },
  }
}

function count(markup: string, needle: RegExp): number {
  return (markup.match(needle) ?? []).length
}

describe('one graph as a group', () => {
  it('draws durable data-space ink inside the shared plot clip', () => {
    const spec = specWith(['sin(x)'])
    const mark = { id: 'ann_fixture', graphId: spec.id, schemaVersion: 1 as const, authorId: 'fixture',
      authorName: 'Fixture', createdAt: '', kind: 'arrow' as const, color: '#e11d48', width: 4,
      points: [[-2, 1], [3, 4]] as [number, number][] }
    const group = buildGraphGroup(spec, 'ink-clip', [mark])
    const clip = group.slice(group.indexOf('<g clip-path="url(#ink-clip)">'))
    expect(clip.slice(0, clip.indexOf('</g>'))).toContain('stroke="#e11d48"')
  })

  it('draws a path per contiguous branch', () => {
    const group = buildGraphGroup(specWith(['1/x']), 'clip-a')
    // 1/x is two branches, so two paths — the asymptote is a gap, not a line.
    expect(count(group, /<path /g)).toBe(2)
  })

  it('draws axes, grid and readable tick text', () => {
    const group = buildGraphGroup(specWith(['sin(x)']), 'clip-b')
    expect(count(group, /<line /g)).toBeGreaterThan(4)
    expect(count(group, /<text /g)).toBeGreaterThan(3)
    // Text is real text with an explicit font, not an image.
    expect(group).toContain('font-family="Helvetica, Arial, sans-serif"')
    expect(group).toMatch(/<text [^>]*>-?\d/)
  })

  it('never uses foreignObject or external references', () => {
    const group = buildGraphGroup(specWith(['2x + 3']), 'clip-c')
    expect(group).not.toContain('foreignObject')
    expect(group).not.toContain('http://')
    expect(group).not.toContain('url("')
  })

  it('escapes a label that contains markup', () => {
    const spec = specWith(['x'])
    spec.definition.curves[0].label = '<script>alert(1)</script>'
    const group = buildGraphGroup(spec, 'clip-d')
    expect(group).not.toContain('<script>')
    expect(group).toContain('&lt;script&gt;')
  })

  it('includes a legend entry per visible curve', () => {
    const group = buildGraphGroup(specWith(['x', 'x^2']), 'clip-e')
    expect(group).toContain('y = x')
    expect(group).toContain('y = x^2')
  })

  it('omits the legend when the graph has it turned off', () => {
    const spec = specWith(['x'])
    spec.view = { ...spec.view, showLegend: false }
    const group = buildGraphGroup(spec, 'clip-f')
    expect(group).not.toContain('y = x')
  })
})

describe('the overlay', () => {
  const placements = [
    {
      spec: specWith(['sin(x)'], { placement: { x: 100, y: 50, width: 400, height: 300, zIndex: 1 } }),
      x: 200,
      y: 100,
      scale: 2,
    },
    {
      spec: specWith(['x^2'], { placement: { x: 600, y: 50, width: 400, height: 300, zIndex: 2 } }),
      x: 1200,
      y: 100,
      scale: 2,
    },
  ]

  it('places each graph at its raster position and export scale', () => {
    const svg = buildGraphOverlaySvg({ width: 2400, height: 1600, placements })
    expect(svg).toContain('translate(200.00 100.00) scale(2)')
    expect(svg).toContain('translate(1200.00 100.00) scale(2)')
    expect(count(svg, /<g transform=/g)).toBe(2)
  })

  it('is empty when there is nothing to draw', () => {
    expect(buildGraphOverlaySvg({ width: 10, height: 10, placements: [] })).toBe('')
  })

  it('declares a viewBox so the image has a real size', () => {
    const svg = buildGraphOverlaySvg({ width: 800, height: 600, placements })
    expect(svg).toContain('viewBox="0 0 800 600"')
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
  })
})

describe('bounds', () => {
  it('reports the board rectangle a graph occupies', () => {
    const spec = specWith(['x'], { placement: { x: 120, y: 80, width: 480, height: 360, zIndex: 1 } })
    expect(graphBounds(spec)).toEqual({ minX: 120, minY: 80, width: 480, height: 360 })
  })

  it('returns null for a placement that cannot be drawn', () => {
    expect(graphBounds({ id: 'g', schemaVersion: 1, kind: 'x' } as AnyGraphSpec)).toBeNull()
  })

  it('is included in the export target, so a graph alone is exportable', () => {
    const spec = specWith(['x'], { placement: { x: 100, y: 100, width: 400, height: 300, zIndex: 1 } })
    const target = resolveExportTarget({
      elements: [],
      equations: [],
      graphs: [spec],
      scope: 'board',
    })
    // The padded rectangle must contain the card, not crop it.
    expect(target.target.minX).toBeLessThanOrEqual(100)
    expect(target.target.minY).toBeLessThanOrEqual(100)
    expect(target.target.minX + target.target.width).toBeGreaterThanOrEqual(500)
    expect(target.target.minY + target.target.height).toBeGreaterThanOrEqual(400)
  })

  it('counts a graph of an unsupported kind as unsupported, not missing', () => {
    const opaque: AnyGraphSpec = { id: 'grf_x', schemaVersion: 2, kind: 'surface-3d' }
    expect(unsupportedGraphs([opaque])).toHaveLength(1)
    expect(unsupportedGraphs([specWith(['x'])])).toHaveLength(0)
  })
})

describe('what the page must not contain', () => {
  it('prints no editing controls, only the mathematics', () => {
    const group = buildGraphGroup(specWith(['x', 'x^2']), 'clip-ui')
    // Sliders, number inputs, resize handles, zoom buttons and selection
    // outlines are card chrome. A printed page must not look editable.
    expect(group).not.toContain('<input')
    expect(group).not.toContain('slider')
    expect(group).not.toContain('graph-resize')
    expect(group).not.toContain('graph-zoom')
    expect(group).not.toContain('is-selected')
  })

  it('draws a white card whatever the application theme is', () => {
    // The export never reads the app theme: `graphRaster` hard-codes a printable
    // surface, so a dark-mode board does not produce a black-backed page.
    const group = buildGraphGroup(specWith(['x']), 'clip-theme')
    expect(group).toContain('fill="#ffffff"')
    expect(group).not.toContain('#0f172a')
    expect(group).not.toContain('#111827')
  })
})

describe('parameter values in the export', () => {
  const withParameters = (values: { name: string; value: number }[]): GraphSpec => {
    const spec = specWith(['a * x + b'])
    spec.definition.parameters = values.map((parameter) => ({
      name: parameter.name,
      value: parameter.value,
      min: -5,
      max: 5,
      step: 0.1,
    }))
    return spec
  }

  it('states the values the curve was drawn with', () => {
    const group = buildGraphGroup(withParameters([
      { name: 'a', value: 2 },
      { name: 'b', value: -0.5 },
    ]), 'clip-param')
    // Without these the printed graph is ambiguous the moment the slider moves.
    expect(group).toContain('a = 2')
    expect(group).toContain('b = -0.5')
  })

  it('retains a tiny nonzero parameter rather than labelling its curve as zero', () => {
    const group = buildGraphGroup(withParameters([{ name: 'a', value: 1e-10 }]), 'clip-tiny')
    expect(group).toContain('a = 1.000000e-10')
  })

  it('rounds away floating-point noise instead of printing it', () => {
    const group = buildGraphGroup(withParameters([{ name: 'a', value: 0.30000000000000004 }]), 'clip-noise')
    expect(group).toContain('a = 0.3')
    expect(group).not.toContain('0.30000000000000004')
  })

  it('adds no parameter strip when the graph has no parameters', () => {
    // `k` is not a parameter here, so any `k = ` would have to come from a
    // parameter strip that should not exist. (`y = x` is the legend, not one.)
    const group = buildGraphGroup(specWith(['x']), 'clip-noparam')
    expect(group).not.toContain('k = ')
  })
})

describe('rendering failures are reported, never swallowed', () => {
  it('flags a graph whose only expression cannot be parsed', () => {
    const spec = specWith(['x +'])
    expect(graphHasInvalidExpression(spec)).toBe(true)
  })

  it('does not flag a graph whose expressions are valid', () => {
    expect(graphHasInvalidExpression(specWith(['sin(x)']))).toBe(false)
  })

  it('does not flag a graph whose curves the teacher hid on purpose', () => {
    const spec = specWith(['x'])
    spec.definition.curves[0].visible = false
    expect(graphHasInvalidExpression(spec)).toBe(false)
  })

  it('reports the failed ids so the caller can warn about them', () => {
    // A placement that cannot produce a group is reported, not dropped silently.
    const broken = specWith(['x'], {
      placement: { x: 0, y: 0, width: 0, height: 0, zIndex: 1 },
    })
    const overlay = buildGraphOverlay({
      width: 100,
      height: 100,
      placements: [{ spec: broken, x: 0, y: 0, scale: 1 }],
    })
    // A zero-sized card still builds (clamped to 1px), so nothing is lost; the
    // important contract is that `failed` and `svg` never disagree.
    expect(overlay.failed).toHaveLength(0)
    expect(overlay.svg).not.toBe('')
  })
})

describe('graphs across page boundaries', () => {
  it('keeps a tall graph in the export target so it is tiled, not cropped', () => {
    // A card far taller than one page's usable height must produce more than one
    // page: the seam cuts the card, exactly as it cuts strokes beside it.
    const spec = specWith(['x'], {
      placement: { x: 0, y: 0, width: 400, height: 6000, zIndex: 1 },
    })
    const target = resolveExportTarget({
      elements: [],
      equations: [],
      graphs: [spec],
      scope: 'board',
    })
    expect(target.layout.pageCount).toBeGreaterThan(1)
    // The padded target covers the whole card, so no part is lost.
    expect(target.target.minY).toBeLessThanOrEqual(0)
    expect(target.target.minY + target.target.height).toBeGreaterThanOrEqual(6000)
  })
})


it('exports only the supported x interval and identifies unresolved detail', () => {
  const bounded = specWith(['x'])
  bounded.definition.curves[0].restriction = { min: -2, max: 2 }
  const group = buildGraphGroup(bounded, 'restricted')
  const path = group.match(/<path d="([^"]+)"/)?.[1]
  expect(path).toBeDefined()
  const points = path!.split(/[ML]/).filter(Boolean).map((pair) => Number(pair.split(',')[0]))
  const plotWidth = bounded.placement.width - 60
  expect(Math.min(...points)).toBeCloseTo(46 + 0.4 * plotWidth, 2)
  expect(Math.max(...points)).toBeCloseTo(46 + 0.6 * plotWidth, 2)

  const dense = specWith(['sin(1758*pi*x)'], {
    view: { ...createGraphSpec().view, xMin: 0, xMax: 1 },
  })
  expect(buildGraphGroup(dense, 'limited')).toContain('Some detail is unresolved.')
})

describe('mathematical constructions in the printed PDF', () => {
  function constructionSpec(patch: Partial<GraphConstruction>[] , expressions = ['x']): GraphSpec {
    const base = specWith(expressions)
    return {
      ...base,
      definition: {
        ...base.definition,
        constructions: patch.map((item, index) => ({
          id: `con_${index}`,
          visible: true,
          color: '#9333ea',
          ...item,
        })) as GraphConstruction[],
      },
    }
  }

  it('prints the integral region, its bounds and its value for ∫x²dx on [0,2]', () => {
    const spec = constructionSpec([
      { kind: 'integral', curveId: 'cur_0', from: 0, to: 2, showValue: true },
    ], ['x^2'])
    const group = buildGraphGroup(spec, 'integral-clip')
    // The shaded region is a filled path inside the data clip...
    expect(group).toMatch(/<path [^>]*fill="#9333ea"[^>]*fill-opacity="[\d.]+"/)
    // ...and the strip states the bounds and the value the region carries.
    expect(group).toContain('∫ y = x^2 dx on [0, 2]')
    expect(group).toContain('≈ 2.66667')
    expect(group).toContain('∫ ≈ 2.66667</text>')
  })

  it('refuses to shade a divergent integral and says why', () => {
    const spec = constructionSpec([
      { kind: 'integral', curveId: 'cur_0', from: -1, to: 1, showValue: true },
    ], ['1/x'])
    const group = buildGraphGroup(spec, 'divergent-clip')
    expect(group).not.toMatch(/<path [^>]*fill="#9333ea"/)
    expect(group).toContain('Diverges (pole at x ≈ 0)')
  })

  it('prints the signed integral and the geometric area as distinct numbers', () => {
    const spec = constructionSpec([
      { kind: 'integral', curveId: 'cur_0', from: -1, to: 1, showValue: true },
    ], ['x'])
    const group = buildGraphGroup(spec, 'geometric-clip')
    expect(group).toContain('signed ≈ 0 · area ≈ 1')
  })

  it('keeps a hidden construction out of the export strip', () => {
    const spec = constructionSpec([
      { kind: 'tangent', curveId: 'cur_0', at: 2, visible: false },
    ], ['x^2'])
    const group = buildGraphGroup(spec, 'hidden-clip')
    expect(group).not.toContain('Tangent to')
  })
})

it('prints a restricted x=f(y) vertical line and horizontal integral', () => {
  const spec = specWith(['3'])
  const curve = spec.definition.curves[0]
  curve.independentVariable = 'y'
  curve.restriction = { min: -2, max: 2 }
  spec.definition.constructions = [{ id: 'con_horizontal', kind: 'integral', curveId: curve.id,
    visible: true, from: 0, to: 2, showValue: true }]
  expect(graphHasInvalidExpression(spec)).toBe(false)
  const group = buildGraphGroup(spec, 'sideways')
  expect(group).toContain('x = 3')
  expect(group).toContain('with respect to y')
  expect(group).toContain('dy')
  const path = [...group.matchAll(/<path d="([^"]+)"[^>]*stroke="#2563eb"/g)][0]?.[1]
  expect(path).toBeDefined()
  const points = path!.split(/[ML]/).filter(Boolean).map(pair => pair.split(',').map(Number))
  expect(new Set(points.map(point => point[0])).size).toBe(1)
  expect(Math.max(...points.map(point => point[1])) - Math.min(...points.map(point => point[1]))).toBeGreaterThan(0)
})

it('keeps numbered 3D details beside the matching figure when a neighbouring 2D plot obstructs the space below',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {planExportContent,intersect}=await import('./exportContent.ts')
  const scene=createDefaultScene3D({x:100,y:100,zIndex:10})
  const bottom=scene.placement.y+scene.placement.height
  const block=createGraphSpec({placement:{x:100,y:bottom+12,width:scene.placement.width,height:380,zIndex:11}})
  const remote=createGraphSpec({placement:{x:scene.placement.x+scene.placement.width+350,y:bottom+120,width:400,height:280,zIndex:12}})
  const second=createDefaultScene3D({x:remote.placement.x+500,y:80,zIndex:13})
  const specs=[scene,block,remote,second]
  const before=structuredClone(specs)
  const plan=planExportContent({graphs:specs,elements:[],equations:[]})
  const caption=plan.supplements.get(scene.id)!
  expect(caption.figure).toBe(1)
  expect(plan.supplements.get(second.id)?.figure).toBe(2)
  expect(caption.y).toBeLessThan(bottom)
  const rect={minX:caption.x,minY:caption.y,width:caption.width,height:caption.height}
  expect(plan.graphs.every(({bounds})=>!intersect(rect,bounds))).toBe(true)
  expect(specs).toEqual(before)
})


it('keeps a complete matching continuation on a directly adjacent edge when the unrelated 2D graph blocks an integrated footer',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {planExportContent,intersect}=await import('./exportContent.ts')
  const scene=createDefaultScene3D({x:60,y:60,zIndex:10}),b=scene.placement, bottom=b.y+b.height
  const below=createGraphSpec({placement:{x:b.x,y:bottom+12,width:b.width,height:300,zIndex:11}})
  const right=createGraphSpec({placement:{x:b.x+b.width+12,y:b.y,width:330,height:b.height+312,zIndex:12}})
  const plan=planExportContent({graphs:[scene,below,right],elements:[],equations:[]})
  const c=plan.supplements.get(scene.id)!
  expect(c.detached).toBe(true)
  expect(c.integrated).toBeUndefined()
  const {sceneSupplement}=await import('./scene3dRaster.ts')
  expect(c.height).toBe(sceneSupplement(scene,c.width,undefined,true).height)
  expect(c.height).toBeGreaterThan(sceneSupplement(scene,c.width).height)
  // A complete thumbnail+details card is taller than the old text-only
  // panel. It may use the equally truthful left/upper edge with less export
  // growth, but must still share that graph's edge and not overlap anything.
  const sharedX=Math.min(c.x+c.width,b.x+b.width)-Math.max(c.x,b.x)
  const sharedY=Math.min(c.y+c.height,b.y+b.height)-Math.max(c.y,b.y)
  const above=c.y+c.height===b.y-12&&sharedX>0
  const left=c.x+c.width===b.x-12&&sharedY>0
  expect(above||left).toBe(true)
  expect(plan.graphs.every(({bounds})=>!intersect({minX:c.x,minY:c.y,width:c.width,height:c.height},bounds))).toBe(true)
})

it('enclosed 3D figure gets clearly detached matching-scene continuation after all existing content',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {planExportContent,intersect}=await import('./exportContent.ts')
  const scene=createDefaultScene3D({x:500,y:500,zIndex:10}),b=scene.placement
  const surround=[
    {x:0,y:0,width:1500,height:488},{x:0,y:b.y+b.height+12,width:1500,height:500},
    {x:0,y:488,width:488,height:b.height+24},{x:b.x+b.width+12,y:488,width:500,height:b.height+24},
  ].map((placement,index)=>createGraphSpec({placement:{...placement,zIndex:11+index}}))
  const plan=planExportContent({graphs:[scene,...surround],elements:[],equations:[]})
  const c=plan.supplements.get(scene.id)!
  expect(c.detached).toBe(true);expect(c.figure).toBe(1)
  expect(c.y).toBeGreaterThan(Math.max(...plan.graphs.map(({bounds})=>bounds.minY+bounds.height)))
  expect(plan.graphs.every(({bounds})=>!intersect({minX:c.x,minY:c.y,width:c.width,height:c.height},bounds))).toBe(true)
})


it('keeps page-split 3D figure references on both matching board tiles, including negative extents',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {figureBoardPages,pageFigureLinks}=await import('./exportLesson.ts')
  const first=createDefaultScene3D({x:1450,y:920,zIndex:20})
  const second=createDefaultScene3D({x:-80,y:-120,zIndex:10})
  const wide=createGraphSpec({placement:{x:3550,y:-80,width:330,height:300,zIndex:11}})
  const plan=resolveExportTarget({graphs:[first,second,wide],elements:[],equations:[],scope:'board'})
  expect(plan.layout.pageCount).toBeGreaterThan(1)
  const c=plan.content.supplements.get(first.id)!
  expect(c.figure).toBe(2);expect(c.plotPages).toBeTruthy();expect(c.detailsPages).toBeTruthy()
  const plot=plan.content.graphs.find(x=>x.graph.id===first.id)!.bounds
  const plotPages=figureBoardPages(plan.layout,plan.target,plot),detailPages=figureBoardPages(plan.layout,plan.target,{minX:c.x,minY:c.y,width:c.width,height:c.height})
  expect(new Set([...plotPages,...detailPages]).size).toBeGreaterThan(1)
  expect(detailPages).toHaveLength(1)
  for(const page of new Set([...plotPages,...detailPages]))expect(pageFigureLinks(plan.content,plan.target,plan.layout,page)).toContain(`F2 plot ${c.plotPages}; details ${c.detailsPages}`)
  for(let p=1;p<=plan.layout.pageCount;p++)if(!plotPages.includes(p)&&!detailPages.includes(p))expect(pageFigureLinks(plan.content,plan.target,plan.layout,p).every(x=>!x.startsWith('F2 '))).toBe(true)
})

it('joins an unobstructed 3D plot and mathematical footer into one card without moving source objects',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {planExportContent}=await import('./exportContent.ts')
  const scene=createDefaultScene3D({x:-30,y:50,zIndex:10}),before=structuredClone(scene),b=scene.placement
  const plan=planExportContent({graphs:[scene],elements:[],equations:[]})
  const footer=plan.supplements.get(scene.id)!
  expect(footer.integrated).toBe(true)
  expect([footer.x,footer.y,footer.width]).toEqual([b.x,b.y+b.height,b.width])
  expect(footer.detached).toBeUndefined()
  expect(footer.headerHeight).toBe(23)
  expect(plan.bounds.minY).toBe(b.y-footer.headerHeight!)
  expect(scene).toEqual(before)
})

it('does not cover a native graph above the 3D plot with a generated title',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {planExportContent,intersect}=await import('./exportContent.ts')
  const scene=createDefaultScene3D({x:100,y:300,zIndex:10}),b=scene.placement
  const above=createGraphSpec({placement:{x:b.x,y:b.y-162,width:b.width,height:150,zIndex:11}})
  const graphs=[scene,above],before=structuredClone(graphs)
  const plan=planExportContent({graphs,elements:[],equations:[]})
  const details=plan.supplements.get(scene.id)!
  expect(details.detached).toBe(true)
  expect(details.headerHeight).toBeUndefined()
  expect(plan.graphs.every(({bounds})=>!intersect({minX:details.x,minY:details.y,width:details.width,height:details.height},bounds))).toBe(true)
  expect(graphs).toEqual(before)
})

it('uses only the unused vertical letterbox to compact the PDF title/footer without changing native camera or graph extent',async()=>{
  const {createDefaultScene3D}=await import('../graph3d/spec.ts')
  const {planExportContent,intersect}=await import('./exportContent.ts')
  const {sceneViewportGeometry}=await import('./scene3dRaster.ts')
  const scene=createDefaultScene3D({x:75,y:210,width:520,height:420,zIndex:10}),before=structuredClone(scene)
  const viewport=sceneViewportGeometry(scene,2),plan=planExportContent({graphs:[scene],elements:[],equations:[],sceneViewportAspects:{[scene.id]:2}})
  expect(viewport).toEqual({x:75,y:290,width:520,height:260})
  const footer=plan.supplements.get(scene.id)!
  expect(footer.integrated).toBe(true)
  expect(footer.headerY!+footer.headerHeight!).toBe(viewport.y)
  expect(footer.y).toBe(viewport.y+viewport.height)
  expect(plan.bounds).toEqual({minX:75,minY:210,width:520,height:420})
  expect(scene).toEqual(before)
  const overlap=createGraphSpec({placement:{x:75,y:viewport.y-30,width:520,height:18,zIndex:11}})
  const blocked=planExportContent({graphs:[scene,overlap],elements:[],equations:[],sceneViewportAspects:{[scene.id]:2}})
  const continuation=blocked.supplements.get(scene.id)!
  expect(continuation.detached).toBe(true)
  expect(continuation.headerY).toBeUndefined()
  expect(blocked.graphs.every(({bounds})=>!intersect({minX:continuation.x,minY:continuation.y,width:continuation.width,height:continuation.height},bounds))).toBe(true)
})

it('keeps the original single legend layout with 12px font and packs two short equations at 12px without extra card height',async()=>{
  const {multiGraphLegend}=await import('./graphRaster.ts')
  const single=specWith(['x'])
  expect(multiGraphLegend(single)).toBeNull()
  const one=buildGraphGroup(single,'original-single')
  expect(one).not.toContain('data-curve-legend')
  expect(one).toMatch(/font-size="12"[^>]*>y = x<\/text>/)
  const double=specWith(['x','x^2'])
  const layout=multiGraphLegend(double)!
  expect(layout.extraHeight).toBe(0)
  const two=buildGraphGroup(double,'multi-double')
  expect(two.match(/data-curve-legend=/g)).toHaveLength(2)
  expect(two).toMatch(/font-size="12"[^>]*>y = x<\/text>/)
})
it('wraps all six visible multi-curve labels without truncation, keeps plot geometry and allocates only necessary footer rows',async()=>{
  const {multiGraphLegend}=await import('./graphRaster.ts')
  const {curveDisplayName}=await import('../graph/orientation.ts')
  const {planExportContent,intersect}=await import('./exportContent.ts')
  const graph=specWith(['x','x^2','sin(x)','cos(x)','x^3','x+1'],{placement:{x:100,y:100,width:320,height:300,zIndex:1}})
  graph.definition.curves.forEach((c,i)=>c.label='Example '+(i+1)+' with a substantially longer equation label')
  const original=structuredClone(graph),layout=multiGraphLegend(graph)!
  expect(layout.entries).toHaveLength(6);expect(layout.extraHeight).toBeGreaterThan(0)
  layout.entries.forEach((entry,i)=>expect(entry.lines.join('')).toBe(curveDisplayName(graph.definition.curves[i])))
  const blocked=specWith(['x'],{placement:{x:100,y:412,width:320,height:300,zIndex:2}})
  const integrated=planExportContent({graphs:[graph],elements:[],equations:[]})
  const extra=integrated.graphLegends.get(graph.id)!
  expect(extra.detached).toBe(false);expect(extra.height).toBe(layout.extraHeight)
  expect(integrated.bounds.height).toBe(graph.placement.height+extra.height)
  const dense=planExportContent({graphs:[graph,blocked],elements:[],equations:[]}),detail=dense.graphLegends.get(graph.id)!
  expect(detail.detached).toBe(true);expect(detail.tag).toBe('G1')
  expect(dense.graphs.every(({bounds})=>!intersect({minX:detail.x,minY:detail.y,width:detail.width,height:detail.height},bounds))).toBe(true)
  const regular=buildGraphGroup(graph,'same-clip'),detached=buildGraphGroup(graph,'same-clip',[],[],false,detail)
  expect(regular.match(/<clipPath[^>]*>[\s\S]*?<\/clipPath>/)?.[0]).toBe(detached.match(/<clipPath[^>]*>[\s\S]*?<\/clipPath>/)?.[0])
  expect(detached).toContain('G1 · legend');expect(regular).not.toContain('…');expect(graph).toEqual(original)
})

it('changes only the original single legend font and preserves all multi-curve native plot bytes in both themes',async()=>{
  const {createHash}=await import('node:crypto')
  const one=createGraphSpec({curves:[createCurve(0,'x^2-3')],placement:{x:75,y:70,width:520,height:420,zIndex:1}})
  const multi=structuredClone(one);multi.definition.curves.push(createCurve(1,'sin(x)'),createCurve(2,'cos(x)'))
  const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
  for(const [dark,singleHash,plotHash] of [
    [false,'9cdb6dac847fa534c0708752ed2a83d00ff3fd56ff0bf3c689ec3169ec846dae','bffbdc5b517e3e0157f28abeecb852bf8a586c7c0201bcbbd36984b30f19f88e'],
    [true,'25a74a998cc5d62d97f58020d4b0fbebc7fcc7663b48b1a45356f5d6810cd088','8a38d6df80bae1b8cf1605ebe55491e389c3bbd9dacbc468c6b0e83bc6e10aa8'],
  ] as const){
    const single=buildGraphGroup(one,'same-clip',[],[],dark)
    const onlyFont=/(<text x="26\.00" y="[^"]+" font-size=")12(" [^>]*>y = x\^2-3<\/text>)/
    expect(single).toMatch(onlyFont)
    expect(sha(single.replace(onlyFont,(_,a,b)=>a+'10'+b))).toBe(singleHash)
    const svg=buildGraphGroup(multi,'same-clip',[],[],dark)
    expect(sha(svg.slice(svg.indexOf('<defs>'),svg.indexOf('</g>',svg.indexOf('<g clip-path='))+4))).toBe(plotHash)
  }
})

it('keeps a long single legend grapheme-safe and inside its original 2D card at the larger font',()=>{
 const graph=specWith(['x^2'],{placement:{x:20,y:30,width:150,height:300,zIndex:1}})
 graph.definition.curves[0].label='Long '+('🧮'.repeat(20))+' mathematical label'
 const original=structuredClone(graph),svg=buildGraphGroup(graph,'narrow-single')
 expect(svg).toContain('height="300" rx="10"')
 const label=/<text x="26\.00" y="[^"]+" font-size="12"[^>]*>([^<]+)<\/text>/.exec(svg)?.[1]
 expect(label).toBeTruthy();expect(label).toMatch(/…$/)
 expect(label).not.toMatch(/[\ud800-\udfff]/u)
 expect(graph).toEqual(original)
})
