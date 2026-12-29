/**
 * M8.Q2 follow-up: classroom synchronisation in a real browser, two ordinary
 * sessions, disposable stack.
 *
 * The Q2 unit tests proved the ack-gated board protocol and the graph /
 * equation / annotation merge rules in isolation; nothing exercised the
 * classroom workflow end to end on the final Q2 code. This spec does that with
 * two accounts registered through the real form and one room joined through the
 * real invite dialog:
 *
 *   1. a participant's native board stroke reaches the host (BOARD_UPDATE +
 *      BOARD_ACK, and ink in the host's screenshot);
 *   2. the host's stroke reaches the participant;
 *   3. a graph added and edited in the UI appears on both;
 *   4. an equation inserted in the UI appears on both;
 *   5. a graph annotation drawn by the participant appears on the host;
 *   6. after an ordinary socket drop, changes the host makes while the
 *      participant is disconnected converge on reconnect through BOARD_SNAPSHOT
 *      — without a page reload, and without losing the participant's own work.
 *
 * The reconnect is the app's own path: the live WebSocket is closed with 4000
 * (what an abnormal drop looks like to onclose), and while the host makes its
 * offline edits the spec only refuses new sockets so the participant cannot
 * silently reconnect early. Once resumed, the page's own retry timer opens a
 * fresh socket with a fresh ticket and receives the server snapshot.
 */
import { PageSession, MODIFIER } from './lib/cdp.mjs'
import {
  AUTHENTICATED_HEADER,
  BOARD_READY,
  PAGE_HELPERS,
  TOOL_HELPERS,
  WAITING_ROOM_VISIBLE,
  openRoomAction,
} from './lib/pageHelpers.mjs'
import { inkStats } from './lib/pixels.mjs'
import { apiRequest } from './lib/stack.mjs'
import { observeS1NativeState } from './lib/s1-native-observation.mjs'

const HOST = { name: 'Qiu Host', email: 'q2-board-sync-host@example.com', password: 'Passw0rd!23' }
const GUEST = { name: 'Quin Guest', email: 'q2-board-sync-guest@example.com', password: 'Passw0rd!23' }
const ROOM_NAME = 'Q2 board sync room'

/** Records board/graph/equation frames and gives the spec a way to drop a socket. */
const WS_HOOK = `
(() => {
  const Native = window.WebSocket
  window.__wsLog = []
  window.__wsErrors = []
  window.__wsCloses = []
  window.__wsSockets = []
  window.__wsPaused = false
  window.__wsBlocked = 0
  window.__wsOpened = 0
  const keep = (dir, raw) => {
    try {
      const frame = JSON.parse(raw)
      if (frame && typeof frame.type === 'string' && /^(BOARD|EQUATION_|GRAPH_|OBJECT_)/.test(frame.type)) {
        window.__wsLog.push({ dir, type: frame.type, payload: frame.payload })
      }
      if (dir === 'in' && frame && typeof frame.type === 'string' && frame.type === 'ERROR') {
        window.__wsErrors.push({ code: frame.code, message: frame.message, payload: frame.payload })
      }
    } catch {}
  }
  // While paused, a reconnect attempt gets a socket that fails immediately,
  // which is how the app sees a refused connection; the retry timer keeps
  // running on its own.
  function BlockedSocket() {
    this.readyState = 3
    this.onopen = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
    window.__wsBlocked += 1
    const self = this
    setTimeout(() => {
      if (typeof self.onclose === 'function') self.onclose({ code: 1006, reason: 'blocked' })
    }, 0)
  }
  BlockedSocket.prototype.close = function () {}
  BlockedSocket.prototype.send = function () {}
  function Wrapped(url, protocols) {
    const isClassroom = typeof url === 'string' && url.includes('/ws/rooms/')
    if (!isClassroom) {
      return protocols === undefined ? new Native(url) : new Native(url, protocols)
    }
    if (window.__wsPaused) return new BlockedSocket()
    const ws = protocols === undefined ? new Native(url) : new Native(url, protocols)
    window.__wsSockets.push(ws)
    ws.addEventListener('open', () => { window.__wsOpened += 1 })
    ws.addEventListener('close', (event) => {
      window.__wsCloses.push({ code: event.code, reason: event.reason, wasClean: event.wasClean })
    })
    ws.addEventListener('message', (event) => keep('in', event.data))
    const send = ws.send.bind(ws)
    ws.send = function (data) {
      keep('out', data)
      return send(data)
    }
    return ws
  }
  Wrapped.prototype = Native.prototype
  Wrapped.CONNECTING = Native.CONNECTING
  Wrapped.OPEN = Native.OPEN
  Wrapped.CLOSING = Native.CLOSING
  Wrapped.CLOSED = Native.CLOSED
  window.WebSocket = Wrapped
  window.__q2ws = {
    pause() { window.__wsPaused = true },
    resume() { window.__wsPaused = false },
    drop() {
      const open = window.__wsSockets.filter((ws) => ws.readyState === 1)
      for (const ws of open) ws.close(4000, 'q2 reconnect check')
      return {
        closed: open.length,
        states: window.__wsSockets.map((ws) => ws.readyState),
        paused: window.__wsPaused,
      }
    },
    mark() { return window.__wsLog.length },
    frames(prefix, from = 0) {
      return window.__wsLog.slice(from).filter((f) => f.type.startsWith(prefix))
    },
    blocked() { return window.__wsBlocked },
    opened() { return window.__wsOpened },
    connected() {
      const ws = window.__wsSockets[window.__wsSockets.length - 1]
      return Boolean(ws && ws.readyState === 1)
    },
  }
})()
`

/** Sets a React-controlled input and dispatches input, like a typist. */
const SET_VALUE = `
window.__q2SetValue = function (selector, value) {
  const input = document.querySelector(selector)
  if (!input) return false
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}
`

/** A board point not covered by toolbars, dialogs, graph cards or equations. */
const BOARD_POINT = `
window.__q2Point = function (fx, fy) {
  const host = document.querySelector('.excalidraw')
  if (!host) return null
  const rect = host.getBoundingClientRect()
  const offsets = [[0, 0], [28, 0], [-28, 0], [0, 28], [0, -28], [40, 40], [-40, -40], [40, -40], [-40, 40]]
  for (const [dx, dy] of offsets) {
    const x = rect.left + rect.width * fx + dx
    const y = rect.top + rect.height * fy + dy
    const el = document.elementFromPoint(x, y)
    if (!el || !el.closest('.excalidraw')) continue
    if (el.closest('.App-toolbar, .App-menu, .math-toolbar, dialog, .invite-dialog, [data-graph-id], .equation-card')) continue
    return { x: Math.round(x), y: Math.round(y) }
  }
  return null
}
`

async function installHelpers(page) {
  await page.evaluate(PAGE_HELPERS + TOOL_HELPERS + SET_VALUE + BOARD_POINT + `
    window.__eqCards = () => document.querySelectorAll('.equation-card').length
    window.__graphCards = () => Array.from(document.querySelectorAll('[data-graph-id]')).map((el) => ({
      id: el.getAttribute('data-graph-id'),
      label: el.getAttribute('aria-label') || '',
      selected: el.classList.contains('is-selected'),
      annotations: el.querySelectorAll('[data-annotation-id]').length,
    }))
    true
  `)
}

async function registerInBrowser(page, account, webUrl) {
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor('document.querySelector(\'[role="tab"]\') !== null', { label: 'the auth form' })
  await page.evaluate(`window.__clickText('Register', '[role="tab"]')`)
  await page.waitFor('document.querySelector("#auth-name") !== null', { label: 'the registration form' })
  await page.evaluate(`window.__setValue('#auth-name', ${JSON.stringify(account.name)})`)
  await page.evaluate(`window.__setValue('#auth-email', ${JSON.stringify(account.email)})`)
  await page.evaluate(`window.__setValue('#auth-password', ${JSON.stringify(account.password)})`)
  await page.evaluate(`window.__clickText('Create Account')`)
  await page.waitFor('window.location.pathname === "/dashboard"', { label: 'the dashboard after registration' })
}

async function readInviteUrl(page) {
  await openRoomAction(page, 'Share invitation')
  await page.waitFor(`document.querySelector('.invite-dialog .invite-status strong')?.textContent !== 'Checking link…'`,
    { label: 'invitation status to load' })
  if (await page.evaluate(`window.__text().includes('No link yet')`)) {
    await page.evaluate(`window.__clickText('Create link')`)
  }
  await page.waitFor(
    `(() => {
      const input = document.querySelector('.invite-dialog textarea.field-input')
      return Boolean(input && input.value.startsWith('http'))
    })()`,
    { label: 'the share dialog to issue an invite link' },
  )
  return page.evaluate(`document.querySelector('.invite-dialog textarea.field-input').value`)
}

async function armPen(page) {
  await page.evaluate(`window.__clickTool('Pen')`)
  await page.waitFor(`window.__toolPressed('Pen') === true`, {
    timeoutMs: 15_000,
    label: 'the Pen tool to arm',
  })
}

async function penStroke(page, fx1, fy1, fx2, fy2) {
  const from = await page.evaluate(`window.__q2Point(${fx1}, ${fy1})`)
  const to = await page.evaluate(`window.__q2Point(${fx2}, ${fy2})`)
  if (!from || !to) throw new Error(`no clear board point between (${fx1},${fy1}) and (${fx2},${fy2})`)
  await armPen(page)
  await page.drag(from, to, 10)
  const clip = {
    x: Math.max(0, Math.min(from.x, to.x) - 24),
    y: Math.max(0, Math.min(from.y, to.y) - 24),
    w: Math.abs(to.x - from.x) + 48,
    h: Math.abs(to.y - from.y) + 48,
  }
  return { from, to, clip }
}

async function waitForIncomingElement(page, elementId, fromLogIndex, label, timeoutMs = 20_000) {
  await page.waitFor(
    `window.__q2ws.frames('BOARD_UPDATE', ${fromLogIndex}).some((f) =>
       f.dir === 'in' && (f.payload?.elements ?? []).some((el) => el && el.id === ${JSON.stringify(elementId)})
     )`,
    { timeoutMs, label },
  )
}

