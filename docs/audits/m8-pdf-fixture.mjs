// Generate synthetic files for visual review with the existing Chrome harness.
// Usage: node docs/audits/m8-pdf-fixture.mjs /absolute/output/directory
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { PageSession } from '../../e2e/lib/cdp.mjs'
import { Stack } from '../../e2e/lib/stack.mjs'

const output = process.argv[2]
if (!output || !isAbsolute(output)) throw new Error('Pass an absolute output directory.')
await mkdir(output, { recursive: true })

async function fixture() {
  const { createGraphSpec, createCurve } = await import('/src/graph/spec.ts')
  const { createDefaultScene3D } = await import('/src/graph3d/spec.ts')
  const { addSlice, setSliceValue } = await import('/src/graph3d/editorModel.ts')
  const { exportLessonToPdf } = await import('/src/services/exportLesson.ts')
  const flat = createGraphSpec({
    curves: [
      { ...createCurve(0, 'sin(x)'), label: 'Sine function throughout the authoring interval' },
      { ...createCurve(1, 'cos(x)'), label: 'Cosine function throughout the authoring interval' },
    ],
    placement: { x: 0, y: 0, width: 450, height: 300, zIndex: 4 },
  })
  let solid = addSlice(createDefaultScene3D(), 'z')
  solid = setSliceValue(solid, solid.definition.slices[0].id, 4)
  solid.placement = { ...solid.placement, x: 50, y: 1650, width: 380, height: 360, zIndex: 1 }
  solid.definition.camera = { ...solid.definition.camera, projection: 'perspective' }
  const equations = [
    { id: 'eq-overlaps', type: 'equation', latex: 'e^{i\\pi}+1=0', x: 310, y: 220, scale: 1, rotation: 0 },
    { id: 'eq-end', type: 'equation', latex: '\\int_0^1 x^2\\,dx=\\frac{1}{3}', x: 32, y: 3450, scale: 1.4, rotation: 0 },
  ]
  const common = {
    elements: [],
    appState: {},
    files: {},
    equations,
    graphs: [flat, solid],
    sceneCameras: {
      [solid.id]: { ...solid.definition.camera, projection: 'orthographic' },
    },
    title: 'M8 closure export fixture',
    roomCode: 'AUDIT',
    exportedAt: new Date('2026-12-05T12:00:00Z'),
  }
  const cases = [
    ['mixed', { ...common, scope: 'board' }],
    ['subset', { ...common, scope: 'pages', pageRange: { from: 2, to: 2 } }],
    ['caption-edge', { ...common, scope: 'board', graphs: [solid], equations: [] }],
  ]
  const files = []
  for (const [name, input] of cases) {
    const result = await exportLessonToPdf(input)
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(new Blob([result.bytes], { type: 'application/pdf' }))
    })
    files.push({ name, pageCount: result.pageCount, boardPageCount: result.boardPageCount, data })
  }
  return files
}

const stack = new Stack()
try {
  await stack.start()
  await stack.launchBrowser()
  const page = await PageSession.create(stack.browser)
  await page.navigate(stack.webUrl)
  const cases = await page.evaluate(`(${fixture.toString()})()`, { timeoutMs: 90_000 })
  for (const { name, pageCount, boardPageCount, data } of cases) {
    await writeFile(join(output, `${name}.pdf`), Buffer.from(data, 'base64'), { flag: 'wx' })
    console.log(`${name}: ${pageCount} page(s) from a ${boardPageCount}-page board`)
  }
} finally {
  await stack.stop()
}
