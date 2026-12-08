import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PageSession } from './lib/cdp.mjs'
import { apiRequest } from './lib/stack.mjs'

const card = '[data-graph3d-card]'
const layer = '.scene-annotation-layer'
const tools = '.scene-annotation-tools'
const screen = '[data-scene-annotation][data-coordinate-space="scene-screen"]'
const surface = '[data-scene-annotation][data-coordinate-space="scene-surface"]'
const element = (selector) => `document.querySelector(${JSON.stringify(selector)})`

async function button(page, label, scope = 'body') {
  const match = `[...${element(scope)}.querySelectorAll('button')].find((button) =>
    button.textContent.trim() === ${JSON.stringify(label)} || button.getAttribute('aria-label') === ${JSON.stringify(label)})`
  await page.waitFor(`Boolean((${match}) && !(${match}).disabled)`, { label })
  await page.evaluate(`(${match}).click()`)
}

async function field(page, selector, value) {
  await page.evaluate(`(() => {
    const input = ${element(selector)}
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
}

async function openRoom(stack, token, code) {
  const page = await PageSession.create(stack.browser)
  await page.setViewport(1440, 900)
  await page.navigate(`${stack.webUrl}/login`)
  await page.evaluate(`localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`)
  await page.navigate(`${stack.webUrl}/classroom/${code}`)
  await page.waitFor('document.querySelector(".board-toolbar") !== null', { label: 'classroom ready' })
  return page
}

async function point(page, nx, ny) {
  return page.evaluate(`(() => {
    const rect = ${element(layer)}.getBoundingClientRect()
    return { x: rect.left + rect.width * ${nx}, y: rect.top + rect.height * ${ny} }
  })()`)
}

async function drag(page, nx, ny, ex, ey) {
  const start = await point(page, nx, ny)
  const end = await point(page, ex, ey)
  await page.drag(start, end, 7)
}

async function visibleStrokePoint(page, selector) {
  return page.waitFor(`(() => {
    const visible = ${element(selector + ' path')}
    const svg = visible?.ownerSVGElement
    if (!svg) return false
    const rect = svg.getBoundingClientRect()
    const view = svg.viewBox.baseVal
    for (const fraction of [0.5, 0.7, 0.3, 0.9]) {
      const point = visible.getPointAtLength(visible.getTotalLength() * fraction)
      const x = rect.left + point.x * rect.width / view.width
      const y = rect.top + point.y * rect.height / view.height
      if (document.elementFromPoint(x, y)?.closest(${JSON.stringify(layer)}) === svg) return { x, y }
    }
    return false
  })()`, { label: 'an exposed point on the annotation stroke' })
}

async function mode(page, name, tool) {
  await button(page, name, tools)
  if (tool) await button(page, tool, tools)
  if (name !== 'Navigate') {
    await page.waitFor(`${element(layer)}?.classList.contains('is-active')`, { label: 'the annotation tool owns the plot' })
  }
}

async function drawLabel(page, text, nx, ny) {
  await button(page, 'Text', tools)
  const anchor = await point(page, nx, ny)
  await page.click(anchor.x, anchor.y)
  await page.waitFor(`Boolean(${element('[aria-label="3D annotation text"]')})`, { label: '3D label input' })
  await field(page, '[aria-label="3D annotation text"]', text)
  await button(page, 'Add label', tools)
}

const path = (selector) => `${element(selector + ' path')}?.getAttribute('d')`

async function paintEvidence(page, report, selector, filename) {
  await page.send('Page.bringToFront')
  const bounds = await page.evaluate(`(() => {
    const node = ${element(selector)}
    const { left, top, width, height } = node.getBoundingClientRect()
    return { left, top, width, height }
  })()`)
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  if (process.env.M8_ANNOTATION_EVIDENCE) writeFileSync(join(process.env.M8_ANNOTATION_EVIDENCE, filename), Buffer.from(data, 'base64'))
  const red = await page.evaluate(`(async () => {
    const source = new Image()
    source.src = 'data:image/png;base64,' + ${JSON.stringify(data)}
    await source.decode()
    const canvas = document.createElement('canvas')
    canvas.width = source.width
    canvas.height = source.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(source, 0, 0)
    const bounds = ${JSON.stringify(bounds)}
    const scale = source.width / innerWidth
    const pixels = ctx.getImageData(
      Math.floor((bounds.left - 4) * scale), Math.floor((bounds.top - 4) * scale),
      Math.ceil((bounds.width + 8) * scale), Math.ceil((bounds.height + 8) * scale),
    ).data
    let red = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 175 && pixels[i + 1] < 100 && pixels[i + 2] < 100) red++
    }
    return red
  })()`)
  report.check('a durable screen-space stroke paints visible pixels over 3D', red > 10, `${red} red pixels`)
}

export async function runSceneAnnotationSuite({ stack, report, teacherToken, studentToken, studentId }) {
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', { token: teacherToken, body: { name: '3D annotation acceptance' } })
  const invite = await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/invitations`, { token: teacherToken, body: {} })
  await apiRequest(stack.apiUrl, 'POST', '/rooms/join', { token: studentToken, body: { token: invite.token } })
  await apiRequest(stack.apiUrl, 'POST', `/rooms/${room.id}/members/${studentId}/admit`, { token: teacherToken, body: {} })
  let host = await openRoom(stack, teacherToken, room.room_code)
  let viewer
  try {
    // Creation starts at the chooser now: one entry point, and the kind is
    // chosen before the editor opens, so the scene is valid from the first frame.
    // The toolbar entry (distinct from the editor's own "Add graph" submit).
    await button(host, '+ Graph')
    await host.waitFor('document.querySelector(".graph-add-chooser") !== null', { label: 'the add chooser' })
    await host.evaluate(`(() => {
      const card = Array.from(document.querySelectorAll('.graph-add-chooser button'))
        .find((node) => (node.querySelector('strong')?.textContent || '').trim() === 'Surface')
      if (card) card.click()
      return Boolean(card)
    })()`)
    await button(host, '+ Parameter')
    await field(host, '.graph3d-object .graph-text-input-mono', 'a*x^2 + 0.1*y^2')
    await button(host, 'Add graph')
    await host.waitFor(`${element(card)}?.dataset.graph3dStatus === 'ready'`, { label: 'interactive geometry' })
    const id = await host.evaluate(`${element(card)}.dataset.graph3dCard`)
    viewer = await openRoom(stack, studentToken, room.room_code)
    await viewer.waitFor(`${element(card)}?.dataset.graph3dStatus === 'ready'`, { label: 'second WebGL scene' })

    await button(host, 'Annotate 3D graph', card)
    await mode(host, 'Draw on view', 'Rectangle')
    await host.evaluate(`${element(layer)}.focus()`)
    await host.key('Enter')
    await host.key('ArrowRight')
    await host.key('ArrowDown')
    await host.key('Enter')
    const rectangle = screen + '[data-kind="rectangle"]'
    await viewer.waitFor(path(rectangle), { label: 'the keyboard-created rectangle is synchronized' })
    await button(host, 'Undo mark', tools)
    await viewer.waitFor(`!${element(rectangle)}`, { label: 'keyboard rectangle undone' })
    report.check('keyboard drawing creates and undoes a real 3D view shape', true)
    await button(host, 'Pen', tools)
    await field(host, '[aria-label="New 3D mark colour"]', '#ef233c')
    await drag(host, 0.17, 0.57, 0.33, 0.71)
    await viewer.waitFor(path(screen), { label: 'the participant sees an authoritative view mark' })
    await paintEvidence(host, report, screen, 'm8-c3-2-view-mark.png')
    report.check('confirmed 3D screen marks synchronize to a second browser', true)

    await button(host, 'Top view', card)
    await button(host, 'Switch to orthographic', card)
    await host.waitFor(`${element(card)}?.dataset.graph3dProjection === 'orthographic'`, { label: 'orthographic surface picking' })
    await mode(host, 'Draw on surface', 'Pen')
    await drag(host, 0.48, 0.58, 0.56, 0.62)
    await viewer.waitFor(path(surface), { label: 'authoritative surface pen stroke' })
    const screenBefore = await host.evaluate(path(screen))
    const surfaceBefore = await host.evaluate(path(surface))
    await mode(host, 'Navigate')
    await host.drag(await point(host, 0.49, 0.59), await point(host, 0.57, 0.7), 5)
    await host.waitFor(`${path(surface)} && ${path(surface)} !== ${JSON.stringify(surfaceBefore)}`, { label: 'reprojected anchored stroke after orbit' })
    if (process.env.M8_ANNOTATION_EVIDENCE) {
      const { data } = await host.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(process.env.M8_ANNOTATION_EVIDENCE, 'm8-c3-2-surface-orbit.png'), Buffer.from(data, 'base64'))
    }
    report.check('orbit reprojects surface ink while the screen stroke stays fixed', await host.evaluate(path(screen)) === screenBefore)
    const beforeParameter = await host.evaluate(path(surface))
    await field(host, '[aria-label="Parameter a"]', '2')
    await host.evaluate(`${element('[aria-label="Parameter a"]')}.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'ArrowRight' }))`)
    await host.waitFor(`${path(surface)} && ${path(surface)} !== ${JSON.stringify(beforeParameter)}`, { label: 'surface stroke follows the parameter' })
    report.check('valid parameter changes move the attached stroke', true)

    await button(host, 'Top view', card)
    await mode(host, 'Draw on surface', 'Pen')
    const original = await host.evaluate(`document.querySelectorAll(${JSON.stringify(surface)}).length`)
    await drag(host, 0.02, 0.9, 0.07, 0.93)
    report.check('a surface gesture in empty space invents no geometry', await host.evaluate(`document.querySelectorAll(${JSON.stringify(surface)}).length`) === original)
    await drawLabel(host, 'Attached label', 0.56, 0.59)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Attached label'`, { label: 'the attached text is synchronized' })

    await mode(host, 'Draw on view', 'Select')
    const markId = await host.evaluate(`${element(surface + '[data-kind="text"]')}.dataset.sceneAnnotation`)
    await field(host, '[aria-label="Inspect 3D annotation"]', markId)
    await field(host, '[aria-label="Edit 3D annotation text"]', 'Revised label')
    await button(host, 'Apply', tools)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`, { label: 'a confirmed text edit' })
    await button(host, 'Undo mark', tools)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Attached label'`, { label: 'confirmed 3D undo' })
    await button(host, 'Redo mark', tools)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`, { label: 'confirmed 3D redo' })
    report.check('3D label editing, undo and redo converge in both browsers', true)

    const screenOriginal = await viewer.evaluate(path(screen))
    const moveFrom = await visibleStrokePoint(host, screen)
    await host.drag(moveFrom, { x: moveFrom.x + 26, y: moveFrom.y + 15 }, 5)
    await viewer.waitFor(`${path(screen)} && ${path(screen)} !== ${JSON.stringify(screenOriginal)}`,
      { label: 'the second browser sees moved view geometry' })
    report.check('moving a selected screen mark updates both browsers', true)

    await mode(host, 'Draw on surface', 'Eraser')
    const attachedPen = surface + '[data-kind="pen"]'
    const attachedOriginal = await viewer.evaluate(path(attachedPen))
    const erase = await visibleStrokePoint(host, attachedPen)
    await host.click(erase.x, erase.y)
    await viewer.waitFor(`!${element(attachedPen)}`, { label: 'peer receives whole-stroke erasure' })
    await button(host, 'Undo mark', tools)
    await viewer.waitFor(`${path(attachedPen)} === ${JSON.stringify(attachedOriginal)}`,
      { label: 'peer receives the identical restored attachment geometry' })
    report.check('the surface eraser and undo preserve attachment geometry', true)

    await button(viewer, 'Annotate 3D graph', card)
    await mode(viewer, 'Draw on view', 'Highlighter')
    report.check('a read-only participant can highlight but has no durable pen',
      await viewer.evaluate(`![...${element(tools)}.querySelectorAll('button')].some((button) => button.textContent === 'Pen')`))
    await drag(viewer, 0.64, 0.66, 0.81, 0.75)
    const temporary = (kind) => `${element(`[data-scene-pointer="${kind}"]`)}?.getTotalLength() > 10`
    await viewer.waitFor(temporary('highlight'), { label: 'rendered temporary highlight geometry' })
    report.check('view-space highlights do not appear at another camera angle',
      !await host.evaluate(temporary('highlight')))
    await button(host, 'Share 3D camera', card)
    await viewer.waitFor(`${element(card)}?.dataset.graph3dView === 'top' &&
      ${element(card)}?.dataset.graph3dProjection === 'orthographic'`, { label: 'a shared camera aligns participant annotations' })
    await button(viewer, 'Laser', tools)
    await drag(viewer, 0.63, 0.69, 0.82, 0.81)
    await viewer.waitFor(temporary('laser'), { label: 'rendered laser geometry' })
    await host.waitFor(temporary('laser'), { label: 'the same camera receives the live laser' })
    await viewer.waitFor(`!${element('[data-scene-pointer="laser"]')}`, { label: 'the laser expires' })
    report.check('the participant’s highlight and laser are visible transient geometry', true)

    const permission = (allowed) => apiRequest(stack.apiUrl, 'PATCH', `/rooms/${room.id}/members/${studentId}/permissions`, {
      token: teacherToken, body: { can_write: allowed },
    })
    await permission(true)
    await button(viewer, 'Pen', tools)
    const touchFrom = await point(viewer, 0.55, 0.75)
    const touchTo = await point(viewer, 0.68, 0.84)
    await viewer.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await viewer.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchFrom] })
    await viewer.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touchTo] })
    await viewer.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await viewer.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await host.waitFor(`document.querySelectorAll(${JSON.stringify(screen)}).length === 2`, { label: 'participant mark acknowledged' })
    report.check('a write-enabled participant can draw a durable mark with touch', true)
    const from = await point(viewer, 0.58, 0.7)
    const to = await point(viewer, 0.65, 0.72)
    await viewer.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 })
    await viewer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to, button: 'left', buttons: 1 })
    await permission(false)
    await viewer.waitFor(`!${element(layer)}?.classList.contains('is-active')`, { label: 'write revocation arrives mid-gesture' })
    await viewer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', buttons: 0, clickCount: 1 })

    const readLesson = () => apiRequest(stack.apiUrl, 'GET', `/rooms/${room.id}/lesson`, { token: teacherToken })
    await host.waitFor(`fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
    }).then(async (response) => {
      if (!response.ok) return false
      const annotations = (await response.json()).graph_annotations
      return annotations.some((mark) => mark.text === 'Revised label') &&
        annotations.filter((mark) => mark.coordinateSpace === 'scene-screen').length >= 2
    })`,
    { label: 'the authoritative lesson has saved scene annotations', timeoutMs: 20_000 })
    const saved = await readLesson()
    report.check('write revocation prevents a durable mark and transient marks stay out of storage',
      saved.graph_annotations.filter((mark) => mark.graphId === id && mark.coordinateSpace === 'scene-screen').length === 2 &&
      saved.graph_annotations.every((mark) => !['laser', 'highlight'].includes(mark.kind)) &&
      await viewer.evaluate(`document.querySelectorAll(${JSON.stringify(screen)}).length === 2`),
      `${saved.graph_annotations.length} durable marks in the API`)

    await viewer.close()
    viewer = undefined
    await host.close()
    host = undefined
    await stack.restartBackend()
    viewer = await openRoom(stack, studentToken, room.room_code)
    await viewer.waitFor(`${element(surface + '[data-kind="text"]')}?.textContent === 'Revised label'`,
      { label: 'a new participant context restores a durable mark after backend restart' })
    report.check('3D scene annotations restore from storage after a backend restart', true)
    host = await openRoom(stack, teacherToken, room.room_code)
    await host.waitFor(path(screen), { label: 'host restored screen marks' })
    await button(host, 'Edit 3D graph', card)
    await button(host, 'Add surface', '.graph-editor-dialog')
    await button(host, 'Remove surface 1', '.graph-editor-dialog')
    await button(host, 'Save changes', '.graph-editor-dialog')
    await viewer.waitFor(`!${element(surface)} && Boolean(${element(screen)})`,
      { label: 'removed surface marks disappear while screen marks survive' })
    report.check('object deletion removes only that surface’s attached marks', true)
    await button(host, 'Delete 3D graph', card)
    await viewer.waitFor(`!${element(card)}`, { label: 'participant sees the scene deletion' })
    await host.waitFor(`fetch(${JSON.stringify(`${stack.apiUrl}/rooms/${room.id}/lesson`)}, {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('math-classroom-auth-token-v1') },
    }).then(async (response) => response.ok && !(await response.json()).graph_annotations.some((mark) => mark.graphId === ${JSON.stringify(id)}))`,
    { label: 'stored marks are removed with their scene', timeoutMs: 20_000 })
    report.check('deleting the scene removes its saved 3D annotations', true)
  } finally {
    await viewer?.close()
    await host?.close()
  }
}
