/**
 * Graph navigation, coordinate inspection and annotation scenarios.
 *
 * These are the checks that unit tests cannot make: whether a real pan keeps the
 * curve drawn, whether a click lands on the *rendered* curve, whether a mark
 * stays on the curve it was drawn on after the graph moves, and whether another
 * browser sees it. Everything is read from the DOM the user actually sees —
 * axis ticks, path geometry, `data-annotation-id` — rather than from app state,
 * so a component that renders the wrong thing cannot pass.
 *
 * The suite owns its room. It runs against the same stack as the graph suite but
 * creates its own graph, so a failure here can never be blamed on leftovers.
 */

import { PageSession, MODIFIER } from './lib/cdp.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'
import { waitForConfirmedLesson, TOOL_HELPERS, clickMarkHistory, openToolSettings, closeToolSettings, BOARD_READY } from './lib/pageHelpers.mjs'
import { inkStats } from './lib/pixels.mjs'

/**
 * Injected once per page.
 *
 * `axisTicks` is the important one: the visible range is read from the numbers
 * the user can read off the axes, not from a debug attribute. If the axis labels
 * did not update, the scenario has not actually happened.
 */
const HELPERS = `
window.__g = {
  card() { return document.querySelector('[data-graph-id]') },
  canvas() { const c = this.card(); return c ? c.querySelector('.graph-canvas') : null },
  svg() { const c = this.card(); return c ? c.querySelector('.graph-canvas-svg') : null },
  geometry() {
    const svg = this.svg()
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    return {
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
      vbW: svg.viewBox.baseVal.width, vbH: svg.viewBox.baseVal.height,
    }
  },
  /** Plot-local SVG units -> viewport pixels. */
  toClient(px, py) {
    const g = this.geometry()
    if (!g) return null
    return { x: g.left + (px / g.vbW) * g.width, y: g.top + (py / g.vbH) * g.height }
  },
  /** A viewport point at a fraction of the plot area, safely inside it. */
  at(fx, fy) {
    const g = this.geometry()
    if (!g) return null
    return this.toClient(g.vbW * fx, g.vbH * fy)
  },
  texts() {
    const svg = this.svg()
    if (!svg) return []
    return Array.from(svg.querySelectorAll('text')).map((node) => ({
      text: (node.textContent || '').trim(),
      x: Number(node.getAttribute('x')),
      y: Number(node.getAttribute('y')),
    })).filter((item) => /^-?\\d+(\\.\\d+)?$/.test(item.text))
  },
  /** Numeric labels sharing the most common row: the x axis. */
  xTicks() {
    const groups = new Map()
    for (const item of this.texts()) {
      const key = Math.round(item.y)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(item)
    }
    let best = []
    for (const row of groups.values()) if (row.length > best.length) best = row
    return best.map((item) => Number(item.text)).sort((a, b) => a - b)
  },
  /** Numeric labels sharing the most common column: the y axis. */
  yTicks() {
    const groups = new Map()
    for (const item of this.texts()) {
      const key = Math.round(item.x)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(item)
    }
    let best = []
    for (const column of groups.values()) if (column.length > best.length) best = column
    return best.map((item) => Number(item.text)).sort((a, b) => a - b)
  },
  span(values) { return values.length > 1 ? values[values.length - 1] - values[0] : 0 },
  /**
   * Pixels per data unit on each axis, measured from where the tick labels are
   * actually drawn.
   *
   * Tick *values* are rounded, so a span read from the labels jumps in steps of
   * one tick interval and cannot show a small distortion. Their *positions* are
   * exact, so the ratio of the two scales is the honest test: if it holds, the
   * plot is not stretched.
   */
  axisScales() {
    const rows = new Map()
    const columns = new Map()
    for (const item of this.texts()) {
      const rowKey = Math.round(item.y)
      const columnKey = Math.round(item.x)
      if (!rows.has(rowKey)) rows.set(rowKey, [])
      if (!columns.has(columnKey)) columns.set(columnKey, [])
      rows.get(rowKey).push(item)
      columns.get(columnKey).push(item)
    }
    let xRow = []
    let yColumn = []
    for (const row of rows.values()) if (row.length > xRow.length) xRow = row
    for (const column of columns.values()) if (column.length > yColumn.length) yColumn = column
    if (xRow.length < 2 || yColumn.length < 2) return null

    const firstX = xRow.reduce((a, b) => (a.x <= b.x ? a : b))
    const lastX = xRow.reduce((a, b) => (a.x >= b.x ? a : b))
    const firstY = yColumn.reduce((a, b) => (a.y <= b.y ? a : b))
    const lastY = yColumn.reduce((a, b) => (a.y >= b.y ? a : b))

    const dataSpanX = Number(lastX.text) - Number(firstX.text)
    const dataSpanY = Number(lastY.text) - Number(firstY.text)
    if (dataSpanX === 0 || dataSpanY === 0) return null

    const pxPerUnitX = (lastX.x - firstX.x) / dataSpanX
    const pxPerUnitY = Math.abs((lastY.y - firstY.y) / dataSpanY)
    if (pxPerUnitX === 0 || pxPerUnitY === 0) return null

    return {
      pxPerUnitX,
      pxPerUnitY,
      // > 1 means the x axis is stretched relative to y.
      ratio: pxPerUnitX / pxPerUnitY,
    }
  },
  /** Every rendered curve segment, in plot-local SVG units. */
  curvePoints() {
    const svg = this.svg()
    if (!svg) return []
    const clip = svg.querySelector('g[clip-path]')
    if (!clip) return []
    const points = []
    for (const path of clip.querySelectorAll('path')) {
      const d = path.getAttribute('d') || ''
      const numbers = d.match(/-?\\d+(\\.\\d+)?/g) || []
      for (let index = 0; index + 1 < numbers.length; index += 2) {
        points.push({ x: Number(numbers[index]), y: Number(numbers[index + 1]) })
      }
    }
    return points
  },
  /** Distance in viewport pixels from a client point to the nearest drawn curve point. */
  distanceToCurve(clientX, clientY) {
    const g = this.geometry()
    if (!g) return Infinity
    let best = Infinity
    for (const point of this.curvePoints()) {
      const c = this.toClient(point.x, point.y)
      const distance = Math.hypot(c.x - clientX, c.y - clientY)
      if (distance < best) best = distance
    }
    return best
  },
  /** The plot point furthest from any curve, so "click blank paper" is honest. */
  blankSpot() {
    const g = this.geometry()
    if (!g) return null
    let best = null
    for (let ix = 1; ix <= 9; ix += 1) {
      for (let iy = 1; iy <= 9; iy += 1) {
        const px = (g.vbW * ix) / 10
        const py = (g.vbH * iy) / 10
        const c = this.toClient(px, py)
        const distance = this.distanceToCurve(c.x, c.y)
        if (!best || distance > best.distance) best = { ...c, distance }
      }
    }
    return best
  },
  pin() {
    const readout = document.querySelector('.graph-pin-readout')
    if (!readout) return null
    return {
      curve: (readout.querySelector('.graph-pin-curve') || {}).textContent || '',
      value: (readout.querySelector('.graph-pin-value') || {}).textContent || '',
    }
  },
  annotations() {
    return Array.from(document.querySelectorAll('[data-annotation-id]')).map((node) => {
      // A text label *is* the <text> node; every other kind wraps a <path>. Falling
      // back to the node itself keeps one shape for both, so a label's identity is
      // readable rather than blank.
      const shape = node.querySelector('path') || node
      return {
        id: node.getAttribute('data-annotation-id'),
        kind: node.getAttribute('data-kind'),
        path: shape.getAttribute('d') || (node.textContent || '').trim(),
      }
    })
  },
  peerHighlights() { return document.querySelectorAll('[data-peer-highlight]').length },
  laserLines() {
    const svg = document.querySelector('.board-laser-overlay')
    if (!svg) return 0
    return Array.from(svg.querySelectorAll('[data-laser-trail]'))
      .filter((node) => (node.getAttribute('d') || '').length > 0).length
  },
  toolButton(label) {
    return window.__toolButton(label)
  },
  clickTool(label) {
    return window.__clickTool(label)
  },
  canDrawDurably() {
    // M8.R2.1: write authority shows up as the native toolbar's durable tools
    // being usable, and as the app's equation control being enabled.
    const pen = window.__nativeToolButton('Pen')
    const input = pen ? pen.querySelector('input') : null
    const equation = window.__islandToolButton('Insert equation')
    return Boolean(input && !input.disabled && pen.offsetParent !== null && equation && !equation.disabled)
  },
  leaveAnnotating() {
    return window.__clickTool('Hand (pan and orbit)')
  },
}
true
`

const SET_VALUE = `
window.__setValue = function (selector, value) {
  const element = document.querySelector(selector)
  if (!element) return false
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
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
${TOOL_HELPERS}
true
`

