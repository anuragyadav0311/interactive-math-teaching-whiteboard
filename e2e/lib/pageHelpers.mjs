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
window.__openPeoplePanel = function () {
  const toggle = Array.from(document.querySelectorAll('button[aria-controls]'))
    .find((node) => (node.textContent || '').includes('People'))
    || Array.from(document.querySelectorAll('header button'))
      .find((node) => (node.textContent || '').includes('People'))
  if (!toggle) return false
  if (toggle.getAttribute('aria-expanded') === 'true') return true
  toggle.click()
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

/** Confirm the host's durable lesson before a fixture deliberately reloads.
 * This exercises the real save status and leaves the unsaved-work prompt intact.
 */
export async function waitForConfirmedLesson(page, label = 'the lesson is confirmed saved', { requireLive = false } = {}) {
  await page.evaluate(`document.querySelector('.lesson-save-now:not(:disabled)')?.click()`)
  // Both selectors are from the real classroom header. A visible graph can
  // precede the lesson load; the save pill is mounted only after that load.
  const live = requireLive ? " && document.querySelector('.sync-status-pill .sync-dot-live') !== null" : ''
  await page.waitFor(`document.querySelector('.lesson-save-dot.dot-saved, .lesson-save-dot.dot-loaded') !== null${live}`, { label, timeoutMs: 20000 })
}

/** A selector for the roster toggle in the classroom header. */
export const ROSTER_TOGGLE = 'button[aria-controls]'

/**
 * True once the header shows this account as signed in.
 *
 * Auth is rehydrated from storage asynchronously, so a full page load renders
 * the signed-out header first. Acting before it settles is how a create click
 * ends up redirected to the sign-in page.
 */
export const AUTHENTICATED_HEADER = `document.querySelector('.site-nav a[href="/account"]') !== null`

/** True once the page is showing the classroom board (not the waiting room). */
// The native editing toolbar is intentionally absent in view mode. Require the
// real canvas and an actual role-appropriate input surface, never a shell.
export const BOARD_READY = `Boolean(document.querySelector('.excalidraw canvas') &&
  document.querySelector('.excalidraw .App-toolbar, .math-toolbar button[aria-label="Navigate"]'))`

/** Click Undo/Redo mark in Tool settings, restoring the inspector if it was closed. */
async function toolSettingsOpen(page) {
  return page.evaluate(`document.querySelector('.math-toolbar button.workspace-properties-toggle')?.getAttribute('aria-expanded') === 'true'`)
}

export async function openToolSettings(page) {
  const wasVisible = await toolSettingsOpen(page)
  if (!wasVisible) {
    await page.waitFor(`(() => {
      const action = document.querySelector('.math-toolbar button.workspace-properties-toggle')
      if (!action) return false
      action.click()
      return true
    })()`, { label: 'show properties control' })
  }
  await page.waitFor(`document.querySelector('.workspace-inspector[data-open="true"]') !== null`, { label: 'properties dock' })
  const expanded = await page.evaluate(`(() => {
    const closed = document.querySelector('.workspace-native-properties-toggle[aria-expanded="false"], .workspace-properties-reopen')
    if (!closed) return false
    closed.click()
    return true
  })()`)
  return !wasVisible || expanded
}

export async function closeToolSettings(page) {
  if (!(await toolSettingsOpen(page))) return
  await page.evaluate(`document.querySelector('.math-toolbar button.workspace-properties-toggle')?.click()`)
  await page.waitFor(`document.querySelector('.math-toolbar button.workspace-properties-toggle')?.getAttribute('aria-expanded') === 'false'`, { label: 'properties dock closed' })
}

export async function clickMarkHistory(page, label) {
  const opened = await openToolSettings(page)
  // The failure must say *why* the action is unavailable: no dock content (the
  // panel never portalled), no Mark history section (no graph selected) or the
  // chip disabled (nothing to undo/redo) behave identically through a bare
  // boolean, and the state has to be read at failure time, not once.
  try {
    await page.waitFor(`(() => {
      const dock = document.querySelector('.workspace-inspector')
      if (!dock) return false
      const wanted = ${JSON.stringify(label)}
      const action = [...dock.querySelectorAll('button')].find((button) =>
        button.getAttribute('aria-label') === wanted || button.textContent.trim() === wanted)
      return Boolean(action) && !action.disabled
    })()`, { label: `the ${label} action in the Tool settings inspector` })
  } catch (error) {
    const state = await page.evaluate(`(() => {
      const dock = document.querySelector('.workspace-inspector')
      if (!dock) return 'no-dock'
      if (dock.getAttribute('data-open') !== 'true') return 'dock-closed'
      const sections = [...dock.querySelectorAll('section')].map((section) => section.getAttribute('aria-label'))
      if (!sections.includes('Mark history')) return 'no-mark-history: ' + JSON.stringify(sections)
      const wanted = ${JSON.stringify(label)}
      const action = [...dock.querySelectorAll('button')].find((button) =>
        button.getAttribute('aria-label') === wanted || button.textContent.trim() === wanted)
      return action ? (action.disabled ? 'chip-disabled title=' + action.title : 'chip-present-not-clicked')
                    : 'chip-missing: ' + JSON.stringify(sections)
    })()`).catch(() => 'probe-failed')
    throw new Error(`${error.message} (state: ${state})`)
  }
  const target = await page.evaluate(`(() => {
    const wanted = ${JSON.stringify(label)}
    const action = [...document.querySelector('.workspace-inspector').querySelectorAll('button')].find((button) =>
      button.getAttribute('aria-label') === wanted || button.textContent.trim() === wanted)
    action.click()
    return true
  })()`)
  if (opened) await closeToolSettings(page)
  return target
}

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
  'Laser pointer': 'Laser',
}
window.__nativeToolButton = function (label) {
  var want = window.__toolAliases[label] || label
  return Array.prototype.slice
    .call(document.querySelectorAll('.excalidraw label.ToolIcon'))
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
  // Pointer mode hides Excalidraw's toolbar with CSS but keeps its labels in
  // the DOM. A hidden native click only moves the parked native tool (Q4 does
  // not adopt it back), so use the visible app control instead.
  if (native && (native.getClientRects().length > 0 || native.offsetParent !== null)) {
    return native.querySelector('input') || native
  }
  return window.__islandToolButton(label)
}
window.__openMoreTools = function () {
  var trigger = Array.prototype.slice
    .call(document.querySelectorAll('.excalidraw .App-toolbar button'))
    .find(function (node) {
      return (node.getAttribute('aria-label') || node.getAttribute('title') || '') === 'More tools'
    })
  if (!trigger) return false
  trigger.click()
  return true
}
window.__clickTool = function (label) {
  // The app island buttons toggle (clicking the active Laser parks it), so a
  // spec that arms the same tool twice must not toggle it back off. Callers
  // speak in "arm this tool" terms: an already-pressed tool needs no click.
  if (window.__toolPressed(label)) return true
  var button = window.__toolButton(label)
  if (button) {
    button.click()
    return true
  }
  // Excalidraw 0.18 keeps the laser inside the native "More tools" popover,
  // whose labels only exist while it is open. M8.P2 removed the app rail's
  // duplicate laser for writers, so the native route is the real one.
  if (!window.__openMoreTools()) return false
  return new Promise(function (resolve) {
    var deadline = Date.now() + 3000
    function attempt() {
      var item = window.__toolButton(label)
      if (item) {
        item.click()
        resolve(true)
        return
      }
      if (Date.now() > deadline) {
        resolve(false)
        return
      }
      setTimeout(attempt, 50)
    }
    attempt()
  })
}
window.__toolPressed = function (label) {
  var button = window.__toolButton(label)
  if (button) {
    // Native island tools are radio inputs; the app island reports aria-pressed.
    if (button.tagName === 'INPUT') return Boolean(button.checked)
    return button.getAttribute('aria-pressed') === 'true'
  }
  // A tool chosen from the native "More tools" popover unmounts with it; the
  // app mirrors the native box onto data-active-tool, which stays mounted.
  var mirrored = { 'Laser pointer': 'laser' }[label]
  if (!mirrored) return false
  var board = document.querySelector('[data-active-tool]')
  return board ? board.getAttribute('data-active-tool') === mirrored : false
}
true
`

/** True once the waiting room is showing. */
export const WAITING_ROOM_VISIBLE = `document.body.innerText.includes('waiting room')`

/**
 * Open an owned dashboard room's three-dot menu and pick one action.
 * Closed menus are not mounted, so the action is only reachable after the trigger.
 */
export async function openRoomAction(page, label, { roomName } = {}) {
  const opened = await page.evaluate(`(() => {
    const triggers = Array.from(document.querySelectorAll('button[aria-label^="Room actions for"]'))
    const trigger = ${roomName === undefined
      ? 'triggers[0]'
      : `triggers.find((button) => button.getAttribute('aria-label') === ${JSON.stringify(`Room actions for ${roomName}`)})`}
    if (!trigger) return false
    trigger.click()
    return true
  })()`)
  if (!opened) throw new Error(`no room action menu${roomName ? ` for ${roomName}` : ''}`)
  const selector = `.menu-popover [role="menuitem"][aria-label=${JSON.stringify(label)}]`
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, { label })
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
}
