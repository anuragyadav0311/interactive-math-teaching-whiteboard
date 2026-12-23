/**
 * The critical M7 browser scenarios, driven against a real stack.
 *
 * Every check here corresponds to something that unit tests cannot prove: that
 * two browsers converge, that a refused write is visible, that a PDF really
 * contains a graph, and that exporting leaves the lesson alone.
 *
 * The suite owns its data. It registers its own users through the public API,
 * provisions its own teacher through the CLI, creates its own room, and admits
 * its own student — no pre-seeded database, no fixture files.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { PageSession, MODIFIER } from './lib/cdp.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'
import { waitForConfirmedLesson } from './lib/pageHelpers.mjs'

const TEACHER = { email: 'teacher@school.edu', password: 'Passw0rd!23', name: 'A. Teacher' }
const STUDENT = { email: 'student@school.edu', password: 'Passw0rd!23', name: 'S. Student' }

/** Runs inside the page: set a React-controlled input's value properly. */
const SET_VALUE = `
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
window.__graphCards = function () {
  return Array.from(document.querySelectorAll('[data-graph-id]')).map((node) => ({
    id: node.getAttribute('data-graph-id'),
    label: node.getAttribute('aria-label'),
    conflict: node.querySelector('[data-graph-conflict]') !== null,
    editable: node.className.includes('is-editable'),
    summary: (node.querySelector('.graph-card-summary') || {}).textContent || '',
  }))
}
window.__graphs = function () { return window.__graphCards() }
true
`

