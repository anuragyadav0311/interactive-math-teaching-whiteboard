import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BoardMathToolbar } from './BoardMathToolbar.tsx'
import {
  TOOL_DEFINITIONS,
  boardToolFor,
  annotationToolFor,
  isDrawingTool,
  mirroredTool,
  primaryToolForBoardTool,
  sceneToolFor,
} from '../../tools/drawingTools.ts'

/**
 * Regression guards for M8.R2.1: one native-style drawing toolbar.
 *
 * Excalidraw's floating toolbar is now the only primary drawing toolbar. The
 * app keeps a compact mathematics island in Excalidraw's top-right slot for the
 * capabilities the board has no native control for. These guards pin:
 *
 *   - the island's inventory and permission gating;
 *   - that no second full-width drawing toolbar exists;
 *   - that the shared tool and the native tool stay one selection (the owner's
 *     reported mismatch), including the echo cases that would loop;
 *   - that attachment and surface notices appear only when they are relevant.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

const toolbar = read('components/Whiteboard/BoardMathToolbar.tsx')
const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
const page = read('pages/ClassroomPage.tsx')
const css = read('App.css')

const noop = () => {}

/** Renders the real island so assertions are about output, not source text. */
const render = (overrides: Record<string, unknown> = {}) =>
  renderToStaticMarkup(h(BoardMathToolbar, {
    tool: 'select',
    onSelectTool: noop,
    canUseLaser: true,
    canHighlight: true,
    canWrite: true,
    canWriteGraphs: true,
    highlightColor: '#fde047',
    highlightColors: [{ hex: '#fde047', name: 'Yellow' }],
    myStrokeCount: 0,
    showClassHighlights: true,
    totalHighlightCount: 0,
    isHostView: false,
    onToggleClassHighlights: noop,
    onClearAllHighlights: noop,
    equationCount: 0,
    graphCount: 0,
    isFocusMode: false,
    isSidebarOpen: true,
    onToggleSidebar: noop,
    canUndo: false,
    canRedo: false,
    undoLabel: 'Graph mark',
    redoLabel: 'Graph mark',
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
    onAddEquation: noop,
    onAddGraph: noop,
    onToggleFocusMode: noop,
    ...overrides,
  } as never))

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

describe('mathematics island inventory', () => {
  it('keeps every app capability the board has no native control for', () => {
    const html = render({ selectedGraph: { kind: '2d', id: 'g1' }, myStrokeCount: 2, tool: 'highlighter' })
    for (const label of [
      'Laser pointer',
      'Highlighter',
      'Add graph',
      'Insert equation',
      'Board options',
      'Undo mark',
      'Redo mark',
    ]) {
      expect(html, `island is missing "${label}"`).toContain(`aria-label="${label}"`)
    }
    expect(html).toContain('role="region"')
    expect(html).toContain('aria-label="Mathematics tools"')
  })

  it('does not mix classroom management into the mathematics controls', () => {
    for (const label of MANAGEMENT_CONTROLS) {
      expect(toolbar, `"${label}" belongs to the header or roster`).not.toContain(label)
    }
  })

  it('offers the full-screen and roster controls in its options menu', () => {
    expect(toolbar).toContain("isFocusMode ? 'Exit full screen' : 'Enter full screen'")
    expect(toolbar).toContain("isSidebarOpen ? 'Hide roster' : 'Show roster'")
    expect(render()).toContain('aria-label="Board options"')
  })

  it('preserves role-based availability', () => {
    const viewer = render({ canWrite: false, canHighlight: false, canUseLaser: false, canWriteGraphs: false })
    expect(viewer).toMatch(/aria-label="Highlighter"[^>]*disabled/)
    // A writer points with Excalidraw's own laser, so the rail shows none;
    // a reader in pointer mode gets the one affordance the vendor hides.
    expect(viewer).not.toContain('aria-label="Laser pointer"')
    expect(render({ canUseLaser: true })).toContain('aria-label="Laser pointer"')
    expect(viewer).toMatch(/aria-label="Insert equation"[^>]*disabled/)
    expect(viewer).toMatch(/aria-label="Add graph"[^>]*disabled/)
    // Clear All is the host's alone, and only when there is something to clear.
    expect(toolbar).toContain('isHostView && totalHighlightCount > 0')
    expect(render({ isHostView: false, totalHighlightCount: 4 })).not.toContain('Clear all highlights')
  })

  it('names the surface its own Undo will act on', () => {
    const html = render({ canUndo: true, canRedo: true, selectedGraph: { kind: '2d', id: 'g1' } })
    expect(html).toContain('title="Graph mark"')
    expect(html.split('aria-label="Undo mark"').length - 1).toBe(1)
    expect(html.split('aria-label="Redo mark"').length - 1).toBe(1)
  })

  it('carries no status prose', () => {
    expect(toolbar).not.toMatch(/Offline Demo|Layer 2|WebSocket sync/)
  })
})

