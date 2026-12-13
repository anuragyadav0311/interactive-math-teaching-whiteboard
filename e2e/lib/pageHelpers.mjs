/**
 * Shared in-page helpers for the browser suites.
 *
 * Kept in one place so each spec does not grow its own slightly different copy of
 * "set a React-controlled input" - the subtlety that makes naive automation fail
 * against React.
 */

/**
 * Open a 3D card's overflow menu and click one of its items.
 *
 * The menu is mounted only while open, so its actions are not in the document
 * until the trigger is pressed — by design, since a closed menu used to paint,
 * take clicks and sit in the tab order. Every spec that used to query an item
 * inside a closed card must come through here.
 */
export async function clickCardMenu(page, label, { index = 0 } = {}) {
  const opened = await page.evaluate(`(() => {
    const card = document.querySelectorAll('[data-graph3d-card]')[${index}]
    const trigger = card && card.querySelector('[aria-label="More 3D graph actions"]')
    if (!trigger) return false
    trigger.click()
    return true
  })()`)
  if (!opened) throw new Error(`3D card ${index} has no overflow menu`)
  const selector = `.menu-popover [aria-label=${JSON.stringify(label)}]`
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, { label })
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
}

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
window.__openGraphCardMenu = function (index) {
  var cards = document.querySelectorAll('[data-graph3d-card]')
  var card = cards[index || 0]
  var trigger = card && card.querySelector('[aria-label="More 3D graph actions"]')
  if (!trigger) return Promise.resolve(false)
  trigger.click()
  return new Promise(function (resolve) {
    var attempts = 40
    var tick = function () {
      var menu = document.querySelector('.menu-popover')
      if (menu) resolve(true)
      else if (attempts <= 0) resolve(false)
      else { attempts -= 1; setTimeout(tick, 25) }
    }
    tick()
  })
}
window.__openCardMenu = window.__openGraphCardMenu
window.__cardMenuItems = function () {
  return Array.prototype.slice
    .call(document.querySelectorAll('.menu-popover [role="menuitem"]'))
    .map(function (node) { return node.getAttribute('aria-label') })
}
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
export const BOARD_READY = 'document.querySelector(".excalidraw .App-toolbar") !== null'

/**
 * Tool selection for the one primary toolbar (M8.R2.1).
 *
 * Excalidraw's floating toolbar is the drawing toolbar now, and the app keeps
 * only the mathematics accessories island. Specs keep speaking in product terms
 * ("Pen", "2D Board") and these helpers resolve them to whichever control owns
 * the tool, so a spec never encodes DOM internals of the vendor toolbar.
 */
export const TOOL_HELPERS = `
window.__toolAliases = {
  'Pen': 'Draw',
  'Hand (pan and orbit)': 'Hand',
  '2D Board': 'Selection',
}
window.__nativeToolButton = function (label) {
  var want = window.__toolAliases[label] || label
  return Array.prototype.slice
    .call(document.querySelectorAll('.excalidraw .App-toolbar label.ToolIcon'))
    .find(function (node) {
      var title = node.getAttribute('title') || ''
      return title === want || title.indexOf(want + ' ') === 0
    }) || null
}
window.__islandToolButton = function (label) {
  return Array.prototype.slice
    .call(document.querySelectorAll('.math-toolbar button[aria-label]'))
    .find(function (node) { return node.getAttribute('aria-label') === label }) || null
}

window.__toolButton = function (label) {
  var native = window.__nativeToolButton(label)
  if (native) return native.querySelector('input') || native
  return window.__islandToolButton(label)
}
window.__clickTool = function (label) {
  var button = window.__toolButton(label)
  if (!button) return false
  button.click()
  return true
}
window.__toolPressed = function (label) {
  var button = window.__toolButton(label)
  return Boolean(button && button.getAttribute('aria-pressed') === 'true')
}
true
`

/** True once the waiting room is showing. */
export const WAITING_ROOM_VISIBLE = `document.body.innerText.includes('waiting room')`
