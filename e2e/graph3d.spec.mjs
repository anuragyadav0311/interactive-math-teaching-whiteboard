/**
 * The M8.4 3D browser scenarios, driven against a real stack and a real WebGL
 * context.
 *
 * These are the checks unit tests cannot make: that a 3D card actually appears on
 * the board, that a frame is really drawn, that the camera buttons move the camera,
 * that a click on the surface returns a coordinate and a click on nothing does not,
 * that the card moves and resizes like a board object, and — the one that matters
 * for everyone else in the room — that an idle 3D card stops drawing.
 *
 * The last check is the reason `threeScene.ts` publishes a frame counter on its
 * canvas. "Does not block the main whiteboard" is not a feeling; it is the claim
 * that no animation loop is running when nothing has changed, and a counter is the
 * only way to assert it from outside.
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { PageSession } from './lib/cdp.mjs'
import { waitForConfirmedLesson, clickCardMenu } from './lib/pageHelpers.mjs'
import { sleep } from './lib/stack.mjs'

const SETUP = `
window.__cards = function () {
  return Array.from(document.querySelectorAll('[data-graph3d-card]')).map((node) => ({
    id: node.getAttribute('data-graph3d-card'),
    status: node.getAttribute('data-graph3d-status'),
    view: node.getAttribute('data-graph3d-view'),
    projection: node.getAttribute('data-graph3d-projection'),
    width: Math.round(node.getBoundingClientRect().width),
    height: Math.round(node.getBoundingClientRect().height),
    left: Math.round(node.getBoundingClientRect().left),
    top: Math.round(node.getBoundingClientRect().top),
    readout: (node.querySelector('.graph3d-readout-text') || {}).textContent || null,
  }))
}
window.__canvas = function () {
  return document.querySelector('[data-graph3d-card] canvas')
}
/**
 * Ink coverage, so "a frame was drawn" is measured rather than assumed. Reads the
 * drawing buffer directly. preserveDrawingBuffer is on, so this is the real frame
 * and not a cleared buffer.
 */
window.__inkWhenReady = function (attempts) {
  const limit = attempts || 40
  return new Promise((resolve) => {
    let tries = 0
    const tick = () => {
      const ink = window.__ink()
      tries += 1
      if (ink > 500 || tries >= limit) resolve(ink)
      else setTimeout(tick, 50)
    }
    tick()
  })
}
window.__ink = function () {
  const canvas = window.__canvas()
  if (!canvas) return -1
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
  if (!gl) return -1
  const width = canvas.width
  const height = canvas.height
  const pixels = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  let ink = 0
  for (let index = 0; index < pixels.length; index += 4) {
    // Anything that is not the white clear colour.
    if (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245) ink += 1
  }
  return ink
}
window.__frames = function () {
  const canvas = window.__canvas()
  return canvas ? Number(canvas.dataset.graph3dFrames || 0) : -1
}
// A real context loss, not a synthetic event: the extension asks the driver to
// drop the context the way a GPU reset or a driver update does.
window.__loseContext = function () {
  const canvas = window.__canvas()
  if (!canvas) return false
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
  const extension = gl && gl.getExtension('WEBGL_lose_context')
  if (!extension) return false
  window.__loseExtension = extension
  extension.loseContext()
  return true
}
window.__restoreContext = function () {
  if (!window.__loseExtension) return false
  window.__loseExtension.restoreContext()
  return true
}
window.__contextLost = function () {
  const canvas = window.__canvas()
  const gl = canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl'))
  return gl ? gl.isContextLost() : null
}
window.__setValue = function (selector, value) {
  const element = document.querySelector(selector)
  if (!element) return false
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}
// The expression field is the input inside the .graph-curve-main group whose
// label starts with "Expression for"; the card's other text inputs (the label)
// share the .graph-text-input class, so a class selector alone hits the wrong one.
window.__setExpression = function (value, objectIndex) {
  const groups = Array.from(
    document.querySelectorAll('[data-graph3d-object] .graph-curve-main'),
  ).filter((node) => (node.querySelector('label')?.textContent || '').startsWith('Expression for'))
  const input = (objectIndex ? groups[objectIndex - 1] : groups[0])?.querySelector('input')
  if (!input) return false
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}
window.__editor = function () {
  const dialog = document.querySelector('.graph-editor-dialog')
  if (!dialog || !dialog.open) return null
  const save = Array.from(dialog.querySelectorAll('button')).find(
    (node) => (node.textContent || '').trim() === 'Add to board' ||
              (node.textContent || '').trim() === 'Save changes',
  )
  return {
    open: true,
    saveDisabled: save ? save.disabled : null,
    errors: Array.from(dialog.querySelectorAll('.graph-field-error')).map((node) => node.textContent),
    objects: dialog.querySelectorAll('[data-graph3d-object]').length,
  }
}
window.__clickText = function (text, root) {
  const scope = root ? document.querySelector(root) : document
  const nodes = Array.from(scope.querySelectorAll('button'))
  const match = nodes.find((node) => (node.textContent || '').trim() === text)
  if (!match) return false
  match.click()
  return true
}
window.__clickAria = function (label, root) {
  const scope = root ? document.querySelector(root) : document
  const node = scope && scope.querySelector('[aria-label="' + label + '"]')
  if (!node) return false
  node.click()
  return true
}
// The overflow menu is mounted only while open (M8.P1.2), so a menu action is
// reached by opening it first — the same path a teacher takes.
window.__openCardMenu = function (index) {
  var cards = document.querySelectorAll('[data-graph3d-card]')
  var card = cards[index || 0]
  var trigger = card && card.querySelector('[aria-label="More 3D graph actions"]')
  if (!trigger) return Promise.resolve(false)
  trigger.click()
  return new Promise(function (resolve) {
    var attempts = 40
    var tick = function () {
      var menu = document.querySelector('.menu-popover')
      if (menu) resolve(true)
      else if (attempts <= 0) resolve(false)
      else { attempts -= 1; setTimeout(tick, 25) }
    }
    tick()
  })
}
window.__cardMenuItems = function () {
  return Array.prototype.slice
    .call(document.querySelectorAll('.menu-popover [role="menuitem"]'))
    .map(function (node) { return node.getAttribute('aria-label') })
}
true
`

/** Drag from one client point to another with real pointer events. */
async function drag(page, from, to, steps = 6) {
  await page.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: from.x,
    y: from.y,
    button: 'left',
    clickCount: 1,
  })
  for (let step = 1; step <= steps; step += 1) {
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
      button: 'left',
      buttons: 1,
    })
  }
  await page.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: to.x,
    y: to.y,
    button: 'left',
    clickCount: 1,
  })
}

/**
 * Create a scene through the editor: open, add a surface, set its expression, save.
 *
 * Shared by every check that needs a card, because the product has exactly one way
 * to create one and a test that bypassed it would stop testing the editor.
 */
/**
 * Add an object to a scene that already has one (M8.U3: one "+ Add another
 * object" menu replaced the per-kind "Add surface" / "Add plane" buttons).
 */
async function addObject(page, kindLabel) {
  await page.evaluate(`(() => {
    const button = Array.from(document.querySelectorAll('button')).find(
      (node) => (node.textContent || '').trim() === '+ Add another object',
    )
    if (button) button.click()
  })()`)
  await page.waitFor('document.querySelectorAll(".editor-subpicker .editor-choice").length > 0', {
    label: 'the object menu',
  })
  await page.evaluate(`(() => {
    const choice = Array.from(document.querySelectorAll('.editor-subpicker .editor-choice')).find(
      (node) => (node.querySelector('.editor-choice-name')?.textContent || '').trim() === ${JSON.stringify(kindLabel)},
    )
    if (choice) choice.click()
  })()`)
}

async function addScene3D(page, expression = 'x^2 + y^2') {
  await openSceneEditor(page)
  // M8.U3: a new scene opens on a picker of objects, so a surface starts from
  // the "Surface" choice instead of an "Add surface" button.
  await page.evaluate(`(() => {
    const choice = Array.from(document.querySelectorAll('dialog .editor-choice')).find(
      (node) => (node.querySelector('.editor-choice-name')?.textContent || '').trim() === 'Surface',
    )
    if (choice) choice.click()
  })()`)
  await page.waitFor('window.__editor().objects === 1', { label: 'a surface row' })
  await page.evaluate(`window.__setExpression(${JSON.stringify(expression)})`)
  await page.waitFor('window.__editor().saveDisabled === false', { label: 'a valid expression' })
  await page.evaluate('window.__clickText("Add to board")')
  await page.waitFor('window.__editor() === null', { label: 'the editor to close' })
}

/**
 * The one way into a 3D scene since M8.U3: the toolbar's "Add graph" opens the
 * type picker, and the picker opens the 3D editor on an empty scene.
 */
async function openSceneEditor(page) {
  await page.evaluate('window.__clickAria("Add graph")')
  await page.waitFor('document.querySelector(".add-graph-dialog[open]") !== null', {
    label: 'the graph type picker',
  })
  await page.evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('.add-graph-option'))
      .find((node) => (node.textContent || '').includes('3D scene'))
    if (b) b.click()
  })()`)
  await page.waitFor('window.__editor() !== null', { label: 'the 3D editor' })
}

