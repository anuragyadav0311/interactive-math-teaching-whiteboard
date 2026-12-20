import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PageSession } from './lib/cdp.mjs'
import { apiRequest } from './lib/stack.mjs'
import { equationGreen, eulerEquation, inspectEulerPdf, inspectRenderedEquation, readPpm } from './lib/pdfRaster.mjs'

/**
 * The export fixture, as source that can be evaluated inside the browser.
 *
 * Exported so the committed visual evidence (`docs/audits/m8-c4-evidence.mjs`)
 * renders the *same* lesson this suite asserts against. Two fixtures would drift
 * and the evidence would stop describing the test.
 */
async function pdfFidelityFixture(eulerEquation) {
  const { convertToExcalidrawElements } = await import('/node_modules/.vite/deps/@excalidraw_excalidraw.js')
    .catch(() => import('/@id/@excalidraw/excalidraw'))
  const { createGraphSpec, createCurve } = await import('/src/graph/spec.ts')
  const { createDefaultScene3D } = await import('/src/graph3d/spec.ts')
  const { addSlice, setSliceValue } = await import('/src/graph3d/editorModel.ts')
  const { namedView } = await import('/src/graph3d/camera.ts')
  const { estimateBoardPageCount, exportLessonToPdf } = await import('/src/services/exportLesson.ts')
  const flat = createGraphSpec({
    curves: [createCurve(0, 'sin(x)'), { ...createCurve(1, 'cos(x)'), label: 'Cosine throughout the entire authoring interval without any truncation outside this card' }],
    placement: { x: -160, y: -90, width: 570, height: 310, zIndex: 5 },
  })
  const small = createGraphSpec({
    curves: [createCurve(0, 'x^2-3')],
    placement: { x: 510, y: 40, width: 250, height: 185, zIndex: 3 },
  })
  // A real calculus object on the printed page: the signed integral of x²−3 over
  // [0, 2] as a shaded region with its value, so the PDF regression covers the
  // constructions, not only the curves.
  const calculus = createGraphSpec({
    curves: [createCurve(0, 'x^2-3')],
    placement: { x: 510, y: 300, width: 250, height: 185, zIndex: 3 },
  })
  calculus.definition.constructions = [
    {
      id: 'fixture-integral',
      kind: 'integral',
      curveId: calculus.definition.curves[0].id,
      from: 0,
      to: 2,
      showValue: true,
      visible: true,
    },
  ]
  let solid = addSlice(createDefaultScene3D(), 'z')
  solid = setSliceValue(solid, solid.definition.slices[0].id, 2)
  solid = addSlice(solid, 'x')
  solid.definition.objects[0].label = 'Paraboloid with a deliberately long caption describing the sampled and exact cross sections'
  // A 3D calculus object on the printed page too: the volume under the paraboloid
  // over [−1,1]² down to z = 0, which is 8/3 ≈ 2.667, with its readout printed
  // beside the scene, so the PDF regression covers the 3D construction families
  // and not only the surfaces.
  solid.definition.constructions = [
    {
      id: 'fixture-volume',
      kind: 'volume-under',
      visible: true,
      surfaceId: solid.definition.objects[0].id,
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
      reference: 0,
    },
  ]
  solid.placement = { x: -110, y: 1660, width: 545, height: 325, zIndex: 4 }
  const nearby = createDefaultScene3D()
  nearby.placement = { x: 420, y: 1820, width: 310, height: 240, zIndex: 2 }
  const equations = [
    { id: 'overlap', type: 'equation', latex: eulerEquation, x: 80, y: 110, scale: 1.3, rotation: 0 },
    { id: 'caption-obstacle', type: 'equation', latex: '\\color{#0f9d50}{x^2+y^2=2}', x: 50, y: 1988, scale: 1.2, rotation: 0 },
    { id: 'end', type: 'equation', latex: '\\color{#ca6702}{\\int_0^1 x^2\\,dx=\\frac13}', x: 10, y: 3460, scale: 1.5, rotation: 0 },
  ]
  const elements = convertToExcalidrawElements([
    { type: 'rectangle', x: -230, y: 280, width: 140, height: 85, angle: 0.35,
      strokeColor: '#0132af', backgroundColor: '#0132af', fillStyle: 'solid' },
    { type: 'ellipse', x: 520, y: 1630, width: 130, height: 115, angle: 0.24,
      strokeColor: '#0094a2', backgroundColor: '#0094a2', fillStyle: 'solid' },
    { type: 'rectangle', x: 240, y: 3210, width: 100, height: 185, angle: 0.25,
      strokeColor: '#ca6702', backgroundColor: '#ca6702', fillStyle: 'solid' },
  ])
  const mark = (graph, kind, color, points, space = 'graph-data', extra = {}) => ({
    id: 'mark-' + kind + '-' + color, graphId: graph.id, schemaVersion: 2, coordinateSpace: space,
    authorId: 'fixture', authorName: 'Fixture', createdAt: '', revision: 1,
    kind, color, width: kind === 'text' ? 17 : 6, points, ...extra,
  })
  const graphAnnotations = [
    mark(flat, 'pen', '#ef00c8', [[-7, 5], [-6, 4], [-4, 6]]),
    mark(flat, 'arrow', '#ef00c8', [[-2, 3], [3, 6]]),
    mark(flat, 'rectangle', '#ef00c8', [[3, 0], [7, 4]]),
    mark(flat, 'ellipse', '#ef00c8', [[-6, -5], [-2, -2]]),
    mark(flat, 'text', '#ef00c8', [[0, -3]], 'graph-data', { text: 'Data anchor\nSecond line' }),
    mark(solid, 'arrow', '#f500b4', [[0.14, 0.28], [0.33, 0.32]], 'scene-screen'),
    mark(solid, 'pen', '#35d400', [[-0.9, -0.4], [0, -0.4], [1.1, -0.4]], 'scene-surface',
      { surfaceId: solid.definition.objects[0].id }),
    mark(solid, 'text', '#35d400', [[-1, 0.8]], 'scene-surface',
      { surfaceId: solid.definition.objects[0].id, text: 'Surface anchor' }),
  ]
  const common = { elements, files: {}, appState: {}, equations, graphs: [flat, small, calculus, nearby, solid], graphAnnotations,
    sceneCameras: { [solid.id]: { ...namedView('top', solid.definition.camera), projection: 'orthographic' } },
    title: 'Lesson export fidelity fixture', roomCode: 'AUDIT', exportedAt: new Date('2026-12-05T12:00:00Z') }
  const inputs = [
    ['board', { ...common, scope: 'board' }],
    // The current-view export is the one the UI marks as a live snapshot: it
    // carries unsaved board state, so the page must say so.
    ['current-view', { ...common, scope: 'view', liveBoard: true, viewport: { x: -190, y: 1605, width: 970, height: 910 } }],
    ['page-2', { ...common, scope: 'pages', pageRange: { from: 2, to: 2 } }],
    // One equation lying wholly inside one graph card, and nothing else, so the
    // stacking order is the only thing that decides where the equation's ink
    // lands. The board paints equations above graphs; so must the page.
    ['overlap', { ...common, elements: [], graphs: [flat], graphAnnotations: [], equations: [equations[0]], scope: 'board' }],
    // The control for that comparison: the same equation with no graph over it.
    ['equation-alone', { ...common, elements: [], graphs: [], graphAnnotations: [], equations: [equations[0]], scope: 'board' }],
  ]
  const before = JSON.stringify(common)
  const files = []
  for (const [name, input] of inputs) {
    const result = await exportLessonToPdf(input)
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(new Blob([result.bytes], { type: 'application/pdf' }))
    })
    files.push({ name, data, pages: result.pageCount, estimates: estimateBoardPageCount(input),
      boardPages: result.boardPageCount, skipped: result.graphsSkipped + result.equationsSkipped })
  }
  return { files, immutable: before === JSON.stringify(common) }
}

