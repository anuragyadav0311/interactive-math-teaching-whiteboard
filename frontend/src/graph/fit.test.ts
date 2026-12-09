import { describe, expect, it } from 'vitest'
import type { GraphView } from '../types/graph.ts'
import {
  fitViewToContent,
  hasEqualScale,
  unitsPerPixelX,
  unitsPerPixelY,
} from './fit.ts'

/** A card that is wider than it is tall, which is the case that exposed the bug. */
const PLOT = { width: 360, height: 240 }

const view = (overrides: Partial<GraphView> = {}): GraphView => ({
  xMin: -10, xMax: 10, yMin: -10, yMax: 10,
  showAxes: true, showGrid: true, showAxisLabels: true, showLegend: true, lockAspect: true,
  ...overrides,
})

const fit = (content, options: { equalScale?: boolean; plot?: typeof PLOT; base?: GraphView } = {}) =>
  fitViewToContent({
    view: options.base ?? view(),
    content,
    plot: options.plot ?? PLOT,
    equalScale: options.equalScale ?? true,
    padding: 0,
  })

describe('equal pixels per unit', () => {
  it('fits a line through the origin so its slope is not distorted', () => {
    // y = x over the visible domain has the same span on both axes.
    const fitted = fit({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    // The plot is wider than tall, so showing the same 20 units on both axes
    // would squeeze x. The x window expands to 3:2 to match the plot, which is
    // what makes y = x come out at 45°.
    expect(fitted.xMax - fitted.xMin).toBeGreaterThan(fitted.yMax - fitted.yMin)
  })

  it('does not crop content when the wider axis is the constraint', () => {
    const content = { xMin: -10, xMax: 10, yMin: -30, yMax: 30 }
    const fitted = fit(content)
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    expect(fitted.yMin).toBeLessThanOrEqual(content.yMin)
    expect(fitted.yMax).toBeGreaterThanOrEqual(content.yMax)
    expect(fitted.xMin).toBeLessThanOrEqual(content.xMin)
    expect(fitted.xMax).toBeGreaterThanOrEqual(content.xMax)
  })

  it('keeps a steep line visible and square', () => {
    const content = { xMin: -1, xMax: 1, yMin: -50, yMax: 50 }
    const fitted = fit(content)
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    expect(fitted.yMin).toBeLessThanOrEqual(-50)
    expect(fitted.yMax).toBeGreaterThanOrEqual(50)
  })

  it('gives a constant function a usable window instead of a zero-height one', () => {
    const fitted = fit({ xMin: -10, xMax: 10, yMin: 3, yMax: 3 })
    expect(fitted.yMax - fitted.yMin).toBeGreaterThan(0)
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
  })

  it('frames a circle so its branches stay equal', () => {
    // Upper and lower branches of a circle of radius 4: same span on both axes.
    const fitted = fit({ xMin: -4, xMax: 4, yMin: -4, yMax: 4 })
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    const x = unitsPerPixelX(fitted, PLOT)
    const y = unitsPerPixelY(fitted, PLOT)
    expect(Math.abs(x - y) / Math.max(x, y)).toBeLessThan(1e-9)
  })

  it('is stable: fitting twice changes nothing', () => {
    const once = fit({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })
    const twice = fit({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, { base: once })
    expect(twice).toEqual(once)
  })

  it('is stable across several fits', () => {
    let current = view()
    const content = { xMin: -2, xMax: 7, yMin: -1, yMax: 12 }
    for (let index = 0; index < 5; index += 1) {
      current = fit(content, { base: current })
    }
    const reference = fit(content)
    expect(current.xMin).toBeCloseTo(reference.xMin, 9)
    expect(current.yMax).toBeCloseTo(reference.yMax, 9)
  })
})

describe('independent axis scaling is available and explicit', () => {
  it('fills the plot on both axes when asked', () => {
    const content = { xMin: -10, xMax: 10, yMin: -10, yMax: 10 }
    const fitted = fit(content, { equalScale: false })
    expect(fitted.xMin).toBeCloseTo(-10, 9)
    expect(fitted.xMax).toBeCloseTo(10, 9)
    expect(fitted.yMin).toBeCloseTo(-10, 9)
    expect(fitted.yMax).toBeCloseTo(10, 9)
    // And it really does distort: a 45° line is drawn flatter.
    expect(hasEqualScale(fitted, PLOT)).toBe(false)
  })
})

describe('the scale relation', () => {
  it('reports equal scale for a window shaped like the plot', () => {
    const shaped = view({ xMin: -9, xMax: 9, yMin: -6, yMax: 6 })
    expect(hasEqualScale(shaped, PLOT)).toBe(true)
  })

  it('reports unequal scale for the window the old fit produced', () => {
    // x and y spans equal on a 3:2 plot: 20 units across 360 px, 20 down 240 px.
    const old = view({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })
    expect(hasEqualScale(old, PLOT)).toBe(false)
  })
})

describe('the curves from the M8.U2 acceptance list', () => {
  it('keeps y = 2x twice as steep as y = x after a fit', () => {
    // Screen slope = (mathematical slope × px per y-unit) / (px per x-unit).
    // Under equal scale that is the mathematical slope itself, so 2 must stay
    // twice 1 rather than being flattened or exaggerated by the window shape.
    const fitted = fit({ xMin: -10, xMax: 10, yMin: -20, yMax: 20 })
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    const screenSlope = (slope: number) =>
      (slope / unitsPerPixelY(fitted, PLOT)) / (1 / unitsPerPixelX(fitted, PLOT))
    expect(screenSlope(2)).toBeCloseTo(2 * screenSlope(1), 9)
    expect(screenSlope(1)).toBeCloseTo(1, 9)
  })

  it('fits a restricted curve using only its drawn extent', () => {
    // y = x^2 restricted to [0, 2] draws from (0,0) to (2,4); the fit must not
    // reserve room for the parts that are not drawn.
    const fitted = fit({ xMin: 0, xMax: 2, yMin: 0, yMax: 4 })
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    expect(fitted.xMin).toBeLessThanOrEqual(0)
    expect(fitted.xMax).toBeGreaterThanOrEqual(2)
    expect(fitted.yMin).toBeLessThanOrEqual(0)
    expect(fitted.yMax).toBeGreaterThanOrEqual(4)
  })
})

describe('the remaining acceptance cases (M8.U2)', () => {
  it('frames a function of small values without collapsing to a line', () => {
    // y = 0.01x over -10..10: the content is 0.2 units tall, so the window must keep
    // an equal scale and still be a window rather than a degenerate ribbon.
    const fitted = fit({ xMin: -10, xMax: 10, yMin: -0.1, yMax: 0.1 })
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    expect(fitted.yMax - fitted.yMin).toBeGreaterThan(0)
    expect(fitted.xMax).toBeGreaterThanOrEqual(10)
  })

  it('frames a function of large values without cropping it', () => {
    const fitted = fit({ xMin: -10, xMax: 10, yMin: -1000, yMax: 1000 })
    expect(hasEqualScale(fitted, PLOT)).toBe(true)
    expect(fitted.yMin).toBeLessThanOrEqual(-1000)
    expect(fitted.yMax).toBeGreaterThanOrEqual(1000)
  })

  it('keeps a vertical asymptote finite at the edge of the numeric budget', () => {
    // Content already clipped to the budget, as the sampler cuts it. Equal scale
    // would need an x span of ±1.5e6, past the 1e6 domain limit, so the honest
    // outcome here is a finite window inside the budget rather than a distorted one
    // drawn outside it; both axes are documented as bounded, not infinite.
    const fitted = fit({ xMin: -5, xMax: 5, yMin: -1e6, yMax: 1e6 })
    expect(Number.isFinite(fitted.xMin) && Number.isFinite(fitted.yMax)).toBe(true)
    expect(Math.abs(fitted.xMin)).toBeLessThanOrEqual(1_000_000)
    expect(Math.abs(fitted.yMax)).toBeLessThanOrEqual(2_000_000)
  })
})