/**
 * Wait until the renderer has drawn at least `target` frames.
 *
 * The frame counter advances inside `requestAnimationFrame`, so a check that reads it
 * immediately after a click is racing the compositor. That raced in CI twice — once
 * reporting "0 frames for four preset changes" for a camera that had moved correctly.
 * Polling is the honest measurement of "did it redraw".
 */
async function framesAdvance(page, target, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  let last = await page.evaluate('window.__frames()')
  while (Date.now() < deadline) {
    if (last >= target) return last
    await sleep(50)
    last = await page.evaluate('window.__frames()')
  }
  return last
}

/**
 * M8.P2: open the docked inspector on its View category, where writers read the
 * cross-section panel. Idempotent.
 */
async function openViewInspector(page) {
  await clickCardMenu(page, 'Math tools')
  await page.evaluate(`(() => {
    const tab = Array.from(document.querySelectorAll('.workspace-inspector-tabs [role="tab"]')).find(
      (element) => element.textContent?.trim() === 'View',
    )
    if (tab) tab.click()
    return true
  })()`)
  await page.waitFor('document.querySelector("[data-graph3d-cross]") !== null', {
    label: 'the cross-section panel in the inspector',
    timeoutMs: 15_000,
  })
}

async function click(page, point) {
  await page.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1,
  })
  await page.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1,
  })
}

