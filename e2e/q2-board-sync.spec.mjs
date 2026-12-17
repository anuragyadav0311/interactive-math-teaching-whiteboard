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
import { PageSession } from './lib/cdp.mjs'
import {
  AUTHENTICATED_HEADER,
  BOARD_READY,
  PAGE_HELPERS,
  TOOL_HELPERS,
  WAITING_ROOM_VISIBLE,
  openRoomAction,
} from './lib/pageHelpers.mjs'
import { inkStats } from './lib/pixels.mjs'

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
    await host.evaluate(`window.__clickText('Create room', 'main a')`)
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
    await guest.waitFor(`window.__graphCards().some((card) => card.label.includes('sin'))`, {
      timeoutMs: 20_000,
      label: 'the guest graph summary to show sin(x)',
    })
    const guestGraphFrames = await guest.evaluate(`window.__q2ws.frames('GRAPH_', ${guestGraphFrom})`)
    const guestHasGraphFrames = guestGraphFrames.some((f) => f.dir === 'in')
    report.check(
      'a graph added and edited in the host UI appears on the participant, and the edit syncs',
      guestHasGraphFrames,
      `guest received ${guestGraphFrames.filter((f) => f.dir === 'in').map((f) => f.type).join(', ')}`,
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