async function waitForAck(page, operationId, fromLogIndex, label) {
  try {
    await page.waitFor(
      `(() => {
         if (${JSON.stringify(operationId)} === null) return true
         return window.__q2ws.frames('BOARD_ACK', ${fromLogIndex}).some((f) =>
           f.dir === 'in' && f.payload && f.payload.operationId === ${JSON.stringify(operationId)}
         )
       })()`,
      { timeoutMs: 20_000, label },
    )
  } catch (error) {
    const debug = await page.evaluate(`JSON.stringify({
      outs: window.__q2ws.frames('BOARD_UPDATE', ${fromLogIndex}).filter((f) => f.dir === 'out').map((f) => ({
        opId: f.payload && f.payload.operationId,
        elements: ((f.payload && f.payload.elements) || []).map((el) => el && (el.type + ':' + String(el.id).slice(0, 8))),
      })),
      acks: window.__q2ws.frames('BOARD_ACK', ${fromLogIndex}).map((f) => ({
        dir: f.dir, opId: f.payload && f.payload.operationId, applied: f.payload && f.payload.applied,
      })),
      errors: window.__wsErrors,
      allOut: window.__wsLog.slice(${fromLogIndex}).map((f) => f.dir + ':' + f.type),
      connected: window.__q2ws.connected(),
    })`)
    throw new Error(`${label} — ${debug}`)
  }
}

/** The operationId of the last outgoing BOARD_UPDATE since `fromLogIndex`. */
async function lastSentOperationId(page, fromLogIndex) {
  return page.evaluate(`(() => {
    const out = window.__q2ws.frames('BOARD_UPDATE', ${fromLogIndex}).filter((f) => f.dir === 'out')
    const last = out[out.length - 1]
    return last && last.payload ? last.payload.operationId ?? null : null
  })()`)
}

async function addGraph(page, expression) {
  const before = await page.evaluate('document.querySelectorAll("[data-graph-id]").length')
  await page.evaluate(`(() => {
    const b = document.querySelector('button[aria-label="Add graph"]')
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', { label: 'the graph type picker' })
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('.add-graph-option')).find((x) => (x.textContent || '').includes('2D graph'))
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector("dialog[open] .graph-editor-surface") !== null', { label: 'the graph editor' })
  await page.waitFor('document.querySelector(\'dialog[open] input[id^="graph-expression"]\') !== null', {
    label: 'the expression field',
  })
  await page.evaluate(`window.__setValue('dialog[open] input[id^="graph-expression"]', ${JSON.stringify(expression)})`)
  await page.waitFor(`(() => {
    const b = Array.from(document.querySelectorAll('dialog[open] button')).find((x) => (x.textContent || '').trim() === 'Add to board')
    return Boolean(b && !b.disabled)
  })()`, { label: 'the Add to board button to enable' })
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('dialog[open] button')).find((x) => (x.textContent || '').trim() === 'Add to board')
    if (b) b.click()
  })()`)
  await page.waitFor(`document.querySelectorAll("[data-graph-id]").length === ${before + 1}`, {
    timeoutMs: 20_000,
    label: `graph card ${before + 1}`,
  })
}

async function insertEquation(page, latex, expectedCount) {
  await page.evaluate(`document.querySelector('button[aria-label="Insert equation"]').click()`)
  await page.waitFor('document.querySelector("dialog[open] #equation-raw-latex") !== null', {
    label: 'the equation dialog',
  })
  await page.evaluate(`window.__setValue('#equation-raw-latex', ${JSON.stringify(latex)})`)
  await page.waitFor(`(() => {
    const b = document.querySelector('dialog[open] button[type="submit"]')
    return Boolean(b && !b.disabled)
  })()`, { timeoutMs: 15_000, label: 'the equation submit button to enable' })
  await page.evaluate(`document.querySelector('dialog[open] button[type="submit"]').click()`)
  await page.waitFor(`document.querySelector('dialog[open] #equation-raw-latex') === null`, {
    timeoutMs: 15_000,
    label: 'the equation dialog to close',
  })
  await page.waitFor(`window.__eqCards() === ${expectedCount}`, {
    timeoutMs: 20_000,
    label: `${expectedCount} equation card(s)`,
  })
}

