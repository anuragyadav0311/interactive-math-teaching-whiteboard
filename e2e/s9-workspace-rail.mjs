/** Real product regression for the responsive Board menu / properties rail. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

const viewports = [[1440, 900], [1280, 800], [768, 820], [390, 844]]
const closeEnough = (a, b) => Math.abs(a - b) <= 2

export async function runWorkspaceRail({ stack, browser, evidence, menuTabKey = 'Tab' }) {
  const actor = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Workspace tester', email: 'workspace-rail@example.com', password: 'WorkspaceFixture!2026' },
  })
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: actor.access_token, body: { name: 'Calculus studio', subject: 'Mathematics' },
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const trigger = page.getByRole('button', { name: 'Board menu', exact: true })
  const menu = page.getByRole('group', { name: 'Board menu', exact: true })
  const board = page.locator('.whiteboard')
  const dock = board.getByRole('complementary', { name: 'Properties', exact: true })
  const object = dock.locator('.workspace-object-properties .workspace-inspector-frame')
  const drawing = dock.locator('.workspace-drawing-properties .workspace-inspector-frame')
  const graph = board.locator('.graph-card:not(.graph3d-card)')
  const mathTools = graph.getByRole('button', { name: 'Math tools', exact: true })
  const active = async () => board.getAttribute('data-active-tool')
  const select = async name => {
    if (await active() === name) return
    if (name === 'highlighter') await page.getByRole('button', { name: 'Highlighter', exact: true }).click()
    else await page.locator('label:has([data-testid="toolbar-' + (name === 'pen' ? 'freedraw' : 'selection') + '"]):visible').first().click()
    await page.locator('.whiteboard[data-active-tool="' + name + '"]').waitFor()
  }
  const setTheme = async theme => {
    if (await page.locator('html').getAttribute('data-theme') === theme) return
    await page.locator('.classroom-header-menu > summary').click()
    await page.getByRole('button', { name: 'Switch to ' + theme + ' theme', exact: true }).click()
    await page.locator('html[data-theme="' + theme + '"]').waitFor()
    const expanded = page.locator('.classroom-header-menu[open] > summary')
    if (await expanded.count()) await expanded.click()
  }
  const isHit = locator => locator.evaluate(el => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return Boolean(hit && el.contains(hit))
  })
  const drawPoint = page => page.evaluate(() => {
    for (let y = Math.floor(innerHeight * .32); y < innerHeight - 72; y += 13) {
      for (let x = Math.floor(innerWidth * .58); x < innerWidth - 92; x += 17) {
        const a = document.elementFromPoint(x,y), b = document.elementFromPoint(x + 66,y + 24)
        if (a?.matches('canvas.excalidraw__canvas.interactive') && b === a) return {x,y}
      }
    }
    return null
  })
  const capture = async (prefix, label) => {
    if (evidence) await page.screenshot({ path: join(evidence, prefix + '-' + label + '.png'), animations: 'disabled' })
  }
  try {
    if (evidence) await mkdir(evidence, { recursive: true })
    await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), actor.access_token)
    await page.goto(stack.webUrl + '/classroom/' + room.room_code)
    await page.getByText('Live', { exact: true }).waitFor()
    await trigger.waitFor()
    assert.equal(await trigger.evaluate(button => {
      const r = button.getBoundingClientRect()
      const target = document.elementFromPoint(r.right + 34, r.y + r.height / 2)
      return Boolean(target?.matches('canvas.excalidraw__canvas.interactive'))
    }), true, 'blank space beside the desktop trigger stays click-through to the board')
    await page.getByRole('button', { name: 'Add graph', exact: true }).click()
    await page.locator('.add-graph-option').filter({ hasText: '2D graph' }).click()
    const editor = page.locator('dialog.graph-editor-dialog[open]')
    await editor.locator('input[id^="graph-expression-"]').first().fill('x^2-2')
    await editor.getByRole('button', { name: 'Add to board', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await graph.waitFor()
    const save = page.getByRole('button', { name: 'Save now', exact: true })
    if (await save.isVisible() && await save.isEnabled()) await save.click()
    await page.locator('.lesson-save-dot.dot-saved, .lesson-save-dot.dot-loaded').waitFor()
    for (const [width, height] of viewports) {
      await page.setViewportSize({ width, height })
      if (width === 390) await page.locator('[data-workspace-rail=mobile]').waitFor()
      else await page.locator('[data-workspace-rail=desktop]').waitFor()
      for (const theme of ['light', 'dark']) {
        await setTheme(theme)
        await select('select')
        if (await drawing.isVisible()) await drawing.getByRole('button', { name: 'Close inspector', exact: true }).click()
        if (!await object.isVisible()) await mathTools.click()
        await object.waitFor()

        for (const context of ['graph', 'drawing']) {
          if (context === 'drawing') {
            await object.getByRole('button', { name: 'Close inspector', exact: true }).click()
            await select('highlighter')
            if (width === 390) {
              // The Highlighter now makes room to draw on phones. Reopen the
              // existing drawer explicitly to test its placement and controls.
              await page.getByRole('button', { name: 'Show properties', exact: true }).click()
            }
            await drawing.waitFor()
          }
          assert.equal(await dock.count(), 1)
          assert.equal(await page.getByRole('button', { name: 'Board menu', exact: true }).count(), 1)
          assert.equal(await menu.count(), 0, 'closed commands are not exposed to the accessibility tree')
          const scope = context === 'graph' ? object : drawing
          const activeTab = context === 'graph' ? await object.getByRole('tab', { selected: true }).textContent() : null
          const handle = await scope.elementHandle()
          await dock.evaluate(element => { element.scrollTop = 0 })
          const prefix = [width, theme, context].join('-')
          const closed = await dock.boundingBox()
          assert.ok(closed)
          await capture(prefix, 'closed')
          await trigger.click()
          await menu.waitFor()
          assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
          const [opened, commands] = await Promise.all([dock.boundingBox(), menu.boundingBox()])
          assert.ok(opened && commands)
          assert.ok(opened.y > closed.y + 50, 'dock moves downward: ' + prefix)
          assert.ok(commands.y + commands.height <= opened.y + .5, 'no overlap: ' + prefix)
          assert.ok(opened.y + opened.height <= height + .5 && opened.height > 48, 'usable scroll viewport: ' + prefix)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
          assert.equal(await scope.evaluate((current, before) => current === before, handle), true, 'same inspector DOM node')
          if (activeTab) assert.equal(await object.getByRole('tab', { selected: true }).textContent(), activeTab)
          assert.equal(await page.locator('.workspace-board-menu-reveal').evaluate(el => getComputedStyle(el).transitionDuration), '0s')
          await capture(prefix, 'open')

          if (width === 390 && context === 'drawing') {
            const last = menu.getByRole('button', { name: 'Clear board…', exact: true })
            const menuRect = await menu.boundingBox()
            await page.mouse.move(menuRect.x + menuRect.width * .8, menuRect.y + menuRect.height * .8)
            await page.mouse.wheel(0, 450)
            await page.waitForFunction(el => el.scrollTop > 0, await menu.elementHandle())
            assert.equal(await isHit(last), true, 'the last Board action is reachable by scrolling')
            const selected = drawing.getByRole('button', { name: '22 px', exact: true })
            await selected.scrollIntoViewIfNeeded()
            assert.equal(await isHit(selected), true, 'drawing width remains reachable with the Board menu open')
            await selected.click()
            assert.equal(await selected.getAttribute('aria-pressed'), 'true')
            assert.equal(await trigger.getAttribute('aria-expanded'), 'true', 'using a property does not collapse the rail')
            if (evidence) await capture(prefix, 'open-scrolled')
          }
          // Reach the commands' first item by real keyboard, then close only
          // the disclosure. The inspector and its settings must stay put.
          await trigger.focus()
          await page.keyboard.press(menuTabKey)
          assert.equal(await menu.getByRole('button', { name: 'Export board…', exact: true }).evaluate(el => document.activeElement === el), true)
          await page.keyboard.press('Escape')
          assert.equal(await trigger.evaluate(el => document.activeElement === el && el.getAttribute('aria-expanded') === 'false'), true)
          const restored = await dock.boundingBox()
          assert.ok(restored && closeEnough(restored.y, closed.y), 'dock restores baseline: ' + prefix)
          assert.equal(await scope.evaluate((current, before) => current === before, handle), true)
          await handle.dispose()
          console.log('PASS workspace rail flows without overlap and keeps inspector state:', prefix)
        }
      }
    }

    // Native drawing controls are still the vendor live tree, not a duplicate
    // custom UI. The menu must not switch away from its mobile style state.
    await page.setViewportSize({ width: 390, height: 550 })
    await select('pen')
    const native = page.locator('.App-mobile-menu:visible')
    await native.waitFor()
    const nativeMount = await native.elementHandle()
    const before = await native.boundingBox()
    await trigger.click()
    await menu.waitFor()
    const [after, commands] = await Promise.all([native.boundingBox(), menu.boundingBox()])
    assert.ok(before && after && commands && after.y > before.y + 30 && after.y >= commands.y + commands.height)
    assert.equal(await native.evaluate((current, original) => current === original, nativeMount), true)
    assert.equal(await active(), 'pen')
    await nativeMount.dispose()
    // A real canvas stroke still starts outside the chrome.
    let point = await drawPoint(page)
    if (!point) {
      // The test graph fills most of this particular short phone. Widen the
      // same board with the same active pen and disclosure to reach blank canvas.
      await page.setViewportSize({ width: 768, height: 820 })
      await page.locator('[data-workspace-rail=desktop]').waitFor()
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
      point = await drawPoint(page)
    }
    assert.ok(point, 'canvas remains a click-through target outside the rail')
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.mouse.move(point.x + 66, point.y + 24, { steps: 14 })
    await page.mouse.up()
    await page.waitForFunction(el => el.getAttribute('aria-expanded') === 'false', await trigger.elementHandle())
    assert.equal(await active(), 'pen')
    const lessonUrl = stack.apiUrl + '/rooms/' + room.id + '/lesson'
    let savedStroke = false
    for (let i = 0; i < 70 && !savedStroke; i++) {
      const response = await page.request.get(lessonUrl, { headers: { Authorization: 'Bearer ' + actor.access_token } })
      savedStroke = response.ok() && (await response.json()).elements.some(el => el.type === 'freedraw' && !el.isDeleted)
      if (!savedStroke) await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.ok(savedStroke, 'a real drawn stroke was saved without changing the tool')
    console.log('PASS short phone preserves native pen controls; the real canvas stroke persists')

    // Check the browser's actual CSS transition at an intermediate point
    // without turning dropped frames on a busy CI machine into a failure.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('[data-workspace-rail=desktop]').waitFor()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await select('highlighter')
    await drawing.waitFor()
    await page.waitForFunction(() => {
      const reveal = document.querySelector('.workspace-board-menu-reveal')
      return matchMedia('(prefers-reduced-motion: no-preference)').matches &&
        reveal && parseFloat(getComputedStyle(reveal).transitionDuration) > 0
    })
    const motion = await trigger.evaluate(async element => {
      const inspect = document.querySelector('.workspace-inspector')
      const reveal = document.querySelector('.workspace-board-menu-reveal')
      const before = inspect.getBoundingClientRect().top
      // Read the initially closed physical layout before opening.
      const closedHeight = reveal.getBoundingClientRect().height
      element.click()
      await new Promise(resolve => requestAnimationFrame(resolve))
      const animation = reveal.getAnimations().find(item => item.transitionProperty === 'grid-template-rows')
      if (!animation) return { before, closedHeight, state:element.getAttribute('aria-expanded'), missingTransition:true }
      animation.pause()
      const duration = Number(animation.effect.getTiming().duration)
      animation.currentTime = duration / 3
      const middle = inspect.getBoundingClientRect().top
      animation.finish()
      const after = inspect.getBoundingClientRect().top
      return { before, middle, after, closedHeight, duration }
    })
    assert.ok(motion.closedHeight < 1 && motion.duration >= 80 && motion.after > motion.before + 50 &&
      motion.middle > motion.before + 2 && motion.middle < motion.after - 2, JSON.stringify(motion))
    await page.keyboard.press('Escape')
    assert.deepEqual(errors, [])
    console.log('PASS normal motion moves through intermediate layout positions; reduced motion does not animate')

    // A writer is not an owner; a viewer still has the Board announcement
    // and navigation actions. The moved menu must not alter either role.
    for (const [role, canWrite] of [['viewer', false], ['writer', true]]) {
      const participant = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
        body: { name: 'Rail ' + role, email: 'workspace-rail-' + role + '@example.com', password: 'WorkspaceFixture!2026' },
      })
      const invitation = await apiRequest(stack.apiUrl, 'POST', '/rooms/' + room.id + '/invitations', {
        token: actor.access_token, body: {},
      })
      await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
        token: participant.access_token, body: { token: invitation.token },
      })
      const member = '/rooms/' + room.id + '/members/' + participant.user.id
      await apiRequest(stack.apiUrl, 'POST', member + '/admit', { token: actor.access_token, body: {} })
      await apiRequest(stack.apiUrl, 'PATCH', member + '/permissions', {
        token: actor.access_token, body: { can_write: canWrite, can_highlight: canWrite },
      })
      const peer = await browser.newPage({ viewport: { width: 390, height: 844 } })
      try {
        await peer.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), participant.access_token)
        await peer.goto(stack.webUrl + '/classroom/' + room.room_code)
        await peer.getByText('Live', { exact: true }).waitFor()
        await peer.getByRole('button', { name: 'Board menu', exact: true }).click()
        const options = peer.getByRole('group', { name: 'Board menu', exact: true })
        await options.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).waitFor()
        assert.equal(await options.getByRole('button', { name: /Export board|Clear board|Undo graph/ }).count(), 0)
        assert.equal(await peer.getByRole('button', { name: 'Add graph', exact: true }).count(), canWrite ? 1 : 0)
      } finally { await peer.close() }
    }
    console.log('PASS mobile writer and read-only roles keep navigation without host-only Board actions')
  } finally { await page.close() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium, webkit } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start()
    browser = process.env.INKPLOT_RAIL_BROWSER === 'webkit'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({
        executablePath: process.env.CHROME_PATH || undefined,
        channel: process.env.CHROME_PATH ? undefined : 'chrome', headless: true,
      })
    await runWorkspaceRail({ stack, browser, evidence: process.env.INKPLOT_RAIL_EVIDENCE,
      menuTabKey: process.env.INKPLOT_RAIL_BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab' })
  } finally { await browser?.close(); await stack.stop() }
}