function convertPdf(path, directory, name) {
  const prefix = join(directory, name)
  execFileSync('pdftoppm', ['-r', '86', path, prefix], { timeout: 30_000 })
}

function readPage(directory, name, page) {
  return readPpm(join(directory, `${name}-${page}.ppm`))
}

/** The fixture uses dev modules to seed a precisely positioned canvas, but
 * it must run under the real classroom document that supplies the exporter
 * with its deployed typography. Home intentionally does not load KaTeX. */
export async function capturePdfFidelityFixture(stack) {
  const { access_token: token } = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'PDF fidelity host', email: 'pdf-fidelity-host@example.com', password: 'Passw0rd!23' },
  })
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token, body: { name: 'PDF typography acceptance' },
  })
  await apiRequest(stack.apiUrl, 'PUT', '/rooms/' + encodeURIComponent(room.room_code) + '/lesson', {
    token,
    body: {
      elements: [], graphs: [], graph_annotations: [], notes: '', schema_version: 3, base_revision: 0,
      equations: [{ id: 'fixture-typography', type: 'equation', latex: eulerEquation, x: 100, y: 100, scale: 1, rotation: 0 }],
    },
  })
  const page = await PageSession.create(stack.browser)
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (location.origin === ${JSON.stringify(new URL(stack.webUrl).origin)}) {
        localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})
      }`,
    })
    await page.navigate(stack.webUrl + '/classroom/' + encodeURIComponent(room.room_code))
    await page.waitFor("document.querySelector('.equation-card .katex') !== null", {
      label: 'the signed-in classroom loading the saved test equation',
    })
    const expected = JSON.stringify(eulerEquation)
    const dom = await page.evaluate(`(${inspectRenderedEquation.toString()})(document.querySelector('.equation-card'), ${expected})`)
    const result = await page.evaluate(`(${pdfFidelityFixture.toString()})(${expected})`, { timeoutMs: 120_000 })
    return { ...result, dom }
  } finally {
    await page.close()
  }
}

/** Pixels matching `filter` between two rows of the page, in page pixels. */
function count(page, filter, top = 0, bottom = page.height) {
  let result = 0
  for (let offset = top * page.width * 3; offset < bottom * page.width * 3; offset += 3) {
    const [r, g, b] = [page.pixels[offset], page.pixels[offset + 1], page.pixels[offset + 2]]
    if (filter(r, g, b)) result++
  }
  return result
}

export async function runPdfFidelitySuite({ stack, report, output = join(process.env.INKPLOT_S8_EVIDENCE || stack.runDir, 'pdf-fidelity') }) {
  mkdirSync(output, { recursive: true })
  const result = await capturePdfFidelityFixture(stack)
  report.check('the live classroom loads KaTeX with one painted layer and clipped accessible MathML',
    Object.values(result.dom).every(Boolean), JSON.stringify(result.dom))
  const counts = new Map()
  for (const file of result.files) {
    const path = join(output, file.name + '.pdf')
    writeFileSync(path, Buffer.from(file.data, 'base64'))
    const info = execFileSync('pdfinfo', [path], { encoding: 'utf8', timeout: 15_000 })
    counts.set(file.name, Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]))
    convertPdf(path, output, file.name)
  }
  const board = result.files[0]
  report.check('PDF page estimates match actual PDF metadata across scopes',
    board.pages >= 3 && result.files.every((file) => file.pages === counts.get(file.name) &&
      file.estimates === file.boardPages && file.skipped === 0),
    JSON.stringify(Object.fromEntries(counts)))
  const first = readPage(output, 'board', 1)
  const second = readPage(output, 'board', 2)
  const subset = readPage(output, 'page-2', 1)
  const view = readPage(output, 'current-view', 1)
  const magenta = (r, g, b) => r > 145 && g < 100 && b > 125
  const attachedGreen = (r, g, b) => g > 145 && r < 120 && b < 85
  const blue = (r, g, b) => b > 125 && r < 50 && g < 100
  const orange = (r, g, b) => r > 145 && g > 55 && g < 155 && b < 70
  // Constructions paint their regions in the indigo of `CONSTRUCTION_COLORS`
  // (#4f46e5); nothing else on the page uses it, so ink of this family on a
  // page is the construction's own. The floors reject stray antialiasing.
  const indigo = (r, g, b) => b > 150 && b - r > 60 && b - g > 60
  report.check('the signed integral prints its region on the board page',
    count(first, indigo) > 1000, `${count(first, indigo)} px`)
  report.check('the 3D volume under the paraboloid prints its region on the current view',
    count(view, indigo) > 1000, `${count(view, indigo)} px`)
  report.check('rendered PDF paints durable 2D annotations and rotated board ink', count(first, magenta) > 100 && count(first, blue) > 300)
  report.check('current-view PDF shows both 3D coordinate spaces', count(view, magenta) > 25 && count(view, attachedGreen) > 25)
  report.check('the deliberately overlapping equation is legible on the board page',
    count(first, equationGreen) > 30)
  // Stacking, without depending on page geometry: the same equation is exported
  // once with a graph card painted over its area and once alone. A graph card is
  // opaque, so ink that survived the overlap was painted after the graph — which
  // is the order the board itself uses. Drawing equations first erases it here.
  //
  // The two exports paginate to different scales (the board is a different size),
  // so the counts are not compared as a size ratio: the claim is present versus
  // erased, and the 10% floor only rejects a few stray antialiased pixels.
  const aloneInk = count(readPage(output, 'equation-alone', 1), equationGreen)
  const overlapInk = count(readPage(output, 'overlap', 1), equationGreen)
  report.check('an equation over a graph is printed above it, as the board shows it',
    aloneInk > 30 && overlapInk > 30 && overlapInk > aloneInk * 0.1,
    `alone ${aloneInk} px, under a graph ${overlapInk} px`)
  for (const name of ['equation-alone', 'overlap']) {
    const metrics = inspectEulerPdf(join(output, name + '.pdf'), join(output, name + '-typography'))
    report.check('exactly one equation baseline is visible in the ' + name + ' PDF',
      metrics.length === 1 && metrics[0].lines === 1, JSON.stringify(metrics))
  }
  report.check('the selected PDF page matches the real second board page pixel for pixel',
    counts.get('page-2') === 1 && subset.width === second.width && subset.height === second.height &&
    subset.pixels.subarray(40 * second.width * 3, (second.height - 34) * second.width * 3)
      .equals(second.pixels.subarray(40 * second.width * 3, (second.height - 34) * second.width * 3)) &&
    count(second, magenta) > 25 && count(second, attachedGreen) > 25 && count(subset, orange) < 20 &&
    count(readPage(output, 'board', 3), orange) > 100)
  const footer = execFileSync('pdftotext', [join(output, 'page-2.pdf'), '-'], { encoding: 'utf8', timeout: 15_000 })
  report.check('PDF export preserves the input and identifies the actual selected board page', result.immutable && /board page 2 of/i.test(footer))
  const liveFooter = execFileSync('pdftotext', [join(output, 'current-view.pdf'), '-'], { encoding: 'utf8', timeout: 15_000 })
  const durableFooter = execFileSync('pdftotext', [join(output, 'board.pdf'), '-'], { encoding: 'utf8', timeout: 15_000 })
  report.check('a live-board export says so on the page, and a durable one does not',
    /live board snapshot/i.test(liveFooter) && !/live board snapshot/i.test(durableFooter))
}