export async function runGraphSuite({ stack, report, teacherToken, studentToken, room }) {
  const teacher = await PageSession.create(stack.browser)
  await teacher.setViewport(1440, 900)
  await seedSession(teacher, stack.webUrl, teacherToken)
  await teacher.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await teacher.evaluate(SET_VALUE)
  await teacher.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
    label: 'the classroom board',
  })

  const downloads = join(stack.runDir, 'downloads')
  await teacher.setDownloads(downloads)

  // ---------------------------------------------------------------- create
  await createGraphWithParameters(teacher)
  const created = await teacher.evaluate('window.__graphCards()')
  report.check(
    'create a graph',
    created.length === 1,
    `${created.length} card(s) on the board`,
  )
  const graphId = created[0]?.id

  // ---------------------------------------------------------- edit expression
  await openEditor(teacher)
  await teacher.evaluate(`window.__setValue('dialog input[id^="graph-expression-"]', 'sin(x)')`)
  await teacher.evaluate('window.__clickText("Save changes")')
  await teacher.waitFor(
    'window.__graphCards().some((card) => (card.summary || "").includes("sin"))',
    { label: 'the edited expression to render' },
  )
  report.check('edit the expression', true, 'card summary now reads y = sin(x)')

  // --------------------------------------------------- domain and parameters
  await openEditor(teacher)
  await teacher.evaluate(`
    (() => {
      const section = document.querySelector('details[data-editor-section="Domain and range"]')
      if (section) section.open = true
      window.__setValue('input[aria-label="Domain from"]', '-4')
      window.__setValue('input[aria-label="to"]', '4')
    })()
  `)
  // The save runs in its own evaluation: a click in the same task would still be
  // holding the draft from the render before the two inputs were set, and the
  // editor would close having re-saved the unchanged domain.
  await teacher.evaluate('window.__clickText("Save changes")')
  const editorClosed = 'document.querySelector("dialog[open] .graph-editor-surface") === null'
  let afterDomain = false
  const closeDeadline = Date.now() + 10_000
  while (Date.now() < closeDeadline) {
    afterDomain = await teacher.evaluate(editorClosed)
    if (afterDomain) break
    await sleep(120)
  }
  // `definition.domain` is the authoring interval, not a clip: the sampler draws
  // the visible window (`graph/sampler.ts`), and Fit is defined as the whole
  // declared domain across. A [-4, 4] domain therefore shows up as a card framed
  // around it, not as a curve cropped inside the old [-10, 10] window.
  await teacher.evaluate(`
    (() => {
      const button = document.querySelector('button[aria-label="Fit graph to its curves"]')
      if (button) button.click()
    })()
  `)
  const plotLabel = `document.querySelector('[data-graph-id] .graph-canvas-svg')?.getAttribute('aria-label') || ''`
  const readWindow = (label) => {
    // The label ends in a full stop, so the number pattern must not eat a trailing dot.
    const match = /x from (-?\d+(?:\.\d+)?) to (-?\d+(?:\.\d+)?)/.exec(label)
    return match ? [Number(match[1]), Number(match[2])] : null
  }
  let label = ''
  let framed = null
  const framedDeadline = Date.now() + 10_000
  while (Date.now() < framedDeadline) {
    label = await teacher.evaluate(plotLabel)
    framed = readWindow(label)
    if (framed && framed[1] - framed[0] < 12 && Math.abs(framed[0] + framed[1]) < 1) break
    await sleep(150)
  }
  const span = framed ? framed[1] - framed[0] : null
  report.check(
    'change the domain',
    afterDomain === true && typeof span === 'number' && span < 12,
    `${afterDomain ? 'editor closed' : 'editor still open'}; Fit frames the plot at ${label || '?'} for a [-4, 4] domain`,
  )

  // The value readout renders only while the inspector's Math category is open,
  // so open it before the baseline read.
  await openMathInspector(teacher)
  const parameterBefore = await paramValue(teacher)
  const parameterChanged = await teacher.evaluate(`
    (() => {
      const slider = document.getElementById('param-a')
      if (!slider) return 'no slider'
      window.__setValue('#param-a', '3')
      return document.querySelector('.graph-parameter-value')?.textContent?.trim() || 'set'
    })()
  `)
  report.check(
    'change a parameter',
    parameterChanged !== 'no slider',
    `parameter a → ${parameterChanged}`,
  )

  // ------------------------------------------------------------ undo / redo
  // The parameter change is the newest entry in *this graph's* history, so undo
  // must revert it and redo must replay it. Both are read back from the rendered
  // spec, which is what makes this a check of the graph's history rather than of
  // the board's: an undo that reached Excalidraw would leave the read-out at 3.
  const undid = await clickAriaPrefix(teacher, 'Undo ')
  await sleep(450)
  const afterUndo = await paramValue(teacher)
  const redid = await clickAriaPrefix(teacher, 'Redo ')
  await sleep(450)
  const afterRedo = await paramValue(teacher)
  report.check(
    'graph undo and redo step the graph’s own history',
    Boolean(undid) &&
      Boolean(redid) &&
      parameterBefore !== null &&
      afterUndo === parameterBefore &&
      afterRedo === '3',
    `parameter ${parameterBefore ?? 'none'} → 3; after undo ${afterUndo ?? 'none'}, ` +
      `after redo ${afterRedo ?? 'none'} (${undid ?? 'no undo control'} / ${redid ?? 'no redo control'})`,
  )

  // Leave the inspector as the scenario found it: later checks measure the
  // card and the plot without the dock open.
  await teacher.evaluate(`(() => {
    if (!document.getElementById('param-a')) return true
    const button = document.querySelector('[data-graph-id] button[aria-label="Math tools"]')
    button?.click()
    return true
  })()`)
  await teacher.waitFor('document.getElementById("param-a") === null', {
    label: 'the inspector dismissed after the parameter checks',
  })

  // ------------------------------------------------------------ move, resize
  const moved = await keyboardNudge(teacher, 'button.graph-drag-handle', 'ArrowRight', 2)
  const resized = await keyboardNudge(teacher, 'button.graph-resize-handle', 'ArrowDown', 2)
  const box = await teacher.evaluate(`
    (() => {
      const card = document.querySelector('[data-graph-id]')
      if (!card) return null
      const style = getComputedStyle(card)
      return { width: card.offsetWidth, height: card.offsetHeight, transform: style.transform }
    })()
  `)
  report.check(
    'move and resize the graph',
    Boolean(box) && moved && resized,
    `card ${box?.width}×${box?.height}, transform ${box?.transform}`,
  )

  // ------------------------------------------------ synchronise to a student
  const student = await PageSession.create(stack.browser)
  await student.setViewport(1280, 800)
  await seedSession(student, stack.webUrl, studentToken)
  await student.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await student.evaluate(SET_VALUE)
  const synced = await student
    .waitFor(
      `window.__graphCards && window.__graphCards().some((card) => card.id === ${JSON.stringify(graphId)})`,
      { label: 'the graph to reach the student', timeoutMs: 25_000 },
    )
    .then(() => true)
    .catch(() => false)
  report.check('synchronise the graph to another participant', synced, 'student sees the same graph id')

  // ------------------------------------------------- read-only restrictions
  const readOnly = await student.evaluate(`
    (() => {
      const card = document.querySelector('[data-graph-id]')
      if (!card) return { error: 'no card' }
      return {
        editable: card.className.includes('is-editable'),
        editButton: Array.from(card.querySelectorAll('button')).some(
          (button) => button.getAttribute('aria-label') === 'Edit graph',
        ),
        resizeHandle: card.querySelector('.graph-resize-handle') !== null,
        undoButton: Array.from(card.querySelectorAll('button')).some((button) =>
          (button.getAttribute('aria-label') || '').startsWith('Undo'),
        ),
      }
    })()
  `)
  report.check(
    'read-only participant cannot edit',
    readOnly.editable === false &&
      readOnly.editButton === false &&
      readOnly.resizeHandle === false &&
      readOnly.undoButton === false,
    JSON.stringify(readOnly),
  )

  // ----------------------------------------------- explicit curve restrictions
  await openEditor(teacher)
  await teacher.evaluate(`
    window.__setValue('dialog input[id^="graph-expression-"]', 'a*sin(x)')
    Array.from(document.querySelectorAll('dialog label'))
      .find((label) => label.textContent.trim() === 'Restrict this curve to an x interval').querySelector('input').click()
  `)
  await teacher.waitFor(`document.querySelector('input[aria-label="x from"]') !== null`)
  await teacher.evaluate(`
    window.__setValue('input[aria-label="x from"]', '-2')
    window.__setValue('input[aria-label="x to"]', '2')
  `)
  // Adding the next function runs in its own evaluation: a click in the same task
  // would append to the draft from before the restriction was typed, and the
  // restriction would be dropped on the way in.
  await teacher.evaluate('window.__clickText("+ Add another function")')
  await teacher.waitFor('document.querySelectorAll("dialog input[id^=\\"graph-expression-\\"]").length === 2')
  // The control curve must fill the window whatever its vertical extent is, so it
  // is a sine rather than the default y = x, which a tight Fit crops at the edges.
  await teacher.evaluate(`
    (() => {
      const input = Array.from(document.querySelectorAll('dialog input[id^="graph-expression-"]'))[1]
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'sin(x)')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()
  `)
  await teacher.evaluate('window.__clickText("Save changes")')

  const restrictedPlot = `(() => {
    const svg = document.querySelector('[data-graph-id] .graph-canvas-svg')
    const clip = svg?.querySelector('clipPath rect')
    if (!clip) return false
    const width = Number(clip.getAttribute('width'))
    // All curve paths share one clipped group; a curve is identified by its
    // stroke colour, and may come back as several runs when it leaves the
    // fitted y-range (scene.ts emits one path per visible run).
    const byStroke = new Map()
    for (const path of svg.querySelectorAll('g[clip-path] path')) {
      const stroke = path.getAttribute('stroke')
      if (!stroke) continue
      const box = path.getBBox()
      const entry = byStroke.get(stroke) ?? { minX: Infinity, maxX: -Infinity }
      entry.minX = Math.min(entry.minX, box.x)
      entry.maxX = Math.max(entry.maxX, box.x + box.width)
      byStroke.set(stroke, entry)
    }
    const extents = [...byStroke.values()]
      .map((entry) => (entry.maxX - entry.minX) / width)
      .sort((a, b) => a - b)
    return (
      extents.length === 2 &&
      extents[0] > 0.05 && extents[0] < 0.7 &&
      extents[1] > 0.95
    )
  })()`
  await teacher.waitFor(restrictedPlot, { label: 'host geometry obeys only the edited curve restriction' })
  await student.waitFor(restrictedPlot, { label: 'participant receives the same independent bounds' })
  report.check('per-curve restriction reaches the participant', true, 'restricted curve ends inside the plot while the unrestricted curve spans it')

  // Fit can clip a sine into several paths. The first tiny visible tip is
  // not the height of the curve. Measure the union of all runs of the
  // restricted curve; use the unchanged full-width sine as a scale control.
  const plotHeights = `(() => {
    const svg = document.querySelector('[data-graph-id] .graph-canvas-svg')
    const groups = new Map()
    for (const path of svg.querySelectorAll('g[clip-path] path')) {
      const r = path.getBBox(), key = path.getAttribute('stroke')
      const box = groups.get(key) ?? {x1:Infinity,x2:-Infinity,y1:Infinity,y2:-Infinity}
      box.x1=Math.min(box.x1,r.x); box.x2=Math.max(box.x2,r.x+r.width)
      box.y1=Math.min(box.y1,r.y); box.y2=Math.max(box.y2,r.y+r.height)
      groups.set(key,box)
    }
    const curves=[...groups.values()].sort((a,b)=>(a.x2-a.x1)-(b.x2-b.x1))
    return curves.length === 2 ? curves.map(b=>b.y2-b.y1) : null
  })()`
  const beforeHeights = await student.evaluate(plotHeights)
  if (!beforeHeights || beforeHeights.some(h=>!Number.isFinite(h)||h<=0))
    throw Error('Expected two visible, non-degenerate complete sine curves before the parameter change.')
  // The page reloaded above, so the inspector is closed again and the slider
  // lives only behind the Math tools button.
  await openMathInspector(teacher)
  await teacher.evaluate(`
    (() => {
      const slider = document.getElementById('param-a')
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      for (const value of [1, 3, 2]) {
        set.call(slider, String(value))
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      }
      slider.dispatchEvent(new Event('change', { bubbles: true }))
    })()
  `)
  const finalHeight = `(() => {
    const heights=${plotHeights}
    return heights && heights[0] < ${beforeHeights[0]*0.8}
      && Math.abs(heights[1]-${beforeHeights[1]})<0.5 && Math.abs(heights[0]/heights[1]-2)<0.02
  })()`
  await student.waitFor(finalHeight,{label:'participant displays the final slider geometry across all visible curve runs'})
  await teacher.waitFor(finalHeight,{label:'host displays the same complete parameter and control curves'})
  const actualHeights = await student.evaluate(plotHeights)
  report.check('rapid parameter previews converge on the final plot', true,
    `whole restricted curve ${beforeHeights[0].toFixed(2)} → ${actualHeights[0].toFixed(2)}; unchanged unit sine ${actualHeights[1].toFixed(2)}`)

  // --------------------------------------------- save, reopen, restart, restore
  const beforeReload = await teacher.evaluate('window.__graphCards()')
  await teacher.evaluate('window.__clickText("Save now")')
  await teacher.waitFor(`fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
  }).then(async (res) => {
    if (!res.ok) return false
    const graph = (await res.json()).graphs?.[0]
    return graph?.definition.curves[0].restriction?.min === -2 &&
      graph.definition.curves[0].restriction?.max === 2 &&
      graph.definition.parameters.find((item) => item.name === 'a')?.value === 2
  })`, { label: 'persisted graph contains the restriction and final parameter' })
  // A disk read proves the server has the expected graph, not that the
  // currently mounted tab has consumed the receipt. Reload only confirmed work.
  await waitForConfirmedLesson(teacher, 'confirmed graph save before first reload', { requireLive: true })
  const classroomUrl = `${stack.webUrl}/classroom/${room.room_code}`
  const joins = await observeRoomJoins(teacher, room.room_code)
  try {
    // Reproduce the hosted race deterministically: the socket's graph can be
    // rendered before this tab has loaded the durable lesson. Delay just that
    // real HTTP read, not the board or its actual beforeunload protection.
    const held = await holdRestoredLessonRead(teacher, stack.apiUrl, room.room_code)
    let afterReload
    try {
      await teacher.navigate(classroomUrl)
      await teacher.evaluate(SET_VALUE)
      await teacher.waitFor(restrictedPlot, { label: 'restricted geometry after a reload' })
      await held.wait()
      report.check('curve restriction and latest parameter persist', true)
      afterReload = await waitForGraphCount(teacher, 1)
      const notConfirmed = await teacher.evaluate(`document.querySelector('.lesson-save-dot.dot-saved, .lesson-save-dot.dot-loaded') === null`)
      assert(notConfirmed, 'visible graph must not claim a held durable lesson read is confirmed')
      // Actual dirty/unconfirmed board must retain its native warning. Give
      // the fresh document a real pointer gesture if this Chrome has not
      // recorded one; do not disable or fabricate the app's guard.
      if (!await teacher.evaluate('navigator.userActivation?.hasBeenActive')) await teacher.click(800, 340)
      const blockedAt = Date.now()
      await assert.rejects(teacher.navigate(classroomUrl), /Unexpected beforeunload dialog during Page.navigate/)
      const declinedMs = Date.now() - blockedAt
      const stillHere = await teacher.evaluate('window.__graphCards()')
      assert.equal(stillHere.length, 1)
      assert.equal(stillHere[0].id, graphId)
      report.check('unconfirmed restored graph keeps the actual beforeunload guard', true,
        `held lesson read, live graph visible, navigation declined in ${declinedMs}ms, original card intact`)
    } finally {
      await held.release()
    }
    await waitForConfirmedLesson(teacher, 'restored tab confirmed durable lesson before backend restart', { requireLive: true })
    report.check(
      'save and reopen the lesson',
      afterReload.length === 1 && afterReload[0].id === beforeReload[0].id,
      `${afterReload.length} card(s) after reload, restored durable receipt confirmed`,
    )

    const beforeJoin = await joins.waitFor(join => Boolean(join.epoch), 'join receipt on the restored tab')
    await stack.restartBackend()
    // /health alone does not establish that this tab has recovered its room.
    // Wait for a new socket with the new backend epoch and its matching
    // join receipt, then for the real loaded/saved AND Live indicators.
    await joins.waitFor(join => join.requestId !== beforeJoin.requestId && join.epoch !== beforeJoin.epoch,
      'fresh room epoch and matching join receipt after actual backend restart')
    await waitForConfirmedLesson(teacher, 'post-restart live and confirmed lesson before navigation', { requireLive: true })
    await teacher.waitFor(restrictedPlot, { label: 'same restricted geometry on recovered tab before navigation' })
    report.check('the restored tab rejoins the restarted backend before deliberately refreshing', true,
      'new room epoch and matching join receipt, live confirmed lesson, same restriction and parameter')

    await teacher.navigate(classroomUrl)
    await teacher.evaluate(SET_VALUE)
    const afterRestart = await waitForGraphCount(teacher, 1)
    await waitForConfirmedLesson(teacher, 'the restarted lesson is confirmed after the final reload', { requireLive: true })
    await teacher.waitFor(restrictedPlot, { label: 'restricted geometry after restart and reload' })
    report.check(
      'restart the backend and restore the graph',
      afterRestart.length === 1 && afterRestart[0].id === graphId,
      `${afterRestart.length} card(s) after a backend restart`,
    )
  } finally {
    await joins.close()
  }

  // ------------------------------------------------------------------- export
  const lessonBefore = await readLesson(stack, teacherToken, room.id)
  const pdf = await exportPdf(teacher, downloads, 'board')
  report.check(
    'export a PDF containing a graph',
    pdf.ok && pdf.status.includes('graph'),
    `${pdf.fileName ?? 'no file'}; status: "${pdf.status}"`,
  )

  // The board was saved before the reload above, so the export is of a copy
  // that matches the stored lesson. The page must not claim otherwise: a
  // teacher who reads "may include unsaved changes" on a clean export has been
  // told the artifact is unreliable when it is not.
  const savedPdfText = pdf.fileName
    ? execFileSync('pdftotext', [join(downloads, pdf.fileName), '-'], {
        encoding: 'utf8',
        timeout: 15_000,
      })
    : ''
  report.check(
    'a saved lesson exports without the unsaved-changes caveat',
    pdf.ok && !/live board snapshot/i.test(savedPdfText),
    /live board snapshot/i.test(savedPdfText)
      ? 'the page says "Live board snapshot (may include unsaved changes)" although the lesson is saved'
      : 'the page carries no unsaved-changes caveat',
  )

  const viewPdf = await exportPdf(teacher, downloads, 'view')
  report.check(
    'current-view export',
    viewPdf.ok && /-view\.pdf$/.test(viewPdf.fileName ?? ''),
    `${viewPdf.fileName ?? 'no file'}; ${viewPdf.status}`,
  )

  const pagesPdf = await exportPdf(teacher, downloads, 'pages')
  report.check(
    'page-range export (range control on a one-page board)',
    pagesPdf.ok && /-pages(-\d+-\d+)?\.pdf$/.test(pagesPdf.fileName ?? ''),
    `${pagesPdf.fileName ?? 'no file'}; ${pagesPdf.status}`,
  )

  const lessonAfter = await readLesson(stack, teacherToken, room.id)
  report.check(
    'exporting does not mutate the lesson',
    JSON.stringify(lessonBefore) === JSON.stringify(lessonAfter),
    `revision ${lessonBefore?.revision} → ${lessonAfter?.revision}`,
  )

  // --------------------------------------------------------- stale conflict
  const conflict = await produceStaleConflict(
    stack,
    teacher,
    room.room_code,
    graphId,
    teacherToken,
  )
  report.check(
    'stale graph update shows a visible conflict',
    conflict.visible,
    conflict.detail,
  )

  await teacher.close()
  await student.close()
}

