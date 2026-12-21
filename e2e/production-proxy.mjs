/** Actual Nginx + production FastAPI bundle + Postgres, normal browser flows. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { FRONTEND_DIR, apiRequest } from './lib/stack.mjs'
import { checkRoomEntryCancel } from './room-entry-navigation.mjs'

const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const origin = process.env.INKPLOT_PROXY_E2E_ORIGIN
assert.ok(origin && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin), 'specify the disposable loopback Compose fixture')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
})
const check = (p, name) => p.getByRole('button', { name, exact: true })
const live = p => p.getByText('Live', { exact: true }).waitFor()
const PW = 'ProxyFixturePass!2026'
let watchdog
try {
  watchdog = setTimeout(() => void browser.close(), 120_000).unref()
  const host = await browser.newPage({ viewport: { width: 1366, height: 850 }, acceptDownloads: true })
  const guest = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  const login = async (page, email) => {
    await page.locator('#auth-email').fill(email)
    await page.locator('#auth-password').fill(PW)
    await check(page, 'Sign In').click()
  }
  const assertHeaders = response => {
    assert.equal(response.status(), 200)
    const h = response.headers()
    assert.equal(h['referrer-policy'], 'no-referrer')
    assert.equal(h['cross-origin-opener-policy'], 'same-origin')
    assert.equal(h['cross-origin-resource-policy'], 'same-origin')
    assert.equal(h['x-frame-options'], 'DENY')
    assert.equal(h['x-content-type-options'], 'nosniff')
    assert.match(h['permissions-policy'], /camera=\(\), microphone=\(\)/)
    assert.match(h['content-security-policy'], /frame-ancestors 'none'/)
    assert.match(h['content-security-policy'], /worker-src 'self' blob: data:/)
    assert.ok(h['content-security-policy'].includes(origin.replace(/^http/, 'ws')))
    assert.doesNotMatch(h['content-security-policy'], /'unsafe-eval'/)
  }

  assertHeaders(await host.goto(origin))
  await host.getByRole('heading', { name: 'A shared space for mathematics.' }).waitFor()
  assertHeaders(await host.goto(origin + '/login'))
  await host.getByRole('tab', { name: 'Register' }).click()
  await host.locator('#auth-name').fill('Proxy Host')
  await host.locator('#auth-email').fill('proxy-host@example.com')
  await host.locator('#auth-password').fill(PW)
  await check(host, 'Create Account').click()
  await host.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor()

  await checkRoomEntryCancel(host, {
    path: origin + '/create', apiPath: '/rooms', label: 'Create & Enter Room',
    fill: () => host.locator('#room-title').fill('Canceled destination'),
  })
  await host.getByText('Canceled destination', { exact: true }).waitFor()
  console.log('PASS late Create response stays on Dashboard and preserves the created room')

  await host.goto(origin + '/create')
  await host.locator('#room-title').fill('Proxy fixture')
  await check(host, 'Create & Enter Room').click()
  await live(host)
  await host.getByRole('button', { name: /Invite people to Proxy fixture/ }).first().click()
  const dialog = host.locator('dialog.invite-dialog[open]')
  await check(dialog, 'Create link').click()
  const invitePath = new URL(await dialog.locator('textarea').inputValue()).pathname
  await host.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  assertHeaders(await guest.goto(origin + invitePath))
  await login(guest, 'proxy-guest@example.com')
  await check(guest, 'Join Room').waitFor()
  await checkRoomEntryCancel(guest, {
    path: origin + invitePath, apiPath: '/rooms/join', label: 'Join Room',
  })
  console.log('PASS late Join response stays on Dashboard')
  await guest.goto(origin + invitePath)
  await check(guest, 'Join Room').click()
  await guest.getByRole('heading', { name: 'Waiting for the host to let you in' }).waitFor()
  await host.getByRole('button', { name: /People/ }).first().click()
  await check(host, 'Admit Proxy Guest').click()
  await live(guest)
  await host.keyboard.press('Escape')
  console.log('PASS real invite deep link, sign-in, admission and WebSocket readiness via Nginx')

  await check(host, 'Insert equation').click()
  const eq = host.locator('dialog.equation-editor-dialog[open]')
  await check(eq, 'Show keyboard').click()
  // New drafts are prefilled with a sample. Test the exact expression that
  // the durable readback below expects, not a digit added to that sample.
  await eq.locator('#equation-raw-latex').fill('')
  await eq.locator('.MLK__layer.is-visible [data-keycap-value="7"]').click()
  await host.waitForFunction(() => document.querySelector('#equation-raw-latex')?.value === '7')
  await check(eq, 'Add to Board').last().click()
  await eq.waitFor({ state: 'hidden' })
  await guest.locator('.equation-card').filter({ hasText: '7' }).waitFor()
  const code = decodeURIComponent(new URL(host.url()).pathname.split('/').at(-1))
  const credential = await host.evaluate(() => localStorage.getItem('math-classroom-auth-token-v1'))
  assert.ok(credential)
  let saved = false
  for (let i = 0; i < 70 && !saved; i++) {
    const lesson = await apiRequest(origin, 'GET', '/rooms/' + encodeURIComponent(code) + '/lesson', {
      token: credential,
    }).catch(error => {
      if (error.message.endsWith('HTTP 404.')) return null
      throw error
    })
    saved = Boolean(lesson?.equations?.some(equation => equation.latex === '7'))
    if (!saved) await new Promise(resolve => setTimeout(resolve, 250))
  }
  assert.equal(saved, true, 'the shared equation must land in Postgres')
  await guest.reload()
  await live(guest)
  await guest.locator('.equation-card').filter({ hasText: '7' }).waitFor()
  const missing = await guest.request.get(origin + '/rooms/no-route-here/unknown')
  assert.equal(missing.status(), 404)
  assert.match(missing.headers()['content-type'], /application\/json/)
  console.log('PASS MathLive input, durable peer edit/reload and JSON API 404')
} finally {
  clearTimeout(watchdog)
  await browser.close()
}
