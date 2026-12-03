import { describe, expect, it } from 'vitest'
import {
  clampSidebarWidth,
  parseStoredSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_KEYBOARD_STEP,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  widthFromDrag,
  widthFromKey,
} from './classroomLayout.ts'

describe('sidebar width bounds', () => {
  it('clamps to the allowed range', () => {
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_MIN_WIDTH)
    expect(clampSidebarWidth(10_000)).toBe(SIDEBAR_MAX_WIDTH)
    expect(clampSidebarWidth(400)).toBe(400)
  })

  it('falls back to the default for unusable input', () => {
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH)
    expect(clampSidebarWidth(Number.POSITIVE_INFINITY)).toBe(SIDEBAR_DEFAULT_WIDTH)
  })

  it('rounds to whole pixels', () => {
    expect(clampSidebarWidth(333.7)).toBe(334)
  })
})

describe('persisted width', () => {
  it('reads a stored number', () => {
    expect(parseStoredSidebarWidth('420')).toBe(420)
  })

  it('falls back for missing or corrupt values', () => {
    expect(parseStoredSidebarWidth(null)).toBe(SIDEBAR_DEFAULT_WIDTH)
    expect(parseStoredSidebarWidth('wide')).toBe(SIDEBAR_DEFAULT_WIDTH)
    expect(parseStoredSidebarWidth('')).toBe(SIDEBAR_DEFAULT_WIDTH)
  })

  it('clamps a stored value that is out of range', () => {
    expect(parseStoredSidebarWidth('9999')).toBe(SIDEBAR_MAX_WIDTH)
  })
})

describe('dragging the handle', () => {
  it('widens when the pointer moves left (panel is on the right)', () => {
    expect(widthFromDrag(320, 1000, 900)).toBe(420)
  })

  it('narrows when the pointer moves right', () => {
    expect(widthFromDrag(320, 1000, 1050)).toBe(270)
  })

  it('never leaves the allowed range', () => {
    expect(widthFromDrag(320, 1000, 5000)).toBe(SIDEBAR_MIN_WIDTH)
    expect(widthFromDrag(320, 1000, 0)).toBe(SIDEBAR_MAX_WIDTH)
  })
})

describe('keyboard resizing', () => {
  it('grows with ArrowLeft and shrinks with ArrowRight', () => {
    expect(widthFromKey(320, 'ArrowLeft')).toBe(320 + SIDEBAR_KEYBOARD_STEP)
    expect(widthFromKey(320, 'ArrowRight')).toBe(320 - SIDEBAR_KEYBOARD_STEP)
  })

  it('jumps to the limits with Home and End', () => {
    expect(widthFromKey(400, 'Home')).toBe(SIDEBAR_MIN_WIDTH)
    expect(widthFromKey(400, 'End')).toBe(SIDEBAR_MAX_WIDTH)
  })

  it('ignores unrelated keys so normal tabbing still works', () => {
    expect(widthFromKey(320, 'Tab')).toBeNull()
    expect(widthFromKey(320, 'a')).toBeNull()
  })
})
