/** Real workspace screenshots and geometric checks against isolated classroom sessions. */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, REPO_ROOT } from './lib/stack.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH = join(FRONTEND_DIR, '.pw-browsers')
const { chromium, webkit } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const evidence = join(REPO_ROOT, 'docs/evidence/m8-s4')
const stack = new Stack()
const base = { width: 1440, height: 900 }
const widths = [390, 768, 1024, 1280, 1440]
const modes = ['host', 'writer', 'highlight-only', 'read-only']

async function drawHighlight(page, from, to, selector) {
  const strokes = page.locator(selector)
  const before = await strokes.count()
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  const path = strokes.nth(before)
  await path.waitFor()
  assert.equal(await path.getAttribute('stroke'), '#06b6d4')
  assert.equal(await path.getAttribute('stroke-width'), '22')
}

async function createGraph(page, kind) {
  await page.getByRole('button', { name: 'Add graph', exact: true }).click()
  await page.locator('.add-graph-option').filter({ hasText: kind }).click()
  if (kind === '3D scene') await page.locator('.editor-choice').filter({ hasText: 'Surface' }).first().click()
  await page.getByRole('button', { name: 'Add to board', exact: true }).click()
}

async function setTheme(page, theme) {
  if (await page.locator('html').getAttribute('data-theme') === theme) return
  await page.locator('.classroom-header-menu > summary').click()
  await page.getByRole('button', { name: `Switch to ${theme} theme` }).click()
  await page.locator('.classroom-header-menu > summary').click()
}

async function openBoardMenu(page) {
  await page.getByRole('button', { name: 'Board menu', exact: true }).click()
  await page.getByText('Find on canvas…', { exact: true }).waitFor()
}

async function geometry(page) {
  return page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.math-toolbar button, .App-toolbar-container label, .workspace-board-menu-trigger')].filter((element) => element.getBoundingClientRect().width && element.getBoundingClientRect().height && getComputedStyle(element).visibility !== 'hidden').map((element) => {
      const r = element.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return { label: element.getAttribute('aria-label') || element.getAttribute('title') || element.querySelector('input')?.dataset.testid, x: r.x, y: r.y, right: r.right, bottom: r.bottom, hit: Boolean(hit && (element.contains(hit) || hit.contains(element))) }
    })
    return { width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth + 1, boxes }
  })
}

async function capture(page, engine, mode, state, theme, width, check = true) {
  await page.waitForTimeout(160)
  const metrics = await geometry(page)
  await page.screenshot({ path: join(evidence, `${engine}-${mode}-${state}-${theme}-${width}.png`) })
  if (check) {
    assert.equal(metrics.overflow, false, JSON.stringify(metrics))
    const clipped = metrics.boxes.filter((b) => b.x < -1 || b.right > metrics.width + 1 || b.y < -1 || b.bottom > metrics.height + 1 || !b.hit)
    assert.deepEqual(clipped, [], `${state} ${theme} ${width}: ${JSON.stringify(clipped)}`)
  }
  console.log(`PASS ${engine}/${mode}/${state}/${theme}/${width}`)
}