describe('one primary toolbar', () => {
  it('removed the full-width application drawing toolbar', () => {
    expect(page).not.toContain('<BoardToolbar')
    expect(css).not.toContain('.board-toolbar')
    expect(css).not.toContain('.classroom-tools-bar')
  })

  it('renders the mathematics island once, as app chrome beside the native toolbar', () => {
    // Excalidraw's top-right slot renders inside chrome that pointer mode hides
    // and whose buttons do not receive their handlers, so the island was moved
    // into the page's own tree. It stays a single instance for every role, and
    // the vendor slot receives nothing, so no second island can appear.
    expect(page.match(/<BoardMathToolbar/g)?.length).toBe(1)
    expect(page).toMatch(/<div className="math-toolbar-standalone">\s*<BoardMathToolbar/)
    expect(page).toContain('mathTools={null}')
    expect(wrapper.match(/renderTopRightUI=/g)?.length).toBe(1)
  })

  it('no longer draws board tools in application chrome', () => {
    // Every drawing tool is Excalidraw's: no app-side pen/line/eraser buttons.
    for (const label of ['aria-label="Pen"', 'aria-label="Line"', 'aria-label="Eraser"', 'aria-label="2D Board"']) {
      expect(toolbar).not.toContain(label)
    }
  })

  it('styles the island with the vendor theme variables, not one-off colours', () => {
    const rule = css.slice(css.indexOf('.math-toolbar {'))
    expect(rule.slice(0, 400)).toContain('--island-bg-color')
    expect(css).toContain('.math-toolbar-popover')
  })
})

/**
 * The owner's reported defect: the application toolbar said Line while the
 * native toolbar said Hand or Pen, and the gesture followed the wrong one.
 * `mirroredTool` is the single mapping both directions agree on.
 */
describe('one selected tool, reported both ways', () => {
  it('adopts a native selection the shared state did not know about', () => {
    expect(mirroredTool('line', 'freedraw')).toBe('pen')
    expect(mirroredTool('line', 'hand')).toBe('hand')
    expect(mirroredTool('pen', 'selection')).toBe('select')
    expect(mirroredTool('rectangle', 'laser')).toBe('laser')
    expect(mirroredTool('pen', 'diamond')).toBe('diamond')
  })

  it('does not re-adopt its own echo, so the two can never loop', () => {
    // The board already shows what the shared state says.
    expect(mirroredTool('pen', 'freedraw')).toBeNull()
    expect(mirroredTool('line', 'line')).toBeNull()
    // The highlighter rides the hand tool; adopting that would drop the
    // highlighter on the next render.
    expect(mirroredTool('highlighter', 'hand')).toBeNull()
  })

  it('ignores tools that belong to the board alone', () => {
    expect(primaryToolForBoardTool('image')).toBeNull()
    expect(primaryToolForBoardTool('frame')).toBeNull()
    expect(primaryToolForBoardTool('embeddable')).toBeNull()
    expect(mirroredTool('pen', 'image')).toBeNull()
  })

  it('keeps the wrapper writing native choices back into the shared state', () => {
    expect(wrapper).toContain('adoptNativeTool(state.activeTool.type)')
    expect(wrapper).toContain('mirroredTool(tool, nativeType)')
    expect(wrapper).toContain('setActiveTool({ type })')
  })
})

/**
 * M8.U4: one selected tool serves the board, 2D graphs and 3D scenes. These
 * guards pin the vocabulary and the routing, so a second per-surface toolbar or
 * a tool that only works on one surface cannot creep back in.
 */
