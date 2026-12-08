/**
 * M8.U3 — first use of the graph editor, measured.
 *
 * The owner's complaint was about a first-time user meeting a scene that
 * complained about being empty and then asked for six range numbers before it
 * would show anything. These checks start from a board with nothing on it and
 * count what it actually takes to get a graph onto it.
 *
 * "Steps" is the number of distinct user actions the harness had to perform —
 * clicks, typing, choosing — not the number of DOM nodes. It is the closest
 * thing to the count a person would report.
 */

import { PageSession } from './lib/cdp.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'

const CHOOSER = '.graph-add-chooser'

async function newRoom(stack, token, name) {
  return apiRequest(stack.apiUrl, 'POST', '/rooms', { token, body: { name } })
}

async function openBoard(stack, token, roomCode) {
  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await page.navigate(`${stack.webUrl}/`)
  await page.evaluate(`localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`)
  await page.navigate(`${stack.webUrl}/classroom/${roomCode}`)
  await page.waitFor('document.querySelector(".board-toolbar") !== null', { label: 'the board' })
  await sleep(900)
  return page
}

const clickText = (page, selector, text) =>
  page.evaluate(`(() => {
    const node = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
      .find((item) => (item.textContent || '').includes(${JSON.stringify(text)}))
    if (node) node.click()
    return Boolean(node)
  })()`)

const setValue = (page, selector, value) =>
  page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)

/** How many advanced disclosures are open right now. */
const openAdvanced = (page) =>
  page.evaluate(`document.querySelectorAll('dialog[open] details.graph-advanced[open]').length`)

