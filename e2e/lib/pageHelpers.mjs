/**
 * Shared in-page helpers for the browser suites.
 *
 * Kept in one place so each spec does not grow its own slightly different copy of
 * "set a React-controlled input" - the subtlety that makes naive automation fail
 * against React.
 */

/** Installs `window.__setValue` and `window.__clickText`. Evaluate once per page. */
export const PAGE_HELPERS = `
window.__setValue = function (selector, value) {
  const element = document.querySelector(selector)
  if (!element) return false
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
  setter.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}
window.__clickText = function (text, selector) {
  const nodes = Array.from(document.querySelectorAll(selector || 'button'))
  const match = nodes.find((node) => (node.textContent || '').trim() === text)
  if (!match) return false
  match.click()
  return true
}
window.__clickTextContaining = function (text, selector) {
  const nodes = Array.from(document.querySelectorAll(selector || 'button'))
  const match = nodes.find((node) => (node.textContent || '').includes(text))
  if (!match) return false
  match.click()
  return true
}
window.__text = function () { return document.body.innerText || '' }
true
`

/** A selector for the roster toggle in the classroom header. */
export const ROSTER_TOGGLE = 'button[aria-controls]'

/**
 * True once the header shows this account as signed in.
 *
 * Auth is rehydrated from storage asynchronously, so a full page load renders
 * the signed-out header first. Acting before it settles is how a create click
 * ends up redirected to the sign-in page.
 */
export function signedInAs(name) {
  return `((document.querySelector('.user-name') || {}).textContent || '').trim() === ${JSON.stringify(name)}`
}

/** True once the page is showing the classroom board (not the waiting room). */
export const BOARD_READY = 'document.querySelector(".board-toolbar") !== null'

/** True once the waiting room is showing. */
export const WAITING_ROOM_VISIBLE = `document.body.innerText.includes('waiting room')`
