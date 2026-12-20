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

  it('activates the laser for a non-writer only while the permission is on', () => {
    // Excalidraw draws a laser trail, not elements, so a student can point at
    // their doubt without changing the board. The teacher can take that away,
    // and then the tool falls back to the hand.
    expect(wrapper).toContain("const nativeTool = canUseLaser && tool === 'laser' ? 'laser' : 'hand'")
    expect(wrapper).toContain('excalidrawAPI.setActiveTool({ type: nativeTool })')
    expect(wrapper).toContain('if (viewModeEnabled || canEdit) return')
    expect(wrapper).toContain('[excalidrawAPI, viewModeEnabled, canEdit, canUseLaser, tool]')
  })

  it('keeps the board read-only for students who cannot write', () => {
    const page = read('pages/ClassroomPage.tsx')
    // View mode when there is no laser to hand out; pointer mode (no editing UI,
    // guarded scene) when there is.
    expect(page).toContain(
      'viewModeEnabled={(!canViewerWrite && !canViewerHighlight) || Boolean(endingByName)}',
    )
    expect(page).toContain('canEdit={canViewerWrite}')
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
  })

  it('keeps Invite in the compact header, not the roster', () => {
    expect(header).toContain('onInvite')
    expect(header).toContain('Invite')
    expect(panel).not.toContain('Share Invite Link')
  })
})

describe('classroom lifecycle', () => {
  const dashboard = read('pages/Dashboard.tsx')
  const card = read('components/Classroom/RoomCard.tsx')

  it('offers a visible Open room action and an owner menu only for rooms the viewer owns', () => {
    expect(dashboard).toContain('viewerId={currentUser.id}')
    expect(card).toContain('const owned = room.ownerId === viewerId')
    expect(card).toContain("member.userId === viewerId && member.admissionStatus === 'WAITING'")
    // The actual waiting → admitted transition and owner-only menu are exercised
    // in a disposable Chromium and WebKit session in e2e/s7-product-pages.mjs.
    expect(card).toContain('Open room')
    expect(card).toMatch(/\{owned \? \(\s*<IconMenu/)
    expect(card).toContain('Share invitation')
    expect(card).toContain('Room access')
    expect(card).toContain('End session')
    expect(card).toContain('Delete permanently')
  })

  it('confirms permanent deletion explicitly and states B-17 consequences', () => {
    const dialog = read('components/Classroom/DeleteRoomDialog.tsx')
    expect(dialog).toContain('saved lesson')
    expect(dialog).toContain('stored image files')
    expect(dialog).toContain('cannot be undone')
    expect(dialog).toContain('type="checkbox"')
    expect(dialog).toContain('disabled={busy || !understood}')
    expect(dialog).toContain("endRoomSafely(room.id")
  })

  it('ends an active room through the Q3 staged lifecycle', () => {
    const service = read('services/rooms.ts')
    expect(service).toContain('prepareEndBackendRoom(roomId)')
    expect(service).toContain('confirmEndBackendRoom(roomId)')
    expect(service).toContain("detail as { code?: unknown }).code === 'UNSAVED_WORK'")
    expect(service).toContain("outcome: 'unsaved'")
  })

  it('explains the first run instead of showing an empty grid', () => {
    expect(dashboard).toContain('No rooms yet')
    expect(dashboard).toContain('Create a room or join with an invitation link.')
  })

  it('shows an announced loading state', () => {
    expect(dashboard).toMatch(/role="status">\s*\{rooms.length \? 'Refreshing rooms…' : 'Loading rooms…'/)
    expect(dashboard).toContain('loading')
  })
})

describe('subject is optional', () => {
  it('is not asked for when creating a classroom', () => {
    expect(read('pages/RoomEntry.tsx')).not.toContain('room-subject')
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

  it('keeps one original decorative SVG across the product, classroom and favicon', () => {
    const svg = read('assets/inkplot-mark.svg')
    expect(svg).toMatch(/viewBox="0 0 32 32"/)
    expect(svg).not.toMatch(/<(?:text|image|script|filter)\b/)
    for (const name of ['SiteHeader', 'ClassroomHeader']) {
      expect(read(`components/Classroom/${name}.tsx`)).toContain('<BrandMark />')
    }
    const mark = read('components/Classroom/BrandMark.tsx')
    expect(mark).toContain('inkplot-mark.svg?no-inline')
    expect(mark).toContain('alt=""')
    expect(read('../index.html')).toContain('rel="icon" type="image/svg+xml" sizes="any" href="/src/assets/inkplot-mark.svg?no-inline"')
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
