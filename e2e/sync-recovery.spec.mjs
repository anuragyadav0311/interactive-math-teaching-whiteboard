/**
 * M8.U1 — synchronisation and recovery, driven through the real UI.
 *
 * The product owner reported "this graph changed elsewhere" during ordinary
 * use, and two buttons that did not do what they said. These checks are the
 * behaviour that replaced it:
 *
 * - Looking at a graph is not editing it, so panning, zooming and Fit send
 *   nothing and cannot collide with anybody.
 * - A refused write is rebased when the two edits touched different fields, and
 *   only becomes a question when they touched the same one.
 * - When it does become a question, the refused draft is kept and "Use my
 *   version" really applies it.
 *
 * Each scenario owns a room. They are cheap to create and sharing one would
 * make a failure ambiguous.
 */

import { PageSession } from './lib/cdp.mjs'
import { PAGE_HELPERS, waitForConfirmedLesson } from './lib/pageHelpers.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'

/**
 * Records frames and can hold incoming ones.
 *
 * The hold is what makes a race deterministic: it keeps one tab's base revision
 * behind while the other commits, which is the same state a slow network
 * produces, without guessing at timing.
 */
const RECORDER = `
(() => {
  const log = []
  window.__wsLog = log
  // Holding queues incoming frames instead of delaying them by a fixed time:
  // a timer long enough to cover the test is also long enough to outlive it,
  // which makes the race depend on how fast the test happens to run.
  window.__hold = false
  window.__held = []
  window.__release = () => {
    const queue = window.__held
    window.__held = []
    window.__hold = false
    for (let index = 0; index < queue.length; index += 2) queue[index](queue[index + 1])
  }
  const Original = window.WebSocket
  function Patched(url, protocols) {
    const socket = protocols === undefined ? new Original(url) : new Original(url, protocols)
    let handler = null
    const nativeOnMessage = Object.getOwnPropertyDescriptor(Original.prototype, 'onmessage')
    Object.defineProperty(socket, 'onmessage', {
      configurable: true,
      get: () => handler,
      set: (fn) => {
        handler = fn
        // Installed through the native setter: a plain JS accessor would shadow
        // the IDL attribute and the browser would never dispatch a message.
        nativeOnMessage.set.call(socket, (event) => {
          let parsed = null
          try { parsed = JSON.parse(event.data) } catch {}
          if (parsed) log.push({ dir: 'in', type: parsed.type, code: parsed.payload && parsed.payload.code })
          if (window.__hold) window.__held.push(fn, event)
          else fn(event)
        })
      },
    })
    const send = socket.send.bind(socket)
    socket.send = (data) => {
      try {
        const parsed = JSON.parse(data)
        log.push({ dir: 'out', type: parsed.type, payload: parsed.payload })
      } catch {}
      return send(data)
    }
    return socket
  }
  Patched.prototype = Original.prototype
  Object.assign(Patched, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
  window.WebSocket = Patched
  window.__graphWrites = () =>
    log.filter((e) => e.dir === 'out' && e.type === 'GRAPH_UPDATED').length
  window.__staleCount = () =>
    log.filter((e) => e.dir === 'in' && e.type === 'ERROR' && e.code === 'STALE_GRAPH').length
  window.__errorCodes = () =>
    log.filter((e) => e.dir === 'in' && e.type === 'ERROR').map((e) => e.code || 'unknown')
})()
true
`

const roomCounter = { value: 0 }

async function makeRoom(stack, hostToken, name) {
  roomCounter.value += 1
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: hostToken,
    body: { name: `${name} ${roomCounter.value}` },
  })
  return room
}

/**
 * Wait until the stored lesson no longer lists any graph.
 *
 * The reconnect scenario restores from this lesson, so this is what "the
 * deletion is durable" means. Returns false rather than throwing, so the check
 * that depends on it reports the real state instead of aborting the suite.
 */