export async function runQ2BoardSyncSuite({ stack, report }) {
  const host = await PageSession.create(stack.browser)
  const guest = await PageSession.create(stack.browser)
  try {
    await host.setViewport(1440, 900)
    await guest.setViewport(1440, 900)
    await host.send('Page.addScriptToEvaluateOnNewDocument', { source: WS_HOOK })
    await guest.send('Page.addScriptToEvaluateOnNewDocument', { source: WS_HOOK })

    // ------------------------------------------------------------- accounts
    await registerInBrowser(host, HOST, stack.webUrl)
    await registerInBrowser(guest, GUEST, stack.webUrl)

    await host.navigate(`${stack.webUrl}/`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session to rehydrate' })
    await host.evaluate(`window.__clickText('Create a room', 'main a')`)
    await host.waitFor('document.querySelector("#room-title") !== null', { label: 'the create-room form' })
    await host.evaluate(`window.__setValue('#room-title', ${JSON.stringify(ROOM_NAME)})`)
    await host.evaluate(`window.__clickText('Create & Enter Room')`)
    await host.waitFor('window.location.pathname.startsWith("/classroom/")', {
      label: 'the classroom after creating a room',
    })
    const roomCode = await host.evaluate(
      `decodeURIComponent(window.location.pathname.split('/classroom/')[1] || '')`,
    )
    await installHelpers(host)
    await host.waitFor(BOARD_READY, { label: 'the host board' })

    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session again' })
    await host.waitFor(`window.__text().includes(${JSON.stringify(ROOM_NAME)})`, {
      label: 'the room on the dashboard',
    })
    const inviteUrl = await readInviteUrl(host)
    await host.evaluate(`window.__clickText('Done')`)

    await guest.navigate(inviteUrl)
    await guest.evaluate(PAGE_HELPERS)
    await guest.waitFor(AUTHENTICATED_HEADER, { label: 'the guest session to rehydrate' })
    await guest.waitFor('document.querySelector("#join-room-code") !== null', { label: 'the join form' })
    await guest.evaluate(`window.__clickText('Join Room')`)
    await guest.waitFor(WAITING_ROOM_VISIBLE, { label: 'the waiting room' })

    await host.navigate(`${stack.webUrl}/classroom/${roomCode}`)
    await installHelpers(host)
    await host.waitFor(BOARD_READY, { label: 'the host board again' })
    // M8.Q6 canvas-first: People starts closed, so open it before roster content.
    await host.waitFor(`window.__openPeoplePanel()`, { label: 'the People panel toggle' })
    await host.waitFor(`window.__text().toUpperCase().includes('WAITING ROOM')`, {
      label: 'the waiting room section of the roster',
    })
    await host.evaluate(`window.__clickText(${JSON.stringify(`Admit ${GUEST.name}`)})`)
    await host.waitFor(`window.__text().includes(${JSON.stringify(GUEST.name)}) && !window.__text().toUpperCase().includes('WAITING ROOM')`, {
      label: 'the admitted participant in the roster',
    })
    await guest.waitFor(BOARD_READY, { label: 'the guest board after admission' })
    await installHelpers(guest)

    await host.waitFor('document.querySelector(\'button[aria-label^="Actions for"]\') !== null', {
      label: 'the participant row menu button',
    })
    await host.evaluate(`document.querySelector('button[aria-label^="Actions for"]').click()`)
    await host.waitFor(`window.__text().includes('Writing permission')`, { label: 'the permission menu' })
    await host.evaluate(`window.__clickTextContaining('Writing permission')`)
    await host.waitFor(`window.__text().toUpperCase().includes('WRITE: ALLOWED')`, {
      label: 'the roster to report writing allowed',
    })
    await guest.waitFor(
      `((document.querySelector('.access-badge') || {}).textContent || '').includes('Can edit')`,
      { label: 'the participant to receive the edit grant' },
    )
    report.check(
      'two ordinary accounts open one room: host and write-enabled participant',
      true,
      'registered through the form, joined by invite, admitted, granted write',
    )

    // ------------------------------------------- 1. participant board stroke
    const hostBefore = await host.evaluate(`window.__q2ws.mark()`)
    const guestBefore = await guest.evaluate(`window.__q2ws.mark()`)
    const guestStroke = await penStroke(guest, 0.30, 0.28, 0.42, 0.36)
    await guest.waitFor(
      `window.__q2ws.frames('BOARD_UPDATE', ${guestBefore}).some((f) =>
         f.dir === 'out' && (f.payload?.elements ?? []).some((el) => el && el.type === 'freedraw')
       )`,
      { timeoutMs: 15_000, label: 'the guest freedraw stroke to be sent' },
    )
    const guestOperationId = await lastSentOperationId(guest, guestBefore)
    await waitForAck(guest, guestOperationId, guestBefore, 'the BOARD_ACK for the guest stroke')
    const guestElementId = await guest.evaluate(`(() => {
      const frames = window.__q2ws.frames('BOARD_UPDATE', ${guestBefore}).filter((f) => f.dir === 'out')
      for (const frame of frames) {
        for (const el of frame.payload?.elements ?? []) {
          if (el && el.type === 'freedraw') return el.id
        }
      }
      return null
    })()`)
    await waitForIncomingElement(host, guestElementId, hostBefore, 'the host to receive the guest stroke')
    const hostInk = await inkStats(host, guestStroke.clip)
    report.check(
      'the participant draws on the native board and the host receives the stroke',
      Boolean(guestElementId) && hostInk.ink > 40,
      `element ${guestElementId} acked (${guestOperationId ? 'operationId present' : 'no operationId'}); host ink ${hostInk.ink}px`,
    )
    report.check(
      'the participant stroke is ack-gated by the server',
      Boolean(guestOperationId),
      `last outgoing BOARD_UPDATE carried operationId ${guestOperationId}`,
    )

    // --------------------------------------------------- 2. host board stroke
    const hostSentFrom = await host.evaluate(`window.__q2ws.mark()`)
    const guestFrom = await guest.evaluate(`window.__q2ws.mark()`)
    const hostStroke = await penStroke(host, 0.54, 0.62, 0.66, 0.70)
    await host.waitFor(
      `window.__q2ws.frames('BOARD_UPDATE', ${hostSentFrom}).some((f) => f.dir === 'out')`,
      { timeoutMs: 15_000, label: 'the host stroke to be sent' },
    )
    const hostOperationId = await lastSentOperationId(host, hostSentFrom)
    await waitForAck(host, hostOperationId, hostSentFrom, 'the BOARD_ACK for the host stroke')
    const hostElementId = await host.evaluate(`(() => {
      const frames = window.__q2ws.frames('BOARD_UPDATE', ${hostSentFrom}).filter((f) => f.dir === 'out')
      for (const frame of frames) {
        for (const el of frame.payload?.elements ?? []) {
          if (el && el.type === 'freedraw' && el.id !== ${JSON.stringify(guestElementId)}) return el.id
        }
      }
      return null
    })()`)
    await waitForIncomingElement(guest, hostElementId, guestFrom, 'the guest to receive the host stroke')
    const guestInk = await inkStats(guest, hostStroke.clip)
    report.check(
      'the host draws on the native board and the participant receives the stroke',
      Boolean(hostElementId) && guestInk.ink > 40,
      `element ${hostElementId} acked; guest ink ${guestInk.ink}px`,
    )

    // ----------------------------------------------- 3. graph add and edit
    const guestGraphFrom = await guest.evaluate(`window.__q2ws.mark()`)
    await addGraph(host, 'x^2')
    await guest.waitFor(`window.__graphCards().length === 1`, {
      timeoutMs: 20_000,
      label: 'the guest to see the new graph',
    })
    await host.evaluate(`document.querySelector('button[aria-label="Edit graph"]').click()`)
    await host.waitFor('document.querySelector(\'dialog[open] input[id^="graph-expression"]\') !== null', {
      label: 'the host graph editor',
    })
    await host.evaluate(`window.__setValue('dialog[open] input[id^="graph-expression"]', 'sin(x)')`)
    await host.waitFor(`(() => {
      const b = Array.from(document.querySelectorAll('dialog[open] button')).find((x) => (x.textContent || '').trim() === 'Save changes')
      return Boolean(b && !b.disabled)
    })()`, { label: 'the graph save button to enable' })
    await host.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('dialog[open] button')).find((x) => (x.textContent || '').trim() === 'Save changes')
      if (b) b.click()
    })()`)
    await host.waitFor(`window.__graphCards().some((card) => card.label.includes('sin'))`, {
      timeoutMs: 20_000,
      label: 'the host graph summary to show sin(x)',
    })
    // Wait for the actual update first, not just any graph frame. The server
    // advances the graph's revision on an edit without advancing the room's
    // collection revision (membership did not change).
    await guest.waitFor(`window.__q2ws.frames('GRAPH_UPDATED', ${guestGraphFrom}).some((f) => f.dir === 'in')`, {
      timeoutMs: 20_000,
      label: 'the guest to receive the canonical graph edit',
    })
    const revisions = await guest.evaluate(`window.__q2ws.frames('GRAPH_', ${guestGraphFrom})
      .filter((f) => f.dir === 'in' && ['GRAPH_CREATED', 'GRAPH_UPDATED'].includes(f.type))
      .map((f) => ({type: f.type, collection: f.payload.graphRevision, object: f.payload.graph?.meta?.revision}))`)
    await guest.waitFor(`window.__graphCards().some((card) => card.label.includes('sin'))`, {
      timeoutMs: 20_000,
      label: `the guest graph summary to show sin(x) after ${JSON.stringify(revisions)}`,
    })
    const [created, edited] = revisions
    report.check(
      'the participant renders the canonical edit without a change in graph membership',
      created?.type === 'GRAPH_CREATED' && edited?.type === 'GRAPH_UPDATED' &&
        created.collection === edited.collection && edited.object === created.object + 1,
      JSON.stringify(revisions),
    )

    // Sharing a new 2D window is another content action, not a create.
    const viewSelector = '[data-graph-view]'
    const guestOriginalView = await guest.evaluate(`document.querySelector('${viewSelector}').dataset.graphView`)
    const guestViewFrom = await guest.evaluate(`window.__q2ws.mark()`)
    const clickGraphControl = async (selector, label = '') => {
      const find = `[...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(el => !label || el.textContent.trim() === label)`
      const point = await host.waitFor(`(() => {
        const label = ${JSON.stringify(label)}
        const button = ${find}
        if (!button) return false
        button.scrollIntoView({block: 'nearest', inline: 'nearest'})
        const { left, top, width, height } = button.getBoundingClientRect()
        const x = left + width / 2, y = top + height / 2
        return button.contains(document.elementFromPoint(x, y)) ? {x, y} : false
      })()`, { label: label || selector, timeoutMs: 15_000 }).catch(async error => {
        const controls = await host.evaluate(`[...document.querySelectorAll('.workspace-inspector-frame button')]
          .map(el => ({label: el.textContent.trim(), active: el.getAttribute('aria-selected')}))`)
        throw new Error(error.message + '; sidebar controls: ' + JSON.stringify(controls))
      })
      await host.click(point.x, point.y)
    }
    await clickGraphControl('[data-graph-id] button[aria-label="Zoom in"]')
    await clickGraphControl('.workspace-inspector-tabs [role="tab"]', 'View')
    await clickGraphControl('.graph-inspector-view button', 'Sync view with everyone')
    const viewReceipt = await guest.waitFor(`window.__q2ws.frames('GRAPH_VIEW_CHANGED', ${guestViewFrom}).find(f => f.dir === 'in')`, {
      label: 'the participant to receive the new shared graph window',
    })
    const { view } = viewReceipt.payload
    const newView = [view.xMin, view.xMax, view.yMin, view.yMax].map(value => Number(value.toPrecision(12))).join(',')
    await guest.waitFor(`document.querySelector('${viewSelector}').dataset.graphView === ${JSON.stringify(newView)}`, {
      label: 'the participant to render the new shared graph window',
    })
    report.check(
      'a host zoom and explicit Sync view update the participant without changing membership',
      viewReceipt.payload.graphRevision === edited.collection && newView !== guestOriginalView,
      `collection ${viewReceipt.payload.graphRevision}, previous window ${guestOriginalView}, shared ${newView}`,
    )

    // ------------------------------------------------------- 4. equation add
    const guestEqFrom = await guest.evaluate(`window.__q2ws.mark()`)
    await insertEquation(host, 'x^2', 1)
    await guest.waitFor(`window.__eqCards() === 1`, {
      timeoutMs: 20_000,
      label: 'the guest to see the equation card',
    })
    await guest.waitFor(`document.querySelector('.equation-card .katex') !== null`, {
      timeoutMs: 10_000,
      label: 'the guest equation to render',
    })
    const equationFrames = await guest.evaluate(`window.__q2ws.frames('EQUATION_', ${guestEqFrom})`)
    report.check(
      'an equation inserted in the host UI renders on the participant',
      equationFrames.some((f) => f.dir === 'in' && f.type === 'EQUATION_CREATED'),
      `guest received ${equationFrames.filter((f) => f.dir === 'in').map((f) => f.type).join(', ')}`,
    )

    // ---------------------------------------------------- 5. graph annotation
    await guest.evaluate(`window.__clickTool('Hand (pan and orbit)')`)
    await guest.waitFor(`window.__graphCards().length === 1`, { label: 'the guest graph card', timeoutMs: 10_000 })
    const cardBox = await guest.evaluate(`(() => {
      const el = document.querySelector('[data-graph-id]')
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + 10 }
    })()`)
    await guest.click(cardBox.x, cardBox.y)
    await guest.waitFor(`document.querySelector('[data-graph-id]').classList.contains('is-selected')`, {
      timeoutMs: 10_000,
      label: 'the guest graph card to select',
    })
    const hostAnnFrom = await host.evaluate(`window.__q2ws.mark()`)
    await armPen(guest)
    await guest.waitFor(`document.querySelector('.graph-annotation-svg.is-drawing') !== null`, {
      timeoutMs: 10_000,
      label: 'the graph annotation layer to arm',
    })
    const markBox = await guest.waitFor(`(() => {
      const annotation = document.querySelector('.graph-annotation-svg.is-drawing')
      if (!annotation) return false
      const card = annotation.closest('[data-graph-id]') || document
      const svg = card.querySelector('.graph-canvas-svg')
      if (!svg) return false
      const box = svg.getBoundingClientRect()
      const points = []
      for (const ax of [0.3, 0.42, 0.54, 0.2, 0.66]) {
        for (const ay of [0.4, 0.52, 0.28, 0.64]) {
          const x = box.left + box.width * ax
          const y = box.top + box.height * ay
          const hit = document.elementFromPoint(x, y)
          if (hit && hit.closest('.graph-annotation-svg') === annotation) points.push({ x, y })
        }
      }
      if (points.length < 2) return false
      return { from: points[0], to: points[points.length - 1] }
    })()`, { timeoutMs: 10_000, label: 'an exposed point on the annotation layer' })
    await guest.drag(markBox.from, markBox.to, 6)
    await guest.waitFor(`window.__graphCards()[0]?.annotations === 1`, {
      timeoutMs: 20_000,
      label: 'the guest annotation on its graph',
    })
    await host.waitFor(`window.__graphCards()[0]?.annotations === 1`, {
      timeoutMs: 20_000,
      label: 'the host to see the guest annotation',
    })
    const annotationFrames = await host.evaluate(`window.__q2ws.frames('GRAPH_ANNOTATION', ${hostAnnFrom})`)
    report.check(
      'a graph annotation drawn by the participant appears on the host',
      annotationFrames.some((f) => f.dir === 'in'),
      `host received ${annotationFrames.filter((f) => f.dir === 'in').map((f) => f.type).join(', ')}`,
    )
    await guest.evaluate(`window.__clickTool('Hand (pan and orbit)')`)

    // ------------------------------------- 6. ordinary reconnect convergence
    // The participant's socket drops (close 4000: abnormal closure -> onclose
    // schedules the app's own reconnect). New sockets are refused only until
    // the host's offline edits are acked, then the retry timer is left alone.
    await guest.evaluate(`window.__q2Marker = 'alive'`)
    const guestReconnectFrom = await guest.evaluate(`window.__q2ws.mark()`)
    const openedBefore = await guest.evaluate(`window.__q2ws.opened()`)
    await guest.evaluate(`window.__q2ws.pause()`)
    const dropped = await guest.evaluate(`window.__q2ws.drop()`)
    await guest.waitFor(`window.__q2ws.connected() === false`, {
      timeoutMs: 10_000,
      label: 'the guest socket to close',
    })
    try {
      await guest.waitFor(`window.__q2ws.blocked() >= 1`, {
        timeoutMs: 15_000,
        label: 'the guest reconnect attempt to be refused while the host edits',
      })
    } catch (error) {
      const details = await guest.evaluate(`JSON.stringify({
        dropped: ${JSON.stringify(dropped)},
        closes: window.__wsCloses,
        opened: window.__wsOpened,
        blocked: window.__wsBlocked,
        states: window.__wsSockets.map((ws) => ws.readyState),
        status: (document.querySelector('.connection-status') || {}).textContent || document.body.innerText.slice(0, 300),
      })`)
      throw new Error(`${error.message} — ${details}`)
    }

    const hostOfflineFrom = await host.evaluate(`window.__q2ws.mark()`)
    const offlineStroke = await penStroke(host, 0.70, 0.28, 0.80, 0.36)
    await host.waitFor(
      `window.__q2ws.frames('BOARD_UPDATE', ${hostOfflineFrom}).some((f) => f.dir === 'out')`,
      { timeoutMs: 15_000, label: 'the offline host stroke to be sent' },
    )
    const offlineOperationId = await lastSentOperationId(host, hostOfflineFrom)
    await waitForAck(host, offlineOperationId, hostOfflineFrom, 'the BOARD_ACK for the offline host stroke')
    const offlineElementId = await host.evaluate(`(() => {
      const frames = window.__q2ws.frames('BOARD_UPDATE', ${hostOfflineFrom}).filter((f) => f.dir === 'out')
      for (const frame of frames) {
        for (const el of frame.payload?.elements ?? []) {
          if (el && el.type === 'freedraw' && el.id !== ${JSON.stringify(guestElementId)} && el.id !== ${JSON.stringify(hostElementId)}) return el.id
        }
      }
      return null
    })()`)
    await insertEquation(host, 'x + 1', 2)
      .catch(async () => {
        // The host's equation dialog may need the first equation to settle;
        // retry once with the exact count.
        await insertEquation(host, 'x + 1', 2)
      })

    await guest.evaluate(`window.__q2ws.resume()`)
    await guest.waitFor(
      `window.__q2ws.opened() >= ${openedBefore + 1} && window.__q2ws.connected() === true`,
      { timeoutMs: 40_000, label: 'the guest socket to reconnect on its own' },
    )
    await guest.waitFor(
      `window.__q2ws.frames('BOARD_SNAPSHOT', ${guestReconnectFrom}).some((f) =>
         f.dir === 'in' && (f.payload?.elements ?? []).some((el) => el && el.id === ${JSON.stringify(offlineElementId)})
       )`,
      { timeoutMs: 30_000, label: 'the reconnect snapshot to carry the offline host stroke' },
    )
    const snapshot = await guest.evaluate(`(() => {
      const snaps = window.__q2ws.frames('BOARD_SNAPSHOT', ${guestReconnectFrom}).filter((f) => f.dir === 'in')
      const last = snaps[snaps.length - 1]
      const ids = (last.payload?.elements ?? []).map((el) => el && el.id).filter(Boolean)
      const equations = (last.payload?.equations ?? []).length
      return { ids, equations, count: snaps.length }
    })()`)
    const expectedIds = [guestElementId, hostElementId, offlineElementId]
    const allPresent = expectedIds.every((id) => snapshot.ids.includes(id))
    await guest.waitFor(`window.__eqCards() === 2`, {
      timeoutMs: 20_000,
      label: 'the guest to show both equations after reconnect',
    })
    await guest.waitFor(`window.__graphCards()[0]?.annotations === 1`, {
      timeoutMs: 10_000,
      label: 'the guest annotation to survive reconnect',
    })
    const guestStrokesInk = await inkStats(guest, offlineStroke.clip)
    const marker = await guest.evaluate(`window.__q2Marker`)
    report.check(
      'closing the participant socket triggers the app reconnect path',
      dropped.closed >= 1,
      `closed ${dropped.closed} open socket(s) with code 4000`,
    )
    report.check(
      'after an ordinary reconnect the participant converges on the host changes made while offline',
      allPresent && snapshot.equations >= 2 && guestStrokesInk.ink > 40,
      `snapshot elements ${snapshot.ids.length} include all 3 strokes (${allPresent}); equations ${snapshot.equations}; offline stroke ink ${guestStrokesInk.ink}px`,
    )
    report.check(
      'reconnect converges in place without a page reload and keeps the participant work',
      marker === 'alive' && snapshot.ids.includes(guestElementId),
      `marker=${marker}; participant stroke ${guestElementId} still in snapshot`,
    )

    // Host keeps everything too: the offline stroke and both equations.
    const hostEqCards = await host.evaluate(`window.__eqCards()`)
    const hostInkAfter = await inkStats(host, offlineStroke.clip)
    report.check(
      'the host keeps its offline work alongside the earlier strokes and equations',
      hostEqCards === 2 && hostInkAfter.ink > 40,
      `host equation cards ${hostEqCards}; offline stroke ink ${hostInkAfter.ink}px`,
    )
  } finally {
    await host.close()
    await guest.close()
  }
}


/* ============================================================================
 * M8.S1 — authoritative collaborative editing and object transformation
 * integrity, with three isolated authenticated users (host, writer, viewer)
 * and a second tab on the writer's account.
 *
 * The owner's failure report: creating native drawings syncs, but moving,
 * resizing, rotating, restyling, reordering, grouping, deleting and undoing
 * *existing* objects does not converge on the participant's screen. Every
 * gesture below is real pointer/keyboard input; after each step the suite
 * compares actual element geometry, text, fill, opacity, bindings, grouping
 * and ordering across every client and the server-confirmed broadcast.
 * ========================================================================== */

const S1_HOST = { name: 'S1 Host', email: 'm8s1-host@example.com', password: 'Passw0rd!23' }
const S1_WRITER = { name: 'S1 Writer', email: 'm8s1-writer@example.com', password: 'Passw0rd!23' }
const S1_VIEWER = { name: 'S1 Viewer', email: 'm8s1-viewer@example.com', password: 'Passw0rd!23' }
const S1_ROOM_NAME = 'M8.S1 Transformation Integrity'
const S1_IMAGE_ID = 'm8s1-image'
const S1_IMAGE_ELEMENT_ID = 'm8s1-image-element'

const S1_WS_HOOK = `(() => {
  if (window.__m8s1Hooked) return
  window.__m8s1Hooked = true
  const Native = window.WebSocket
  window.__frames = []
  class Wrapped extends Native {
    constructor(url, protocols) {
      super(url, protocols)
      this.addEventListener('message', (event) => {
        try {
          const frame = JSON.parse(event.data)
          if (frame && typeof frame.type === 'string') {
            window.__frames.push({ dir: 'in', type: frame.type, payload: frame.payload })
          }
        } catch {}
      })
      const originalSend = this.send.bind(this)
      this.send = (data) => {
        try {
          const frame = JSON.parse(data)
          if(frame?.type==='AUTH'){
            const delay=Number(window.sessionStorage.getItem('inkplot-e2e-delay-next-auth')||0)
            if(delay>0&&delay<=5000){
              window.sessionStorage.removeItem('inkplot-e2e-delay-next-auth')
              window.__frames.push({dir:'test',type:'AUTH_DELAYED',delay})
              setTimeout(()=>{if(this.readyState===Native.OPEN)originalSend(data)},delay)
              return
            }
          }
          if (frame && ['BOARD_UPDATE', 'BOARD_ACK', 'BOARD_CLEAR'].includes(frame.type)) {
            window.__frames.push({ dir: 'out', type: frame.type, payload: frame.payload })
          }
        } catch {}
        return originalSend(data)
      }
    }
  }
  Wrapped.prototype = Native.prototype
  Wrapped.CONNECTING = Native.CONNECTING
  Wrapped.OPEN = Native.OPEN
  Wrapped.CLOSING = Native.CLOSING
  Wrapped.CLOSED = Native.CLOSED
  window.WebSocket = Wrapped
})()`

const S1_SCENE_HELPERS = `
  window.__scene = () => {
    for (let i = window.__frames.length - 1; i >= 0; i--) {
      const frame = window.__frames[i]
      if (frame.dir !== 'in' || !frame.payload || !Array.isArray(frame.payload.elements)) continue
      return frame.payload
    }
    return null
  }
  window.__els = () => (window.__scene() && window.__scene().elements) || []
  window.__live = (id) => window.__els().find((el) => el.id === id) || null
