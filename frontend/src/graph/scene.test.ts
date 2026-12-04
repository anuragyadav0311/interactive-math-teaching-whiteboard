import { describe, expect, it } from 'vitest'
import { buildScene, formatTick, niceStep } from './scene.ts'
import { sampleGraph } from './sampler.ts'
import { createCurve, createGraphSpec } from './spec.ts'
import type { GraphSpec } from '../types/graph.ts'

/**
 * Rendering correctness without a browser.
 *
 * The scene is a pure function of (spec, samples, size), so the things a
 * screenshot can only hint at — path count, gaps, clipping, tick values — are
 * asserted directly.
 */

function sceneFor(
  expressions: string[],
  overrides: Partial<GraphSpec> = {},
  size = { width: 480, height: 360 },
) {
  const base = createGraphSpec()
  const spec: GraphSpec = {
    ...base,
    ...overrides,
    definition: {
      ...base.definition,
      curves: expressions.map((expression, index) =>
        createCurve(index, expression, { id: `cur_${index}` }),
      ),
      ...(overrides.definition ?? {}),
    },
  }
  return { spec, scene: buildScene(spec, sampleGraph(spec, size.width), size) }
}

describe('paths', () => {
  it('draws one path per contiguous run', () => {
    const { scene } = sceneFor(['sin(x)'])
    expect(scene.paths).toHaveLength(1)
    expect(scene.paths[0].d.startsWith('M')).toBe(true)
  })

  it('draws two paths for 1/x, so the asymptote is a gap not a line', () => {
    const { scene } = sceneFor(['1/x'])
    expect(scene.paths).toHaveLength(2)
  })

  it('draws one path per visible curve', () => {
    const { scene } = sceneFor(['2x + 3', 'x^2', 'sin(x)'])
    expect(scene.paths).toHaveLength(3)
    expect(new Set(scene.paths.map((path) => path.stroke)).size).toBe(3)
  })

  it('omits hidden curves and says so through the legend', () => {
    const base = createGraphSpec()
    const spec: GraphSpec = {
      ...base,
      definition: {
        ...base.definition,
        curves: [
          createCurve(0, 'x^2', { id: 'cur_a' }),
          createCurve(1, 'sin(x)', { id: 'cur_b', visible: false }),
        ],
      },
    }
    const scene = buildScene(spec, sampleGraph(spec, 480), { width: 480, height: 360 })
    expect(scene.paths).toHaveLength(1)
    expect(scene.legend).toHaveLength(1)
  })

  it('produces finite geometry for a function with poles', () => {
    const { scene } = sceneFor(['tan(x)'])
    const numbers = scene.paths.flatMap((path) =>
      path.d
        .split(/[ML]/)
        .filter(Boolean)
        .map((pair) => pair.split(',').map(Number)),
    )
    expect(numbers.length).toBeGreaterThan(0)
    for (const [x, y] of numbers) {
      // A near-pole sample maps far outside the plot by design; the DOM clips
      // it (`clipPath`). What must never happen is NaN reaching the path data,
      // which would make the browser drop the whole subpath.
      expect(Number.isFinite(x)).toBe(true)
      expect(Number.isFinite(y)).toBe(true)
    }
  })
})

describe('axes, grid and ticks', () => {
  it('draws two axes and a grid by default', () => {
    const { scene } = sceneFor(['sin(x)'])
    expect(scene.axes).toHaveLength(2)
    expect(scene.grid.length).toBeGreaterThan(0)
    expect(scene.ticks.length).toBeGreaterThan(0)
  })

  it('honours the display toggles', () => {
    const base = createGraphSpec()
    const noChrome: GraphSpec = {
      ...base,
      view: { ...base.view, showGrid: false, showAxes: false, showLegend: false },
    }
    const scene = buildScene(noChrome, sampleGraph(noChrome, 480), {
      width: 480,
      height: 360,
    })
    expect(scene.grid).toHaveLength(0)
    expect(scene.axes).toHaveLength(0)
    expect(scene.ticks).toHaveLength(0)
    expect(scene.legend).toHaveLength(0)
    // The curve is still drawn: hiding the chrome does not hide the maths.
    expect(scene.paths).toHaveLength(1)
  })

  it('labels ticks with readable numbers', () => {
    const { scene } = sceneFor(['sin(x)'])
    const labels = scene.ticks.map((tick) => tick.text)
    expect(labels).toContain('-5')
    expect(labels).toContain('5')
    // No floating-point noise reaches the axis.
    expect(labels.every((label) => !label.includes('00000') || label.includes('e'))).toBe(true)
  })

  it('pins the axis to the plot edge when the origin is off-screen', () => {
    const base = createGraphSpec()
    const zoomed: GraphSpec = {
      ...base,
      view: { ...base.view, xMin: 5, xMax: 15, yMin: 5, yMax: 15 },
    }
    const scene = buildScene(zoomed, sampleGraph(zoomed, 480), {
      width: 480,
      height: 360,
    })
    const vertical = scene.axes[1]
    expect(vertical.x1).toBeCloseTo(scene.plot.x, 6)
  })
})

describe('empty and error states', () => {
  it('reports no content when nothing can be drawn', () => {
    const base = createGraphSpec()
    // sqrt(x) over a domain that is entirely negative: every sample is
    // undefined, so there is no run and the card must say so instead of showing
    // an empty axis it cannot explain.
    const empty: GraphSpec = {
      ...base,
      definition: {
        ...base.definition,
        domain: { min: -10, max: -1 },
        curves: [createCurve(0, 'sqrt(x)', { id: 'cur_a' })],
      },
      view: { ...base.view, xMin: -10, xMax: -1 },
    }
    const scene = buildScene(empty, sampleGraph(empty, 480), { width: 480, height: 360 })
    expect(scene.paths).toHaveLength(0)
    expect(scene.hasContent).toBe(false)
  })

  it('does not draw an unparseable curve', () => {
    const base = createGraphSpec()
    const broken: GraphSpec = {
      ...base,
      definition: { ...base.definition, curves: [createCurve(0, 'sin(x', { id: 'cur_a' })] },
    }
    const scene = buildScene(broken, sampleGraph(broken, 480), { width: 480, height: 360 })
    expect(scene.paths).toHaveLength(0)
  })
})

describe('helpers', () => {
  it('picks 1-2-5 steps', () => {
    expect(niceStep(20, 10)).toBe(2)
    expect(niceStep(10, 5)).toBe(2)
    expect(niceStep(1, 10)).toBeCloseTo(0.1, 10)
    expect(niceStep(0, 5)).toBe(1)
  })

  it('formats ticks without trailing noise', () => {
    expect(formatTick(0)).toBe('0')
    expect(formatTick(0.30000000000000004)).toBe('0.3')
    expect(formatTick(100000)).toBe('1e5')
  })
})
