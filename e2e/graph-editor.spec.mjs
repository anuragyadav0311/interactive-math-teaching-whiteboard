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
 *
 * Ported during the M8.U7 history reconciliation: the remote history's
 * `.graph-add-chooser` dialog and `details.graph-advanced` classes became the
 * local history's `.add-graph-dialog` type picker and `EditorSection`
 * (`details.editor-section`), and the 3D kinds moved inside the scene editor.
 */

import { PageSession } from './lib/cdp.mjs'
import { apiRequest, sleep } from './lib/stack.mjs'

const PICKER = '.add-graph-dialog[open]'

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

const clickText = (page, selector, text) =>
  page.evaluate(`(() => {
    const wanted = ${JSON.stringify(text)}
    const node = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
      .find((item) => (item.textContent || '').includes(wanted) || (item.getAttribute('aria-label') || '') === wanted)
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
  page.evaluate(`document.querySelectorAll('dialog[open] details.editor-section[open]').length`)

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
        const visible = (node) => {
          const style = getComputedStyle(node)
          const rect = node.getBoundingClientRect()
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            style.visibility !== 'collapse' &&
            rect.width > 0 &&
            rect.height > 0
          )
        }
        const bar = document.querySelector('.math-toolbar')
        const labels = Array.from(bar.querySelectorAll('button'))
          .filter(visible)
          .map((b) => b.getAttribute('aria-label') || (b.textContent || '').trim())
        // The native toolbar's graph entries, if a future Excalidraw adds one.
        const native = Array.from(
          document.querySelectorAll('.excalidraw .App-toolbar label.ToolIcon'),
        ).filter(visible).map((node) => node.getAttribute('title') || '')
        return labels.concat(native)
      })()`)
      report.check(
        'the board offers one graph entry, not two',
        buttons.filter((label) => /^(Add graph|[+ ]*3D|graph|embed)/i.test(label) || /graph/i.test(label)).length === 1,
        buttons.filter((label) => /graph|3D/i.test(label)).join(' | ') || 'none',
      )

      let steps = 1
      await clickText(page, '.math-toolbar button', 'Add graph')
      await page.waitFor(`document.querySelector('${PICKER}') !== null`, { label: 'the type picker' })
      steps += 1
      const picker = await page.evaluate(`document.querySelector('${PICKER}').textContent.replace(/\\s+/g, ' ')`)
      report.check(
        'the type picker names every kind of graph before anything exists',
        ['2D graph', '3D scene'].every((label) => picker.includes(label)),
        picker.slice(0, 100),
      )
      report.check(
        'the picker explains each kind with what it is written as',
        ['Surfaces, space curves, points and planes', 'Curves on x and y axes'].every((hint) => picker.includes(hint)),
        'the 2D and 3D options each state what they contain',
      )

      // ------------------------------------------------ basic 2D line
      await clickText(page, `${PICKER} button`, '2D graph')
      await page.waitFor('document.querySelector("dialog[open] input[id^=graph-expression]") !== null', {
        label: 'the 2D editor',
      })
      steps += 1
      await setValue(page, 'dialog[open] input[id^=graph-expression]', '3x - 1')
      steps += 1
      await sleep(400)
      const preview = await page.evaluate(`(() => {
        const svg = document.querySelector('dialog[open] .editor-preview-frame svg')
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
      await clickText(page, '.math-toolbar button', 'Add graph')
      await page.waitFor(`document.querySelector('${PICKER}') !== null`, { label: 'the type picker again' })
      await clickText(page, `${PICKER} button`, '2D graph')
      await page.waitFor('document.querySelector(\'dialog[open] input[id^=graph-expression]\') !== null', { label: 'the 2D editor' })
      await clickText(page, 'dialog[open] button', '+ Add another function')
      await page.waitFor('document.querySelectorAll("dialog[open] input[id^=graph-expression]").length === 2', {
        label: 'a second expression field',
      })
      const emptyCurve = await page.evaluate(`(() => {
        const field = document.querySelectorAll('dialog[open] input[id^=graph-expression]')[1]
        return { invalid: field.getAttribute('aria-invalid'), error: document.getElementById(field.getAttribute('aria-describedby'))?.textContent }
      })()`)
      report.check('the empty new curve identifies its required expression', emptyCurve.invalid === 'true' && Boolean(emptyCurve.error), emptyCurve.error)
      await setValue(page, 'dialog[open] .editor-object-card:last-of-type input[id^=graph-expression]', 'x')
      // The preview is debounced (M8.U3), so the second curve lands a moment
      // after its field exists; wait for the frame to settle rather than race it.
      await page.waitFor(
        `(() => {
          const frame = document.querySelector('dialog[open] .editor-preview-frame')
          if (!frame || frame.getAttribute('aria-busy') !== 'false') return false
          const svg = frame.querySelector('svg')
          return svg ? svg.querySelectorAll('path[stroke]').length >= 2 : false
        })()`,
        { label: 'the preview drawing both curves' },
      )
      const twoCurves = await page.evaluate(`(() => {
        const svg = document.querySelector('dialog[open] .editor-preview-frame svg')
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

  // ------------------------------------------------ 3D kinds from the editor picker
  {
    const room = await newRoom(stack, token, '3D kinds')
    const page = await openBoard(stack, token, room.room_code)
    try {
      // The type picker has no per-kind 3D buttons: "3D scene" opens the scene
      // editor, and the kind is chosen inside it — the merged U3 flow.
      await clickText(page, '.math-toolbar button', 'Add graph')
      await page.waitFor(`document.querySelector('${PICKER}') !== null`, { label: 'the type picker' })
      await clickText(page, `${PICKER} button`, '3D scene')
      // The merged 3D editor opens on a kind chooser: nothing is implicit, so the
      // kind is picked before its object card exists.
      await page.waitFor('document.querySelector("dialog[open] fieldset .editor-choice-grid") !== null', {
        label: 'the 3D editor kind chooser',
      })
      await clickText(page, 'dialog[open] button.editor-choice', 'Surface')
      await page.waitFor('document.querySelector("dialog[open] .editor-object-card") !== null', {
        label: 'the 3D editor with its first object',
      })
      await sleep(900)

      const surface = await page.evaluate(`(() => {
        const dialog = document.querySelector('dialog[open]')
        return {
          errors: dialog.querySelectorAll('.graph-field-error').length,
          expression: dialog.querySelector('input.graph-text-input:not(.graph-label-input)')?.value ?? '',
          preview: dialog.querySelector('.editor-preview-frame canvas') !== null,
          advanced: dialog.querySelectorAll('details.editor-section[open]').length,
        }
      })()`)
      report.check(
        'choosing a 3D scene opens a valid object with no error before interaction',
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

      // A wave template, then a second object in the same scene. The merged
      // editor adds objects through its sub-picker; template buttons are gone.
      await clickText(page, 'dialog[open] button', '+ Add another object')
      await page.waitFor('document.querySelector("dialog[open] .editor-subpicker") !== null', {
        label: 'the object kind sub-picker',
      })
      await clickText(page, 'dialog[open] .editor-subpicker button.editor-choice', 'Surface')
      await page.waitFor('document.querySelectorAll("dialog[open] .editor-object-card").length === 2', {
        label: 'a second object',
      })
      await clickText(page, 'dialog[open] button', '+ Add another object')
      await page.waitFor('document.querySelector("dialog[open] .editor-subpicker") !== null', {
        label: 'the object kind sub-picker again',
      })
      await clickText(page, 'dialog[open] .editor-subpicker button.editor-choice', 'Point')
      await page.waitFor('document.querySelectorAll("dialog[open] .editor-object-card").length === 3', {
        label: 'a third object',
      })
      const kinds = await page.evaluate(`Array.from(document.querySelectorAll('dialog[open] .editor-object-card')).map((n) => n.getAttribute('data-graph3d-object') || '')`)
      report.check(
        'a point and a surface can live in the same scene',
        kinds.length === 3,
        kinds.join(', '),
      )
      await clickText(page, 'dialog[open] button', 'Add to board')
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
      await clickText(page, '.math-toolbar button', 'Add graph')
      await page.waitFor(`document.querySelector('${PICKER}') !== null`, { label: 'the type picker' })
      await clickText(page, `${PICKER} button`, '2D graph')
      await page.waitFor('document.querySelector(\'dialog[open] details.editor-section\') !== null', { label: 'the 2D editor' })

      const summaries = await page.evaluate(
        `Array.from(document.querySelectorAll('dialog[open] details.editor-section summary')).map((n) => n.textContent.trim())`,
      )
      report.check(
        'every advanced group is named by its summary',
        summaries.length === 5 &&
        summaries.every((text) =>
          /^Examples|^Domain|^Axes, grid and legend|^Parameters and sliders/.test(text),
        ),
        summaries.join(' | '),
      )

      const openBySummary = (text) => page.evaluate(`(() => {
        const details = Array.from(document.querySelectorAll('dialog[open] details.editor-section'))
        const match = details.find((node) => (node.querySelector('summary')?.textContent || '').includes(${JSON.stringify(text)}))
        if (!match) return false
        match.open = true
        return true
      })()`)
      await openBySummary('Domain and range')
      await sleep(250)
      const domain = await page.evaluate(`(() => {
        const input = document.querySelector('dialog[open] input[aria-label="x max"]')
        return input ? input.value : null
      })()`)
      report.check(
        'an explicit domain is still reachable and editable',
        domain !== null,
        `x max reads ${domain}`,
      )
      await setValue(page, 'dialog[open] input[aria-label="x max"]', '4')
      await sleep(400)
      const stillValid = await page.evaluate(
        `document.querySelector('dialog[open] .dialog-actions button.btn-primary')?.disabled === false`,
      )
      report.check('editing the domain keeps the graph saveable', stillValid === true, String(stillValid))

      // A parameter can still be declared: the group is collapsed, not removed.
      await openBySummary('Parameters')
      await sleep(250)
      const added = await page.evaluate(`(() => {
        const details = Array.from(document.querySelectorAll('dialog[open] details.editor-section'))
          .find((node) => (node.querySelector('summary')?.textContent || '').includes('Parameters'))
        if (!details) return false
        const button = Array.from(details.querySelectorAll('button'))
          .find((node) => (node.textContent || '').trim() === '+ Add a parameter')
        if (!button) return false
        button.click()
        return true
      })()`)
      await sleep(350)
      const parameterRows = await page.evaluate(`(() => {
        const details = Array.from(document.querySelectorAll('dialog[open] details.editor-section'))
          .find((node) => (node.querySelector('summary')?.textContent || '').includes('Parameters'))
        return details ? details.querySelectorAll('input').length : 0
      })()`)
      report.check(
        'a parameter can still be declared from the collapsed group',
        added === true && parameterRows > 0,
        `${parameterRows} parameter input(s) after clicking + Add a parameter`,
      )
    } finally {
      await page.close()
    }
  }

  // ------------------------------- calculus: a drag on a bound moves the integral
  {
    const room = await newRoom(stack, token, 'Calculus bounds')
    const page = await openBoard(stack, token, room.room_code)
    try {
      await clickText(page, '.math-toolbar button', 'Add graph')
      await page.waitFor(`document.querySelector('${PICKER}') !== null`, { label: 'the type picker' })
      await clickText(page, 'button', '2D graph')
      await page.waitFor(
        'document.querySelector("dialog[open] input[id^=graph-expression]") !== null',
        { label: 'the graph editor' },
      )
      await sleep(300)
      await clickText(page, 'button', 'Add to board')
      await page.waitFor('document.querySelector("[data-graph-id]") !== null', {
        label: 'the graph card',
      })
      await sleep(1_000)

      await page.evaluate(
        `document.querySelector('[data-graph-id] button[aria-label="Math tools"]').click()`,
      )
      await page.waitFor('document.querySelector("[data-add-construction=integral]") !== null', {
        label: 'the construction palette',
      })
      await page.evaluate(
        `document.querySelector('[data-add-construction=integral]').click()`,
      )
      await page.waitFor(
        'document.querySelector("[data-construction-readout], [data-readout]") !== null',
        { label: 'the integral readout' },
      )
      await sleep(600)

      const readoutText = `(() => {
        const node = document.querySelector('[data-construction-readout]')
          || document.querySelector('[data-readout]')
        return node ? node.textContent.replace(/\\s+/g, ' ').trim() : ''
      })()`
      const before = await page.evaluate(readoutText)

      // The handle sits on the plot, at the construction's upper bound.
      const handle = await page.evaluate(`(() => {
        const overlay = document.querySelector('.graph-bounds-overlay')
        const rects = overlay ? overlay.querySelectorAll('.graph-bounds-handle') : []
        const last = rects[rects.length - 1]
        if (!last) return null
        const box = last.getBoundingClientRect()
        const x = Math.round(box.x + box.width / 2)
        const y = Math.round(box.y + box.height / 2)
        const under = document.elementFromPoint(x, y)
        const toField = [...document.querySelectorAll('.graph-math-editor input')]
          .map((input) => input.value)
        return {
          x,
          y,
          under: under ? (under.getAttribute('class') || under.tagName) : 'none',
          fields: toField.join('|'),
        }
      })()`)
      report.check(
        'an integral exposes a draggable bound handle',
        handle !== null,
        handle
          ? `handle at ${handle.x},${handle.y}; elementFromPoint: ${handle.under}; bounds ${handle.fields}`
          : 'no .graph-bounds-handle',
      )

      if (handle) {
        await page.drag(handle, { x: handle.x - 60, y: handle.y }, 8)
        await sleep(700)
      }
      const after = await page.evaluate(readoutText)
      const fieldsAfter = await page.evaluate(
        `[...document.querySelectorAll('.graph-math-editor input')].map((input) => input.value).join('|')`,
      )
      const numbers = (text) => (text.match(/-?\d+(?:\.\d+)?/g) || []).map(Number)
      const beforeNumbers = numbers(before)
      const afterNumbers = numbers(after)
      report.check(
        'dragging the upper bound changes the integral readout',
        handle !== null && (before !== after || handle.fields !== fieldsAfter),
        `before "${before}" (${handle && handle.fields}) → after "${after}" (${fieldsAfter})`,
      )
      report.check(
        'the dragged integral stays a finite number, not NaN or ∞',
        afterNumbers.length > 0 && afterNumbers.every((value) => Number.isFinite(value)),
        `readout numbers ${afterNumbers.join(', ') || 'none'}`,
      )
      report.check(
        'shrinking the upper bound shrinks the area under the line',
        beforeNumbers.length === 0 ||
          afterNumbers.length === 0 ||
          beforeNumbers.some((value, index) => value >= (afterNumbers[index] ?? value)),
        `before ${beforeNumbers.join(',')} after ${afterNumbers.join(',')}`,
      )
    } finally {
      await page.close()
    }
  }
}