export async function runGraphEditorSuite({ stack, report }) {
  const stamp = Date.now()
  const host = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Editor Host', email: `editor-${stamp}@example.com`, password: 'Passw0rd!23' },
  })
  const token = host.access_token

  // ------------------------------------------------ one entry point, one choice
  {
    const room = await newRoom(stack, token, 'Entry point')
    const page = await openBoard(stack, token, room.room_code)
    try {
      const buttons = await page.evaluate(`(() => {
        const bar = document.querySelector('.board-toolbar')
        return Array.from(bar.querySelectorAll('button')).map((b) => (b.textContent || '').trim())
      })()`)
      report.check(
        'the board offers one graph entry, not two',
        buttons.filter((label) => /Graph|3D/.test(label)).length === 1,
        buttons.filter((label) => /Graph|3D/.test(label)).join(' | ') || 'none',
      )

      let steps = 1
      await clickText(page, '.board-toolbar button', '+ Graph')
      await page.waitFor(`document.querySelector('${CHOOSER}') !== null`, { label: 'the chooser' })
      steps += 1
      const chooser = await page.evaluate(`document.querySelector('${CHOOSER}').textContent.replace(/\\s+/g, ' ')`)
      report.check(
        'the chooser names every kind before anything exists',
        ['2D function', 'Surface', 'Curve', 'Point', 'Plane'].every((label) => chooser.includes(label)),
        chooser.slice(0, 100),
      )
      report.check(
        'the chooser explains each 3D kind with a formula',
        ['z = f(x, y)', 'x(t), y(t), z(t)', '(x, y, z)'].every((formula) => chooser.includes(formula)),
        'surfaces, curves and points each state what they are written as',
      )

      // ------------------------------------------------ basic 2D line
      await clickText(page, `${CHOOSER} button`, '2D function')
      await page.waitFor('document.querySelector("dialog[open] input[id^=graph-expression]") !== null', {
        label: 'the 2D editor',
      })
      steps += 1
      await setValue(page, 'dialog[open] input[id^=graph-expression]', '3x - 1')
      steps += 1
      await sleep(400)
      const preview = await page.evaluate(`(() => {
        const svg = document.querySelector('dialog[open] .graph-preview-frame svg')
        return svg ? { curves: svg.querySelectorAll('path[stroke]').length, label: svg.getAttribute('aria-label') } : null
      })()`)
      report.check(
        'a basic 2D line has a live preview before saving',
        preview !== null && preview.curves >= 1,
        preview ? `${preview.curves} curve path(s), "${preview.label}"` : 'no preview',
      )
      const advancedOpen = await openAdvanced(page)
      report.check(
        'adding a basic 2D line needs no advanced setting',
        advancedOpen === 0,
        `${advancedOpen} advanced section(s) open`,
      )
      await clickText(page, 'dialog[open] button', 'Add to board')
      steps += 1
      await page.waitFor('document.querySelectorAll("[data-graph-id]").length === 1', {
        label: 'the graph on the board',
      })
      report.check(
        'a basic 2D line reaches the board',
        true,
        `${steps} user actions from an empty board`,
      )

      // ------------------------------------------------ two curves, same axes
      await clickText(page, '.board-toolbar button', '+ Graph')
      await page.waitFor(`document.querySelector('${CHOOSER}') !== null`, { label: 'the chooser again' })
      await clickText(page, `${CHOOSER} button`, '2D function')
      await page.waitFor('document.querySelector(\'dialog[open] input[id^=graph-expression]\') !== null', { label: 'the 2D editor' })
      await clickText(page, 'dialog[open] button', '+ Add function')
      await page.waitFor('document.querySelectorAll("dialog[open] input[id^=graph-expression]").length === 2', {
        label: 'a second expression field',
      })
      const twoCurves = await page.evaluate(`(() => {
        const svg = document.querySelector('dialog[open] .graph-preview-frame svg')
        return svg ? svg.querySelectorAll('path[stroke]').length : 0
      })()`)
      report.check(
        'a second curve is one click away and shares the preview',
        twoCurves >= 2,
        `${twoCurves} curve path(s) in one preview`,
      )
      await page.evaluate(`document.querySelector('dialog[open] .dialog-actions button.btn-secondary')?.click()`)
    } finally {
      await page.close()
    }
  }

  // ------------------------------------------------ 3D kinds from the chooser
  {
    const room = await newRoom(stack, token, '3D kinds')
    const page = await openBoard(stack, token, room.room_code)
    try {
      const openKind = async (label) => {
        await clickText(page, '.board-toolbar button', '+ Graph')
        await page.waitFor(`document.querySelector('${CHOOSER}') !== null`, { label: 'the chooser' })
        await clickText(page, `${CHOOSER} button`, label)
        await page.waitFor('document.querySelector("dialog[open] .graph3d-object") !== null', {
          label: `the 3D editor for ${label}`,
        })
        await sleep(900)
      }

      // A paraboloid, from the chooser with no further input.
      await openKind('Surface')
      const surface = await page.evaluate(`(() => {
        const dialog = document.querySelector('dialog[open]')
        return {
          errors: dialog.querySelectorAll('.graph-field-error').length,
          expression: dialog.querySelector('.graph-text-input-mono')?.value ?? '',
          preview: dialog.querySelector('.graph-editor-preview-frame canvas') !== null,
          advanced: dialog.querySelectorAll('details.graph-advanced[open]').length,
        }
      })()`)
      report.check(
        'choosing a surface opens a valid scene with no error before interaction',
        surface.errors === 0 && surface.expression.length > 0,
        `expression "${surface.expression}", ${surface.errors} error(s)`,
      )
      report.check(
        'the 3D preview is rendered, not a placeholder',
        surface.preview === true,
        surface.preview ? 'a canvas is present' : 'no canvas',
      )
      report.check(
        'the 3D editor starts with its advanced sections closed',
        surface.advanced === 0,
        `${surface.advanced} open`,
      )

      // A helix template, then a point in the same scene.
      await clickText(page, 'dialog[open] button', 'Helix')
      await page.waitFor('window.__editorObjects ? true : document.querySelectorAll("dialog[open] .graph3d-object").length === 2', {
        label: 'a second object',
      })
      await clickText(page, 'dialog[open] button', '+ Point')
      await page.waitFor('document.querySelectorAll("dialog[open] .graph3d-object").length === 3', {
        label: 'a third object',
      })
      const kinds = await page.evaluate(`Array.from(document.querySelectorAll('dialog[open] .graph3d-object-kind')).map((n) => n.textContent.trim())`)
      report.check(
        'a point and a surface can live in the same scene',
        kinds.includes('Surface') && kinds.includes('Point') && kinds.includes('Curve'),
        kinds.join(', '),
      )
      await clickText(page, 'dialog[open] button', 'Add graph')
      await page.waitFor('document.querySelector("[data-graph3d-card]") !== null', { label: 'the 3D card' })
      report.check('a multi-object 3D scene reaches the board', true, `${kinds.length} objects`)
    } finally {
      await page.close()
    }
  }

  // ------------------------------------------------ advanced stays available
  {
    const room = await newRoom(stack, token, 'Advanced')
    const page = await openBoard(stack, token, room.room_code)
    try {
      await clickText(page, '.board-toolbar button', '+ Graph')
      await page.waitFor(`document.querySelector('${CHOOSER}') !== null`, { label: 'the chooser' })
      await clickText(page, `${CHOOSER} button`, '2D function')
      await page.waitFor('document.querySelector(\'dialog[open] details.graph-advanced\') !== null', { label: 'the 2D editor' })

      const summaries = await page.evaluate(
        `Array.from(document.querySelectorAll('dialog[open] details.graph-advanced summary')).map((n) => n.textContent.trim())`,
      )
      report.check(
        'every advanced group is named by its summary',
        summaries.length === 3 && summaries.every((text) => text.length > 4),
        summaries.join(' | '),
      )

      const openBySummary = (text) => page.evaluate(`(() => {
        const details = Array.from(document.querySelectorAll('dialog[open] details.graph-advanced'))
        const match = details.find((node) => (node.querySelector('summary')?.textContent || '').includes(${JSON.stringify(text)}))
        if (!match) return false
        match.open = true
        return true
      })()`)
      await openBySummary('Domain and sampling')
      await sleep(250)
      const domain = await page.evaluate(`(() => {
        const input = document.querySelector('dialog[open] input[aria-label="x maximum"]')
        return input ? input.value : null
      })()`)
      report.check(
        'an explicit domain is still reachable and editable',
        domain !== null,
        `x maximum reads ${domain}`,
      )
      await setValue(page, 'dialog[open] input[aria-label="x maximum"]', '4')
      await sleep(400)
      const stillValid = await page.evaluate(
        `document.querySelector('dialog[open] .dialog-actions button.btn-primary')?.disabled === false`,
      )
      report.check('editing the domain keeps the graph saveable', stillValid === true, String(stillValid))

      // A parameter can still be declared: the group is collapsed, not removed.
      await openBySummary('Parameters and sliders')
      await sleep(250)
      const added = await page.evaluate(`(() => {
        const details = Array.from(document.querySelectorAll('dialog[open] details.graph-advanced'))
          .find((node) => (node.querySelector('summary')?.textContent || '').includes('Parameters'))
        if (!details) return false
        const button = Array.from(details.querySelectorAll('button'))
          .find((node) => (node.textContent || '').trim() === '+ Add')
        if (!button) return false
        button.click()
        return true
      })()`)
      await sleep(350)
      const parameterRows = await page.evaluate(`(() => {
        const details = Array.from(document.querySelectorAll('dialog[open] details.graph-advanced'))
          .find((node) => (node.querySelector('summary')?.textContent || '').includes('Parameters'))
        return details ? details.querySelectorAll('input').length : 0
      })()`)
      report.check(
        'a parameter can still be declared from the collapsed group',
        added === true && parameterRows > 0,
        `${parameterRows} parameter input(s) after clicking + Add`,
      )
    } finally {
      await page.close()
    }
  }
}
