import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { initialSidebarOpen, SIDEBAR_DOCKED_MIN_WIDTH } from './classroomChrome.ts'

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

describe('sidebar starts where it cannot hide the board', () => {
  it('starts closed on narrow viewports, where the roster overlays the board', () => {
    expect(initialSidebarOpen(false)).toBe(false)
  })

  it('starts closed on wide viewports too, unless the user opted in', () => {
    expect(initialSidebarOpen(true)).toBe(false)
    expect(initialSidebarOpen(true, true)).toBe(true)
  })

  it('matches the CSS overlay breakpoint of 900px', () => {
    // App.css switches .classroom-sidebar to an absolute overlay at max-width 900px.
    expect(SIDEBAR_DOCKED_MIN_WIDTH).toBe(901)
  })
})

describe('workspace chrome source guards', () => {
  const classroomPage = readFileSync(
    join(SRC_ROOT, 'pages/ClassroomPage.tsx'),
    'utf8',
  )
  const header = readFileSync(
    join(SRC_ROOT, 'components/Classroom/ClassroomHeader.tsx'),
    'utf8',
  )

  it('no longer advertises unbuilt 3D graphing as a live control', () => {
    expect(classroomPage).not.toContain('3D Graph (Phase 10)')
    expect(classroomPage).not.toContain('tool-pill-upcoming')
  })

  it('keeps session controls out of the header entirely', () => {
    // The Session menu was removed; sharing lives in the roster footer and
    // ending a session is a roster action too.
    expect(header).not.toContain('header-menu-panel')
    expect(header).not.toContain('End session')
    expect(
      readFileSync(join(SRC_ROOT, 'components/Classroom/PermissionPanel.tsx'), 'utf8'),
    ).toContain('End session')
  })

  it('offers a way to dismiss the roster panel', () => {
    const panel = readFileSync(
      join(SRC_ROOT, 'components/Classroom/PermissionPanel.tsx'),
      'utf8',
    )
    expect(classroomPage).toContain('sidebar-backdrop')
    expect(classroomPage).toContain('onClose={closeSidebar}')
    expect(panel).toContain('aria-label="Close participant panel"')
  })
})
