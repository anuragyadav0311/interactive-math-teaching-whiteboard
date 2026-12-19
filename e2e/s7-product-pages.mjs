/** Directed M8.S7 acceptance: use real input and a production preview, isolated from any running app. */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, REPO_ROOT } from './lib/stack.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(FRONTEND_DIR, '.pw-browsers')
const { chromium, webkit } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const evidence = join(REPO_ROOT, 'docs/evidence/m8-s7')
const stack = new Stack()
const bgIs = (page, expected) => page.waitForFunction(
  color => getComputedStyle(document.querySelector('.room-delete-dialog .btn-danger')).backgroundColor === color,
  expected)
try {
  await mkdir(evidence, { recursive: true })
  await stack.start({ frontendMode: 'preview' })
  const user = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Room host', email: 's7-preview@example.com', password: 'ExamplePass123!' },
  })
  for (const [engine, launcher] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await launcher.launch(engine === 'chromium' ? { channel: 'chrome', headless: true } : { headless: true })
    try {
      for (const width of [390, 1440]) for (const theme of ['light', 'dark']) {
        const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } })
        try {
          await page.addInitScript(t => localStorage.setItem('math-classroom-theme', t), theme)
          const errors = []
          page.on('pageerror', e => errors.push(e.message))
          await page.goto(stack.webUrl)
          const title = page.getByRole('heading', { name: 'A shared space for mathematics.', exact: true })
          await title.waitFor()
          await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor()
          assert.equal(await page.title(), 'Home | InkPlot')
          assert.equal(await page.locator('.page-backdrop').count(), 1)
          assert.equal(await page.getByText('Write equations. Explore graphs. Solve problems together.').count(), 1)
          assert.ok(await page.getByRole('link', { name: 'Create a room', exact: true }).isVisible())
          assert.ok(await page.getByRole('link', { name: 'Join a room', exact: true }).isVisible())
          const metrics = await page.evaluate(() => ({
            loadMs: Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd),
            js: performance.getEntriesByType('resource').filter(r => /\.js$/.test(new URL(r.name).pathname)).map(r => ({ file: new URL(r.name).pathname.split('/').pop(), bytes: r.decodedBodySize })),
            fits: document.documentElement.scrollWidth <= innerWidth,
          }))
          assert.ok(metrics.fits)
          assert.ok(metrics.js.some(r => /^index-/.test(r.file)))
          assert.ok(!metrics.js.some(r => /ClassroomPage|DrawingToolsProvider|threeScene|excalidraw|katex|mermaid/i.test(r.file)))
          const slider = page.getByRole('slider', { name: 'Upper bound a' })
          await slider.focus(); await slider.press('End')
          await page.waitForFunction(() => document.querySelector('.hero-math-readout strong').textContent === '4.608')
          await slider.press('Home')
          await page.waitForFunction(() => document.querySelector('.hero-math-readout').textContent.includes('≈ 0.003'))
          const point = await page.locator('.hero-math-svg').evaluate(svg => {
            const tick = [...svg.querySelectorAll('.hero-axis-label')].find(t => t.textContent === '2' && t.getAttribute('text-anchor') === 'middle')
            const p = new DOMPoint(+tick.getAttribute('x'), +tick.getAttribute('y') - 18).matrixTransform(svg.getScreenCTM())
            return { x: p.x, y: p.y }
          })
          await page.mouse.click(point.x, point.y)
          await page.waitForFunction(() => document.querySelector('.hero-math-readout').textContent.includes('≈ 2.667'))
          await page.reload(); await title.waitFor()
          await page.getByRole('link', { name: 'Sign in', exact: true }).waitFor()
          await page.screenshot({ path: join(evidence, `home-public-${engine}-${theme}-${width}.png`), fullPage: true })
          await page.getByRole('link', { name: 'Create a room', exact: true }).click()
          await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
          assert.equal(new URL(page.url()).searchParams.get('next'), '/create')
          assert.deepEqual(errors, [])
          console.log('PASS public Home, keyboard/pointer integral, navigation, viewport and lazy loading', engine, width, theme, JSON.stringify(metrics))
        } finally { await page.close() }
      }
      const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', { token: user.access_token, body: { name: `S7 test ${engine}`, subject: 'Mathematics' } })
      const guest = await apiRequest(stack.apiUrl, 'POST', '/auth/register', { body: {
        name: 'Waiting participant', email: 's7-waiting-'+engine+'@example.com', password: 'ExamplePass123!',
      } })
      const invite = await apiRequest(stack.apiUrl, 'POST', '/rooms/'+room.id+'/invitations', { token: user.access_token, body: {} })
      await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: guest.access_token, body: { token: invite.token } })
      const participant = await browser.newPage()
      try {
        await participant.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), guest.access_token)
        await participant.goto(stack.webUrl+'/dashboard')
        await participant.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Dashboard' }).waitFor()
        // Linux and macOS use different system-font metrics. Exercise the
        // signed-in capsule (three links), not just the shorter public header.
        for (const width of [320, 360, 375, 390]) for (const px of [16, 18, 20]) {
          await participant.setViewportSize({ width, height: 844 })
          await participant.evaluate(n => { document.documentElement.style.fontSize = n+'px' }, px)
          const fits = await participant.locator('.site-header-inner').evaluate(header => {
            const capsule = header.getBoundingClientRect()
            return document.documentElement.scrollWidth <= innerWidth &&
              [...header.querySelectorAll('a, button')].every(el => {
                const r = el.getBoundingClientRect()
                return r.width >= 24 && r.height >= 24 && r.left >= capsule.left - 1 &&
                  r.right <= capsule.right + 1 && r.right <= innerWidth && r.left >= 0
              })
          })
          assert.ok(fits, engine+' signed-in navigation must fit and remain usable at '+width+'px / '+px+'px root')
        }
        await participant.evaluate(() => document.documentElement.style.removeProperty('font-size'))
        console.log('PASS signed-in product navigation: all links and theme control fit at 320/360/375/390px, including enlarged fonts', engine)
        const row = participant.getByRole('listitem').filter({ has: participant.getByRole('heading', { name: room.name }) })
        await row.getByText('Waiting for host', { exact: true }).waitFor()
        assert.equal(await row.getByRole('button', { name: /Room actions/ }).count(), 0)
        await row.getByRole('link', { name: 'Open waiting room' }).click()
        await participant.getByRole('heading', { name: 'Waiting for the host to let you in' }).waitFor()
        await apiRequest(stack.apiUrl, 'POST', '/rooms/'+room.id+'/members/'+guest.user.id+'/admit', { token: user.access_token })
        await participant.goto(stack.webUrl+'/dashboard')
        await row.getByText('Active', { exact: true }).waitFor()
        await row.getByRole('link', { name: 'Open room', exact: true }).waitFor()
        assert.equal(await row.getByRole('button', { name: /Room actions/ }).count(), 0)
        console.log('PASS waiting participant opens the waiting room; admitted participant gets direct Open room with no management menu', engine)
      } finally { await participant.close() }
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
      try {
        await page.addInitScript(token => { localStorage.setItem('math-classroom-auth-token-v1', token); localStorage.setItem('math-classroom-theme','dark') }, user.access_token)
        await page.goto(stack.webUrl + '/dashboard')
        const row = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: room.name }) })
        await row.getByRole('link', { name: 'Open room' }).waitFor()
        await row.getByRole('button', { name: 'Room actions for '+room.name }).click()
        await page.getByRole('menuitem', { name: 'Delete permanently' }).click()
        const dialog = page.getByRole('dialog')
        const button = dialog.locator('.btn-danger')
        assert.ok(await button.isDisabled())
        assert.ok((await dialog.innerText()).includes('stored image files'))
        await dialog.getByRole('checkbox').check()
        // Move away so this is genuinely the normal state.
        await page.mouse.move(1, 1)
        await bgIs(page, 'rgb(185, 28, 28)')
        assert.equal(await button.evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)')
        await dialog.getByRole('checkbox').focus()
        // On macOS, WebKit's default keyboard navigation uses Option+Tab for buttons.
        await page.keyboard.press(engine === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
        const focus = await button.evaluate(el => ({
          active: el === document.activeElement, keyboard: el.matches(':focus-visible'),
          outline: getComputedStyle(el).outlineStyle, focused: document.activeElement?.tagName,
        }))
        assert.ok(focus.active && focus.keyboard && focus.outline !== 'none', JSON.stringify(focus))
        await button.hover(); await bgIs(page, 'rgb(153, 27, 27)')
        let release
        const gate = new Promise(resolve => { release = resolve })
        await page.route('**/rooms/'+room.id+'/**', async route => {
          if (route.request().method() === 'POST') await gate
          await route.continue()
        })
        try {
          await page.mouse.down(); await bgIs(page, 'rgb(127, 29, 29)')
          await page.mouse.up()
          await page.getByRole('button', { name: 'Deleting…' }).waitFor()
          assert.ok(await button.isDisabled()); assert.equal(await button.getAttribute('aria-busy'), 'true')
        } finally { release() }
        await dialog.waitFor({ state: 'hidden' })
        await row.waitFor({ state: 'hidden' })
        console.log('PASS dark delete: disabled, normal, keyboard focus-visible, hover, pressed, busy and actual deletion',engine)
      } finally { await page.close() }
    } finally { await browser.close() }
  }
} finally { await stack.stop() }
