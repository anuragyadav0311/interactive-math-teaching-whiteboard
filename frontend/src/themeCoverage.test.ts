import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Guards for the site-wide theme, the resizable roster, and focus mode.
 *
 * The repo has no DOM test environment, so structure is asserted from source and
 * the behaviour itself is verified in a real browser. What is pinned here is what
 * silently regresses: a surface that keeps a hardcoded light colour, a theme that
 * only reaches the board, or a resize handle that loses its accessibility.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)))
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

const css = read('App.css')
const page = read('pages/ClassroomPage.tsx')

describe('theme tokens cover the whole site', () => {
  it('defines a light and a dark token set', () => {
    expect(css).toMatch(/:root\s*\{[\s\S]*?--app-bg:/)
    expect(css).toMatch(/\[data-theme='dark'\]\s*\{[\s\S]*?--app-bg:/)
  })

  it('routes the main surfaces through tokens instead of fixed colours', () => {
    for (const selector of ['.page-shell', '.card', '.site-header', '.classroom-header']) {
      const index = css.indexOf(`${selector} {`)
      expect(index, `${selector} should exist`).toBeGreaterThan(-1)
      const body = css.slice(index, css.indexOf('}', index))
      expect(body, `${selector} still hardcodes a colour`).toMatch(/var\(--/)
    }
  })

  it('keeps the board on the same theme rather than a bright island', () => {
    const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
    expect(wrapper).toContain('theme={theme}')
    expect(page).toContain('theme={theme}')
  })

  it('keeps equation cards readable in both themes', () => {
    // The card is a paper surface; inheriting the theme's light text made the
    // math invisible in dark mode.
    // The standalone rule, not the compound `.is-passthru .equation-card` one.
    const index = css.indexOf('\n.equation-card {')
    expect(index).toBeGreaterThan(-1)
    const body = css.slice(index, css.indexOf('}', index))
    expect(body).toMatch(/color:\s*var\(--equation-ink\)/)
    // A later `color: var(--text)` in the same block silently won the cascade
    // and put light ink back on the white card.
    expect(body).not.toMatch(/color:\s*var\(--text\)/)
    expect(css).toMatch(/--equation-ink:\s*#[0-9a-f]{6}/i)
  })

  it('exposes the toggle on every page shell', () => {
    expect(read('components/Classroom/SiteHeader.tsx')).toContain('<ThemeToggle />')
    expect(read('components/Classroom/ClassroomHeader.tsx')).toContain('<ThemeToggle />')
  })
})

describe('roster is collapsible and resizable', () => {
  it('keeps a collapse control in the header', () => {
    expect(read('components/Classroom/ClassroomHeader.tsx')).toContain('aria-expanded={isSidebarOpen}')
    expect(read('components/Classroom/PermissionPanel.tsx')).toContain('Close participant panel')
  })

  it('renders a real separator widget with keyboard support', () => {
    expect(page).toContain('role="separator"')
    expect(page).toContain('aria-orientation="vertical"')
    expect(page).toContain('aria-valuenow={sidebarWidth}')
    expect(page).toContain('onKeyDown={handleResizeKeyDown}')
    expect(page).toContain('tabIndex={0}')
  })

  it('drives the panel width from a variable so the overlay can override it', () => {
    expect(css).toMatch(/\.classroom-sidebar\s*\{[^}]*var\(--sidebar-width/)
    // The narrow-screen overlay rule must reset the width, or a dragged desktop
    // width would leak into the mobile overlay.
    const overlay = css.indexOf('  .classroom-sidebar {\n    position: absolute;')
    expect(overlay, 'overlay rule should exist').toBeGreaterThan(-1)
    const body = css.slice(overlay, css.indexOf('}', overlay))
    expect(body).toContain('min(88dvw, 320px)')
    expect(body).toContain('flex: 0 0 auto')
  })

  it('persists the chosen width', () => {
    expect(page).toContain('SIDEBAR_WIDTH_STORAGE_KEY')
    expect(page).toContain('window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY')
  })
})

describe('focus (full screen) mode', () => {
  it('hides the header so only the board chrome remains', () => {
    expect(page).toMatch(/\{!isFocusMode \? \(\s*<ClassroomHeader/)
    // The "this board is not the call" note was removed outright.
    expect(page).not.toContain('board-scope-note')
    expect(css).not.toContain('.board-scope-note')
  })

  it('offers the three-lines options button, exit, and roster toggle', () => {
    expect(page).toContain('aria-label="Board options"')
    expect(page).toContain('Exit full screen')
    expect(page).toMatch(/isSidebarOpen \? 'Hide students' : 'Show students'/)
    // The menu lives inside the toolbar row, not floating over the board.
    expect(page).toContain('leading={')
  })

  it('keeps the toolbar in flow so Excalidraw\'s own tools stay visible', () => {
    // It used to be absolutely positioned over the canvas, which covered the
    // shape/pencil/eraser toolbar. It must not be positioned any more.
    expect(css).not.toMatch(/\.is-focus-mode \.board-toolbar\s*\{/)
    expect(css).toContain('.board-toolbar {')
    expect(page).toContain('exitFocusMode')
    expect(page).toContain("event.key !== 'Escape'")
  })

  it('does not take over the whole screen via the browser fullscreen API', () => {
    // Requesting browser fullscreen moved the page into its own window/space.
    expect(page).not.toContain('requestFullscreen')
    expect(page).not.toContain('exitFullscreen')
  })
})