export async function runAnnotationSuite({ stack, report, teacherToken, participantToken, room }) {
  const teacher = await PageSession.create(stack.browser)
  await teacher.setViewport(1440, 900)
  await seedSession(teacher, stack.webUrl, teacherToken)
  await teacher.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await teacher.evaluate(SET_VALUE)
  await teacher.evaluate(HELPERS)
  await teacher.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
    label: 'the classroom board',
  })

  await createSineGraph(teacher)
  await teacher.evaluate(HELPERS)
  await teacher.waitFor('window.__g.curvePoints().length > 20', {
    label: 'the curve to be sampled',
  })

  // ------------------------------------------------------- 1. pan far away
  const before = await readRange(teacher)
  for (let index = 0; index < 6; index += 1) {
    await dragPlot(teacher, { fx: 0.5, fy: 0.5 }, { fx: 0.8, fy: 0.5 })
  }
  await sleep(400)
  const afterPan = await readRange(teacher)
  const panMoved = before && afterPan && Math.abs(afterPan.xMin - before.xMin) > before.xSpan * 0.5
  report.check(
    'pan far beyond the initial view',
    panMoved,
    `x ticks ${before?.xMin}…${before?.xMax} → ${afterPan?.xMin}…${afterPan?.xMax}`,
  )

  // --------------------------------- 2. the curve follows the new viewport
  const coverage = await teacher.evaluate(`
    (() => {
      const points = window.__g.curvePoints()
      const g = window.__g.geometry()
      if (!g || points.length === 0) return { points: 0, coverage: 0 }
      const xs = points.map((point) => point.x)
      const min = Math.min(...xs)
      const max = Math.max(...xs)
      return { points: points.length, coverage: (max - min) / g.vbW }
    })()
  `)
  report.check(
    'the curve is drawn in the newly visible region',
    coverage.points > 20 && coverage.coverage > 0.4,
    `${coverage.points} sampled points spanning ${(coverage.coverage * 100).toFixed(0)}% of the plot width`,
  )

  // ---------------------------------------------- 3. zoom does not distort
  const aspectBefore = await readAspect(teacher)
  const centre = await teacher.evaluate('window.__g.at(0.5, 0.5)')
  for (let index = 0; index < 4; index += 1) {
    await teacher.wheel(centre.x, centre.y, -120)
    await sleep(120)
  }
  await sleep(400)
  const aspectAfter = await readAspect(teacher)
  const zoomedIn = aspectAfter && aspectBefore && aspectAfter.xSpan < aspectBefore.xSpan * 0.95
  // Measured from tick *positions*, not tick values: the labels are rounded, so a
  // value span moves in whole tick intervals and hides a small stretch.
  const scaleKept =
    aspectBefore && aspectAfter
      ? Math.abs(aspectAfter.ratio - aspectBefore.ratio) / aspectBefore.ratio < 0.03
      : false
  report.check(
    'zoom does not distort the plot',
    zoomedIn && scaleKept,
    `x span ${aspectBefore?.xSpan?.toFixed(2)} → ${aspectAfter?.xSpan?.toFixed(2)}; ` +
      `px-per-unit ratio ${aspectBefore?.ratio?.toFixed(3)} → ${aspectAfter?.ratio?.toFixed(3)}`,
  )

  // ------------------------------------------- 4. click a curve pins it
  const onCurve = await teacher.evaluate(`
    (() => {
      const points = window.__g.curvePoints()
      if (points.length === 0) return null
      const middle = points[Math.floor(points.length / 2)]
      return window.__g.toClient(middle.x, middle.y)
    })()
  `)
  await teacher.click(onCurve.x, onCurve.y)
  // Wait for the read-out rather than sleeping: the pin is set from a hit test in
  // the pointer handler and painted on the next commit, so a fixed sleep is a
  // guess about how busy the page is.
  await waitForPin(teacher)
  const pinned = await teacher.evaluate('window.__g.pin()')
  const pinDistance = await teacher.evaluate(
    `window.__g.distanceToCurve(${onCurve.x}, ${onCurve.y})`,
  )
  report.check(
    'click a curve to pin its coordinates',
    Boolean(pinned) && /^\(\s*-?\d/.test(pinned.value),
    `read-out ${pinned ? `${pinned.curve} ${pinned.value}` : 'none'}; ` +
      `click was ${pinDistance.toFixed(1)} px from the drawn curve`,
  )

  // -------------------------------------- 5. blank paper creates no point
  const blank = await teacher.evaluate('window.__g.blankSpot()')
  await teacher.click(blank.x, blank.y)
  await sleep(350)
  const afterBlank = await teacher.evaluate('window.__g.pin()')
  report.check(
    'clicking blank space creates no point',
    afterBlank === null,
    `clicked ${blank.distance.toFixed(0)} px from the curve; read-out ${afterBlank ? 'shown' : 'cleared'}`,
  )

  // ---------------------------------- 6. the pin survives a pan and a zoom
  // The target is recomputed rather than reused from check 4. A stale client
  // coordinate is a silent trap: if anything moved the view between the two
  // clicks, the click misses the curve, no pin is created, and the check reports
  // "nothing" — which reads like the inspector is broken when it is the test that
  // is pointing at the wrong pixel. This is exactly how it failed in CI once.
  const repinAt = await teacher.evaluate(`
    (() => {
      const points = window.__g.curvePoints()
      if (points.length === 0) return null
      const middle = points[Math.floor(points.length / 2)]
      return window.__g.toClient(middle.x, middle.y)
    })()
  `)
  if (repinAt) await teacher.click(repinAt.x, repinAt.y)
  await waitForPin(teacher)
  const pinnedAgain = await teacher.evaluate('window.__g.pin()')
  const repinDistance = repinAt
    ? await teacher.evaluate(`window.__g.distanceToCurve(${repinAt.x}, ${repinAt.y})`)
    : Number.NaN
  await dragPlot(teacher, { fx: 0.5, fy: 0.5 }, { fx: 0.35, fy: 0.45 })
  await sleep(400)
  const afterPanPin = await teacher.evaluate('window.__g.pin()')
  // Compared with a tolerance, not for string equality. A pin is stored as
  // `(curveId, x)` and its `y` is re-read from the current sampling every render,
  // so after a pan the interpolation is taken over a different set of samples and
  // the last displayed digit may move by one. The x must be identical: that is
  // what the pin is anchored on.
  const pinDrift = (() => {
    const parse = (text) => (text || '').replace(/[()]/g, '').split(',').map(Number)
    const a = parse(pinnedAgain?.value)
    const b = parse(afterPanPin?.value)
    if (a.length !== 2 || b.length !== 2 || a.some(Number.isNaN) || b.some(Number.isNaN)) {
      return null
    }
    return { dx: Math.abs(a[0] - b[0]), dy: Math.abs(a[1] - b[1]) }
  })()
  report.check(
    'a pinned coordinate stays selected through pan and zoom',
    Boolean(pinnedAgain) && Boolean(afterPanPin) && Boolean(pinDrift) &&
      pinDrift.dx === 0 && pinDrift.dy < 0.01,
    `pinned ${pinnedAgain?.value ?? 'nothing'} → ${afterPanPin?.value ?? 'lost'}` +
      ` (re-pin click was ${Number.isNaN(repinDistance) ? 'not attempted' : `${repinDistance.toFixed(1)} px from the curve`})` +
      (pinDrift ? ` (Δx ${pinDrift.dx}, Δy ${pinDrift.dy.toFixed(4)})` : ''),
  )

  // ---------------------------------------------------- 7. pen over a graph
  await drawMark(teacher, 'Pen', { fx: 0.35, fy: 0.4 }, { fx: 0.62, fy: 0.58 })
  const penMarks = await teacher.evaluate('window.__g.annotations()')
  report.check(
    'a pen stroke is drawn above the graph',
    penMarks.some((mark) => mark.kind === 'pen'),
    `${penMarks.length} mark(s): ${penMarks.map((mark) => mark.kind).join(', ') || 'none'}`,
  )

  // ------------------------------------------------------- 8. laser is transient
  const beforeLaser = await teacher.evaluate('window.__g.annotations().length')
  await ensureAnnotating(teacher)
  const laserButton = await teacher.evaluate('window.__g.clickTool("Laser pointer")')
  await teacher.waitFor('window.__toolPressed("Laser pointer")', { label: 'laser mode' })
  const laserFrom = await teacher.evaluate('window.__g.at(0.4, 0.6)')
  const laserTo = await teacher.evaluate('window.__g.at(0.65, 0.45)')
  // Read the trail between press and release: the laser fades on a short timer,
  // and a slow CDP round trip after a finished drag can outlive it (M8.U6 saw a
  // completed drag read back as 0 lines on this checkout).
  await teacher.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: laserFrom.x, y: laserFrom.y, button: 'left', clickCount: 1,
  })
  await teacher.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: laserTo.x, y: laserTo.y, button: 'left', buttons: 1,
  })
  // The trail is painted by requestAnimationFrame, so it is one frame behind the
  // pointer event; read it while the press is still held instead of synchronously.
  await teacher.waitFor('window.__g.laserLines() > 0', {
    label: 'the laser trail between press and release',
    timeoutMs: 4000,
  })
  const laserSeen = await teacher.evaluate('window.__g.laserLines()')
  const laserPaint = await teacher.evaluate(`(() => {
    const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
    const overlay = document.querySelector('.board-laser-overlay')
    const layer = document.querySelector('.graph-board-layer')
    if (!line || !overlay) return null
    const native = document.querySelector('.excalidraw .SVGLayer path[fill="red"]')
    return {
      fill: getComputedStyle(line).fill,
      overlay: parseInt(getComputedStyle(overlay).zIndex, 10) || 0,
      layer: layer ? (parseInt(getComputedStyle(layer).zIndex, 10) || 0) : 0,
      native: native ? getComputedStyle(native).visibility : 'absent',
    }
  })()`)
  const laserState = await teacher.evaluate(`JSON.stringify({
    layers: document.querySelectorAll('.graph-annotation-svg').length,
    drawing: Boolean(document.querySelector('.graph-annotation-svg.is-drawing')),
    pressed: window.__toolPressed('Laser pointer'),
    canvas: Boolean(document.querySelector('canvas.excalidraw__canvas.interactive')),
    element: document.elementFromPoint(${laserFrom.x}, ${laserFrom.y})?.getAttribute('class') || '',
  })`)
  await teacher.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: laserTo.x, y: laserTo.y, button: 'left', clickCount: 1,
  })
  await teacher.waitFor('window.__g.laserLines() === 0', { label: 'the temporary laser fades' })
  const laserGone = await teacher.evaluate('window.__g.laserLines()')
  const afterLaser = await teacher.evaluate('window.__g.annotations().length')
  report.check(
    'the laser draws above the graph and is not stored',
    laserButton === true && laserSeen > 0 && laserGone === 0 && afterLaser === beforeLaser,
    `trail ${laserSeen} line(s) → ${laserGone} after fading; marks ${beforeLaser} → ${afterLaser}; state ${laserState}`,
  )
  report.check(
    'the laser is one native-red trail above the plot, not a doubled one',
    Boolean(laserPaint) && laserPaint.fill === 'rgb(255, 0, 0)' &&
      laserPaint.overlay > laserPaint.layer && laserPaint.native !== 'visible',
    JSON.stringify(laserPaint),
  )

  await checkBoardLaser(teacher, report)
  await checkControlPresses(teacher, report)

  // -------------------------------------------- 9. the other tools draw
  await drawMark(teacher, 'Line', { fx: 0.3, fy: 0.3 }, { fx: 0.5, fy: 0.35 })
  await drawMark(teacher, 'Arrow', { fx: 0.55, fy: 0.3 }, { fx: 0.7, fy: 0.4 })
  await drawMark(teacher, 'Rectangle', { fx: 0.3, fy: 0.6 }, { fx: 0.45, fy: 0.72 })
  await drawMark(teacher, 'Ellipse', { fx: 0.55, fy: 0.62 }, { fx: 0.72, fy: 0.75 })
  await drawText(teacher, 'peak', { fx: 0.45, fy: 0.3 })
  const allMarks = await teacher.evaluate('window.__g.annotations()')
  const kinds = new Set(allMarks.map((mark) => mark.kind))
  report.check(
    'line, arrow, rectangle, ellipse and text all draw',
    ['pen', 'line', 'arrow', 'rectangle', 'ellipse', 'text'].every((kind) => kinds.has(kind)),
    `kinds: ${[...kinds].sort().join(', ')}` +
      `; label text: ${JSON.stringify(
        allMarks.find((mark) => mark.kind === 'text')?.path ?? null,
      )}`,
  )

  // --------------------- 10. marks stay attached through pan, zoom, move, resize
  const markBefore = await teacher.evaluate(`
    (() => {
      const mark = window.__g.annotations()[0]
      return mark ? { id: mark.id, path: mark.path, xTicks: window.__g.xTicks() } : null
    })()
  `)
  await teacher.evaluate('window.__g.leaveAnnotating()')
  await sleep(200)
  await dragPlot(teacher, { fx: 0.5, fy: 0.5 }, { fx: 0.62, fy: 0.44 })
  await sleep(400)
  const markAfterPan = await teacher.evaluate(`
    (() => {
      const mark = window.__g.annotations()[0]
      return mark ? { id: mark.id, path: mark.path, xTicks: window.__g.xTicks() } : null
    })()
  `)
  const movedWithView =
    markBefore &&
    markAfterPan &&
    markAfterPan.id === markBefore.id &&
    markAfterPan.path !== markBefore.path
  await nudge(teacher, 'button.graph-drag-handle', 'ArrowRight', 2)
  await nudge(teacher, 'button.graph-resize-handle', 'ArrowDown', 2)
  await sleep(400)
  const markAfterResize = await teacher.evaluate('window.__g.annotations().length')
  report.check(
    'marks stay attached to the graph through pan, zoom, move and resize',
    movedWithView && markAfterResize === allMarks.length,
    `geometry ${markBefore?.path === markAfterPan?.path ? 'unchanged (did not follow the view)' : 'followed the view'}; ` +
      `${markAfterResize}/${allMarks.length} marks still rendered after move and resize`,
  )

  // ------------------------------------- 11. a participant sees the marks
  // Put the view back to a known state before the participant joins. The keyboard
  // sweep below starts at the middle of the plot, so the middle has to be a point
  // the curve actually passes through — true for sin(x) only in the fitted view.
  const fitClicked = await teacher.evaluate(`(() => {
    const fit=window.__g.card()?.querySelector('button[aria-label="Fit graph to its curves"]')
    if (!fit || fit.disabled) return false
    fit.click(); return true
  })()`)
  if (!fitClicked) throw Error('The actual graph Fit control is missing or disabled.')
  const curveAtMiddle = `(() => {
    const helpers=window.__g, clip=helpers.svg()?.querySelector('clipPath rect')
    if (!clip) return false
    const centre=helpers.toClient(clip.x.baseVal.value+clip.width.baseVal.value/2,
                                 clip.y.baseVal.value+clip.height.baseVal.value/2)
    return helpers.distanceToCurve(centre.x,centre.y)<5
  })()`
  await teacher.waitFor(curveAtMiddle, {label:'Fit really frames the rendered sine through the centre'})

  await teacher.evaluate('window.__clickText("Save now")')
  // Wait for the confirmed write rather than guessing at one: the pill only says
  // "Saved" after the server answered, so this is exactly the state the next
  // step depends on. A fixed sleep here was either too short (a flake) or too
  // long (dead time on every run).
  await teacher.waitFor(
    `document.querySelector('.lesson-save-label')?.textContent?.trim() === 'Saved'`,
    { label: 'the lesson to report a confirmed save', timeoutMs: 15_000 },
  )

  const student = await PageSession.create(stack.browser)
  await student.setViewport(1280, 800)
  await student.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      const ActualWebSocket = window.WebSocket
      window.WebSocket = class extends ActualWebSocket {
        constructor(...args) {
          super(...args)
          this.addEventListener('message', (event) => {
            if (!window.__staleMark) return
            const frame = JSON.parse(event.data)
            if (frame.type === 'GRAPH_ANNOTATION_ADDED' &&
                frame.payload.annotation.id === window.__staleMark &&
                frame.payload.sequence == null) event.stopImmediatePropagation()
          }, true)
        }
      }
    `,
  })
  await seedSession(student, stack.webUrl, participantToken)
  await student.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await student.evaluate(HELPERS)
  const studentSaw = await student
    .waitFor('window.__g.annotations().length > 0', { label: 'the marks to reach the participant', timeoutMs: 25_000 })
    .then(() => true)
    .catch(() => false)
  const studentMarks = await student.evaluate('window.__g.annotations().length')
  report.check(
    'another participant sees the marks',
    studentSaw && studentMarks === allMarks.length,
    `${studentMarks}/${allMarks.length} marks on the participant's board`,
  )

  // ---------------------------- 12. a participant cannot draw durable marks
  // The page can finish its own reload after admission settles, which clears
  // anything injected into the old document; re-install the helpers so this
  // check measures the toolbar rather than a missing script.
  await student.evaluate(TOOL_HELPERS)
  const studentControls = await student.evaluate(`
    (() => {
      const durable = ['Pen', 'Line', 'Arrow', 'Rectangle', 'Ellipse', 'Text']
      // M8.R2.1: the durable tools are Excalidraw's own toolbar buttons; a
      // participant without write authority must find none of them usable.
      const buttons = durable
        .map((label) => window.__nativeToolButton(label))
        .filter(Boolean)
      const usable = buttons.filter((node) => {
        const input = node.querySelector('input')
        return input && !input.disabled && node.offsetParent !== null
      })
      return {
        canDrawDurably: window.__g.canDrawDurably(),
        durableTools: buttons.length,
        durableToolsDisabled: buttons.length > 0 && usable.length === 0,
        editable: (window.__g.card() || {}).className?.includes('is-editable') || false,
      }
    })()
  `)
  report.check(
    'a participant cannot draw durable marks',
    studentControls.canDrawDurably === false &&
      studentControls.durableToolsDisabled === true &&
      studentControls.editable === false,
    JSON.stringify(studentControls),
  )

  await checkParticipantLaser(student, report)

  // ---------- 12a. a viewer reads a coordinate with the keyboard alone
  // Reading a value is not a write, so the keyboard has to work for them. Since
  // M8.Q6 an admitted read-only participant keeps local pan, zoom and inspect
  // (GraphCard passes `data-plot-input='canvas'`), so the label may promise
  // drag-to-pan — but it must always promise the inspection cursor.
  await student.waitFor(curveAtMiddle, {label:'following viewer receives the real fitted sine through the centre'})
  const viewerPlot = await student.evaluate(`
    (() => {
      const plot = document.querySelector('.graph-card .graph-canvas')
      if (!plot) return { focusable: false, tabIndex: null, label: '', interactive: false }
      plot.focus()
      return {
        focusable: document.activeElement === plot,
        tabIndex: plot.getAttribute('tabindex'),
        label: plot.getAttribute('aria-label') || '',
        interactive: plot.classList.contains('is-interactive'),
      }
    })()
  `)
  // Right then left returns the cursor to the middle, which is where the fitted
  // curve passes through the origin. The hit test runs on the way back.
  await student.key('ArrowRight')
  await student.key('ArrowLeft')
  await sleep(250)
  await student.key('Enter')
  // Polled rather than a fixed sleep: the pin is rendered from React state after the
  // key handler runs, and under CI load 300 ms was sometimes not enough — the check
  // then reported "pin none" for a feature that works. Waiting for the condition is
  // both faster in the common case and correct in the slow one.
  let viewerPin = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    viewerPin = await student.evaluate('window.__g.pin()')
    if (viewerPin) break
    await sleep(50)
  }
  report.check(
    'a participant can read a coordinate with the keyboard alone',
    viewerPlot.focusable &&
      viewerPlot.tabIndex === '0' &&
      /inspection cursor/.test(viewerPlot.label) &&
      Boolean(viewerPin),
    `focus ${viewerPlot.focusable ? 'taken' : 'refused'}, tabindex ${viewerPlot.tabIndex}, ` +
      `pin ${viewerPin?.value ?? 'none'}`,
  )

  // ------------- 13. but their highlighter lands on the graph, visibly
  const highlighted = await highlightOverGraph(student, teacher)
  report.check(
    'a participant highlighter is anchored to the graph, not hidden behind it',
    highlighted.sent && highlighted.visibleToHost,
    `participant drew ${highlighted.drawn} stroke(s); host sees ${highlighted.visibleToHost ? 'it' : 'nothing'}`,
  )

  if (highlighted.sent && highlighted.visibleToHost) await checkBoundaryHighlights(student, teacher, report)
  const editedId = await checkAnnotationEditing(teacher, student, stack, room, report)
  await checkConcurrentAnnotationEdit(teacher, student, stack, room, teacherToken, participantToken, editedId, report)
  await checkRevokedGesture(teacher, student, stack, room, teacherToken, participantToken, report)
  await checkBoardInk(teacher, report)
  await checkBoardTransforms(teacher, report)
  await checkPenPlacementAtBoardZoom(teacher, report, stack, room, teacherToken)
  await checkGraphEquationOverlap(teacher, report)

  // ------------------------------- 14. reload restores the saved annotations
  await waitForConfirmedLesson(teacher, 'the graph and equation overlap is durably saved before reload')
  await teacher.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await teacher.evaluate(HELPERS)
  const restored = await teacher
    .waitFor('window.__g.annotations().length > 0', { label: 'the marks to restore', timeoutMs: 25_000 })
    .then(() => true)
    .catch(() => false)
  const restoredMarks = await teacher.evaluate('window.__g.annotations()')
  const restoredIds = new Set(restoredMarks.map((mark) => mark.id))
  const sameIds = allMarks.every((mark) => restoredIds.has(mark.id))
  report.check(
    'reloading the saved lesson restores the annotations',
    restored && sameIds,
    `${restoredMarks.length} mark(s) restored; ids ${sameIds ? 'match' : 'differ'}`,
  )

  // ------------------- 15. the stored geometry is unchanged by all that panning
  const stored = await storedAnnotations(stack, teacherToken, room.id)
  report.check(
    'a mark is stored in graph coordinates, so moving the graph does not rewrite it',
    stored.count > 0 && stored.kinds.length > 0 && stored.allPointsInside,
    `${stored.count} stored mark(s) of kind ${stored.kinds.join(', ')}; ` +
      `all points within ±${stored.maxCoordinate}`,
  )

  const copied = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/lesson/duplicate`, {
    token: teacherToken, body: {},
  })
  report.check('lesson duplication preserves the edited geometry and id',
    copied.lesson.graph_annotations.some((mark) => mark.id === editedId && mark.text === 'Edited and saved'))
  await stack.restartBackend()
  await student.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await student.evaluate(HELPERS)
  await student.waitFor(`window.__g.annotations().some((mark) => mark.id === ${JSON.stringify(editedId)} &&
    mark.path === 'Edited and saved')`, { label: 'stored annotations after backend restart', timeoutMs: 25_000 })
  report.check('a participant sees the edited mark after a backend restart', true)
  await teacher.waitFor(`document.querySelector('.sync-status-pill')?.textContent?.trim() === 'Live'`, { label: 'the host reconnects after backend restart' })
  await waitForConfirmedLesson(teacher, 'the host lesson is confirmed before the second reload')
  await teacher.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await teacher.evaluate(HELPERS)
  await teacher.waitFor('window.__g.annotations().length > 0', { label: 'the host receives the stored graph and marks' })
  const graphId = await teacher.evaluate('window.__g.card().dataset.graphId')
  await teacher.evaluate(`document.querySelector('[aria-label="Delete graph"]')?.click()`)
  await student.waitFor('window.__g.card() === null && window.__g.annotations().length === 0', { label: 'the participant receives the graph deletion' })
  const lesson = JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)
  await teacher.waitFor(`fetch(${lesson}, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
  }).then(async (response) => response.ok &&
    !(await response.json()).graph_annotations.some((mark) => mark.graphId === ${JSON.stringify(graphId)}))`,
  { label: 'the stored lesson drops the deleted graph’s marks', timeoutMs: 20_000 })
  report.check('graph deletion cascades across the two browsers and the stored lesson', true)

  await teacher.close()
  await student.close()
}

/**
 * The host's laser on the blank board.
 *
 * This is the failure in the owner's screenshots: the native trail was hidden by
 * CSS and the replacement overlay painted only for a laser-only participant, so
 * a writer held the tool and saw nothing. The screenshot proves pixels; the ink
 * comparison after the fade proves the gesture left nothing behind.
 */
async function checkBoardLaser(teacher, report) {
  await teacher.evaluate('window.__clickTool("Laser pointer")')
  await teacher.waitFor('window.__toolPressed("Laser pointer")', { label: 'laser for the board check' })
  const region = await teacher.evaluate(`(() => {
    const canvas = document.querySelector('canvas.excalidraw__canvas.interactive')
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    return {
      x: Math.round(rect.left + rect.width * 0.68),
      y: Math.round(rect.top + rect.height * 0.74),
      w: 220,
      h: 100,
    }
  })()`)
  if (!region) {
    report.check('the host laser paints on the blank board', false, 'no interactive canvas')
    return
  }
  const before = await inkStats(teacher, region)
  const from = { x: region.x + 14, y: region.y + region.h - 16 }
  const to = { x: region.x + region.w - 14, y: region.y + 16 }
  await teacher.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1,
  })
  for (let step = 1; step <= 12; step += 1) {
    await teacher.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: Math.round(from.x + ((to.x - from.x) * step) / 12),
      y: Math.round(from.y + ((to.y - from.y) * step) / 12),
      button: 'left',
      buttons: 1,
    })
  }
  const painted = await teacher.waitFor(`(() => {
    const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
    return Boolean(line && (line.getAttribute('d') || '').length > 40)
  })()`, { label: 'the host laser trail on the blank board', timeoutMs: 4000 })
    .then(() => true)
    .catch(() => false)
  const paint = await teacher.evaluate(`(() => {
    const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
    const native = document.querySelector('.excalidraw .SVGLayer path[fill="red"]')
    return {
      fill: line ? getComputedStyle(line).fill : null,
      native: native ? getComputedStyle(native).visibility : 'absent',
    }
  })()`)
  await teacher.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1,
  })
  await teacher.waitFor(`(() => {
    const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
    return !line || (line.getAttribute('d') || '').length === 0
  })()`, { label: 'the board laser fades' })
  await sleep(250)
  const after = await inkStats(teacher, region)
  report.check(
    'the host laser paints on the blank board and leaves no ink',
    painted && paint.fill === 'rgb(255, 0, 0)' && paint.native !== 'visible' &&
      Math.abs(after.ink - before.ink) <= 4,
    `painted ${painted}, fill ${paint.fill}, native ${paint.native}, ink ${before.ink} → ${after.ink}`,
  )
}

/**
 * A tool held must not take the graph's own controls away.
 *
 * The pen takes the pointer over the plot so a drag draws. A press on a card
 * button (here the expand control) has to stay a button press: no mark, and the
 * dialog opens. The dialog then gets its own laser layer, above the lifted card.
 */
async function checkControlPresses(teacher, report) {
  await teacher.send('Page.bringToFront')
  const before = await teacher.evaluate('window.__g.annotations().length')
  await teacher.evaluate('window.__clickTool("Pen")')
  // Native Excalidraw radios carry selection on the checked input, not
  // aria-pressed; the board mirrors the held tool on data-active-tool.
  await teacher.waitFor(
    'document.querySelector("[data-active-tool]")?.getAttribute("data-active-tool") === "pen"',
    { label: 'pen held for the control check' },
  )
  // The probe keeps the original retry budget and pass condition (the button
  // must exist, be enabled and own its centre point); the extra fields only
  // identify what actually won the hit-test when the check fails on a host we
  // cannot inspect interactively (M8.P6 F-03 hosted follow-up).
  const expandProbe = `(() => {
    const button = document.querySelector('button[aria-label="Expand the 2D graph to fill the screen"]')
    if (!button || button.disabled) return { ready: false }
    const rect = button.getBoundingClientRect()
    const x = Math.round(rect.left + rect.width / 2)
    const y = Math.round(rect.top + rect.height / 2)
    const hit = document.elementFromPoint(x, y)
    return {
      ready: true, x, y,
      ok: hit?.closest('button') === button,
      hit: hit ? hit.tagName.toLowerCase() + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.split(' ').slice(0, 2).join('.') : '') : 'none',
      at: Math.round(rect.left) + ',' + Math.round(rect.top) + ' ' + Math.round(rect.width) + 'x' + Math.round(rect.height),
      rail: (() => { const rail = document.querySelector('.math-toolbar'); if (!rail) return 'none'; const r = rail.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) })(),
    }
  })()`
  const expand = await teacher.waitFor(
    `(() => { const probe = ${expandProbe}; return probe.ready && probe.ok ? { x: probe.x, y: probe.y } : false })()`,
    { label: 'the expand button receives the pointer while Pen is held', timeoutMs: 5000 },
  ).catch(async () => ({ probeFailed: await teacher.evaluate(expandProbe).catch(() => null) }))
  let opened = false
  const pressed = Boolean(expand) && typeof expand.x === 'number'
  if (pressed) {
    await teacher.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: expand.x, y: expand.y, button: 'left', clickCount: 1,
    })
    await teacher.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: expand.x, y: expand.y, button: 'left', clickCount: 1,
    })
    opened = await teacher.waitFor('document.querySelector(".expanded-view") !== null', {
      label: 'the expanded graph opened from its button',
      timeoutMs: 3000,
    }).then(() => true).catch(() => false)
  }
  const afterPress = await teacher.evaluate('window.__g.annotations().length')
  report.check(
    'a graph control still opens while Pen is held, and makes no mark',
    pressed && opened && afterPress === before,
    `expand ${pressed} → ${opened}, marks ${before} → ${afterPress}${expand?.probeFailed ? `, probed ${JSON.stringify(expand.probeFailed)}` : ''}`,
  )
  if (!opened) return

  await teacher.evaluate('window.__clickTool("Laser pointer")')
  await teacher.waitFor('window.__toolPressed("Laser pointer")', { label: 'laser in the expanded graph' })
  const plot = await teacher.evaluate(`(() => {
    const body = document.querySelector('.expanded-view-body')
    if (!body) return null
    const rect = body.getBoundingClientRect()
    const x = Math.round(rect.left + rect.width * 0.4)
    const y = Math.round(rect.top + rect.height * 0.55)
    const hit = document.elementFromPoint(x, y)
    return {
      x, y,
      canvas: Boolean(hit && hit.closest('.graph-canvas')),
      target: hit ? (hit.getAttribute('class') || hit.tagName) : null,
    }
  })()`)
  let expandedTrail = false
  if (plot && plot.canvas) {
    await teacher.evaluate(`(() => {
      window.__laserSeen = []
      const body = document.querySelector('.expanded-view-body')
      if (body) body.addEventListener('pointerdown', (event) => {
        const target = event.target
        window.__laserSeen.push({
          target: (target && (target.getAttribute('class') || target.tagName)) || null,
          blocked: Boolean(target && target.closest('button,[role="toolbar"],.graph-parameters,.graph-toolstrip,.graph-card-header')),
          inBody: Boolean(target && target.closest('.expanded-view-body')),
        })
      }, true)
    })()`)
    await teacher.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: plot.x, y: plot.y, button: 'left', clickCount: 1,
    })
    for (let step = 1; step <= 10; step += 1) {
      await teacher.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: plot.x + step * 12, y: plot.y + step * 4, button: 'left', buttons: 1,
      })
    }
    expandedTrail = await teacher.waitFor(`(() => {
      const line = document.querySelector('.expanded-view .board-laser-overlay [data-laser-trail]')
      return Boolean(line && (line.getAttribute('d') || '').length > 20)
    })()`, { label: 'the laser trail over the expanded graph', timeoutMs: 6000 })
      .then(() => true)
      .catch(() => false)
    await teacher.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: plot.x + 120, y: plot.y + 40, button: 'left', clickCount: 1,
    })
  }
  const expandedProbe = await teacher.evaluate(`(() => {
    const overlay = document.querySelector('.expanded-view .board-laser-overlay')
    const line = overlay && overlay.querySelector('[data-laser-trail]')
    return {
      overlay: Boolean(overlay),
      dialog: overlay ? overlay.classList.contains('is-dialog') : null,
      d: line ? (line.getAttribute('d') || '').length : null,
      tool: document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool'),
      visible: document.visibilityState,
      seen: window.__laserSeen || null,
    }
  })()`)
  report.check(
    'the laser paints over an expanded graph',
    expandedTrail,
    `trail ${expandedTrail} ${JSON.stringify({ ...expandedProbe, plot })}`,
  )
  await teacher.waitFor('document.querySelector("[data-expanded-close]") !== null', { label: 'the close control' })
  await teacher.evaluate('document.querySelector("[data-expanded-close]").click()')
  await teacher.waitFor('document.querySelector(".expanded-view") === null', { label: 'the expanded graph closes' })
}

async function checkParticipantLaser(student, report) {
  // Chromium can defer the native trail's animation frames in an inactive tab.
  await student.send('Page.bringToFront')
  // A reader points with the shared toolbar's Laser pointer (M8.U4). Over a
  // plot the card is opaque and its annotation layer owns the pointer (see
  // GraphAnnotationLayer), so the trail is painted there, exactly as the
  // host's is: transient, never stored, gone within the fade lifetime.
  await student.evaluate(`window.__clickTool('Laser pointer')`)
  await student.waitFor("document.querySelector('.whiteboard.is-pointer-mode') !== null", {
    label: 'the reader board returns to pointer mode for the laser',
    timeoutMs: 10_000,
  })
  await student.waitFor("document.visibilityState === 'visible' && document.hasFocus()", {
    label: 'the participant tab can render native animation frames',
  })
  await student.waitFor("document.querySelector('.graph-annotation-svg.is-drawing') !== null", {
    label: 'the card takes the participant’s laser',
  })
  const storedBefore = await student.evaluate('window.__g.annotations().length')
  const trailDuringDrag = student.waitFor(`(() => {
    const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
    if (!line || (line.getAttribute('d') || '').length === 0) return false
    if (typeof line.getTotalLength !== 'function' || line.getTotalLength() < 20) return false
    const plot = document.querySelector('[data-graph-id] .graph-canvas-svg')?.getBoundingClientRect()
    const trail = line.getBoundingClientRect()
    if (!plot || trail.width === 0 || trail.height === 0) return false
    const intersects = trail.right > plot.left && trail.left < plot.right &&
      trail.bottom > plot.top && trail.top < plot.bottom
    return intersects ? { span: Math.round(line.getTotalLength()) } : false
  })()`, { label: 'the participant’s laser spans the plot', intervalMs: 16, timeoutMs: 5_000 })
  await student.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', ...(await student.evaluate(
      `(() => { const p = window.__g.at(0.34, 0.52); return { x: p.x, y: p.y } })()`)),
    button: 'left', buttons: 1, clickCount: 1,
  })
  // Queue the browser inputs in order without one protocol round trip per
  // point: a live trail expires in 450 ms, so slow runners would let it
  // expire between sequential moves.
  const end = await student.evaluate(
    `(() => { const p = window.__g.at(0.72, 0.59); return { x: p.x, y: p.y } })()`)
  const start = await student.evaluate(
    `(() => { const p = window.__g.at(0.34, 0.52); return { x: p.x, y: p.y } })()`)
  const moves = Array.from({ length: 12 }, (_, index) => student.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: start.x + (end.x - start.x) * (index + 1) / 12,
    y: start.y + (end.y - start.y) * (index + 1) / 12, button: 'left', buttons: 1,
  }))
  const [{ span }] = await Promise.all([trailDuringDrag, ...moves])
  await student.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1,
  })
  report.check('the participant’s laser paints a fading trail over the opaque plot',
    span >= 20, `${Math.round(span)} px trail`)
  await student.waitFor(`(() => {
    const trails = document.querySelectorAll('.board-laser-overlay [data-laser-trail]')
    return ![...trails].some((node) => (node.getAttribute('d') || '').length > 0)
  })()`, {
    label: 'the participant’s laser fades', timeoutMs: 3_000,
  })
  const storedAfter = await student.evaluate('window.__g.annotations().length')
  report.check('the participant’s laser stores nothing', storedAfter === storedBefore,
    `${storedBefore} stored marks before and ${storedAfter} after`)
  // Hand back the plot to inspection: with a drawing or laser tool active the
  // card's annotation layer owns the pointer and the keys, so the plot drops
  // out of the tab order by design. The next check reads a coordinate by
  // keyboard, so the participant returns to the pan/select tool first. A
  // participant has no Hand control (Excalidraw's toolbar is hidden in
  // pointer mode), so they use the app's own laser toggle, which parks the
  // shared tool back on select.
  await student.evaluate(`(() => {
    const laser = window.__islandToolButton('Laser pointer')
    if (!laser) return false
    laser.click()
    return true
  })()`)
  await student.waitFor(`!document.querySelector('.graph-annotation-svg.is-drawing')`, {
    label: 'the card hands the pointer back to inspection',
  })
}

async function checkAnnotationEditing(teacher, student, stack, room, report) {
  await teacher.evaluate(SET_VALUE)
  const click = async (label) => {
    if (label === 'Undo mark' || label === 'Redo mark') return clickMarkHistory(teacher, label)
    const control = JSON.stringify(`button[aria-label="${label}"]`)
    const hasButton = await teacher.evaluate(`document.querySelector(${control}) !== null`)
    if (hasButton) {
      // History chips arrive disabled and enable once the edit is recorded, so
      // the click waits for the control rather than racing the round-trip.
      await teacher.waitFor(`(() => {
        const node = document.querySelector(${control})
        return node !== null && !node.disabled
      })()`, { label: `the ${label} control is ready` })
      await teacher.evaluate(`document.querySelector(${control}).click()`)
      return
    }
    // "2D Board" was the deleted application toolbar's mark-selection control.
    // The consolidated toolbar keeps that job on Excalidraw's Selection tool, so
    // a label with no button of its own resolves through the shared tool helper
    // and the assertion waits for the tool the click actually armed.
    const armed = await teacher.evaluate(`window.__clickTool(${JSON.stringify(label)})`)
    if (!armed) throw new Error(`tool control not found: ${label}`)
    await teacher.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'select'`, { label: `the ${label} control is ready` })
  }
  const markText = (id, text) => `document.querySelector(${JSON.stringify(`[data-annotation-id="${id}"]`)})?.textContent === ${JSON.stringify(text)}`
  await drawText(teacher, 'Edit this label', { fx: 0.47, fy: 0.47 })
  await teacher.waitFor('window.__g.annotations().some((mark) => mark.path === "Edit this label")', { label: 'authoritative new label' })
  const id = await teacher.evaluate('window.__g.annotations().find((mark) => mark.path === "Edit this label").id')
  const selector = `[data-annotation-id="${id}"]`
  const selectedFrom = await teacher.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    const rect = node.getBoundingClientRect()
    return { x: rect.left + Math.min(4, rect.width / 2), y: rect.top + rect.height / 2 }
  })()`)
  await click('2D Board')
  await teacher.drag(selectedFrom, { x: selectedFrom.x + 30, y: selectedFrom.y + 12 }, 8)
  await teacher.waitFor(`Number(document.querySelector(${JSON.stringify(selector)})?.dataset.annotationRevision) >= 2 &&
    document.querySelector('[aria-label="Edit annotation text"]')?.disabled === false`, {
    label: 'authoritative move and ready mark editor',
  })

  await teacher.evaluate(`window.__setValue('[aria-label="Edit annotation text"]', 'Edited and saved')`)
  await teacher.evaluate(`window.__setValue('[aria-label="Annotation colour"]', '#dc2626')`)
  await teacher.evaluate(`window.__setValue('[aria-label="Annotation width"]', '18')`)
  await teacher.evaluate('window.__clickText("Apply", ".graph-annotation-selection button")')
  await student.waitFor(markText(id, 'Edited and saved'), { label: 'participant sees the edit' })
  const moved = await teacher.evaluate(`(() => {
    const mark = document.querySelector(${JSON.stringify(selector)})
    const rect = mark.getBoundingClientRect()
    return rect.left > ${selectedFrom.x + 14} && mark.getAttribute('fill') === '#dc2626' &&
      mark.getAttribute('font-size') === '18'
  })()`)
  report.check('selected annotation moves and applies colour, width and text', moved)

  // M8.R2.1: annotation history is the island's "Undo mark"/"Redo mark" chip.
  await click('Undo mark')
  await student.waitFor(markText(id, 'Edit this label'), { label: 'participant sees annotation undo' })
  await click('Redo mark')
  await student.waitFor(markText(id, 'Edited and saved'), { label: 'participant sees annotation redo' })
  report.check('annotation undo and redo affect the selected mark in both browsers', true)

  await teacher.waitFor(`[...document.querySelectorAll('.graph-annotation-selection button')]
    .some((button) => button.textContent.trim() === 'Delete mark' && !button.disabled)`,
  { label: 'the acknowledged mark is ready to delete' })
  await teacher.evaluate('window.__clickText("Delete mark", ".graph-annotation-selection button")')
  await student.waitFor(`document.querySelector(${JSON.stringify(selector)}) === null`, { label: 'participant sees the deleted mark' })
  await click('Undo mark')
  await student.waitFor(markText(id, 'Edited and saved'), { label: 'participant sees the same id restored' })
  report.check('delete and undo restore the same annotation id', true)

  const lesson = JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)
  await teacher.waitFor(`fetch(${lesson}, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
  }).then(async (res) => {
    if (!res.ok) return false
    const mark = (await res.json()).graph_annotations.find((item) => item.id === ${JSON.stringify(id)})
    return mark?.schemaVersion === 2 && mark.coordinateSpace === 'graph-data' &&
      mark.revision >= 5 && mark.text === 'Edited and saved' && mark.width === 18 && mark.color === '#dc2626'
  })`, { label: 'persisted 2D editing revision, geometry and style', timeoutMs: 20_000 })
  report.check('the lesson endpoint confirms the edited annotation and revision', true)
  return id
}

async function checkBoundaryHighlights(student, host, report) {
  // Since M8.Q4 the annotation layer owns the pointer only on the plot, and a
  // participant's attachment2D defaults to 'graph', so their highlighter stroke
  // always starts on the plot. The boundary behaviour this check proves — a
  // stroke that leaves the plot stays visible over it in the host — is still
  // exercised by two strokes that exit through opposite plot edges; the host
  // must render both with their full crossing geometry.
  const points = await student.evaluate(`(() => {
    const plot = document.querySelector(".graph-annotation-svg").getBoundingClientRect()
    const card = window.__g.card().getBoundingClientRect()
    return {
      start: { x: plot.left + plot.width * 0.5, y: plot.top + plot.height * 0.55 },
      exitLeft: { x: card.left - 28, y: plot.top + plot.height * 0.55 },
      exitRight: { x: card.right + 28, y: plot.top + plot.height * 0.55 },
    }
  })()`)
  const strokeCount = 'document.querySelectorAll(\'[data-board-stroke="highlighter"]\').length'
  const before = await host.evaluate(strokeCount)
  await student.drag(points.start, points.exitLeft, 4)
  await host.waitFor(`${strokeCount} > ${before}`, { label: 'left-edge crossing highlight visible in the plot' })
  const middle = await host.evaluate(strokeCount)
  await student.drag(points.start, points.exitRight, 4)
  await host.waitFor(`${strokeCount} > ${middle}`, { label: 'right-edge crossing highlight visible in the plot' })
  const crosses = await host.evaluate(`(() => {
    const svg = document.querySelector('.graph-annotation-svg')
    const width = svg.viewBox.baseVal.width
    const boxes = [...document.querySelectorAll('[data-board-stroke="highlighter"]')].map((node) => node.getBBox())
    return boxes.some((box) => box.x < 0) && boxes.some((box) => box.x + box.width > width)
  })()`)
  report.check('highlighting crosses both plot edges with visible plot geometry', crosses)
}

async function checkConcurrentAnnotationEdit(teacher, student, stack, room, hostToken, participantToken, hostMark, report) {
  const participant = await apiRequest(stack.apiUrl, 'GET', '/auth/me', { token: participantToken })
  await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${participant.id}/permissions`, {
    token: hostToken, body: { can_write: true },
  })
  // M8.R2.1: "2D Board" (mark selection) is Excalidraw's Selection tool now, so
  // it is armed through the shared tool helper instead of a removed app button.
  await teacher.evaluate(TOOL_HELPERS)
  await student.evaluate(TOOL_HELPERS)
  await student.evaluate(`window.__clickTool('2D Board')`)
  await student.evaluate(SET_VALUE)
  await student.waitFor('window.__g.canDrawDurably()', { label: 'participant can write annotations' })
  await drawText(student, 'Participant label', { fx: 0.69, fy: 0.69 })
  const id = await teacher.waitFor(`window.__g.annotations().find((mark) => mark.path === 'Participant label')?.id`, {
    label: 'the host sees the participant’s independently created mark',
  })
  const selector = JSON.stringify(`[data-annotation-id="${id}"]`)
  const hasText = (markId, expected) => `window.__g.annotations().some((mark) =>
    mark.id === ${JSON.stringify(markId)} && mark.path === ${JSON.stringify(expected)})`
  const click = async (page, label) => {
    if (label === 'Undo mark' || label === 'Redo mark') return clickMarkHistory(page, label)
    // M8.R2.1: graph-annotation history is the island's "Undo mark"/"Redo mark"
    // chips now; the app toolbar that used to carry plain Undo/Redo is gone, and
    // Excalidraw's own history controls only board elements. The chip is armed
    // once it is enabled, then clicked.
    const control = JSON.stringify(`button[aria-label="${label}"]`)
    const hasButton = await page.evaluate(`document.querySelector(${control}) !== null`)
    if (hasButton) {
      await page.waitFor(`(() => {
        const node = document.querySelector(${control})
        return node !== null && !node.disabled
      })()`, { label: `the ${label} control is ready` })
      await page.evaluate(`document.querySelector(${control}).click()`)
      return
    }
    // A label with no button of its own ("2D Board") is Excalidraw's Selection
    // tool, armed through the shared tool helper; the assertion waits for the
    // tool the click actually armed.
    const armed = await page.evaluate(`window.__clickTool(${JSON.stringify(label)})`)
    if (!armed) throw new Error(`tool control not found: ${label}`)
    await page.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'select'`, { label: `the ${label} control is ready` })
  }
  await click(teacher, 'Undo mark')
  await student.waitFor(hasText(hostMark, 'Edit this label'), { label: 'host undo after a participant’s new mark' })
  const preserved = await student.evaluate(hasText(id, 'Participant label'))
  await click(teacher, 'Redo mark')
  await student.waitFor(hasText(hostMark, 'Edited and saved'), { label: 'host redo after a participant’s new mark' })
  report.check('host annotation history leaves a participant’s unrelated mark intact', preserved && await student.evaluate(hasText(id, 'Participant label')))

  const pointFor = (page) => page.waitFor(`(() => {
    const mark = document.querySelector(${selector})
    const svg = mark?.ownerSVGElement
    if (!mark || !svg) return false
    const drawing = svg.classList.contains('is-drawing')
    // Select mode only hit-tests the marks themselves, so the press has to land
    // on this mark's own painted geometry rather than anywhere on the plot.
    const selecting = svg.classList.contains('is-selecting')
    if (!drawing && !selecting) return false
    const box = mark.getBoundingClientRect()
    const candidates = []
    for (const fx of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      for (const fy of [0.5, 0.35, 0.65]) candidates.push({ x: box.left + box.width * fx, y: box.top + box.height * fy })
    }
    for (const point of candidates) {
      const hit = document.elementFromPoint(point.x, point.y)
      const onMark = hit === mark || hit?.closest?.(${selector}) === mark
      const inSvg = hit?.closest?.('.graph-annotation-svg') === svg
      if (drawing ? inSvg : onMark) return point
    }
    return false
  })()`, { label: 'an exposed plot position at the participant mark anchor' })
  const editText = async (page, text) => {
    // M8.R2.1: the helper arms the native Selection tool and waits for it, so no
    // separate aria-pressed check on the removed app button is needed.
    await revealMark(page, selector)
    await click(page, '2D Board')
    const point = await pointFor(page)
    await page.click(point.x, point.y)
    await page.waitFor(`document.querySelector(${selector})?.dataset.selected === 'true' &&
      document.querySelector('[aria-label="Edit annotation text"]')?.disabled === false`, { label: `the mark editor is ready for “${text}”` })
    await page.evaluate(`window.__setValue('[aria-label="Edit annotation text"]', ${JSON.stringify(text)})`)
    await page.waitFor(`[...document.querySelectorAll('.graph-annotation-selection button')]
      .some((button) => button.textContent.trim() === 'Apply' && !button.disabled)`, { label: `the “${text}” draft is ready to apply` })
    await page.evaluate('window.__clickText("Apply", ".graph-annotation-selection button")')
  }
  await student.evaluate(`window.__staleMark = ${JSON.stringify(id)}`)
  await editText(teacher, 'Confirmed host edit')
  await teacher.waitFor(hasText(id, 'Confirmed host edit'), { label: 'the host edit is confirmed' })
  await editText(student, 'Rejected stale edit')
  await student.waitFor(`document.querySelector('.board-sync-notice')?.textContent.includes('This mark changed elsewhere')`, {
    label: 'the stale edit is rejected with a visible conflict',
  })
  report.check('a rejected edit leaves the authoritative mark intact and no optimistic mark visible',
    await teacher.evaluate(hasText(id, 'Confirmed host edit')) &&
    await student.evaluate(hasText(id, 'Participant label')) &&
    !await student.evaluate(hasText(id, 'Rejected stale edit')))

  await student.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  // M8.R2.1: the reload clears injected helpers, so the board must be mounted
  // before they are re-injected; injecting mid-load left window.__g undefined
  // and the write-authority wait threw.
  await student.waitFor(BOARD_READY, { label: 'the participant board is back after reconnect' })
  await student.evaluate(HELPERS)
  await student.evaluate(TOOL_HELPERS)
  await student.waitFor(hasText(id, 'Confirmed host edit'), { label: 'the participant reconnects to the canonical mark' })
  await student.waitFor('window.__g.canDrawDurably()', { label: 'write authority restored on reconnect' })
  await ensureAnnotating(student)
  await student.evaluate('window.__g.clickTool("Eraser")')
  await student.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'eraser'`, { label: 'the eraser is active' })
  await revealMark(student, selector)
  const point = await pointFor(student)
  await student.click(point.x, point.y)
  await teacher.waitFor(`document.querySelector(${selector}) === null`, { label: 'the author erases the whole mark in both browsers' })
  await student.waitFor(`document.querySelector(${selector}) === null`, { label: 'the author sees the confirmed erase' })
  report.check('reconnect restores the canonical edit and the author can erase the whole mark', true)
}

