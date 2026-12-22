/**
 * M8.U2 — navigation and framing, measured rather than asserted.
 *
 * Two defects are covered here, both reported from use rather than found by a
 * unit test:
 *
 * - **Orthographic zoom did nothing.** Zoom dollies the camera, and an
 *   orthographic camera's apparent scale lives entirely in its frustum, which
 *   was rebuilt only on resize. Five wheel zoom-ins moved 31 078 painted pixels
 *   to 31 081 — antialiasing noise — while the same gesture in perspective moved
 *   22 416 to 33 807.
 * - **Fit distorted the slope.** The window was set from the declared domain and
 *   the content's height, then stretched independently across a plot that is not
 *   square, so `y = x` was drawn at about 0.63 instead of 1.
 *
 * Both are checked on the rendered result: painted pixels for the zoom, and the
 * view/plot the card reports for the slope.
 */

import { PageSession } from './lib/cdp.mjs'
import { inkStats } from './lib/pixels.mjs'
import { clickCardMenu, waitForConfirmedLesson } from './lib/pageHelpers.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'

async function newRoom(stack, token, name) {
  return apiRequest(stack.apiUrl, 'POST', '/rooms', { token, body: { name } })
}

async function openBoard(stack, token, roomCode) {
  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await page.navigate(`${stack.webUrl}/`)
  await page.evaluate(`localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`)
  await page.navigate(`${stack.webUrl}/classroom/${roomCode}`)
  await page.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', { label: 'the board' })
  await sleep(900)
  return page
}

