/** Real product readout and framebuffer coverage for the S9 revolution repairs. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { apiRequest, FRONTEND_DIR, Stack } from './lib/stack.mjs'

export async function runRevolutionReadouts({ stack, browser, evidence }) {
  const actor = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Revolution tester', email: 'revolution-fixture@example.com', password: 'RevolveFixture!2026' },
  })
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: actor.access_token, body: { name: 'Revolution visibility fixture', subject: 'Mathematics' },
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const errors = []
  const writes = []
  const receipts = new Map()
  const staleErrors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      const frame = typeof payload === 'string' ? JSON.parse(payload) : null
      if (frame?.type === 'GRAPH_UPDATED') {
        const { operationId, baseRevision, graph } = frame.payload
        writes.push({ operationId, baseRevision, y: graph.definition.objects[0]?.y })
      }
    })
    socket.on('framereceived', ({ payload }) => {
      const frame = typeof payload === 'string' ? JSON.parse(payload) : null
      if (frame?.type === 'GRAPH_UPDATE_ACK') {
        const { operationId, revision, applied } = frame.payload
        receipts.set(operationId, { revision, applied })
      }
      if (frame?.type === 'ERROR' && frame.payload.code === 'STALE_GRAPH') staleErrors.push(frame.payload.currentRevision)
    })
  })
  const settledWrite = async (predicate) => {
    for (let i = 0; i < 100; i += 1) {
      const match = writes.find(write => predicate(write) && receipts.has(write.operationId))
      if (match) return { ...match, ...receipts.get(match.operationId) }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw new Error('3D edit lacked a matching room acknowledgement; stale revisions: ' + staleErrors.join(','))
  }
  const editor = page.locator('dialog.graph-editor-dialog[open]')
  const card = page.locator('[data-graph3d-card]')
  const canvas = card.locator('canvas.graph3d-canvas[data-graph3d-frames]')
  const panel = page.getByRole('region', { name: '3D math tools' })
  const openAction = async (name) => {
    await card.getByRole('button', { name: 'More 3D graph actions' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const mathTools = async () => {
    if (!await panel.isVisible()) await openAction('Math tools')
    await panel.waitFor()
  }
  const expand = async () => {
    const construction = panel.getByRole('button', { name: /^Revolution of / })
    if (await construction.getAttribute('aria-expanded') !== 'true') await construction.click()
    if (!await panel.getByLabel('Rotation axis').isVisible()) {
      await panel.getByText('Settings', { exact: true }).click()
    }
  }
  const check = async (text, detail) => {
    try {
      await page.waitForFunction(({ text, detail }) => {
        const item = document.querySelector('[data-scene-math-tools] .graph-math-item')
        const result = item?.querySelector('.graph-math-readout')
        const value = result?.querySelector('[data-result-value]')
        const matches = text.startsWith('≈ ')
          ? value?.dataset.resultValue === text.slice(2) && value.previousElementSibling.textContent === 'Volume of revolution'
          : result?.querySelector('.math-result-status')?.textContent === text && !value
        return matches && item.querySelector('.graph-math-detail')?.textContent?.includes(detail)
      }, { text, detail }, { timeout: 15000 })
    } catch (error) {
      const actual = await panel.locator('.graph-math-item').allTextContents()
      throw new Error('Expected revolution readout: ' + text + ' / ' + detail + '; actual: ' + actual.join(' | '), { cause: error })
    }
  }
  const setY = (value) => editor.getByRole('textbox', { name: /^y\(t\) for / }).fill(value)
  const editProfile = async (value) => {
    await openAction('Edit 3D graph')
    await setY(value)
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await mathTools()
  }

  try {
    await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), actor.access_token)
    await page.goto(stack.webUrl + '/classroom/' + room.room_code)
    await page.getByText('Live', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add graph', exact: true }).click()
    await page.locator('.add-graph-option').filter({ hasText: '3D scene' }).click()
    await editor.locator('.editor-choice').filter({ hasText: 'Parametric curve' }).first().click()
    await editor.getByRole('textbox', { name: /^x\(t\) for / }).fill('t')
    await setY('1')
    await editor.getByRole('textbox', { name: /^z\(t\) for / }).fill('0')
    await editor.locator('[data-editor-section="Domain and range"] > summary').click()
    await editor.getByLabel('Range mode').selectOption('fixed')
    for (const [kind, value] of [['minimum', '-1'], ['maximum', '1']]) {
      const field = editor.getByLabel('t ' + kind + ' for curve 1', { exact: true })
      await field.fill(value)
      await field.press('Tab')
    }
    await editor.getByRole('button', { name: 'Add to board', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await canvas.waitFor()
    await card.getByRole('button', { name: 'Top view', exact: true }).click()
    for (let i = 0; i < 2; i += 1) await card.getByRole('button', { name: 'Zoom out', exact: true }).click()
    await mathTools()
    await panel.getByRole('button', { name: 'Add Solid of revolution' }).click()
    await expand()
    await panel.getByLabel('Rotation axis').selectOption('y')
    await check('≈ 3.1416', 'overlapping heights once')

    // Observe an actual WebGL frame difference, not a test-only geometry flag.
    // Top (xy) view has clear projected axial height for a y-axis cylinder.
    const frames = await canvas.getAttribute('data-graph3d-frames')
    const dimensions = () => canvas.evaluate(node => [node.width, node.height])
    const shownSize = await dimensions()
    await panel.getByRole('button', { name: 'Hide construction' }).click()
    await panel.locator('.graph-math-readout').waitFor({ state: 'detached' })
    await page.waitForFunction(prior => Number(document.querySelector('[data-graph3d-card] canvas')?.dataset.graph3dFrames) > Number(prior), frames)
    assert.deepEqual(await dimensions(), shownSize, 'Hiding the result must not reframe the WebGL viewport')
    await canvas.evaluate(node => {
      const gl = node.getContext('webgl2')
      if (!gl) throw new Error('No production WebGL frame')
      const pixels = new Uint8Array(4 * gl.drawingBufferWidth * gl.drawingBufferHeight)
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      window.revolutionHiddenFixture = pixels
    })
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await card.screenshot({ path: join(evidence, 'y-cylinder-hidden.png') })
    }
    await panel.getByRole('button', { name: 'Show construction' }).click()
    await check('≈ 3.1416', 'overlapping heights once')
    const footprint = await page.waitForFunction(() => {
      const baseline = window.revolutionHiddenFixture
      const node = document.querySelector('[data-graph3d-card] canvas')
      const gl = node?.getContext('webgl2')
      if (!gl) return null
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const pixels = new Uint8Array(4 * w * h)
      if (pixels.length !== baseline?.length) return null
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let count = 0, minX = w, minY = h, maxX = -1, maxY = -1
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        const i = 4 * (y * w + x)
        const [r, g, b] = pixels.subarray(i, i + 3)
        if (g-r < 18 || g-b < 7 ||
            Math.abs(r-baseline[i]) + Math.abs(g-baseline[i+1]) + Math.abs(b-baseline[i+2]) < 25) continue
        count += 1
        minX = Math.min(minX, x); maxX = Math.max(maxX, x)
        minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      }
      return count > 120 && maxX-minX > w*.025 && maxY-minY > h*.025
        ? { count, width: maxX-minX, height: maxY-minY } : null
    }, undefined, { timeout: 12000, polling: 160 })
    const pixels = await footprint.jsonValue()
    if (evidence) await card.screenshot({ path: join(evidence, 'y-cylinder-shown.png') })
    await expand()
    const tMin = panel.getByLabel('t min', { exact: true })
    await tMin.fill('0')
    await tMin.press('Enter')
    await check('≈ 3.1416', 'overlapping heights once')
    console.log('PASS S9 y-axis same-radius union and one-sided cylinder have the expected volume and a painted height', JSON.stringify(pixels))

    const beforeSwitch = writes.length
    await panel.getByLabel('Rotation axis').selectOption('x')
    await check('≈ 3.1416', 'Disks')
    const beforeBlur = await settledWrite(write => writes.indexOf(write) >= beforeSwitch)
    assert.equal(beforeBlur.applied, true)
    const writesBeforeTab = writes.length
    const unchanged = panel.getByLabel('t max', { exact: true })
    await unchanged.focus()
    await unchanged.press('Tab')
    for (const [index, [profile, label]] of [['2', '≈ 12.566'], ['3', '≈ 28.274']].entries()) {
      await editProfile(profile)
      const receipt = await settledWrite(write => write.y === profile)
      assert.equal(receipt.baseRevision, beforeBlur.revision + index)
      assert.equal(receipt.revision, beforeBlur.revision + index + 1)
      assert.equal(receipt.applied, true)
      await check(label, 'Disks')
    }
    assert.deepEqual(writes.slice(writesBeforeTab).map(write => write.y), ['2', '3'])
    assert.deepEqual(staleErrors, [])
    console.log('PASS unchanged-bound Tab uses no revision and the next two real 3D edits are acknowledged and measured')

    for (const profile of ['sin(192*pi*t)', '1+.5*cos(384*pi*t)']) {
      await editProfile(profile)
      await expand()
      assert.equal(await panel.getByLabel('Rotation axis').inputValue(), 'x')
      assert.equal(await panel.getByLabel('t min', { exact: true }).inputValue(), '0')
      assert.equal(await panel.getByLabel('t max', { exact: true }).inputValue(), '1')
      await check('No volume estimate', 'Insufficient resolution')
      assert.doesNotMatch(await panel.locator('.graph-math-readout').textContent(), /≈/)
    }
    assert.deepEqual(errors, [])
    console.log('PASS S9 x-axis cylinder control and both audited aliasing cases in the real Math tools panel')
  } finally {
    await page.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start({ frontendMode: process.env.INKPLOT_REVOLUTION_BUILD === '1' ? 'fastapi' : 'dev' })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', headless: true,
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-dev-shm-usage', '--disable-crash-reporter'],
    })
    await runRevolutionReadouts({ stack, browser, evidence: process.env.INKPLOT_REVOLUTION_EVIDENCE })
  } finally {
    await browser?.close()
    await stack.stop()
  }
}