async function checkRevokedGesture(teacher, student, stack, room, teacherToken, participantToken, report) {
  const account = await apiRequest(stack.apiUrl, 'GET', '/auth/me', { token: participantToken })
  const changeWrite = (canWrite) => apiRequest(stack.apiUrl, 'PATCH',
    `/rooms/${room.id}/members/${account.id}/permissions`,
    { token: teacherToken, body: { can_write: canWrite } })
  await changeWrite(true)
  await student.evaluate(`window.__clickTool('2D Board')`)
  await student.waitFor('window.__g.canDrawDurably()', { label: 'participant write grant' })
  await ensureAnnotating(student)
  await student.evaluate('window.__g.clickTool("Pen")')
  await student.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'pen'`, { label: 'participant pen mode' })
  const start = await student.evaluate('window.__g.at(0.48, 0.58)')
  const before = await teacher.evaluate('window.__g.annotations().map((mark) => mark.id).sort().join(",")')
  await student.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', clickCount: 1 })
  await student.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x + 35, y: start.y + 15, button: 'left', buttons: 1 })
  await changeWrite(false)
  await student.waitFor('!window.__g.card().classList.contains("is-editable")', { label: 'revoked write permission mid-gesture' })
  await student.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: start.x + 40, y: start.y + 20, button: 'left', clickCount: 1 })
  const after = await teacher.evaluate('window.__g.annotations().map((mark) => mark.id).sort().join(",")')
  const studentAfter = await student.evaluate('window.__g.annotations().map((mark) => mark.id).sort().join(",")')
  report.check('revoking write during a gesture commits no mark in either browser',
    before === after && before === studentAfter)
}

async function checkBoardInk(teacher, report) {
  // Leave graph annotation first: the primary toolbar's Pen has to route through
  // the plot as board ink, not as a graph mark.
  if (await teacher.evaluate("Boolean(document.querySelector('.graph-annotation-svg.is-drawing'))")) {
    await teacher.evaluate('window.__g.leaveAnnotating()')
  }
  await teacher.evaluate(`window.__clickTool('Pen')`)
  // The mathematics island remembers where the Pen goes; this fixture is about
  // the board's ink crossing the plot, so choose that attachment explicitly.
  // Q6 moved the attachment into the Tool settings inspector's Attachment
  // section, which renders only while a graph is selected: select the graph
  // (a card pointerdown selects it) and choose Draw on board there — the same
  // path a teacher uses.
  if (!(await teacher.evaluate(`window.__g.card().classList.contains('is-selected')`))) {
    await teacher.evaluate(`window.__g.card().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
    await teacher.waitFor(`window.__g.card().classList.contains('is-selected')`, { label: 'the graph is selected' })
  }
  await openToolSettings(teacher)
  const attachBoard = `[...document.querySelectorAll('.workspace-inspector button')].find((node) => (node.textContent || '').trim() === 'Draw on board')`
  await teacher.waitFor(`${attachBoard} !== undefined`, { label: 'the board attachment control' })
  await teacher.evaluate(`${attachBoard}.click()`)
  await teacher.waitFor(`${attachBoard}?.getAttribute('aria-pressed') === 'true'`, { label: 'the Pen attached to the board' })
  await closeToolSettings(teacher)
  // Q6 dropped the board layer's `is-board-ink` marker. The live contract is
  // `data-plot-input="none"` with the plot click-through: a hit-test at the
  // plot centre reaches the Excalidraw canvas, so the pen inks the board.
  const routesToBoard = `(() => {
    const card = window.__g.card()
    const plot = card.querySelector('.graph-annotation-svg').getBoundingClientRect()
    const hit = document.elementFromPoint(plot.left + plot.width / 2, plot.top + plot.height / 2)
    return card.getAttribute('data-plot-input') === 'none' &&
      Boolean(hit && hit.matches('canvas.excalidraw__canvas.interactive'))
  })()`
  await teacher.waitFor(routesToBoard, { label: 'board pen routes through the plot' })
  const positions = await teacher.evaluate(`(() => {
    const plot = document.querySelector(".graph-annotation-svg").getBoundingClientRect()
    const card = window.__g.card().getBoundingClientRect()
    const hitsCanvas = ({x, y}) => document.elementFromPoint(x, y)?.matches("canvas.excalidraw__canvas.interactive")
    for (const fraction of [0.55, 0.7, 0.4]) {
      const y = plot.top + plot.height * fraction
      for (const [outsideX, insideX] of [[card.right + 22, plot.right - 65], [card.left - 22, plot.left + 65]]) {
        const outside = { x: outsideX, y }
        const inside = { x: insideX, y }
        if (hitsCanvas(outside) && hitsCanvas(inside)) return { outside, inside }
      }
    }
    return null
  })()`)
  if (!positions) throw new Error('No exposed board canvas borders the graph in the ink fixture.')
  const crossingCount = `[...document.querySelectorAll('[data-board-stroke="ink"]')].filter((node) => {
    const span = node.getBBox()
    const width = node.ownerSVGElement.viewBox.baseVal.width
    const end = span.x + span.width
    return (span.x < 0 && end > 0) || (span.x < width && end > width)
  }).length`
  await teacher.drag(positions.outside, positions.inside, 4)
  await teacher.waitFor(`${crossingCount} === 1`, { label: 'a board pen path crosses visibly into the graph' })
  await teacher.evaluate(`document.querySelector('[data-testid="toolbar-freedraw"]')?.click()`)
  await teacher.waitFor(routesToBoard, { label: 'the board pen is still active' })
  await teacher.drag(positions.inside, positions.outside, 4)
  await teacher.waitFor(`${crossingCount} === 2`, { label: 'a board pen path crosses visibly out of the graph' })
  // Same probe contract as the expand check above: strict pass condition,
  // with the winning element reported when the hit-test fails.
  const editProbe = `(() => {
    const button = document.querySelector('[aria-label="Edit graph"]')
    if (!button) return { ready: false }
    const { left, top, width, height } = button.getBoundingClientRect()
    const x = left + width / 2
    const y = top + height / 2
    const hit = document.elementFromPoint(x, y)
    return {
      ready: true, x: Math.round(x), y: Math.round(y),
      ok: hit?.closest('button') === button,
      hit: hit ? hit.tagName.toLowerCase() + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.split(' ').slice(0, 2).join('.') : '') : 'none',
      strokes: document.querySelectorAll('[data-board-stroke="ink"]').length,
    }
  })()`
  const controls = await teacher.waitFor(
    `(() => { const probe = ${editProbe}; return probe.ready && probe.ok })()`,
    { label: 'the edit button receives the pointer after drawing', timeoutMs: 5000 },
  ).catch(async () => ({ probeFailed: await teacher.evaluate(editProbe).catch(() => null) }))
  report.check(
    'board pen crosses the plot and graph controls keep their hit targets',
    controls === true,
    controls && typeof controls === 'object' ? `probed ${JSON.stringify(controls.probeFailed)}` : '',
  )
  // Back to the select tool: with the Pen still attached to the board every card is
  // click-through by design, so a card cannot be dragged until selection returns.
  // M8.R2.1: the native Selection tool carries no aria-pressed state; the shared
  // tool it mirrors into is the authoritative "selection is armed" signal.
  await teacher.evaluate(`window.__clickTool('2D Board')`)
  await teacher.waitFor(
    `document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'select'`,
    { label: 'selection after the board pen' },
  )
}

