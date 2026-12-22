#!/usr/bin/env node
/**
 * WebKit acceptance smoke (M8.P5.2 §4).
 *
 *   node e2e/run-webkit.mjs
 *   M8_E2E_FRONTEND=preview node e2e/run-webkit.mjs
 *
 * The Chromium harness (`e2e/run.mjs`) drives the app over CDP. Safari is the
 * owner's browser and shares WebKit's engine, so this suite boots the same stack
 * and drives Playwright's WebKit build with trusted mouse and keyboard input. It
 * is a smoke pass over the browser-sensitive paths, not a replacement for the
 * Chromium suite: the deep annotation, sync and PDF checks stay there.
 *
 * The WebKit payload is downloaded once with
 *   cd frontend && PLAYWRIGHT_BROWSERS_PATH=./.pw-browsers npx playwright install webkit
 */
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runGraphInspectorFocus } from './s9-graph-chrome.mjs'
import { Stack, apiRequest } from './lib/stack.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
// Reuse an explicitly selected browser installation; default to this checkout.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(ROOT, 'frontend', '.pw-browsers')
const require = createRequire(join(ROOT, 'frontend', 'package.json'))
const { webkit } = require('playwright')

const results = []
const report = {
  check(name, ok, detail = '') {
    results.push({ name, ok, detail })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  },
}

const BOARD = 'document.querySelector(".excalidraw .App-toolbar") !== null'
/**
 * A signature of the board's static canvas.
 *
 * Counting alpha alone is what this suite used to do, and headless WebKit hands
 * back an opaque canvas, so the count was the same before and after a real
 * stroke (945280 → 945280) and could never confirm ink. Hashing sampled pixels
 * changes whenever anything is painted, zoomed or erased, whichever channel
 * carries the ink; the opaque count is kept only for the detail line.
 */
const INK = `(() => {
  const canvas = document.querySelector('canvas.excalidraw__canvas.static')
    || document.querySelector('canvas.excalidraw__canvas')
  if (!canvas) return null
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let hash = 2166136261
  let opaque = 0
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3] > 24) opaque += 1
    hash = Math.imul(hash ^ data[i], 16777619)
    hash = Math.imul(hash ^ data[i + 1], 16777619)
    hash = Math.imul(hash ^ data[i + 3], 16777619)
  }
  return { hash: hash >>> 0, opaque }
})()`

const signature = (value) => (value ? `${value.hash} (${value.opaque} opaque)` : 'no canvas')

async function waitFor(page, expression, label, timeout = 20000) {
  await page.waitForFunction(expression, null, { timeout }).catch(() => {
    throw new Error(`timed out waiting for ${label}`)
  })
}

/** A point on the interactive canvas that no card or toolbar covers. */
async function canvasPoint(page) {
  return page.evaluate(() => {
    for (let y = 420; y <= 700; y += 40) {
      for (let x = 420; x <= 900; x += 40) {
        const node = document.elementFromPoint(x, y)
        if (node && node.matches('canvas.excalidraw__canvas.interactive')) return { x, y }
      }
    }
    return null
  })
}

/**
 * A trusted click at the control's own centre. The toolbars wrap their buttons
 * in a label whose icon sits on top, so Playwright's actionability check refuses
 * the button itself; clicking the point it occupies is the input a teacher gives.
 * The hit test keeps the guarantee that the control is really what receives it.
 */
async function clickControl(page, selector, { expectSelf = true } = {}) {
  const target = await page.evaluate((query) => {
    const node = document.querySelector(query)
    if (!node) return null
    const rect = node.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    const hit = document.elementFromPoint(x, y)
    const describe = (el) => (el ? `${el.tagName.toLowerCase()}.${String(el.className).split(' ').filter(Boolean).join('.')}` : 'nothing')
    return { x, y, owns: Boolean(hit && (hit === node || node.contains(hit))), hit: describe(hit) }
  }, selector)
  if (!target) throw new Error(`control not visible: ${selector}`)
  if (expectSelf && !target.owns) throw new Error(`control is covered by ${target.hit}: ${selector}`)
  await page.mouse.click(target.x, target.y)
}

