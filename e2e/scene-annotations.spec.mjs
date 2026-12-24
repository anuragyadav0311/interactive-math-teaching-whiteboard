import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PageSession } from './lib/cdp.mjs'
import { TOOL_HELPERS, clickCardMenu, clickMarkHistory, closeToolSettings, openToolSettings, BOARD_READY } from './lib/pageHelpers.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'
import {createGraphSpec,createCurve} from '../frontend/src/graph/spec.ts'
import {isDeepStrictEqual} from 'node:util'

const card = '[data-graph3d-card]'
const layer = '.scene-annotation-layer'
const tools = '.scene-label-composer'
const toolbar = '.math-toolbar'
const screen = '[data-scene-annotation][data-coordinate-space="scene-screen"]'
const surface = '[data-scene-annotation][data-coordinate-space="scene-surface"]'
const element = (selector) => `document.querySelector(${JSON.stringify(selector)})`

async function button(page, label, scope = 'body') {
  if (scope === toolbar && ['Undo mark', 'Redo mark'].includes(label)) {
    return clickMarkHistory(page, label)
  }
  const match = `[...(${element(scope)}?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent.trim() === ${JSON.stringify(label)} || button.getAttribute('aria-label') === ${JSON.stringify(label)})`
  // Card actions live in the overflow menu, which exists only while open.
  if (scope === card && !(await page.evaluate(`Boolean(${match})`))) {
    await clickCardMenu(page, label)
    return
  }
  await page.waitFor(`(() => {
    const action = ${match}
    if (!action || action.disabled) return false
    action.click()
    return true
  })()`, { label })
}

/**
 * Pick a drawing tool the way a user does (M8.R2.1): the native Excalidraw
 * toolbar owns drawing tools now, and the mathematics island only owns the
 * accessories (laser, highlighter, graphs). Resolve through the shared
 * native-first helpers so a spec never encodes the vendor toolbar's DOM.
 */
async function pickTool(page, label) {
  await page.evaluate(TOOL_HELPERS)
  const clicked = await page.evaluate(`window.__clickTool(${JSON.stringify(label)})`)
  if (!clicked) throw new Error(`tool button not found: ${label}`)
}

