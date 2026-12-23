/** Real input and screenshot-based remote laser acceptance in both engines. */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, REPO_ROOT } from './lib/stack.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH = join(FRONTEND_DIR, '.pw-browsers')
const { chromium, webkit } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const evidence = process.env.S3_EVIDENCE_DIR || join(REPO_ROOT, 'docs/evidence/m8-s3')
const stack = new Stack()

async function account(name) {
  return apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name, email: `${name.toLowerCase()}@example.com`, password: 'Passw0rd!23' },
  })
}

async function redPixels(page, screenshot) {
  return page.evaluate(async (png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] > 180 && pixels[index + 1] < 85 && pixels[index + 2] < 85) count += 1
    }
    return count
  }, screenshot.toString('base64'))
}

async function checkGesture(engine, sender, receivers, selector = '.excalidraw__canvas.interactive', label = 'board') {
  const expanded = await sender.page.locator('.expanded-view').count() > 0
  const button = expanded ? sender.page.getByRole('toolbar', { name: 'Expanded drawing tools' }).getByRole('button', { name: 'Laser pointer', exact: true })
    : sender.page.locator('.math-toolbar button[aria-label="Laser pointer"]:visible')
  if (await sender.page.locator('.whiteboard').getAttribute('data-active-tool') !== 'laser') await button.click()
  await sender.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'laser')
  const canvas = sender.page.locator(selector)
  const rect = await canvas.boundingBox()
  assert.ok(rect && rect.width > 200)
  const start = { x: rect.x + rect.width * 0.25, y: rect.y + rect.height * 0.38 }
  const end = { x: start.x + (label === 'board' ? 120 : rect.width * 0.45), y: start.y + 40 }
  await sender.page.mouse.move(start.x, start.y)
  await sender.page.mouse.down()
  try {
    const drawing = sender.page.mouse.move(end.x, end.y, { steps: 25 })
    const evidenceChecks = receivers.map(async (receiver) => {
      const path = receiver.page.locator('[data-remote-laser]')
      await path.waitFor({ state: 'visible', timeout: 5000 })
      await receiver.page.waitForFunction(() =>
        document.querySelector('[data-remote-laser]')?.getBoundingClientRect().width > 80,
      )
      const bounds = await path.boundingBox()
      assert.ok(bounds && bounds.width > 0 && bounds.height > 0)
      const screenshot = await receiver.page.screenshot({
        path: join(evidence, `${engine}-${label}-${sender.name}-to-${receiver.name}.png`),
        clip: { x: Math.floor(bounds.x), y: Math.floor(bounds.y),
          width: Math.ceil(bounds.width) + 1, height: Math.ceil(bounds.height) + 1 },
      })
      const count = await redPixels(receiver.page, screenshot)
      assert.ok(count >= 10, `${engine} ${sender.name} → ${receiver.name}: ${count} red pixels`)
      console.log(`PASS ${engine} ${label} ${sender.name} → ${receiver.name}: ${count} red pixels`)
    })
    await Promise.all([drawing, ...evidenceChecks])
  } finally {
    await sender.page.mouse.up()
  }
  await Promise.all(receivers.map(({ page }) =>
    page.locator('[data-remote-laser]').waitFor({ state: 'detached', timeout: 4000 }),
  ))
}

async function createGraph(page, kind) {
  await page.getByRole('button', { name: 'Add graph', exact: true }).filter({ visible: true }).click()
  await page.locator('.add-graph-option').filter({ hasText: kind }).click()
  if (kind === '3D scene') await page.locator('.editor-choice').filter({ hasText: 'Surface' }).first().click()
  await page.getByRole('button', { name: 'Add to board', exact: true }).click()
}

async function choose(page, label, mode) {
  if (await page.locator('.whiteboard').getAttribute('data-active-tool') === mode) return
  const button = page.getByRole('button', { name: label, exact: true }).filter({ visible: true })
  await button.click()
  await page.waitForFunction((expected) => document.querySelector('.whiteboard')?.dataset.activeTool === expected, mode)
}

async function drag(page, from, to, steps = 12) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps })
  await page.mouse.up()
}