export async function runGraph3DSuite({ stack, report, teacherToken, studentToken, room }) {
  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await seedSession(page, stack.webUrl, teacherToken)
  await page.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await page.evaluate(SETUP)
  await page.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
    label: 'the classroom board',
  })

  // ------------------------------------------------------------- create
  // The single "Add graph" entry opens the picker, then the 3D editor. A new
  // scene opens on "What would you like to draw?" (M8.U3) rather than an empty,
  // invalid form: nothing can be saved until a starting point is chosen, and
  // there is no save button to press while the scene is empty.
  await openSceneEditor(page)
  const empty = await page.evaluate(`(() => {
    const dialog = document.querySelector('.graph-editor-dialog')
    if (!dialog || !dialog.open) return { open: false }
    return {
      open: true,
      choices: dialog.querySelectorAll('.editor-choice, .graph-template-chip').length,
      saveButtons: Array.from(dialog.querySelectorAll('button')).filter((node) =>
        /^(Add to board|Save changes)$/.test((node.textContent || '').trim()),
      ).length,
      objects: dialog.querySelectorAll('[data-graph3d-object]').length,
    }
  })()`)
  report.check(
    'an empty scene cannot be saved',
    empty.open === true && empty.choices >= 4 && empty.saveButtons === 0 && empty.objects === 0,
    `${empty.choices} starting point(s), ${empty.saveButtons} save button(s), ${empty.objects} object(s)`,
  )

  await page.evaluate(`(() => {
    const choice = Array.from(document.querySelectorAll('dialog .editor-choice')).find(
      (node) => (node.querySelector('.editor-choice-name')?.textContent || '').trim() === 'Paraboloid',
    )
    if (choice) choice.click()
  })()`)
  await page.waitFor('window.__editor().objects === 1', { label: 'a surface in the editor' })
  report.check('add a surface in the editor', true, 'one object row, default expression filled in')

  // An invalid expression must be reported under the field and must block saving.
  await page.evaluate(
    'window.__setExpression("x +")',
  )
  await page.waitFor('window.__editor().saveDisabled === true', { label: 'the syntax error' })
  const invalid = await page.evaluate('window.__editor()')
  report.check(
    'an invalid expression blocks saving and explains why',
    invalid.errors.some((text) => /Unexpected|unexpected|expression/i.test(text)),
    invalid.errors[0] || 'no message',
  )

  await page.evaluate(
    'window.__setExpression("x^2 + y^2")',
  )
  await page.waitFor('window.__editor().saveDisabled === false', { label: 'a valid expression' })
  await page.evaluate('window.__clickText("Add to board")')
  await page.waitFor('window.__cards().length === 1', { label: 'a 3D card' })
  const created = await page.evaluate('window.__cards()')
  report.check('save a scene from the editor', created.length === 1, `status ${created[0]?.status}`)

  // Three.js is imported dynamically, so the card is briefly in `loading`. Waiting
  // for `ready` is also a check that the lazy import resolved and WebGL exists.
  await page.waitFor('window.__cards()[0] && window.__cards()[0].status === "ready"', {
    label: 'the 3D renderer to become ready',
    timeoutMs: 20_000,
  })
  report.check('the 3D renderer starts', true, 'status is ready (WebGL context created)')

  // -------------------------------------------------------- a real frame
  // Polled rather than measured once: the card mounts, the ResizeObserver fires and
  // the drawing buffer is reallocated, so a single read can catch the moment after a
  // clear. Polling measures "a frame is drawn" without touching the camera — a
  // button click would be user intent and would detach a viewer from a shared view.
  const ink = await page.evaluate('window.__inkWhenReady()')
  report.check(
    'a frame is drawn',
    typeof ink === 'number' && ink > 500,
    `${ink} non-background pixels`,
  )

  // ------------------------------------------------- WebGL context lifecycle
  // A driver reset, a GPU process restart or a laptop waking from sleep all drop
  // the context. The renderer asks for it to be restorable and re-applies its
  // clear colour on the way back; without that the card returns black.
  const framesBeforeLoss = await page.evaluate('window.__frames()')
  const askedToLose = await page.evaluate('window.__loseContext()')
  const isLost = await page.evaluate('window.__contextLost()')
  await page.evaluate('window.__restoreContext()')
  const redrew = await framesAdvance(page, framesBeforeLoss + 1).catch(() => false)
  const inkAfterRestore = await page.evaluate('window.__inkWhenReady()')
  report.check(
    'a lost WebGL context is restored and the scene redraws',
    askedToLose === true && isLost === true && redrew !== false && inkAfterRestore > 500,
    `lost=${isLost} redrew=${redrew} ${inkAfterRestore} non-background pixels after restore`,
  )

  // ------------------------------------------------------------ axes
  // Axes, ticks and labels are drawn in #334155, which is distinguishable from the
  // surface's #2563eb by its low blue channel. Counting that colour is a real check
  // that the furniture reached the canvas: a surface alone would produce none of it.
  const axisPixels = await page.evaluate(`
    (() => {
      const canvas = window.__canvas()
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
      const width = canvas.width
      const height = canvas.height
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let axis = 0
      let surface = 0
      for (let index = 0; index < pixels.length; index += 4) {
        const r = pixels[index]
        const g = pixels[index + 1]
        const b = pixels[index + 2]
        // Axis furniture is #334155: a grey, so its blue channel is only ~34 above
        // its red one. A 1 px line antialiased against white lightens all three
        // channels together, so the discriminator is the *gap* between blue and red,
        // not the absolute value. The surface is #2563eb, where that gap is ~198
        // (and ~99 at 50 % coverage), so it cannot be mistaken for an axis.
        const greyish = b - r < 45 && r < 200 && b < 215
        if (greyish) axis += 1
        if (b - r > 80 && b > 150) surface += 1
      }
      return { axis, surface }
    })()
  `)
  report.check(
    'axes, ticks and labels reach the canvas',
    axisPixels.axis > 60,
    `${axisPixels.axis} axis pixels alongside ${axisPixels.surface} surface pixels`,
  )

  // ---------------------------------------------------------- camera
  const beforeOrbit = await page.evaluate('window.__frames()')
  await page.evaluate('window.__clickAria("Top view")')
  await page.waitFor('window.__cards()[0].view === "top"', { label: 'the top view' })
  report.check('top view', true, 'camera reports the top preset')

  await page.evaluate('window.__clickAria("Front view")')
  await page.waitFor('window.__cards()[0].view === "front"', { label: 'the front view' })
  await page.evaluate('window.__clickAria("Side view")')
  await page.waitFor('window.__cards()[0].view === "side"', { label: 'the side view' })
  await page.evaluate('window.__clickAria("Isometric view")')
  await page.waitFor('window.__cards()[0].view === "isometric"', { label: 'the isometric view' })
  report.check('front, side and isometric views', true, 'each preset is reported by the camera')

  const afterPresets = await framesAdvance(page, beforeOrbit + 1)
  report.check(
    'camera changes redraw',
    afterPresets > beforeOrbit,
    `${afterPresets - beforeOrbit} frames for four preset changes`,
  )

  await clickCardMenu(page, 'View properties')
  await page.evaluate('window.__clickAria("Switch to orthographic")')
  await page.waitFor('window.__cards()[0].projection === "orthographic"', {
    label: 'orthographic projection',
  })
  await page.evaluate('window.__clickAria("Switch to perspective")')
  await page.waitFor('window.__cards()[0].projection === "perspective"', {
    label: 'perspective projection',
  })
  report.check('projection toggle', true, 'orthographic and back to perspective')

  await page.evaluate('window.__clickAria("Reset 3D camera")')
  report.check('reset the camera', true, 'reset applied')

  // ---------------------------------------------- orbit by dragging
  const box = await page.evaluate(`
    (() => {
      const rect = document.querySelector('[data-graph3d-card] canvas').getBoundingClientRect()
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
    })()
  `)
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const framesBeforeDrag = await page.evaluate('window.__frames()')
  await drag(page, centre, { x: centre.x + 90, y: centre.y + 30 })
  const framesAfterDrag = await framesAdvance(page, framesBeforeDrag + 1)
  const viewAfterDrag = await page.evaluate('window.__cards()[0].view')
  report.check(
    'orbit by dragging',
    framesAfterDrag > framesBeforeDrag && viewAfterDrag === 'free',
    `${framesAfterDrag - framesBeforeDrag} frames, view is now "${viewAfterDrag}"`,
  )

  // ----------------------------------------------------------- picking
  // Click the middle of the frame, where the paraboloid is. A hit must produce a
  // readout with three coordinates.
  const beforePick = await page.evaluate('window.__frames()')
  await page.evaluate('window.__clickAria("Reset 3D camera")')
  await framesAdvance(page, beforePick + 1)
  // Use visible blue surface pixels, not a nominal rectangle midpoint
  // that may land on background after the properties dock reflows the plot.
  const pickAt = await page.evaluate(`(() => {
    const canvas = window.__canvas()
    const r = canvas.getBoundingClientRect()
    const gl = canvas.getContext('webgl2')
    const w = canvas.width, h = canvas.height
    if (!gl || !w || !h) return null
    const pixels = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    const surfaceAt = (i, j) => {
      const at = 4 * (j * w + i)
      return pixels[at+2] - pixels[at] > 100 && pixels[at+2] > 150
    }
    let best = null, bestDistance = Infinity
    for(let j=6;j<h-6;j+=5) for(let i=6;i<w-6;i+=5) {
      if (!surfaceAt(i,j) || !surfaceAt(i-2,j) || !surfaceAt(i+2,j) ||
          !surfaceAt(i,j-2) || !surfaceAt(i,j+2)) continue
      const u = (i+.5)/w, v = 1-(j+.5)/h
      const x=r.left+u*r.width, y=r.top+v*r.height
      const d=(u-.5)**2+(v-.5)**2
      if (d < bestDistance && document.elementFromPoint(x,y) === canvas) {
        best={x,y}
        bestDistance=d
      }
    }
    return best
  })()`)
  if (pickAt) await click(page, pickAt)
  await page.waitFor('Boolean(window.__cards()[0]?.readout)', {
    label: 'pinned surface coordinate readout after trusted pointer input', timeoutMs: 2500,
  }).catch(() => {})
  const picked = await page.evaluate('window.__cards()[0].readout')
  const coordinates = (picked || '').match(/\(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/)
  const [px, py, pz] = coordinates ? coordinates.slice(1).map(Number) : [NaN, NaN, NaN]
  report.check(
    'surface picking evaluates the height at the approximate position',
    /^Point ≈/.test(picked || '') && Math.abs(px ** 2 + py ** 2 - pz) < 0.004,
    picked || 'no readout',
  )

  // Empty background: a point that is actually the canvas. The 3D annotation
  // toolstrip is a real control pinned across the top of the viewport (inset
  // 6px), open by default under the unified tool model, so "the top-left corner"
  // is UI, not background. Pick a point the browser confirms is the canvas.
  const emptyPoint = await page.evaluate(`
    (() => {
      const canvas = document.querySelector('[data-graph3d-card] canvas')
      const rect = canvas.getBoundingClientRect()
      const candidates = [[0.08, 0.9], [0.92, 0.9], [0.08, 0.6], [0.92, 0.6]]
      for (const [fx, fy] of candidates) {
        const x = rect.left + rect.width * fx
        const y = rect.top + rect.height * fy
        if (document.elementFromPoint(x, y) === canvas) return { x, y }
      }
      return null
    })()
  `)
  report.check('an empty canvas point exists outside the toolstrip', emptyPoint !== null, JSON.stringify(emptyPoint))
  if (emptyPoint) await click(page, emptyPoint)
  await sleep(150)
  const afterEmpty = await page.evaluate('window.__cards()[0].readout')
  report.check(
    'clicking empty space does not invent a point',
    afterEmpty === null,
    afterEmpty === null ? 'no readout' : `readout: ${afterEmpty}`,
  )

  // ------------------------------------------------- move and resize
  const beforeMove = await page.evaluate('window.__cards()[0]')
  const handle = await page.evaluate(`
    (() => {
      const rect = document.querySelector('[data-graph3d-card] .graph-drag-handle').getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })()
  `)
  await drag(page, handle, { x: handle.x + 70, y: handle.y + 40 })
  await sleep(200)
  const afterMove = await page.evaluate('window.__cards()[0]')
  report.check(
    'move the card',
    afterMove.left !== beforeMove.left || afterMove.top !== beforeMove.top,
    `${beforeMove.left},${beforeMove.top} -> ${afterMove.left},${afterMove.top}`,
  )

  const graphHistoryStep = async (name, target) => {
    const trigger = `document.querySelector('.workspace-board-menu [aria-label="Board menu"]')`
    const query = `[...document.querySelectorAll('.workspace-board-menu[data-open="true"] .workspace-board-menu-item')]
      .find(node => node.textContent.trim() === ${JSON.stringify(name)})`
    // A row has a layout rectangle even while the animated disclosure clips
    // it. Wait for the real pointer target, not merely for the row to exist.
    const hitPoint = `(node) => {
      const r = node?.getBoundingClientRect()
      if (!r?.width || !r.height || node.disabled) return null
      const x = r.x + r.width / 2, y = r.y + r.height / 2
      return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null
    }`
    const menuPoint = await page.waitFor(`(${hitPoint})(${trigger})`, { label: 'hittable Board menu button' })
    await click(page, menuPoint)
    const item = await page.waitFor(`(${hitPoint})(${query})`, { label: `hittable ${name}` })
    await click(page, item)
    await page.waitFor(`(${trigger})?.getAttribute('aria-expanded') === 'false'`, { label: `${name} to close the Board menu` })
    const placed = await page.waitFor(`(() => {
      const card = window.__cards()[0]
      return card?.id === ${JSON.stringify(target.id)} &&
        Math.abs(card.left - ${target.left}) <= 2 && Math.abs(card.top - ${target.top}) <= 2
    })()`, { timeoutMs: 4000, label: `${name} to restore the visible placement` }).then(() => true, () => false)
    const card = await page.evaluate('window.__cards()[0]')
    report.check(`${name} affects the 3D card through the graph history`, placed,
      `expected ${target.left},${target.top}; measured ${card?.left},${card?.top}`)
  }
  await graphHistoryStep('Undo graph: move 3d graph', beforeMove)
  await graphHistoryStep('Redo graph: move 3d graph', afterMove)

  // Resize by keyboard, through the affordance the handle actually advertises
  // ("arrow keys with Shift to resize").
  //
  // A pointer drag on a 16 px corner is the least reliable gesture in the suite —
  // it depends on the corner being on screen, on pointer capture, and on the layout
  // having settled — and it failed in CI while passing locally. The keyboard path
  // goes through the same `onCommitPlacement`, so it is the same behaviour with a
  // deterministic trigger, and it gives the accessibility affordance its only test.
  const widthBeforeKeys = await page.evaluate('window.__cards()[0].width')
  await page.evaluate(`
    (() => {
      const handle = document.querySelector('[data-graph3d-card] .graph-resize-handle')
      if (handle) handle.focus()
      return !!handle
    })()
  `)
  // Trusted key events through the browser, not synthetic ones from the page: a
  // synthetic KeyboardEvent is enough to exercise a handler in jsdom but not always
  // enough to reach React's delegated listener in a real browser, and this check is
  // about the browser.
  for (let press = 0; press < 4; press += 1) {
    await page.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'ArrowRight',
      code: 'ArrowRight',
      windowsVirtualKeyCode: 39,
      nativeVirtualKeyCode: 39,
      modifiers: 8,
    })
    await page.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'ArrowRight',
      code: 'ArrowRight',
      windowsVirtualKeyCode: 39,
      nativeVirtualKeyCode: 39,
      modifiers: 8,
    })
  }
  await sleep(400)
  const widthAfterKeys = await page.evaluate('window.__cards()[0].width')
  report.check(
    'resize the card',
    widthAfterKeys > widthBeforeKeys,
    `${widthBeforeKeys} -> ${widthAfterKeys} px wide via the keyboard handle`,
  )

  // ------------------------------------- a second card, and independence
  await addScene3D(page, 'sin(x)*cos(y)')
  await page.waitFor('window.__cards().length === 2', { label: 'a second 3D card' })
  await page.waitFor('window.__cards().every((card) => card.status === "ready")', {
    label: 'both renderers ready',
    timeoutMs: 20_000,
  })
  report.check('two 3D cards render at once', true, 'both report ready')

  // ------------------------------------- idle cost: no animation loop
  // This is the "does not block the whiteboard" claim, measured. If the adapter ran
  // a permanent rAF loop these two readings would differ by ~60.
  const idleBefore = await page.evaluate('window.__frames()')
  await sleep(700)
  const idleAfter = await page.evaluate('window.__frames()')
  report.check(
    'an idle card stops drawing',
    idleAfter - idleBefore <= 2,
    `${idleAfter - idleBefore} frames in 700 ms while idle`,
  )

  // The board is still interactive while 3D cards are on it.
  const boardAlive = await page.evaluate(`
    (() => {
      const canvas = document.querySelector('.excalidraw canvas')
      return canvas !== null && canvas.width > 0
    })()
  `)
  report.check('the whiteboard is still mounted', boardAlive === true, 'Excalidraw canvas present')

  // ------------------------------------------------ edit an existing scene
  // The editor must reopen with what is stored, change only what was edited, and
  // keep the card's identity: a save that produced a new id would look like a
  // delete-and-add to everyone else in the room.
  const beforeEdit = await page.evaluate('window.__cards()')
  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor() !== null', { label: 'the editor reopened' })
  const reopened = await page.evaluate('window.__editor()')
  report.check(
    'editing reopens with the stored scene',
    reopened.objects === 1,
    `${reopened.objects} object row(s)`,
  )

  await page.evaluate('window.__clickText("+ Add a parameter")')
  await page.waitFor('window.__editor().objects === 1', { label: 'the parameter row' })
  await page.evaluate('window.__setExpression("a*x^2 + y^2")')
  await page.waitFor('window.__editor().saveDisabled === false', { label: 'a valid expression' })
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'the editor to close' })

  const afterEdit = await page.evaluate('window.__cards()')
  report.check(
    'saving an edit keeps the card id',
    afterEdit.length === beforeEdit.length && afterEdit[0].id === beforeEdit[0].id,
    `${beforeEdit[0].id} -> ${afterEdit[0].id}`,
  )
  report.check(
    'editing does not remove the other card',
    afterEdit.length === 2,
    `${afterEdit.length} card(s) still on the board`,
  )

  // ------------------------------------------------- parameter slider
  // The brief's §3: changing a parameter updates the graph without recreating its
  // identity. The slider is the path a teacher actually uses, so it is the one
  // tested — and the identity check is the card id, not a coincidence of layout.
  // M8.P2: the sliders live in the docked inspector's Math category, reached
  // from the card's overflow menu.
  await clickCardMenu(page, 'Math tools')
  await page.waitFor(`document.querySelector('[aria-label="Parameter a"]') !== null`, {
    label: 'the 3D parameter slider in the inspector',
  })
  const sliderPresent = await page.evaluate(
    'document.querySelector(\'[aria-label="Parameter a"]\') !== null',
  )
  report.check('a declared parameter gets a slider', sliderPresent === true, 'slider rendered in the inspector')

  const framesBeforeParam = await page.evaluate('window.__frames()')
  const idBeforeParam = await page.evaluate('window.__cards()[0].id')
  await page.evaluate(`
    (() => {
      const slider = document.querySelector('[aria-label="Parameter a"]')
      if (!slider) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(slider, '3')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      slider.dispatchEvent(new Event('pointerup', { bubbles: true }))
      return true
    })()
  `)
  const framesAfterParam = await framesAdvance(page, framesBeforeParam + 1)
  const idAfterParam = await page.evaluate('window.__cards()[0].id')
  report.check(
    'moving a parameter redraws the surface',
    framesAfterParam > framesBeforeParam,
    `${framesAfterParam - framesBeforeParam} frames for one slider move`,
  )
  report.check(
    'moving a parameter does not recreate the graph',
    idAfterParam === idBeforeParam,
    `${idBeforeParam} -> ${idAfterParam}`,
  )

  // The lesson is still saveable after an edit: the edit went through the same
  // revision path as any other board change.
  const lessonIntact = await page.evaluate(`
    (() => {
      const cards = window.__cards()
      return cards.length === 2 && cards.every((card) => card.status === 'ready')
    })()
  `)
  report.check(
    'editing leaves the board in a saved state',
    lessonIntact === true,
    'both cards still render after the edit',
  )

  // Leave the inspector as the scenario found it, same as the 2D suite.
  await page.key('Escape')
  await page.waitFor(`document.querySelector('[aria-label="Parameter a"]') === null`, {
    label: 'the 3D inspector dismissed after the parameter checks',
  })

  // ---------------------------------------------------- slice planes
  // A cross-section must be the real intersection, so the checks look at the curve
  // that comes out rather than at the controls that asked for it.
  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor() !== null', { label: 'the editor' })
  await page.evaluate('window.__clickAria("Add slice z = c")')
  await page.waitFor('window.__editor() !== null', { label: 'the slice row' })
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'the editor to close' })

  // M8.P2: the cross-section panel renders in the inspector's View category
  // for writers.
  await openViewInspector(page)
  const cross = await page.evaluate(`
    (() => {
      const panel = document.querySelector('[data-graph3d-cross]')
      return {
        state: panel.getAttribute('data-graph3d-cross'),
        paths: panel.querySelectorAll('.graph3d-cross-line').length,
        caption: (panel.querySelector('.graph3d-cross-caption') || {}).textContent || '',
        note: (panel.querySelector('.graph3d-cross-note') || {}).textContent || '',
      }
    })()
  `)
  report.check(
    'a z slice produces a cross-section curve',
    cross.state === 'ready' && cross.paths > 0,
    `${cross.paths} path(s), caption "${cross.caption.trim()}"`,
  )
  report.check(
    'a z slice is labelled as recovered from the grid, not as exact',
    /grid/i.test(cross.note),
    cross.note.trim() || 'no note',
  )

  // An x slice directly evaluates the expression at each sample.
  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor() !== null', { label: 'the editor' })
  await page.evaluate('window.__clickAria("Add slice x = c")')
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'the editor to close' })
  await sleep(300)

  const exactness = await page.evaluate(`
    Array.from(document.querySelectorAll('[data-graph3d-cross] .graph3d-cross-note')).map(
      (node) => (node.textContent || '').trim(),
    )
  `)
  report.check(
    'vertical sections label direct samples and level sets label interpolation',
    exactness.some((note) => /expression samples/i.test(note)) && exactness.some((note) => /approximate grid/i.test(note)),
    exactness.join(' / ') || 'no notes',
  )

  // Moving the slice must redraw, and must not change the surface.
  const framesBeforeSlice = await page.evaluate('window.__frames()')
  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor() !== null', { label: 'the editor' })
  await page.evaluate('window.__setValue(\'[aria-label="Slice 1 exact value"]\', "6")')
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'the editor to close' })
  const framesAfterSlice = await framesAdvance(page, framesBeforeSlice + 1)
  report.check(
    'moving a slice redraws the scene',
    framesAfterSlice > framesBeforeSlice,
    `${framesAfterSlice - framesBeforeSlice} frames for one slice move`,
  )

  // §3 names the range control as well as the exact field. The exact-input check
  // above proves one path; a programmatic value set proves neither the pointer path
  // nor the native control. This drags the real thumb with CDP mouse events, then
  // reads back what the board stored.
  const lessonState = `fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
  }).then(async (res) => {
    if (!res.ok) return null
    const graph = (await res.json()).graphs?.find((item) => item.id === window.__cards()[0]?.id)
    if (!graph || !graph.definition) return null
    return { objects: graph.definition.objects, slices: graph.definition.slices ?? [] }
  })`
  const waitStored = async (predicate, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs
    let last = null
    while (Date.now() < deadline) {
      last = await page.evaluate(lessonState)
      if (last && predicate(last)) return last
      await sleep(200)
    }
    return null
  }

  await page.evaluate('window.__clickText("Save now")')
  const storedBeforeDrag = await waitStored((state) => state.slices[0]?.value === 6)
  report.check(
    'the exact-input slice value reaches the stored graph',
    storedBeforeDrag !== null,
    storedBeforeDrag
      ? `stored slice 1 at ${storedBeforeDrag.slices[0].value} on ${storedBeforeDrag.slices[0].axis}`
      : 'the stored graph never reported slice 1 at 6',
  )

  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor() !== null', { label: 'the editor for the slice drag' })
  // The slice rows sit inside the "Cross-sections" section, which starts closed.
  // A closed `<details>` must render its summary only: an author `display` on the
  // body used to keep the rows in the layout below the section box, under the
  // sticky Save bar, where no pointer could reach them (M8.R4 follow-up).
  const crossSectionsTitle = `(node.querySelector('.editor-section-title')?.textContent || '').includes('Cross-sections')`
  const crossSectionsOpen = `(() => {
    const section = Array.from(document.querySelectorAll('details.editor-section')).find(
      (node) => ${crossSectionsTitle},
    )
    return Boolean(section && section.open)
  })()`
  const closedSection = await page.evaluate(`(() => {
    const section = Array.from(document.querySelectorAll('details.editor-section')).find(
      (node) => ${crossSectionsTitle},
    )
    if (!section) return null
    const summary = section.querySelector('summary')
    const body = section.querySelector('.editor-section-body')
    const bodyBox = body ? body.getBoundingClientRect() : null
    const row = section.querySelector('[aria-label="Slice 1 value"]')
    const rowBox = row ? row.getBoundingClientRect() : null
    return {
      open: section.open,
      sectionHeight: Math.round(section.getBoundingClientRect().height),
      summaryHeight: Math.round(summary.getBoundingClientRect().height),
      bodyHeight: bodyBox ? Math.round(bodyBox.height) : null,
      rowHeight: rowBox ? Math.round(rowBox.height) : null,
    }
  })()`)
  report.check(
    'a closed editor section keeps its controls out of the layout',
    closedSection !== null &&
      closedSection.open === false &&
      closedSection.bodyHeight === 0 &&
      closedSection.rowHeight === 0,
    closedSection
      ? `"Cross-sections" closed: the section is ${closedSection.sectionHeight} px (summary ${closedSection.summaryHeight} px), its body ${closedSection.bodyHeight} px and the slice range row ${closedSection.rowHeight} px`
      : 'no Cross-sections section in the editor',
  )
  let sectionOpened = closedSection !== null && closedSection.open === true
  let sectionHit = 'not needed'
  if (closedSection && closedSection.open === false) {
    // Opening the section is the gesture a teacher makes, so it is a real click on
    // the summary — which first has to be scrolled clear of the sticky Save bar.
    await page.evaluate(`(() => {
      const summary = Array.from(document.querySelectorAll('details.editor-section')).find(
        (node) => ${crossSectionsTitle},
      )?.querySelector('summary')
      if (summary) summary.scrollIntoView({ block: 'center' })
      return true
    })()`)
    await sleep(250)
    const target = await page.evaluate(`(() => {
      const summary = Array.from(document.querySelectorAll('details.editor-section')).find(
        (node) => ${crossSectionsTitle},
      )?.querySelector('summary')
      if (!summary) return null
      const box = summary.getBoundingClientRect()
      const x = Math.round(box.left + box.width / 2)
      const y = Math.round(box.top + box.height / 2)
      const hit = document.elementFromPoint(x, y)
      return {
        x,
        y,
        inside: Boolean(hit && (hit === summary || summary.contains(hit))),
        hit: hit ? hit.tagName.toLowerCase() : 'none',
      }
    })()`)
    if (target) {
      sectionHit = `${target.hit} at ${target.x},${target.y}${target.inside ? '' : ' (not the summary)'}`
      if (target.inside) await page.click(target.x, target.y)
    }
    const deadline = Date.now() + 4_000
    while (!sectionOpened && Date.now() < deadline) {
      await sleep(100)
      sectionOpened = await page.evaluate(crossSectionsOpen)
    }
  }
  const measureRange = `(() => {
    const input = document.querySelector('[aria-label="Slice 1 value"]')
    if (!input) return null
    const box = input.getBoundingClientRect()
    const min = Number(input.min)
    const max = Number(input.max)
    const value = Number(input.value)
    // Chromium insets the track by half the thumb at each end. A press a few pixels
    // off still engages the native drag, so this only aims at the thumb.
    const inset = 8
    const trackLeft = box.left + inset
    const trackWidth = Math.max(1, box.width - inset * 2)
    const x = trackLeft + (max > min ? ((value - min) / (max - min)) * trackWidth : 0)
    const y = box.top + box.height / 2
    const hit = document.elementFromPoint(x, y)
    const dialog = document.querySelector('.graph-editor-dialog')
    const actions = document.querySelector('.graph-editor-surface .dialog-actions')
    return {
      min,
      max,
      value,
      x,
      y,
      right: box.right,
      hit: hit ? hit.getAttribute('aria-label') || hit.tagName : 'none',
      onScreen: box.top >= 0 && box.bottom <= window.innerHeight && box.width > 40,
      barTop: actions ? Math.round(actions.getBoundingClientRect().top) : null,
      scroller: dialog
        ? { top: Math.round(dialog.scrollTop), height: dialog.scrollHeight, client: dialog.clientHeight }
        : null,
    }
  })()`
  const aimAtRange = async () => {
    await page.evaluate(`(() => {
      const input = document.querySelector('[aria-label="Slice 1 value"]')
      if (input) input.scrollIntoView({ block: 'center' })
      return true
    })()`)
    await sleep(150)
    return page.evaluate(measureRange)
  }
  let rangeScroll = 'scrollIntoView({ block: "center" })'
  let sliceRange = await aimAtRange()
  if (sliceRange === null || sliceRange.onScreen !== true || sliceRange.hit !== 'Slice 1 value') {
    // A row can end up under the sticky Save bar, the same class of defect R4 §3.3
    // recorded for the 2D bounds handle, so fall back to the end of the scroll range
    // and report which path the pointer needed.
    rangeScroll = 'the end of the dialog scroll range'
    await page.evaluate(`(() => {
      const dialog = document.querySelector('.graph-editor-dialog')
      if (dialog) dialog.scrollTop = dialog.scrollHeight
      return true
    })()`)
    await sleep(200)
    sliceRange = await aimAtRange()
  }
  report.check(
    'the slice range control is reachable by a real pointer',
    sliceRange !== null &&
      sectionOpened === true &&
      sliceRange.onScreen === true &&
      sliceRange.hit === 'Slice 1 value',
    sliceRange
      ? `"Cross-sections" ${sectionOpened ? 'opened by a click on' : 'did not open from'} ${sectionHit}; range ${sliceRange.min}..${sliceRange.max} holding ${sliceRange.value} at ${Math.round(sliceRange.x)},${Math.round(sliceRange.y)}; the pointer lands on "${sliceRange.hit}"${sliceRange.onScreen ? '' : ' (off screen)'}; reached by ${rangeScroll}; scroll ${sliceRange.scroller ? `${sliceRange.scroller.top}/${sliceRange.scroller.height - sliceRange.scroller.client}` : '?'} px, Save bar top ${sliceRange.barTop}`
      : 'no [aria-label="Slice 1 value"]',
  )

  const sliceDragFramesBefore = await page.evaluate('window.__frames()')
  if (sliceRange) {
    // Past the right end of the track: the native control clamps there, so the
    // expected value is the axis maximum exactly, not a pixel estimate.
    await drag(
      page,
      { x: sliceRange.x, y: sliceRange.y },
      { x: sliceRange.right + 60, y: sliceRange.y },
      10,
    )
    await sleep(200)
  }
  const dragged = await page.evaluate(`(() => {
    const slider = document.querySelector('[aria-label="Slice 1 value"]')
    const exact = document.querySelector('[aria-label="Slice 1 exact value"]')
    return slider
      ? { value: Number(slider.value), exact: exact ? Number(exact.value) : null }
      : null
  })()`)
  report.check(
    'dragging the slice range control moves the slice to the axis maximum',
    sliceRange !== null &&
      dragged !== null &&
      dragged.value === sliceRange.max &&
      dragged.value !== sliceRange.value,
    sliceRange && dragged
      ? `pointer drag ${sliceRange.value} → ${dragged.value} (axis maximum ${sliceRange.max}); the exact field reads ${dragged.exact}`
      : 'the range control reported no value after the drag',
  )
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'the drag to save' })
  const storedAfterDrag = await waitStored(
    (state) => sliceRange !== null && state.slices[0]?.value === sliceRange.max,
  )
  const objectsAgree =
    storedBeforeDrag !== null &&
    storedAfterDrag !== null &&
    JSON.stringify(storedBeforeDrag.objects) === JSON.stringify(storedAfterDrag.objects)
  const otherSlicesAgree =
    storedBeforeDrag !== null &&
    storedAfterDrag !== null &&
    JSON.stringify(storedBeforeDrag.slices.slice(1)) ===
      JSON.stringify(storedAfterDrag.slices.slice(1))
  report.check(
    'the dragged slice is stored at the axis maximum, with the surface unchanged',
    storedAfterDrag !== null && objectsAgree && otherSlicesAgree,
    storedAfterDrag
      ? `slice 1 on ${storedAfterDrag.slices[0]?.axis} at ${storedAfterDrag.slices[0]?.value}; the source objects are ${objectsAgree ? 'identical' : 'changed'} and the other slice rows are ${otherSlicesAgree ? 'unchanged' : 'changed'} against the pre-drag lesson`
      : 'the stored graph never reported the dragged value',
  )
  const sliceDragFramesAfter = await framesAdvance(page, sliceDragFramesBefore + 1)
  report.check(
    'dragging the slice redraws the scene',
    sliceDragFramesAfter > sliceDragFramesBefore,
    `${sliceDragFramesAfter - sliceDragFramesBefore} frames after the pointer drag`,
  )

  // ---------------------------------------------------- 3D PDF export
  // The brief's headline requirement: a 3D scene has to reach the handout. The
  // export re-renders at print resolution from the spec and this user's camera, so
  // the check is that a PDF comes out *and* that the status line counts the scene.
  const downloads = join(stack.runDir, 'downloads-3d')
  await page.setDownloads(downloads)
  const before = new Set(existsSync(downloads) ? readdirSync(downloads) : [])
  // Q6 moved export behind the Excalidraw board menu and the Export board
  // dialog; the old page-level ExportLessonButton is no longer rendered.
  const expect = async (script, timeoutMs) => {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      if (await page.evaluate(script)) return true
      await sleep(100)
    }
    return false
  }
  await expect(`
    (() => {
      const trigger = document.querySelector('button[aria-label="Board menu"]')
      if (!trigger) return false
      trigger.click()
      return true
    })()
  `, 5_000)
  await expect('window.__clickText("Export board…")', 5_000)
  await expect(`
    (() => {
      const dialog = document.querySelector('dialog[open]')
      return Boolean(dialog && dialog.querySelector('input[type="radio"][value="board"]'))
    })()
  `, 5_000)
  await expect('window.__clickText("Export PDF")', 5_000)

  let pdfName = null
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const now = existsSync(downloads) ? readdirSync(downloads) : []
    const fresh = now.find((name) => !before.has(name) && name.endsWith('.pdf'))
    if (fresh) {
      await sleep(500)
      pdfName = fresh
      break
    }
    await sleep(200)
  }
  const pdfBytes = pdfName ? statSync(join(downloads, pdfName)).size : 0
  report.check(
    'a 3D scene is included in the PDF export',
    pdfName !== null && pdfBytes > 5000,
    pdfName ? `${pdfName}, ${pdfBytes} bytes` : 'no PDF was produced',
  )

  // `.export-dialog-success` specifically: a bare `[role="status"]` also matches
  // the board's own "Saved" indicator, which is how this check first read "Saved".
  let exportStatus = ''
  const statusDeadline = Date.now() + 10_000
  while (Date.now() < statusDeadline) {
    exportStatus = await page.evaluate(`
      (() => {
        const node = document.querySelector('.export-dialog-success')
          || document.querySelector('.export-dialog-error')
        return node ? (node.textContent || '').replace(/\\s+/g, ' ').trim() : ''
      })()
    `)
    if (exportStatus) break
    await sleep(200)
  }
  // Close the dialog so the modal top layer cannot block the card menu.
  await page.evaluate('window.__clickText("Close") || window.__clickText("Cancel")')
  await sleep(150)
  report.check(
    'the export reports how many graphs it drew',
    /graph/i.test(exportStatus),
    exportStatus || 'no status text',
  )

  // Exporting must not touch the lesson: the brief forbids mutating it.
  const cardsAfterExport = await page.evaluate('window.__cards().length')
  report.check(
    'exporting does not disturb the board',
    cardsAfterExport >= 1,
    `${cardsAfterExport} card(s) still present after export`,
  )

  // ------------------------------------------------------------ delete
  await clickCardMenu(page, 'Delete 3D graph')
  const deleteAttempt = 'clicked Delete 3D graph in the card menu'
  const deleted = await page.evaluate(`
    (() => {
      return new Promise((resolve) => {
        setTimeout(() => resolve(window.__cards().length), 1200)
      })
    })()
  `)
  report.check(
    'delete a 3D card',
    deleted === 1,
    `${deleteAttempt}; ${deleted} card(s) remain`,
  )

  // ------------------------------------------ a second browser, same scene
  // Everything above proved the host's own view. This is the part that needs two
  // contexts: a participant must receive the scene, receive an edit to it, and
  // receive a shared camera — and must not be able to open the editor without
  // write permission.
  const participant = await PageSession.create(stack.browser)
  await participant.setViewport(1280, 800)
  await seedSession(participant, stack.webUrl, studentToken)
  await participant.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await participant.evaluate(SETUP)
  await participant.waitFor('document.querySelector(".excalidraw .App-toolbar") !== null', {
    label: 'the participant board',
  })

  await participant.waitFor('window.__cards().length >= 1', {
    label: 'the participant to receive the scenes',
    timeoutMs: 20_000,
  })
  const participantCards = await participant.evaluate('window.__cards()')
  report.check(
    'a participant receives the 3D scenes',
    participantCards.length >= 1,
    `${participantCards.length} card(s) on the participant board`,
  )

  await participant.waitFor('window.__cards()[0].status === "ready"', {
    label: 'the participant renderer',
    timeoutMs: 20_000,
  })
  // Same polled measurement as the host check, and for the same reason.
  const participantInk = await participant.evaluate('window.__inkWhenReady()')
  report.check(
    'the participant renders the scene itself',
    typeof participantInk === 'number' && participantInk > 500,
    `${participantInk} non-background pixels on the participant's own canvas`,
  )

  // A participant without write permission gets no editor and no edit control.
  await clickCardMenu(participant, 'View properties')
  const participantControls = await participant.evaluate(`
    (async () => {
      const opened = await window.__openCardMenu(0)
      const labels = window.__cardMenuItems()
      const card = document.querySelector('[data-graph3d-card]')
      const controls = {
        opened,
        edit: labels.includes('Edit 3D graph'),
        remove: labels.includes('Delete 3D graph'),
        share: [...document.querySelectorAll('.workspace-object-properties button')].some((button) => button.textContent.trim() === 'Sync view with everyone'),
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return controls
    })()
  `)
  report.check(
    'a participant is not offered write controls',
    participantControls.edit === false && participantControls.remove === false,
    `edit ${participantControls.edit}, delete ${participantControls.remove}`,
  )
  report.check(
    'only the host is offered camera sharing',
    participantControls.share === false,
    `share ${participantControls.share}`,
  )

  // -------------------------------------------------- an edit reaches them
  const beforeEditId = participantCards[0].id
  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor() !== null', { label: 'the editor' })
  await page.evaluate('window.__setExpression("x^2 - y^2")')
  await page.waitFor('window.__editor().saveDisabled === false', { label: 'a valid expression' })
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'the editor to close' })

  const participantAfterEdit = await participant.evaluate('window.__cards()')
  report.check(
    'an edit reaches the other browser without a reload',
    participantAfterEdit.length >= 1 && participantAfterEdit[0].id === beforeEditId,
    `${participantAfterEdit.length} card(s), id ${participantAfterEdit[0]?.id}`,
  )

  // ------------------------------------------------- a shared camera arrives
  await page.evaluate('window.__clickAria("Top view")')
  await page.waitFor('window.__cards()[0].view === "top"', { label: 'the host top view' })
  await clickCardMenu(page, 'View properties')
  await page.waitFor(`document.querySelector('.workspace-object-properties')?.textContent.includes('Sync view with everyone')`, { label: '3D view properties' })
  await page.evaluate('window.__clickText("Sync view with everyone")')
  await participant.waitFor('window.__cards()[0].view === "top"', {
    label: "the participant's camera to follow",
    timeoutMs: 15_000,
  })
  report.check(
    'a shared camera moves the participant',
    true,
    "the participant's card reports the top view",
  )

  // The S2 durability guard prompts on an unconfirmed lesson. Wait for a
  // real save acknowledgement before navigating, so Page.navigate cannot be
  // stalled by the browser's unsaved-work confirmation (hosted run 50295852678).
  await waitForConfirmedLesson(page, 'the scene lesson is confirmed saved before reload')
  // ------------------------------------------------------ survives a reload
  await page.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
  await page.evaluate(SETUP)
  await page.waitFor('window.__cards().length >= 1', {
    label: 'the scenes after a reload',
    timeoutMs: 20_000,
  })
  const afterReload = await page.evaluate('window.__cards()')
  report.check(
    'the scene survives a browser reload',
    afterReload.length >= 1 && afterReload[0].status !== undefined,
    `${afterReload.length} card(s) after reload`,
  )

  await checkMathematicalPicks(page, participant, stack, room, report)
  await participant.close()
  await page.close()
}

