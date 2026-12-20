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
const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')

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

  it('offers the options menu with full screen, exit, and the roster toggle', () => {
    expect(wrapper).toContain('<WorkspaceBoardMenu actions={boardMenuActions} />')
    expect(read('components/Whiteboard/WorkspaceBoardMenu.tsx')).toContain('aria-label="Board menu"')
    expect(wrapper).toContain('Exit fullscreen')
    expect(wrapper).toMatch(/isSidebarOpen \? 'Hide people' : 'Show people'/)
  })

  it('keeps Excalidraw\'s own tools visible by owning no full-width bar', () => {
    // The old full-width bar is gone; its replacement is the compact island in
    // Excalidraw's top-right slot, which cannot cover the native toolbar.
    expect(css).not.toContain('.board-toolbar {')
    expect(css).toContain('.math-toolbar {')
    expect(page).toContain('exitFocusMode')
    expect(page).toContain("event.key !== 'Escape'")
  })

  it('does not take over the whole screen via the browser fullscreen API', () => {
    // Requesting browser fullscreen moved the page into its own window/space.
    expect(page).not.toContain('requestFullscreen')
    expect(page).not.toContain('exitFullscreen')
  })
})

describe('design system (M8.R3)', () => {
  const icons = read('components/ui/Icon.tsx')

  it('defines the type, space, radius and motion scale once, as tokens', () => {
    for (const token of [
      '--text-2xs',
      '--text-xs',
      '--text-sm',
      '--text-base',
      '--text-md',
      '--text-lg',
      '--text-xl',
      '--space-1',
      '--space-2',
      '--space-3',
      '--space-4',
      '--space-5',
      '--space-6',
      '--radius-xs',
      '--radius-sm',
      '--radius-md',
      '--radius-lg',
      '--control-sm',
      '--control-md',
      '--ease-out',
      '--dur-fast',
      '--dur-base',
    ]) {
      expect(css, `${token} is defined`).toMatch(new RegExp(`${token}:\\s*[^;]+;`))
    }
  })

  it('gives one icon control every interactive state', () => {
    expect(css).toContain('.icon-btn:hover:not(:disabled)')
    expect(css).toContain('.icon-btn:focus-visible')
    expect(css).toContain('.icon-btn:disabled')
    expect(css).toContain(".icon-btn[aria-pressed='true']")
    expect(css).toContain('.menu-item:hover:not(:disabled)')
  })

  it('draws the chrome from one vector family instead of text glyphs', () => {
    // These characters stood in for icons and never lined up with the SVGs.
    for (const glyph of ['⠿', '⚠']) {
      expect(page).not.toContain(glyph)
      expect(css).not.toContain(glyph)
    }
    expect(icons).toContain('export function Icon')
    expect(icons).toContain('strokeWidth={1.75}')
    expect(icons).toContain("aria-hidden={title ? undefined : true}")
  })

  it('mounts a graph card menu only while it is open', () => {
    // `hidden` lost to `.menu-popover { display: flex }`, so a "closed" menu
    // still painted over the plot, took clicks and sat in the tab order. The
    // contract is now conditional mounting: no box, no focus stop and no
    // accessibility-tree entry unless the menu is actually open.
    const menu = read('components/ui/IconMenu.tsx')
    const popover = read('components/ui/useAnchoredPopover.ts')
    expect(menu).not.toContain('hidden={!open}')
    expect(menu).toContain('{container')
    expect(menu).toContain('createPortal')
    expect(menu).toContain('aria-haspopup="menu"')
    expect(menu).toContain('aria-expanded={Boolean(container)}')
    expect(popover).toContain("event.key !== 'Escape'")
    expect(popover).toContain('event.stopImmediatePropagation()')
    expect(popover).toContain("document.addEventListener('pointerdown', onPointerDown, true)")
    expect(popover).toContain("trigger.closest<HTMLDialogElement>('dialog:modal') ?? document.body")
    expect(menu).toContain('role="menuitem"')
    // Portalled above the expanded view's 2000, clamped in the viewport.
    expect(read('App.css')).toContain('--z-menu: 2100')
  })
})