// ---------------------------------------------------------------- helpers

// Watch only the fixture's next durable lesson GET. Every other request is
// continued immediately. The held read is released even on a failed assertion.
async function holdRestoredLessonRead(page, apiUrl, roomCode) {
  const lessonUrl = apiUrl + '/rooms/' + encodeURIComponent(roomCode) + '/lesson'
  let requestId = null
  let fault = null
  const off = page.connection.on(message => {
    if (message.sessionId !== page.sessionId || message.method !== 'Fetch.requestPaused') return
    const p = message.params
    if (!requestId && p.request.method === 'GET' && (p.request.url === lessonUrl || p.request.url.startsWith(lessonUrl + '?'))) {
      requestId = p.requestId
      return
    }
    void page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(error => { fault = error })
  })
  try {
    await page.send('Fetch.enable', { patterns: [{ urlPattern: lessonUrl + '*', requestStage: 'Request' }] })
  } catch (error) { off(); throw error }
  return {
    async wait() {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline && !requestId && !fault) await sleep(50)
      if (fault) throw fault
      assert(requestId, 'the real restored lesson GET was not intercepted')
    },
    async release() {
      try {
        if (requestId) await page.send('Fetch.continueRequest', { requestId })
      } finally {
        try { await page.send('Fetch.disable') } finally { off() }
      }
      if (fault) throw fault
    },
  }
}

