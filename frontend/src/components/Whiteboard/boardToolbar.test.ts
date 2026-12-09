import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BoardToolbar } from './BoardToolbar.tsx'
import {
  TOOL_DEFINITIONS,
  boardToolFor,
  annotationToolFor,
  isDrawingTool,
  sceneToolFor,
} from '../../tools/drawingTools.ts'

/**
 * Regression guards for the M5 toolbar consolidation.
 *
 * Board controls used to be split between Excalidraw's floating island at the
 * top of the canvas and a separate `.classroom-tools-bar` pinned to the bottom
 * of the board column. They now live in one grouped strip at the top.
 *
 * These guards pin three things that are easy to regress:
 *   - every board control is still present, exactly once, in the toolbar;
 *   - classroom-management actions are NOT mixed into the drawing tools;
 *   - the old bottom bar is gone, so no second toolbar can reappear.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

const toolbar = read('components/Whiteboard/BoardToolbar.tsx')
const page = read('pages/ClassroomPage.tsx')
const css = read('App.css')

const noop = () => {}

/** Renders the real toolbar so assertions are about output, not source text. */
const render = (overrides: Record<string, unknown> = {}) =>
  renderToStaticMarkup(h(BoardToolbar, {
    tool: 'select',
    onSelectTool: noop,
    canUseLaser: true,
    canHighlight: true,
    canWrite: true,
    isHostView: false,
    highlightColor: '#fde047',
    highlightColors: [{ hex: '#fde047', name: 'Yellow' }],
    myStrokeCount: 0,
    showClassHighlights: true,
    totalHighlightCount: 0,
    equationCount: 0,
    graphCount: 0,
    canWriteGraphs: false,
    isFocusMode: false,
    canUndo: false,
    canRedo: false,
    undoLabel: 'Board',
    redoLabel: 'Board',
    onUndo: noop,
    onRedo: noop,
    selectedGraph: null,
    attachment2D: 'graph',
    attachment3D: 'view',
    onSelectAttachment2D: noop,
    onSelectAttachment3D: noop,
    onSelectHighlightColor: noop,
    onUndoHighlight: noop,
    onClearMyHighlights: noop,
    onToggleClassHighlights: noop,
    onClearAllHighlights: noop,
    onAddEquation: noop,
    onAddGraph: noop,
    onAddScene3D: noop,
    onToggleFocusMode: noop,
    ...overrides,
  } as never))

/** Every board control that existed before the move, and must still exist. */
const BOARD_CONTROLS = [
  '2D Board',
  'Highlighter',
  'Undo',
  'Clear (',
  'Hide class highlights',
  'Show class highlights',
  'Clear all',
  '+ Equation',
]

/** Classroom management lives in the header and roster sidebar, never here. */
const MANAGEMENT_CONTROLS = [
  'Share invite link',
  'End session',
  'Revoke All Write',
  'Admit All',
  'Allow Write',
  'Revoke Write',
  'Remove',
  'Leave',
  'Students (',
]

describe('board toolbar inventory', () => {
  it('keeps every board control', () => {
    for (const label of BOARD_CONTROLS) {
      expect(toolbar, `toolbar is missing "${label}"`).toContain(label)
    }
  })

  it('does not mix classroom management into the drawing tools', () => {
    for (const label of MANAGEMENT_CONTROLS) {
      expect(toolbar, `"${label}" belongs to the header or roster`).not.toContain(label)
    }
  })

  it('labels the region and groups the controls', () => {
    expect(toolbar).toContain('role="region"')
    expect(toolbar).toContain('aria-label="Board tools"')
    // One group per concern: mode, highlight options, class highlights, equations.
    expect(toolbar.match(/role="group"/g)?.length ?? 0).toBeGreaterThanOrEqual(4)
  })

  it('preserves role-based availability', () => {
    // Highlight is gated on permission, equations on write, Clear All on educator.
    const viewer = render({ canWrite: false, canHighlight: false, canUseLaser: false })
    expect(viewer).toMatch(/aria-label="Pen"[^>]*disabled/)
    expect(viewer).toMatch(/aria-label="Highlighter"[^>]*disabled/)
    expect(viewer).toMatch(/aria-label="Laser pointer"[^>]*disabled/)
    // Navigation is always usable: a viewer still has to move around.
    expect(viewer).toMatch(/aria-label="2D Board"(?![^>]*disabled)/)
    expect(toolbar).toContain('isHostView && totalHighlightCount > 0')
  })

  it('offers the full-screen view control', () => {
    // A board view action, so it belongs here rather than in the header.
    expect(toolbar).toContain('onToggleFocusMode')
    expect(toolbar).toContain('Enter full screen board')
    expect(toolbar).toContain('Exit full screen board')
  })

  it('keeps accessible names and pressed state', () => {
    expect(toolbar).toContain('aria-label={`Highlight color ${swatch.name}`}')
    expect(toolbar.match(/aria-pressed=/g)?.length ?? 0).toBeGreaterThanOrEqual(4)
  })
})