async function checkHighlights(engine, viewer, host) {
  const page = viewer.page
  await choose(page, 'Highlighter', 'highlighter')
  const overlay = page.locator('.highlight-overlay-svg')
  const bounds = await overlay.boundingBox()
  const start = { x: bounds.x + bounds.width * 0.40, y: bounds.y + 320 }
  const end = { x: start.x + 130, y: start.y + 35 }
  await drag(page, start, end)
  await drag(page, { ...start, y: start.y + 80 }, { ...end, y: end.y + 80 })
  const strokes = overlay.locator('[data-highlight-stroke-id]')
  await strokes.nth(1).waitFor()
  await host.page.locator('.highlight-overlay-svg [data-highlight-stroke-id]').nth(1).waitFor()
  assert.equal(await strokes.count(), 2)
  const before = await strokes.first().getAttribute('d')
  // A continuous zigzag with far more than the old 499-sample limit.
  await page.mouse.move(start.x, start.y + 150)
  await page.mouse.down()
  for (let index = 0; index < 650; index += 1) {
    await page.mouse.move(start.x + (index % 2 ? 160 : 0), start.y + 150 + (index % 30) * 3)
  }
  await page.mouse.up()
  await strokes.nth(2).waitFor()
  assert.equal(await strokes.first().getAttribute('d'), before)
  const length = await strokes.nth(2).evaluate((path) => path.getTotalLength())
  assert.ok(length > 500 * 100, `long highlighter length ${length}`)
  // Inspector close and tool changes must preserve earlier annotations.
  await page.locator('.workspace-drawing-properties .workspace-inspector-frame').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.whiteboard').getAttribute('data-active-tool'), 'highlighter')
  await choose(page, 'Eraser', 'eraser')
  await overlay.evaluate((node) => { if (!node.classList.contains('is-erasing')) throw new Error('board eraser overlay inactive') })
  const erasePoint = await strokes.first().evaluate((path) => {
    const sample = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM())
    return { x: sample.x, y: sample.y }
  })
  await drag(page, erasePoint, { x: erasePoint.x + 4, y: erasePoint.y + 1 })
  await page.waitForFunction(() => document.querySelectorAll('.highlight-overlay-svg [data-highlight-stroke-id]').length === 2)
  await choose(page, 'Hand', 'hand')
  await choose(page, 'Laser pointer', 'laser')
  console.log(`PASS ${engine} consecutive and long highlights, inspector close, erase and Hand transition (${Math.round(length)} px)`)
}

async function checkStacking(engine, host, writer, oldInk) {
  const page = host.page
  const plot = page.locator('[data-laser-space="graph-data"]')
  const handle = page.locator('.graph-drag-handle')
  const original = await plot.boundingBox()
  const grip = await handle.boundingBox()
  const centre = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }
  await drag(page, centre, { x: centre.x + oldInk.x - original.x - original.width / 2,
    y: centre.y + oldInk.y - original.y - original.height / 2 })
  await page.waitForFunction(({ x, y }) => {
    const rect = document.querySelector('[data-laser-space="graph-data"]').getBoundingClientRect()
    return x > rect.left && x < rect.right && y > rect.top && y < rect.bottom
  }, oldInk)
  assert.equal(await plot.locator('[data-board-stroke="ink"]').count(), 0)
  await page.screenshot({ path: join(evidence, `${engine}-old-ink-behind-graph.png`) })
  await page.locator('label.ToolIcon:has([data-testid="toolbar-freedraw"])').click()
  await page.locator('.workspace-drawing-properties .workspace-inspector-frame').waitFor()
  await page.getByRole('button', { name: 'Draw on board', exact: true }).click()
  await page.locator('.math-toolbar').getByRole('button', { name: 'Hide properties' }).click()
  assert.equal(await page.locator('.whiteboard').getAttribute('data-active-tool'), 'pen')
  const rect = await plot.boundingBox()
  await drag(page, { x: rect.x + rect.width * 0.2, y: rect.y + rect.height * 0.3 },
    { x: rect.x + rect.width * 0.8, y: rect.y + rect.height * 0.6 })
  await plot.locator('[data-board-stroke="ink"]').waitFor({ timeout: 5000 })
  await writer.page.locator('[data-board-stroke="ink"]').waitFor({ timeout: 5000 })
  assert.equal(await plot.locator('[data-board-stroke="ink"]').count(), 1)
  await page.screenshot({ path: join(evidence, `${engine}-deliberate-ink-over-graph.png`) })
  // Move the graph again: neither the old ink nor the deliberately drawn board
  // stroke is promoted at this new placement, including on the remote board.
  const movedGrip = await handle.boundingBox()
  const moved = { x: movedGrip.x + movedGrip.width / 2, y: movedGrip.y + movedGrip.height / 2 }
  await drag(page, moved, { x: moved.x + 60, y: moved.y + 40 })
  await plot.locator('[data-board-stroke="ink"]').waitFor({ state: 'detached' })
  await writer.page.locator('[data-board-stroke="ink"]').waitFor({ state: 'detached' })
  console.log(`PASS ${engine} pre-existing ink stays below moved graph, deliberate ink overlays it, and moving again restores occlusion`)
}

