/** Real tool and painted-pixel regression for white-looking pen ink on dark plots. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const themeNeutral = '#1e1e1e'
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const password = 'InkColourFixture!2026'
const nativeCanvas = 'canvas.excalidraw__canvas.static'
const neutralPick = '[data-testid="color-top-pick-' + themeNeutral + '"]'
const pen = '.excalidraw label:has([data-testid="toolbar-freedraw"]):visible'
const getActivePen = page => page.locator('.whiteboard[data-active-tool="pen"]')
const putPointerAside = page => page.mouse.move(12, 14)

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  const menu = page.locator('.classroom-header-menu > summary')
  if (await page.locator('.classroom-header-menu[open]').count() === 0) await menu.click()
  await page.getByRole('button', { name: 'Switch to ' + theme + ' theme', exact: true }).click()
  await page.locator('html[data-theme="' + theme + '"]').waitFor()
  if (await page.locator('.classroom-header-menu[open]').count()) await menu.click()
  await putPointerAside(page)
  await settle(page)
}

async function startPage(browser, stack, room, token) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(12_000)
  await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', { exact: true }).waitFor()
  return page
}

async function samplePaintedPixels(page, points, snapshot) {
  const png = snapshot ?? await page.screenshot({ scale: 'css' })
  return page.evaluate(async ({ encoded, points }) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + encoded
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const left = Math.floor(Math.min(...points.map(point => point.x))) - 3
    const right = Math.ceil(Math.max(...points.map(point => point.x))) + 3
    const top = Math.floor(Math.min(...points.map(point => point.y))) - 4
    const bottom = Math.ceil(Math.max(...points.map(point => point.y))) + 4
    if (left < 0 || top < 0 || right >= canvas.width || bottom >= canvas.height) {
      throw new Error('The test stroke must be fully visible in the composited screenshot')
    }
    const width = right - left + 1
    const { data } = ctx.getImageData(left, top, width, bottom - top + 1)
    let bright = 0
    let dark = 0
    for (const point of points) {
      const x = Math.round(point.x - left)
      const y = Math.round(point.y - top)
      let sawBright = false
      let sawDark = false
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const index = ((y + dy) * width + x + dx) * 4
          const [r, g, b] = data.subarray(index, index + 3)
          const max = Math.max(r, g, b)
          const min = Math.min(r, g, b)
          sawBright ||= min > 193 && max - min < 18
          sawDark ||= max < 60 && max - min < 18
        }
      }
      if (sawBright) bright++
      if (sawDark) dark++
    }
    return { bright, dark }
  }, { encoded: png.toString('base64'), points })
}

function pixels(page, from, to) {
  return samplePaintedPixels(page, Array.from({ length: 24 }, (_, i) => {
    const t = (i + 1) / 25
    return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
  }))
}

async function paintedNativeNeutral(page, theme) {
  await page.bringToFront()
  const handle = await page.waitForFunction(({ theme, selector }) => {
    const canvas = document.querySelector(selector)
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || document.documentElement.dataset.theme !== theme ||
        canvas.closest('.excalidraw')?.classList.contains('theme--dark') !== (theme === 'dark') ||
        getComputedStyle(canvas).filter.includes('invert(') !== (theme === 'dark')) return null
    const rect = canvas.getBoundingClientRect()
    const { width, height } = canvas
    if (!width || !height || Math.abs(width - rect.width * devicePixelRatio) > 1 ||
        Math.abs(height - rect.height * devicePixelRatio) > 1) return null

    // This fixture has one native freehand stroke; the graph and its marks
    // render on separate layers. Locate that stroke in the raw board backing
    // store. Its CSS-filtered colour is verified in an independent screenshot.
    const data = ctx.getImageData(0, 0, width, height).data
    const tops = new Int32Array(width).fill(height)
    const bottoms = new Int32Array(width).fill(-1)
    let x0 = width, x1 = -1
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      const r = data[at], g = data[at + 1], b = data[at + 2]
      const max = Math.max(r, g, b), min = Math.min(r, g, b)
      if (data[at + 3] < 220 || max >= 60 || max - min >= 18) continue
      if (y < tops[x]) tops[x] = y
      bottoms[x] = y
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
    if ((x1 - x0) * rect.width / width < 80) return null
    const points = []
    for (let i = 1; i <= 24; i++) {
      const x = Math.round(x0 + (.1 + .8 * i / 25) * (x1 - x0))
      if (bottoms[x] < tops[x]) return null
      const y = (tops[x] + bottoms[x]) / 2
      points.push({ x: (x + .5) * rect.width / width, y: (y + .5) * rect.height / height })
    }
    return points
  }, { theme, selector: nativeCanvas }, { polling: 120 })
  try { return await handle.jsonValue() } finally { await handle.dispose() }
}

// Screenshot the composited canvas region rather than its unfiltered bitmap.
// Canvas-relative points stay valid if the entire board moves on the page.
async function nativeCanvasScreenshot(page) {
  return page.locator(nativeCanvas).screenshot({ scale: 'css' })
}

async function nativePixels(page, theme) {
  const points = await paintedNativeNeutral(page, theme)
  return samplePaintedPixels(page, points, await nativeCanvasScreenshot(page))
}

async function pathPixels(page, line) {
  const points = await line.evaluate(path => {
    const last = path.getTotalLength()
    const transform = path.getScreenCTM()
    const point = fraction => {
      const p = path.getPointAtLength(last * fraction).matrixTransform(transform)
      return { x: p.x, y: p.y }
    }
    return { from: point(.08), to: point(.92) }
  })
  return pixels(page, points.from, points.to)
}

async function chooseWhite(page) {
  await page.locator(pen).first().click()
  await getActivePen(page).waitFor()
  // Actively change red to the white-looking neutral instead of relying on the default.
  await page.locator('[data-testid="color-top-pick-#e03131"]:visible').first().click()
  const white = page.locator(neutralPick + ':visible').first()
  const style = await white.evaluate(el => ({
    token: getComputedStyle(el).backgroundColor, filter: getComputedStyle(el).filter,
  }))
  assert.equal(style.token, 'rgb(30, 30, 30)')
  assert.match(style.filter, /invert/)
  const swatch = (await white.screenshot({ scale: 'css' })).toString('base64')
  const swatchPixel = await page.evaluate(async encoded => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + encoded
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    return Array.from(ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data).slice(0, 3)
  }, swatch)
  assert.ok(swatchPixel.every(value => value > 193), 'the actual native swatch is white-looking: ' + swatchPixel)
  await white.click()
  await page.locator(neutralPick + '.active:visible').first().waitFor()
  await page.locator('label:has([data-testid="strokeWidth-extraBold"]):visible').first().click()
  await putPointerAside(page)
}

async function findStroke(receiver, { avoidGraphs = false, insidePlot = false } = {}) {
  return receiver.evaluate((element, { avoidGraphs, insidePlot }) => {
    const cards = Array.from(document.querySelectorAll('.graph-card'), card => card.getBoundingClientRect())
    const plot = document.querySelector('.graph-annotation-svg')?.getBoundingClientRect()
    const inRect = (rect, x, y, pad) => rect && x > rect.left - pad && x < rect.right + pad &&
      y > rect.top - pad && y < rect.bottom + pad
    const bounds = (insidePlot ? plot : element.getBoundingClientRect())
    if (!bounds) return null
    for (const direction of [1, -1]) for (const yf of [.64, .44, .72, .53, .81, .3, .22]) {
      for (const xf of [.3, .42, .49, .58, .22, .65, .75, .16, .83]) {
        const from = { x: Math.round(bounds.left + bounds.width * xf), y: Math.round(bounds.top + bounds.height * yf) }
        const to = { x: from.x + 104, y: from.y + direction * 20 }
        if (from.x < 20 || to.x > innerWidth - 20 || Math.min(from.y, to.y) < 130 ||
            Math.max(from.y, to.y) > innerHeight - 65 ||
            to.x > bounds.right - 15 || Math.min(from.y, to.y) < bounds.top + 15 ||
            Math.max(from.y, to.y) > bounds.bottom - 15) continue
        if ([0, .25, .5, .75, 1].every(t => {
          const x = from.x + (to.x - from.x) * t
          const y = from.y + (to.y - from.y) * t
          if (avoidGraphs && cards.some(rect => inRect(rect, x, y, 10))) return false
          if (insidePlot && !inRect(plot, x, y, -15)) return false
          const hit = document.elementFromPoint(x, y)
          return hit === element || element.contains(hit)
        })) return { from, to }
      }
    }
    return null
  }, { avoidGraphs, insidePlot })
}

async function drag(page, { from, to }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 28 })
  await page.mouse.up()
  await putPointerAside(page)
  await settle(page)
}

async function addGraph(page, kind) {
  await page.getByRole('button', { name: 'Add graph', exact: true }).click()
  await page.locator('.add-graph-option').filter({ hasText: kind === '3D' ? '3D scene' : '2D graph' }).click()
  const editor = page.locator('dialog.graph-editor-dialog[open]')
  if (kind === '3D') await editor.locator('.editor-choice').filter({ hasText: 'Surface' }).first().click()
  else await editor.locator('input[id^="graph-expression-"]').first().fill('x^2')
  await editor.getByRole('button', { name: 'Add to board', exact: true }).click()
  await editor.waitFor({ state: 'hidden' })
  if (kind === '3D') await page.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
}

async function waitSave(page, stack, token, room, test) {
  for (let i = 0; i < 95; i += 1) {
    const response = await page.request.get(stack.apiUrl + '/rooms/' + room.id + '/lesson', {
      headers: { Authorization: 'Bearer ' + token },
    })
    if (response.ok()) {
      const match = test(await response.json())
      if (match) return match
    }
    await new Promise(resolve => setTimeout(resolve, 140))
  }
  assert.fail('No qualifying ink persisted in the disposable lesson')
}

export async function runWhiteGraphInk({ stack, browser, evidence }) {
  if (evidence) await mkdir(evidence, { recursive: true })
  const account = (name, address) => apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name, email: address, password },
  })
  const [owner, observer] = await Promise.all([
    account('Ink colour host', 'ink-colour-host@example.com'), account('Ink colour observer', 'ink-colour-peer@example.com'),
  ])
  const token = owner.access_token
  const failures = []
  for (const kind of ['3D', '2D']) {
    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token, body: { name: kind + ' Ink colour fixture', subject: 'Mathematics' },
    })
    const invite = await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/invitations', { token, body: {} })
    await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: observer.access_token, body: { token: invite.token } })
    await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/members/' + observer.user.id + '/admit', { token, body: {} })
    const [host, peer] = await Promise.all([
      startPage(browser, stack, room, token), startPage(browser, stack, room, observer.access_token),
    ])
    const errors = []
    for (const page of [host, peer]) page.on('pageerror', e => errors.push(e.message))
    try {
      await Promise.all([setTheme(host, 'dark'), setTheme(peer, 'light')])
      await addGraph(host, kind)
      await chooseWhite(host)
      const plot = host.locator(kind === '3D' ? '.scene-annotation-layer.is-active' : '.graph-annotation-svg.is-drawing')
      await plot.waitFor()
      const stroke = await findStroke(plot)
      assert.ok(stroke, 'a genuine graph pointer target is visible')
      const before = await pixels(host, stroke.from, stroke.to)
      await drag(host, stroke)
      const peerMark = page => page.locator(kind === '3D'
        ? '[data-scene-annotation][data-coordinate-space="scene-screen"]'
        : '.graph-annotation-svg [data-annotation-id][data-kind="pen"]')
      const [hostMark, observerMark] = [peerMark(host), peerMark(peer)]
      await Promise.all([hostMark.waitFor(), observerMark.waitFor()])
      const painted = mark => mark.locator('path:not([stroke="transparent"])').first()
      const color = line => line.evaluate(path => getComputedStyle(path).stroke)
      const saved = await waitSave(host, stack, token, room, lesson => lesson.graph_annotations?.find(a => a.kind === 'pen'))
      assert.equal(saved.color, themeNeutral, 'the chosen native palette token must stay intact on disk')
      assert.ok(saved.points.length >= 2)
      assert.ok(saved.points.some(point => point[0] !== saved.points[0][0] || point[1] !== saved.points[0][1]))
      assert.equal(await hostMark.getAttribute(kind === '3D' ? 'data-scene-annotation' : 'data-annotation-id'), saved.id)
      assert.equal(await observerMark.getAttribute(kind === '3D' ? 'data-scene-annotation' : 'data-annotation-id'), saved.id)
      const dark = await pixels(host, stroke.from, stroke.to)
      const darkStyle = await color(painted(hostMark))
      if (evidence) await plot.screenshot({ path: join(evidence, kind + '-dark-graph-ink.png'), scale: 'css' })
      if (dark.bright - before.bright < 15 || darkStyle !== 'rgb(220, 220, 220)') {
        failures.push({ kind, before, dark, darkStyle, stored: saved.color })
      }
      assert.equal(await color(painted(observerMark)), 'rgb(30, 30, 30)')
      const geometry = await painted(hostMark).getAttribute('d')
      assert.equal(await painted(observerMark).getAttribute('d'), geometry, 'the live peer sees the same geometry')
      await setTheme(host, 'light')
      assert.equal(await color(painted(hostMark)), 'rgb(30, 30, 30)')
      assert.equal(await painted(hostMark).getAttribute('d'), geometry)
      const light = await pathPixels(host, painted(hostMark))
      assert.ok(light.dark >= 18, kind + ' same ink is visibly dark in the light theme: ' + JSON.stringify(light))
      if (evidence) await plot.screenshot({ path: join(evidence, kind + '-light-graph-ink.png'), scale: 'css' })
      await setTheme(host, 'dark')
      await setTheme(peer, 'dark')
      if (await color(painted(observerMark)) !== 'rgb(220, 220, 220)') failures.push({ kind, peer: await color(painted(observerMark)) })
      await host.reload()
      await peerMark(host).waitFor()
      assert.equal(await peerMark(host).getAttribute(kind === '3D' ? 'data-scene-annotation' : 'data-annotation-id'), saved.id)
      assert.equal(await painted(peerMark(host)).getAttribute('d'), geometry)
      if (await color(painted(peerMark(host))) !== 'rgb(220, 220, 220)') failures.push({ kind, reload: await color(painted(peerMark(host))) })
      const reread = await waitSave(host, stack, token, room, lesson => lesson.graph_annotations?.find(a => a.id === saved.id))
      assert.deepEqual(reread, saved, 'theme changes and reload never rewrite the saved ink or geometry')
      console.log('INK', kind, JSON.stringify({ before, dark, light, darkStyle, stored: saved.color, idPreserved: true }))
      if (kind === '2D') {
        await chooseWhite(host)
        const native = host.locator('canvas.excalidraw__canvas.interactive')
        const nativeStroke = await findStroke(native, { avoidGraphs: true })
        assert.ok(nativeStroke, 'there is visible unoccluded canvas for native reference ink')
        // The board can reflow or pan between the pointer gesture, drawing,
        // and theme change. Sample each canvas's current paint
        // positions, not a straight line through obsolete screen coordinates.
        await host.bringToFront()
        const blankNative = await nativeCanvasScreenshot(host)
        await drag(host, nativeStroke)
        const nativeInk = await waitSave(host, stack, token, room, lesson =>
          lesson.elements?.find(el => el.type === 'freedraw' && !el.isDeleted))
        assert.equal(nativeInk.strokeColor, themeNeutral)
        const darkPoints = await paintedNativeNeutral(host, 'dark')
        const nativeBefore = await samplePaintedPixels(host, darkPoints, blankNative)
        const nativeAfter = await samplePaintedPixels(host, darkPoints, await nativeCanvasScreenshot(host))
        if (evidence) await host.screenshot({ path: join(evidence, 'native-dark-fixture.png'), scale: 'css' })
        assert.ok(nativeAfter.bright - nativeBefore.bright >= 15,
          'native pen paints the same adaptive neutral bright: ' + JSON.stringify({ nativeBefore, nativeAfter }))
        const peerDark = await nativePixels(peer, 'dark')
        assert.ok(peerDark.bright >= 18, 'the peer paints the saved ink bright: ' + JSON.stringify(peerDark))
        await setTheme(host, 'light')
        const nativeLight = await nativePixels(host, 'light')
        assert.ok(nativeLight.dark >= 18, 'native ink paints dark in light theme: ' + JSON.stringify(nativeLight))
        if (evidence) await host.screenshot({ path: join(evidence, 'native-light-fixture.png'), scale: 'css' })
        await setTheme(peer, 'light')
        const peerLight = await nativePixels(peer, 'light')
        assert.ok(peerLight.dark >= 18, 'the peer paints the same ink dark: ' + JSON.stringify(peerLight))
        const rereadNative = await waitSave(host, stack, token, room, lesson =>
          lesson.elements?.find(el => el.id === nativeInk.id && !el.isDeleted))
        assert.deepEqual(rereadNative, nativeInk, 'both theme changes preserve native stroke data and identity')
        console.log('NATIVE INK', JSON.stringify({ nativeBefore, nativeAfter, nativeLight, peerDark, peerLight }))
        await setTheme(host, 'dark')
        await host.locator('.graph-card:not(.graph3d-card) .graph-card-summary').click()
        const ontoBoard = host.getByRole('button', { name: 'Draw on board', exact: true })
        if (!await ontoBoard.isVisible()) await host.getByRole('button', { name: 'Drawing properties', exact: true }).click()
        await ontoBoard.click()
        assert.equal(await ontoBoard.getAttribute('aria-pressed'), 'true')
        const acrossPlot = await findStroke(native, { insidePlot: true })
        assert.ok(acrossPlot, 'the native canvas receives pointer input inside the 2D plot')
        await drag(host, acrossPlot)
        const projected = host.locator('.graph-annotation-svg [data-board-stroke="ink"]')
        await projected.waitFor()
        if (await color(projected) !== 'rgb(220, 220, 220)') failures.push({ kind, projected: await color(projected) })
        await setTheme(host, 'light')
        assert.equal(await color(projected), 'rgb(30, 30, 30)')
        console.log('PASS native board ink projected above the 2D graph uses the same live neutral')
        console.log('PASS native board neutral was bright in dark and dark in light with unchanged stored token')
      }
      assert.deepEqual(errors, [])
    } finally { await Promise.all([host.close(), peer.close()]) }
  }
  assert.deepEqual(failures, [], 'adaptive ink must be visible on the live graph, peer and reload')
  console.log('PASS trusted white-swatch strokes paint brightly on both graph types, remain legible in light, and preserve peer/durable color and geometry')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start({ frontendMode: 'fastapi' })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome',
      headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    })
    await runWhiteGraphInk({ stack, browser, evidence: process.env.INKPLOT_INK_EVIDENCE })
  } finally { await browser?.close(); await stack.stop() }
}