describe('single toolbar', () => {
  it('removed the bottom bar so there is no second toolbar', () => {
    expect(page).not.toContain('classroom-tools-bar')
    expect(css).not.toContain('.classroom-tools-bar')
    expect(css).not.toContain('.tools-bar-group')
  })

  it('mounts the toolbar exactly once', () => {
    expect(page.match(/<BoardToolbar/g)?.length).toBe(1)
  })

  it('carries no status prose — the header sync pill already says it', () => {
    // A sentence about "Layer 2" or "Offline Demo Mode" used to sit here; it was
    // the kind of filler copy that made the UI read as a demo.
    expect(toolbar).not.toContain('board-toolbar-status')
    expect(css).not.toContain('.board-toolbar-status')
    expect(toolbar).not.toMatch(/Offline Demo|Layer 2|WebSocket sync/)
  })

  it('presents the highlighter as an icon tool, not a named mode panel', () => {
    const html = render({
      tool: 'highlighter',
      highlightColors: [{ hex: '#fde047', name: 'Yellow' }, { hex: '#93c5fd', name: 'Blue' }],
    })
    expect(html).toContain('aria-label="Highlighter"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).not.toContain('Highlight Layer')
    // Its colours are inline in the same bar, not in a separate section.
    expect(html).toContain('highlight-controls')
    expect(html).not.toContain('Highlight options')
  })
})

/**
 * M8.U4: one selected tool serves the board, 2D graphs and 3D scenes. These
 * guards pin the vocabulary and the routing, so a second per-surface toolbar or
 * a tool that only works on one surface cannot creep back in.
 */
describe('one tool across board, graph and scene', () => {
  it('offers every tool exactly once in the primary bar', () => {
    const html = render()
    for (const definition of TOOL_DEFINITIONS) {
      const name = definition.id === 'select' ? '2D Board' : definition.label
      const occurrences = html.split(`aria-label="${name}"`).length - 1
      expect(occurrences, `"${name}" should appear once`).toBe(1)
    }
  })

  it('routes each tool to the surface that can act on it', () => {
    // Board: Excalidraw's own tool where one exists.
    expect(boardToolFor('pen')).toBe('freedraw')
    expect(boardToolFor('rectangle')).toBe('rectangle')
    expect(boardToolFor('text')).toBe('text')
    expect(boardToolFor('eraser')).toBe('eraser')
    // The highlighter is this app's own overlay, so the board stays on hand;
    // the laser is Excalidraw's tool, which our laser overlay then rides on.
    expect(boardToolFor('highlighter')).toBe('hand')
    expect(boardToolFor('laser')).toBe('laser')

    // 2D graphs take the pen, shapes and text as marks in graph coordinates.
    expect(annotationToolFor('pen')).toBe('pen')
    expect(annotationToolFor('rectangle')).toBe('rectangle')
    expect(annotationToolFor('select')).toBe('select')

    // 3D scenes take pen and text on the view, and refuse what has no 3D meaning.
    expect(sceneToolFor('pen', 'view')).toBe('pen')
    expect(sceneToolFor('pen', 'surface')).toBe('pen')
    expect(sceneToolFor('rectangle', 'surface')).toBeNull()
    expect(isDrawingTool('select')).toBe(false)
    expect(isDrawingTool('highlighter')).toBe(true)
  })

  it('shows the attachment choice only while a graph is selected', () => {
    expect(render({ tool: 'pen' })).not.toContain('aria-label="Attachment"')

    const twoD = render({ tool: 'pen', selectedGraph: { kind: '2d', id: 'g1' } })
    expect(twoD).toContain('On graph')
    expect(twoD).toContain('On board')
    expect(twoD).not.toContain('Draw on surface')

    const threeD = render({ tool: 'pen', selectedGraph: { kind: '3d', id: 's1' } })
    expect(threeD).toContain('Draw on view')
    expect(threeD).toContain('Draw on surface')

    // Selecting or panning is not a drawing intent, so no attachment is offered.
    expect(render({ tool: 'hand', selectedGraph: { kind: '2d', id: 'g1' } }))
      .not.toContain('aria-label="Attachment"')
  })

  it('disables a surface attachment the selected tool cannot use, with a reason', () => {
    const html = render({ tool: 'ellipse', selectedGraph: { kind: '3d', id: 's1' }, attachment3D: 'surface' })
    expect(html).toContain('board-toolbar-notice')
    expect(html).toContain('Ellipse has no surface meaning')
  })

  it('keeps one Undo that names where it will act', () => {
    const html = render({ canUndo: true, canRedo: true, undoLabel: 'Graph mark', redoLabel: 'Graph mark' })
    expect(html).toContain('aria-label="Undo"')
    expect(html).toContain('title="Graph mark"')
    // One history pair in the bar, not one per surface.
    expect(html.split('aria-label="Undo"').length - 1).toBe(1)
    expect(html.split('aria-label="Redo"').length - 1).toBe(1)
  })
})
