/** Trusted pointer/keyboard/touch checks for equation controls while highlighting. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const strokes = '.highlight-overlay-svg [data-highlight-stroke-id]'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const fixturePassword = 'EquationFixture!2026'

async function centre(locator) {
  const rect = await locator.boundingBox()
  assert.ok(rect)
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.mouse.up()
}

async function boardPoint(page) {
  return page.evaluate(() => {
    const overlay = document.querySelector('.highlight-overlay-svg.is-interactive')
    const card = document.querySelector('.equation-card').getBoundingClientRect()
    const interactive = (x, y) => document.elementFromPoint(x, y)?.closest('.highlight-overlay-svg') === overlay
    for (let y = Math.max(255, overlay.getBoundingClientRect().top + 128); y < innerHeight - 85; y += 11) {
      for (let x = 64; x < innerWidth - 100; x += 19) {
        // Mobile browsers can target a nearby button rather than the exact
        // tap pixel. Pick an unambiguous patch well away from app chrome.
        const pad = 16
        if ([0, -pad, pad].every(dx => [0, -pad, pad].every(dy => interactive(x + dx, y + dy))) &&
            interactive(x + 72, y + 24) &&
            (y + 24 < card.top || y > card.bottom || x + 72 < card.left || x > card.right)) return { x, y }
      }
    }
    return null
  })
}

async function getDurableFormulas(page, stack, room, token) {
  const r = await page.request.get(stack.apiUrl + '/rooms/' + room.id + '/lesson', { headers: { Authorization: 'Bearer ' + token } })
  return r.ok() ? (await r.json()).equations : []
}

async function checkDurable(page, stack, room, token, predicate, label) {
  for (let i = 0; i < 80; ++i) {
    const equations = await getDurableFormulas(page, stack, room, token)
    if (predicate(equations)) return
    await delay(150)
  }
  assert.fail('Could not verify the persisted equation: ' + label)
}

async function startPage(browser, stack, room, token, viewport, hasTouch = false) {
  const page = await browser.newPage({ viewport, hasTouch, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12_000)
  await page.addInitScript(token => {
    localStorage.setItem('math-classroom-auth-token-v1', token)
    window.equationFixturePointers = []
    document.addEventListener('pointerdown', event => {
      if (event.isTrusted && event.target instanceof Element) {
        window.equationFixturePointers.push({
          label: event.target.closest('button')?.getAttribute('aria-label') ?? null,
          highlight: Boolean(event.target.closest('.highlight-overlay-svg')),
          kind: event.pointerType,
        })
      }
    }, true)
  }, token)
  await page.goto(stack.webUrl + '/classroom/' + room.room_code)
  await page.getByText('Live', { exact: true }).waitFor()
  return page
}

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  await page.locator('.classroom-header-menu > summary').click()
  await page.getByRole('button', { name: 'Switch to ' + theme + ' theme', exact: true }).click()
  await page.locator('html[data-theme="' + theme + '"]').waitFor()
  const open = page.locator('.classroom-header-menu[open] > summary')
  if (await open.count()) await open.click()
}

async function activateHighlight(page) {
  await page.getByRole('button', { name: 'Highlighter', exact: true }).click()
  await page.locator('.whiteboard[data-active-tool=highlighter]').waitFor()
  await page.locator('.highlight-overlay-svg.is-interactive').waitFor()
}

async function createGuest({ stack, browser, room, token }) {
  const participant = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Highlight-only participant', email: 'equation-participant@example.com', password: fixturePassword },
  })
  const invite = await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/invitations', { token, body: {} })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: participant.access_token, body: { token: invite.token } })
  const member = '/rooms/' + room.id + '/members/' + participant.user.id
  await apiRequest(stack.apiUrl, 'POST', member + '/admit', { token, body: {} })
  const setPermission = canHighlight => apiRequest(stack.apiUrl, 'PATCH', member + '/permissions', {
    token, body: { can_write: false, can_highlight: canHighlight },
  })
  await setPermission(true)
  const guest = await startPage(browser, stack, room, participant.access_token, { width: 1440, height: 900 })
  return { guest, setPermission }
}

async function checkGuest({ guest, setPermission }) {
  await guest.locator('.equation-card .katex').waitFor()
  await activateHighlight(guest)
  assert.equal(await guest.locator('.equation-card.is-readonly').count(), 1,
    'native pointer mode is not equation write permission')
  assert.equal(await guest.locator('.equation-card button').count(), 0)
  const point = await boardPoint(guest)
  assert.ok(point)
  const count = await guest.locator(strokes).count()
  await drag(guest, point, { x: point.x + 72, y: point.y + 24 })
  await guest.locator(strokes).nth(count).waitFor()
  await setPermission(false)
  await guest.locator('.whiteboard[data-active-tool=select]').waitFor()
  assert.equal(await guest.getByRole('button', { name: 'Highlighter', exact: true }).count(), 0)
  assert.equal(await guest.locator('.highlight-overlay-svg.is-interactive').count(), 0)
  assert.equal(await guest.locator('.equation-card button').count(), 0)
  console.log('PASS highlight-only participant draws without equation editing; revocation still removes highlighting')
}

export async function runEquationHighlighter({ stack, browser, evidence }) {
  const host = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Equation host', email: 'equation-host@example.com', password: fixturePassword },
  })
  const token = host.access_token
  if (evidence) await mkdir(evidence, { recursive: true })

  for (const [size, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token, body: { name: 'Equation and highlighter ' + size, subject: 'Mathematics' },
    })
    const page = await startPage(browser, stack, room, token, { width, height }, size === 'phone')
    const participant = size === 'desktop' ? await createGuest({ stack, browser, room, token }) : null
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const inline = page.locator('.equation-card')
    const dialog = page.locator('dialog.equation-editor-dialog[open]')
    const overlayStrokes = page.locator(strokes)
    const input = dialog.locator('#equation-raw-latex')
    const edit = inline.getByRole('button', { name: 'Edit equation', exact: true })
    const enlarge = inline.getByRole('button', { name: 'Increase equation size', exact: true })
    const decrease = inline.getByRole('button', { name: 'Decrease equation size', exact: true })
    const transform = () => inline.evaluate(el => el.style.transform)
    const activate = async locator => {
      const p = await centre(locator)
      if (size === 'phone') await page.touchscreen.tap(p.x, p.y)
      else await page.mouse.click(p.x, p.y)
    }
    const state = () => page.locator('.whiteboard').getAttribute('data-active-tool')
    const close = async () => {
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await state(), 'highlighter')
    }
    try {
      await page.getByRole('button', { name: 'Insert equation', exact: true }).click()
      await input.fill('x^2+1')
      await dialog.getByRole('button', { name: 'Add to Board', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await inline.locator('.katex').waitFor()
      let expected = 'x^2+1'
      await checkDurable(page, stack, room, token, list => list.length === 1 && list[0].latex === expected, expected)
      await activateHighlight(page)

      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme)
        const before = await overlayStrokes.count()
        const hitBefore = await edit.evaluate(el => {
          const r = el.getBoundingClientRect()
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 240)
        })
        if (evidence) await page.screenshot({ path: join(evidence, size + '-' + theme + '-highlight-active.png') })
        await activate(edit)
        const start = await page.evaluate(() => window.equationFixturePointers.at(-1))
        try { await dialog.waitFor({ timeout: 2000 }) } catch {
          throw new Error('Trusted equation Edit did not open while Highlighter was active: ' + JSON.stringify({
            size, theme, hitBefore, start, before, after: await overlayStrokes.count(),
          }))
        }
        assert.deepEqual(start, { label: 'Edit equation', highlight: false, kind: size === 'phone' ? 'touch' : 'mouse' })
        assert.equal(await input.inputValue(), expected)
        if (evidence) await page.screenshot({ path: join(evidence, size + '-' + theme + '-edit-open.png') })
        expected = theme === 'light' ? 'x^2+2' : 'x^2+3'
        await input.fill(expected)
        await dialog.getByRole('button', { name: 'Save Equation', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        await checkDurable(page, stack, room, token, list => list.length === 1 && list[0].latex === expected, expected)
        assert.equal(await state(), 'highlighter')
        await edit.focus()
        await page.keyboard.press('Enter')
        await dialog.waitFor()
        assert.equal(await input.inputValue(), expected)
        await close()

        const original = await transform()
        await activate(enlarge)
        await page.waitForFunction(({ original }) => document.querySelector('.equation-card').style.transform !== original, { original })
        await activate(decrease)
        await page.waitForFunction(({ original }) => document.querySelector('.equation-card').style.transform === original, { original })
        assert.equal(await state(), 'highlighter')
        assert.equal(await overlayStrokes.count(), before, 'equation controls must not create a highlight')

        const point = await boardPoint(page)
        assert.ok(point, 'blank canvas still receives a highlight gesture')
        let drawn = before
        if (size === 'phone') {
          await page.touchscreen.tap(point.x, point.y)
          assert.deepEqual(await page.evaluate(() => window.equationFixturePointers.at(-1)),
            { label: null, highlight: true, kind: 'touch' }, 'trusted tap lands on a clear part of the board: ' + JSON.stringify(point))
          await overlayStrokes.nth(drawn++).waitFor({ state: 'attached' })
        }
        await drag(page, point, { x: point.x + 72, y: point.y + 24 })
        await overlayStrokes.nth(drawn++).waitFor()
        const body = inline.locator('.equation-card-body')
        const bbox = await body.boundingBox()
        assert.ok(bbox && bbox.width > 36)
        const hit = await body.evaluate(el => {
          const r = el.getBoundingClientRect()
          return Boolean(document.elementFromPoint(r.x + 7, r.y + r.height * .55)?.closest('.highlight-overlay-svg.is-interactive'))
        })
        assert.ok(hit, 'non-control formula body remains drawing-through')
        await drag(page, { x: bbox.x + 7, y: bbox.y + bbox.height * .55 },
          { x: bbox.x + Math.min(bbox.width - 5, 62), y: bbox.y + bbox.height * .65 })
        await overlayStrokes.nth(drawn++).waitFor({ state: 'attached' })
        assert.equal(await overlayStrokes.count(), drawn)
        assert.equal(await state(), 'highlighter')
        console.log('PASS equation Edit by pointer and keyboard, Cancel, size controls and ordinary highlighting:', size, theme)
      }
      if (participant) await checkGuest(participant)
      assert.deepEqual(errors, [])
    } finally {
      await Promise.all([page.close(), participant?.guest.close()])
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium, webkit } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start()
    browser = process.env.INKPLOT_EQUATION_BROWSER === 'webkit'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({
        executablePath: process.env.CHROME_PATH || undefined,
        channel: process.env.CHROME_PATH ? undefined : 'chrome', headless: true,
      })
    await runEquationHighlighter({ stack, browser, evidence: process.env.INKPLOT_EQUATION_EVIDENCE })
  } finally { await browser?.close(); await stack.stop() }
}
