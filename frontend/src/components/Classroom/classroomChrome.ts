import type { UserRole } from '../../types/permissions.ts'

/**
 * Policies for the classroom workspace chrome (roadmap M4: "reduce clutter,
 * clarify roles and controls, improve responsive layout").
 *
 * Kept as pure functions so the rules can be asserted without a DOM: this repo
 * has no component test environment yet, and the rules are what actually matter.
 */

export type SessionActionId = 'share' | 'end-session'

export interface SessionAction {
  id: SessionActionId
  label: string
}

/**
 * Session controls are teacher-only and live behind a secondary disclosure.
 *
 * The roadmap asks for progressive disclosure and for teacher-only controls to
 * be visibly distinct, so they are not rendered as peer buttons next to the
 * primary classroom controls. Students get no session actions at all — their
 * only exit is Leave.
 */
export function buildSessionActions(input: {
  viewerRole: UserRole
  roomActive: boolean
}): SessionAction[] {
  if (input.viewerRole !== 'EDUCATOR') return []

  const actions: SessionAction[] = [{ id: 'share', label: 'Share invite link' }]
  if (input.roomActive) {
    actions.push({ id: 'end-session', label: 'End session' })
  }
  return actions
}

/**
 * The roster docks beside the board only on wide screens. Below this width
 * `App.css` turns `.classroom-sidebar` into an absolute overlay
 * (`@media (max-width: 900px)`), so opening it by default would cover the
 * board the teacher just created.
 */
export const SIDEBAR_DOCKED_MIN_WIDTH = 901

export function initialSidebarOpen(isWideViewport: boolean): boolean {
  return isWideViewport
}

export function isWideViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(`(min-width: ${SIDEBAR_DOCKED_MIN_WIDTH}px)`).matches
}
