import { describe, expect, it, vi } from 'vitest'
import {
  buildGraphGroup,
  buildGraphOverlaySvg,
  graphBounds,
  unsupportedGraphs,
} from './graphRaster.ts'
import { createCurve, createGraphSpec } from '../graph/spec.ts'
import type { AnyGraphSpec, GraphSpec } from '../types/graph.ts'

// `exportLesson.ts` pulls in the board renderer for its bounds helper; the graph
// overlay itself is DOM-free. Mocking keeps this test about the overlay.
vi.mock('@excalidraw/excalidraw', () => ({
  exportToCanvas: vi.fn(async () => null),
  getCommonBounds: vi.fn(() => [0, 0, 100, 100]),
}))

const { resolveExportTarget } = await import('./exportLesson.ts')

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
