import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Guards for the product-polish pass.
 *
 * These pin the things that would quietly regress: read-only students losing the
 * laser, the session menu creeping back into the header, rooms becoming
 * undeletable again, and emoji glyphs replacing real icons.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)))
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

describe('read-only students get the laser', () => {
  const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')

  it('activates the laser whenever the board is view-only', () => {
    // Excalidraw permits the laser in view mode; it draws a trail, not elements,
    // so a student can point at their doubt without changing the board.
    expect(wrapper).toContain("setActiveTool({ type: 'laser' })")
    expect(wrapper).toMatch(/if \(!excalidrawAPI \|\| !viewModeEnabled\) return/)
  })

  it('keeps the board read-only for students who cannot write', () => {
    expect(read('pages/ClassroomPage.tsx')).toContain('viewModeEnabled={!canViewerWrite}')
  })
})

describe('session controls', () => {
  const header = read('components/Classroom/ClassroomHeader.tsx')
  const panel = read('components/Classroom/PermissionPanel.tsx')

  it('are gone from the header', () => {
    expect(header).not.toContain('Session')
    expect(header).not.toContain('header-menu-panel')
  })

  it('live in the roster footer instead', () => {
    expect(panel).toContain('End session')
    expect(panel).toContain('Share Invite Link')
  })
})

describe('classroom lifecycle', () => {
  const dashboard = read('pages/Dashboard.tsx')
  const card = read('components/Classroom/RoomCard.tsx')

  it('offers deletion only for an ended room the viewer owns', () => {
    expect(dashboard).toContain('!room.active && room.ownerId === currentUser.id')
    expect(card).toContain('onDelete')
  })

  it('arms deletion before acting, because it cannot be undone', () => {
    expect(dashboard).toContain('armedDelete')
    expect(dashboard).toMatch(/if \(armedDelete !== roomCode\) \{[\s\S]*?setArmedDelete\(roomCode\)/)
  })

  it('explains the first run instead of showing an empty grid', () => {
    expect(dashboard).toContain('first-run-card')
    expect(dashboard).toContain('Create your first classroom')
  })

  it('shows a loading skeleton instead of a blank flash', () => {
    expect(dashboard).toContain('room-card-skeleton')
    expect(dashboard).toContain('loading')
  })
})

describe('subject is optional', () => {
  it('is not asked for when creating a classroom', () => {
    expect(read('pages/Home.tsx')).not.toContain('room-subject')
  })

  it('is only shown on a card when it exists', () => {
    expect(read('components/Classroom/RoomCard.tsx')).toContain('room.subject ?')
  })
})

describe('one icon language', () => {
  it('has no emoji glyph standing in for an icon', () => {
    for (const file of ['components/ThemeToggle.tsx', 'components/Classroom/PermissionPanel.tsx']) {
      const source = read(file)
      expect(source, `${file} still uses a text glyph`).not.toMatch(/[☀☾⤢☰×]/)
      expect(source).toContain('<svg')
    }
  })

  it('keeps the brand mark, which is a maths symbol rather than an icon', () => {
    expect(read('components/Classroom/SiteHeader.tsx')).toContain('∑')
  })
})

describe('empty board hint', () => {
  it('is non-interactive and disappears once the board has content', () => {
    const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
    expect(wrapper).toContain('board-empty-hint')
    expect(wrapper).toContain('setHasContent(true)')
    expect(read('App.css')).toMatch(/\.board-empty-hint\s*\{[^}]*pointer-events: none/)
  })
})