async function add2DGraph(page, expression) {
  const before = await page.evaluate('document.querySelectorAll("[data-graph-id]").length')
  await page.evaluate(`(() => {
    // One entry point since M8.U3; the name does not change with the card count.
    const b = document.querySelector('button[aria-label="Add graph"]')
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', { label: 'the graph type picker' })
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('.add-graph-option')).find((x) => (x.textContent || '').includes('2D graph'))
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector("dialog[open] .graph-editor-surface") !== null', { label: 'the graph editor' })
  await sleep(450)
  await page.evaluate(`(() => {
    const input = document.querySelector('dialog[open] input[id^="graph-expression"]')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(expression)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await sleep(300)
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').trim() === 'Add to board')
    if (b) b.click()
  })()`)
  // One more than before, not "exactly one": the second call would otherwise be
  // satisfied by the card the first call already added.
  await page.waitFor(`document.querySelectorAll("[data-graph-id]").length === ${before + 1}`, {
    label: `card ${before + 1} for y = ${expression}`,
  })
  await sleep(1_200)
}

async function add3DSurface(page) {
  await page.evaluate(`(() => {
    const b = document.querySelector('button[aria-label="Add graph"]')
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', { label: 'the graph type picker' })
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('.add-graph-option')).find((x) => (x.textContent || '').includes('3D scene'))
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector("dialog[open] .graph-editor-surface") !== null', { label: 'the 3D editor' })
  await sleep(650)
  // M8.U3: an empty scene opens on the object picker.
  await page.evaluate(`(() => {
    const choice = Array.from(document.querySelectorAll('dialog .editor-choice')).find(
      (node) => (node.querySelector('.editor-choice-name')?.textContent || '').trim() === 'Surface',
    )
    if (choice) choice.click()
  })()`)
  await sleep(350)
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').trim() === 'Add to board')
    if (b) b.click()
  })()`)
  await page.waitFor('document.querySelector("[data-graph3d-card]") !== null', { label: 'the 3D card' })
  await sleep(2_200)
}

const projectionLabel = (page) => page.evaluate(`document.querySelector('[data-graph3d-card]')?.dataset.graph3dProjection || 'none'`)

async function toggleProjection(page) {
  await clickCardMenu(page, 'View properties')
  const selector = '.workspace-object-properties button[aria-label="Switch to orthographic"]'
  await page.waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, { label: 'the 3D View projection control' })
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  await page.waitFor(`document.querySelector('[data-graph3d-card]')?.dataset.graph3dProjection === 'orthographic'`, { label: 'the actual rendered camera projection' })
}

export async function runNavigationSuite({ stack, report }) {
  const stamp = Date.now()
  const host = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Nav Host', email: `nav-${stamp}@example.com`, password: 'Passw0rd!23' },
  })
  const token = host.access_token

  // ------------------------------------------------ 3D zoom moves the picture
  {
    const room = await newRoom(stack, token, '3D zoom')
    const page = await openBoard(stack, token, room.room_code)
    try {
      await add3DSurface(page)
      const clip = await page.evaluate(`(() => {
        const canvas = document.querySelector('[data-graph3d-card] canvas')
        const box = canvas.getBoundingClientRect()
        return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) }
      })()`)
      const centre = { x: clip.x + Math.round(clip.w / 2), y: clip.y + Math.round(clip.h / 2) }

      const zoomIn = async (steps) => {
        for (let index = 0; index < steps; index += 1) {
          await page.wheel(centre.x, centre.y, -120)
          await sleep(130)
        }
        await sleep(700)
      }

      // Perspective first: the control case.
      const perspBefore = await inkStats(page, clip)
      await zoomIn(5)
      const perspAfter = await inkStats(page, clip)
      report.check(
        'perspective zoom changes the projected size',
        Math.abs(perspAfter.ink - perspBefore.ink) / Math.max(1, perspBefore.ink) > 0.05,
        `${perspBefore.ink} → ${perspAfter.ink} painted pixels`,
      )

      // Then orthographic, which used to be a no-op.
      await toggleProjection(page)
      await sleep(900)
      const orthoLabel = await projectionLabel(page)
      const orthoBefore = await inkStats(page, clip)
      await zoomIn(5)
      const orthoAfter = await inkStats(page, clip)
      report.check(
        'the card is actually in orthographic projection',
        orthoLabel === 'orthographic',
        `rendered camera projection is "${orthoLabel}"`,
      )
      report.check(
        'orthographic zoom changes the projected size',
        Math.abs(orthoAfter.ink - orthoBefore.ink) / Math.max(1, orthoBefore.ink) > 0.05,
        `${orthoBefore.ink} → ${orthoAfter.ink} painted pixels`,
      )

      // And it is reversible: zooming back out returns to about where it started.
      for (let index = 0; index < 5; index += 1) {
        await page.wheel(centre.x, centre.y, 120)
        await sleep(130)
      }
      await sleep(700)
      const orthoBack = await inkStats(page, clip)
      report.check(
        'orthographic zoom is reversible',
        Math.abs(orthoBack.ink - orthoBefore.ink) / Math.max(1, orthoBefore.ink) < 0.12,
        `${orthoAfter.ink} → ${orthoBack.ink} painted pixels (started at ${orthoBefore.ink})`,
      )

      // The visible control reaches the same renderer method as the wheel.
      const beforeButton = await inkStats(page, clip)
      await page.evaluate(`document.querySelector('[aria-label="Zoom in"]')?.click()`)
      await sleep(500)
      await page.evaluate(`document.querySelector('[aria-label="Zoom in"]')?.click()`)
      await sleep(700)
      const afterButton = await inkStats(page, clip)
      report.check(
        'the visible zoom button zooms the 3D card',
        Math.abs(afterButton.ink - beforeButton.ink) / Math.max(1, beforeButton.ink) > 0.05,
        `${beforeButton.ink} → ${afterButton.ink} painted pixels`,
      )

      // And the Fit control brings it back to a framed view.
      await page.evaluate(`document.querySelector('[aria-label="Fit the 3D scene to its range"]')?.click()`)
      await sleep(800)
      const afterFit = await inkStats(page, clip)
      report.check(
        'the Fit control reframes the 3D scene',
        afterFit.ink !== afterButton.ink,
        `${afterButton.ink} → ${afterFit.ink} painted pixels`,
      )
    } finally {
      await page.close()
    }
  }

  // -------------------------------------------------- 2D Fit keeps the slope
  {
    // One room for all four curves. Each card carries its own window and its own
    // Fit button, and a fresh room per case cost a page load each — enough, with
    // the rest of the suite, to push the run past its time budget.
    const room = await newRoom(stack, token, 'Fit slopes')
    const page = await openBoard(stack, token, room.room_code)
    try {
      const cases = [
        { expression: 'x', slope: 1 },
        { expression: '2x', slope: 2 },
        { expression: '0.5x', slope: 0.5 },
        { expression: '20x', slope: 20 },
      ]
      for (const item of cases) await add2DGraph(page, item.expression)
      await sleep(1_200)

      const cardIndex = (expression) => `(() => {
        const cards = Array.from(document.querySelectorAll('[data-graph-id]'))
        return cards.findIndex((card) => (card.getAttribute('aria-label') || '').includes(${JSON.stringify(`y = ${expression}`)}))
      })()`

      for (const item of cases) {
        const index = await page.evaluate(cardIndex(item.expression))
        report.check(
          `a card exists for y = ${item.expression}`,
          index >= 0,
          index >= 0 ? `card ${index}` : 'no card with that label',
        )
        if (index < 0) continue

        const readView = () => page.evaluate(`(() => {
          const card = document.querySelectorAll('[data-graph-id]')[${index}]
          if (!card) return { error: 'no card' }
          const view = (card.getAttribute('data-graph-view') || '').split(',').map(Number)
          const plot = (card.getAttribute('data-graph-plot') || '').split(',').map(Number)
          if (view.length !== 4 || plot.length !== 2) return { error: 'no view' }
          const [xMin, xMax, yMin, yMax] = view
          const [width, height] = plot
          const path = card.querySelector('svg path[stroke]')
          let drawnSlope = null
          if (path) {
            const numbers = (path.getAttribute('d') || '').match(/-?\\d+(?:\\.\\d+)?(?:e[-+]?\\d+)?/gi)
            if (numbers && numbers.length >= 4) {
              const values = numbers.map(Number)
              const dx = values[values.length - 2] - values[0]
              const dy = values[values.length - 1] - values[1]
              if (dx !== 0) drawnSlope = Math.abs(dy / dx)
            }
          }
          return { xMin, xMax, yMin, yMax, width, height,
            pxPerUnitX: width / (xMax - xMin), pxPerUnitY: height / (yMax - yMin), drawnSlope }
        })()`)

        const clickFit = () => page.evaluate(`(() => {
          const card = document.querySelectorAll('[data-graph-id]')[${index}]
          const buttons = Array.from(card.querySelectorAll('button'))
          // Since the icon pass the control is icon-only: its label, not its
          // text, is the contract.
          const b = buttons.find((x) => /^Fit graph to its curves$/i.test(x.getAttribute('aria-label') || ''))
            || buttons.find((x) => (x.textContent || '').trim() === 'Fit')
          if (b) b.click()
          return Boolean(b)
        })()`)

        const before = await readView()
        await clickFit()
        await sleep(700)
        const after = await readView()

        const equal = Math.abs(after.pxPerUnitY / after.pxPerUnitX - 1) < 0.01
        report.check(
          `Fit gives y = ${item.expression} equal units per pixel`,
          equal,
          `${after.pxPerUnitX.toFixed(2)} px/unit in x, ${after.pxPerUnitY.toFixed(2)} in y (was ${(before.pxPerUnitY / before.pxPerUnitX).toFixed(3)})`,
        )
        report.check(
          `Fit draws y = ${item.expression} at its mathematical slope`,
          after.drawnSlope !== null && Math.abs(after.drawnSlope - item.slope) < item.slope * 0.02,
          `drawn ${after.drawnSlope?.toFixed(3)} against ${item.slope}`,
        )

        // Repeated Fit must not drift.
        await clickFit()
        await sleep(350)
        await clickFit()
        await sleep(350)
        const third = await readView()
        report.check(
          `Fit is stable when repeated (y = ${item.expression})`,
          Math.abs(third.xMin - after.xMin) < 1e-6 &&
            Math.abs(third.xMax - after.xMax) < 1e-6 &&
            Math.abs(third.yMin - after.yMin) < 1e-6 &&
            Math.abs(third.yMax - after.yMax) < 1e-6,
          `[${after.xMin.toFixed(3)}, ${after.xMax.toFixed(3)}] × [${after.yMin.toFixed(3)}, ${after.yMax.toFixed(3)}] unchanged`,
        )
      }
    } finally {
      await page.close()
    }
  }

  // ------------------- M8.P1.2: one placement, real menus, matching feel
  {
    const room = await newRoom(stack, token, 'Card placement and menus')
    const page = await openBoard(stack, token, room.room_code)
    const peerSession = { page: null }
    try {
      await add2DGraph(page, 'x')
      await add3DSurface(page)
      await sleep(900)

      const twoSelector = await page.evaluate(`(() => {
        const node = document.querySelector('[data-graph-id]')
        return node ? '[data-graph-id="' + node.getAttribute('data-graph-id') + '"]' : null
      })()`)
      const threeSelector = '[data-graph3d-card]'

      const readCardOn = (session, selector) =>
        session.evaluate(`(() => {
          const node = document.querySelector(${JSON.stringify(selector)})
          if (!node) return null
          const box = node.getBoundingClientRect()
          const anchor = node.parentElement.getBoundingClientRect()
          const board = document.querySelector('.excalidraw').getBoundingClientRect()
          const handle = node.querySelector('[aria-label^="Move"]')
          const resize = node.querySelector('.graph-resize-handle')
          const grip = handle ? handle.getBoundingClientRect() : null
          const corner = resize ? resize.getBoundingClientRect() : null
          return {
            x: box.x, y: box.y, w: box.width, h: box.height,
            layoutWidth: node.offsetWidth,
            anchorX: anchor.x, anchorY: anchor.y,
            boardX: board.x, boardY: board.y,
            handle: grip ? { x: grip.x + Math.min(14, grip.width / 2), y: grip.y + grip.height / 2 } : null,
            corner: corner ? { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 } : null,
          }
        })()`)
      const readCard = (selector) => readCardOn(page, selector)

      const dragFrom = async (from, dx, dy) => {
        await page.drag(
          { x: Math.round(from.x), y: Math.round(from.y) },
          { x: Math.round(from.x + dx), y: Math.round(from.y + dy) },
          12,
        )
        await sleep(520)
      }

      // The cards re-anchor on the frame after the board re-reports its offsets,
      // so a rect read straight after a zoom (or a resize of the window) can be
      // a frame stale. Measuring and pressing from a stale rect starts a drag on
      // the card body — which selects instead of moving. Wait for it to hold.
      const settleCards = async () => {
        let last = null
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const now = await page.evaluate(`(() => {
            const rect = (node) => {
              if (!node) return null
              const box = node.getBoundingClientRect()
              return [box.x, box.y, box.width, box.height]
            }
            return JSON.stringify([
              rect(document.querySelector(${JSON.stringify(twoSelector)})),
              rect(document.querySelector(${JSON.stringify(threeSelector)})),
            ])
          })()`)
          if (now === last) return true
          last = now
          await sleep(120)
        }
        return false
      }

      // Separate the two cards so later pointer work cannot land on the wrong
      // one, and use the move itself as the first displacement measurement.
      const twoStart = await readCard(twoSelector)
      await dragFrom(twoStart.handle, 300, 380)
      const twoApart = await readCard(twoSelector)
      // Measure placement from the board origin so a header reflow during
      // autosave cannot get counted as movement of the card on its board.
      const boardDX = twoApart.boardX - twoStart.boardX
      const boardDY = twoApart.boardY - twoStart.boardY
      const cardDX = twoApart.x - twoStart.x - boardDX
      const cardDY = twoApart.y - twoStart.y - boardDY
      report.check(
        'a 2D card follows a 300×380 px drag at 100% zoom',
        Math.abs(cardDX - 300) < 2 && Math.abs(cardDY - 380) < 2,
        `moved ${cardDX.toFixed(1)} × ${cardDY.toFixed(1)} px; board translated ${boardDX.toFixed(1)} × ${boardDY.toFixed(1)} px`,
      )

      // The placement contract: each card's rendered box starts exactly where
      // its scene anchor is. The 3D card used to add its own `left`/`top` on
      // top of the anchor's translate, so it sat a second placement away.
      for (const [label, selector] of [
        ['2D', twoSelector],
        ['3D', threeSelector],
      ]) {
        const card = await readCard(selector)
        const off = Math.hypot(card.x - card.anchorX, card.y - card.anchorY)
        report.check(
          `the ${label} card sits exactly on its scene anchor`,
          off < 1,
          `card (${card.x.toFixed(1)}, ${card.y.toFixed(1)}) vs anchor (${card.anchorX.toFixed(1)}, ${card.anchorY.toFixed(1)})`,
        )
      }

      // Persisted placement survives a reload. The scene placement is what is
      // saved, so the room's camera may come back a few pixels off (the board
      // re-reports its offsets after first paint); what must not change is the
      // distance between the two cards, which is camera-independent, and the
      // card must land on its anchor again.
      const gapBefore = await page.evaluate(`(() => {
        const two = document.querySelector(${JSON.stringify(twoSelector)}).getBoundingClientRect()
        const three = document.querySelector(${JSON.stringify(threeSelector)}).getBoundingClientRect()
        return { x: two.x - three.x, y: two.y - three.y }
      })()`)
      const graphOrder = session => session.evaluate(`Array.from(document.querySelectorAll('[data-graph-id],[data-graph3d-card]')).map(el=>el.getAttribute('data-graph-id') ?? el.getAttribute('data-graph3d-card'))`)
      const expectedOrder = await graphOrder(page)
      await waitForConfirmedLesson(page, 'the moved graph placement is confirmed saved before reload')
      const diskBeforeReload = await apiRequest(stack.apiUrl, 'GET', '/rooms/' + room.id + '/lesson', { token })
      report.check('moving the first card preserves both card IDs in the durable layer order',
        expectedOrder.length === 2 && diskBeforeReload.revision > 0 &&
          JSON.stringify(diskBeforeReload.graphs.map(g=>g.id)) === JSON.stringify(expectedOrder),
        `saved revision ${diskBeforeReload.revision}; ${diskBeforeReload.graphs.length} cards`)
      await page.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
      await page.waitFor('document.querySelector("[data-graph-id]") !== null', { label: 'the 2D card after reload' })
      await page.waitFor('document.querySelector("[data-graph3d-card]") !== null', { label: 'the 3D card after reload' })
      // The board reports its offsets a beat after first paint, so the card
      // settles before it reaches its saved place. Compare only once it holds
      // still, or the check measures the settle, not the placement.
      let reloaded = await readCard(twoSelector)
      for (let settle = 0; settle < 12; settle += 1) {
        await sleep(300)
        const next = await readCard(twoSelector)
        const still = Math.abs(next.x - reloaded.x) < 1 && Math.abs(next.y - reloaded.y) < 1
        reloaded = next
        if (still) break
      }
      const gapAfter = await page.evaluate(`(() => {
        const two = document.querySelector(${JSON.stringify(twoSelector)}).getBoundingClientRect()
        const three = document.querySelector(${JSON.stringify(threeSelector)}).getBoundingClientRect()
        return { x: two.x - three.x, y: two.y - three.y }
      })()`)
      await page.waitFor("document.querySelector('.lesson-save-dot.dot-loaded,.lesson-save-dot.dot-saved,.lesson-save-banner.tone-danger') !== null",
        { label: 'saved or conflicting lesson state after reload' })
      const reloadedOrder = await graphOrder(page)
      const disposition = await page.evaluate("document.querySelector('.lesson-save-banner.tone-danger strong')?.textContent || 'no save conflict'")
      report.check('one host can move a card, save, and reload the same ordered graphs without a false conflict',
        JSON.stringify(reloadedOrder) === JSON.stringify(expectedOrder) && disposition === 'no save conflict',
        `order matches durable revision ${diskBeforeReload.revision}: ${JSON.stringify(reloadedOrder)===JSON.stringify(expectedOrder)}; ${disposition}`)
      const onAnchor = Math.hypot(reloaded.x - reloaded.anchorX, reloaded.y - reloaded.anchorY) < 1
      report.check(
        'the moved 2D card is rendered where it was saved, after reload',
        Math.abs(gapAfter.x - gapBefore.x) < 2 &&
          Math.abs(gapAfter.y - gapBefore.y) < 2 &&
          onAnchor,
        `2D−3D gap before (${gapBefore.x.toFixed(1)}, ${gapBefore.y.toFixed(1)}), after (${gapAfter.x.toFixed(1)}, ${gapAfter.y.toFixed(1)}), on anchor: ${onAnchor}`,
      )

      // ------------------------------- menu contract, at a real pointer
      const triggerPoint = () =>
        page.evaluate(`(() => {
          const node = document.querySelector('[aria-label="More 3D graph actions"]')
          if (!node) return null
          const box = node.getBoundingClientRect()
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        })()`)
      const menuState = () =>
        page.evaluate(`(() => {
          const menu = document.querySelector('.menu-popover')
          const trigger = document.querySelector('[aria-label="More 3D graph actions"]')
          const active = document.activeElement
          const base = {
            inDom: Boolean(menu),
            expanded: trigger ? trigger.getAttribute('aria-expanded') : null,
            activeRole: active ? active.getAttribute('role') : null,
            activeLabel: active ? active.getAttribute('aria-label') : null,
          }
          if (!menu) return base
          const box = menu.getBoundingClientRect()
          const t = trigger.getBoundingClientRect()
          return {
            ...base,
            x: box.x, y: box.y, right: box.right, bottom: box.bottom,
            triggerTop: t.top, triggerBottom: t.bottom,
            items: menu.querySelectorAll('[role="menuitem"]').length,
          }
        })()`)
      const openMenu = async () => {
        const point = await triggerPoint()
        await page.click(point.x, point.y)
        await sleep(250)
        return menuState()
      }

      const closed = await menuState()
      report.check(
        'a closed graph menu is absent from the document',
        !closed.inDom && closed.expanded === 'false',
        `menu in DOM: ${closed.inDom}, aria-expanded: ${closed.expanded}`,
      )

      const opened = await openMenu()
      report.check(
        'the 3D card menu opens inside the viewport with its items',
        opened.inDom &&
          opened.items > 0 &&
          opened.x >= 8 &&
          opened.y >= 8 &&
          opened.right <= 1440 - 8 + 0.5 &&
          opened.bottom <= 900 - 8 + 0.5,
        `${opened.items} items, box (${opened.x?.toFixed(0)}, ${opened.y?.toFixed(0)})–(${opened.right?.toFixed(0)}, ${opened.bottom?.toFixed(0)})`,
      )
      report.check(
        'opening the menu moves focus onto its first item',
        opened.activeRole === 'menuitem',
        `focused role: ${opened.activeRole ?? 'none'}`,
      )

      await page.key('Escape')
      await sleep(250)
      const escaped = await menuState()
      report.check(
        'Escape closes the menu and returns focus to its trigger',
        !escaped.inDom && (escaped.activeLabel ?? '').includes('More 3D graph actions'),
        `menu in DOM: ${escaped.inDom}, focused: ${escaped.activeLabel ?? 'none'}`,
      )

      // A stopped pointer event inside the card must still dismiss it.
      await openMenu()
      const plotCentre = await page.evaluate(`(() => {
        const canvas = document.querySelector('[data-graph3d-card] canvas')
        const box = canvas.getBoundingClientRect()
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        const hit = document.elementFromPoint(x, y)
        return { x, y, tag: hit ? hit.tagName : null }
      })()`)
      await page.click(plotCentre.x, plotCentre.y)
      await sleep(300)
      const clickedAway = await menuState()
      report.check(
        'a pointer press on the plot dismisses the open menu',
        !clickedAway.inDom,
        `menu in DOM after the press: ${clickedAway.inDom}`,
      )
      report.check(
        'a closed menu does not block the plot',
        plotCentre.tag === 'CANVAS',
        `elementFromPoint at the plot centre: ${plotCentre.tag}`,
      )

      // ------------------- displacement at several achieved board zooms
      const readZoom = () =>
        page.evaluate(`(() => {
          const node = document.querySelector('[data-graph-id]')
          if (!node) return null
          return node.getBoundingClientRect().width / node.offsetWidth
        })()`)
      const emptyBoardPoint = () =>
        page.evaluate(`(() => {
          for (let y = 90; y < window.innerHeight - 120; y += 45) {
            for (let x = 70; x < window.innerWidth - 90; x += 45) {
              const node = document.elementFromPoint(x, y)
              if (node && node.tagName === 'CANVAS' && !node.closest('[data-graph-id],[data-graph3d-card]')) {
                return { x, y }
              }
            }
          }
          return null
        })()`)
      // A real user points at the board before rolling the wheel; Excalidraw
      // anchors zoom at its last pointermove, not at the wheel event coordinates.
      // Feedback is damped so the extra gain above 100% cannot oscillate around
      // the request. The assertions below check the requested zoom explicitly.
      const zoomAt = async (target, choosePoint) => {
        for (let attempt = 0; attempt < 40; attempt += 1) {
          const current = await readZoom()
          if (current === null || Math.abs(current - target) < 0.008) return current
          const point = await choosePoint()
          if (!point) return current
          const onCanvas = await page.evaluate(`document.elementFromPoint(${point.x},${point.y})?.matches('canvas.excalidraw__canvas.interactive') === true`)
          if (!onCanvas) return current
          await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, buttons: 0 })
          const delta = Math.max(-8, Math.min(8, (current - target) * 30))
          await page.wheel(point.x, point.y, delta, { modifiers: 2 })
          await sleep(110)
        }
        return readZoom()
      }
      const setBoardZoom = target => zoomAt(target, emptyBoardPoint)
      const setBoardZoomAt = (target, point) => zoomAt(target, () => point)
      // Measure the actual draggable control. A header, graph action button or
      // properties overlay is not a valid starting point for a move.
      const ownPoint = (selector) => page.evaluate(`(() => {
        const handle = document.querySelector(${JSON.stringify(selector)} + ' .graph-drag-handle')
        if (!handle) return null
        const rect = handle.getBoundingClientRect()
        const y = Math.round(rect.top + rect.height / 2)
        const start = Math.max(2, Math.ceil(rect.left + 3))
        const end = Math.min(innerWidth - 2, Math.floor(rect.right - 3))
        for (let x = start; x <= end; x += 4) {
          const hit = document.elementFromPoint(x, y)
          if (hit && handle.contains(hit)) return { x, y }
        }
        return null
      })()`)
      const placeCard = async (selector, x, y) => {
        // One grab can span most of the window; the pointer then leaves the
        // viewport and the browser cancels the gesture (the card correctly
        // reverts). People drag long distances in two or three grabs, so do the
        // same: step toward the target until it is close, then say whether it
        // actually arrived.
        for (let attempt = 0; attempt < 8; attempt += 1) {
          await settleCards()
          const box = await readCard(selector)
          if (!box) return false
          const dx = x - box.x
          const dy = y - box.y
          if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return true
          const start = await ownPoint(selector)
          if (!start) return false
          await dragFrom(
            start,
            Math.max(-380, Math.min(380, dx)),
            Math.max(-380, Math.min(380, dy)),
          )
        }
        const final = await readCard(selector)
        return Boolean(final && Math.abs(final.x - x) < 3 && Math.abs(final.y - y) < 3)
      }
      // Both cards sit either side of one fixed anchor and the wheel is always
      // applied at that anchor, so they scale away from each other and cannot
      // overlap at any board zoom — the failure mode the first attempt hit at
      // 190%, where two 980 px cards cover a 1440 px window.
      await page.setViewport(2600, 1200)
      // The user can deliberately clear the canvas chrome while performing
      // board transforms. This keeps the actual grip exposed at high zoom.
      await page.evaluate(`document.querySelector('.math-toolbar button[aria-label="Hide properties"]')?.click()`)
      await sleep(700)
      await setBoardZoom(1)
      await sleep(400)
      // The room's save/recovery notice and the floating toolbar change the
      // usable board origin. Keep the controls visible; place the rehearsal
      // inside the actual canvas rather than assuming a fixed window y.
      const anchor = await page.evaluate(`(() => {
        const b = document.querySelector('.excalidraw').getBoundingClientRect()
        return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + Math.min(260, b.height / 3)) }
      })()`)
      // The 3D card is moved first: it can sit over the 2D header, and a drag
      // that starts on the wrong card leaves the 2D where it was — silently,
      // until the zoom drives it off the window.
      const placedThreeAtAnchor = await placeCard(threeSelector, anchor.x + 40, anchor.y)
      const twoWidth = Math.round((await readCard(twoSelector)).w)
      const wantedTwo = anchor.x - 40 - twoWidth
      const placedTwo = await placeCard(twoSelector, wantedTwo, anchor.y)
      await settleCards()
      const placedState = await readCard(twoSelector)
      const placedThree = await readCard(threeSelector)
      report.check(
        'the two cards sit either side of the zoom anchor',
        placedTwo && placedThreeAtAnchor &&
          Math.abs(placedState.x - wantedTwo) < 2 &&
          Math.abs(placedState.y - anchor.y) < 2 &&
          Math.abs(placedThree.x - (anchor.x + 40)) < 2,
        `2D at ${placedState.x.toFixed(0)},${placedState.y.toFixed(0)} (wanted ${wantedTwo},${anchor.y}), 3D at ${placedThree.x.toFixed(0)} (wanted ${anchor.x + 40}), window ${await page.evaluate('window.innerWidth + "x" + window.innerHeight')}`,
      )
      for (const target of [1, 0.5, 1.06, 1.34, 2]) {
        const zoom = await setBoardZoomAt(target, anchor)
        report.check(`the board reaches the requested ${(target*100).toFixed(0)}% zoom`,
          zoom !== null && Math.abs(zoom-target) < 0.008, `requested ${target}, measured ${zoom}`)
        await settleCards()
        for (const [label, selector, dx] of [
          ['2D', twoSelector, -100],
          ['3D', threeSelector, 100],
        ]) {
          const start = await ownPoint(selector)
          if (!start) {
            report.check(
              `at ${(zoom ?? target).toFixed(3)}× board zoom a 100×45 px drag moves the ${label} card the same distance`,
              false,
              'no unobstructed point for the card header',
            )
            continue
          }
          const before = await readCard(selector)
          const hit = await page.evaluate(`(() => {
            const node = document.elementFromPoint(${Math.round(start.x)}, ${Math.round(start.y)})
            return node ? node.tagName + '.' + String(node.className).slice(0, 40) : 'none'
          })()`)
          await dragFrom(start, dx, 45)
          const after = await readCard(selector)
          // Put the card back where it started: each zoom multiplies the card's
          // distance from the anchor, so a card that keeps being pushed outward
          // walks off the window by the third step.
          await settleCards()
          const returnGrip = await ownPoint(selector)
          if (returnGrip) await dragFrom(returnGrip, -dx, -45)
          const restored = await readCard(selector)
          const movedX = after.x - before.x
          const movedY = after.y - before.y
          report.check(
            `at ${(zoom ?? target).toFixed(3)}× board zoom a 100×45 px drag moves the ${label} card the same distance`,
            Boolean(returnGrip) && Math.abs(movedX - dx) < 2 &&
              Math.abs(movedY - 45) < 2 &&
              Math.abs(restored.x - before.x) < 2 &&
              Math.abs(restored.y - before.y) < 2,
            `moved ${movedX.toFixed(1)} × ${movedY.toFixed(1)} px from ${start.x.toFixed(0)},${start.y.toFixed(0)} (${hit}); back to ${restored.x.toFixed(0)},${restored.y.toFixed(0)} (was ${before.x.toFixed(0)},${before.y.toFixed(0)})`,
          )
        }
        const scaled = await readCard(threeSelector)
        report.check(
          `the 3D card's size tracks ${(zoom ?? target).toFixed(3)}× board zoom`,
          Math.abs(scaled.w / scaled.layoutWidth - (zoom ?? target)) < 0.02,
          `rendered ${scaled.w.toFixed(0)} px for ${scaled.layoutWidth} px of layout`,
        )
      }

      // Resize at 134%, the zoom the report singled out: a wide viewport keeps
      // both bottom-right handles clear of each other and of the window edge.
      await page.setViewport(2200, 1000)
      await sleep(500)
      const resizeZoom = await setBoardZoom(1.34)
      report.check('both resize gestures start at the requested 134% board zoom',
        resizeZoom !== null && Math.abs(resizeZoom - 1.34) < 0.008, `measured ${resizeZoom}`)
      const resizeY = await page.evaluate("Math.round(document.querySelector('.excalidraw').getBoundingClientRect().top + 90)")
      await placeCard(threeSelector, 1060, resizeY)
      await placeCard(twoSelector, 260, resizeY)
      await settleCards()
      for (const [label, selector] of [
        ['2D', twoSelector],
        ['3D', threeSelector],
      ]) {
        await settleCards()
        const before = await readCard(selector)
        const cornerHit = await page.evaluate(`(() => {
          const node = document.elementFromPoint(${Math.round(before.corner.x)}, ${Math.round(before.corner.y)})
          return node ? node.tagName + '.' + String(node.className).slice(0, 40) : 'none'
        })()`)
        await dragFrom(before.corner, 100, 80)
        const after = await readCard(selector)
        report.check(
          `at 1.340× board zoom a resize drag grows the ${label} card by the pointer travel`,
          Math.abs(after.w - before.w - 100) < 3 && Math.abs(after.h - before.h - 80) < 3,
          `grew ${(after.w - before.w).toFixed(1)} × ${(after.h - before.h).toFixed(1)} px from ${cornerHit}`,
        )
      }

      // WebGL backing store must follow the CSS scale, or the plot goes blurry
      // and picking drifts once the board is zoomed.
      const backing = await page.evaluate(`(() => {
        const canvas = document.querySelector('[data-graph3d-card] canvas')
        const box = canvas.getBoundingClientRect()
        return { width: canvas.width, css: box.width, ratio: canvas.width / box.width }
      })()`)
      const zoomNow = await readZoom()
      report.check(
        'the 3D canvas backing store keeps its pixel ratio under board zoom',
        Math.abs(backing.ratio - Math.min(3, zoomNow ?? 1)) < 0.12,
        `${backing.width} backing px for ${backing.css.toFixed(1)} css px at ${(zoomNow ?? 1).toFixed(3)}×`,
      )
      await page.setViewport(1440, 900)
      await sleep(500)

      // ------------------------- menu clamps at the bottom-right corner
      // A short window with the header near its foot: there is no room below the
      // trigger, so the menu must flip above it and still stay inside 8 px.
      // The zoom matrix leaves the camera zoomed in; bring it back to 100% and
      // park the 3D card where a 420 px window can reach its trigger. The card is
      // parked while its grip is still clear: at 1440 px the roster panel covers
      // the right-hand third, so a card left near x = 1250 has no reachable grip.
      await placeCard(threeSelector, 400, 150)
      await setBoardZoom(1)
      await settleCards()
      const parked = await placeCard(threeSelector, 400, 150)
      await settleCards()
      const parkedState = await readCard(threeSelector)
      await page.setViewport(1440, 420)
      await sleep(600)
      const placedClamp = await placeCard(threeSelector, 400, 330)
      await settleCards()
      const nearEdge = placedClamp ? await openMenu() : { inDom: false }
      report.check(
        'a menu near the bottom edge flips above its trigger and stays inside the window',
        nearEdge.inDom &&
          nearEdge.bottom <= 420 - 8 + 0.5 &&
          nearEdge.y >= 8 - 0.5 &&
          nearEdge.right <= 1440 - 8 + 0.5 &&
          nearEdge.bottom <= nearEdge.triggerTop + 0.5,
        `menu ${nearEdge.y?.toFixed(0)}–${nearEdge.bottom?.toFixed(0)} px, trigger top ${nearEdge.triggerTop?.toFixed(0)} px, parked ${parked} at ${parkedState?.x?.toFixed(0)},${parkedState?.y?.toFixed(0)}, placed ${placedClamp}`,
      )
      await page.key('Escape')
      await sleep(200)
      await page.setViewport(1440, 900)
      await sleep(600)

      // ------------------------------- peer renders the saved placement
      const hostRel = await page.evaluate(`(() => {
        const two = document.querySelector(${JSON.stringify(twoSelector)}).getBoundingClientRect()
        const three = document.querySelector('[data-graph3d-card]').getBoundingClientRect()
        return { x: two.x - three.x, y: two.y - three.y }
      })()`)
      const hostZoom = await readZoom()
      const peer = await PageSession.create(stack.browser)
      peerSession.page = peer
      await peer.setViewport(1440, 900)
      await peer.navigate(`${stack.webUrl}/`)
      await peer.evaluate(`localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`)
      await peer.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
      await peer.waitFor('document.querySelector("[data-graph3d-card]") !== null', { label: 'the peer 3D card' })
      await sleep(1600)
      const peerRel = await peer.evaluate(`(() => {
        const two = document.querySelector(${JSON.stringify(twoSelector)}).getBoundingClientRect()
        const three = document.querySelector('[data-graph3d-card]').getBoundingClientRect()
        return { x: two.x - three.x, y: two.y - three.y }
      })()`)
      report.check(
        'a second browser renders the moved cards at the same relative placement',
        Math.abs(hostRel.x / (hostZoom || 1) - peerRel.x) < 3 &&
          Math.abs(hostRel.y / (hostZoom || 1) - peerRel.y) < 3,
        `host ${(hostRel.x / (hostZoom || 1)).toFixed(1)} × ${(hostRel.y / (hostZoom || 1)).toFixed(1)}, peer ${peerRel.x.toFixed(1)} × ${peerRel.y.toFixed(1)}`,
      )
    } finally {
      if (peerSession.page) await peerSession.page.close().catch(() => {})
      await page.close()
    }
  }
}
