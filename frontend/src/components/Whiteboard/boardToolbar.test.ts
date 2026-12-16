import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BoardMathToolbar } from './BoardMathToolbar.tsx'
import {
  TOOL_DEFINITIONS,
  attachmentNotice,
  boardToolFor,
  annotationToolFor,
  effectiveAttachment3D,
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
const inspector = read('components/Classroom/ToolInspector.tsx')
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
    const html = render({ tool: 'highlighter' })
    for (const label of [
      'Laser pointer',
      'Highlighter',
      'Add graph',
      'Insert equation',
      'Board options',
      'Tool settings',
    ]) {
      expect(html, `island is missing "${label}"`).toContain(`aria-label="${label}"`)
    }
    expect(html).toContain('role="toolbar"')
    expect(html).toContain('aria-label="Mathematics tools"')
    // M8.Q4 moved contextual controls out of the rail into the docked inspector.
    expect(html).not.toContain('aria-label="Undo mark"')
    expect(html).not.toContain('aria-label="Redo mark"')
    for (const capability of [
      'aria-label="Undo mark"',
      'aria-label="Redo mark"',
      'aria-label="Highlight color"',
      'Undo highlight',
      'Clear mine',
      'Clear all highlights',
      'aria-label="Attachment"',
    ]) {
      expect(inspector, `inspector is missing ${capability}`).toContain(capability)
    }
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
    // A participant without highlight permission does not see the highlighter
    // or laser action at all, rather than an enabled-looking disabled button.
    expect(viewer).not.toContain('aria-label="Highlighter"')
    expect(viewer).not.toContain('aria-label="Laser pointer"')
    expect(viewer).toMatch(/aria-label="Insert equation"[^>]*disabled/)
    expect(viewer).toMatch(/aria-label="Add graph"[^>]*disabled/)

    // M8.Q4: one visible laser action for every permitted participant, and the
    // highlight-only participant gets only the highlight-only eraser.
    const highlighterOnly = render({ canWrite: false, canHighlight: true, canUseLaser: true, canWriteGraphs: false })
    expect(highlighterOnly).toContain('aria-label="Highlighter"')
    expect(highlighterOnly).toContain('aria-label="Laser pointer"')
    expect(highlighterOnly).toContain('aria-label="Eraser"')
    expect(render({ canWrite: true, canHighlight: true, canUseLaser: true }))
      .toContain('aria-label="Laser pointer"')
    expect(render({ canWrite: true, canHighlight: true })).not.toContain('aria-label="Eraser"')

    // Clear All is the host's alone in the inspector, and only when there is
    // something to clear; it is never a rail button.
    expect(inspector).toContain('isHostView && totalHighlightCount > 0')
    expect(inspector).toContain('Clear all highlights')
    expect(viewer).not.toContain('Clear all highlights')
  })

  it('names the surface its own Undo will act on in the inspector', () => {
    expect(inspector).toContain('aria-label="Undo mark"')
    expect(inspector).toContain('title={undoLabel ?? undefined}')
    expect(inspector).toContain('aria-label="Redo mark"')
    expect(inspector).toContain('title={redoLabel ?? undefined}')
    expect(render()).not.toContain('title="Graph mark"')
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

  it('renders the mathematics island once, in Excalidraw\'s supported top-right slot', () => {
    // M8.Q4: the island is app chrome mounted once through renderTopRightUI,
    // beside the native toolbar and above the board, never in a measured
    // standalone absolute position and never as a second full-width bar.
    expect(page.match(/<BoardMathToolbar/g)?.length).toBe(1)
    expect(page).toContain('mathTools={mathTools}')
    expect(page).not.toContain('math-toolbar-standalone')
    expect(wrapper.match(/renderTopRightUI=/g)?.length).toBe(1)
    expect(wrapper).toContain('mathTools ?? null')
  })

  it('no longer draws native board tools in application chrome', () => {
    // Native drawing tools are Excalidraw's. The only app-side eraser is the
    // highlight-only one, so a writer keeps Excalidraw's own eraser.
    for (const label of ['aria-label="Pen"', 'aria-label="Line"', 'aria-label="2D Board"']) {
      expect(toolbar).not.toContain(label)
    }
    expect(toolbar).toContain('!canWrite && canHighlight')
    expect(render({ canWrite: true, canHighlight: true })).not.toContain('aria-label="Eraser"')
    expect(render({ canWrite: false, canHighlight: true })).toContain('aria-label="Eraser"')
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
    // M8.Q4 compatibility: a stored surface preference is not rewritten, but a
    // shape with no surface form falls back to view and says so.
    expect(effectiveAttachment3D('surface', 'rectangle', true)).toBe('view')
    expect(sceneToolFor('rectangle', 'surface')).toBe('rectangle')
    expect(attachmentNotice('rectangle', 'surface')).toContain('Rectangle has no surface form')
    expect(effectiveAttachment3D('surface', 'pen', true)).toBe('surface')
    expect(effectiveAttachment3D('surface', 'pen', false)).toBe('view')
    expect(effectiveAttachment3D('surface', 'highlighter', true)).toBe('view')
    expect(attachmentNotice('pen', 'surface')).toBeNull()
    expect(isDrawingTool('select')).toBe(false)
    expect(isDrawingTool('highlighter')).toBe(true)
  })

  it('offers every authorized action once per layout group, keeping equation access narrow', () => {
    const html = render({ canWrite: false, canHighlight: true, canUseLaser: true })
    for (const definition of TOOL_DEFINITIONS) {
      if (['select', 'hand', 'pen', 'line', 'arrow', 'rectangle', 'diamond', 'ellipse', 'text'].includes(definition.id)) {
        // Native drawing tools are Excalidraw's; the island adds none of them.
        for (const marker of [`aria-label="${definition.label}"`, `aria-label="${definition.label} "`]) {
          expect(html, `"${definition.label}" should not be duplicated in app chrome`).not.toContain(marker)
        }
      }
    }
    // M8.Q4: one inline row and one predictable overflow disclosure; CSS shows
    // exactly one group at a time (the overflow holds every essential action,
    // including Insert equation, at narrow widths).
    for (const label of ['Laser pointer', 'Highlighter', 'Eraser', 'Insert equation']) {
      const occurrences = html.split(`aria-label="${label}"`).length - 1
      expect(occurrences, `"${label}" should appear once inline and once in the overflow`).toBe(2)
    }
    expect(css).toMatch(/@media \(max-width: 1150px\)[\s\S]*\.math-toolbar-inline\s*\{[^}]*display:\s*none/)
    expect(css).toMatch(/\.math-toolbar-overflow\s*\{\s*display:\s*none/)
    expect(toolbar).toContain("if (key === 'e' && canWrite)")
    expect(toolbar).toContain("aria-keyshortcuts=\"Shift+E\"")
  })

  it('shows the attachment choice only while a graph is selected, in the inspector', () => {
    // M8.Q4 moved attachment controls out of the rail; they live in the docked
    // inspector and appear only while the selected graph is the active target.
    expect(inspector).toContain('aria-label="Attachment"')
    expect(inspector).toContain('{selectedGraph ? (')
    expect(inspector).toContain('Draw over graph')
    expect(inspector).toContain('Draw on board')
    expect(inspector).toContain('Attach to surface')
    expect(inspector).toContain('About 3D mark attachment')
    expect(render({ tool: 'pen' })).not.toContain('aria-label="Attachment"')
  })

  it('explains a missing surface meaning only while a surface mark is intended', () => {
    // The notice moved from the rail into the inspector and reflects the
    // effective attachment (a stored surface preference falls back to view).
    expect(inspector).toContain('attachmentNotice(tool,')
    expect(inspector).toContain('effectiveAttachment3D(')
    expect(inspector).toContain('className="tool-inspector-note" role="status"')
    expect(attachmentNotice('ellipse', 'surface')).toContain('Ellipse has no surface form')
    expect(attachmentNotice('pen', 'surface')).toBeNull()
    expect(attachmentNotice('line', 'view')).toBeNull()
    expect(render({ tool: 'ellipse' })).not.toContain('math-toolbar-notice')
  })

  it('keeps highlight colours, history and clear controls in the inspector, not inline', () => {
    const html = render({ tool: 'highlighter' })
    expect(html).toContain('aria-pressed="true"')
    expect(html).not.toContain('aria-label="Highlight color Yellow"')
    expect(html).not.toContain('Clear (2)')
    expect(html).not.toContain('Highlight Layer')
    expect(inspector).toContain('aria-label={`Highlight color ${swatch.name}`}')
    expect(html).not.toContain('aria-label="Highlight color Yellow"')
    expect(inspector).toContain('Undo highlight')
    expect(inspector).toContain('Clear mine ({myStrokeCount})')
    expect(inspector).toContain('Show class highlights')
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
