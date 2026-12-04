import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ThemeContext } from '../../store/themeContext.ts'
import GradientASCII from './GradientASCII.tsx'
import { PageBackdrop } from './PageBackdrop.tsx'

/**
 * The backdrop must be inert.
 *
 * These render in Node, where `canvas.getContext('webgl2')` returns null — the
 * same path a browser without WebGL2 takes. If that path threw, the sign-in page
 * would crash on an old machine instead of simply losing a decoration.
 */

const noop = () => {}

function withTheme(theme: 'light' | 'dark', child: ReturnType<typeof h>) {
  return renderToStaticMarkup(
    h(ThemeContext.Provider, { value: { theme, toggleTheme: noop } }, child),
  )
}

describe('GradientASCII', () => {
  it('renders a canvas without WebGL and does not throw', () => {
    const markup = renderToStaticMarkup(h(GradientASCII, {}))
    expect(markup).toContain('<canvas')
    expect(markup).toContain('gradient-ascii-container')
  })

  it('is hidden from assistive technology', () => {
    const markup = renderToStaticMarkup(h(GradientASCII, {}))
    // Both the wrapper and the canvas are decorative.
    expect(markup.match(/aria-hidden="true"/g)?.length).toBe(2)
  })

  it('accepts every documented prop without crashing', () => {
    const markup = renderToStaticMarkup(
      h(GradientASCII, {
        colors: ['#000000', '#ffffff'],
        shape: 'eclipse',
        characters: ' .#',
        cellSize: 24,
        density: 0.3,
        glow: 0,
        mouseInteraction: false,
        clickEffect: 'none',
        quality: 'static',
        maxFps: 15,
        maxPixelRatio: 1,
      }),
    )
    expect(markup).toContain('<canvas')
  })

  it('falls back to the default palette for an empty colour list', () => {
    // An empty array would otherwise divide by zero inside the shader ramp.
    expect(() => renderToStaticMarkup(h(GradientASCII, { colors: [] }))).not.toThrow()
  })
})

describe('PageBackdrop', () => {
  it('renders one backdrop layer in the light theme', () => {
    const markup = withTheme('light', h(PageBackdrop))
    expect(markup).toContain('page-backdrop')
    expect(markup).toContain('<canvas')
  })

  it('renders in the dark theme too', () => {
    expect(withTheme('dark', h(PageBackdrop))).toContain('page-backdrop')
  })

  it('is a single layer, so the app mounts it once', () => {
    // Two mounts would mean two WebGL contexts and two animation loops.
    const markup = withTheme('dark', h(PageBackdrop))
    expect(markup.match(/class="page-backdrop"/g)?.length).toBe(1)
    expect(markup.match(/<canvas/g)?.length).toBe(1)
  })
})