async function waitForLessonWithout(stack, token, roomId, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const lesson = await apiRequest(stack.apiUrl, 'GET', `/rooms/${roomId}/lesson`, { token })
      if (Array.isArray(lesson.graphs) && lesson.graphs.length === 0) return true
    } catch {
      // A 404 means no lesson yet, which is also "no graph in it".
      return true
    }
    await sleep(250)
  }
  return false
}

// This one navigation intentionally takes the "leave anyway" path while the
// stale tab holds a previous graph. Accept only a real beforeunload prompt,
// just as the user would; do not wait for the deletion to become durable.
async function navigateStaleTab(page, url) {
  let confirm = Promise.resolve()
  const unsubscribe = page.connection.on((message) => {
    if (message.sessionId === page.sessionId && message.method === 'Page.javascriptDialogOpening' && message.params.type === 'beforeunload') {
      confirm = page.send('Page.handleJavaScriptDialog', { accept: true })
    }
  })
  try {
    await page.navigate(url)
    await confirm
  } finally {
    unsubscribe()
  }
}

async function openTab(stack, token, roomCode) {  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER })
  await page.navigate(`${stack.webUrl}/`)
  await page.evaluate(
    `localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`,
  )
  await page.navigate(`${stack.webUrl}/classroom/${roomCode}`)
  await page.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
    label: 'the classroom board',
  })
  await page.evaluate(PAGE_HELPERS)
  await sleep(1_000)
  return page
}

/** Add one graph with parameters, through the real editor (M8.U3 type picker flow). */
async function addGraph(page) {
  // M8.R2.1: the consolidated toolbar's Add graph control is the island's icon
  // button ("Add graph" aria-label); it is disabled until graph write is allowed.
  await page.waitFor(
    `(() => { const b = document.querySelector('button[aria-label="Add graph"]'); return b !== null && !b.disabled })()`,
    { label: 'the add-graph control is enabled' },
  )
  await page.evaluate(`document.querySelector('button[aria-label="Add graph"]').click()`)
  await page.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', {
    label: 'the graph type picker',
  })
  await page.evaluate(`window.__clickTextContaining('2D graph', 'button')`)
  await page.waitFor('document.querySelector("dialog[open] input[id^=graph-expression]") !== null', {
    label: 'the graph editor',
  })
  await sleep(400)
  await page.evaluate(`window.__clickText('With parameters', 'button')`)
  await sleep(250)
  await page.evaluate(`window.__clickText('Add to board')`)
  await page.waitFor('document.querySelectorAll("[data-graph-id]").length === 1', {
    label: 'the graph card',
  })
  await sleep(1_500)
}

function plotCentre(page) {
  return page.evaluate(`(() => {
    const card = document.querySelector('[data-graph-id]')
    // The plot, not the first <svg> in the card: since the icon pass every
    // toolbar control is an SVG too, and grabbing one of those put the
    // "navigation" gestures on the card chrome instead of the graph.
    const svg = card.querySelector('.graph-canvas-svg') || card.querySelector('.graph-canvas')
    const box = (svg || card).getBoundingClientRect()
    return {
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
      width: Math.round(box.width),
      height: Math.round(box.height),
      onPlot: Boolean(svg),
    }
  })()`)
}

/**
 * Move a parameter slider the way a person does: press the handle, drag it,
 * release.
 *
 * Synthetic `input`/`change` events do not reproduce this component's contract
 * — it previews on `input` and writes on release — so a scripted value would
 * measure a preview that was never committed. Returns the value the board
 * actually shows afterwards, which is what the assertions compare against.
 */
