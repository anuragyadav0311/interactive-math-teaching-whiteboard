/** Owner's Marks and 3D Math flows against an isolated InkPlot classroom. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const desktop = { width: 1440, height: 900 }
const dimensions = [desktop, { width: 768, height: 850 }, { width: 390, height: 740 }]
const resize = (page, viewport) => page.setViewportSize(viewport)
const password = 'MarksMathFixture!2026'
const cases = ['light', 'dark']
const penControl = page => page.locator('label:has([data-testid="toolbar-freedraw"]):visible').first()
const three = page => page.locator('[data-graph3d-card]')
const two = page => page.locator('[data-graph-id].graph-card')
const region = page => page.getByRole('region', { name: '3D math tools', exact: true })
const dock = page => page.locator('.workspace-inspector:visible')

async function waitRead(page, label, get) {
  for (let i = 0; i < 85; i += 1) {
    const value = await get()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 130))
  }
  throw new Error('Timed out waiting for ' + label + ' in ' + new URL(page.url()).pathname.split('/')[1])
}

async function theme(page, name) {
  if (await page.locator('html').getAttribute('data-theme') === name) return
  const menu = page.locator('.classroom-header-menu > summary')
  if (!await page.locator('.classroom-header-menu[open]').count()) await menu.click()
  await page.getByRole('button', { name: 'Switch to ' + name + ' theme', exact: true }).click()
  await page.locator('html[data-theme="' + name + '"]').waitFor()
  if (await page.locator('.classroom-header-menu[open]').count()) await menu.click()
}

async function newPage(browser, stack, room, who, touch = false) {
  const page = await browser.newPage({ viewport: desktop, deviceScaleFactor: 1, reducedMotion: 'reduce', hasTouch: touch })
  page.setDefaultTimeout(14_000)
  await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), who.access_token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', { exact: true }).waitFor()
  return page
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

async function drawMark(page, kind, y) {
  const plot = page.locator(kind === '3D' ? '.scene-annotation-layer.is-active' : '.graph-annotation-svg.is-drawing')
  const box = await plot.boundingBox()
  assert.ok(box, 'annotation layer must be laid out')
  const from = { x: box.x + box.width * .42, y: box.y + box.height * y }
  const to = { x: from.x + 72, y: from.y + 24 }
  assert.ok(await plot.evaluate((el, point) => {
    const hit = document.elementFromPoint(point.x, point.y)
    return hit === el || el.contains(hit)
  }, from), 'a trusted gesture must start on the real layer')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.mouse.up()
  await page.mouse.move(14, 24)
}

async function menu3D(page, action) {
  await three(page).getByRole('button', { name: 'More 3D graph actions' }).click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

const capture = (page, evidence, name) => evidence && page.screenshot({ path: join(evidence, name + '.png'), scale: 'css' })

const marksPanel = page => page.getByRole('region', { name: 'Graph marks', exact: true })
const row = (page, id) => marksPanel(page).locator('[data-mark-id="' + id + '"]')
const pointerAt = (page, selector, x, y) => page.locator(selector).evaluate((element, point) => {
  const rect = element.getBoundingClientRect()
  return { x: rect.x + rect.width * point.x, y: rect.y + rect.height * point.y }
}, { x, y })

async function addMember(stack, room, owner, guest, write) {
  const token = owner.access_token
  const share = await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/invitations', { token, body: {} })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: guest.access_token, body: { token: share.token } })
  const member = '/rooms/' + room.id + '/members/' + guest.user.id
  await apiRequest(stack.apiUrl, 'POST', member + '/admit', { token, body: {} })
  if (write) await apiRequest(stack.apiUrl, 'PATCH', member + '/permissions', {
    token, body: { can_write: true, can_highlight: true },
  })
}

async function saved(page, stack, room, owner, predicate, label) {
  const read = () => page.request.get(stack.apiUrl + '/rooms/' + room.id + '/lesson', {
    headers: { Authorization: 'Bearer ' + owner.access_token },
  })
  return waitRead(page, label, async () => {
    const r = await read()
    return r.ok() && predicate(await r.json())
  })
}

async function choose2DMarks(page) {
  await two(page).locator('.graph-card-summary').click()
  const tab = page.getByRole('tab', { name: 'Marks', exact: true })
  await tab.click()
  await marksPanel(page).waitFor()
}

async function checkPanelFits(page, search, action, width) {
  const rail = dock(page)
  assert.equal(await rail.count(), 1)
  const fit = await rail.evaluate((rail, selector) => {
    const item = rail.querySelector(selector)
    const box = rail.getBoundingClientRect()
    const inside = item?.getBoundingClientRect()
    return inside && inside.width >= 40 && item.scrollWidth <= item.clientWidth + 2 &&
      inside.left >= box.left - 1 && inside.right <= box.right + 1 && rail.scrollWidth <= rail.clientWidth + 2
  }, search)
  assert.ok(fit, action + ' fits the one scrolling sidebar at ' + width)
}

async function verify3D({ stack, browser, page, room, owner, observer, evidence }) {
  const guest = await newPage(browser, stack, room, observer, true)
  const hostErrors = []
  const guestErrors = []
  page.on('pageerror', e => hostErrors.push(e.message))
  guest.on('pageerror', e => guestErrors.push(e.message))
  try {
    await guestsCanvas(guest)
    const hostMarks = page.locator('[data-scene-annotation][data-kind="pen"]')
    const second = await hostMarks.nth(1).getAttribute('data-scene-annotation')
    await menu3D(page, 'Marks')
    await marksPanel(page).waitFor()
    assert.equal(await page.locator('.graph3d-viewport select[aria-label="Inspect 3D annotation"]').count(), 0)
    assert.equal(await page.locator('.graph3d-viewport .workspace-mark-list').count(), 0)
    assert.match(await marksPanel(page).getByRole('button', { name: /Pen stroke 1 View/ }).innerText(), /View/)
    assert.match(await marksPanel(page).getByRole('button', { name: /Pen stroke 2 View/ }).innerText(), /View/)
    await row(page, second).press('Enter')
    assert.equal(await row(page, second).getAttribute('aria-pressed'), 'true')
    await page.locator('[data-scene-annotation="' + second + '"][data-selected]').waitFor()
    await theme(page, 'dark')
    await capture(page, evidence, '1440-dark-marks')
    const widthField = page.getByRole('spinbutton', { name: 'Edit 3D annotation width', exact: true })
    const originalWidth = Number(await widthField.inputValue())
    await widthField.fill('6')
    await marksPanel(page).getByRole('button', { name: 'Apply', exact: true }).click()
    await saved(page, stack, room, owner,
      lesson => lesson.graph_annotations?.find(mark => mark.id === second && mark.width === 6), 'edited width')
    await guest.locator('[data-scene-annotation="' + second + '"] path[stroke-width="6"]').waitFor()
    await menu3D(guest, 'Marks')
    await resize(guest, dimensions.at(-1))
    await theme(guest, 'dark')
    await row(guest, second).tap()
    await guest.getByRole('spinbutton', { name: 'Edit 3D annotation width', exact: true }).waitFor()
    assert.equal(await guest.getByRole('spinbutton', { name: 'Edit 3D annotation width', exact: true }).isDisabled(), true)
    assert.equal(await marksPanel(guest).getByRole('button', { name: 'Delete mark', exact: true }).count(), 0)
    await checkPanelFits(guest, '.workspace-mark-row', 'tap target', 390)
    await capture(guest, evidence, '390-dark-viewer-marks')
    await marksPanel(page).getByRole('button', { name: 'Delete mark', exact: true }).click()
    await row(page, second).waitFor({ state: 'detached' })
    await guest.locator('[data-scene-annotation="' + second + '"]').waitFor({ state: 'detached' })
    const undo = page.getByRole('button', { name: 'Undo mark', exact: true })
    if (!await undo.isVisible()) await page.getByRole('button', { name: 'Drawing properties', exact: true }).click()
    await undo.click()
    const restored = await saved(page, stack, room, owner,
      lesson => lesson.graph_annotations?.find(mark => mark.id === second && mark.width === 6), 'restored mark')
    assert.ok(restored.points.length > 1 && restored.width !== originalWidth)
    await row(guest, second).waitFor()
    console.log('PASS unique 3D marks move off the plot; keyboard selection, edit, mobile viewer tap, delete and live Undo')

    // Real attachment selection stays in the Drawing section. The saved mark
    // is picked from Marks independent of camera, tools or who drew it.
    await three(page).getByRole('button', { name: 'Top view', exact: true }).click()
    await menu3D(page, 'View properties')
    const projection = page.getByRole('button', { name: 'Switch to orthographic', exact: true })
    if (await projection.isVisible()) await projection.click()
    await penControl(page).click()
    const attach = page.getByRole('button', { name: 'Attach to surface', exact: true })
    if (!await attach.isVisible()) await page.getByRole('button', { name: 'Drawing properties', exact: true }).click()
    await attach.click()
    const a = await pointerAt(page, '.scene-annotation-layer', .48, .58)
    const b = await pointerAt(page, '.scene-annotation-layer', .56, .62)
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 12 }); await page.mouse.up()
    const attached = await saved(page, stack, room, owner,
      lesson => lesson.graph_annotations?.find(mark => mark.coordinateSpace === 'scene-surface'), 'saved surface-attached mark')
    await menu3D(page, 'Marks')
    assert.match(await row(page, attached.id).innerText(), /Surface/)
    await row(page, attached.id).click()
    await page.locator('[data-scene-annotation="' + attached.id + '"][data-selected]').waitFor()
    await page.reload()
    await guestsCanvas(page)
    await menu3D(page, 'Marks')
    assert.match(await row(page, attached.id).innerText(), /Surface/)
    assert.match(await row(page, second).innerText(), /View/)
    console.log('PASS View and Surface marks stay distinct and the saved list survives fresh room entry')

    await menu3D(page, 'Math tools')
    const tools = region(page)
    const toolPicker = tools.locator('.scene-tool-picker > summary')
    assert.match(await tools.getByRole('button', { name: 'Add Volume between surfaces' }).innerText(), /Needs two visible surfaces/)
    assert.ok(await tools.getByRole('button', { name: 'Add Volume between surfaces' }).isDisabled())
    assert.ok(await tools.getByRole('button', { name: 'Add Solid of revolution' }).isDisabled())
    for (const viewport of dimensions) {
      await resize(page, viewport)
      for (const color of cases) {
        await theme(page, color)
        await checkPanelFits(page, '.scene-tool-choices button', 'construction choices', viewport.width)
        await capture(page, evidence, viewport.width + '-' + color + '-math-library')
      }
    }
    await resize(page, desktop)
    await tools.getByRole('button', { name: 'Add Volume under surface', exact: true }).click()
    const rowControl = tools.getByRole('button', { name: /^Volume under .*above z =/ })
    await tools.locator('.graph-math-readout').filter({ has: page.getByText('Geometric volume', { exact: true }) }).waitFor()
    assert.equal(await rowControl.getAttribute('aria-expanded'), 'true')
    assert.equal(await rowControl.evaluate(el => el === document.activeElement), true)
    assert.equal(await toolPicker.evaluate(el => el.parentElement.open), false)
    const plane = tools.getByLabel('Reference plane', { exact: true })
    assert.equal(await plane.isVisible(), false)
    assert.equal(await tools.locator('.graph-math-detail').isVisible(), false)
    await capture(page, evidence, '1440-dark-math-result')
    await tools.locator('.scene-construction-settings > summary').press('Enter')
    await plane.fill('1')
    await plane.press('Enter')
    const first = await saved(page, stack, room, owner,
      lesson => lesson.graphs?.[0]?.definition.constructions?.find(item => item.kind === 'volume-under' && item.reference === 1), 'reference plane')
    assert.equal(first.reference, 1)
    await tools.getByText('Calculation details', { exact: true }).click()
    assert.match(await tools.locator('.graph-math-detail').innerText(), /grid|resolution/i)
    for (const viewport of dimensions) {
      await resize(page, viewport)
      for (const color of cases) {
        await theme(page, color)
        await checkPanelFits(page, '.scene-construction-fields', 'settings fields', viewport.width)
        await plane.scrollIntoViewIfNeeded()
        await capture(page, evidence, viewport.width + '-' + color + '-math-settings')
      }
    }
    const scroll = await dock(page).evaluate(el => ({ x: el.getBoundingClientRect().left + 30, y: el.getBoundingClientRect().top + 40,
      max: el.scrollHeight - el.clientHeight, top: el.scrollTop }))
    assert.ok(scroll.max > 20, 'phone math can scroll without overflowing the dock')
    await page.mouse.move(scroll.x, scroll.y)
    if (scroll.top > 10) {
      await page.mouse.wheel(0, -scroll.max)
      await page.waitForFunction(() => document.querySelector('.workspace-inspector').scrollTop < 10)
    }
    const beforeScroll = await dock(page).evaluate(el => el.scrollTop)
    await page.mouse.wheel(0, 305)
    await page.waitForFunction(prior => document.querySelector('.workspace-inspector').scrollTop > prior, beforeScroll)
    await resize(page, desktop)
    await tools.getByRole('button', { name: 'Hide construction', exact: true }).click()
    await tools.getByText('Hidden on the graph', { exact: true }).waitFor()
    await tools.getByRole('button', { name: 'Show construction', exact: true }).click()
    await tools.locator('.graph-math-readout').filter({ has: page.getByText('Geometric volume', { exact: true }) }).waitFor()
    await resize(guest, desktop)
    await menu3D(guest, 'Math tools')
    await region(guest).locator('.graph-math-readout').filter({ has: guest.getByText('Geometric volume', { exact: true }) }).waitFor()
    assert.equal(await region(guest).getByText('Add a construction', { exact: true }).count(), 0)
    await region(guest).getByRole('button', { name: /^Volume under .*above z =/ }).click()
    assert.equal(await region(guest).getByText('Settings', { exact: true }).count(), 0)
    await region(guest).getByText('Calculation details', { exact: true }).click()
    await region(guest).locator('.graph-math-detail').waitFor()
    await tools.getByRole('button', { name: 'Delete construction', exact: true }).click()
    await saved(page, stack, room, owner, lesson =>
      lesson.graphs?.[0]?.definition.constructions?.length === 0, 'removed construction')
    console.log('PASS first 3D construction: visible requirements, result-first focus, keyboard Settings, durable math, diagnostics, phone scrolling and viewer distinction')
    assert.deepEqual(hostErrors, [])
    assert.deepEqual(guestErrors, [])
  } finally { await guest.close() }
}

const guestsCanvas = page => page.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()

async function verify2D({ stack, browser, room, owner, writer, observer, evidence }) {
  const host = await newPage(browser, stack, room, owner)
  const guest = await newPage(browser, stack, room, writer)
  const viewer = await newPage(browser, stack, room, observer)
  try {
    await addGraph(host, '2D')
    await two(guest).waitFor()
    await penControl(guest).click()
    await guest.locator('.whiteboard[data-active-tool="pen"]').waitFor()
    await drawMark(guest, '2D', .58)
    const stroke = host.locator('[data-annotation-id][data-kind="pen"]')
    await stroke.waitFor()
    const id = await stroke.getAttribute('data-annotation-id')
    await choose2DMarks(guest)
    await row(guest, id).click()
    assert.match(await row(guest, id).innerText(), /Graph/)
    await guest.getByRole('spinbutton', { name: 'Annotation width', exact: true }).fill('7')
    await marksPanel(guest).getByRole('button', { name: 'Apply', exact: true }).click()
    await host.locator('[data-annotation-id="' + id + '"] path[stroke-width="7"]').waitFor()
    await viewer.locator('[data-annotation-id="' + id + '"] path[stroke-width="7"]').waitFor()
    await two(viewer).getByRole('button', { name: 'Math tools', exact: true }).click()
    await viewer.getByRole('tab', { name: 'Marks', exact: true }).click()
    await row(viewer, id).click()
    assert.equal(await viewer.getByRole('spinbutton', { name: 'Annotation width', exact: true }).isDisabled(), true)
    assert.equal(await marksPanel(viewer).getByRole('button', { name: 'Delete mark' }).count(), 0)
    await host.locator('label:has([data-testid="toolbar-selection"]):visible').first().click()
    const hit = await stroke.locator('path').evaluate(path => {
      const middle = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM())
      return { x: middle.x, y: middle.y,
        markId: document.elementFromPoint(middle.x, middle.y)?.closest('[data-annotation-id]')?.getAttribute('data-annotation-id') }
    })
    assert.equal(hit.markId, id, 'a visible 2D stroke receives the selection click')
    await host.mouse.click(hit.x, hit.y)
    await marksPanel(host).waitFor()
    assert.equal(await row(host, id).getAttribute('aria-pressed'), 'true')
    for (const viewport of dimensions) {
      await resize(host, viewport)
      for (const color of cases) {
        await theme(host, color)
        await checkPanelFits(host, '.workspace-mark-row', '2D marks', viewport.width)
        await capture(host, evidence, viewport.width + '-' + color + '-2d-marks')
      }
    }
    console.log('PASS 2D graph Marks: writer edits, viewer inspects without mutation, pointer selection opens the same tab')
  } finally { await Promise.all([host.close(), guest.close(), viewer.close()]) }
}

export async function runMarksMath({ stack, browser, evidence }) {
  if (evidence) await mkdir(evidence, { recursive: true })
  const account = (name, email) => apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name, email, password },
  })
  const owner = await account('Marks fixture teacher', 'marks-fixture-host@example.com')
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: owner.access_token, body: { name: 'Marks and constructions fixture', subject: 'Mathematics' },
  })
  const page = await newPage(browser, stack, room, owner)
  try {
    await addGraph(page, '3D')
    await penControl(page).click()
    await page.locator('.whiteboard[data-active-tool="pen"]').waitFor()
    const marks = page.locator('[data-scene-annotation][data-kind="pen"]')
    for (const [index, y] of [.58, .72].entries()) {
      await drawMark(page, '3D', y)
      await marks.nth(index).waitFor()
    }
    const observer = await account('Marks fixture viewer', 'marks-fixture-viewer@example.com')
    await addMember(stack, room, owner, observer, false)
    await verify3D({ stack, browser, page, room, owner, observer, evidence })
  } finally { await page.close() }
  const writer = await account('Marks fixture writer', 'marks-fixture-writer@example.com')
  const second = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: owner.access_token, body: { name: '2D marks classroom fixture', subject: 'Mathematics' },
  })
  const observer = await account('2D marks fixture viewer', 'marks-fixture-2d-viewer@example.com')
  await addMember(stack, second, owner, writer, true)
  await addMember(stack, second, owner, observer, false)
  await verify2D({ stack, browser, room: second, owner, writer, observer, evidence })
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
    await runMarksMath({ stack, browser, evidence: process.env.INKPLOT_MARKS_EVIDENCE })
  } finally { await browser?.close(); await stack.stop() }
}