/**
 * M8.P1.2 follow-up: a pen stroke made on the card must appear under the
 * pointer and be stored in graph data space at *board* zooms other than 100 %.
 * The conversion divides by the board zoom, so a wrong factor is invisible at
 * 100 % and shows up as ink that sits at 50 % or 200 % of the finger's travel.
 */
async function checkPenPlacementAtBoardZoom(teacher, report, stack, room, token) {
  const boardZoom = `(() => {
    const node = document.querySelector('[data-graph-id]')
    return node ? node.getBoundingClientRect().width / node.offsetWidth : null
  })()`

  const setBoardZoom = async (target) => {
    for (let index = 0; index < 30; index += 1) {
      const now = await teacher.evaluate(boardZoom)
      if (now === null) throw new Error('the graph card left the DOM while changing board zoom')
      if (Math.abs(Math.log(target / now)) < 0.03) return now
      const control = target > now ? '.zoom-in-button' : '.zoom-out-button'
      await teacher.evaluate(`document.querySelector(${JSON.stringify(control)})?.closest('button')?.click()`)
      await sleep(90)
    }
    throw new Error(`board zoom stuck at ${await teacher.evaluate(boardZoom)} instead of ${target}`)
  }

  const endpoints = (id) => teacher.evaluate(`(() => {
    const node = document.querySelector('.graph-annotation-svg [data-annotation-id="${id}"]')
    const path = node ? (node.tagName === 'path' ? node : node.querySelector('path')) : null
    if (!path) return null
    const ctm = path.getScreenCTM()
    const total = path.getTotalLength()
    const at = (length) => {
      const point = path.getPointAtLength(length)
      const out = new DOMPoint(point.x, point.y).matrixTransform(ctm)
      return { x: out.x, y: out.y }
    }
    return { start: at(0), end: at(total) }
  })()`)

  const saveNow = async () => {
    await teacher.evaluate('window.__clickText("Save now")')
    await teacher.waitFor(
      `document.querySelector('.lesson-save-label')?.textContent?.trim() === 'Saved'`,
      { label: 'a confirmed save while measuring board zoom', timeoutMs: 15_000 },
    )
  }

  const centreCard = async () => {
    const move = await teacher.evaluate(`(() => {
      const card = document.querySelector('[data-graph-id]')
      const handle = card?.querySelector('.graph-drag-handle')
      const board = document.querySelector('.classroom-board-column')
      if (!card || !handle || !board) return null
      const box = card.getBoundingClientRect()
      const grip = handle.getBoundingClientRect()
      const boardBox = board.getBoundingClientRect()
      return {
        from: { x: grip.left + grip.width / 2, y: grip.top + grip.height / 2 },
        to: {
          x: grip.left + grip.width / 2 + boardBox.left + boardBox.width / 2 - (box.left + box.width / 2),
          y: grip.top + grip.height / 2 + boardBox.top + boardBox.height / 2 - (box.top + box.height / 2),
        },
      }
    })()`)
    if (!move) throw new Error('the graph has no header to centre it by')
    await teacher.drag(move.from, move.to, 6)
    await sleep(200)
  }

  const checkAt = async (zoom) => {
    const achieved = await setBoardZoom(zoom)
    const label = `${Math.round(achieved * 100)} % board zoom`
    // The card takes the shared pen only while it is the selection and the
    // mathematics island is attached to the graph. The previous check left the
    // pen attached to the board on purpose, so choose "On graph" again.
    const plotCentre = await teacher.evaluate('window.__g.at(0.5, 0.5)')
    if (!plotCentre) throw new Error(`the plot has no measurable centre at ${label}`)
    await teacher.click(plotCentre.x, plotCentre.y)
    await sleep(250)
    await teacher.evaluate(`window.__clickTool('Pen')`)
    // Q6 moved the attachment into Tool settings' Attachment section, which
    // renders only while a graph is selected: make sure the card is selected.
    if (!(await teacher.evaluate(`window.__g.card().classList.contains('is-selected')`))) {
      await teacher.evaluate(`window.__g.card().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
      await teacher.waitFor(`window.__g.card().classList.contains('is-selected')`,
        { label: `the graph is selected at ${label}` })
    }
    await openToolSettings(teacher)
    const attachGraph = `[...document.querySelectorAll('.workspace-inspector button')].find((node) => (node.textContent || '').trim() === 'Draw over graph')`
    await teacher.waitFor(`${attachGraph} !== undefined`, { label: `the graph attachment control at ${label}` })
    await teacher.evaluate(`${attachGraph}.click()`)
    await teacher.waitFor(`${attachGraph}?.getAttribute('aria-pressed') === 'true'`,
      { label: `the pen attached to the graph at ${label}` })
    await closeToolSettings(teacher)
    await teacher.waitFor("document.querySelector('.graph-annotation-svg.is-drawing') !== null",
      { label: `the graph takes the pen at ${label}` })
    await sleep(300)

    const before = await teacher.evaluate(`window.__g.annotations().map((mark) => mark.id)`)
    const start = await exposedPlotPoint(teacher, { fx: 0.34, fy: 0.36 }, 'Pen')
    const end = await exposedPlotPoint(teacher, { fx: 0.54, fy: 0.6 }, 'Pen')
    await teacher.drag(start, end, 6)
    const ids = await teacher.waitFor(`(() => {
      const seen = window.__g.annotations().map((mark) => mark.id)
      return seen.length > ${before.length} ? seen : false
    })()`, { label: `a committed pen mark at ${label}` })
    const id = ids.find((mark) => !before.includes(mark))
    const drawn = await endpoints(id)
    const painted = drawn
      ? Math.max(Math.hypot(drawn.start.x - start.x, drawn.start.y - start.y),
        Math.hypot(drawn.end.x - end.x, drawn.end.y - end.y))
      : Number.POSITIVE_INFINITY

    const scales = await teacher.evaluate('window.__g.axisScales()')
    const plot = await teacher.evaluate('window.__g.geometry()')
    await saveNow()
    const saved = await apiRequest(stack.apiUrl, 'GET', `/rooms/${room.id}/lesson`, { token })
    const record = (saved.graph_annotations || []).find((item) => item.id === id)
    const points = (record?.points || []).map((point) => (Array.isArray(point)
      ? { x: point[0], y: point[1] }
      : point))
    const first = points[0] || {}
    const last = points[points.length - 1] || {}
    const expected = scales && plot
      ? {
        x: Math.abs(end.x - start.x) / ((plot.width / plot.vbW) * scales.pxPerUnitX),
        y: Math.abs(end.y - start.y) / ((plot.height / plot.vbH) * scales.pxPerUnitY),
      }
      : null
    const stored = {
      x: Math.abs((last.x ?? 0) - (first.x ?? 0)),
      y: Math.abs((last.y ?? 0) - (first.y ?? 0)),
    }
    if (!expected) {
      const g = saved.graphs?.find(item=>item.id===record?.graphId)
      console.log('Coordinate-scale diagnostic', label, JSON.stringify({
        presentation:g?.presentationView, view:g?.view, geometry:plot,
        axis:await teacher.evaluate('({displayed:window.__g.card()?.getAttribute("data-graph-view"),xTicks:window.__g.xTicks(),yTicks:window.__g.yTicks(),clip:window.__g.svg()?.querySelector("clipPath rect")?.getBBox().toJSON()})'),
      }))
    }
    const spanError = expected
      ? Math.max(
        Math.abs(stored.x - expected.x) / Math.max(expected.x, 1e-3),
        Math.abs(stored.y - expected.y) / Math.max(expected.y, 1e-3),
      )
      : Number.POSITIVE_INFINITY

    report.check(
      `pen ink drawn at ${label} lands under the pointer`,
      painted <= 2.5,
      `${painted.toFixed(2)} px from the pointer at ${JSON.stringify(start)} → ${JSON.stringify(end)}`,
    )
    report.check(
      `the mark stored at ${label} spans the drag in graph coordinates`,
      Boolean(record) && record.coordinateSpace === 'graph-data' && spanError <= 0.06,
      `stored Δ (${stored.x.toFixed(2)}, ${stored.y.toFixed(2)}) vs ` +
        `expected (${expected?.x.toFixed(2)}, ${expected?.y.toFixed(2)}); ` +
        `${(spanError * 100).toFixed(1)} % off, space ${record?.coordinateSpace}`,
    )

    await clickMarkHistory(teacher, 'Undo mark')
    await teacher.waitFor(`!document.querySelector('[data-annotation-id="${id}"]')`,
      { label: `the pen mark is undone at ${label}` })
    await saveNow()
    const after = await apiRequest(stack.apiUrl, 'GET', `/rooms/${room.id}/lesson`, { token })
    report.check(
      `undo at ${label} clears the layer and the stored lesson`,
      !(after.graph_annotations || []).some((item) => item.id === id),
      `mark ${id} ${(after.graph_annotations || []).some((item) => item.id === id) ? 'still stored' : 'gone from the lesson'}`,
    )
  }

  await centreCard()
  await checkAt(0.5)
  await checkAt(2)
  await setBoardZoom(1)
  // Leave the island the way checkBoardInk set it up: the pen back on the board.
  if (await teacher.evaluate(`window.__g.card().classList.contains('is-selected')`)) {
    await openToolSettings(teacher)
    const attachBoard = `[...document.querySelectorAll('.workspace-inspector button')].find((node) => (node.textContent || '').trim() === 'Draw on board')`
    if (await teacher.evaluate(`Boolean(${attachBoard})`)) {
      await teacher.evaluate(`${attachBoard}.click()`)
      await teacher.waitFor(`${attachBoard}?.getAttribute('aria-pressed') === 'true'`,
        { label: 'the pen returned to the board' })
    }
    await closeToolSettings(teacher)
  }
  await teacher.evaluate('window.__g.leaveAnnotating()')
}

async function checkBoardTransforms(teacher, report) {
  const inkGeometry = `(() => {
    const card = window.__g.card().getBoundingClientRect()
    const ink = document.querySelector('[data-board-stroke="ink"]')?.getBoundingClientRect()
    return ink && { x: card.left, y: card.top, width: card.width, inkX: ink.left, inkY: ink.top, inkWidth: ink.width }
  })()`
  const before = await teacher.evaluate(inkGeometry)
  const start = await teacher.evaluate(`(() => {
    for (const y of [280, 750, 640, 420]) {
      for (const x of [1260, 150, 1000, 320]) {
        if (document.elementFromPoint(x, y)?.matches('canvas.excalidraw__canvas.interactive')) return {x, y}
      }
    }
    return null
  })()`)
  if (!before || !start) throw new Error('The board ink or exposed canvas is missing before panning.')
  const end = { x: start.x - 50, y: start.y + 25 }
  await teacher.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'middle', buttons: 4, clickCount: 1 })
  await teacher.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'middle', buttons: 4 })
  await teacher.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'middle', buttons: 0, clickCount: 1 })
  await teacher.waitFor(`(${inkGeometry})?.x < ${before.x - 15}`, { label: 'the board pan moves the graph' })
  const panned = await teacher.evaluate(inkGeometry)
  report.check('board pan moves native ink and the graph together',
    Math.abs(panned.inkX - before.inkX - (panned.x - before.x)) <= 2 &&
    Math.abs(panned.inkY - before.inkY - (panned.y - before.y)) <= 2)

  await teacher.evaluate(`document.querySelector('.zoom-in-button')?.closest('button')?.click()`)
  await teacher.waitFor(`(${inkGeometry})?.width > ${panned.width + 10}`, { label: 'the board zoom enlarges the graph' })
  const zoomed = await teacher.evaluate(inkGeometry)
  report.check('board zoom scales native ink and the graph together',
    Math.abs(zoomed.width / panned.width - zoomed.inkWidth / panned.inkWidth) < 0.03)
  await teacher.evaluate(`document.querySelector('.zoom-out-button')?.closest('button')?.click()`)
  await teacher.waitFor(`Math.abs((${inkGeometry})?.width - ${before.width}) < 1`, { label: 'the board zoom returns to its previous scale' })
}

async function checkGraphEquationOverlap(teacher, report) {
  // M8.P2: the equation control is the rail's sigma icon ("Insert equation").
  await teacher.waitFor(
    `(() => { const b = document.querySelector('button[aria-label="Insert equation"]'); return b !== null && !b.disabled })()`,
    { label: 'the equation control is enabled' },
  )
  await teacher.evaluate(`document.querySelector('button[aria-label="Insert equation"]').click()`)
  await teacher.waitFor('document.querySelector("#equation-raw-latex") !== null', { label: 'the equation editor' })
  await teacher.evaluate(`window.__setValue('#equation-raw-latex', 'x^2+1')`)
  await teacher.evaluate('window.__clickText("Add to Board", "dialog[open] button")')
  await teacher.waitFor('document.querySelector(".equation-card") !== null', { label: 'the placed equation' })
  const geometry = await teacher.evaluate(`(() => {
    const equation = document.querySelector(".equation-card").getBoundingClientRect()
    const graph = window.__g.card().getBoundingClientRect()
    const handle = document.querySelector(".graph-drag-handle").getBoundingClientRect()
    const from = { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 }
    return { from, to: { x: from.x + equation.left + equation.width / 2 - graph.left - graph.width / 2,
      y: from.y + equation.top + equation.height / 2 - graph.top - graph.height / 2 } }
  })()`)
  await teacher.drag(geometry.from, geometry.to, 4)
  await teacher.waitFor(`(() => {
    const equation = document.querySelector(".equation-card").getBoundingClientRect()
    const graph = window.__g.card().getBoundingClientRect()
    const x = equation.left + equation.width / 2
    const y = equation.top + equation.height / 2
    return x > graph.left && x < graph.right && y > graph.top && y < graph.bottom &&
      document.elementFromPoint(x, y)?.closest('[data-graph-id]') === window.__g.card()
  })()`, { label: 'the plot stays visible and interactive above the overlapped equation' })
  report.check('a graph can overlap an equation without hidden equation input capture', true)
}

// ------------------------------------------------------------------ helpers

async function seedSession(page, webUrl, token) {
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(
    `window.localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`,
  )
}

async function createSineGraph(page) {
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
  await page.evaluate('window.__clickText("Add to board")')
  await page.waitFor('document.querySelectorAll("[data-graph-id]").length === 1', {
    label: 'the graph to appear',
  })
  // A sine wave gives a curve with real turning points, so "click the curve" and
  // "click blank paper" are genuinely different places on the plot.
  await page.evaluate(`
    (() => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (node) => node.getAttribute('aria-label') === 'Edit graph',
      )
      if (button) button.click()
      return Boolean(button)
    })()
  `)
  await page.waitFor('document.querySelector("dialog[open]") !== null', {
    label: 'the graph editor to reopen',
  })
  // The Name field carries the same .graph-text-input class as the expression, so
  // a class selector types into the label and leaves the default curve in place.
  await page.evaluate(`window.__setValue('dialog input[id^="graph-expression-"]', 'sin(x)')`)
  await page.evaluate('window.__clickText("Save changes")')
  await sleep(500)
  // A second open for the domain: the pan check moves the viewport outside the
  // starting window, so the curve needs a domain wider than the default one.
  await page.evaluate(`(() => {
    const button = Array.from(document.querySelectorAll('button')).find(
      (node) => node.getAttribute('aria-label') === 'Edit graph',
    )
    if (button) button.click()
  })()`)
  await page.waitFor('document.querySelector("dialog[open] .graph-editor-surface") !== null', {
    label: 'the graph editor for the domain',
  })
  await page.evaluate(`(() => {
    const section = document.querySelector('details[data-editor-section="Domain and range"]')
    if (section) section.open = true
    window.__setValue('input[aria-label="Domain from"]', '-50')
    window.__setValue('input[aria-label="to"]', '50')
  })()`)
  await page.evaluate('window.__clickText("Save changes")')
  await sleep(600)
}

async function readRange(page) {
  return page.evaluate(`
    (() => {
      const ticks = window.__g.xTicks()
      if (ticks.length < 2) return null
      return { xMin: ticks[0], xMax: ticks[ticks.length - 1], xSpan: ticks[ticks.length - 1] - ticks[0] }
    })()
  `)
}

async function readAspect(page) {
  return page.evaluate(`
    (() => {
      const x = window.__g.xTicks()
      const scales = window.__g.axisScales()
      if (x.length < 2 || !scales) return null
      return { xSpan: x[x.length - 1] - x[0], ratio: scales.ratio }
    })()
  `)
}

/**
 * Bring a mark into a clickable position before anything tries to press it.
 *
 * Two things can hide a mark that exists in the DOM:
 *
 * 1. The card's own graph view may not contain the mark's data point (the host
 *    zoomed into a subrange), so the label is drawn outside the plot and the
 *    card clips it. A user fits the graph to its curves to get back to the full
 *    picture; the helper presses the card's own Fit control for that.
 * 2. The board may have been panned so the card is off screen. A user pans the
 *    board back with the Hand tool; the helper does the same.
 *
 * The click that follows is unchanged.
 */
async function revealMark(page, selector) {
  const readBox = () =>
    page.evaluate(`(() => {
      const mark = document.querySelector(${selector})
      if (!mark) return null
      const box = mark.getBoundingClientRect()
      // Measure against the board column, not the window: the roster is docked
      // to the right of the canvas, so a mark inside \`innerWidth\` can still be
      // clipped by the board and impossible to press.
      const column = document.querySelector('.classroom-board-column')
      const area = (column ?? document.documentElement).getBoundingClientRect()
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: area.right,
        height: area.bottom,
        areaLeft: area.left,
      }
    })()`)
  const margin = 96
  const visible = (box) =>
    Boolean(box) &&
    box.left > box.areaLeft + margin &&
    box.right < box.width - margin &&
    box.top > margin &&
    box.bottom < box.height - margin
  // (1) If the mark is outside its own plot, fit the graph to its curves —
  // the same control a user presses when the mark is off the visible window.
  const clippedByPlot = await page.evaluate(`(() => {
    const mark = document.querySelector(${selector})
    const svg = mark?.ownerSVGElement
    if (!mark || !svg) return false
    const markBox = mark.getBoundingClientRect()
    const plotBox = svg.getBoundingClientRect()
    return (
      markBox.right < plotBox.left || markBox.left > plotBox.right ||
      markBox.bottom < plotBox.top || markBox.top > plotBox.bottom
    )
  })()`)
  if (clippedByPlot) {
    const fitted = await page.evaluate(`(() => {
      const card = document.querySelector(${selector})?.closest('.graph-card')
      const fit = card?.querySelector('button[aria-label="Fit graph to its curves"]')
      if (!fit || fit.disabled) return false
      fit.click()
      return true
    })()`)
    if (fitted) await sleep(420)
  }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const box = await readBox()
    if (!box) return false
    if (visible(box)) return true
    const dx =
      box.right > box.width - margin
        ? -Math.min(620, box.right - box.width + margin + 120)
        : box.left < box.areaLeft + margin
          ? Math.min(620, box.areaLeft + margin - box.left + 120)
          : 0
    const dy =
      box.bottom > box.height - margin
        ? -Math.min(420, box.bottom - box.height + margin + 80)
        : box.top < margin
          ? Math.min(420, margin - box.top + 80)
          : 0
    const empty = await page.evaluate(`(() => {
      // The drag has to start on the board canvas itself: a point over the
      // header, roster or toolbar is "free" of cards but pans nothing.
      const free = (x, y) => {
        const el = document.elementFromPoint(x, y)
        if (!el || el.closest('.graph-card')) return false
        return el.tagName === 'CANVAS' || Boolean(el.closest('[class*="excalidraw"]'))
      }
      for (const [fx, fy] of [[0.5, 0.75], [0.2, 0.8], [0.8, 0.8], [0.5, 0.3], [0.2, 0.25], [0.8, 0.25]]) {
        const x = innerWidth * fx, y = innerHeight * fy
        if (free(x, y)) return { x, y }
      }
      return null
    })()`)
    if (!empty) break
    await page.evaluate(`window.__clickTool('Hand (pan and orbit)')`)
    await page.drag(empty, { x: empty.x + dx, y: empty.y + dy }, 10)
    await sleep(260)
  }
  if (visible(await readBox())) return true
  // Fallback: the card's own drag handle nudges the card with the keyboard
  // (Shift+Arrow = 24 px a step), independent of any free canvas space.
  const nudged = await page.evaluate(`(() => {
    const mark = document.querySelector(${selector})
    const card = mark?.closest('.graph-card')
    const button = card?.querySelector('.graph-drag-handle')
    if (!button) return false
    button.focus()
    return document.activeElement === button
  })()`)
  if (!nudged) return false
  const box = await readBox()
  if (!box) return false
  const leftKey = box.right > box.width - margin ? 'ArrowLeft' : box.left < box.areaLeft + margin ? 'ArrowRight' : null
  const upKey = box.bottom > box.height - margin ? 'ArrowUp' : box.top < margin ? 'ArrowDown' : null
  if (leftKey) await nudge(page, '.graph-drag-handle:focus', leftKey, Math.min(60, Math.ceil((Math.abs(box.left - (box.width - margin)) + 60) / 24)))
  if (upKey) await nudge(page, '.graph-drag-handle:focus', upKey, Math.min(40, Math.ceil((Math.abs(box.top - (box.height - margin)) + 40) / 24)))
  return visible(await readBox())
}

/** Drag across the plot. Fractions are of the plot rectangle, not the card. */
async function dragPlot(page, from, to) {
  const start = await page.evaluate(`window.__g.at(${from.fx}, ${from.fy})`)
  const end = await page.evaluate(`window.__g.at(${to.fx}, ${to.fy})`)
  await page.drag(start, end, 8)
  await sleep(220)
}

/**
 * Wait for the coordinate read-out to exist.
 *
 * The pin is set inside the pointer handler and painted on the next React commit,
 * so a fixed sleep is a guess about how busy the page is — and CI is busier than a
 * laptop. Returns whether it appeared instead of throwing, because a missing
 * read-out is what the caller is asserting about.
 */
async function waitForPin(page) {
  return page
    .waitFor('document.querySelector(".graph-pin-readout") !== null', {
      label: 'the coordinate read-out',
      timeoutMs: 4_000,
    })
    .then(() => true)
    .catch(() => false)
}

/**
 * Put the one toolbar's pen on the card and wait for the plot to take it.
 *
 * The wait is not incidental. Clicking the tool only schedules a React update,
 * so the drawing layer is not live in the same evaluation — a helper that
 * checked immediately would silently skip the first tool and the check that
 * follows would pass while proving nothing.
 */
async function ensureAnnotating(page) {
  const present = await page.evaluate("Boolean(document.querySelector('.graph-annotation-svg.is-drawing'))")
  if (present) return true
  // M8.R2.1: the shared tool lives in Excalidraw's own toolbar; Pen is 'Draw'
  // there, and the selected card takes it.
  await page.evaluate(`window.__clickTool('Pen')`)
  return page
    .waitFor("document.querySelector('.graph-annotation-svg.is-drawing') !== null", {
      label: 'the graph takes the annotation tool',
      timeoutMs: 5_000,
    })
    .then(() => true)
    .catch(() => false)
}

async function exposedPlotPoint(page, { fx, fy }, toolLabel) {
  // The point is measured from the card that actually holds the drawing layer,
  // not from the first graph card in the document. `at()` reads the first
  // `[data-graph-id]`; on a board with more than one graph the selected card is
  // not necessarily that one, and the wait then compared a point in card A
  // against a layer in card B and could never be satisfied.
  //
  // The failure is also reported with the facts needed to explain it: what was
  // on top at each candidate, the layer's own box and the tool state. A bare
  // "timed out ... (last: false)" said nothing about which element swallowed
  // the pointer, which is what a hosted-runner failure needs to be diagnosed.
  try {
    return await page.waitFor(`(() => {
      const annotation = document.querySelector('.graph-annotation-svg.is-drawing')
      if (!annotation) return false
      const card = annotation.closest('[data-graph-id]') || document
      const svg = card.querySelector('.graph-canvas-svg')
      if (!svg) return false
      const box = svg.getBoundingClientRect()
      // Excalidraw floats its stroke/fill properties panel over the canvas's
      // top-left corner whenever a drawing tool is armed, so a single column of
      // samples can sit entirely under it. Search across the plot instead of
      // along one line: the point has to be exposed, not necessarily central.
      const xs = [0, 0.12, -0.12, 0.24, -0.24].map((dx) => Math.min(0.95, Math.max(0.05, ${fx} + dx)))
      const ys = [0, 0.06, -0.06, 0.12, -0.12].map((dy) => Math.min(0.95, Math.max(0.05, ${fy} + dy)))
      for (const ax of xs) {
        for (const ay of ys) {
          const point = {
            x: box.left + box.width * ax,
            y: box.top + box.height * ay,
          }
          if (document.elementFromPoint(point.x, point.y)?.closest('.graph-annotation-svg') === annotation) return point
        }
      }
      return false
    })()`, { label: `an exposed plot position for the ${toolLabel} tool` })
  } catch (error) {
    const facts = await page.evaluate(`(() => {
      const annotation = document.querySelector('.graph-annotation-svg.is-drawing')
      const card = annotation ? annotation.closest('[data-graph-id]') : null
      const svg = (card || document).querySelector('.graph-canvas-svg')
      const box = svg ? svg.getBoundingClientRect() : null
      const describe = (node) => node
        ? { tag: node.tagName.toLowerCase(), className: String(node.className && node.className.baseVal !== undefined ? node.className.baseVal : node.className || ''), id: node.id || '' }
        : null
      const samples = []
      if (box) {
        for (const dy of [0, 0.06, -0.06, 0.12, -0.12]) {
          const x = box.left + box.width * ${fx}
          const y = box.top + box.height * (${fy} + dy)
          samples.push({ x: Math.round(x), y: Math.round(y), top: describe(document.elementFromPoint(x, y)) })
        }
      }
      return {
        drawingLayers: document.querySelectorAll('.graph-annotation-svg.is-drawing').length,
        annotationLayers: document.querySelectorAll('.graph-annotation-svg').length,
        graphCards: document.querySelectorAll('[data-graph-id]').length,
        annotationBox: annotation ? annotation.getBoundingClientRect().toJSON() : null,
        cardBox: card ? card.getBoundingClientRect().toJSON() : null,
        svgBox: box ? box.toJSON() : null,
        pressedTool: document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') || null,
        viewport: { width: innerWidth, height: innerHeight },
        scroll: { x: scrollX, y: scrollY },
        samples,
      }
    })()`).catch((probeError) => ({ probeError: probeError.message }))
    throw new Error(`${error.message}. Hit-test facts: ${JSON.stringify(facts)}`)
  }
}

async function drawMark(page, toolLabel, from, to) {
  if (!(await ensureAnnotating(page))) return
  const selected = await page.evaluate(`window.__g.clickTool(${JSON.stringify(toolLabel)})`)
  if (!selected) return
  // aria-pressed lives on the app island buttons; the native toolbar's tool
  // buttons carry their selection on the checked radio input (M8.R2.1).
  await page.waitFor(
    `(() => {
      const app = document.querySelector('[data-active-tool]')
      const want = { 'Pen': 'pen', 'Line': 'line', 'Arrow': 'arrow', 'Rectangle': 'rectangle', 'Ellipse': 'ellipse', 'Text': 'text', 'Eraser': 'eraser', 'Hand (pan and orbit)': 'hand' }[${JSON.stringify(toolLabel)}]
      return app ? app.getAttribute('data-active-tool') === want : false
    })()`,
    {
      label: `the ${toolLabel} tool`,
    },
  )
  const before = await page.evaluate('window.__g.annotations().map((mark) => mark.id)')
  const start = await exposedPlotPoint(page, from, toolLabel)
  const end = await page.evaluate(`window.__g.at(${to.fx}, ${to.fy})`)
  try {
    await page.drag(start, end, 4)
    await page.waitFor(`window.__g.annotations().some((mark) =>
      mark.kind === ${JSON.stringify(toolLabel.toLowerCase())} && !${JSON.stringify(before)}.includes(mark.id))`, {
      label: `the confirmed ${toolLabel} mark`,
    })
  } catch (error) {
    const details = await page.evaluate(`({
      drawn: window.__g.annotations().map((mark) => mark.kind),
      notice: document.querySelector('.board-sync-notice')?.textContent,
      hit: document.elementFromPoint(${start.x}, ${start.y})?.getAttribute('class'),
    })`)
    throw new Error(`${error.message}. Browser state: ${JSON.stringify(details)}`)
  }
}

/**
 * Place a text label: pick the tool, click the plot, type, press Enter.
 *
 * Every step is checked. A helper that fired the click and hoped would leave the
 * check downstream reporting a missing kind with no clue which step was skipped.
 */
async function drawText(page, text, at) {
  if (!(await ensureAnnotating(page))) return false
  const selected = await page.evaluate('window.__g.clickTool("Text")')
  if (!selected) return false
  await page.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'text'`, { label: 'text label mode' })
  const point = await exposedPlotPoint(page, at, 'Text')
  await page.click(point.x, point.y)
  await page.waitFor("document.querySelector('.graph-annotation-text-input') !== null", {
    label: 'the label input',
  })
  const typed = await page.evaluate(
    `window.__setValue('.graph-annotation-text-input', ${JSON.stringify(text)})`,
  )
  if (!typed) return false
  await page.key('Enter')
  await page.waitFor(`window.__g.annotations().some((mark) => mark.kind === "text" &&
    mark.path === ${JSON.stringify(text)})`, { label: 'the confirmed annotation label' })
  return true
}

