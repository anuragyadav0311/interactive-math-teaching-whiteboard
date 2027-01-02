import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
import { buildScene } from '../frontend/src/graph3d/buildScene.ts'

const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
const stack = new Stack()
let browser
const deadline = setTimeout(async () => {
  await browser?.close()
  await stack.stop()
  process.exit(1)
}, 150_000).unref()

const button = (page, name) => page.getByRole('button', { name, exact: true })
const check = (name, ok) => {
  assert(ok, name)
  console.log('PASS', name)
}
const until = async (read, message) => {
  const end = Date.now() + 25_000
  do {
    const value = await read()
    if (value) return value
    await sleep(75)
  } while (Date.now() < end)
  throw new Error(message)
}

try {
  await stack.start({ frontendMode: 'fastapi' })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  const post = (path, token, body) => apiRequest(stack.apiUrl, 'POST', path, { token, body })
  const register = (name, email) => post('/auth/register', undefined, {
    name, email, password: 'Disposable-Implicit-2027!',
  })
  const host = await register('Implicit host', 'implicit-host@example.com')
  const peer = await register('Implicit peer', 'implicit-peer@example.com')
  const room = await post('/rooms', host.access_token, { name: 'Implicit surface classroom', subject: 'Mathematics' })
  const root = `/rooms/${room.id}`
  const invite = await post(`${root}/invitations`, host.access_token)
  await post('/rooms/join', peer.access_token, { token: invite.token })
  await post(`${root}/members/${peer.user.id}/admit`, host.access_token)

  const open = async (actor) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, acceptDownloads: true })
    page.setDefaultTimeout(18_000)
    await page.addInitScript((token) => {
      localStorage.setItem('math-classroom-auth-token-v1', token)
      window.implicitPrintLines = []
      const fillText = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        window.implicitPrintLines.push(String(text))
        return fillText.call(this, text, ...args)
      }
    }, actor.access_token)
    await page.goto(`${stack.webUrl}/classroom/${room.room_code}`)
    return page
  }
  const [teacher, viewer] = await Promise.all([open(host), open(peer)])
  await button(teacher, 'Add graph').click()
  await teacher.locator('.add-graph-option').filter({ hasText: '3D scene' }).click()
  const editor = teacher.locator('dialog.graph-editor-dialog[open]')
  await editor.getByRole('button', { name: /^Sphere / }).click()
  const input = editor.getByRole('textbox', { name: /^Equation for Sphere/ })
  check('Sphere is an editable equation in x, y and z', await input.inputValue() === 'x^2 + y^2 + z^2 = 1')
  const preview = editor.getByRole('complementary', { name: '3D preview' })
  const viewport = preview.locator('.graph3d-viewport[data-graph3d-status="ready"]')
  await viewport.waitFor()
  await button(preview, 'Fit').click()
  const { width, height } = await viewport.boundingBox()
  await viewport.click({ position: { x: width / 2, y: height / 2 } })
  await preview.getByText(/^Point ≈/).waitFor()
  check('the sphere preview can pick a point on its mesh', true)
  await input.fill('x^2 + y^2 + z^2')
  check('an incomplete equation cannot be added to the board', await button(editor, 'Add to board').isDisabled())

  const equation = 'x^4 + y^4 + z^4 = 1 + x^2'
  await input.fill(equation)
  await button(editor, 'Add to board').click()
  await editor.waitFor({ state: 'hidden' })
  const firstGraph = async () => {
    try {
      const lesson = await apiRequest(stack.apiUrl, 'GET', `${root}/lesson`, { token: host.access_token })
      return lesson.graphs.find(graph => graph.definition.objects[0]?.expression === equation)
    } catch (error) {
      if (error.status !== 404 && !String(error.message).includes('404')) throw error
      return null
    }
  }
  const graph = await until(firstGraph, 'the implicit equation did not reach the saved lesson')
  const locate = (page) => page.locator(`article[data-graph3d-card="${graph.id}"]`)
  await locate(viewer).locator('[data-graph3d-status="ready"]').last().waitFor()
  check('the peer renders the same equation as a native scene',
    (await locate(viewer).textContent()).includes(equation))
  const mesh = buildScene(graph.definition).scene.objects[0]
  check('saved non-quadratic equation rebuilds a mesh on both sides of z = 0', mesh?.kind === 'implicit-surface' &&
    mesh.indices.length > 0 && mesh.positions.some((v, i) => i % 3 === 2 && v < -0.9) &&
    mesh.positions.some((v, i) => i % 3 === 2 && v > 0.9))

  await stack.restartBackend()
  await teacher.reload()
  await locate(teacher).locator('[data-graph3d-status="ready"]').last().waitFor()
  check('cold reload recovers the full equation and sampling box',
    JSON.stringify((await firstGraph()).definition.objects) === JSON.stringify(graph.definition.objects))

  await button(teacher, 'Board menu').click()
  await teacher.getByText('Export board…', { exact: true }).click()
  const download = teacher.waitForEvent('download')
  await teacher.getByRole('dialog', { name: 'Export board' }).getByRole('button', { name: /Export PDF/ }).click()
  const pdf = join(stack.runDir, 'implicit-surface.pdf')
  await (await download).saveAs(pdf)
  const printed = await teacher.evaluate(() => window.implicitPrintLines.join(' '))
  const pdfText = execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' })
  check('PDF export includes the implicit equation and approximate surface caption',
    pdfText.includes('Implicit surface classroom') && printed.includes(equation) && printed.includes('approximate surface'))
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await stack.stop()
}
