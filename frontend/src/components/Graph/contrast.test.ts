import { describe, expect, it } from 'vitest'
import { CURVE_COLORS } from '../../graph/spec.ts'

/**
 * Contrast, computed rather than asserted.
 *
 * The plot is a paper surface with fixed ink, so the ratios do not depend on the
 * app theme: the card around it follows the theme, the plot does not. Thresholds
 * are WCAG 2.1: 4.5:1 for text, 3:1 for graphical objects that carry meaning
 * (curves, axes).
 */

function channel(value: number): number {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '')
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a: string, b: string): number {
  const first = luminance(a)
  const second = luminance(b)
  const lighter = Math.max(first, second)
  const darker = Math.min(first, second)
  return (lighter + 0.05) / (darker + 0.05)
}

const PAPER = '#ffffff'
const AXIS = '#4b5563' // matches scene.ts AXIS_COLOR
const LABEL = '#4b5563' // matches scene.ts LABEL_COLOR
const GRID = '#e5e7eb' // matches scene.ts GRID_COLOR

describe('text on the plot', () => {
  it('tick labels meet 4.5:1', () => {
    expect(contrast(LABEL, PAPER)).toBeGreaterThanOrEqual(4.5)
  })

  it('the axis line meets 3:1 against the paper', () => {
    expect(contrast(AXIS, PAPER)).toBeGreaterThanOrEqual(3)
  })

  it('the grid is visible but subordinate to the axes', () => {
    const grid = contrast(GRID, PAPER)
    expect(grid).toBeGreaterThan(1.2)
    expect(grid).toBeLessThan(contrast(AXIS, PAPER))
  })
})

describe('curve colours', () => {
  for (const colour of CURVE_COLORS) {
    it(`${colour} meets 3:1 against the paper`, () => {
      expect(contrast(colour, PAPER)).toBeGreaterThanOrEqual(3)
    })

    it(`${colour} is distinguishable from the grid`, () => {
      expect(contrast(colour, GRID)).toBeGreaterThanOrEqual(2.4)
    })
  }

  it('no two curve colours are the same', () => {
    expect(new Set(CURVE_COLORS).size).toBe(CURVE_COLORS.length)
  })
})
