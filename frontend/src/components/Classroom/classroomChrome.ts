/**
 * Policies for the classroom workspace chrome (roadmap M4: "reduce clutter,
 * clarify roles and controls, improve responsive layout").
 *
 * Kept as pure functions so the rules can be asserted without a DOM: this repo
 * has no component test environment yet, and the rules are what actually matter.
 */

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