async function nudge(page, selector, key, times) {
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

/**
 * A participant turns on the board highlighter and drags over the graph.
 *
 * The stroke must reach the host as a *graph-anchored* stroke. If the card were
 * click-through the way a read-only card usually is, the stroke would be drawn
 * at the board overlay's z-index — under the graph — and nobody would see it.
 */
async function highlightOverGraph(page, hostPage) {
  const started = await page.evaluate(`
    (() => {
      const button = Array.from(document.querySelectorAll('button')).find((node) =>
        /highlight/i.test(node.getAttribute('aria-label') || '') ||
        /highlight/i.test(node.title || ''),
      )
      if (!button) return false
      button.click()
      return true
    })()
  `)
  if (!started) return { sent: false, visibleToHost: false, drawn: 0 }
  // Q6 removed the board-layer passthrough class; a participant's attachment2D
  // defaults to 'graph', so the highlighter arms the graph annotation layer.
  await page.waitFor('document.querySelector(".graph-annotation-svg.is-drawing") !== null', {
    label: 'graph highlighter mode',
  })

  const start = await page.evaluate('window.__g.at(0.35, 0.55)')
  const end = await page.evaluate('window.__g.at(0.6, 0.62)')
  await page.drag(start, end, 4)
  await page.waitFor('document.querySelector("[data-my-highlight]") !== null', { label: 'local graph highlight' })

  const drawn = await page.evaluate(
    "document.querySelectorAll('[data-my-highlight]').length",
  )
  return { sent: drawn > 0, visibleToHost: await waitForPeerHighlight(hostPage), drawn }
}

/**
 * The *host's* page is the one that renders `data-peer-highlight`, so the check
 * has to look there: the participant's own copy proves nothing about whether the
 * stroke crossed the wire.
 */
async function waitForPeerHighlight(hostPage) {
  const deadline = Date.now() + 8_000
  while (Date.now() < deadline) {
    const seen = await hostPage.evaluate(
      "document.querySelectorAll('[data-peer-highlight]').length",
    )
    if (seen > 0) return true
    await sleep(200)
  }
  return false
}

async function storedAnnotations(stack, token, roomId) {
  try {
    const lesson = await apiRequest(stack.apiUrl, 'GET', `/rooms/${roomId}/lesson`, { token })
    const annotations = Array.isArray(lesson?.graph_annotations) ? lesson.graph_annotations : []
    let maxCoordinate = 0
    let allPointsInside = annotations.length > 0
    for (const annotation of annotations) {
      for (const point of annotation.points ?? []) {
        for (const value of point) {
          maxCoordinate = Math.max(maxCoordinate, Math.abs(Number(value)))
          if (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1_000_000) {
            allPointsInside = false
          }
        }
      }
    }
    return {
      count: annotations.length,
      kinds: [...new Set(annotations.map((annotation) => annotation.kind))],
      maxCoordinate,
      allPointsInside,
    }
  } catch {
    return { count: 0, kinds: [], maxCoordinate: 0, allPointsInside: false }
  }
}
