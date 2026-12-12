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

const projectionLabel = (page) => page.evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('[data-graph3d-card] button'))
    .find((x) => /^(Persp|Ortho)$/.test((x.textContent || '').trim()))
  return b ? b.textContent.trim() : 'none'
})()`)

const toggleProjection = (page) => page.evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('[data-graph3d-card] button'))
    .find((x) => /^(Persp|Ortho)$/.test((x.textContent || '').trim()))
  if (b) b.click()
  return Boolean(b)
})()`)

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
        orthoLabel === 'Ortho',
        `projection control reads "${orthoLabel}"`,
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
}