async function field(page, selector, value) {
  await page.evaluate(`(() => {
    const input = ${element(selector)}
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
}

/**
 * Pick an object kind in the 3D editor's chooser (M8.U3 replaced the per-kind
 * "Add surface" buttons with one picker shown for an empty scene and behind
 * "+ Add another object" once the scene has something in it).
 */
async function chooseObjectKind(page, label, scope = '.graph-editor-dialog') {
  const match = `[...${element(scope)}.querySelectorAll('.editor-choice')].find((choice) =>
    (choice.querySelector('.editor-choice-name')?.textContent || '').trim() === ${JSON.stringify(label)})`
  await page.waitFor(`Boolean((${match}) && !(${match}).disabled)`, { label })
  await page.evaluate(`(${match}).click()`)
}

async function openRoom(stack, token, code) {
  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await page.navigate(`${stack.webUrl}/login`)
  await page.evaluate(`localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`)
  await page.navigate(`${stack.webUrl}/classroom/${code}`)
  await page.waitFor(BOARD_READY, { label: 'classroom ready' })
  return page
}

/**
 * Where the live 3D annotation layer is, in viewport pixels.
 *
 * `Graph3DCanvas` mounts the layer only while its WebGL scene is ready, so the
 * node is legitimately absent for a moment whenever that scene is rebuilt — and
 * a hosted runner sits in that window longer than a developer machine, which is
 * how this suite used to die on `null.getBoundingClientRect()` right after the
 * keyboard undo. Wait (bounded) for the geometry the gesture will hit, and name
 * what was on screen if it never arrives.
 */
async function layerBox(page, { timeoutMs = 15_000, label = 'the 3D annotation layer is laid out' } = {}) {
  const state = await page.evaluate(`(async () => {
    const read = () => {
      const node = ${element(layer)}
      const viewport = document.querySelector('.graph3d-viewport')
      const rect = node ? node.getBoundingClientRect() : null
      return {
        found: Boolean(node),
        box: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
        scene: viewport ? viewport.getAttribute('data-graph3d-status') : 'no viewport',
        canvases: document.querySelectorAll('.graph3d-canvas').length,
        placeholder: document.querySelector('.graph3d-placeholder')?.textContent ?? null,
      }
    }
    const laidOut = (state) => Boolean(state.box) && state.box.width > 0 && state.box.height > 0
    const deadline = performance.now() + ${timeoutMs}
    let state = read()
    while (!laidOut(state) && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      state = read()
    }
    return state
  })()`)
  if (!state.box || state.box.width <= 0 || state.box.height <= 0) {
    throw new Error(
      `Timed out waiting for ${label}: ` +
      `layer ${state.found ? 'present' : 'absent'}, box ${JSON.stringify(state.box)}, ` +
      `scene ${state.scene ?? 'unknown'}, canvases ${state.canvases}, ` +
      `placeholder ${JSON.stringify(state.placeholder)}`,
    )
  }
  return state.box
}

async function point(page, nx, ny) {
  const rect = await layerBox(page)
  return { x: rect.left + rect.width * nx, y: rect.top + rect.height * ny }
}

async function drag(page, nx, ny, ex, ey) {
  const start = await point(page, nx, ny)
  const end = await point(page, ex, ey)
  await page.drag(start, end, 7)
}

async function visibleStrokePoint(page, selector) {
  return page.waitFor(`(() => {
    const visible = ${element(selector + ' path')}
    const svg = visible?.ownerSVGElement
    if (!svg) return false
    const rect = svg.getBoundingClientRect()
    const view = svg.viewBox.baseVal
    for (const fraction of [0.5, 0.7, 0.3, 0.9]) {
      const point = visible.getPointAtLength(visible.getTotalLength() * fraction)
      const x = rect.left + point.x * rect.width / view.width
      const y = rect.top + point.y * rect.height / view.height
      if (document.elementFromPoint(x, y)?.closest(${JSON.stringify(layer)}) === svg) return { x, y }
    }
    return false
  })()`, { label: 'an exposed point on the annotation stroke' })
}

/**
 * The primary toolbar is the only place a tool is chosen (M8.U4): the per-card
 * strip keeps mark history and editing, not tools. Since M8.Q4 the attachment
 * choice lives in the Tool settings inspector, opened from the toolbar while a
 * graph is selected, so the tool has to be picked first — that is the workflow
 * a user actually performs.
 */
const PRIMARY = {
  Pen: 'Pen',
  Rectangle: 'Rectangle',
  Ellipse: 'Ellipse',
  Line: 'Line',
  Arrow: 'Arrow',
  Eraser: 'Eraser',
  Highlighter: 'Highlighter',
  Laser: 'Laser pointer',
  Text: 'Text',
  Select: '2D Board',
  Navigate: 'Hand (pan and orbit)',
}

const inspectorDock = '.workspace-inspector'
const attachmentLabels = new Set(['Draw over graph', 'Draw on board', 'Attach to surface'])

async function clickAttachment(page, attachment) {
  await openToolSettings(page)
  await button(page, attachment, inspectorDock)
  await closeToolSettings(page)
}

async function mode(page, attachment, tool) {
  const name = tool ?? attachment
  await pickTool(page, PRIMARY[name] ?? name)
  const drawing = name !== 'Select' && name !== 'Navigate'
  // Only the attachment choice needs a second control after the tool pick:
  // the read-only viewer's Highlighter is the math-rail toggle itself, and
  // pressing it twice would switch the tool back off.
  if (drawing && attachmentLabels.has(attachment)) await clickAttachment(page, attachment)
  if (drawing) await page.waitFor(`${element(layer)}?.classList.contains('is-active')`, { label: 'the annotation tool owns the plot' })
}

async function drawLabel(page, text, nx, ny) {
  await pickTool(page, 'Text')
  const anchor = await point(page, nx, ny)
  await page.click(anchor.x, anchor.y)
  await page.waitFor(`Boolean(${element('[aria-label="3D annotation text"]')})`, { label: '3D label input' })
  await field(page, '[aria-label="3D annotation text"]', text)
  await button(page, 'Add label', tools)
}

const path = (selector) => `${element(selector + ' path')}?.getAttribute('d')`

/**
 * Where a committed mark is on the writer's own board, in viewport pixels.
 *
 * A writer never renders its own mark optimistically: `handleAddGraphAnnotation`
 * sends a socket operation and the node exists only once the server echoes it
 * back, so a participant can show the mark first — a hosted runner spends long
 * enough in that window that this suite aborted on `null.getBoundingClientRect()`
 * right after the keyboard undo. Wait (bounded) for the node the evidence is read
 * from, and name what was on screen if it never arrives.
 */
async function markBox(page, selector, { timeoutMs = 15_000, label = 'the committed mark is laid out' } = {}) {
  const state = await page.evaluate(`(async () => {
    const read = () => {
      const node = ${element(selector)}
      const layerNode = ${element(layer)}
      const viewport = document.querySelector('.graph3d-viewport')
      const cardNode = ${element(card)}
      const rect = node ? node.getBoundingClientRect() : null
      return {
        found: Boolean(node),
        box: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
        layer: Boolean(layerNode),
        marks: layerNode ? layerNode.querySelectorAll('[data-scene-annotation]').length : 0,
        card: cardNode ? cardNode.dataset.graph3dStatus ?? 'unknown' : 'no card',
        scene: viewport ? viewport.getAttribute('data-graph3d-status') : 'no viewport',
      }
    }
    const laidOut = (state) => Boolean(state.box) && state.box.width > 0 && state.box.height > 0
    const deadline = performance.now() + ${timeoutMs}
    let state = read()
    while (!laidOut(state) && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      state = read()
    }
    return state
  })()`)
  if (!state.box || state.box.width <= 0 || state.box.height <= 0) {
    throw new Error(
      `Timed out waiting for ${label} (${selector}): ` +
      `mark ${state.found ? 'present' : 'absent'}, box ${JSON.stringify(state.box)}, ` +
      `layer ${state.layer ? 'present' : 'absent'}, marks on layer ${state.marks}, ` +
      `card ${state.card}, scene ${state.scene ?? 'unknown'}`,
    )
  }
  return state.box
}

/**
 * A committed mark's data attribute on a page, once that page has the node.
 *
 * Same window as `markBox`: the inspector and the editors are driven from the
 * mark's own id, so reading it straight off the writer's DOM is a null deref
 * whenever the writer's echo has not landed yet.
 */
async function markAttribute(page, selector, attribute, label) {
  return page.waitFor(`(() => {
    const node = ${element(selector)}
    return node ? node.dataset[${JSON.stringify(attribute)}] ?? null : null
  })()`, { label })
}

async function paintEvidence(page, report, selector, filename) {
  await page.send('Page.bringToFront')
  const bounds = await markBox(page, selector, { label: 'the writer paints its own committed view mark' })
  // Match the actual painted colour; the saved neutral now resolves via CSS.
  const ink = await page.evaluate(`(() => {
    const path = ${element(selector + ' path')}
    return path && getComputedStyle(path).stroke
  })()`)
  const target = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(String(ink))
  if (!target) throw new Error('The 3D pen stroke has no computable solid colour: ' + ink)
  const [, r, g, b] = target.map(Number)
  const rgb = { r, g, b }
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  if (process.env.M8_ANNOTATION_EVIDENCE) writeFileSync(join(process.env.M8_ANNOTATION_EVIDENCE, filename), Buffer.from(data, 'base64'))
  const inkPixels = await page.evaluate(`(async () => {
    const source = new Image()
    source.src = 'data:image/png;base64,' + ${JSON.stringify(data)}
    await source.decode()
    const canvas = document.createElement('canvas')
    canvas.width = source.width
    canvas.height = source.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(source, 0, 0)
    const bounds = ${JSON.stringify(bounds)}
    const scale = source.width / innerWidth
    const pixels = ctx.getImageData(
      Math.floor((bounds.left - 4) * scale), Math.floor((bounds.top - 4) * scale),
      Math.ceil((bounds.width + 8) * scale), Math.ceil((bounds.height + 8) * scale),
    ).data
    const ink = ${JSON.stringify(rgb)}
    const near = (value, channel) => Math.abs(value - channel) <= 40
    let inkCount = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (near(pixels[i], ink.r) && near(pixels[i + 1], ink.g) && near(pixels[i + 2], ink.b)) inkCount++
    }
    return inkCount
  })()`)
  report.check('a durable screen-space stroke paints visible pixels over 3D', inkPixels > 10, `${inkPixels} ink pixels at ${ink}`)
}

/**
 * M8.P1.2 follow-up: a view-space pen stroke must land under the pointer at
 * board zooms other than 100 %. View marks store layer fractions, so a
 * conversion that used board pixels would drift by exactly the zoom factor.
 */
async function checkPenAtBoardZoom(host, report, stack, room) {
  const zoomOf = `(() => {
    const node = document.querySelector(${JSON.stringify(card)})
    return node ? node.getBoundingClientRect().width / node.offsetWidth : null
  })()`

  const setZoom = async (target) => {
    for (let index = 0; index < 30; index += 1) {
      const now = await host.evaluate(zoomOf)
      if (now === null) throw new Error('the 3D card left the DOM while changing board zoom')
      if (Math.abs(Math.log(target / now)) < 0.03) return now
      const control = target > now ? '.zoom-in-button' : '.zoom-out-button'
      await host.evaluate(`document.querySelector(${JSON.stringify(control)})?.closest('button')?.click()`)
      await sleep(90)
    }
    throw new Error(`board zoom stuck at ${await host.evaluate(zoomOf)} instead of ${target}`)
  }

  const saveNow = async () => {
    // The mark may have autosaved while geometry was sampled. Both paths
    // must reach a confirmed save before the lesson payload is checked.
    await host.evaluate(`document.querySelector('.lesson-save-now:not(:disabled)')?.click()`)
    await host.waitFor(
      `document.querySelector('.lesson-save-label')?.textContent?.trim() === 'Saved'`,
      { label: 'a confirmed save while measuring board zoom', timeoutMs: 15_000 },
    )
  }

  const savedMark = async (id, shouldExist) => host.waitFor(`fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
  }).then(async (response) => {
    if (!response.ok) return false
    const mark = (await response.json()).graph_annotations.find((item) => item.id === ${JSON.stringify(id)})
    return ${shouldExist ? 'mark ?? false' : '!mark'}
  })`, { label: `the ${shouldExist ? 'saved' : 'removed'} 3D mark is reflected in the lesson` })

  const move = await host.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(card)})
    const handle = node?.querySelector('.graph-drag-handle')
    const board = document.querySelector('.classroom-board-column')
    if (!node || !handle || !board) return null
    const box = node.getBoundingClientRect()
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
  if (!move) throw new Error('the 3D card has no header to centre it by')
  await host.drag(move.from, move.to, 6)
  await sleep(200)

  for (const zoom of [0.5, 2]) {
    const achieved = await setZoom(zoom)
    const label = `${Math.round(achieved * 100)} % board zoom`
    await mode(host, 'Draw over graph', 'Pen')
    await sleep(250)
    const layerBoxNow = await layerBox(host)
    const start = { x: Math.round(layerBoxNow.left + layerBoxNow.width * 0.42), y: Math.round(layerBoxNow.top + layerBoxNow.height * 0.4) }
    const end = { x: Math.round(layerBoxNow.left + layerBoxNow.width * 0.56), y: Math.round(layerBoxNow.top + layerBoxNow.height * 0.54) }
    const exposed = await host.evaluate(`(() => {
      const node = ${element(layer)}
      return Boolean(node &&
        document.elementFromPoint(${start.x}, ${start.y})?.closest(${JSON.stringify(layer)}) === node &&
        document.elementFromPoint(${end.x}, ${end.y})?.closest(${JSON.stringify(layer)}) === node)
    })()`)
    if (!exposed) throw new Error(`the 3D layer is not exposed at ${label}`)

    const before = await host.evaluate(`Array.from(document.querySelectorAll('[data-coordinate-space="scene-screen"]'))
      .map((node) => node.getAttribute('data-scene-annotation'))`)
    await host.drag(start, end, 7)
    const ids = await host.waitFor(`(() => {
      const seen = Array.from(document.querySelectorAll('[data-coordinate-space="scene-screen"]'))
        .map((node) => node.getAttribute('data-scene-annotation'))
      return seen.length > ${before.length} ? seen : false
    })()`, { label: `a committed 3D view mark at ${label}` })
    const id = ids.find((markId) => !before.includes(markId))
    await saveNow()
    const record = await savedMark(id, true)
    const drawn = await host.evaluate(`(() => {
      const node = document.querySelector('[data-scene-annotation="${id}"]')
      const paths = node ? Array.from(node.querySelectorAll('path')).filter((path) => path.getAttribute('stroke') !== 'none') : []
      const path = paths[paths.length - 1] || node?.querySelector('path')
      const layerBounds = path?.closest(${JSON.stringify(layer)})?.getBoundingClientRect()
      if (!path || !layerBounds) return null
      const ctm = path.getScreenCTM()
      const total = path.getTotalLength()
      const at = (length) => {
        const point = path.getPointAtLength(length)
        const out = new DOMPoint(point.x, point.y).matrixTransform(ctm)
        return { x: out.x, y: out.y }
      }
      return { start: at(0), end: at(total), left: layerBounds.left, top: layerBounds.top }
    })()`)
    // A header reflow can translate the whole board between the drag and the
    // server echo. Compare the pointer and the painted SVG in the layer's frame.
    const measured = drawn ? { x: drawn.left - layerBoxNow.left, y: drawn.top - layerBoxNow.top } : null
    const painted = drawn && measured
      ? Math.max(Math.hypot(drawn.start.x - start.x - measured.x, drawn.start.y - start.y - measured.y),
        Math.hypot(drawn.end.x - end.x - measured.x, drawn.end.y - end.y - measured.y))
      : Number.POSITIVE_INFINITY

    const points = (record?.points || []).map((point) => (Array.isArray(point)
      ? { x: point[0], y: point[1] }
      : point))
    const first = points[0] || {}
    const last = points[points.length - 1] || {}
    const pointer = {
      start: { x: (start.x - layerBoxNow.left) / layerBoxNow.width, y: (start.y - layerBoxNow.top) / layerBoxNow.height },
      end: { x: (end.x - layerBoxNow.left) / layerBoxNow.width, y: (end.y - layerBoxNow.top) / layerBoxNow.height },
    }
    const fractionError = Math.max(
      Math.hypot((first.x ?? 0) - pointer.start.x, (first.y ?? 0) - pointer.start.y),
      Math.hypot((last.x ?? 0) - pointer.end.x, (last.y ?? 0) - pointer.end.y),
    )

    report.check(
      `3D pen ink drawn at ${label} lands under the pointer`,
      painted <= 3,
      `${painted.toFixed(2)} px from the pointer at ${JSON.stringify(start)} → ${JSON.stringify(end)}; layer translation ${JSON.stringify(measured)}`,
    )
    report.check(
      `the 3D mark stored at ${label} keeps the pointer's view fractions`,
      Boolean(record) && record.coordinateSpace === 'scene-screen' && fractionError <= 0.005,
      `stored (${(first.x ?? 0).toFixed(4)}, ${(first.y ?? 0).toFixed(4)}) → ` +
        `(${(last.x ?? 0).toFixed(4)}, ${(last.y ?? 0).toFixed(4)}) vs pointer ` +
        `(${pointer.start.x.toFixed(4)}, ${pointer.start.y.toFixed(4)}) → ` +
        `(${pointer.end.x.toFixed(4)}, ${pointer.end.y.toFixed(4)}); space ${record?.coordinateSpace}`,
    )

    await button(host, 'Undo mark', toolbar)
    await host.waitFor(`!${element(`[data-scene-annotation="${id}"]`)}`, { label: `the 3D mark is undone at ${label}` })
    await saveNow()
    await savedMark(id, false)
    report.check(
      `undo at ${label} clears the layer and the stored lesson`,
      true,
      `mark ${id} gone from the lesson`,
    )
  }

  await setZoom(1)
}


