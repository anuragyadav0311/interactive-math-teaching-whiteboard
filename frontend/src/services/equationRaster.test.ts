import { describe, expect, it } from 'vitest'
import {
  buildEquationOverlaySvg,
  measureEquationCards,
  renderEquationHtml,
} from './equationRaster.ts'

const placements = [
  { id: 'a', html: '<span class="katex">x</span>', x: 12.4, y: 30.6, scale: 1.5 },
  { id: 'b', html: '<span class="katex">y</span>', x: 200, y: 90, scale: 2 },
]

describe('equation HTML', () => {
  it('renders KaTeX for valid LaTeX', () => {
    const html = renderEquationHtml('x^2 + \\frac{1}{2}')
    expect(html).toContain('katex')
    expect(html).toContain('x')
  })

  it('returns an empty string for blank or broken input instead of throwing', () => {
    expect(renderEquationHtml('   ')).toBe('')
    // `throwOnError: false` means malformed LaTeX still renders as an error node.
    expect(renderEquationHtml('\\frac{1}{')).toContain('katex')
  })
})

describe('equation overlay SVG', () => {
  const svg = buildEquationOverlaySvg({
    width: 1000,
    height: 600,
    placements,
    css: '.katex{color:red}',
  })

  it('is empty when there is nothing to draw', () => {
    expect(
      buildEquationOverlaySvg({ width: 10, height: 10, placements: [], css: '' }),
    ).toBe('')
  })

  it('sizes the SVG to the export canvas', () => {
    expect(svg).toContain('width="1000" height="600"')
    expect(svg).toContain('viewBox="0 0 1000 600"')
    expect(svg).toContain('<foreignObject x="0" y="0" width="1000" height="600">')
  })

  it('carries the KaTeX stylesheet inline so the image needs no network', () => {
    expect(svg).toContain('<style type="text/css">')
    expect(svg).toContain('.katex{color:red}')
    // The card chrome is appended after the KaTeX rules.
    expect(svg).toContain('.m6-equation')
  })

  it('places each equation at its board position and scale', () => {
    expect(svg).toContain('left:12px;top:31px;transform:scale(1.5)')
    expect(svg).toContain('left:200px;top:90px;transform:scale(2)')
    expect(svg).toContain('<span class="katex">x</span>')
    expect(svg).toContain('<span class="katex">y</span>')
  })

  it('draws one card per equation', () => {
    expect(svg.match(/class="m6-equation"/g)).toHaveLength(2)
  })

  it('uses a fixed 4-decimal scale so the output is stable', () => {
    const stable = buildEquationOverlaySvg({
      width: 10,
      height: 10,
      placements: [{ id: 'a', html: 'x', x: 0, y: 0, scale: 1 / 3 }],
      css: '',
    })
    expect(stable).toContain('transform:scale(0.3333)')
  })
})

describe('measuring equation cards', () => {
  it('degrades to an empty map without a DOM', () => {
    // The export service falls back to an estimate when this returns nothing.
    expect(measureEquationCards([{ id: 'a', type: 'equation', latex: 'x', x: 0, y: 0, scale: 1, rotation: 0 }]).size).toBe(0)
  })

  it('does no work for an empty board', () => {
    expect(measureEquationCards([]).size).toBe(0)
  })
})
