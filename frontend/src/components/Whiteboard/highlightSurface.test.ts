import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { laserGestureTarget } from './laserTrail.ts'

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

  it('renders the island once, in the supported top-right slot above the highlight overlay', () => {
    // M8.Q4: the island is mounted once through Excalidraw's renderTopRightUI
    // slot, which stacks above the highlight overlay and below its own toolbar
    // ladder — no measured standalone position and no second full-width bar.
    expect(page.match(/<BoardMathToolbar/g)?.length).toBe(1)
    expect(page).toContain('mathTools={mathTools}')
    expect(page).not.toContain('math-toolbar-standalone')
    expect(wrapper.match(/renderTopRightUI=/g)?.length).toBe(1)
    expect(wrapper).toContain('mathTools ?? null')
    expect(page).not.toContain('<BoardToolbar')
  })

  it('never floats the island with a fixed position over the board', () => {
    const rule = cssRule(css, '.math-toolbar')
    expect(rule).not.toMatch(/position:\s*(absolute|fixed)/)
  })
})

/**
 * Regression guards for the M8.P1.1 laser fix.
 *
 * The defect: the native trail was hidden by CSS, and the replacement overlay
 * painted only while `pointerOnly` was true. A writer held the laser and saw
 * nothing (measured: 0 red pixels during a gesture). The trail also took the
 * shared pen colour on a 2D plot, so "laser" was not red there.
 */
describe('one laser trail above every surface', () => {
  const rule = cssRule(css, '.board-laser-overlay')
  const overlay = read('components/Whiteboard/BoardLaserOverlay.tsx')
  const trail = read('components/Whiteboard/laserTrail.ts')
  const graphLayer = read('components/Graph/GraphAnnotationLayer.tsx')
  const sceneLayer = read('components/Graph3D/Graph3DAnnotationLayer.tsx')

  it('stacks above the graph and equation layers without taking a pointer', () => {
    const z = Number(rule.match(/z-index:\s*(-?\d+)/)?.[1])
    expect(z).toBeGreaterThan(7)
    expect(rule).toMatch(/pointer-events:\s*none/)
  })

  it('still hides the vendor trail it replaces, so the line is never doubled', () => {
    expect(css).toContain('path[fill="red"]')
    expect(css).toContain('visibility: hidden')
    expect(trail).toContain("export const LASER_TRAIL_COLOR = '#ff0000'")
  })

  it('is enabled for every writer with permission, not only for a pointer-only participant', () => {
    expect(wrapper).toContain('enabled={canUseLaser && !viewModeEnabled}')
    expect(wrapper).toContain("active={canUseLaser && tool === 'laser'}")
    expect(wrapper).toContain("event.key.toLowerCase() !== 'k'")
    expect(wrapper).toContain("onSelectTool(tool === 'laser' ? 'select' : 'laser')")
    expect(overlay).toContain('if (!active) return')
    expect(overlay).not.toContain('pointerOnly)')
  })

  it('keeps one visible native-laser affordance by hiding both vendor affordances', () => {
    // Excalidraw 0.18.1 has no public option to remove a single tool, so the
    // overflow menu's duplicate laser item and the collaborating-room toolbar
    // LaserPointerButton are hidden by a scoped CSS adapter; the native tool
    // stays reachable through the shared rail/K contract.
    expect(css).toContain(".whiteboard .dropdown-menu [data-testid='toolbar-laser']")
    expect(css).toContain('.whiteboard .ToolIcon__LaserPointer')
  })

  it('leaves the trail painting to the overlay on a plot and in a scene', () => {
    expect(graphLayer).not.toContain('data-laser-trail')
    expect(sceneLayer).not.toContain('setLocalPointer')
    expect(sceneLayer).toContain('LASER_TRAIL_COLOR')
  })
})

describe('the laser never starts on a control', () => {
  const stubTarget = (...tokens: string[]) => ({
    closest(selector: string) {
      const matched = selector.split(',').map((part) => part.trim())
        .some((part) => tokens.includes(part))
      return matched ? {} : null
    },
  })
  const host = { contains: () => true }

  it('accepts the plot and the blank board', () => {
    expect(laserGestureTarget(stubTarget('.graph-canvas-svg'), host)).toBe(true)
    expect(laserGestureTarget(stubTarget('canvas', '.excalidraw__canvas'), host)).toBe(true)
  })

  it('refuses a card header, a button, a slider and a resize handle', () => {
    expect(laserGestureTarget(stubTarget('.graph-card-header'), host)).toBe(false)
    expect(laserGestureTarget(stubTarget('button'), host)).toBe(false)
    expect(laserGestureTarget(stubTarget('[role="slider"]'), host)).toBe(false)
    expect(laserGestureTarget(stubTarget('.graph-resize-handle'), host)).toBe(false)
  })

  it('leaves an expanded graph to its own overlay', () => {
    expect(laserGestureTarget(stubTarget('.expanded-view', '.expanded-view-body'), host)).toBe(false)
    expect(laserGestureTarget(
      stubTarget('.expanded-view-body', '.graph-canvas-svg'),
      host,
      { dialog: true },
    )).toBe(true)
    expect(laserGestureTarget(stubTarget('.expanded-view'), host, { dialog: true })).toBe(false)
  })

  it('never starts outside the host it paints on', () => {
    expect(laserGestureTarget(stubTarget('.graph-canvas-svg'), { contains: () => false })).toBe(false)
    expect(laserGestureTarget(null, host)).toBe(false)
  })
})
