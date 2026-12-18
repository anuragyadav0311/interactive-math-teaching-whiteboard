import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ROUTE_PATHS } from './router/routePaths.ts'

/**
 * Guards for the per-student actions menu and the invite-link sign-in detour.
 *
 * The menu is UI only — the server decides permissions (see
 * backend/tests/test_permission_authority.py) — so these pin the parts that are
 * easy to regress: no permanent grant buttons on every row, a menu that is
 * keyboard reachable and dismissible, and an invite that survives sign-in.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)))
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

describe('student rows carry a menu, not a wall of buttons', () => {
  const list = read('components/Classroom/StudentList.tsx')

  it('no longer shows permanent grant/revoke buttons on every row', () => {
    expect(list).not.toContain('Allow Write')
    expect(list).not.toContain('Revoke Write')
    expect(list).not.toContain('Disable Highlight')
  })

  it('renders the three-dot menu for educators only', () => {
    expect(list).toContain('<StudentRowMenu')
    expect(list).toMatch(/isHostView \? \(\s*<StudentRowMenu/)
  })
})

describe('the row menu is operable and dismissible', () => {
  const menu = read('components/Classroom/StudentRowMenu.tsx')

  it('has an accessible name and expanded state', () => {
    expect(menu).toContain('aria-label={`Actions for ${studentName}`}')
    expect(menu).toContain('aria-expanded={isOpen}')
    expect(menu).toContain('aria-controls={menuId}')
  })

  it('offers both permissions as toggles that state their current value', () => {
    // Toggle buttons with aria-pressed, not "Allow/Revoke" verbs: the menu has to
    // say what the student currently has, not only what clicking would do.
    expect(menu).toContain('aria-pressed={canWrite}')
    expect(menu).toContain('aria-pressed={canHighlight}')
    expect(menu).toContain('Writing permission')
    expect(menu).toContain('Laser &amp; highlighting')
    expect(menu).toContain("canWrite ? 'On' : 'Off'")
    expect(menu).toContain("canHighlight ? 'On' : 'Off'")
    expect(menu).toContain("armedRemove ? 'Confirm remove' : 'Remove from session'")
  })

  it('returns focus to the trigger after an action, not just on Escape', () => {
    const run = menu.slice(menu.indexOf('const run ='), menu.indexOf('const stateClass'))
    expect(run).toContain('buttonRef.current?.focus()')
  })

  it('swallows clicks inside the panel so they never reach the row', () => {
    expect(menu).toContain('onPointerDown={(event) => event.stopPropagation()}')
    expect(menu).toContain('onClick={(event) => event.stopPropagation()}')
  })

  it('closes on Escape and on an outside click, returning focus', () => {
    expect(menu).toContain("event.key !== 'Escape'")
    expect(menu).toContain('document.addEventListener(\'pointerdown\'')
    expect(menu).toContain('buttonRef.current?.focus()')
  })

  it('never lets the trigger bubble into the row', () => {
    expect(menu).toContain('event.stopPropagation()')
  })

  it('is anchored to the viewport because the roster scrolls', () => {
    expect(menu).toContain('position')
    expect(read('App.css')).toMatch(/\.row-menu-panel\s*\{[^}]*position: fixed/)
  })
})

describe('the laser rides on the laser/highlighting permission', () => {
  const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
  const page = read('pages/ClassroomPage.tsx')
  const list = read('components/Classroom/StudentList.tsx')

  it('only arms the laser when the permission is on', () => {
    expect(wrapper).toContain('canUseLaser')
    expect(wrapper).toContain("const nativeTool = canUseLaser && tool === 'laser' ? 'laser' : 'hand'")
    // A writer keeps their own tool; only a non-writer gets one forced.
    expect(wrapper).toContain('if (viewModeEnabled || canEdit) return')
    // Revoking it must take the tool away without a reload.
    expect(wrapper).toContain('[excalidrawAPI, viewModeEnabled, canEdit, canUseLaser, tool]')
  })

  it('runs the board in pointer mode, because view mode swallows the laser drag', () => {
    // Excalidraw 0.18 pans on every drag while viewModeEnabled, so the laser
    // tool can be selected there but never draws. A student who may point runs
    // with view mode off, no editing UI, and the scene guarded.
    expect(page).toContain(
      'viewModeEnabled={(!canViewerWrite && !canViewerHighlight) || Boolean(endingByName)}',
    )
    expect(page).toContain('canEdit={canViewerWrite}')
    expect(wrapper).toContain("const pointerMode = !canEdit && !viewModeEnabled")
    expect(wrapper).toContain("pointerMode ? 'is-pointer-mode' : ''")
    expect(read('App.css')).toMatch(/\.whiteboard\.is-pointer-mode \.App-toolbar-container/)
  })

  it('reverts a stray local scene change from a non-writer', () => {
    expect(page).toContain(
      'if ((!canViewerWrite || endingByName) && !syncController.isApplyingRemoteNow)',
    )
    expect(page).toContain('syncController.forceApply(excalidrawApiRef.current, accepted)')
    expect(read('components/Whiteboard/whiteboardSync.ts')).toContain('getAcceptedElements()')
  })

  it('passes the permission from the room state, not a local default', () => {
    expect(page).toContain('canUseLaser={canViewerHighlight}')
    expect(page).toContain(
      'const canViewerHighlight =\n    isHostView || (currentMember ? currentMember.permissions.canHighlight : true)',
    )
  })

  it('shows the admission default where the teacher admits', () => {
    expect(list).toContain('roster-hint')
    expect(list).toContain('point with the laser but cannot edit')
  })

  it('labels the request action as laser/highlight, not just highlight', () => {
    expect(read('components/Classroom/PermissionPanel.tsx')).toContain('Laser/highlight only')
  })
})

describe('invite links survive sign-in', () => {
  const entry = read('pages/RoomEntry.tsx')
  const login = read('pages/Login.tsx')

  it('sends a signed-out visitor to sign in with the invite preserved', () => {
    // The central sign-in page carries the invitation; /join no longer hosts a
    // second login form of its own.
    expect(entry).toContain('if (!isAuthenticated)')
    expect(entry).toContain('loginPath(next)')
    expect(entry).toContain('extractInviteToken')
    expect(entry).toContain('!isInvitationToken(token)')
    expect(entry).toContain('loginPath(invitationTarget)')
    expect(entry).not.toContain('signInFirst')
  })

  it('returns to the invite after authenticating', () => {
    expect(login).toContain("new URLSearchParams(window.location.search).get('next')")
    expect(login).toContain("navigateTo(returnPath('/dashboard'), true)")
  })

  it('only follows same-origin paths from ?next=', () => {
    const journey = read('router/authJourney.ts')
    expect(journey).toContain('url.origin !== origin')
    expect(journey).toContain("url.pathname.startsWith('//')")
    expect(journey).toContain("raw.includes('\\\\')")
    expect(journey).toContain('url.pathname === ROUTE_PATHS.login')
  })
})