`

function s1Normalise(elements) {
  return elements.map((el, index) => ({
    id: el.id,
    type: el.type,
    index,
    x: Math.round(el.x),
    y: Math.round(el.y),
    w: Math.round(el.width),
    h: Math.round(el.height),
    angle: +Number(el.angle || 0).toFixed(2),
    stroke: el.strokeColor,
    bg: el.backgroundColor,
    fill: el.fillStyle,
    op: el.opacity,
    text: el.text || null,
    group: (el.groupIds || []).length,
    sb: el.startBinding ? el.startBinding.elementId : null,
    eb: el.endBinding ? el.endBinding.elementId : null,
    file: el.fileId || null,
  }))
}

const s1Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function s1CanvasOrigin(page) {
  return page.evaluate(`(() => {
    const c = document.querySelector('.excalidraw canvas.interactive') || document.querySelector('.excalidraw canvas')
    const r = c.getBoundingClientRect()
    return { left: r.left, top: r.top }
  })()`)
}

/** Drag using scene coordinates, mapped through each page's own canvas rect. */
async function s1Drag(page, from, to, steps = 10) {
  const origin = await s1CanvasOrigin(page)
  await page.drag(
    { x: Math.round(origin.left + from.x), y: Math.round(origin.top + from.y) },
    { x: Math.round(origin.left + to.x), y: Math.round(origin.top + to.y) },
    steps,
  )
}

async function s1Click(page, x, y) {
  const origin = await s1CanvasOrigin(page)
  await page.click(Math.round(origin.left + x), Math.round(origin.top + y))
}

async function s1DoubleClickViewport(page, x, y) {
  const px = Math.round(x)
  const py = Math.round(y)
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 1 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 1 })
  await s1Sleep(60)
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 2 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 2 })
}

async function s1ConnectSession(stack, account, token, roomCode) {
  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: S1_WS_HOOK })
  await page.navigate(`${stack.webUrl}/login`)
  await page.evaluate(`window.localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`)
  // The compiled preview has no dev-module callback to observe. Its ordinary
  // DOM editor guard below still applies; CI runs this suite in dev mode.
  const doneObserving = process.env.M8_E2E_FRONTEND !== 'preview' && account.email === S1_WRITER.email
    ? await observeS1NativeState(page, stack.webUrl) : null
  await page.navigate(`${stack.webUrl}/classroom/${roomCode}`)
  await page.evaluate(PAGE_HELPERS + TOOL_HELPERS + S1_SCENE_HELPERS)
  await page.waitFor(BOARD_READY, { label: `${account.name} board` })
  await page.waitFor(`document.querySelectorAll('.excalidraw canvas').length >= 2`, {
    label: `${account.name} canvases`,
  })
  await s1Sleep(600)
  if(doneObserving)await doneObserving()
  return page
}

async function s1LastSentOperationId(page, from) {
  return page.evaluate(`(() => {
    const out = window.__frames.slice(${from}).filter((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE')
    const last = out[out.length - 1]
    return last && last.payload ? last.payload.operationId ?? null : null
  })()`)
}

async function s1WaitAck(page, operationId, from, label) {
  await page.waitFor(
    `window.__frames.slice(${from}).some((f) => f.dir === 'in' && f.type === 'BOARD_ACK' &&
      (!${JSON.stringify(operationId)} || (f.payload && f.payload.operationId === ${JSON.stringify(operationId)})))`,
    { timeoutMs: 15_000, label: `${label} — BOARD_ACK` },
  )
  await s1Sleep(500)
}

async function s1WaitScenes(pages, predicateExpr, label, timeoutMs = 15_000) {
  const start = Date.now()
  let last = ''
  while (Date.now() - start < timeoutMs) {
    let ok = true
    for (const page of pages) {
      const value = await page.evaluate(predicateExpr)
      if (!value) {
        ok = false
        last = await page.evaluate(`JSON.stringify(window.__els().filter((el) => !el.isDeleted).map((el) => ({
          t: el.type, x: Math.round(el.x), y: Math.round(el.y), w: Math.round(el.width), op: el.opacity, text: el.text || null,
        })))`)
        break
      }
    }
    if (ok) return
    await s1Sleep(250)
  }
  throw new Error(`${label} timed out — last scene on a client: ${last}`)
}

async function s1AssertConverged(report, pages, label) {
  const scenes = []
  for (const page of pages) scenes.push(s1Normalise(await page.evaluate('window.__els()')))
  const reference = JSON.stringify(scenes[0])
  const names = ['host', 'writer', 'viewer', 'writer-tab-2']
  const mismatched = scenes
    .map((scene, index) => ({ name: names[index] || String(index), same: JSON.stringify(scene) === reference }))
    .filter((entry) => !entry.same)
    .map((entry) => entry.name)
  report.check(
    label,
    mismatched.length === 0,
    mismatched.length === 0
      ? `${scenes[0].filter((el) => !['image'].includes(el.type)).length} elements identical on every client`
      : `divergent clients: ${mismatched.join(', ')}`,
  )
}

async function s1Register(stack, account) {
  return apiRequest(stack.apiUrl, 'POST', '/auth/register', { body: account })
}

export async function runM8S1TransformsSuite({ stack, report }) {
  let host = null
  let writer = null
  let viewer = null
  let writerTab2 = null
  try {
    const hostAuth = await s1Register(stack, S1_HOST)
    const writerAuth = await s1Register(stack, S1_WRITER)
    const viewerAuth = await s1Register(stack, S1_VIEWER)
    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token: hostAuth.access_token,
      body: { name: S1_ROOM_NAME, subject: 'Mathematics' },
    })

    // Stage an image in the durable lesson so the board snapshot carries one
    // image element to move and resize (written before anyone connects, so no
    // live conflict is possible).
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGP8z8DAwMDAxIAEAAAAAP//AwB0EQMAAAAA//8DAC2c0ykAAAAASUVORK5CYII=',
      'base64',
    )
    await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.room_code}/lesson/files`, {
      token: hostAuth.access_token,
      body: { file_id: S1_IMAGE_ID, data_url: `data:image/png;base64,${png.toString('base64')}` },
    })
    await apiRequest(stack.apiUrl, 'PUT', `/rooms/${room.room_code}/lesson`, {
      token: hostAuth.access_token,
      body: {
        elements: [{
          type: 'image',
          id: S1_IMAGE_ELEMENT_ID,
          fileId: S1_IMAGE_ID,
          x: 600,
          y: 620,
          width: 200,
          height: 200,
          angle: 0,
          strokeColor: 'transparent',
          backgroundColor: 'transparent',
          fillStyle: 'solid',
          strokeWidth: 1,
          strokeStyle: 'solid',
          roughness: 0,
          opacity: 100,
          groupIds: [],
          frameId: null,
          roundness: null,
          seed: 424242,
          version: 1,
          versionNonce: 424242,
          isDeleted: false,
          boundElements: [],
          updated: 1_700_000_000_000,
          link: null,
          locked: false,
          status: 'saved',
          scale: [1, 1],
          crop: null,
        }],
        equations: [],
        graphs: [],
        graph_annotations: [],
        notes: '',
        schema_version: 3,
        base_revision: 0,
      },
    })

    const invitation = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, {
      token: hostAuth.access_token,
      body: {},
    })
    for (const auth of [writerAuth, viewerAuth]) {
      await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
        token: auth.access_token,
        body: { token: invitation.token },
      })
    }
    await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/members/${writerAuth.user.id}/admit`, {
      token: hostAuth.access_token,
      body: {},
    })
    await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/members/${viewerAuth.user.id}/admit`, {
      token: hostAuth.access_token,
      body: {},
    })

    host = await s1ConnectSession(stack, S1_HOST, hostAuth.access_token, room.room_code)
    writer = await s1ConnectSession(stack, S1_WRITER, writerAuth.access_token, room.room_code)
    viewer = await s1ConnectSession(stack, S1_VIEWER, viewerAuth.access_token, room.room_code)
    report.check(
      'host, writer and viewer join the same room as isolated accounts',
      true,
      `room ${room.room_code}; image seeded in the lesson`,
    )

    const everyone = () => [host, writer, viewer]
    const shortcutModifier = async (page) =>
      (await page.evaluate('/Mac|iPod|iPhone|iPad/.test(navigator.platform)'))
        ? MODIFIER.meta
        : MODIFIER.ctrl
    const hostShortcut = await shortcutModifier(host)
    const writerShortcut = await shortcutModifier(writer)

    // ------------------------------------------------- 1. host draws a rect
    let mark = await host.evaluate('window.__frames.length')
    await host.evaluate(`window.__clickTool('Rectangle')`)
    await s1Drag(host, { x: 400, y: 244 }, { x: 540, y: 324 }, 8)
    await s1Sleep(300)
    await host.evaluate(`document.querySelector('.excalidraw [data-testid="color-top-pick-#a5d8ff"]')?.click()`)
    await s1Sleep(200)
    await host.waitFor(
      `window.__frames.slice(${mark}).some((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE' &&
        (f.payload?.elements ?? []).some((el) => el && el.type === 'rectangle' && !el.isDeleted))`,
      { timeoutMs: 15_000, label: 'host rectangle to be sent' },
    )
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host rectangle')
    const rectId = await host.evaluate(`window.__els().find((el) => el.type === 'rectangle').id`)
    await s1WaitScenes(everyone(), `window.__live(${JSON.stringify(rectId)}) !== null`, 'writer and viewer receive the rectangle')
    await s1AssertConverged(report, everyone(), 'created rectangle converges (geometry, id, ordering)')

    // ------------------------------------------- 2. host adds a text element
    mark = await host.evaluate('window.__frames.length')
    await host.evaluate(`window.__clickTool('Text')`)
    await s1Click(host, 420, 424)
    await s1Sleep(300)
    await host.send('Input.insertText', { text: 'hello' })
    await s1Sleep(200)
    await host.key('Escape')
    await s1Sleep(500)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host text')
    const textId = await host.evaluate(`window.__els().find((el) => el.type === 'text').id`)
    await s1WaitScenes(everyone(), `window.__live(${JSON.stringify(textId)}) !== null`, 'writer and viewer receive the text')
    await s1AssertConverged(report, everyone(), 'created text converges')

    // ------------------------------- 3. writer is granted write and moves it
    await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${writerAuth.user.id}/permissions`, {
      token: hostAuth.access_token,
      body: { can_write: true },
    })
    await writer.waitFor(
      `((document.querySelector('.access-badge') || {}).textContent || '').includes('Can edit')`,
      { timeoutMs: 15_000, label: 'the writer to receive the edit grant' },
    )
    await s1Sleep(800)
    mark = await writer.evaluate('window.__frames.length')
    await writer.evaluate(`window.__clickTool('Selection')`)
    await s1Click(writer, 470, 284)
    await s1Sleep(250)
    await s1Drag(writer, { x: 470, y: 284 }, { x: 540, y: 344 }, 10)
    await writer.waitFor(
      `window.__frames.slice(${mark}).some((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE')`,
      { timeoutMs: 15_000, label: 'writer move to be sent' },
    )
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer move')
    const moved = await host.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    await s1WaitScenes(everyone(), `window.__live(${JSON.stringify(rectId)}) && Math.round(window.__live(${JSON.stringify(rectId)}).x) === ${Math.round(moved.x)}`, 'moved rectangle reaches every client')
    await s1AssertConverged(report, everyone(), 'writer moves an existing rectangle and all clients converge')

    // ------------------------------------ 4. host resizes and rotates the rect
    mark = await host.evaluate('window.__frames.length')
    await s1Click(host, moved.x + moved.width / 2, moved.y + moved.height / 2)
    await s1Sleep(300)
    await s1Drag(
      host,
      { x: moved.x + moved.width + 6, y: moved.y + moved.height + 6 },
      { x: moved.x + moved.width + 66, y: moved.y + moved.height + 56 },
      10,
    )
    await s1Sleep(400)
    await s1Drag(
      host,
      { x: moved.x + moved.width / 2 + 30, y: moved.y - 20 },
      { x: moved.x + moved.width / 2 + 180, y: moved.y + 60 },
      12,
    )
    await s1Sleep(600)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host resize/rotate')
    const transformed = await host.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    report.check(
      'resize and rotate change the rectangle',
      transformed.width > moved.width + 30 && Math.abs(transformed.angle) > 0.1,
      `w ${moved.width}→${Math.round(transformed.width)}, angle ${Number(transformed.angle).toFixed(2)}`,
    )
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(rectId)}); return el && Math.round(el.width) === ${Math.round(transformed.width)} })()`, 'resize/rotate reaches every client')
    await s1AssertConverged(report, everyone(), 'resized and rotated rectangle converges')

    // ------------------------- 5. writer restyles colour, fill and opacity
    mark = await writer.evaluate('window.__frames.length')
    await s1Click(writer, transformed.x + transformed.width / 2, transformed.y + transformed.height / 2)
    await s1Sleep(300)
    await writer.evaluate(`document.querySelector('.excalidraw [data-testid="color-top-pick-#e03131"]')?.click()`)
    await s1Sleep(300)
    await writer.evaluate(`document.querySelector('.excalidraw [data-testid="color-top-pick-#ffec99"]')?.click()`)
    await s1Sleep(300)
    await writer.evaluate(`(() => { const b = document.querySelector('.excalidraw [data-testid="fill-hachure"]'); if (b) b.click() })()`)
    await s1Sleep(300)
    await writer.evaluate(`(() => { const i = document.querySelector('.excalidraw input[data-testid="opacity"]'); if (i) i.focus() })()`)
    for (let press = 0; press < 5; press += 1) await writer.key('ArrowLeft')
    await s1Sleep(300)
    await writer.waitFor(
      `window.__frames.slice(${mark}).some((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE')`,
      { timeoutMs: 15_000, label: 'writer restyle to be sent' },
    )
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer restyle')
    const restyled = await host.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    report.check(
      'colour, fill style and opacity changes are real',
      restyled.strokeColor === '#e03131' && restyled.backgroundColor === '#ffec99' && restyled.opacity === 50,
      `stroke ${restyled.strokeColor}, bg ${restyled.backgroundColor}, opacity ${restyled.opacity}, fill ${restyled.fillStyle}`,
    )
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(rectId)}); return el && el.opacity === 50 && el.strokeColor === '#e03131' })()`, 'restyle reaches every client')
    await s1AssertConverged(report, everyone(), 'restyled rectangle converges')

    // ------------------------------- 6. writer edits the existing text in place
    const textBefore = await writer.evaluate(`window.__live(${JSON.stringify(textId)})`)
    const state = `window.__s1ReadOnlyState(${JSON.stringify(textId)})`
    const observe = await writer.evaluate("typeof window.__s1ReadOnlyState === 'function'")
    const snapshot = observe ? await writer.evaluate(state) : null
    if (observe) {
      // Exercise real Hand-tool input. A canvas origin plus scene x/y is not
      // an existing element's viewport location after a participant pans.
      await writer.evaluate(`window.__clickTool('Hand (pan and orbit)')`)
      await writer.waitFor(`${state}.activeTool === 'hand'`, { timeoutMs: 15_000, label: 'writer Hand tool' })
      await s1Drag(writer, { x: 1000, y: 210 }, { x: 1096, y: 266 }, 8)
      await writer.waitFor(`Math.abs(${state}.scroll[0] - ${snapshot.scroll[0]}) > 40`, { timeoutMs: 15_000, label: 'actual writer pan' })
      await writer.evaluate(`window.__clickTool('2D Board')`)
      await writer.waitFor(`${state}.activeTool === 'selection' && ${state}.editingId === null`, { timeoutMs: 15_000, label: 'writer selection tool' })
      const panned = await writer.evaluate(state)
      const outside = Math.abs(panned.legacyTarget.x - panned.sceneCenter.x) > panned.element.width * panned.zoom / 2 ||
        Math.abs(panned.legacyTarget.y - panned.sceneCenter.y) > panned.element.height * panned.zoom / 2
      report.check('real pan makes the legacy raw text click miss its original element', outside,
        JSON.stringify({ original: snapshot, panned }))
      if (!outside) throw new Error('The real panned target did not exercise the coordinate regression')
    }
    mark = await writer.evaluate('window.__frames.length')
    const target = observe
      ? (await writer.evaluate(state)).sceneCenter
      : await s1CanvasOrigin(writer).then(origin => ({ x: origin.left + textBefore.x + 20, y: origin.top + textBefore.y + 10 }))
    await s1DoubleClickViewport(writer, target.x, target.y)
    // Never select-all/insert into an arbitrary textarea. The actual existing
    // editor must be open with its original value before typing anything;
    // otherwise fail this fixture, not by creating an unrelated text element.
    const originalEditor = `(() => {
      const t = document.activeElement
      return t instanceof HTMLTextAreaElement && t.closest('.excalidraw') !== null
        && t.value === ${JSON.stringify(textBefore.text)}
        ${observe ? `&& ${state}.editingId === ${JSON.stringify(textId)}` : ''}
    })()`
    await writer.waitFor(originalEditor, { timeoutMs: 15_000, label: 'original text editor and value acquired before typing' })
    if (observe) console.log('S1_EXISTING_TEXT_EDITOR', JSON.stringify(await writer.evaluate(state)))
    await writer.key('a', { modifiers: writerShortcut })
    await writer.send('Input.insertText', { text: 'edited' })
    await s1Sleep(200)
    await s1Click(writer, 900, 650)
    await s1Sleep(500)
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer text edit')
    const textCount = await host.evaluate(`window.__els().filter((el) => el.type === 'text' && !el.isDeleted).length`)
    const textAfter = await host.evaluate(`window.__live(${JSON.stringify(textId)})`)
    report.check(
      'existing text is edited in place, not duplicated',
      textCount === 1 && textAfter && textAfter.text === 'edited',
      `text elements ${textCount}, content "${textAfter && textAfter.text}"`,
    )
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(textId)}); return el && el.text === 'edited' })()`, 'text edit reaches every client')
    if (observe) {
      // Restore actual viewport through ordinary input before subsequent steps
      // whose older scene-coordinate helpers assume the initial viewport.
      await writer.evaluate(`window.__clickTool('Hand (pan and orbit)')`)
      await writer.waitFor(`${state}.activeTool === 'hand'`, { timeoutMs: 15_000, label: 'restore writer Hand tool' })
      await s1Drag(writer, { x: 1096, y: 266 }, { x: 1000, y: 210 }, 8)
      await writer.waitFor(`JSON.stringify(${state}.scroll) === ${JSON.stringify(JSON.stringify(snapshot.scroll))}`,
        { timeoutMs: 15_000, label: 'writer original viewport restored' })
      await writer.evaluate(`window.__clickTool('2D Board')`)
      await writer.waitFor(`${state}.activeTool === 'selection'`, { timeoutMs: 15_000, label: 'writer selection restored' })
    }

    // --------------------------- 7. writer draws a stroke, host moves it
    mark = await writer.evaluate('window.__frames.length')
    await writer.evaluate(`window.__clickTool('Pen')`)
    await s1Drag(writer, { x: 700, y: 250 }, { x: 820, y: 290 }, 12)
    await writer.waitFor(
      `window.__frames.slice(${mark}).some((f) => f.dir === 'out' && (f.payload?.elements ?? []).some((el) => el && el.type === 'freedraw' && !el.isDeleted))`,
      { timeoutMs: 15_000, label: 'writer stroke to be sent' },
    )
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer stroke')
    const strokeId = await writer.evaluate(`window.__els().find((el) => el.type === 'freedraw' && !el.isDeleted).id`)
    await s1WaitScenes(everyone(), `window.__live(${JSON.stringify(strokeId)}) !== null`, 'stroke reaches every client')

    const strokeHost = await host.evaluate(`window.__live(${JSON.stringify(strokeId)})`)
    const strokeMid = { x: strokeHost.x + strokeHost.width / 2, y: strokeHost.y + strokeHost.height / 2 }
    mark = await host.evaluate('window.__frames.length')
    await host.evaluate(`window.__clickTool('Selection')`)
    await s1Click(host, strokeMid.x, strokeMid.y)
    await s1Sleep(250)
    await s1Drag(host, strokeMid, { x: strokeMid.x + 100, y: strokeMid.y + 100 }, 10)
    await host.waitFor(
      `window.__frames.slice(${mark}).some((f) => f.dir === 'out' && (f.payload?.elements ?? []).some((el) => el && el.id === ${JSON.stringify(strokeId)}))`,
      { timeoutMs: 15_000, label: 'host stroke move to be sent' },
    )
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host stroke move')
    const movedStroke = await host.evaluate(`window.__live(${JSON.stringify(strokeId)})`)
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(strokeId)}); return el && Math.round(el.x) === ${Math.round(movedStroke.x)} })()`, 'moved stroke reaches every client')
    await s1AssertConverged(report, everyone(), 'moved freehand stroke converges')

    // ------------------- 8. bound arrows follow their connected shapes
    mark = await writer.evaluate('window.__frames.length')
    await writer.evaluate(`window.__clickTool('Rectangle')`)
    await s1Drag(writer, { x: 320, y: 515 }, { x: 420, y: 595 }, 8)
    await s1Sleep(300)
    await writer.evaluate(`document.querySelector('.excalidraw [data-testid="color-top-pick-#a5d8ff"]')?.click()`)
    await s1Sleep(150)
    await writer.evaluate(`document.querySelector('.excalidraw [data-testid="fill-solid"]')?.click()`)
    await s1Sleep(200)
    await writer.evaluate(`window.__clickTool('Rectangle')`)
    await s1Drag(writer, { x: 540, y: 515 }, { x: 640, y: 595 }, 8)
    await s1Sleep(300)
    await writer.evaluate(`document.querySelector('.excalidraw [data-testid="color-top-pick-#a5d8ff"]')?.click()`)
    await s1Sleep(150)
    await writer.evaluate(`document.querySelector('.excalidraw [data-testid="fill-solid"]')?.click()`)
    await s1Sleep(200)
    await writer.evaluate(`window.__clickTool('Arrow')`)
    await s1Drag(writer, { x: 370, y: 555 }, { x: 590, y: 555 }, 12)
    await s1Sleep(800)
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer arrow setup')
    const arrowId = await writer.evaluate(`window.__els().find((el) => el.type === 'arrow' && !el.isDeleted).id`)
    await s1Drag(writer, { x: 400, y: 580 }, { x: 430, y: 610 }, 10)
    await s1Sleep(800)
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer bound move')
    const bound = await writer.evaluate(`window.__live(${JSON.stringify(arrowId)})`)
    report.check(
      'arrow is bound to both connected shapes',
      Boolean(bound && bound.startBinding && bound.endBinding),
      bound ? `start ${bound.startBinding && bound.startBinding.elementId}, end ${bound.endBinding && bound.endBinding.elementId}` : 'arrow missing',
    )
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(arrowId)}); return el && el.startBinding && el.endBinding })()`, 'bindings reach every client')
    await s1AssertConverged(report, everyone(), 'arrow and connected shapes converge')

    // ------------------------ 9. group, move as one, then ungroup
    await writer.evaluate(`window.__clickTool('Selection')`)
    const propertiesWereVisible = await writer.evaluate(`(() => {
      const toggle = document.querySelector('.math-toolbar button[aria-label="Hide properties"]')
      if (!toggle) return false
      toggle.click()
      return true
    })()`)
    if (propertiesWereVisible) {
      await writer.waitFor(`Boolean(document.querySelector('.math-toolbar button[aria-label="Show properties"]'))`,
        { label: 'properties hidden for marquee selection' })
    }
    const origin = await s1CanvasOrigin(writer)
    await writer.waitFor(`document.elementFromPoint(${Math.round(origin.left + 300)}, ${Math.round(origin.top + 495)})?.matches('.excalidraw canvas.interactive')`,
      { label: 'marquee starts on the interactive canvas' })
    mark = await writer.evaluate('window.__frames.length')
    await s1Drag(writer, { x: 300, y: 495 }, { x: 680, y: 660 }, 10)
    await s1Sleep(300)
    await writer.key('g', { modifiers: writerShortcut })
    await writer.waitFor(`window.__frames.slice(${mark}).some((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE' &&
      (f.payload?.elements ?? []).filter((el) => el.type === 'rectangle' && !el.isDeleted && el.y >= 490 && el.groupIds?.length === 1).length === 2)`,
      { label: 'both selected rectangles are grouped in the outgoing board update' })
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer group')
    const grouped = await writer.evaluate(`window.__els().filter((el) => !el.isDeleted && el.type === 'rectangle' && el.y >= 490).map((el) => (el.groupIds || []).length)`)
    report.check('grouping assigns a group id to both rectangles', grouped.length === 2 && grouped.every((count) => count === 1), `groupIds lengths ${JSON.stringify(grouped)}`)
    await s1AssertConverged(report, everyone(), 'grouping converges')

    mark = await writer.evaluate('window.__frames.length')
    await s1Drag(writer, { x: 400, y: 600 }, { x: 480, y: 650 }, 10)
    await s1Sleep(600)
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer group move')
    await s1AssertConverged(report, everyone(), 'group move converges')

    mark = await writer.evaluate('window.__frames.length')
    await writer.key('G', { modifiers: writerShortcut | MODIFIER.shift })
    await writer.waitFor(`window.__frames.slice(${mark}).some((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE' &&
      (f.payload?.elements ?? []).filter((el) => el.type === 'rectangle' && !el.isDeleted && el.y >= 490 && el.groupIds?.length === 0).length === 2)`,
      { label: 'both rectangles are ungrouped in the outgoing board update' })
    await s1WaitAck(writer, await s1LastSentOperationId(writer, mark), mark, 'writer ungroup')
    const ungrouped = await writer.evaluate(`window.__els().filter((el) => !el.isDeleted && el.type === 'rectangle' && el.y >= 490).map((el) => (el.groupIds || []).length)`)
    report.check('ungroup clears the group ids', ungrouped.length === 2 && ungrouped.every((count) => count === 0), `groupIds lengths ${JSON.stringify(ungrouped)}`)
    await s1AssertConverged(report, everyone(), 'ungroup converges')
    if (propertiesWereVisible) {
      await writer.evaluate(`document.querySelector('.math-toolbar button[aria-label="Show properties"]')?.click()`)
    }

    // ------------------------ 10. reorder: bring the rectangle to the front
    const orderBefore = await host.evaluate(`window.__els().filter((el) => !el.isDeleted).map((el) => el.id).indexOf(${JSON.stringify(rectId)})`)
    mark = await host.evaluate('window.__frames.length')
    const rectNow = await host.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    await s1Click(host, rectNow.x + rectNow.width / 2, rectNow.y + rectNow.height / 2)
    await s1Sleep(300)
    await host.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('.excalidraw button'))
        .find((x) => /Bring to front/i.test(x.getAttribute('title') || '') || /Bring to front/i.test(x.getAttribute('aria-label') || ''))
      if (b) b.click()
    })()`)
    await s1Sleep(500)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host reorder')
    const orderAfter = await host.evaluate(`(() => {
      const ids = window.__els().filter((el) => !el.isDeleted).map((el) => el.id)
      return { index: ids.indexOf(${JSON.stringify(rectId)}), total: ids.length }
    })()`)
    report.check(
      'reorder moves the rectangle in the element order',
      orderAfter.index > orderBefore && orderAfter.index === orderAfter.total - 1,
      `index ${orderBefore}→${orderAfter.index} of ${orderAfter.total}`,
    )
    await s1WaitScenes(everyone(), `(() => {
      const ids = window.__els().filter((el) => !el.isDeleted).map((el) => el.id)
      return ids.indexOf(${JSON.stringify(rectId)}) === ${orderAfter.index}
    })()`, 'new order reaches every client')
    await s1AssertConverged(report, everyone(), 'reordered element order converges')

    // ------------------------ 11. move and resize the image
    mark = await host.evaluate('window.__frames.length')
    await host.evaluate(`window.__clickTool('Selection')`)
    await s1Drag(host, { x: 700, y: 720 }, { x: 640, y: 660 }, 10)
    await s1Sleep(600)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host image move')
    const movedImage = await host.evaluate(`window.__live(${JSON.stringify(S1_IMAGE_ELEMENT_ID)})`)
    report.check(
      'image element moved',
      movedImage && Math.round(movedImage.x) === 540 && Math.round(movedImage.y) === 560,
      movedImage ? `x ${Math.round(movedImage.x)}, y ${Math.round(movedImage.y)}` : 'image missing',
    )
    mark = await host.evaluate('window.__frames.length')
    await s1Click(host, movedImage.x + movedImage.width / 2, movedImage.y + movedImage.height / 2)
    await s1Sleep(300)
    await s1Drag(
      host,
      { x: movedImage.x + movedImage.width, y: movedImage.y + movedImage.height },
      { x: movedImage.x + movedImage.width + 40, y: movedImage.y + movedImage.height + 40 },
      10,
    )
    await s1Sleep(600)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host image resize')
    const resizedImage = await host.evaluate(`window.__live(${JSON.stringify(S1_IMAGE_ELEMENT_ID)})`)
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(S1_IMAGE_ELEMENT_ID)}); return el && Math.round(el.width) === ${Math.round(resizedImage.width)} && Math.round(el.x) === ${Math.round(resizedImage.x)} })()`, 'image transform reaches every client')
    await s1AssertConverged(report, everyone(), 'moved and resized image converges')

    // ------------------------ 12. delete and undo an existing object
    mark = await host.evaluate('window.__frames.length')
    await s1Click(host, rectNow.x + rectNow.width / 2, rectNow.y + rectNow.height / 2)
    await s1Sleep(300)
    await host.key('Delete')
    await s1Sleep(500)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host delete')
    const deletedVisible = await host.evaluate(`(() => { const el = window.__live(${JSON.stringify(rectId)}); return el ? Boolean(el.isDeleted) : true })()`)
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(rectId)}); return el ? Boolean(el.isDeleted) : true })()`, 'deletion reaches every client')
    report.check('delete removes the rectangle on every client', deletedVisible, rectId)

    mark = await host.evaluate('window.__frames.length')
    await host.key('z', { modifiers: hostShortcut })
    await s1Sleep(500)
    await s1WaitAck(host, await s1LastSentOperationId(host, mark), mark, 'host undo')
    const undone = await host.evaluate(`(() => { const el = window.__live(${JSON.stringify(rectId)}); return el ? !el.isDeleted : false })()`)
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(rectId)}); return el ? !el.isDeleted : false })()`, 'undo reaches every client')
    report.check('undo restores the deleted rectangle on every client', undone, rectId)

    // ------------------------ 13. same-account second tab stays in sync (C-03)
    writerTab2 = await s1ConnectSession(stack, { name: S1_WRITER.name }, writerAuth.access_token, room.room_code)
    mark = await writerTab2.evaluate('window.__frames.length')
    const rectOnTab2 = await writerTab2.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    await writerTab2.evaluate(`window.__clickTool('Selection')`)
    await s1Click(writerTab2, rectOnTab2.x + rectOnTab2.width / 2, rectOnTab2.y + rectOnTab2.height / 2)
    await s1Sleep(250)
    await s1Drag(
      writerTab2,
      { x: rectOnTab2.x + rectOnTab2.width / 2, y: rectOnTab2.y + rectOnTab2.height / 2 },
      { x: rectOnTab2.x + rectOnTab2.width / 2 + 60, y: rectOnTab2.y + rectOnTab2.height / 2 + 40 },
      10,
    )
    await s1Sleep(600)
    await s1WaitAck(writerTab2, await s1LastSentOperationId(writerTab2, mark), mark, 'second-tab move')
    const tab2Moved = await writerTab2.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    await s1WaitScenes(everyone(), `(() => { const el = window.__live(${JSON.stringify(rectId)}); return el && Math.round(el.x) === ${Math.round(tab2Moved.x)} })()`, 'second-tab move reaches every client')
    await s1AssertConverged(report, [host, writer, viewer, writerTab2], 'same-account second tab converges with the first tab')

    // ---------------- 14. permission revocation blocks modifications
    await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${writerAuth.user.id}/permissions`, {
      token: hostAuth.access_token,
      body: { can_write: false },
    })
    await writer.waitFor(
      `!((document.querySelector('.access-badge') || {}).textContent || '').includes('Can edit')`,
      { timeoutMs: 15_000, label: 'the writer to see the revocation' },
    )
    await s1Sleep(800)
    const beforeRevoke = await host.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    mark = await writer.evaluate('window.__frames.length')
    await s1Drag(
      writer,
      { x: beforeRevoke.x + beforeRevoke.width / 2, y: beforeRevoke.y + beforeRevoke.height / 2 },
      { x: beforeRevoke.x + beforeRevoke.width / 2 + 90, y: beforeRevoke.y + beforeRevoke.height / 2 + 70 },
      10,
    )
    await s1Sleep(2500)
    const afterRevoke = await host.evaluate(`window.__live(${JSON.stringify(rectId)})`)
    const sentWhileRevoked = await writer.evaluate(`window.__frames.slice(${mark}).some((f) => f.dir === 'out' && f.type === 'BOARD_UPDATE')`)
    report.check(
      'revoked writer cannot modify the board',
      !sentWhileRevoked && Math.round(afterRevoke.x) === Math.round(beforeRevoke.x) && Math.round(afterRevoke.y) === Math.round(beforeRevoke.y),
      sentWhileRevoked ? 'a BOARD_UPDATE left the revoked client' : `geometry unchanged at ${Math.round(afterRevoke.x)},${Math.round(afterRevoke.y)}`,
    )
    await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${writerAuth.user.id}/permissions`, {
      token: hostAuth.access_token,
      body: { can_write: true },
    })
    await writer.waitFor(
      `((document.querySelector('.access-badge') || {}).textContent || '').includes('Can edit')`,
      { timeoutMs: 15_000, label: 'the writer to be re-granted' },
    )

    // ---------------- 15. reload: late joiner gets the accepted board, deleted stays deleted.
    // BOARD_READY is only a mounted canvas/toolbar, not authentication or
    // completion of the server's joining FIFO. Reproduce that distinction with
    // a bounded, one-use test-only AUTH pause. The old fixed 800ms wait failed
    // here with 0 vs 7 elements; the authentic final receipt restored exact
    // geometry. Keep exactly the same four-client equality criterion.
    await writer.evaluate("window.sessionStorage.setItem('inkplot-e2e-delay-next-auth','2400')")
    await writer.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
    await writer.evaluate(PAGE_HELPERS + TOOL_HELPERS + S1_SCENE_HELPERS)
    await writer.waitFor(BOARD_READY,{label:'the mounted reloaded writer board'})
    await writer.waitFor(`window.__frames.some(f=>f.dir==='test' && f.type==='AUTH_DELAYED')`,{
      timeoutMs:15000,label:'the one-use delayed AUTH fixture'})
    await writer.waitFor(`(() => {
      const frames=window.__frames
      const snapshot=frames.findIndex(f=>f.dir==='in' && f.type==='BOARD_SNAPSHOT' && Array.isArray(f.payload?.elements))
      const receipt=frames.findIndex(f=>f.dir==='in' && f.type==='USER_PRESENCE' && !!f.payload?.joinReady)
      return snapshot>=0 && receipt>snapshot
    })()`,{timeoutMs:15000,label:'authenticated writer snapshot and final join receipt'})
    const readiness=await writer.evaluate(`(() => {
      const frames=window.__frames
      const snapshot=frames.findIndex(f=>f.dir==='in' && f.type==='BOARD_SNAPSHOT')
      const receipt=frames.findIndex(f=>f.dir==='in' && f.type==='USER_PRESENCE' && !!f.payload?.joinReady)
      return {snapshot,receipt,elementCount:frames[snapshot]?.payload?.elements?.length,
        delays:frames.filter(f=>f.dir==='test'&&f.type==='AUTH_DELAYED'&&f.delay===2400).length,
        earlyWrites:frames.slice(0,receipt).filter(f=>f.dir==='out'&&f.type==='BOARD_UPDATE').length}
    })()`)
    report.check('delayed writer joins after authenticated snapshot without premature board mutation',
      readiness.delays===1&&readiness.snapshot>=0&&readiness.receipt>readiness.snapshot&&readiness.earlyWrites===0,JSON.stringify(readiness))
    await s1AssertConverged(report, [host, writer, viewer, writerTab2], 'reloaded writer receives the accepted board')

    // ---------------- 16. clear board is host-only, complete and acknowledged
    await viewer.evaluate(`document.querySelector('.workspace-board-menu-trigger')?.click()`)
    await viewer.waitFor(`document.querySelector('.workspace-board-menu[data-open="true"]') !== null`, { label: 'the viewer Board menu to open' })
    const viewerMenu = await viewer.evaluate(`(() => {
      return Array.from(document.querySelectorAll('.workspace-board-menu[data-open="true"] button'))
        .map((b) => (b.textContent || '').trim())
        .some((t) => t.startsWith('Clear board')) ? 'has-clear' : 'no-clear'
    })()`)
    report.check('viewer has no clear-board entry', viewerMenu === 'no-clear', viewerMenu)

    mark = await host.evaluate('window.__frames.length')
    await host.evaluate(`document.querySelector('.workspace-board-menu-trigger')?.click()`)
    await s1Sleep(300)
    await host.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('.workspace-board-menu[data-open="true"] button'))
        .find((x) => (x.textContent || '').trim().startsWith('Clear board'))
      if (b) b.click()
    })()`)
    await s1Sleep(500)
    const dialog = await host.evaluate(`(() => {
      const d = document.querySelector('dialog.clear-board-dialog')
      return d ? { open: d.open, text: d.innerText.replace(/\\n+/g, ' | ') } : null
    })()`)
    report.check(
      'clear-board dialog counts what it will remove',
      Boolean(dialog && dialog.open && /native/i.test(dialog.text) && /equation/i.test(dialog.text)),
      dialog ? dialog.text.slice(0, 180) : 'no dialog',
    )
    await host.evaluate(`(() => {
      const d = document.querySelector('dialog.clear-board-dialog')
      const box = d && d.querySelector('input[type="checkbox"]')
      if (box && !box.checked) box.click()
    })()`)
    await s1Sleep(200)
    await host.evaluate(`(() => {
      const d = document.querySelector('dialog.clear-board-dialog')
      const b = d && Array.from(d.querySelectorAll('button')).find((x) => /Clear board/.test((x.textContent || '').trim()) && !x.disabled)
      if (b) b.click()
    })()`)
    await host.waitFor(
      `window.__frames.slice(${mark}).some((f) => f.dir === 'in' && (f.type === 'BOARD_CLEARED' ||
        (f.type === 'BOARD_ACK' && f.payload && f.payload.mode === 'clear') ||
        (f.type === 'BOARD_UPDATE' && (f.payload?.elements ?? []).filter((el) => !el.isDeleted).length === 0)))`,
      { timeoutMs: 20_000, label: 'the server clear confirmation' },
    )
    await s1Sleep(800)
    const remaining = await host.evaluate(`window.__els().filter((el) => !el.isDeleted).length`)
    await s1WaitScenes(everyone().concat([writerTab2]), `window.__els().filter((el) => !el.isDeleted).length === 0`, 'the cleared board reaches every client')
    report.check('clear board empties every client, server-confirmed', remaining === 0, `${remaining} elements left on host`)
    const dialogGone = await host.evaluate(`document.querySelector('dialog.clear-board-dialog[open]') === null`)
    report.check('clear-board dialog closes on server confirmation', dialogGone, dialogGone ? 'closed' : 'still open')

    const readLesson = () => apiRequest(stack.apiUrl, 'GET', `/rooms/${room.room_code}/lesson`, {
      token: hostAuth.access_token,
    })
    // No browser save is needed. The store must already reflect the matching
    // acknowledged clear revision.
    const receipt = await host.evaluate(`window.__frames.slice(${mark}).find(
      f => f.dir === 'in' && f.type === 'BOARD_ACK' && f.payload?.mode === 'clear')?.payload`)
    const lesson = await readLesson()
    const counts = [lesson.elements, lesson.equations, lesson.graphs, lesson.graph_annotations]
      .map(layer => Array.isArray(layer) ? layer.length : -1)
    report.check('durable lesson reflects the acknowledged clear of every layer',
      counts.every(count => count === 0) && Boolean(receipt) && lesson.revision >= receipt.lessonRevision,
      `${counts.join('/')} objects at revision ${lesson.revision}; clear receipt ${receipt?.lessonRevision ?? 'missing'}`)
  } finally {
    for (const page of [host, writer, viewer, writerTab2]) {
      if (page) await page.close().catch(() => {})
    }
  }
}
