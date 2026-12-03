import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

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
    expect(toolbar).toContain('disabled={!canHighlight}')
    expect(toolbar).toContain('disabled={!canWrite}')
    expect(toolbar).toMatch(/isEducatorView && totalHighlightCount > 0/)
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
    expect(toolbar).toContain('aria-label="Highlighter"')
    expect(toolbar).not.toContain('Highlight Layer')
    // Its colours are inline in the same bar, not in a separate section.
    expect(toolbar).toContain('highlight-controls')
    expect(toolbar).not.toContain('Highlight options')
  })
})