/** R12: drawing during a private/local animated preset must use the last
 * painted annotation view, never the renderer's unpainted next tween pose.
 * The real hosted failure lost pointer capture in the gap between the two.
 * Keep the original viewer scenario below and exercise this timing repeatedly
 * with trusted CDP input on a fresh scene, including permission and view-key
 * boundaries. No fake marks or arbitrary wait for the animation to finish. */
async function checkPresetGestureRace(host, viewer, report, room, stack, teacherToken) {
  await host.send('Page.bringToFront')
  await button(host, 'Add graph')
  await host.waitFor('Boolean(document.querySelector(".add-graph-dialog[open]"))', { label: 'race fixture graph picker' })
  await host.evaluate(`[...document.querySelectorAll('.add-graph-option')].find(n=>n.textContent.includes('3D scene')).click()`)
  await chooseObjectKind(host, 'Surface')
  await button(host, 'Add to board')
  await host.waitFor(`Boolean(${element(layer)})`, { label: 'race fixture teacher layer' })
  await viewer.waitFor(`Boolean(${element(layer)})`, { label: 'race fixture viewer layer' })
  const id = await host.evaluate(`${element(card)}.dataset.graph3dCard`)
  const renderedPose = "JSON.parse(document.querySelector('.graph3d-canvas').dataset.cameraPose)"
  const cameraTuple = c => [c.position,c.target,c.up,c.projection,c.fov]
  const renderedTuple = `JSON.stringify((c=>[c.position,c.target,c.up,c.projection,c.fov])(${renderedPose}))`
  const viewKey = `${element(layer)}.dataset.cameraFrame`
  const poseKey = `(() => {
    const c = ${renderedPose}, k = ${viewKey}
    return [c.projection,...[...c.position,...c.target,...c.up,c.fov].map(v=>v.toFixed(4)),k.split(',').at(-1)].join(',')
  })()`
  const trace = new Map([[host, []], [viewer, []]])
  const incoming = new Map([[host, []], [viewer, []]])
  const subscriptions = []
  for (const page of [host, viewer]) {
    await page.send('Network.enable')
    subscriptions.push(page.connection.on(message => {
      if (message.sessionId !== page.sessionId || !['Network.webSocketFrameSent','Network.webSocketFrameReceived'].includes(message.method)) return
      let event
      const sent = message.method === 'Network.webSocketFrameSent'
      try { event = JSON.parse(message.params.response.payloadData) } catch { return }
      if (event.roomId !== room.room_code) return
      if (['HIGHLIGHT_STROKE_ADD', 'GRAPH_CAMERA_PUSH', 'GRAPH_ANNOTATION_ADDED','GRAPH_ANNOTATION_COMMAND'].includes(event.type)) {
        // Keep only the synthetic stroke/camera and operation identity; no
        // socket authority lease, token, or raw event log is needed.
        const {stroke,camera,remember,annotation,annotationId,action}=event.payload
        const collection=sent?trace:incoming
        collection.get(page).push({ type:event.type, payload:{stroke,camera,remember,annotation,annotationId,action} })
      }
    }))
    await page.evaluate(`(() => {
      window.__presetGestures = []
      const observe = event => {
        if (!event.target.closest?.('.scene-annotation-layer')) return
        window.__presetGestures.push({ type: event.type, trusted: event.isTrusted,
          key: document.querySelector('.scene-annotation-layer')?.dataset.cameraFrame,
          pose: document.querySelector('.graph3d-canvas')?.dataset.cameraPose,
          at: performance.now() })
      }
      for (const type of ['pointerdown', 'pointerup', 'lostpointercapture']) document.addEventListener(type, observe, true)
    })()`)
  }
  const frames = (page) => trace.get(page)
  const setMotion = (page, value) => page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  })
  async function projection(page, value) {
    if (!(await page.evaluate(`${element(card)}.dataset.graph3dProjection === ${JSON.stringify(value)}`))) {
      await clickCardMenu(page, 'View properties')
      await button(page, 'Switch to ' + value, '.workspace-object-properties')
    }
    await page.waitFor(`${renderedPose}.projection === ${JSON.stringify(value)} && ${poseKey} === ${viewKey}`,
      { label: 'actual painted ' + value + ' annotation frame' })
  }
  async function settled(page, name) {
    await button(page, name[0].toUpperCase()+name.slice(1)+' view', card)
    await page.waitFor(`${element(card)}.dataset.graph3dView === ${JSON.stringify(name)} && ${poseKey} === ${viewKey}`,
      { label: 'settled ' + name + ' scene camera and annotation frame' })
    // The card's named-view label is the committed pose; require that the actual
    // canvas also has that axis before starting another preset.
    await page.waitFor(`(() => {
      const c = ${renderedPose}, v = c.position.map((p,i)=>p-c.target[i])
      const a = ${JSON.stringify(({top:[0,0,1],front:[0,-1,0],side:[1,0,0]})[name])}
      return v.reduce((n,x,i)=>n+x*a[i],0)/Math.hypot(...v)>.999 && ${poseKey} === ${viewKey}
    })()`, { label: 'painted named-axis pose' })
  }
  async function rapid(page, name, { hold = false, start = [.64,.66], end = [.81,.75], ticks = 1 } = {}) {
    const rect = await layerBox(page)
    const from = { x: rect.left+rect.width*start[0], y: rect.top+rect.height*start[1] }
    const to = { x: rect.left+rect.width*end[0], y: rect.top+rect.height*end[1] }
    const startedAt = await page.evaluate(`(async () => {
      window.__presetGestures = []
      const startedAt=performance.now()
      document.querySelector('[data-graph3d-card] button[aria-label="${name} view"]').click()
      // Deliberately exercise early and late animation ticks, rather than
      // always waiting for the named pose to settle before a trusted gesture.
      for(let i=0;i<${ticks};i++)await new Promise(resolve=>requestAnimationFrame(resolve))
      return startedAt
    })()`)
    if (hold) {
      await page.send('Input.dispatchMouseEvent', { type:'mousePressed', ...from, button:'left', clickCount:1 })
      await page.send('Input.dispatchMouseEvent', { type:'mouseMoved', ...to, button:'left', buttons:1 })
      return { from, to, startedAt }
    }
    await page.drag(from,to,7)
    return {startedAt}
  }
  async function finishReceipt(page, offset, type) {
    const deadline = Date.now() + 10000
    while (!frames(page).slice(offset).some(f=>f.type===type) && Date.now()<deadline) await sleep(25)
    const sent = frames(page).slice(offset).filter(f=>f.type===type)
    if (sent.length!==1) {
      const events = await page.evaluate('window.__presetGestures')
      throw new Error(`expected one actual ${type} receipt; got ${sent.length}; ${JSON.stringify(events)}`)
    }
    const events = await page.evaluate('window.__presetGestures')
    const down = events.find(e=>e.type==='pointerdown'), up = events.find(e=>e.type==='pointerup')
    const lost = events.find(e=>e.type==='lostpointercapture')
    if (!down?.trusted || !up?.trusted || down.key!==up.key || (lost && lost.at<up.at)) {
      throw new Error('legitimate preset-interrupt gesture was not stable: '+JSON.stringify(events))
    }
    await page.waitFor(`${viewKey} === ${JSON.stringify(down.key)} && ${poseKey} === ${viewKey}`,
      { label:'settled actual canvas and annotation view are the gesture frame' })
    return { payload:sent[0].payload, key:down.key, downAt:down.at }
  }
  try {
    await setMotion(host,'no-preference')
    await setMotion(viewer,'no-preference')
    await settled(host,'top')
    await projection(host,'orthographic')
    const hostPose = await host.evaluate(renderedTuple)
    await viewer.waitFor(`${renderedTuple}===${JSON.stringify(hostPose)}`, { label:'fixture following exact teacher camera' })
    await viewer.send('Page.bringToFront')
    await button(viewer, 'Following class · Explore privately', card)
    await button(viewer, 'Marks', card)
    await mode(viewer,'Highlighter')
    for (const [kind, initial, target, motion, ticks] of [
      ['perspective','side','Front','no-preference',1],
      ['perspective','top','Side','no-preference',5],
      ['orthographic','side','Front','no-preference',12],
      ['orthographic','side','Front','reduce',0],
    ]) {
      await setMotion(viewer,motion)
      await viewer.waitFor(`matchMedia('(prefers-reduced-motion: reduce)').matches === ${motion==='reduce'}`,{label:'actual browser motion preference'})
      await projection(viewer,kind)
      await settled(viewer,initial)
      const start=frames(viewer).length
      const {startedAt}=await rapid(viewer,target,{ticks})
      const {payload,key,downAt}=await finishReceipt(viewer,start,'HIGHLIGHT_STROKE_ADD')
      const stroke=payload.stroke
      const selector='[data-view-highlight="'+stroke.id+'"]'
      const pathLength=await viewer.waitFor(`${element(selector)}?.getTotalLength() > 10 && ${element(selector)}.getTotalLength()`, { label:'new actual private highlight geometry' })
      const privateEvents=frames(viewer).slice(start)
      const echoedDeadline=Date.now()+10000
      while(!incoming.get(host).some(f=>f.type==='HIGHLIGHT_STROKE_ADD'&&f.payload.stroke?.id===stroke.id)&&Date.now()<echoedDeadline)await sleep(25)
      const echoed=incoming.get(host).some(f=>f.type==='HIGHLIGHT_STROKE_ADD'&&f.payload.stroke?.id===stroke.id)
      report.check('private '+kind+' '+motion+' '+initial+'→'+target+' gesture remains visible without publishing a camera or durable mark',
        stroke.graphId===id && stroke.viewKey===key && pathLength>10 && echoed &&
        !privateEvents.some(f=>['GRAPH_CAMERA_PUSH','GRAPH_ANNOTATION_ADDED','GRAPH_ANNOTATION_COMMAND'].includes(f.type)) &&
        !(await host.evaluate(`Boolean(${element(selector)})`)) &&
        await host.evaluate(renderedTuple)===hostPose,
        JSON.stringify({projection:kind,ticks,pressAfterMs:Math.round(downAt-startedAt),viewKey:key,actualPathLength:pathLength,wire:privateEvents.map(f=>f.type)}))
    }

    // A genuinely new view *after* pointerdown must still retire a held mark.
    await setMotion(viewer,'reduce')
    await settled(viewer,'side')
    const cancelledAt=frames(viewer).length
    const held=await rapid(viewer,'Front',{hold:true})
    const original=await viewer.evaluate('window.__presetGestures.find(e=>e.type==="pointerdown")?.key')
    await button(viewer,'Top view',card)
    await viewer.waitFor(`${viewKey}!==${JSON.stringify(original)}`,{label:'a genuinely later camera change is painted'})
    // Pointer capture loss is dispatched on the next native pointer event.
    await viewer.send('Input.dispatchMouseEvent',{type:'mouseMoved',...held.to,button:'left',buttons:1})
    await viewer.waitFor(`window.__presetGestures.some(e=>e.type==='lostpointercapture')`,
      {label:'a genuinely later camera change releases the stale gesture'})
    await viewer.send('Input.dispatchMouseEvent',{type:'mouseReleased',...held.to,button:'left',clickCount:1})
    await viewer.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    report.check('a genuine subsequent camera change still cancels the held private highlight',
      Boolean(original)&&!frames(viewer).slice(cancelledAt).some(f=>['HIGHLIGHT_STROKE_ADD','GRAPH_ANNOTATION_ADDED','GRAPH_ANNOTATION_COMMAND','GRAPH_CAMERA_PUSH'].includes(f.type)))
    const lesson=()=>apiRequest(stack.apiUrl,'GET',`/rooms/${room.id}/lesson`,{token:teacherToken})
    const beforeTeacher=await lesson()
    report.check('private preset highlights and cancelled gestures leave no durable annotation for the scene',
      !beforeTeacher.graph_annotations.some(mark=>mark.graphId===id))

    await button(viewer,'Private view · Follow class',card)
    await viewer.waitFor(`${renderedTuple}===${JSON.stringify(hostPose)}`, {label:'returning to class restores the canonical camera'})
    await setMotion(viewer,'no-preference')
    await host.send('Page.bringToFront')
    await mode(host,'Attach to surface','Pen')
    const hostStart=frames(host).length
    await rapid(host,'Side',{start:[.48,.58],end:[.56,.62]})
    const {payload,key}=await finishReceipt(host,hostStart,'GRAPH_ANNOTATION_COMMAND')
    const mark=payload.annotation
    const markSelector='[data-scene-annotation="'+mark.id+'"][data-coordinate-space="scene-surface"]'
    await host.waitFor(`${element(markSelector+' path')}?.getTotalLength()>10`,{label:'teacher authoritative painted mark'})
    await viewer.waitFor(`${element(markSelector+' path')}?.getTotalLength()>10`,{label:'follower authoritative painted mark'})
    const exactPose=await host.evaluate(renderedTuple)
    await viewer.waitFor(`${renderedTuple}===${JSON.stringify(exactPose)}`,{label:'follower settled to the teacher gesture frame'})
    const confirmed=()=>frames(host).slice(hostStart).some(f=>f.type==='GRAPH_CAMERA_PUSH'&&f.payload.remember===true&&JSON.stringify(cameraTuple(f.payload.camera))===exactPose)
    const echoedMark=()=>incoming.get(viewer).filter(f=>f.type==='GRAPH_ANNOTATION_ADDED'&&f.payload.annotation?.id===mark.id)
    const authorityDeadline=Date.now()+10000
    while((!confirmed()||echoedMark().length!==1)&&Date.now()<authorityDeadline)await sleep(25)
    report.check('a teacher interrupted preset publishes one authoritative surface mark and the exact settled follower camera',
      mark.graphId===id && mark.coordinateSpace==='scene-surface' && !!mark.surfaceId && payload.action==='create' && (await host.evaluate(viewKey))===key &&
      confirmed() && echoedMark().length===1 &&
      JSON.stringify(echoedMark()[0].payload.annotation.points)===JSON.stringify(mark.points))
    const savedDeadline=Date.now()+20000
    let persisted
    do {
      persisted=(await lesson()).graph_annotations.find(entry=>entry.id===mark.id)
      if(!persisted) await sleep(100)
    }while(!persisted&&Date.now()<savedDeadline)
    report.check('only the teacher surface mark is durable and has the exact attachment coordinates',
      persisted?.graphId===id&&persisted.coordinateSpace==='scene-surface'&&persisted.surfaceId===mark.surfaceId&&
      JSON.stringify(persisted.points)===JSON.stringify(mark.points)&&
      (await lesson()).graph_annotations.filter(entry=>entry.graphId===id).length===1)

    // R13: a name is ordinary authorized graph content, not a camera or
    // annotation command. Keep this small real-browser smoke in hosted CI as
    // well as the deeper standalone title/PDF/permission workflow.
    const priorScene=(await lesson()).graphs.find(g=>g.id===id)
    const titleButton=card+' button.graph3d-name'
    const nameInput=card+' input[aria-label="3D graph name"]'
    const labelPoint=await host.waitFor(`(() => {
      const n=${element(titleButton)},r=n?.getBoundingClientRect()
      if(!r?.width||!r.height)return false
      const x=r.left+r.width/2,y=r.top+r.height/2
      return n.contains(document.elementFromPoint(x,y))?{x,y}:false
    })()`,{label:'the existing 3D graph name is actually clickable'})
    const forbidden=await viewer.evaluate(`!Boolean(${element(titleButton)})`)
    await host.click(labelPoint.x,labelPoint.y)
    await host.waitFor(`Boolean(${element(nameInput)}) && document.activeElement===${element(nameInput)}`,{label:'clicking the name focuses its real inline editor'})
    // Use Chromium's real text insertion, not a synthetic input/change pair:
    // React tracks controlled text values and the old helper is for sliders.
    await host.evaluate(`${element(nameInput)}.select()`)
    await host.send('Input.insertText',{text:'Surface experiment'})
    await host.waitFor(`${element(nameInput)}.value==='Surface experiment'`,{label:'actual trusted title input value'})
    // A real text-input Enter emits CR text; generic shortcut keyDown
    // without text does not run Chromium's default form submission.
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:0}
    await host.send('Input.dispatchKeyEvent',{...enter,type:'keyDown',text:'\r',unmodifiedText:'\r'})
    await host.send('Input.dispatchKeyEvent',{...enter,type:'keyUp'})
    await viewer.waitFor(`${element(card+' .graph3d-name')}?.textContent.trim()==='Surface experiment'`,{label:'authorized name synchronizes to read-only follower'}).catch(async error=>{
      const hostState=await host.evaluate(`({title:${element(titleButton)}?.textContent,input:${element(nameInput)}?.value,active:document.activeElement?.getAttribute('aria-label')})`)
      const guestState=await viewer.evaluate(`${element(card+' .graph3d-name')}?.textContent`)
      throw new Error(error.message+'; actual title state '+JSON.stringify({hostState,guestState}))
    })
    const titleDeadline=Date.now()+20000
    let named
    do{
      named=(await lesson()).graphs.find(g=>g.id===id)
      if(named?.title!=='Surface experiment')await sleep(100)
    }while(named?.title!=='Surface experiment'&&Date.now()<titleDeadline)
    report.check('host-only title edit syncs durably without changing the graph or its surface attachment',
      forbidden&&named?.title==='Surface experiment'&&named.meta.revision===priorScene.meta.revision+1&&
      JSON.stringify(named.definition)===JSON.stringify(priorScene.definition)&&JSON.stringify(named.placement)===JSON.stringify(priorScene.placement)&&
      (await lesson()).graph_annotations.some(entry=>entry.id===mark.id&&entry.surfaceId===mark.surfaceId&&JSON.stringify(entry.points)===JSON.stringify(mark.points)))
  } finally {
    for(const off of subscriptions)off()
    await host.send('Network.disable')
    await viewer.send('Network.disable')
    await setMotion(host,'no-preference')
    await setMotion(viewer,'no-preference')
  }
}