// Observe (never change) the actual auth/join handshake for the room. Only
// epoch and matching private join lease are kept in memory, no URLs, frames,
// auth credentials or payload contents printed. Network observation is removed
// immediately after this restart scenario.
async function observeRoomJoins(page, roomCode) {
  const sockets = new Map()
  const joins = []
  const off = page.connection.on(message => {
    if (message.sessionId !== page.sessionId) return
    const p = message.params
    if (message.method === 'Network.webSocketCreated') {
      let path
      try { path = new URL(p.url).pathname } catch { return }
      if (path !== '/ws/rooms/' + encodeURIComponent(roomCode)) return
      if (sockets.size >= 12) sockets.delete(sockets.keys().next().value)
      sockets.set(p.requestId, {})
      return
    }
    if (message.method !== 'Network.webSocketFrameReceived') return
    const socket = sockets.get(p.requestId)
    if (!socket || socket.joined) return
    let event
    try { event = JSON.parse(p.response.payloadData) } catch { return }
    if (event.roomId !== roomCode) return
    if (event.type === 'BOARD_SNAPSHOT' && event.payload?.joining && event.payload?.annotationLease) {
      socket.lease = event.payload.annotationLease
      socket.epoch = event.payload.epoch
    } else if (event.type === 'USER_PRESENCE' && event.payload?.joinReady?.lease) {
      socket.receipt = event.payload.joinReady.lease
    }
    if (socket.lease && socket.receipt === socket.lease && socket.epoch) {
      socket.joined = true
      joins.push({ requestId: p.requestId, epoch: socket.epoch })
      if (joins.length > 12) joins.shift()
    }
  })
  try { await page.send('Network.enable') } catch (error) { off(); throw error }
  return {
    async waitFor(predicate, label) {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const join = joins.find(predicate)
        if (join) return join
        await sleep(50)
      }
      throw new Error(`Timed out waiting for ${label} (${joins.length} complete join receipts observed)`)
    },
    async close() {
      off()
      await page.send('Network.disable')
    },
  }
}

