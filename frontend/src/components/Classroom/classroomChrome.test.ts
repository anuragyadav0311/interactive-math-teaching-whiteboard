import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildSessionActions,
  initialSidebarOpen,
  SIDEBAR_DOCKED_MIN_WIDTH,
} from './classroomChrome.ts'

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

describe('session actions are teacher-only', () => {
  it('gives an educator sharing and ending while the room is active', () => {
    const actions = buildSessionActions({ viewerRole: 'EDUCATOR', roomActive: true })
    expect(actions.map((a) => a.id)).toEqual(['share', 'end-session'])
  })

  it('drops "End session" once the room has ended', () => {
    const actions = buildSessionActions({ viewerRole: 'EDUCATOR', roomActive: false })
    expect(actions.map((a) => a.id)).toEqual(['share'])
  })

  it('gives a student no session actions', () => {
    expect(buildSessionActions({ viewerRole: 'STUDENT', roomActive: true })).toEqual([])
  })

  it('does not offer ending a session that is already over', () => {
    const ids = buildSessionActions({ viewerRole: 'EDUCATOR', roomActive: false }).map(
      (a) => a.id,
    )
    expect(ids).not.toContain('end-session')
  })
})

describe('sidebar starts where it cannot hide the board', () => {
  it('starts closed on narrow viewports, where the roster overlays the board', () => {
    expect(initialSidebarOpen(false)).toBe(false)
  })

  it('starts open on wide viewports, where the roster is docked', () => {
    expect(initialSidebarOpen(true)).toBe(true)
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

  it('keeps session controls out of the primary header row', () => {
    // Share and End Session must be reachable only through the disclosure.
    expect(header).toContain('buildSessionActions')
    expect(header).toContain('header-menu-panel')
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
