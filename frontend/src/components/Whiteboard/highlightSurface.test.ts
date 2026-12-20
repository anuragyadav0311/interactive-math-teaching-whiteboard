import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { laserGestureTarget } from './laserTrail.ts'
import { appendHighlightPoint, graphPlacements, strokeAboveGraph, MAX_HIGHLIGHT_POINTS } from '../../graph/boardStrokes.ts'
import { createGraphSpec } from '../../graph/spec.ts'
import { createDefaultScene3D } from '../../graph3d/spec.ts'
import { createBoardHighlightDraft } from '../../graph/boardHighlightDraft.ts'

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

  it('lets only writable equation buttons take hits while the equation card draws through', () => {
    expect(cssRule(css, '.equation-board-layer.is-passthru .equation-card')).toMatch(/pointer-events:\s*none/)
    const controls = cssRule(css, '.equation-board-layer.is-passthru .equation-card.is-editable .equation-card-toolbar button')
    expect(controls).toMatch(/pointer-events:\s*auto/)
    expect(cssRule(css, '.equation-card.is-readonly')).toMatch(/pointer-events:\s*none/)
    expect(wrapper).toMatch(/<EquationBoardLayer\b[^>]*canWrite=\{canEdit && !viewModeEnabled\}/)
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

describe('M8.S3 highlighter geometry', () => {
  it('preserves start, bends and live head when a long stroke hits the point cap', () => {
    let points: { x: number; y: number }[] = [{ x: 0, y: 0 }]
    for (let index = 1; index <= 160; index += 1) {
      points = appendHighlightPoint(
        points,
        { x: index, y: Math.round(Math.sin(index / 5) * 10) },
        0.5,
        100,
      )
    }
    expect(points.length).toBeLessThanOrEqual(100)
    expect(points[0]).toEqual({ x: 0, y: 0 })
    // The tail is the real, latest point — not a repeatedly overwritten one.
    expect(points[points.length - 1].x).toBe(160)
    expect(points[80].x).toBeGreaterThan(0)
  })

  it('drops duplicate pointer samples closer than the minimum distance', () => {
    const first = [{ x: 0, y: 0 }]
    const same = appendHighlightPoint(first, { x: 0.5, y: 0 }, 2)
    expect(same).toBe(first)
  })

  it('never exceeds the server point cap for a stroke', () => {
    let points: { x: number; y: number }[] = [{ x: 0, y: 0 }]
    for (let index = 1; index <= MAX_HIGHLIGHT_POINTS + 300; index += 1) {
      points = appendHighlightPoint(points, { x: index * 3, y: index % 7 }, 1)
    }
    expect(points.length).toBe(MAX_HIGHLIGHT_POINTS)
    expect(points[0]).toEqual({ x: 0, y: 0 })
    expect(points.at(-1)?.x).toBe((MAX_HIGHLIGHT_POINTS + 300) * 3)
  })
})

describe('M8.S3 tool-state, laser and layering wiring', () => {
  it('keeps the blank-board highlighter independent of graph attachment', () => {
    const classroom = read('pages/ClassroomPage.tsx')
    expect(classroom).toContain("isHighlightActive={tool === 'highlighter' && canViewerHighlight}")
    expect(classroom).not.toContain("isHighlightActive={tool === 'highlighter' && canViewerHighlight && attachment2D")
  })

  it('marks the parked native Hand echo instead of showing a second selected tool', () => {
    const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
    expect(wrapper).toContain("canEdit && tool === 'highlighter' ? 'native-tool-echo' : ''")
    expect(wrapper).toContain('data-active-tool={tool}')
    const css = read('App.css')
    expect(css).toContain('.whiteboard.native-tool-echo .excalidraw .ToolIcon .ToolIcon_type_radio:checked')
  })

  it('commits highlighter strokes by operation instead of a stale whole list', () => {
    const overlay = read('components/Whiteboard/HighlightOverlay.tsx')
    expect(overlay).not.toContain('slice(0, 499)')
    expect(overlay).toContain('onAddMyStroke')
    const classroom = read('pages/ClassroomPage.tsx')
    expect(classroom).toContain('sendHighlightStrokeAdd(stroke)')
  })

  it('relays and renders remote laser trails independently of hide-others', () => {
    const classroom = read('pages/ClassroomPage.tsx')
    expect(classroom).toContain("event.type === 'LASER_POINTS'")
    expect(classroom).toContain('remoteLaserTrails={remoteLaserTrails}')
    expect(classroom).not.toContain('scenePointers={showClassHighlights ?')
    const laser = read('components/Whiteboard/BoardLaserOverlay.tsx')
    expect(laser).toContain('data-remote-laser')
    expect(laser).toContain('onGesturePoints')
    expect(laser).toContain('MAX_BATCH_POINTS')
  })

  it('projects only stroke geometry deliberately drawn at the current graph placement', () => {
    const graph = createGraphSpec({ placement: { x: 100, y: 100, width: 360, height: 280, zIndex: 1 } })
    const points = [{ x: 90, y: 200 }, { x: 500, y: 210 }]
    const stroke = { points, aboveGraphs: graphPlacements([graph]) }
    expect(strokeAboveGraph({ points }, graph)).toBe(false)
    expect(strokeAboveGraph(stroke, graph)).toBe(true)
    expect(strokeAboveGraph(stroke, { ...graph, placement: { ...graph.placement, x: 101 } })).toBe(false)
    expect(strokeAboveGraph(stroke, { ...graph, view: { ...graph.view, xMin: -50 } })).toBe(true)
    expect(strokeAboveGraph(stroke, { ...graph, id: 'unrelated' })).toBe(false)
    expect(strokeAboveGraph({ ...stroke, points: [{ x: 0, y: 0 }] }, graph)).toBe(false)
  })

  it('projects transient board highlights at a known 3D placement without changing native pen targets', () => {
    const scene = createDefaultScene3D({ x: 100, y: 100, zIndex: 1 })
    const points = [{ x: 90, y: 200 }, { x: 500, y: 210 }]
    expect(graphPlacements([scene])).toEqual([])
    const placements = graphPlacements([scene], 'highlight')
    expect(placements.map(entry => entry.graphId)).toEqual([scene.id])
    const stroke = { points, aboveGraphs: placements }
    expect(strokeAboveGraph(stroke, scene)).toBe(true)
    expect(strokeAboveGraph(stroke, { ...scene, id: 'new-scene' })).toBe(false)
    expect(strokeAboveGraph(stroke, { ...scene, placement: { ...scene.placement, x: 101 } })).toBe(false)
  })

  it('publishes one board-scoped live draft and removes it on cancellation without another gesture', () => {
    const active = createBoardHighlightDraft()
    const otherBoard = createBoardHighlightDraft()
    const observed: (string | undefined)[] = []
    const stop = active.subscribe(() => observed.push(active.get()?.id))
    const stroke = { id: 'ordinary-highlight', points: [{ x: 0, y: 0 }], color: '#facc15', width: 14 }
    active.set(stroke)
    active.set(stroke)
    expect(otherBoard.get()).toBeNull()
    active.set(null)
    stop()
    active.set(stroke)
    expect(observed).toEqual([stroke.id, undefined])
  })
})