async function seedSession(page, webUrl, token) {
  // Load the origin first so storage is same-origin, then install the token the
  // app's own login would have written.
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(
    `window.localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`,
  )
}

async function waitForGraphCount(page, count, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  let last = []
  while (Date.now() < deadline) {
    last = (await page.evaluate('window.__graphCards ? window.__graphCards() : []')) ?? []
    if (last.length >= count) return last
    await sleep(150)
  }
  return last
}

async function createGraphWithParameters(page) {
  // One entry point since M8.U3: the toolbar button opens the type picker, and
  // the picker opens the 2D editor. The editor is told apart from the picker by
  // its own surface class, because both are titled "Add graph".
  await page.evaluate(`(() => {
    const b = document.querySelector('button[aria-label="Add graph"]')
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', {
    label: 'the graph type picker',
  })
  // The option button also carries its hint text, so match by containment.
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('.add-graph-option'))
      .find((node) => (node.textContent || '').includes('2D graph'))
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector("dialog[open] .graph-editor-surface") !== null', {
    label: 'the graph editor',
  })
  // The template supplies a graph with real parameters, so the parameter
  // control is exercised rather than hand-built through a spec.
  await page.evaluate('window.__clickText("With parameters", "button")')
  await page.evaluate('window.__clickText("Add to board")')
  await page.waitFor('document.querySelectorAll("[data-graph-id]").length === 1', {
    label: 'the graph to appear',
  })
}

/**
 * The rendered value of the first parameter control, or null when there is none.
 */
function paramValue(page) {
  return page.evaluate(
    "document.querySelector('.graph-parameter-value')?.textContent?.trim() ?? null",
  )
}

/**
 * M8.P2: the parameter sliders render in the docked inspector's Math category,
 * reached through the card header's "Math tools" button. Idempotent — a no-op
 * when the slider is already on screen, because the button toggles.
 */
async function openMathInspector(page) {
  await page.evaluate(`(() => {
    if (document.getElementById('param-a')) return true
    const button = document.querySelector('[data-graph-id] button[aria-label="Math tools"]')
    if (!button) return false
    button.click()
    return true
  })()`)
  await page.waitFor('document.getElementById("param-a") !== null', {
    label: 'the parameter slider in the inspector',
  })
}

/**
 * Click the first enabled button whose accessible name starts with `prefix`.
 *
 * Returns the label it clicked, so a caller can report *which* history entry it
 * stepped rather than only that something happened. Returns null when there is no
 * such button, which is itself the interesting case: a missing undo control is a
 * different failure from an undo that did nothing.
 */
function clickAriaPrefix(page, prefix) {
  return page.evaluate(`
    (() => {
      const button = Array.from(document.querySelectorAll('[data-graph-id] button')).find((node) =>
        (node.getAttribute('aria-label') || '').startsWith(${JSON.stringify(prefix)}))
      if (!button || button.disabled) return null
      const label = button.getAttribute('aria-label')
      button.click()
      return label
    })()
  `)
}

async function openEditor(page) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const clicked = await page.evaluate(`
      (() => {
        if (document.querySelector('dialog[open]')) return true
        const button = Array.from(document.querySelectorAll('button')).find(
          (node) => node.getAttribute('aria-label') === 'Edit graph',
        )
        if (!button || button.disabled) return false
        button.click()
        return true
      })()
    `)
    if (clicked) {
      const opened = await page
        .waitFor('document.querySelector("dialog[open]") !== null', {
          label: 'the graph editor to open',
          timeoutMs: 3_000,
        })
        .then(() => true)
        .catch(() => false)
      if (opened) return
    }
    await sleep(200)
  }
  throw new Error('the graph editor did not open')
}

async function keyboardNudge(page, selector, key, times) {
  const focused = await page.evaluate(`
    (() => {
      const element = document.querySelector(${JSON.stringify(selector)})
      if (!element) return false
      element.focus()
      return document.activeElement === element
    })()
  `)
  if (!focused) return false
  for (let index = 0; index < times; index += 1) {
    await page.key(key, { modifiers: MODIFIER.shift })
  }
  await sleep(250)
  return true
}

async function readLesson(stack, token, roomId) {
  try {
    const lesson = await apiRequest(stack.apiUrl, 'GET', `/rooms/${roomId}/lesson`, { token })
    return { revision: lesson?.revision ?? null, graphs: JSON.stringify(lesson?.graphs ?? null) }
  } catch {
    return { revision: null, graphs: null }
  }
}

async function exportPdf(page, downloads, scope) {
  const before = new Set(existsSync(downloads) ? readdirSync(downloads) : [])
  // Q6 moved export behind the Excalidraw board menu and the Export board
  // dialog; the old page-level ExportLessonButton is no longer rendered.
  const expect = async (script, timeoutMs) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await page.evaluate(script)) return true
      await sleep(100)
    }
    return false
  }
  const menuOpened = await expect(`
    (() => {
      const trigger = document.querySelector('button[aria-label="Board menu"]')
      if (!trigger) return false
      trigger.click()
      return true
    })()
  `, 5_000)
  if (!menuOpened) return { ok: false, fileName: null, status: 'the board menu trigger is missing' }
  const itemClicked = await expect('window.__clickText("Export board…")', 5_000)
  if (!itemClicked) return { ok: false, fileName: null, status: 'the Export board menu item is missing' }
  const dialogReady = await expect(`
    (() => {
      const dialog = document.querySelector('dialog[open]')
      if (!dialog) return false
      const radio = dialog.querySelector('input[type="radio"][value=${JSON.stringify(scope)}]')
      if (!radio) return false
      if (!radio.checked) radio.click()
      return true
    })()
  `, 5_000)
  if (!dialogReady) {
    await page.evaluate('window.__clickText("Cancel", ".export-board-dialog[open] button")')
    return { ok: false, fileName: null, status: 'the Export board dialog or scope control is missing' }
  }
  await sleep(150)
  // The page-range inputs default to the whole board, so the export is a
  // range export with a real from/to pair.
  const submitted = await expect('window.__clickText("Export PDF", ".export-board-dialog[open] button")', 5_000)
  if (!submitted) {
    await page.evaluate('window.__clickText("Cancel", ".export-board-dialog[open] button")')
    return { ok: false, fileName: null, status: 'the Export PDF button is missing' }
  }

  const deadline = Date.now() + 45_000
  let fileName = null
  while (Date.now() < deadline) {
    const now = existsSync(downloads) ? readdirSync(downloads) : []
    const fresh = now.find((name) => !before.has(name) && name.endsWith('.pdf'))
    if (fresh) {
      // Wait for the write to finish before reading the size.
      await sleep(400)
      fileName = fresh
      break
    }
    await sleep(200)
  }
  let status = ''
  const statusDeadline = Date.now() + 10_000
  while (Date.now() < statusDeadline) {
    status = await page.evaluate(`
      (() => {
        const node = document.querySelector('.export-dialog-success')
          || document.querySelector('.export-dialog-error')
        return node ? (node.textContent || '').replace(/\\s+/g, ' ').trim() : ''
      })()
    `)
    if (status) break
    await sleep(200)
  }
  // Close the dialog so the modal top layer cannot block later steps.
  await page.evaluate('window.__clickText("Close", ".export-board-dialog[open] button") || window.__clickText("Cancel", ".export-board-dialog[open] button")')
  await page.waitFor('document.querySelector(".export-board-dialog[open]") === null', { label: 'the completed export dialog closes' })
  let ok = false
  if (fileName) {
    const bytes = readFileSync(join(downloads, fileName))
    ok = bytes.subarray(0, 5).toString() === '%PDF-' && statSync(join(downloads, fileName)).size > 5_000
  }
  return { ok, fileName, status }
}

/**
 * Produce a genuine stale-write conflict.
 *
 * Two tabs hold the same revision. The second tab's incoming socket frames are
 * dropped, so it never learns that the first tab moved the graph on; when it
 * then saves, it sends a base revision the server has already passed. That is
 * exactly the simultaneous-editing case, made deterministic instead of raced.
 */
async function produceStaleConflict(stack, teacherPage, roomCode, graphId, teacherToken) {
  const stale = await PageSession.create(stack.browser)
  await stale.setViewport(1280, 800)
  await stale.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__dropIncoming = false
      window.__frames = []
      const OriginalWebSocket = window.WebSocket
      window.WebSocket = class extends OriginalWebSocket {
        constructor(...args) {
          super(...args)
          this.addEventListener('message', (event) => {
            let type = ''
            try {
              const data = String(event.data)
              window.__frames.push(data.slice(0, 300))
              type = JSON.parse(data).type
            } catch {}
            if (window.__frames.length > 200) window.__frames.shift()
            // Drop only the graph broadcasts. Dropping the server's own ERROR
            // frame too would hide the very conflict this test is looking for.
            const isGraphSync =
              type === 'GRAPH_UPDATED' || type === 'GRAPH_CREATED' || type === 'GRAPH_VIEW_CHANGED'
            if (window.__dropIncoming && isGraphSync) event.stopImmediatePropagation()
          }, true)
        }
      }
    `,
  })
  await seedSession(stale, stack.webUrl, teacherToken)
  await stale.navigate(`${stack.webUrl}/classroom/${roomCode}`)
  await stale.evaluate(SET_VALUE)
  await stale.waitFor(
    `window.__graphCards().some((card) => card.id === ${JSON.stringify(graphId)})`,
    {
      label: 'the second tab to load the graph',
      // A second tab pays the full dev-server module compile, and this checkout
      // sits on an external disk: M8.U6 measured 11.7 s and 16.2 s wall for this
      // wait on an idle machine (classroom navigation alone 5.7 s, each CDP
      // evaluate ~1.3 s), so the 20 s default aborted the suite under load. The
      // production bundle loads the same page in ~0.3 s (perf evidence §4).
      timeoutMs: 60_000,
    },
  )

  // The second tab goes deaf, then the first tab moves the graph forward.
  await stale.evaluate('window.__dropIncoming = true')
  await openEditor(teacherPage)
  await teacherPage.evaluate(`window.__setValue('dialog input[id^="graph-expression-"]', 'cos(x)')`)
  await teacherPage.evaluate('window.__clickText("Save changes")')
  await stale.waitFor(`window.__frames.some(frame => frame.includes('"type":"GRAPH_UPDATED"') && frame.includes(${JSON.stringify(graphId)}))`, { label: 'the first graph update reached the deaf tab transport' })

  // Now the deaf tab saves on top of the revision it still believes in.
  await openEditor(stale)
  await stale.evaluate(`window.__setValue('dialog input[id^="graph-expression-"]', 'tan(x)')`)
  await stale.evaluate('window.__clickText("Save changes")')

  const visible = await stale
    .waitFor('document.querySelector("[data-graph-conflict]") !== null', {
      label: 'a conflict strip',
      timeoutMs: 15_000,
    })
    .then(() => true)
    .catch(() => false)

  const detail = visible
    ? await stale.evaluate(
        '(document.querySelector(".graph-conflict-message")?.textContent || "").trim()',
      )
    : await stale.evaluate(`
        (() => {
          const frames = window.__frames || []
          const stale = frames.filter((frame) => frame.includes('STALE_GRAPH'))
          const errors = frames.filter((frame) => frame.includes('"type":"ERROR"'))
          return 'no strip; frames=' + frames.length + ' stale=' + stale.length +
            ' errors=' + errors.length + ' last=' + (frames[frames.length - 1] || 'none')
        })()
      `)

  await stale.close()
  return { visible, detail }
}
