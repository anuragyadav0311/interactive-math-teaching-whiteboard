import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Regression guards for the M5 highlight-surface fix.
 *
 * The defect: `.highlight-overlay-svg` sat at `z-index: 5`, above Excalidraw's
 * own floating UI (canvas buttons are 3, layer UI is 4). While highlight mode
 * captured pointer events it therefore swallowed every click aimed at
 * Excalidraw's drawing toolbar — verified in a real browser with
 * `document.elementFromPoint`, which returned the overlay instead of the tool.
 *
 * These tests pin the two properties that prevent it coming back:
 *   1. the overlay stacks below every vendor control, and
 *   2. the overlay lives inside the canvas host, which contains no app chrome.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

/** Body of a CSS rule by exact selector, e.g. `.highlight-overlay-svg { … }`. */
function cssRule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `missing CSS rule for ${selector}`).not.toBeNull()
  return match![1]
}

const css = read('App.css')
const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')

/** Excalidraw 0.18.1 z-index ladder, from its shipped stylesheet. */
const VENDOR_CANVAS = 1
const VENDOR_CANVAS_BUTTONS = 3
const VENDOR_LAYER_UI = 4

describe('highlight overlay stacking', () => {
  const rule = cssRule(css, '.highlight-overlay-svg')

  it('sits above the drawing canvas', () => {
    const z = Number(rule.match(/z-index:\s*(-?\d+)/)?.[1])
    expect(z).toBeGreaterThan(VENDOR_CANVAS)
  })

  it('sits below Excalidraw canvas buttons, so its toolbar wins hit-testing', () => {
    const z = Number(rule.match(/z-index:\s*(-?\d+)/)?.[1])
    expect(z).toBeLessThan(VENDOR_CANVAS_BUTTONS)
    expect(z).toBeLessThan(VENDOR_LAYER_UI)
  })

  it('does not capture pointer events unless highlighting is active', () => {
    expect(rule).toMatch(/pointer-events:\s*none/)
    const interactive = cssRule(css, '.highlight-overlay-svg.is-interactive')
    expect(interactive).toMatch(/pointer-events:\s*auto/)
  })

  it('clips strokes to the board surface', () => {
    expect(rule).toMatch(/overflow:\s*hidden/)
    expect(rule).toMatch(/inset:\s*0/)
  })
})

describe('highlight overlay is confined to the canvas host', () => {
  const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
  const hostStart = wrapper.indexOf('whiteboard-canvas-host')
  const insideHost = wrapper.slice(hostStart)

  it('renders the overlay inside the canvas host', () => {
    expect(hostStart).toBeGreaterThan(-1)
    expect(insideHost).toContain('<HighlightOverlay')
  })

  it('keeps application chrome out of the highlight region', () => {
    for (const chrome of [
      'classroom-header',
      'math-toolbar',
      'classroom-sidebar',
      'site-header',
      'skip-link',
      'dialog',
    ]) {
      expect(insideHost).not.toContain(chrome)
    }
  })

  it('mounts the overlay exactly once, from the wrapper', () => {
    expect(wrapper.match(/<HighlightOverlay/g)?.length).toBe(1)
    expect(read('pages/ClassroomPage.tsx')).not.toContain('<HighlightOverlay')
  })
})

describe('the mathematics island can never sit inside the highlight surface', () => {
  const page = read('pages/ClassroomPage.tsx')

  it('renders the island once, above the highlight overlay', () => {
    // The island is app chrome in the board column, which stacks above the
    // highlight overlay — so it can never be swallowed by it, and it is not a
    // second full-width toolbar. One instance serves writer and reader alike;
    // the vendor render slot receives nothing.
    expect(page.match(/<BoardMathToolbar/g)?.length).toBe(1)
    expect(page).toMatch(/<div className="math-toolbar-standalone">\s*<BoardMathToolbar/)
    expect(page).toContain('mathTools={null}')
    expect(wrapper).toContain('renderTopRightUI')
    expect(page).not.toContain('<BoardToolbar')
  })

  it('never floats the island with a fixed position over the board', () => {
    const rule = cssRule(css, '.math-toolbar')
    expect(rule).not.toMatch(/position:\s*(absolute|fixed)/)
  })
})