async function checkPermissions(engine, room, hostAuth, writerAuth, viewerAuth, participants) {
  const [, writer, viewer] = participants
  const grant = (account, body) => apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${account.user.id}/permissions`, {
    token: hostAuth.access_token, body,
  })
  await choose(viewer.page, 'Highlighter', 'highlighter')
  await grant(viewerAuth, { can_highlight: false })
  await viewer.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'select')
  assert.equal(await viewer.page.locator('.math-toolbar button[aria-label="Laser pointer"]:visible').count(), 0)
  assert.equal(await viewer.page.locator('.math-toolbar button[aria-label="Highlighter"]:visible').count(), 0)
  await grant(viewerAuth, { can_highlight: true })
  await viewer.page.locator('.math-toolbar button[aria-label="Laser pointer"]:visible').waitFor()
  await choose(viewer.page, 'Laser pointer', 'laser')

  await writer.page.locator('label.ToolIcon:has([data-testid="toolbar-freedraw"])').click()
  await writer.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'pen')
  await grant(writerAuth, { can_write: false })
  await writer.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'select')
  await choose(writer.page, 'Highlighter', 'highlighter')
  await grant(writerAuth, { can_write: true, can_highlight: false })
  await writer.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'select')
  await writer.page.locator('label.ToolIcon:has([data-testid="toolbar-freedraw"])').click()
  await writer.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'pen')
  await grant(writerAuth, { can_highlight: true })
  console.log(`PASS ${engine} independent live permissions and fully read-only viewer transitions`)
}

async function checkViewHighlights(engine, viewer, host) {
  await choose(viewer.page, 'Highlighter', 'highlighter')
  const rect = await viewer.page.locator('[data-laser-space="scene-view"]').boundingBox()
  await drag(viewer.page, { x: rect.x + rect.width * 0.2, y: rect.y + rect.height * 0.35 },
    { x: rect.x + rect.width * 0.65, y: rect.y + rect.height * 0.4 })
  await drag(viewer.page, { x: rect.x + rect.width * 0.2, y: rect.y + rect.height * 0.55 },
    { x: rect.x + rect.width * 0.65, y: rect.y + rect.height * 0.6 })
  await host.page.locator('[data-view-highlight]').nth(1).waitFor()
  await viewer.page.waitForTimeout(3100)
  assert.equal(await host.page.locator('[data-view-highlight]').count(), 2)
  assert.equal(await viewer.page.locator('[data-view-highlight]').count(), 2)
  console.log(`PASS ${engine} 3D view highlights survive consecutive strokes and laser fade duration`)
}

async function checkHostTool(engine, host) {
  await choose(host.page, 'Highlighter', 'highlighter')
  const selection = async () => host.page.evaluate(() => {
    const checked = document.querySelector('.excalidraw .ToolIcon_type_radio:checked + .ToolIcon__icon')
    return checked ? getComputedStyle(checked).backgroundColor : null
  })
  const parked = await selection()
  await drag(host.page, { x: 500, y: 520 }, { x: 580, y: 540 })
  assert.ok(await host.page.locator('.highlight-overlay-svg [data-highlight-stroke-id]').count() > 0)
  await host.page.keyboard.press('h')
  await host.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'hand')
  const selected = await selection()
  if (parked !== null && selected !== null) assert.notEqual(parked, selected)
  await choose(host.page, 'Highlighter', 'highlighter')
  await host.page.locator('label.ToolIcon:has([data-testid="toolbar-hand"])').click()
  await host.page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'hand')
  console.log(`PASS ${engine} host Highlighter draws on blank board, native Hand style ${parked} → ${selected}`)
}

async function checkInterruptedAndTouch(engine, browser, room, auth) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true })
  try {
    await page.addInitScript((token) => localStorage.setItem('math-classroom-auth-token-v1', token), auth.access_token)
    await page.goto(`${stack.webUrl}/classroom/${room.room_code}`)
    await page.getByText('Live', { exact: true }).waitFor()
    await choose(page, 'Highlighter', 'highlighter')
    await page.locator('.workspace-drawing-properties .workspace-inspector-frame').waitFor()
    const overlay = page.locator('.highlight-overlay-svg')
    const point = await overlay.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      for (let y = rect.top + 150; y < rect.bottom - 70; y += 45) {
        for (let x = rect.left + rect.width * 0.40; x < rect.right - 100; x += 55) {
          if (document.elementFromPoint(x, y) === node) return { x, y }
        }
      }
      return null
    })
    assert.ok(point, 'a touchable blank part of the board')
    const strokes = overlay.locator('[data-highlight-stroke-id]')
    const before = await strokes.count()
    // Trusted touch tap commits a single-point transient annotation.
    await page.touchscreen.tap(point.x, point.y)
    await strokes.nth(before).waitFor()
    await overlay.evaluate((node) => node.addEventListener('pointerdown', (event) => { node.dataset.testPointer = String(event.pointerId) }))
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + 25, point.y + 5)
    // Exercise the browser's actual capture release during a live gesture.
    await overlay.evaluate((node) => {
      const id = Number(node.dataset.testPointer)
      if (node.hasPointerCapture(id)) node.releasePointerCapture(id)
    })
    await page.mouse.move(point.x + 50, point.y + 10)
    await page.mouse.up()
    assert.equal(await strokes.count(), before + 1)
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + 30, point.y + 10)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.mouse.up()
    assert.equal(await strokes.count(), before + 1)
    if (engine === 'chromium') {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 25, y: point.y + 12 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      assert.equal(await strokes.count(), before + 1)
      await cdp.detach()
    }
    await drag(page, point, { x: point.x + 10, y: point.y + 15 })
    await strokes.nth(before + 1).waitFor()
    console.log(`PASS ${engine} touch input and interrupted gesture recovery`)
  } finally { await page.close() }
}

try {
  await mkdir(evidence, { recursive: true })
  await stack.start({ frontendMode: 'preview' })
  const host = await account('Host')
  const writer = await account('Writer')
  const viewer = await account('Viewer')
  for (const [engine, launcher] of [['chromium', chromium], ['webkit', webkit]]) {
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: host.access_token, body: { name: 'Shared laser', subject: 'S3' },
  })
  for (const participant of [writer, viewer]) {
    const invitation = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, {
      token: host.access_token, body: {},
    })
    await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
      token: participant.access_token, body: { token: invitation.token },
    })
    await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/members/${participant.user.id}/admit`, {
      token: host.access_token, body: {},
    })
  }
  await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${writer.user.id}/permissions`, {
    token: host.access_token, body: { can_write: true, can_highlight: true },
  })
  await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${viewer.user.id}/permissions`, {
    token:host.access_token, body:{can_highlight:true},
  })
    const browser = await launcher.launch(engine === 'chromium'
      ? { channel: 'chrome', headless: true } : { headless: true })
    try {
      const participants = await Promise.all([host, writer, viewer].map(async (auth) => {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
        await page.addInitScript((token) => localStorage.setItem('math-classroom-auth-token-v1', token), auth.access_token)
        await page.goto(`${stack.webUrl}/classroom/${room.room_code}`)
        await page.locator('.math-toolbar button[aria-label="Laser pointer"]:visible').waitFor()
        await page.getByText('Live', { exact: true }).waitFor({ timeout: 10000 })
        return { page, name: auth.user.name }
      }))
      for (const sender of participants) {
        await checkGesture(engine, sender, participants.filter((participant) => participant !== sender))
      }
      const [hostSession, writerSession, viewerSession] = participants
      await checkHighlights(engine, viewerSession, hostSession)
      await checkHostTool(engine, hostSession)
      const oldInk = { x: 440, y: 380 }
      await hostSession.page.locator('label.ToolIcon:has([data-testid="toolbar-freedraw"])').click()
      await drag(hostSession.page, { x: oldInk.x - 50, y: oldInk.y - 20 }, { x: oldInk.x + 50, y: oldInk.y + 20 })
      await createGraph(hostSession.page, '2D graph')
      await Promise.all(participants.map(({ page }) => page.locator('[data-laser-space="graph-data"]').waitFor()))
      const graphSurface = '[data-laser-space="graph-data"]'
      await checkGesture(engine, viewerSession, [hostSession, writerSession], graphSurface, '2d-graph')
      await hostSession.page.getByRole('button', { name: 'Expand the 2D graph to fill the screen' }).click()
      await hostSession.page.locator('.expanded-view').waitFor()
      await checkGesture(engine, hostSession, [writerSession, viewerSession], graphSurface, '2d-expanded')
      await checkGesture(engine, viewerSession, [hostSession, writerSession], graphSurface, '2d-receiver-expanded')
      await hostSession.page.locator('[data-expanded-close]').click()
      await checkStacking(engine, hostSession, writerSession, oldInk)
      await createGraph(hostSession.page, '3D scene')
      const sceneSurface = '[data-laser-space="scene-view"]'
      await Promise.all(participants.map(({ page }) => page.locator(sceneSurface).waitFor()))
      await checkGesture(engine, viewerSession, [hostSession, writerSession], sceneSurface, '3d-view')
      await hostSession.page.getByRole('button', { name: 'More 3D graph actions' }).click()
      await hostSession.page.getByRole('menuitem', { name: 'Expand to full screen' }).click()
      await hostSession.page.locator('.expanded-view').waitFor()
      await checkGesture(engine, hostSession, [writerSession, viewerSession], sceneSurface, '3d-expanded')
      await hostSession.page.locator('[data-expanded-close]').click()
      await checkViewHighlights(engine, viewerSession, hostSession)
      await checkPermissions(engine, room, host, writer, viewer, participants)
      await checkInterruptedAndTouch(engine, browser, room, viewer)
    } finally {
      await browser.close()
    }
  }
} finally {
  await stack.stop()
}
