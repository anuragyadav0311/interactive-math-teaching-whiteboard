/** Actual pointer and keyboard Board menu actions on painted, overlapping content. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'

export async function runBoardMenuOverlap({ stack, browser, evidence, menuTabKey = 'Tab' }) {
  const actor = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Menu tester', email: 'board-menu-fixture@example.com', password: 'MenuFixture!2026' },
  })
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: actor.access_token, body: { name: 'Graph and Board controls', subject: 'Mathematics' },
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  let peer
  page.setDefaultTimeout(10000)
  const styleErrors = []
  page.on('pageerror', error => styleErrors.push(error.message))
  const trigger = page.getByRole('button', { name: 'Board menu', exact: true })
  const dropdown = page.locator('.workspace-board-menu[data-open=true] .workspace-board-menu-panel')
  const graph = page.locator('.graph3d-card')
  const fixturePath = '/rooms/' + room.id + '/lesson'
  const confirmLesson = async predicate => {
    for (let n = 0; n < 60; n++) {
      const result = await page.request.get(stack.apiUrl + fixturePath, {
        headers: { Authorization: 'Bearer ' + actor.access_token },
      })
      if (result.ok() && predicate(await result.json())) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('Could not confirm the expected saved lesson state')
  }
  const open = async () => {
    await trigger.click()
    await dropdown.waitFor()
  }
  const choose = async label => {
    await open()
    const item = dropdown.getByRole('button', { name: label, exact: true })
    await item.click()
    await dropdown.waitFor({ state: 'hidden' })
  }
  const dismiss = async mobile => {
    if (mobile) await trigger.click()
    else await page.keyboard.press('Escape')
    await dropdown.waitFor({ state: 'hidden' })
  }
  const closeDialog = async (name, close = 'Close') => {
    const dialog = page.getByRole('dialog', { name, exact: true })
    await dialog.getByRole('button', { name: close, exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  try {
    await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), actor.access_token)
    await page.goto(stack.webUrl + '/classroom/' + room.room_code)
    await page.getByText('Live', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add graph', exact: true }).click()
    await page.locator('.add-graph-option').filter({ hasText: '3D scene' }).click()
    await page.locator('.editor-choice').filter({ hasText: 'Surface' }).first().click()
    await page.getByRole('button', { name: 'Add to board', exact: true }).click()
    await graph.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
    const handle = graph.locator('.graph-drag-handle')
    const [card, start] = await Promise.all([graph.boundingBox(), handle.boundingBox()])
    assert.ok(card && start)
    const x = start.x + start.width / 2
    const y = start.y + start.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 70 - card.x, y + 185 - card.y, { steps: 22 })
    await page.mouse.up()
    await page.waitForFunction(() => document.querySelector('.graph3d-card.is-selected')?.getBoundingClientRect().left < 85)
    const touched = await graph.boundingBox()
    assert.ok(touched && Math.abs(touched.x - 70) < 8)
    await confirmLesson(lesson => lesson.graphs.length === 1)
    if (evidence) await mkdir(evidence, { recursive: true })

    for (const [size, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
      const mobile = size === 'phone'
      await page.setViewportSize({ width, height })
      if (mobile) await page.locator('.excalidraw--mobile').waitFor()
      for (const theme of ['light', 'dark']) {
        if (await page.locator('html').getAttribute('data-theme') !== theme) {
          await page.locator('.classroom-header-menu > summary').click()
          await page.getByRole('button', { name: 'Switch to ' + theme + ' theme', exact: true }).click()
          const expanded = page.locator('.classroom-header-menu[open] > summary')
          if (await expanded.count()) await expanded.click()
        }
        assert.equal(await page.locator('.whiteboard .math-toolbar:visible').count(), 1)
        assert.equal(await page.locator('.excalidraw .App-toolbar:visible:has([data-testid="toolbar-rectangle"])').count(), 1)
        await open()
        const hits = []
        for (const item of await dropdown.getByRole('button').all()) {
          await item.scrollIntoViewIfNeeded()
          hits.push(await item.evaluate(button => {
            const card = document.querySelector('.graph3d-card').getBoundingClientRect()
            const rect = button.getBoundingClientRect()
            const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
            return {
              label: button.textContent.trim(),
              behind: x >= card.left && x < card.right && y >= card.top && y < card.bottom,
              reachable: button.contains(document.elementFromPoint(x, y)),
            }
          }))
        }
        // Keep the original overlap evidence on desktop. The phone's new
        // bounded shelf may put commands below the moved graph, deliberately.
        if (!mobile) {
          for (const label of ['Keyboard shortcuts', 'Board settings', 'Clear board…']) {
            assert.ok(hits.find(item => item.label === label)?.behind, label + ' must be directly above the graph')
          }
        }
        assert.deepEqual(hits.filter(item => !item.reachable), [], size + ' ' + theme)
        if (evidence) await page.screenshot({ path: join(evidence, 'menu-fixed-' + size + '-' + theme + '.png') })
        await dismiss(mobile)

        await choose('Keyboard shortcuts')
        await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByText('Navigate the board').waitFor()
        await closeDialog('Keyboard shortcuts')

        await choose('Board settings')
        const grid = page.getByRole('checkbox', { name: 'Show canvas grid' })
        const original = await grid.isChecked()
        await grid.click()
        await closeDialog('Board settings')
        await choose('Board settings')
        assert.equal(await grid.isChecked(), !original)
        await grid.click()
        await closeDialog('Board settings')

        await choose('Clear board…')
        const clear = page.getByRole('dialog', { name: 'Clear the board?' })
        assert.equal(await clear.getByRole('button', { name: 'Clear board', exact: true }).isDisabled(), true)
        await closeDialog('Clear the board?', 'Cancel')
        await graph.waitFor()

        await choose('Find on canvas…')
        await page.getByPlaceholder('Search on canvas').fill('3D graph')
        await page.locator('.workspace-find-results button').filter({ hasText: '3D graph' }).waitFor()
        await closeDialog('Find on canvas')

        await choose('Export board…')
        await closeDialog('Export board', 'Cancel')
        console.log('PASS Board menu real hit targets and five dialog actions over graph:', size, theme)
      }
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('.excalidraw--mobile').waitFor({ state: 'detached' })
    // Verify keyboard order in the app-owned disclosure.
    await trigger.focus()
    await page.keyboard.press('Enter')
    await dropdown.waitFor()
    await page.keyboard.press(menuTabKey)
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes('Export board')), true)
    await page.keyboard.press('Escape')
    await dropdown.waitFor({ state: 'hidden' })
    await graph.getByRole('button', { name: 'More 3D graph actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'View properties', exact: true }).click()
    const inspectorClose = page.locator('.workspace-object-properties').getByRole('button', { name: 'Close inspector', exact: true })
    await inspectorClose.click()
    await inspectorClose.waitFor({ state: 'hidden' })
    // The graph's controls and the canvas still win pointer hits outside the chrome.
    await graph.getByRole('button', { name: 'Top view', exact: true }).click()
    assert.equal(await graph.getAttribute('data-graph3d-view'), 'top')
    const blank = await page.evaluate(() => ({
      free: document.elementFromPoint(950, 630)?.matches('canvas.excalidraw__canvas.interactive'),
    }))
    assert.equal(blank.free, true)
    await page.locator('label:has([data-testid="toolbar-rectangle"])').click()
    await page.mouse.move(950, 630)
    await page.mouse.down()
    await page.mouse.move(1070, 710, { steps: 10 })
    await page.mouse.up()
    await confirmLesson(lesson => lesson.elements.some(item => item.type === 'rectangle' && !item.isDeleted))

    await choose('Enter fullscreen')
    await page.locator('.classroom-app.is-focus-mode').waitFor()
    await open()
    const people = dropdown.getByRole('button', { name: /^(Show|Hide) people$/ })
    const peopleLabel = (await people.textContent()).trim()
    await people.click()
    await open()
    await dropdown.getByRole('button', { name: peopleLabel === 'Show people' ? 'Hide people' : 'Show people', exact: true }).click()
    await choose('Exit fullscreen')
    await page.locator('.classroom-app.is-focus-mode').waitFor({ state: 'detached' })

    await choose('Undo graph: move 3d graph')
    await page.waitForFunction(expected => Math.abs(document.querySelector('.graph3d-card').getBoundingClientRect().left - expected) < 8, card.x)
    await choose('Redo graph: move 3d graph')
    await page.waitForFunction(expected => Math.abs(document.querySelector('.graph3d-card').getBoundingClientRect().left - expected) < 8, touched.x)

    // A second signed-in host tab sees the real BOARD_CLEARED broadcast, while
    // the originating tab gets BOARD_ACK. Preserve just one disposable clear.
    peer = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    peer.on('pageerror', error => styleErrors.push(error.message))
    await peer.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), actor.access_token)
    await peer.goto(stack.webUrl + '/classroom/' + room.room_code)
    await peer.getByText('Live', { exact: true }).waitFor()
    const peerGraph = peer.locator('.graph3d-card')
    await peerGraph.waitFor()
    await open()
    await dropdown.getByRole('button', { name: 'Undo graph: move 3d graph', exact: true }).waitFor()
    await dismiss(false)
    await choose('Clear board…')
    const clear = page.getByRole('dialog', { name: 'Clear the board?' })
    await clear.getByRole('checkbox', { name: /I understand/ }).check()
    await clear.getByRole('button', { name: 'Clear board', exact: true }).click()
    await clear.waitFor({ state: 'hidden' })
    await graph.waitFor({ state: 'detached' })
    await peerGraph.waitFor({ state: 'detached' })
    await peer.getByText('The host cleared the board.', { exact: true }).waitFor()
    await confirmLesson(lesson => lesson.graphs.length === 0 && lesson.elements.every(item => item.isDeleted))
    await open()
    assert.equal(await dropdown.getByRole('button', { name: /^(Undo|Redo) graph:/ }).count(), 0)
    await dismiss(false)

    // Clearing also resets the usable graph history baseline: a graph created
    // afterwards is accepted in both browsers and is the sole durable graph.
    await page.getByRole('button', { name: 'Add graph', exact: true }).click()
    await page.locator('.add-graph-option').filter({ hasText: '2D graph' }).click()
    const newEditor = page.locator('dialog.graph-editor-dialog[open]')
    await newEditor.locator('input[id^="graph-expression-"]').first().fill('x^2')
    await newEditor.getByRole('button', { name: 'Add to board', exact: true }).click()
    await newEditor.waitFor({ state: 'hidden' })
    const freshGraph = page.locator('.graph-card:not(.graph3d-card)')
    await freshGraph.waitFor()
    const freshId = await freshGraph.getAttribute('data-graph-id')
    assert.ok(freshId)
    await peer.locator('.graph-card:not(.graph3d-card)').waitFor()
    assert.equal(await peer.locator('.graph-card:not(.graph3d-card)').getAttribute('data-graph-id'), freshId)
    await confirmLesson(lesson => lesson.graphs.length === 1 && lesson.graphs[0].id === freshId)

    assert.deepEqual(styleErrors, [])
    console.log('PASS Board menu keyboard travel, fullscreen/people, graph Undo/Redo, plot input, drawing and confirmed durable clear')
    console.log('PASS board clear resets graph Undo/Redo, reaches the second host tab, and admits the first fresh durable graph')
  } finally {
    await Promise.all([page.close(), peer?.close()])
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start()
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined,
      channel: process.env.CHROME_PATH ? undefined : 'chrome',
      headless: true,
    })
    await runBoardMenuOverlap({ stack, browser, evidence: process.env.INKPLOT_S9_MENU_EVIDENCE })
  } finally {
    await browser?.close()
    await stack.stop()
  }
}