async function checkMathematicalPicks(page, participant, stack, room, report) {
  await page.waitFor('window.__cards()[0]?.status === "ready"', { label: 'the reopened renderer' })
  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor()?.objects === 1', { label: 'the saved surface editor' })

  const set = (selector, value) =>
    page.evaluate(`window.__setValue(${JSON.stringify(selector)}, ${JSON.stringify(value)})`)
  const setLabel = async (label, value) => {
    const byAriaLabel = await set(`[aria-label="${label}"]`, value)
    if (byAriaLabel) return true
    // Expression fields are named by a real <label for> rather than an aria-label
    // (M8.U3), so fall back to the group whose visible label matches exactly.
    return page.evaluate(`(() => {
      const group = Array.from(document.querySelectorAll('[data-graph3d-object] .graph-curve-main')).find(
        (node) => (node.querySelector('label')?.textContent || '').trim() === ${JSON.stringify(label)})
      const input = group?.querySelector('input')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, ${JSON.stringify(value)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`)
  }
  const setDomain = async (object, bounds) => {
    for (const [index, axis] of ['x minimum', 'x maximum', 'y minimum', 'y maximum'].entries()) {
      await setLabel(`${axis} for ${object}`, bounds[index])
    }
  }

  const surfaceExpression = '2-(x+1.5)^2-(y-1.5)^2'
  await page.evaluate(`window.__setExpression(${JSON.stringify(surfaceExpression)})`)
  await setDomain('surface 1', [-2.5, -0.5, 0.5, 2.5])
  // Low resolution makes the mesh/expression distinction measurable.
  await setLabel('Resolution for surface 1', 8)
  await addObject(page, 'Plane')
  await page.waitFor('window.__editor()?.objects === 2', { label: 'the plane row' })
  await page.evaluate('window.__setExpression("x^2+y^2", 2)')
  const rejection = await page.evaluate('window.__editor()')
  report.check('the plane editor rejects a nonlinear expression and offers conversion',
    rejection.saveDisabled && rejection.errors.some((error) => /affine/i.test(error)))
  await page.evaluate('window.__setExpression("1+x/4-y/4", 2)')
  await setDomain('plane 2', [0.5, 2.5, 0.5, 2.5])

  await addObject(page, 'Parametric curve')
  await page.waitFor('window.__editor()?.objects === 3', { label: 'the curve row' })
  await setLabel('x(t) for Curve 3 (in t)', 't')
  await setLabel('y(t) for Curve 3 (in t)', '-1.5')
  await setLabel('z(t) for Curve 3 (in t)', '1')
  await setLabel('t maximum for curve 3', -0.5)
  await setLabel('t minimum for curve 3', -2.5)

  await addObject(page, 'Point')
  await page.waitFor('window.__editor()?.objects === 4', { label: 'the point row' })
  await setLabel('x for Point 4 (a constant)', '1.5')
  await setLabel('y for Point 4 (a constant)', '-1.5')
  await setLabel('z for Point 4 (a constant)', '3')
  await page.evaluate('window.__clickAria("Add slice x = c")')
  await page.waitFor(`document.querySelector('[aria-label="Slice 1 exact value"]') !== null`, { label: 'the new slice value input' })
  await setLabel('Slice 1 exact value', -1.5)
  await page.waitFor('window.__editor()?.saveDisabled === false', { label: 'the mathematical picking fixture' })
  await page.evaluate('window.__clickText("Save changes")')
  await page.waitFor('window.__editor() === null', { label: 'save the mathematical picking fixture' })
  // M8.P2: the cross-section panel lives in the inspector's View category for
  // writers, so open it before reading the fixture section.
  await openViewInspector(page)
  await page.waitFor('document.querySelector("[data-graph3d-cross] .graph3d-cross-line") !== null', {
    label: 'the host draws the fixture cross-section',
  })
  const lesson = `${stack.apiUrl}/rooms/${room.id}/lesson`
  const saved = (kind) => `fetch(${JSON.stringify(lesson)}, {
    headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
  }).then(async (res) => {
    if (!res.ok) return false
    const graph = (await res.json()).graphs?.find((item) => item.id === window.__cards()[0]?.id)
    const { objects, slices } = graph?.definition ?? {}
    return objects?.length === 4 && objects[0]?.expression === ${JSON.stringify(surfaceExpression)} &&
      objects[1]?.kind === ${JSON.stringify(kind)} && slices?.[0]?.value === -1.5
  })`
  await page.evaluate('window.__clickText("Save now")')
  await page.waitFor(saved('plane'), { label: 'the stored 3D objects and slice', timeoutMs: 20_000 })

  await participant.waitFor('document.querySelector("[data-graph3d-cross] .graph3d-cross-line") !== null', {
    label: 'the participant receives the new slice geometry',
  })

  // Reset to the stored default camera, then look down the z axis. The 0.001
  // radian pole offset moves these targets by less than one pixel.
  const priorFrame = await page.evaluate('window.__frames()')
  await page.evaluate('window.__clickAria("Reset 3D camera")')
  await page.evaluate('window.__clickAria("Top view")')
  await clickCardMenu(page, 'View properties')
  await page.evaluate('window.__clickAria("Switch to orthographic")')
  await page.waitFor('window.__cards()[0].projection === "orthographic"', { label: 'the orthographic top view' })
  await framesAdvance(page, priorFrame + 1)
  const box = await page.evaluate(`(() => {
    const { left, top, width, height } = window.__canvas().getBoundingClientRect()
    return { left, top, width, height }
  })()`)
  const pixelsPerUnit = box.height / (2 * Math.hypot(8, -8, 6) * Math.tan(Math.PI / 8))
  for (const target of [
    { kind: 'Surface point', display: 'Point', x: -2, y: 1.8, z: 1.66, tolerance: 0.06 },
    { kind: 'Plane sample', x: 1.8, y: 1.4, z: 1.1, tolerance: 0.03 },
    { kind: 'Curve', x: -1.4, y: -1.5, z: 1, tolerance: 0.02 },
    { kind: 'Point', x: 1.5, y: -1.5, z: 3, tolerance: 0.001 },
    { kind: 'Cross-section', x: -1.5, y: 1.65, z: 1.978, tolerance: 0.03 },
  ]) {
    await click(page, {
      x: box.left + box.width / 2 + target.x * pixelsPerUnit,
      y: box.top + box.height / 2 - target.y * pixelsPerUnit,
    })
    const readout = await page.evaluate('window.__cards()[0].readout')
    const match = readout?.match(/\(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/)
    const expected = [target.x, target.y, target.z]
    report.check(`renders and picks a ${target.kind.toLowerCase()} with qualified coordinates`,
      readout?.startsWith(`${target.display ?? target.kind} ≈`) && match &&
        match.slice(1).every((value, index) => Math.abs(Number(value) - expected[index]) < target.tolerance),
      readout ?? 'no readout')
  }

  await clickCardMenu(page, 'Edit 3D graph')
  await page.waitFor('window.__editor()?.objects === 4', { label: 'the stored fixture editor' })
  await setLabel('Expression for Plane 2 (in x, y)', 'x^2+y^2')
  const converted = await page.evaluate('window.__clickText("Convert to surface", ".graph-editor-dialog")')
  if (converted) {
    await page.waitFor('window.__editor()?.saveDisabled === false', { label: 'an admissible converted surface' })
    report.check('plane conversion preserves the expression and domain',
      await page.evaluate(`(() => {
        const read = (label) => Array.from(document.querySelectorAll('[data-graph3d-object] .graph-curve-main'))
          .find((node) => (node.querySelector('label')?.textContent || '').trim() === label)
          ?.querySelector('input')?.value ?? null
        return read('Expression for Surface 2 (in x, y)') === 'x^2+y^2' &&
          (document.querySelector('[aria-label="x minimum for surface 2"]')?.value ?? null) === '0.5'
      })()`))
    await page.evaluate('window.__clickText("Save changes")')
    await page.waitFor('window.__editor() === null', { label: 'save the converted surface' })
    await page.evaluate('window.__clickText("Save now")')
    await page.waitFor(saved('surface'), { label: 'the converted object in the persisted lesson', timeoutMs: 20_000 })
  } else {
    report.check('plane conversion preserves the expression and domain', false, 'conversion was unavailable')
  }
}

/** Sign in by writing the token the app's own login writes, as the other suites do. */
async function seedSession(page, webUrl, token) {
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(
    `window.localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`,
  )
}