async function setParameter(page, target) {
  // M8.P2: the slider lives in the docked inspector's Math category, not on the
  // card, so open it from the card's Math tools button the first time.
  await page.evaluate(`(() => {
    if (document.querySelector('.workspace-object-properties .graph-parameter-slider')) return true
    const button = document.querySelector('[data-graph-id] button[aria-label="Math tools"]')
    if (button) button.click()
    return true
  })()`)
  await page.waitFor(
    'document.querySelector(".workspace-object-properties .graph-parameter-slider") !== null',
    { label: 'the parameter slider in the inspector' },
  )
  await page.evaluate(`document.querySelector('.workspace-object-properties .graph-parameter-slider').scrollIntoView({ block: 'nearest' })`)
  const writesBefore = await page.evaluate('window.__graphWrites()')
  const valueBefore = await shownParameter(page)
  const slider = await page.evaluate(`(() => {
    const node = document.querySelector('.workspace-object-properties .graph-parameter-slider')
    if (!node) return null
    const box = node.getBoundingClientRect()
    return {
      x: box.x, y: box.y, w: box.width, h: box.height,
      min: Number(node.min), max: Number(node.max), value: Number(node.value),
    }
  })()`)
  if (!slider || slider.w < 10 || slider.h < 1) throw new Error('The graph parameter slider has no usable geometry')
  const span = slider.max - slider.min || 1
  const from = slider.x + (slider.w * ((slider.value - slider.min) / span))
  const ratio = Math.min(1, Math.max(0, (target - slider.min) / span))
  const to = slider.x + slider.w * ratio
  const y = Math.round(slider.y + slider.h / 2)
  const reachedSlider = await page.evaluate(`document.elementFromPoint(${Math.round(from)}, ${y})?.classList.contains('graph-parameter-slider')`)
  if (!reachedSlider) throw new Error('The parameter slider is obscured at its actual pointer target')
  await page.drag({ x: Math.round(from), y }, { x: Math.round(to), y }, 12)
  await page.waitFor(`window.__graphWrites() > ${writesBefore}`, { label: 'the real slider drag sends a graph mutation' })
  const shown = await shownParameter(page)
  if (!Number.isFinite(Number(shown)) || shown === valueBefore) throw new Error(`Parameter drag did not change a numeric value (${valueBefore} → ${shown})`)
  return shown
}

const shownParameter = (page) =>
  page.evaluate(`(document.querySelector('.graph-parameter-value') || {}).textContent || 'none'`)

const conflictBanners = (page) =>
  page.evaluate(`Array.from(document.querySelectorAll('[data-graph-conflict]')).map((n) => n.textContent.trim())`)

const cardOrigin = (page) =>
  page.evaluate(`(() => {
    const card = document.querySelector('[data-graph-id]')
    const box = card.getBoundingClientRect()
    return [Math.round(box.x), Math.round(box.y)]
  })()`)

