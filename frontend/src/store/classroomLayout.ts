/**
 * Classroom layout preferences: roster width and focus (full-screen) mode.
 *
 * Pure so the clamping and persistence rules can be asserted without a DOM.
 */

export const SIDEBAR_MIN_WIDTH = 260
export const SIDEBAR_MAX_WIDTH = 560
export const SIDEBAR_DEFAULT_WIDTH = 320
export const SIDEBAR_KEYBOARD_STEP = 24
export const SIDEBAR_WIDTH_STORAGE_KEY = 'math-classroom-sidebar-width'

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)))
}

/** Read a persisted width, falling back to the default for anything unusable. */
export function parseStoredSidebarWidth(raw: string | null): number {
  // `Number('')` is 0, which would silently pin the panel to its minimum.
  if (raw === null || raw.trim() === '') return SIDEBAR_DEFAULT_WIDTH
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return SIDEBAR_DEFAULT_WIDTH
  return clampSidebarWidth(parsed)
}

/**
 * The roster sits on the right, so dragging its left edge *left* makes it wider.
 * The delta is therefore inverted relative to the pointer movement.
 */
export function widthFromDrag(
  startWidth: number,
  startX: number,
  currentX: number,
): number {
  return clampSidebarWidth(startWidth + (startX - currentX))
}

/** Arrow keys resize the focused handle; returns null for unrelated keys. */
export function widthFromKey(currentWidth: number, key: string): number | null {
  if (key === 'ArrowLeft') return clampSidebarWidth(currentWidth + SIDEBAR_KEYBOARD_STEP)
  if (key === 'ArrowRight') return clampSidebarWidth(currentWidth - SIDEBAR_KEYBOARD_STEP)
  if (key === 'Home') return SIDEBAR_MIN_WIDTH
  if (key === 'End') return SIDEBAR_MAX_WIDTH
  return null
}