try {
  await mkdir(evidence, { recursive: true })
  await stack.start({ frontendMode: 'preview' })
  const users = await Promise.all(modes.map((mode) => apiRequest(stack.apiUrl, 'POST', '/auth/register', { body: { name: mode, email: `${mode}@example.com`, password: 'Passw0rd!23' } })))
  const host = users[0]
  for (const [engine, launcher] of [['chromium', chromium], ['webkit', webkit]]) {
    if (process.env.S4_ENGINE && process.env.S4_ENGINE !== engine) continue
    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', { token: host.access_token, body: { name: 'Studio • Calculus class', subject: 'S4 workspace' } })
    for (let i = 1; i < users.length; i++) {
      const user = users[i]
      const invitation = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, { token: host.access_token, body: {} })
      await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: user.access_token, body: { token: invitation.token } })
      await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/members/${user.user.id}/admit`, { token: host.access_token, body: {} })
      await apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${user.user.id}/permissions`, { token: host.access_token, body: { can_write: i === 1, can_highlight: i !== 3 } })
    }
    const browser = await launcher.launch(engine === 'chromium' ? { channel: 'chrome', headless: true } : { headless: true })
    try {
      const pages = await Promise.all(users.map(async (user) => {
        const page = await browser.newPage({ viewport: base })
        await page.addInitScript((token) => localStorage.setItem('math-classroom-auth-token-v1', token), user.access_token)
        await page.goto(`${stack.webUrl}/classroom/${room.room_code}`)
        await page.getByText('Live', { exact: true }).waitFor({ timeout: 20000 })
        return page
      }))
      for (let i = 0; !process.env.S4_SKIP_SWEEP && i < pages.length; i++) {
        const page = pages[i]
        await page.locator('.math-toolbar').waitFor()
        const canWrite = i < 2
        const canHighlight = i < 3
        assert.equal(await page.getByRole('button', { name: 'Add graph', exact: true }).count(), canWrite ? 1 : 0)
        assert.equal(await page.getByRole('button', { name: 'Insert equation', exact: true }).count(), canWrite ? 1 : 0)
        assert.equal(await page.locator('.math-toolbar button[aria-label="Highlighter"]').count(), canHighlight ? 1 : 0)
        assert.equal(await page.locator('.math-toolbar button[aria-label="Laser pointer"]').count(), canHighlight ? 1 : 0)
        if (i >= 2) {
          await page.locator('.math-toolbar button[aria-label="Select"]').waitFor()
          await page.locator('.math-toolbar button[aria-label="Hand"]').waitFor()
          assert.equal(await page.locator('.math-toolbar button[aria-label="Eraser"]').count(), i === 2 ? 1 : 0)
        }
        if (i !== 0) {
          await openBoardMenu(page)
          assert.equal(await page.getByRole('button', { name: 'Clear board…' }).count(), 0)
          assert.equal(await page.getByRole('button', { name: 'Export board…' }).count(), 0)
          await page.keyboard.press('Escape')
        }
        for (const theme of ['light', 'dark']) {
          await page.setViewportSize(base)
          await setTheme(page, theme)
          for (const width of widths) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
            await capture(page, engine, modes[i], 'empty', theme, width)
          }
        }
      }
      const page = pages[0]
      await page.setViewportSize(base)
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.locator('label:has([data-testid="toolbar-freedraw"])').click()
        await page.locator('.App-mobile-menu .panelColumn').first().waitFor()
        await capture(page, engine, 'host', 'pen', theme, 390)
        await page.setViewportSize(base)
        for (const [tool, selector] of [['pen', 'label:has([data-testid="toolbar-freedraw"])'], ['rectangle', 'label:has([data-testid="toolbar-rectangle"])'], ['highlighter', '.math-toolbar button[aria-label="Highlighter"]']]) {
          await page.locator(selector).first().click()
          await page.waitForFunction((tool) => document.querySelector('.whiteboard')?.dataset.activeTool === tool, tool)
          await capture(page, engine, 'host', tool, theme, 1440)
          if (tool === 'pen') {
            const native = page.locator('.App-menu__left')
            await native.waitFor()
            const toggle = page.locator('.workspace-native-properties-toggle')
            await toggle.click()
            await native.waitFor({ state: 'hidden' })
            await page.waitForFunction(() => document.querySelector('.workspace-native-properties-toggle')?.getAttribute('aria-expanded') === 'false')
            await toggle.click()
            await page.waitForTimeout(200)
            const expanded = await toggle.getAttribute('aria-expanded')
            assert.equal(expanded, 'true', await page.locator('.whiteboard').getAttribute('class'))
            await native.waitFor()
          }
          if (tool === 'rectangle') {
            await page.mouse.move(920, 630)
            await page.mouse.down()
            await page.mouse.move(1060, 710, { steps: 12 })
            await page.mouse.up()
            await page.waitForFunction(() => document.querySelector('.whiteboard')?.dataset.activeTool === 'select')
            await page.locator('.App-menu__left').waitFor()
            await capture(page, engine, 'host', 'native-shape-selected', theme, 1440)
          }
        }
      }
      await page.getByRole('button', { name: 'Highlight color Cyan' }).click()
      await page.getByRole('group', { name: 'Highlight width' }).getByRole('button', { name: '22 px' }).click()
      await drawHighlight(page, { x: 1120, y: 680 }, { x: 1250, y: 710 }, '.highlight-overlay-svg [data-highlight-stroke-id]')
      await capture(page, engine, 'host', 'highlighter-width', 'dark', 1440)
      await createGraph(page, '2D graph')
      await page.locator('[data-laser-space="graph-data"]').waitFor()
      const plot2d = await page.locator('[data-laser-space="graph-data"]').boundingBox()
      await drawHighlight(page,
        { x: plot2d.x + plot2d.width * 0.35, y: plot2d.y + plot2d.height * 0.35 },
        { x: plot2d.x + plot2d.width * 0.60, y: plot2d.y + plot2d.height * 0.45 },
        '[data-my-highlight]')
      await page.locator('[data-graph-id]').first().getByRole('button', { name: 'Math tools' }).click()
      await page.locator('.workspace-object-properties .workspace-inspector-frame').waitFor()
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme)
        await capture(page, engine, 'host', '2d-stacked', theme, 1440)
        const contrast = await page.locator('.graph-math-empty').evaluate((element) => {
          const luminance = (color) => {
            const channels = color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number).map((value) => {
              const c = value / 255
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
            })
            return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
          }
          const fg = luminance(getComputedStyle(element).color)
          const bg = luminance(getComputedStyle(element.closest('.workspace-inspector-frame')).backgroundColor)
          return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
        })
        assert.ok(contrast >= 4.5, `math inspector explanation contrast ${contrast}:1 in ${theme}`)
        console.log(`PASS ${engine}/${theme} math inspector contrast ${contrast.toFixed(2)}:1`)
      }
      await createGraph(page, '3D scene')
      await page.locator('[data-laser-space="scene-view"]').waitFor()
      await page.locator('article[data-graph3d-status="ready"]').waitFor()
      const plot3d = await page.locator('[data-laser-space="scene-view"]').boundingBox()
      await drawHighlight(page,
        { x: plot3d.x + plot3d.width * 0.35, y: plot3d.y + plot3d.height * 0.45 },
        { x: plot3d.x + plot3d.width * 0.60, y: plot3d.y + plot3d.height * 0.55 },
        '[data-view-highlight]')
      await page.getByRole('button', { name: 'More 3D graph actions' }).click()
      await page.getByText('View properties', { exact: true }).click()
      await page.getByRole('button', { name: 'Sync view with everyone' }).waitFor()
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme)
        await capture(page, engine, 'host', '3d-stacked', theme, 1440)
      }
      await page.getByRole('button', { name: 'More 3D graph actions' }).click()
      await page.getByText('Expand to full screen', { exact: true }).click()
      await page.locator('.expanded-properties-anchor .workspace-inspector').waitFor()
      await page.locator('.expanded-view-tools').getByRole('button', { name: 'Pen', exact: true }).click()
      await page.locator('.expanded-properties-anchor').getByRole('combobox', { name: 'Stroke width' }).selectOption('4')
      await capture(page, engine, 'host', 'expanded-3d-properties', 'dark', 1440, false)
      await page.locator('.expanded-view-tools').getByRole('button', { name: 'Highlighter', exact: true }).click()
      await page.locator('[data-expanded-close]').click()
      await page.locator('.workspace-object-properties .workspace-inspector-frame').waitFor()
      // Drawing and graph sections collapse independently from the toolbar mode.
      await page.locator('.workspace-drawing-properties').getByRole('button', { name: 'Close inspector' }).click()
      await page.locator('.workspace-object-properties .workspace-inspector-frame').waitFor()
      assert.equal(await page.locator('.whiteboard').getAttribute('data-active-tool'), 'highlighter')
      await page.getByRole('button', { name: 'Drawing properties' }).click()
      await page.getByRole('button', { name: 'Hide properties' }).click()
      await page.locator('.workspace-inspector').waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Show properties' }).click()
      await page.locator('.workspace-inspector').waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('.workspace-inspector:visible .workspace-inspector-frame').first().waitFor({ timeout: 10000 })
      await page.waitForFunction(() => document.querySelector('.workspace-inspector')?.getBoundingClientRect().height > 40)
      await page.waitForTimeout(200)
      const dockMetrics = await page.locator('.workspace-inspector').evaluate((dock) => {
        const r = dock.getBoundingClientRect()
        const p = dock.parentElement.getBoundingClientRect()
        const style = getComputedStyle(dock)
        return { x: r.x, y: r.y, width: r.width, height: r.height, parent: dock.parentElement.className, parentBounds: [p.x, p.y, p.width, p.height], position: style.position, opacity: style.opacity, hit: document.elementFromPoint(r.x + 20, r.y + 20)?.className }
      })
      console.log('NARROW DOCK', JSON.stringify(dockMetrics))
      await capture(page, engine, 'host', 'narrow-stacked', 'dark', 390)
      assert.ok(dockMetrics.y >= 0 && dockMetrics.y + dockMetrics.height <= 844 && dockMetrics.height > 40, JSON.stringify(dockMetrics))
      const closeHit = await page.locator('.workspace-drawing-properties button[aria-label="Close inspector"]').evaluate((button) => {
        const box = button.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return { hit: Boolean(hit && button.contains(hit)), target: hit?.outerHTML.slice(0, 220) }
      })
      assert.equal(closeHit.hit, true, `mobile drawing properties must win hit tests above graphs: ${closeHit.target}`)
      await page.keyboard.press('Control+f')
      await page.getByPlaceholder('Search on canvas').fill('surface')
      await page.locator('.workspace-find-results button').first().click()
      await capture(page, engine, 'host', 'narrow-graph', 'dark', 390)
      await setTheme(page, 'light')
      await capture(page, engine, 'host', 'narrow-graph', 'light', 390)
      await page.setViewportSize(base)
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme)
        await page.getByRole('button', { name: /People \(/ }).click()
        await capture(page, engine, 'host', 'people', theme, 1440)
        await page.getByRole('button', { name: 'Actions for writer' }).click()
        const menu = page.locator('.row-menu-panel')
        await menu.waitFor()
        assert.equal(await menu.getByRole('button').evaluateAll((buttons) => buttons.every((button) => {
          const r = button.getBoundingClientRect()
          return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })), true, 'participant menu must win hit tests')
        await capture(page, engine, 'host', 'participant-menu', theme, 1440)
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: /People \(/ }).click()
        await openBoardMenu(page)
        await capture(page, engine, 'host', 'board-menu', theme, 1440, false)
        await page.getByText('Export board…', { exact: true }).click()
        await page.locator('.export-board-dialog[open]').waitFor()
        await capture(page, engine, 'host', 'export', theme, 1440, false)
        await page.keyboard.press('Escape')
        await page.locator('.export-board-dialog[open]').waitFor({ state: 'hidden' })
      }
      // Native text is searchable using the same actual product entry point.
      await page.locator('label:has([data-testid="toolbar-text"])').click()
      await page.mouse.click(930, 730)
      await page.keyboard.type('S4 native note')
      await page.keyboard.press('Escape')
      await openBoardMenu(page)
      await page.getByText('Find on canvas…', { exact: true }).click()
      await page.getByPlaceholder('Search on canvas').fill('S4 native note')
      await page.locator('.workspace-find-results button').filter({ hasText: 'S4 native note' }).waitFor()
      await page.getByPlaceholder('Search on canvas').fill('surface')
      await page.locator('.workspace-find-results button').first().click()
      await page.locator('.workspace-menu-dialog[open]').waitFor({ state: 'hidden' })
      await openBoardMenu(page)
      await page.getByRole('button', { name: 'Board settings', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Show canvas grid' }).check()
      await capture(page, engine, 'host', 'board-settings', 'dark', 1440, false)
      await page.getByRole('button', { name: 'Close', exact: true }).click()
      await openBoardMenu(page)
      await page.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click()
      await page.getByText('Insert equation / Add graph', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Close', exact: true }).click()
      await openBoardMenu(page)
      await page.getByText('Enter fullscreen', { exact: true }).click()
      await page.locator('.classroom-app.is-focus-mode').waitFor()
      await openBoardMenu(page)
      await page.getByText('Exit fullscreen', { exact: true }).click()
      await page.locator('.classroom-header').waitFor()
      await openBoardMenu(page)
      await page.getByText('Clear board…', { exact: true }).click()
      await page.locator('.clear-board-dialog[open]').waitFor()
      await capture(page, engine, 'host', 'clear-confirmation', 'dark', 1440, false)
      await page.keyboard.press('Escape')
      await page.locator('.clear-board-dialog[open]').waitFor({ state: 'hidden' })
      const restart = stack.restartBackend()
      await page.getByText('Reconnecting…', { exact: true }).first().waitFor({ timeout: 12000 })
      await capture(page, engine, 'host', 'reconnect', 'dark', 1440, false)
      await restart
      await page.getByText('Live', { exact: true }).waitFor({ timeout: 20000 })
    } finally { await browser.close() }
  }
} finally { await stack.stop() }