describe('one tool across board, graph and scene', () => {
  it('routes each tool to the surface that can act on it', () => {
    expect(boardToolFor('pen')).toBe('freedraw')
    expect(boardToolFor('rectangle')).toBe('rectangle')
    expect(boardToolFor('diamond')).toBe('diamond')
    expect(boardToolFor('text')).toBe('text')
    expect(boardToolFor('eraser')).toBe('eraser')
    // The highlighter is this app's own overlay, so the board stays on hand;
    // the laser is Excalidraw's tool, which our laser overlay then rides on.
    expect(boardToolFor('highlighter')).toBe('hand')
    expect(boardToolFor('laser')).toBe('laser')

    expect(annotationToolFor('pen')).toBe('pen')
    expect(annotationToolFor('rectangle')).toBe('rectangle')
    expect(annotationToolFor('select')).toBe('select')
    // Diamond is board-only: the graph layers must not invent a mark for it.
    expect(annotationToolFor('diamond')).toBeNull()

    expect(sceneToolFor('pen', 'view')).toBe('pen')
    expect(sceneToolFor('pen', 'surface')).toBe('pen')
    expect(sceneToolFor('rectangle', 'surface')).toBeNull()
    expect(isDrawingTool('select')).toBe(false)
    expect(isDrawingTool('highlighter')).toBe(true)
  })

  it('offers every shared tool exactly once across island and vocabulary', () => {
    const html = render()
    for (const definition of TOOL_DEFINITIONS) {
      if (['select', 'hand', 'pen', 'line', 'arrow', 'rectangle', 'diamond', 'ellipse', 'text', 'eraser'].includes(definition.id)) {
        // Native drawing tools are Excalidraw's; the island adds none of them.
        for (const marker of [`aria-label="${definition.label}"`, `aria-label="${definition.label} "`]) {
          expect(html, `"${definition.label}" should not be duplicated in app chrome`).not.toContain(marker)
        }
        continue
      }
      const occurrences = html.split(`aria-label="${definition.label}"`).length - 1
      expect(occurrences, `"${definition.label}" should appear once`).toBe(1)
    }
  })

  it('shows the attachment choice only while a graph is selected', () => {
    expect(render({ tool: 'pen' })).not.toContain('aria-label="Attachment"')

    const twoD = render({ tool: 'pen', selectedGraph: { kind: '2d', id: 'g1' } })
    expect(twoD).toContain('On graph')
    expect(twoD).toContain('On board')
    expect(twoD).not.toContain('Attach to surface')

    const threeD = render({ tool: 'pen', selectedGraph: { kind: '3d', id: 's1' } })
    expect(threeD).toContain('Draw over graph')
    expect(threeD).toContain('Attach to surface')
    expect(threeD).toContain('About 3D mark attachment')

    // Selecting or panning is not a drawing intent, so no attachment is offered.
    expect(render({ tool: 'hand', selectedGraph: { kind: '2d', id: 'g1' } }))
      .not.toContain('aria-label="Attachment"')
  })

  it('explains a missing surface meaning only while a surface mark is intended', () => {
    const onSurface = render({ tool: 'ellipse', selectedGraph: { kind: '3d', id: 's1' }, attachment3D: 'surface' })
    expect(onSurface).toContain('math-toolbar-notice')
    expect(onSurface).toContain('Ellipse has no surface form')
    // The chip is not offered for a tool with no surface form; the phrase
    // survives once, in the help sentence that explains the pair.
    expect(onSurface.match(/Attach to surface/g)?.length).toBe(1)
    expect(render({ tool: 'pen', selectedGraph: { kind: '3d', id: 's1' } }).match(/Attach to surface/g)?.length).toBe(2)

    // An ordinary line elsewhere on the board says nothing about surfaces.
    expect(render({ tool: 'line', attachment3D: 'surface' })).not.toContain('math-toolbar-notice')
    expect(render({ tool: 'line', selectedGraph: { kind: '3d', id: 's1' }, attachment3D: 'view' })).toContain('math-toolbar-notice')
  })

  it('keeps the highlighter inline, with its colours and its own undo', () => {
    const html = render({
      tool: 'highlighter',
      myStrokeCount: 2,
      highlightColors: [{ hex: '#fde047', name: 'Yellow' }, { hex: '#93c5fd', name: 'Blue' }],
    })
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('aria-label="Highlight color Yellow"')
    expect(html).toContain('Clear (2)')
    expect(html).not.toContain('Highlight Layer')
  })
})

/**
 * M8.P1.1: one pen, one colour and width, on every surface.
 *
 * The defect: the shared provider initialised #2563eb / 3 while the board's
 * properties panel had its own defaults, so a graph mark ignored the colour the
 * teacher had chosen for the board. The native panel is now the source and the
 * shared defaults follow it; nothing here rewrites a selected element.
 */
describe('one pen style across the board and every graph', () => {
  it('adopts the native properties panel colour and width', () => {
    expect(wrapper).toContain('state.currentItemStrokeColor')
    expect(wrapper).toContain('onNativeStyle(nextColor, nextWidth)')
  })

  it('feeds them into the shared defaults the graph and scene layers read', () => {
    expect(page).toContain('setAnnotationColor(nextColor)')
    expect(page).toContain('setAnnotationWidth(nextWidth)')
    expect(page).toContain('annotationColor={annotationColor}')
    expect(page).toContain('annotationWidth={annotationWidth}')
  })

  it('keeps the laser independent of the pen colour', () => {
    const overlay = read('components/Whiteboard/BoardLaserOverlay.tsx')
    expect(overlay).toContain('fill={LASER_TRAIL_COLOR}')
    expect(overlay).not.toContain('stroke={color}')
  })
})