export async function runSceneAnnotationSuite({ stack, report, teacherToken, studentToken, studentId }) {
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', { token: teacherToken, body: { name: '3D annotation acceptance' } })
  const invite = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, { token: teacherToken, body: {} })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: studentToken, body: { token: invite.token } })
  await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/members/${studentId}/admit`, { token: teacherToken, body: {} })
  await apiRequest(stack.apiUrl,'PATCH',`/rooms/${room.id}/members/${studentId}/permissions`,{token:teacherToken,body:{can_highlight:true}})
  let host = await openRoom(stack, teacherToken, room.room_code)
  let viewer
  try {
    // Creation starts at the type picker (M8.U3): one entry point, and the kind
    // is chosen before the editor opens, so the scene is valid from the first
    // frame. This is the toolbar entry, not the editor's own "Add graph" submit.
    await button(host, 'Add graph')
    // The picker chooses the kind; the 3D editor opens on an empty scene. The
    // option carries its hint text, so it is matched by containment.
    await host.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', {
      label: 'the graph type picker',
    })
    await host.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('.add-graph-option'))
        .find((node) => (node.textContent || '').includes('3D scene'))
      if (b) b.click()
    })()`)
    await chooseObjectKind(host, 'Surface')
    await button(host, '+ Add a parameter')
    // The expression field is named by a <label for>, not an aria-label (M8.U3);
    // the card's other text input (its label) shares the same class.
    await host.evaluate(`(() => {
      const group = Array.from(document.querySelectorAll('[data-graph3d-object] .graph-curve-main')).find(
        (node) => (node.querySelector('label')?.textContent || '').startsWith('Expression for'))
      const input = group?.querySelector('input')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'a*x^2 + 0.1*y^2')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await button(host, 'Add to board')
    await host.waitFor(`${element(card)}?.dataset.graph3dStatus === 'ready'`, { label: 'interactive geometry' })
    const id = await host.evaluate(`${element(card)}.dataset.graph3dCard`)
    viewer = await openRoom(stack, studentToken, room.room_code)
    await viewer.waitFor(`${element(card)}?.dataset.graph3dStatus === 'ready'`, { label: 'second WebGL scene' })

    await button(host, 'Marks', card)
    await mode(host, 'Draw over graph', 'Rectangle')
    await host.evaluate(`${element(layer)}.focus()`)
    await host.key('Enter')
    await host.key('ArrowRight')
    await host.key('ArrowDown')
    await host.key('Enter')
    const rectangle = screen + '[data-kind="rectangle"]'
    await viewer.waitFor(path(rectangle), { label: 'the keyboard-created rectangle is synchronized' })
    await button(host, 'Undo mark', toolbar)
    await viewer.waitFor(`!${element(rectangle)}`, { label: 'keyboard rectangle undone' })
    report.check('keyboard drawing creates and undoes a real 3D view shape', true)
    await checkPenAtBoardZoom(host, report, stack, room)
    // New marks take the one shared ink from the toolbar (M8.U4 removed the
    // per-card colour picker), so the evidence below matches the mark's own
    // colour instead of a hard-coded red.
    await pickTool(host, 'Pen')
    await drag(host, 0.17, 0.57, 0.33, 0.71)
    await viewer.waitFor(path(screen), { label: 'the participant sees an authoritative view mark' })
    await paintEvidence(host, report, screen, 'm8-c3-2-view-mark.png')
    report.check('confirmed 3D screen marks synchronize to a second browser', true)

    // A rapid projection toggle must be composed with the named view target,
    // not the currently interpolated pose. Observe only this synthetic graph's
    // canonical camera and annotation receipts; never log auth or raw frames.
    const cameraFrames = []
    const surfaceReceipts = []
    const offCamera = viewer.connection.on(message => {
      if (message.sessionId !== viewer.sessionId || message.method !== 'Network.webSocketFrameReceived') return
      let event
      try { event = JSON.parse(message.params.response.payloadData) } catch { return }
      if (event.roomId !== room.room_code) return
      if (event.type === 'GRAPH_CAMERA_CHANGED' && event.payload.graphId === id &&
        Number.isInteger(event.payload.presentationRevision)) {
        cameraFrames.push(event.payload.camera)
      }
      const mark = event.payload?.annotation
      if (event.type === 'GRAPH_ANNOTATION_ADDED' && mark?.graphId === id && mark.coordinateSpace === 'scene-surface') {
        surfaceReceipts.push(mark.id)
      }
    })
    const cameraValue = pose => JSON.stringify([pose.position, pose.target, pose.up, pose.projection, pose.fov])
    const axisByView = { top: [0, 0, 1], front: [0, -1, 0], side: [1, 0, 0], isometric: [1, -1, 1] }
    async function verifyProjection(view, projection, frameStart, label, evidence = {}) {
      const pose = await host.waitFor(`(() => {
        const pose = JSON.parse(document.querySelector('.graph3d-canvas')?.dataset.cameraPose || 'null')
        return pose?.projection === ${JSON.stringify(projection)} && pose
      })()`, { label: 'actual rendered ' + projection + ' camera' })
      const vector = pose.position.map((value, axis) => value - pose.target[axis])
      const axis = axisByView[view]
      const cosine = vector.reduce((sum, value, idx) => sum + value * axis[idx], 0) /
        (Math.hypot(...vector) * Math.hypot(...axis))
      const named = await host.evaluate(`${element(card)}?.dataset.graph3dView`)
      const expected = cameraValue(pose)
      const deadline = Date.now() + 8000
      while (!cameraFrames.slice(frameStart).some(value => cameraValue(value) === expected) && Date.now() < deadline) await sleep(40)
      const confirmed = cameraFrames.slice(frameStart).some(value => cameraValue(value) === expected)
      await viewer.waitFor(`(() => {
        const actual = JSON.parse(document.querySelector('.graph3d-canvas')?.dataset.cameraPose || 'null')
        return actual && JSON.stringify([actual.position,actual.target,actual.up,actual.projection,actual.fov]) === ${JSON.stringify(expected)}
      })()`, { label: 'follower draws the exact requested camera' })
      report.check(label, cosine > .999 && named === view && confirmed,
        JSON.stringify({ ...evidence, pose, view: named, cameraAxisCosine: cosine, canonicalReceipt: confirmed }))
    }
    async function rapidSwitch(view, projection, reduced = false) {
      if (!(await host.evaluate(`Boolean(document.querySelector('button[aria-label="Switch to ${projection}"]'))`))) {
        await clickCardMenu(host, 'View properties')
      }
      const selector = 'button[aria-label="Switch to ' + projection + '"]'
      await host.waitFor(`Boolean(${element(selector)})`, { label: 'projection control' })
      const frameStart = cameraFrames.length
      // Both real controls run in the same browser task: no animation frame
      // can complete between the commands, on either a fast or a slow runner.
      const rapid = await host.evaluate(`(() => {
        const canvas = document.querySelector('.graph3d-canvas')
        const start = performance.now(), before = canvas.dataset.cameraPose
        document.querySelector('[data-graph3d-card] button[aria-label="${view[0].toUpperCase() + view.slice(1)} view"]').click()
        ${element(selector)}.click()
        return { elapsed: performance.now() - start, before, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches }
      })()`)
      await verifyProjection(view, projection, frameStart,
        (reduced ? 'reduced-motion' : 'rapid') + ' ' + view + ' then ' + projection + ' keeps the chosen axis and canonical follower pose',
        { rapid })
      if (rapid.reduced !== reduced) throw new Error('the requested motion preference was not applied')
    }
    try {
      await viewer.send('Network.enable')
      await host.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      await viewer.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      // Keep the actual hosted sequence as well as the deterministic rapid pair.
      const started = cameraFrames.length
      await button(host, 'Top view', card)
      await clickCardMenu(host, 'View properties')
      await button(host, 'Switch to orthographic', '.workspace-object-properties')
      await verifyProjection('top', 'orthographic', started, 'Top view followed by projection retains the actual classroom pose')
      await rapidSwitch('front', 'perspective')
      await host.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
      await viewer.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
      await rapidSwitch('side', 'orthographic', true)
      await host.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      await viewer.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      await rapidSwitch('isometric', 'perspective')
      await rapidSwitch('top', 'orthographic')
      await mode(host, 'Attach to surface', 'Pen')
      // The original real gesture stays unchanged and must receive the exact
      // authoritative surface mark, not a preview or a view-space substitute.
      await drag(host, 0.48, 0.58, 0.56, 0.62)
      await viewer.waitFor(path(surface), { label: 'authoritative surface pen stroke' })
      const markId = await markAttribute(host, surface + '[data-kind="pen"]', 'sceneAnnotation', 'the host receives the committed surface stroke')
      const peerId = await markAttribute(viewer, surface + '[data-kind="pen"]', 'sceneAnnotation', 'the follower receives the committed surface stroke')
      report.check('the rapid camera commands preserve authoritative surface ink',
        markId === peerId && surfaceReceipts.filter(value => value === markId).length === 1,
        JSON.stringify({ sameMark: markId === peerId, authoritativeReceipts: surfaceReceipts.length }))
    } finally {
      offCamera()
      await viewer.send('Network.disable')
    }
    const screenBefore = await host.evaluate(path(screen))
    const surfaceBefore = await host.evaluate(path(surface))
    await mode(host, 'Navigate')
    await host.drag(await point(host, 0.49, 0.59), await point(host, 0.57, 0.7), 5)
    await host.waitFor(`${path(surface)} && ${path(surface)} !== ${JSON.stringify(surfaceBefore)}`, { label: 'reprojected anchored stroke after orbit' })
    if (process.env.M8_ANNOTATION_EVIDENCE) {
      const { data } = await host.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(process.env.M8_ANNOTATION_EVIDENCE, 'm8-c3-2-surface-orbit.png'), Buffer.from(data, 'base64'))
    }
    report.check('orbit reprojects surface ink while the screen stroke stays fixed', await host.evaluate(path(screen)) === screenBefore)
    const beforeParameter = await host.evaluate(path(surface))
    // M8.P2: the 3D parameter slider lives in the inspector's Math category,
    // opened from the card's overflow menu.
    await button(host, 'Math tools', card)
    await host.waitFor(`document.querySelector('[aria-label="Parameter a"]') !== null`, {
      label: 'the 3D parameter slider in the inspector',
    })
    await field(host, '[aria-label="Parameter a"]', '2')
    await host.evaluate(`${element('[aria-label="Parameter a"]')}.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'ArrowRight' }))`)
    await host.waitFor(`${path(surface)} && ${path(surface)} !== ${JSON.stringify(beforeParameter)}`, { label: 'surface stroke follows the parameter' })
    report.check('valid parameter changes move the attached stroke', true)
    // Dismiss the inspector again: the gestures below start at the canvas edge.
    await host.key('Escape')
    await host.waitFor(`document.querySelector('[aria-label="Parameter a"]') === null`, {
      label: 'the 3D inspector dismissed after the parameter change',
    })

    await button(host, 'Top view', card)
    await mode(host, 'Attach to surface', 'Pen')
    const original = await host.evaluate(`document.querySelectorAll(${JSON.stringify(surface)}).length`)
    await drag(host, 0.02, 0.9, 0.07, 0.93)
    report.check('a surface gesture in empty space invents no geometry', await host.evaluate(`document.querySelectorAll(${JSON.stringify(surface)}).length`) === original)
    await drawLabel(host, 'Attached label', 0.56, 0.59)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Attached label'`, { label: 'the attached text is synchronized' })

    await mode(host, 'Draw over graph', 'Select')
    const markId = await markAttribute(host, surface + '[data-kind="text"]', 'sceneAnnotation',
      "the writer's own attached label is committed")
    await button(host, 'Marks', card)
    await host.waitFor(`Boolean(${element('[data-mark-id="' + markId + '"]')})`, { label: 'the 3D sidebar contains the attached label' })
    await host.evaluate(`${element('[data-mark-id="' + markId + '"]')}.click()`)
    await field(host, '[aria-label="Edit 3D annotation text"]', 'Revised label')
    await button(host, 'Apply', '.workspace-mark-editor')
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`, { label: 'a confirmed text edit' })
    // The history buttons enable from the writer's own copy of the mark, so the
    // click below must not race the writer's echo (it silently does nothing on a
    // disabled button).
    await host.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`, { label: "the writer's own text edit is committed" })
    await button(host, 'Undo mark', toolbar)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Attached label'`, { label: 'confirmed 3D undo' })
    await host.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Attached label'`, { label: "the writer's own undo is committed" })
    await button(host, 'Redo mark', toolbar)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`, { label: 'confirmed 3D redo' })
    report.check('3D label editing, undo and redo converge in both browsers', true)

    // Selection in 3D is the inspector list, by design: the layer's own comment
    // reads "Select is the orbit tool in 3D; marks are picked from the inspector
    // list", so picking a mark must highlight it and open its editor — never move
    // it, and never disturb the other browser.
    const screenId = await markAttribute(host, screen, 'sceneAnnotation',
      "the writer's own view mark is committed")
    const screenPathBefore = await viewer.evaluate(path(screen))
    await mode(host, 'Draw over graph', 'Select')
    await host.waitFor(`Boolean(${element('[data-mark-id="' + screenId + '"]')})`, { label: 'the 3D sidebar contains the view mark' })
    await host.evaluate(`${element('[data-mark-id="' + screenId + '"]')}.click()`)
    await host.waitFor(`${element(screen)}?.dataset.selected !== undefined`,
      { label: 'the inspector marks the stroke as selected' })
    await host.waitFor(`${element('[aria-label="Edit 3D annotation width"]')} !== null`,
      { label: 'the selected mark opens its editor' })
    await host.drag(await point(host, 0.5, 0.5), await point(host, 0.6, 0.58), 5)
    report.check('selecting a screen mark opens it and leaves the geometry alone',
      await viewer.evaluate(`${JSON.stringify(screenPathBefore)} === ${path(screen)}`))

    await mode(host, 'Attach to surface', 'Eraser')
    const attachedPen = surface + '[data-kind="pen"]'
    const attachedId = await markAttribute(host, attachedPen, 'sceneAnnotation',
      "the writer's own attached stroke is committed")
    const attachedOriginal = await host.evaluate(path(attachedPen))
    const erase = await visibleStrokePoint(host, attachedPen)
    await host.click(erase.x, erase.y)
    await viewer.waitFor(`!${element(attachedPen)}`, { label: 'peer receives whole-stroke erasure' })
    await host.waitFor(`!${element(attachedPen)}`, { label: "the writer's own erasure is committed" })
    await button(host, 'Undo mark', toolbar)
    // Compare the authoritative mark's identity and anchor, not the peer's
    // rendered `d` string: the two browsers' cameras can disagree for a frame,
    // which made this wait flake (held only while both cameras were identical).
    // Geometry equivalence stays covered on the host itself, one line down.
    const restored = `(() => {
      const mark = ${element(attachedPen)}
      if (!mark) return null
      return mark.dataset.sceneAnnotation + '|' + mark.dataset.coordinateSpace
    })()`
    await viewer.waitFor(`${restored} === ${JSON.stringify(`${attachedId}|scene-surface`)}`,
      { label: 'peer receives the restored attachment mark' })
    await host.waitFor(`!!${element(attachedPen)}`,
      { label: "the writer's own undo restores the attached stroke" })
    report.check('the surface eraser and undo preserve attachment geometry',
      await host.evaluate(`${path(attachedPen)} === ${JSON.stringify(attachedOriginal)}`))

    // Explicitly opt out first: a participant now follows the class camera by default.
    await button(viewer,'Following class · Explore privately',card)
    await button(viewer,'Front view',card)
    await button(viewer, 'Marks', card)
    // A read-only viewer cannot attach ink to the surface, so the attachment
    // control is not offered; the highlight stays in view space, which is its
    // only mode.
    await mode(viewer, 'Highlighter')
    // Read-only viewers keep the highlight and the laser. Pointer mode hides
    // Excalidraw's chrome, so no durable pen control exists anywhere in their
    // document — the check proves the pen is unreachable, not merely painted
    // over, and that the permitted highlight control is the live one.
    report.check('a read-only participant can highlight but has no durable pen',
      await viewer.evaluate(`(() => {
        const pens = [...document.querySelectorAll('[aria-label="Pen"]')]
        const exposed = pens.filter((node) => node.getClientRects().length > 0 && !node.disabled)
        const highlight = document.querySelector('.math-toolbar [aria-label="Highlighter"]')
        return exposed.length === 0 && highlight?.getAttribute('aria-pressed') === 'true'
      })()`))
    await drag(viewer, 0.64, 0.66, 0.81, 0.75)
    const temporaryHighlight = `${element('[data-view-highlight]')}?.getTotalLength() > 10`
    await viewer.waitFor(temporaryHighlight, { label: 'rendered session highlight geometry' })
    report.check('view-space highlights do not appear at another camera angle',
      !await host.evaluate(temporaryHighlight))
    await clickCardMenu(host, 'View properties')
    await button(host, 'Sync view with everyone', '.workspace-object-properties')
    await button(viewer,'Private view · Follow class',card)
    await viewer.waitFor(`${element(card)}?.dataset.graph3dView === 'top' &&
      ${element(card)}?.dataset.graph3dProjection === 'orthographic'`, { label: 'a shared camera aligns participant annotations' })
    // Recorded before the gesture: the trail is transient, so a poll started
    // after the drag can find it already expired on a loaded machine, and the
    // whole suite aborted on that wait twice.
    await viewer.evaluate(`(() => {
      const see = () => {
        const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
        if ((line?.getAttribute('d') || '').length > 10) window.__laserSeen = true
      }
      window.__laserSeen = false
      window.__laserObserver?.disconnect?.()
      window.__laserObserver = new MutationObserver(see)
      window.__laserObserver.observe(document.body, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['d'],
      })
    })()`)
    await host.evaluate(`(() => {
      window.__remoteLaserSeen = false
      window.__remoteLaserObserver?.disconnect?.()
      window.__remoteLaserObserver = new MutationObserver(() => {
        const line = document.querySelector('.board-laser-overlay [data-remote-laser]')
        if (line?.getTotalLength() > 10) window.__remoteLaserSeen = true
      })
      window.__remoteLaserObserver.observe(document.body, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['d'],
      })
    })()`)
    await button(viewer, 'Laser pointer', toolbar)
    await drag(viewer, 0.63, 0.69, 0.82, 0.81)
    // The sender paints its own trail in the one view-space overlay; the peer
    // receives the normalised pointer through the socket and draws it in the
    // scene. Both are transient and neither is stored.
    await viewer.waitFor('window.__laserSeen === true', { label: 'the laser trail over the 3D viewport' })
    await host.waitFor('window.__remoteLaserSeen === true', { label: 'the same camera receives the rendered live laser' })
    await viewer.waitFor(`(() => {
      const line = document.querySelector('.board-laser-overlay [data-laser-trail]')
      return !line || (line.getAttribute('d') || '').length === 0
    })()`, { label: 'the laser expires' })
    report.check('the participant’s highlight and laser are visible transient geometry', true)

    const permission = (allowed) => apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${studentId}/permissions`, {
      token: teacherToken, body: { can_write: allowed },
    })
    await permission(true)
    await pickTool(viewer, 'Pen')
    // The grant reaches the participant on their own socket, which trails the
    // PATCH by a few hundred milliseconds: until it lands the scene layer is
    // read-only and a durable stroke never starts, so the pen has to be armed
    // and the layer live before the touch begins.
    await viewer.waitFor(`document.querySelector('[data-active-tool]')?.getAttribute('data-active-tool') === 'pen'`,
      { label: 'the pen stays armed after the grant' })
    const grip = await viewer.waitFor(`(() => {
      const node = document.querySelector('${card} .graph-drag-handle')
      if (!node || node.disabled) return false
      const rect = node.getBoundingClientRect()
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
      return document.elementFromPoint(x, y)?.closest('.graph-drag-handle') === node ? { x, y } : false
    })()`, { label: 'the granted writer can select the 3D card handle' })
    await viewer.click(grip.x, grip.y)
    await viewer.waitFor(`${element(card)}?.classList.contains('is-selected')`, { label: 'the 3D graph is selected for attachment settings' })
    await clickAttachment(viewer, 'Draw over graph')
    await viewer.waitFor(`${element(layer)}?.classList.contains('is-active')`,
      { label: 'the participant can draw on the 3D plot' })
    // Touch emulation flips `(pointer: coarse)`, which re-lays the classroom out
    // asynchronously: the scene layer moved +63 px down and shrank 58 px when the
    // media query landed, because the card's own controls grow from 26 px to 44 px.
    // Measuring the gesture first and emulating afterwards therefore delivers it
    // into a layout it was not measured in, and under load into one whose layer has
    // not been laid out yet. Emulate, wait for the coarse layout and the live
    // layer, then measure; keep emulation on until the stroke exists, because the
    // up-handler and its render still run after the touch sequence returns.
    await viewer.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    await viewer.waitFor(`matchMedia('(pointer: coarse)').matches`,
      { label: 'the touch layout is applied' })
    await viewer.waitFor(`(() => {
      const node = ${element(layer)}
      return Boolean(node) && node.classList.contains('is-active') &&
        node.getBoundingClientRect().height > 0
    })()`, { label: 'the layer is live in the touch layout' })
    // A live layer can still be between its coarse-pointer layout and the
    // viewport resize observer. The view key includes the viewport aspect,
    // so a resize during a gesture correctly cancels it. Wait for both layout
    // and SVG geometry to settle before measuring the trusted touch drag.
    await viewer.evaluate(`(async () => {
      let previous = '', stable = 0
      const deadline = performance.now() + 5000
      while (performance.now() < deadline) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const node = ${element(layer)}
        if (!node?.classList.contains('is-active')) { stable = 0; continue }
        const rect = node.getBoundingClientRect()
        const key = JSON.stringify([rect.x, rect.y, rect.width, rect.height, node.getAttribute('viewBox')])
        stable = key === previous ? stable + 1 : 0
        if (stable >= 5) return true
        previous = key
      }
      throw new Error('The touch annotation viewport did not settle')
    })()`)
    const touchFrom = await point(viewer, 0.55, 0.75)
    const touchTo = await point(viewer, 0.68, 0.84)
    await viewer.evaluate(`(() => {
      window.__sceneTouch = []
      const node = ${element(layer)}
      const record = (event) => window.__sceneTouch.push({
        type: event.type,
        pointerType: event.pointerType,
        onLayer: Boolean(event.target instanceof Element && event.target.closest('.scene-annotation-layer')),
        trusted: event.isTrusted, x: event.clientX, y: event.clientY,
        viewBox: node.getAttribute('viewBox'),
      })
      for (const type of ['pointerdown', 'pointermove', 'pointerup']) node.addEventListener(type, record, true)
      return true
    })()`)
    await viewer.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchFrom] })
    for (let step = 1; step <= 5; step += 1) {
      await viewer.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
        x: touchFrom.x + (touchTo.x - touchFrom.x) * step / 5,
        y: touchFrom.y + (touchTo.y - touchFrom.y) * step / 5,
      }] })
    }
    await viewer.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    // A dropped gesture and a lost mutation are different defects; the hosted runs
    // only ever showed one opaque timeout, so name the delivered events first.
    await viewer.waitFor(`(() => {
      const seen = window.__sceneTouch || []
      return seen.some((event) => event.type === 'pointerdown' && event.pointerType === 'touch' && event.onLayer) &&
        seen.some((event) => event.type === 'pointerup' && event.pointerType === 'touch')
    })()`, { label: 'the touch reaches the 3D layer as real touch pointer events' })
    await viewer.waitFor(`document.querySelectorAll(${JSON.stringify(screen)}).length === 2`,
      { label: 'the participant’s own stroke exists before emulation drops' }).catch(async (error) => {
      const evidence = await viewer.evaluate(`JSON.stringify({ events: window.__sceneTouch,
        tool: document.querySelector('[data-active-tool]')?.dataset.activeTool,
        marks: [...document.querySelectorAll('[data-scene-annotation]')].map((node) => node.dataset.coordinateSpace) })`)
      throw new Error(`${error.message}; ${evidence}`)
    })
    await viewer.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 })
    // Creation and publication are separate claims. A host-side count on its own
    // cannot tell a dropped touch gesture from a lost graph mutation; the hosted
    // runs reported both as one opaque timeout. Assert the drawing browser's own
    // durable mark first, then the second browser's copy.
    await viewer.waitFor(`document.querySelectorAll(${JSON.stringify(screen)}).length === 2`,
      { label: 'the participant’s touch stroke is durable' })
    await host.waitFor(`document.querySelectorAll(${JSON.stringify(screen)}).length === 2`, { label: 'participant mark acknowledged' })
    report.check('a write-enabled participant can draw a durable mark with touch', true)
    const from = await point(viewer, 0.58, 0.7)
    const to = await point(viewer, 0.65, 0.72)
    await viewer.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 })
    await viewer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to, button: 'left', buttons: 1 })
    await permission(false)
    // Revocation arrives on the participant's own socket. Since M8.Q4 the
    // shared toolbar keeps its selection for a pointer-mode participant (the
    // native board parks on hand/laser behind it), while the durable drawing
    // surface ends: the card goes read-only and the scene annotation layer
    // disarms. The layer still opens for transient laser/highlight geometry, so
    // what must end is the durable surface: no pen, shape, text or eraser may
    // stay armed, and the stroke still under the pointer must not persist
    // (asserted below).
    await viewer.waitFor(`(() => {
      const cardNode = document.querySelector(${JSON.stringify(card)})
      const layerNode = document.querySelector(${JSON.stringify(layer)})
      return cardNode?.classList.contains('is-readonly') === true &&
        !layerNode?.classList.contains('is-active')
    })()`, { label: 'write revocation arrives mid-gesture' })
    await viewer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', buttons: 0, clickCount: 1 })

    const readLesson = () => apiRequest(stack.apiUrl, 'GET', `/rooms/${room.id}/lesson`, { token: teacherToken })
    await host.waitFor(`fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
    }).then(async (response) => {
      if (!response.ok) return false
      const annotations = (await response.json()).graph_annotations
      return annotations.some((mark) => mark.text === 'Revised label') &&
        annotations.filter((mark) => mark.coordinateSpace === 'scene-screen').length >= 2
    })`,
    { label: 'the authoritative lesson has saved scene annotations', timeoutMs: 20_000 })
    const saved = await readLesson()
    report.check('write revocation prevents a durable mark and transient marks stay out of storage',
      saved.graph_annotations.filter((mark) => mark.graphId === id && mark.coordinateSpace === 'scene-screen').length === 2 &&
      saved.graph_annotations.every((mark) => !['laser', 'highlight'].includes(mark.kind)) &&
      await viewer.evaluate(`document.querySelectorAll(${JSON.stringify(screen)}).length === 2`),
      `${saved.graph_annotations.length} durable marks in the API`)

    await viewer.close()
    viewer = undefined
    await host.close()
    host = undefined
    await stack.restartBackend()
    viewer = await openRoom(stack, studentToken, room.room_code)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`,
      { label: 'a new participant context restores a durable mark after backend restart' })
    report.check('3D scene annotations restore from storage after a backend restart', true)
    host = await openRoom(stack, teacherToken, room.room_code)
    await host.waitFor(path(screen), { label: 'host restored screen marks' })
    await button(host, 'Edit 3D graph', card)
    await button(host, '+ Add another object', '.graph-editor-dialog')
    await chooseObjectKind(host, 'Surface')
    await button(host, 'More actions for Surface 1', '.graph-editor-dialog')
    // S5 moved removal into the object row's modal-aware menu. Require its
    // real pointer hit target before deleting the annotated surface.
    const removeSurface = 'dialog[open] .menu-popover [aria-label="Remove Surface 1"]'
    await host.waitFor(`(() => {
      const action = ${element(removeSurface)}
      if (!action || action.disabled) return false
      const rect = action.getBoundingClientRect()
      return action.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
    })()`, { label: 'the annotated surface removal menu action is reachable' })
    const removePoint = await host.evaluate(`(() => {
      const rect = ${element(removeSurface)}.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })()`)
    await host.click(removePoint.x, removePoint.y)
    await host.waitFor(`document.querySelectorAll('dialog[open] [data-graph3d-object]').length === 1`,
      { label: 'the annotated surface was removed from the draft' })
    await button(host, 'Save changes', '.graph-editor-dialog')
    await viewer.waitFor(`!${element(surface)} && Boolean(${element(screen)})`,
      { label: 'removed surface marks disappear while screen marks survive' })
    report.check('object deletion removes only that surface’s attached marks', true)
    await button(host, 'Delete 3D graph', card)
    await viewer.waitFor(`!${element(card)}`, { label: 'participant sees the scene deletion' })
    await host.waitFor(`fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
    }).then(async (response) => response.ok && !(await response.json()).graph_annotations.some((mark) => mark.graphId === ${JSON.stringify(id)}))`,
    { label: 'stored marks are removed with their scene', timeoutMs: 20_000 })
    report.check('deleting the scene removes its saved 3D annotations', true)
    await checkPresetGestureRace(host, viewer, report, room, stack, teacherToken)
  } finally {
    await viewer?.close()
    await host?.close()
  }
  await check2DPreviewRetraction({stack,report,teacherToken,studentToken,studentId})
}

/** Real 2D counterpart to the R12 interrupted-preview receipt: the shared
 * canonical Fit is already revision 1. Zoom followed by Fit emits a different
 * ephemeral view and a real same-revision authoritative retraction. Both
 * browsers must redraw the exact original plot, not remain on the preview. */
export async function check2DPreviewRetraction({stack,report,teacherToken,studentToken,studentId}){
  const request=(method,path,token,body)=>apiRequest(stack.apiUrl,method,path,{token,body})
  const room=await request('POST','/rooms',teacherToken,{name:'Canonical 2D view receipt',subject:'Mathematics'})
  const invite=await request('POST','/rooms/'+room.id+'/invitations',teacherToken,{})
  await request('POST','/rooms/join',studentToken,{token:invite.token})
  await request('POST','/rooms/'+room.id+'/members/'+studentId+'/admit',teacherToken,{})
  const spec=createGraphSpec({curves:[createCurve(0,'x^2-3')],placement:{x:100,y:80,width:600,height:420,zIndex:10},view:{rangeMode:'auto'}})
  const lessonPath='/rooms/'+room.id+'/lesson'
  await request('PUT',lessonPath,teacherToken,{schema_version:3,base_revision:0,elements:[],equations:[],graphs:[spec],graph_annotations:[]})
  let host,viewer
  const off=[]
  const received=[],sent=[]
  const graph='[data-graph-id]',svg='.graph-canvas-svg'
  const geometry=`JSON.stringify((svg=>({ticks:[...svg.querySelectorAll('text')].map(t=>[t.textContent,t.getAttribute('x'),t.getAttribute('y')]),paths:[...svg.querySelectorAll('path')].slice(0,5).map(t=>t.getAttribute('d'))}))(document.querySelector('.graph-canvas-svg')))`
  async function poll(fn,ms=10000){
    const until=Date.now()+ms
    do{const result=fn();if(result)return result;await sleep(25)}while(Date.now()<until)
    throw new Error('missing real graph presentation receipt')
  }
  try{
    host=await openRoom(stack,teacherToken,room.room_code)
    viewer=await openRoom(stack,studentToken,room.room_code)
    for(const page of [host,viewer]){
      await page.waitFor(`Boolean(${element(svg)})`,{label:'2D graph actual mounted plot'})
      await page.send('Network.enable')
      off.push(page.connection.on(message=>{
        if(message.sessionId!==page.sessionId||!['Network.webSocketFrameSent','Network.webSocketFrameReceived'].includes(message.method))return
        let f;try{f=JSON.parse(message.params.response.payloadData)}catch{return}
        if(f.roomId!==room.room_code)return
        const item={type:f.type,payload:f.payload?.graphId===spec.id?f.payload:undefined}
        if(page===host&&message.method==='Network.webSocketFrameSent')sent.push(item)
        if(page===viewer&&message.method==='Network.webSocketFrameReceived')received.push(item)
      }))
    }
    const privateFit=await viewer.evaluate(`!document.querySelector('[data-graph-id] button[aria-label="Fit graph to its curves"]:not([disabled])')`)
    await host.send('Page.bringToFront')
    await button(host,'Fit graph to its curves',graph)
    const initial=await poll(()=>received.findLast(f=>f.type==='GRAPH_VIEW_CHANGED'&&f.payload?.presentationRevision>=1))
    const rev=initial.payload.presentationRevision
    await host.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    const initialHost=await host.evaluate(geometry)
    await viewer.waitFor(`${geometry} === ${JSON.stringify(initialHost)}`,{label:'guest draws canonical fitted 2D graph'})
    // Wait for the initial legitimate Fit's durable presentation before
    // comparing the later no-op; an asynchronous first save is not a phantom
    // write from the interrupted preview.
    const savedUntil=Date.now()+20000
    let before
    do{
      before=await request('GET',lessonPath,teacherToken)
      if(before.graphs.find(g=>g.id===spec.id)?.presentationRevision===rev)break
      await sleep(100)
    }while(Date.now()<savedUntil)
    if(before.graphs.find(g=>g.id===spec.id)?.presentationRevision!==rev)throw new Error('initial canonical Fit did not reach the disposable lesson')
    const at=sent.length,start=received.length
    await host.evaluate(`(() => {
      const card=document.querySelector('[data-graph-id]')
      card.querySelector('button[aria-label="Zoom in"]').click()
      card.querySelector('button[aria-label="Fit graph to its curves"]').click()
    })()`)
    const settled=await poll(()=>received.slice(start).find(f=>f.type==='GRAPH_VIEW_CHANGED'&&f.payload))
    const preview=received.slice(start).find(f=>f.type==='GRAPH_VIEW_PREVIEW'&&f.payload)
    await host.waitFor(`${geometry}===${JSON.stringify(initialHost)}`,{label:'teacher actual ticks and curve return to the fitted view'})
    await viewer.waitFor(`${geometry}===${JSON.stringify(initialHost)}`,{label:'follower returns to exact fitted ticks and curve after authoritative same-revision retraction'})
    const final=await request('GET',lessonPath,teacherToken)
    const relevant=sent.slice(at)
    report.check('a read-only 2D follower retracts a different real preview on the exact same canonical revision without a durable graph mutation',
      privateFit&&preview?.payload.presentationBase===rev&&JSON.stringify(preview.payload.view)!==JSON.stringify(initial.payload.view)&&
      settled.payload.presentationRevision===rev&&isDeepStrictEqual(settled.payload.view,initial.payload.view)&&
      relevant.filter(f=>f.type==='GRAPH_VIEW_PUSH').length===2&&
      !relevant.some(f=>['GRAPH_UPDATED','GRAPH_ANNOTATION_COMMAND','GRAPH_ANNOTATION_ADDED'].includes(f.type))&&
      isDeepStrictEqual(final.graphs,before.graphs)&&isDeepStrictEqual(final.graph_annotations,before.graph_annotations),
      JSON.stringify({presentationRevision:rev,previewBase:preview?.payload.presentationBase,events:relevant.filter(f=>f.type.startsWith('GRAPH_')).map(f=>f.type),drawn:true}))
  } finally {
    for(const unsubscribe of off)unsubscribe()
    if(host)await host.close()
    if(viewer)await viewer.close()
  }
}