export async function runSyncRecoverySuite({ stack, report }) {
  const stamp = Date.now()
  const hostAuth = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Sync Host', email: `sync-host-${stamp}@example.com`, password: 'Passw0rd!23' },
  })
  const guestAuth = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Sync Guest', email: `sync-guest-${stamp}@example.com`, password: 'Passw0rd!23' },
  })
  const hostToken = hostAuth.access_token

  // ------------------------------------------------------- looking is not editing
  {
    const room = await makeRoom(stack, hostToken, 'Navigation')
    const tabA = await openTab(stack, hostToken, room.room_code)
    const tabB = await openTab(stack, hostToken, room.room_code)
    try {
      await addGraph(tabA)
      await tabB.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the second tab to receive the graph',
      })
      await tabA.evaluate('window.__wsLog.length = 0')
      await tabB.evaluate('window.__wsLog.length = 0')

      const centre = await plotCentre(tabA)
      report.check(
        'the navigation probe targets the plot, not a toolbar icon',
        centre.onPlot && centre.width >= 200 && centre.height >= 120,
        `plot ${centre.width}x${centre.height}, onPlot=${centre.onPlot}`,
      )
      for (let index = 0; index < 100; index += 1) {
        await tabA.wheel(centre.x, centre.y, index % 2 === 0 ? -60 : 60)
        await sleep(10)
      }
      const fitted = await tabA.evaluate(`(() => {
        const buttons = Array.from(document.querySelectorAll('[data-graph-id] button'))
        const fit = buttons.find((b) => /Fit graph to its curves/i.test(b.getAttribute('aria-label') || ''))
          || buttons.find((b) => (b.textContent || '').trim() === 'Fit')
        if (fit) fit.click()
        return Boolean(fit)
      })()`)
      report.check(
        'the Fit control is reachable by its accessible name',
        fitted === true,
        fitted ? 'clicked "Fit graph to its curves"' : 'no Fit control on the card',
      )
      await tabA.drag({ x: centre.x, y: centre.y }, { x: centre.x + 50, y: centre.y + 25 }, 10)
      await sleep(1_500)

      const writes = await tabA.evaluate('window.__graphWrites()')
      const lastWrite = await tabA.evaluate(`(() => {
        const frame = [...window.__wsLog].reverse()
          .find((e) => e.dir === 'out' && e.type === 'GRAPH_UPDATED')
        if (!frame || !frame.payload) return null
        const graph = frame.payload.graph || {}
        return {
          id: String(graph.id || '').slice(0, 8),
          revision: graph.meta && graph.meta.revision,
          operationId: Boolean(frame.payload.operationId),
        }
      })()`)
      report.check(
        '100 local pan/zoom/Fit actions send no graph writes',
        writes === 0,
        `${writes} GRAPH_UPDATED frame(s) sent${lastWrite ? ` — last: ${JSON.stringify(lastWrite)}` : ''}`,
      )
      report.check(
        'ordinary navigation raises no conflict',
        (await conflictBanners(tabA)).length === 0 && (await conflictBanners(tabB)).length === 0,
        'no conflict strip in either tab',
      )
    } finally {
      await tabA.close()
      await tabB.close()
    }
  }

  // ------------------------------------------- a stale navigation is not a conflict
  {
    const room = await makeRoom(stack, hostToken, 'Stale navigation')
    const tabA = await openTab(stack, hostToken, room.room_code)
    const tabB = await openTab(stack, hostToken, room.room_code)
    try {
      await addGraph(tabA)
      await tabB.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph in the second tab',
      })
      // B stops hearing the server, so its base revision falls behind.
      await tabB.evaluate('window.__hold = true')
      const centreA = await plotCentre(tabA)
      for (let index = 0; index < 20; index += 1) {
        await tabA.wheel(centreA.x, centreA.y, index % 2 === 0 ? -60 : 60)
        await sleep(15)
      }
      // B navigates too. Under the old rule this was a conflict.
      const centreB = await plotCentre(tabB)
      for (let index = 0; index < 5; index += 1) {
        await tabB.wheel(centreB.x, centreB.y, -60)
        await sleep(30)
      }
      await tabB.evaluate('window.__release()')
      await sleep(2_500)

      report.check(
        'navigating on a stale base raises no conflict',
        (await conflictBanners(tabB)).length === 0,
        (await conflictBanners(tabB))[0] ?? 'no conflict strip',
      )
      report.check(
        'navigating on a stale base sends nothing that could be refused',
        (await tabB.evaluate('window.__graphWrites()')) === 0,
        `${await tabB.evaluate('window.__graphWrites()')} write(s) from the second tab`,
      )
    } finally {
      await tabA.close()
      await tabB.close()
    }
  }

  // ------------------------------- independent fields merge without losing either
  {
    const room = await makeRoom(stack, hostToken, 'Independent fields')
    const tabA = await openTab(stack, hostToken, room.room_code)
    const tabB = await openTab(stack, hostToken, room.room_code)
    try {
      await addGraph(tabA)
      await tabB.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph in the second tab',
      })
      const before = await cardOrigin(tabA)
      await tabB.evaluate('window.__hold = true')

      // A moves the card, by the handle the card offers for it (the merged card
      // puts buttons in the header, so a fixed offset no longer lands on it).
      const header = await tabA.evaluate(`(() => {
        const h = document.querySelector('[data-graph-id] button.graph-drag-handle')
        if (!h) return null
        const box = h.getBoundingClientRect()
        return { x: Math.round(box.x + 12), y: Math.round(box.y + box.height / 2) }
      })()`)
      await tabA.drag(header, { x: header.x + 70, y: header.y + 45 }, 10)
      await sleep(1_200)
      const moved = await cardOrigin(tabA)

      // B changes a parameter against its stale base: a different field.
      const rebasedValue = await setParameter(tabB, 5)
      await sleep(1_200)
      await tabB.evaluate('window.__release()')
      await sleep(2_500)

      report.check(
        'a parameter edit on a stale base is rebased, not refused',
        (await conflictBanners(tabB)).length === 0,
        (await conflictBanners(tabB))[0] ?? 'no conflict strip',
      )
      report.check(
        'the rebase keeps the parameter edit',
        (await shownParameter(tabB)) === rebasedValue && Number.isFinite(Number(rebasedValue)) && rebasedValue !== '1',
        `second tab shows ${await shownParameter(tabB)} (edited to ${rebasedValue})`,
      )
      report.check(
        'the rebase does not undo the other move',
        JSON.stringify(await cardOrigin(tabA)) === JSON.stringify(moved) &&
          JSON.stringify(moved) !== JSON.stringify(before),
        `card moved ${JSON.stringify(before)} -> ${JSON.stringify(moved)} and stayed`,
      )
    } finally {
      await tabA.close()
      await tabB.close()
    }
  }

  // ---------------------------------- a real collision keeps both, and recovers mine
  {
    const room = await makeRoom(stack, hostToken, 'Same field')
    const tabA = await openTab(stack, hostToken, room.room_code)
    const tabB = await openTab(stack, hostToken, room.room_code)
    try {
      await addGraph(tabA)
      await tabB.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph in the second tab',
      })
      await tabB.evaluate('window.__hold = true')

      const serverValue = await setParameter(tabA, 3)
      await sleep(1_500)
      const myValue = await setParameter(tabB, 5)
      await sleep(1_200)
      await tabB.evaluate('window.__release()')
      await sleep(3_000)

      const banners = await conflictBanners(tabB)
      report.check(
        'two edits to the same parameter become a question, not a silent loss',
        banners.length === 1,
        banners[0]?.slice(0, 90) ?? 'no conflict strip',
      )
      report.check(
        'the server copy is shown while the question is open',
        Number.isFinite(Number(serverValue)) && (await shownParameter(tabB)) === serverValue,
        `board shows ${await shownParameter(tabB)} (server: ${serverValue})`,
      )

      await tabB.evaluate('window.__wsLog.length = 0')
      await tabB.evaluate(`(() => {
        const button = Array.from(document.querySelectorAll('button'))
          .find((b) => /Use my version/.test(b.textContent || ''))
        if (button) button.click()
        return Boolean(button)
      })()`)
      await sleep(2_500)

      report.check(
        '"Use my version" applies the refused edit',
        Number.isFinite(Number(myValue)) && (await shownParameter(tabB)) === myValue,
        `board shows ${await shownParameter(tabB)} (mine was ${myValue})`,
      )
      report.check(
        '"Use my version" actually writes the recovered content',
        (await tabB.evaluate('window.__graphWrites()')) === 1,
        `${await tabB.evaluate('window.__graphWrites()')} write(s) sent`,
      )
      report.check(
        'the recovered edit reaches the other tab',
        (await shownParameter(tabA)) === myValue,
        `other tab shows ${await shownParameter(tabA)}`,
      )
      report.check(
        'the conflict strip clears once it is answered',
        (await conflictBanners(tabB)).length === 0,
        'no conflict strip remains',
      )
    } finally {
      await tabA.close()
      await tabB.close()
    }
  }

  // ------------------------------------------------------- keep theirs is a decision
  {
    const room = await makeRoom(stack, hostToken, 'Keep theirs')
    const tabA = await openTab(stack, hostToken, room.room_code)
    const tabB = await openTab(stack, hostToken, room.room_code)
    try {
      await addGraph(tabA)
      await tabB.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph in the second tab',
      })
      await tabB.evaluate('window.__hold = true')
      const keptValue = await setParameter(tabA, 3)
      await sleep(1_500)
      await setParameter(tabB, 5)
      await sleep(1_200)
      await tabB.evaluate('window.__release()')
      await sleep(3_000)

      // Count only what "Keep theirs" itself does, not the edit that led here.
      await tabB.evaluate('window.__wsLog.length = 0')
      await tabB.evaluate(`(() => {
        const button = Array.from(document.querySelectorAll('button'))
          .find((b) => /Keep theirs/.test(b.textContent || ''))
        if (button) button.click()
        return Boolean(button)
      })()`)
      await sleep(1_500)

      report.check(
        '"Keep theirs" keeps the server copy and clears the question',
        Number.isFinite(Number(keptValue)) && (await shownParameter(tabB)) === keptValue && (await conflictBanners(tabB)).length === 0,
        `board shows ${await shownParameter(tabB)} with ${(await conflictBanners(tabB)).length} strip(s)`,
      )
      report.check(
        '"Keep theirs" sends no write of its own',
        (await tabB.evaluate('window.__graphWrites()')) === 0,
        `${await tabB.evaluate('window.__graphWrites()')} write(s) from the second tab`,
      )
    } finally {
      await tabA.close()
      await tabB.close()
    }
  }

  // ------------------------------- a deletion is not undone by a reconnecting tab
  {
    const room = await makeRoom(stack, hostToken, 'Deletion')
    const tabA = await openTab(stack, hostToken, room.room_code)
    const tabB = await openTab(stack, hostToken, room.room_code)
    try {
      await addGraph(tabA)
      await tabB.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph in the second tab',
      })

      // A deletes it. B keeps its own copy until it hears about it.
      await tabB.evaluate('window.__hold = true')
      await tabA.evaluate(`(() => {
        const button = document.querySelector('[data-graph-id] button[aria-label="Delete graph"]')
        if (button) button.click()
        return Boolean(button)
      })()`)
      await sleep(1_500)
      report.check(
        'the first tab removes the graph',
        (await tabA.evaluate('document.querySelectorAll("[data-graph-id]").length')) === 0,
        'no card remains in the tab that deleted it',
      )

      // The second tab reconnects with its own stale copy still in memory.
      //
      // This is the M8.U2 race itself: reconnect *inside* the autosave window,
      // before the deletion has reached the saved lesson. The reconnecting tab
      // restores the graph from that stale lesson and publishes it again; the
      // room's tombstone is what must refuse it, so no card survives. Waiting
      // for the save instead would only test the save.
      await tabB.evaluate('window.__wsLog.length = 0')
      await navigateStaleTab(tabB, `${stack.webUrl}/classroom/${room.room_code}`)
      await tabB.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
        label: 'the reconnected board',
      })
      await sleep(2_500)

      const cardsInWindow = await tabB.evaluate(
        'document.querySelectorAll("[data-graph-id]").length',
      )
      const republishedInWindow = await tabB.evaluate(
        `window.__wsLog.filter((e) => e.dir === 'out' && e.type === 'GRAPH_CREATED').length`,
      )
      const refusedInWindow = await tabB.evaluate(
        `window.__wsLog.filter((e) => e.dir === 'in' && e.type === 'ERROR' && e.code === 'GRAPH_WAS_DELETED').length`,
      )
      report.check(
        'a deleted graph is not resurrected by a tab reconnecting inside the autosave window',
        cardsInWindow === 0,
        `${cardsInWindow} card(s) after an immediate reconnect; ${republishedInWindow} GRAPH_CREATED, ${refusedInWindow} refused`,
      )
      report.check(
        'a stale republish inside the autosave window is refused by the room',
        republishedInWindow === 0 || refusedInWindow > 0,
        republishedInWindow === 0
          ? 'the tab published nothing'
          : `${refusedInWindow} GRAPH_WAS_DELETED refusal(s) for ${republishedInWindow} publish(es)`,
      )

      // A reconnect *after* the deletion is durable takes the ordinary path: the
      // lesson no longer lists the graph, so nothing is even sent.
      const durable = await waitForLessonWithout(stack, hostToken, room.id, 15_000)
      report.check(
        'the deletion reaches the saved lesson before the second reconnect is tested',
        durable,
        durable ? 'the stored lesson no longer lists the graph' : 'the saved lesson still lists it',
      )
      await waitForConfirmedLesson(tabB, 'the ordinary post-deletion reload has a confirmed lesson')
      await tabB.evaluate('window.__wsLog.length = 0')
      await tabB.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
      await tabB.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
        label: 'the reconnected board',
      })
      await sleep(2_500)

      const cardsAfter = await tabB.evaluate('document.querySelectorAll("[data-graph-id]").length')
      const republished = await tabB.evaluate(
        `window.__wsLog.filter((e) => e.dir === 'out' && e.type === 'GRAPH_CREATED').length`,
      )
      report.check(
        'a deleted graph is not resurrected by a reconnecting tab',
        cardsAfter === 0,
        `${cardsAfter} card(s) after reconnecting`,
      )
      report.check(
        'a reconnecting tab does not republish the deleted graph',
        republished === 0,
        `${republished} GRAPH_CREATED frame(s) after reconnecting`,
      )
    } finally {
      await tabA.close()
      await tabB.close()
    }
  }

  // ---------------------------------------------------------------- share a window
  {
    const room = await makeRoom(stack, hostToken, 'Share view')
    const invite = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, {
      token: hostToken,
      body: {},
    })
    await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
      token: guestAuth.access_token,
      body: { token: invite.token },
    })
    await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${room.id}/members/${guestAuth.user.id}/admit`,
      { token: hostToken, body: {} },
    )

    const host = await openTab(stack, hostToken, room.room_code)
    const guest = await openTab(stack, guestAuth.access_token, room.room_code)
    try {
      await addGraph(host)
      await guest.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph in the participant tab',
      })

      // The host zooms in, then shares that window.
      const centre = await plotCentre(host)
      for (let index = 0; index < 6; index += 1) await host.wheel(centre.x, centre.y, -80)
      await sleep(600)
      const hostView = await host.evaluate(`(() => {
        const text = Array.from(document.querySelectorAll('[data-graph-id] text'))
          .map((n) => n.textContent)
        return text.join(',')
      })()`)
      await host.evaluate(`(() => {
        if (!document.querySelector('.workspace-object-properties [role="tablist"]')) {
          document.querySelector('[data-graph-id] button[aria-label="Math tools"]')?.click()
        }
      })()`)
      await host.waitFor(`document.querySelector('.workspace-object-properties [role="tablist"]') !== null`, { label: 'graph properties categories' })
      await host.evaluate(`window.__clickText('View', '.workspace-object-properties [role="tab"]')`)
      await host.waitFor(`Array.from(document.querySelectorAll('.workspace-object-properties button')).some(b => b.textContent.trim() === 'Sync view with everyone')`, { label: 'the host View inspector exposes sync' })
      const shared = await host.evaluate(`window.__clickText('Sync view with everyone', '.workspace-object-properties button')`)
      await guest.waitFor(`Array.from(document.querySelectorAll('[data-graph-id] text')).map(n => n.textContent).join(',') === ${JSON.stringify(hostView)}`, { label: 'participant axes follow the shared graph view' })
      const guestView = await guest.evaluate(`(() => {
        const text = Array.from(document.querySelectorAll('[data-graph-id] text'))
          .map((n) => n.textContent)
        return text.join(',')
      })()`)

      report.check(
        'the host can share a graph window',
        shared === true,
        shared ? 'Sync view with everyone was offered and clicked in View' : 'no Sync view with everyone control',
      )
      report.check(
        'a shared window reaches the participant',
        guestView === hostView && guestView.length > 0,
        `participant axes read "${guestView.slice(0, 40)}"`,
      )
    } finally {
      await host.close()
      await guest.close()
    }
  }
}