async function main() {
  const stack = new Stack()
  let browser
  try {
    await stack.start({ frontendMode: process.env.M8_E2E_FRONTEND === 'preview' ? 'preview' : 'dev' })
    console.log(`  backend  ${stack.apiUrl}\n  frontend ${stack.webUrl}`)
    const host = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
      body: { name: 'W. Host', email: 'webkit@example.com', password: 'Passw0rd!23' },
    })
    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token: host.access_token,
      body: { name: 'WebKit smoke', subject: 'Mathematics' },
    })

    browser = await webkit.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))

    // ---------------------------------------------------------- auth surface
    await page.goto(`${stack.webUrl}/login`, { waitUntil: 'domcontentloaded' })
    // The page is a single-page app: `domcontentloaded` fires before React has
    // put the heading in the document, and asserting then reads an empty page.
    await waitFor(page, "document.querySelector('h1') !== null", 'the sign-in heading')
    const login = await page.evaluate(() => ({
      heading: document.querySelector('h1')?.textContent?.trim() ?? '',
      labelled: [...document.querySelectorAll('input')].every((input) =>
        Boolean(input.labels?.length || input.getAttribute('aria-label')),
      ),
    }))
    report.check('sign-in offers a heading and labelled inputs', Boolean(login.heading) && login.labelled, login.heading)

    // Signing in through the form, with real typing and a real submit, is the
    // path the owner takes; seeding storage would skip exactly what can break.
    await page.fill('input[type="email"]', 'webkit@example.com')
    await page.fill('input[type="password"]', 'Passw0rd!23')
    await page.click('form button[type="submit"]')
    await page.waitForTimeout(1500)
    const signedIn = await page.evaluate(() => Boolean(window.localStorage.getItem('math-classroom-auth-token-v1')))
    report.check('the sign-in form authenticates a typed credential', signedIn)

    // ------------------------------------------------------------ the board
    await page.goto(`${stack.webUrl}/classroom/${room.room_code}`, { waitUntil: 'domcontentloaded' })
    const sessionKept = await page.evaluate(() => Boolean(window.localStorage.getItem('math-classroom-auth-token-v1')))
    report.check('the session survives a same-origin navigation', sessionKept)
    await waitFor(page, BOARD, 'the classroom board')

    // ------------------------------------------- native tool, real ink, laser
    await clickControl(page, 'label.ToolIcon:has([data-testid="toolbar-freedraw"])')
    const penSelected = await page.evaluate(() => Boolean(document.querySelector('.App-toolbar .ToolIcon_type_radio[aria-checked="true"], .App-toolbar input:checked')))
    report.check('the native pen is selectable with a trusted click', penSelected)
    const point = await canvasPoint(page)
    const before = await page.evaluate(INK)
    // Excalidraw ignores pointer input until its scene is ready, and headless
    // WebKit on a loaded machine reaches that point late; a real stroke is
    // retried rather than reported as "no ink" because the board was not up.
    let after = before
    let attempts = 0
    for (; attempts < 3; attempts += 1) {
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      for (let step = 1; step <= 12; step += 1) {
        await page.mouse.move(point.x + step * 12, point.y + Math.sin(step / 2) * 30)
      }
      await page.mouse.up()
      await page.waitForTimeout(400)
      after = await page.evaluate(INK)
      if (before && after && after.hash !== before.hash) break
    }
    report.check(
      'a trusted pointer stroke paints visible ink',
      Boolean(before && after && after.hash !== before.hash),
      `${signature(before)} → ${signature(after)} after ${Math.min(attempts + 1, 3)} stroke(s)`,
    )

    // The shared tool contract exposes the laser on the mathematics rail for
    // writers and pointer-only participants. Its responsive overflow copy
    // is hidden at this viewport, as is Excalidraw's native control.
    const railLaser = await page.locator('.math-toolbar button[aria-label="Laser pointer"]:visible').count()
    const nativeLaser = await page.locator('.excalidraw .ToolIcon__LaserPointer:visible, .excalidraw .dropdown-menu [data-testid="toolbar-laser"]:visible').count()
    report.check(
      "the writer has one visible laser control",
      railLaser === 1 && nativeLaser === 0,
      `${railLaser} rail and ${nativeLaser} native visible laser controls`,
    )

    // --------------------------------------------------------- wheel / trackpad
    const beforeWheel = await page.evaluate(INK)
    await page.mouse.move(700, 500)
    await page.mouse.wheel(0, -360)
    await page.waitForTimeout(400)
    const afterWheel = await page.evaluate(INK)
    const changed = Boolean(beforeWheel && afterWheel && afterWheel.hash !== beforeWheel.hash)
    report.check('wheel input zooms the board', changed, `${signature(beforeWheel)} → ${signature(afterWheel)}`)

    // --------------------------------------------- dialog, Escape, focus back
    // Activated from the keyboard: a mouse click does not focus a button in
    // WebKit, so a click would test a flow the teacher never uses and could not
    // tell a restored focus from a focus that never left <body>.
    await page.focus('button[aria-label="Add graph"]')
    await page.keyboard.press('Enter')
    await waitFor(page, 'document.querySelector(".add-graph-dialog[open]") !== null', 'the graph type picker')
    const opened = await page.evaluate(() => document.querySelector('.add-graph-dialog[open]') !== null)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    const closed = await page.evaluate(() => ({
      open: document.querySelector('.add-graph-dialog[open]') !== null,
      focus: document.activeElement?.getAttribute('aria-label') ?? '',
    }))
    report.check(
      'a dialog opens, Escape closes it and focus returns to its trigger',
      opened && !closed.open && closed.focus === 'Add graph',
      `focus: ${closed.focus || 'none'}`,
    )

    // ------------------------------------------------------ WebGL capability
    const webgl = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
    })
    report.check('WebKit exposes WebGL for 3D graphs', webgl, webgl ? 'webgl context available' : 'no webgl context in headless WebKit')

    // -------------------------------------------------- local persistence
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitFor(page, BOARD, 'the board after reload')
    await page.waitForTimeout(800)
    const reloaded = await page.evaluate(INK)
    // `before` is the signature of the empty board, so a reload that lost the
    // stroke would come back identical to it.
    report.check(
      'the drawn scene survives a reload',
      Boolean(before && reloaded && reloaded.hash !== before.hash),
      `blank ${signature(before)} → reloaded ${signature(reloaded)}`,
    )

    // ------------------------------------------------------ phone width, no overflow
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await phone.goto(`${stack.webUrl}/`, { waitUntil: 'domcontentloaded' })
    await phone.waitForTimeout(300)
    const overflow = await phone.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }))
    report.check('the landing page does not scroll sideways at 390px', overflow.width <= overflow.viewport + 1, `${overflow.width}px`)
    await phone.close()

    await runGraphInspectorFocus({stack,browser})
    report.check('managed WebKit returns inspector focus and scrolls a real overflowing graph result', true)

    report.check('no uncaught script error during the WebKit pass', errors.length === 0, errors[0] ?? '')
  } finally {
    try {
      await browser?.close()
    } finally {
      await stack.stop()
    }
  }

  const failed = results.filter((item) => !item.ok)
  console.log(`\n${results.length - failed.length}/${results.length} WebKit checks passed`)
  process.exit(failed.length === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
