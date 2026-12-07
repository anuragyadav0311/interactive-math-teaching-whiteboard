#!/usr/bin/env node
/**
 * Render the M8.C4 export fixture to committed visual evidence.
 *
 *   node docs/audits/m8-c4-evidence.mjs
 *
 * It starts the same disposable stack the browser suite uses, exports the lesson
 * from `e2e/pdf-fidelity.spec.mjs`, then rasterises the real PDF pages with
 * poppler into `docs/evidence/m8-c4/`. The measurements written to
 * `closure/m8-c4-evidence.json` are the ones quoted in the closure report, so a
 * reviewer can re-run this and compare rather than trust a screenshot.
 *
 * Page images are captured evidence and stay out of git by the standing rule in
 * `.gitignore`; the measurements are committed because they are what the report
 * actually claims.
 *
 * The fixture is imported, not copied: evidence that describes a different
 * lesson from the one the suite asserts against is evidence of nothing.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PageSession } from '../../e2e/lib/cdp.mjs'
import { Stack } from '../../e2e/lib/stack.mjs'
import { pdfFidelityFixture } from '../../e2e/pdf-fidelity.spec.mjs'

const evidenceDir = resolve(import.meta.dirname, '..', 'evidence', 'm8-c4')
const recordPath = resolve(import.meta.dirname, 'closure', 'm8-c4-evidence.json')
mkdirSync(evidenceDir, { recursive: true })

/** Page images worth committing, and the board page each one is. */
const PAGES = [
  ['board', 1, '01-board-page-1'],
  ['board', 2, '02-board-page-2'],
  ['board', 3, '03-board-page-3'],
  ['current-view', 1, '04-current-view'],
  ['page-2', 1, '05-selected-page-2'],
  ['overlap', 1, '06-equation-over-graph'],
]

function readPpm(path) {
  const source = readFileSync(path)
  const header = /^(P6\n(\d+) (\d+)\n255\n)/.exec(source.subarray(0, 120).toString('ascii'))
  if (!header) throw new Error(`${path} is not a binary PPM page.`)
  return { width: Number(header[2]), height: Number(header[3]), pixels: source.subarray(header[1].length) }
}

function count(page, filter) {
  let result = 0
  for (let offset = 0; offset < page.pixels.length; offset += 3) {
    if (filter(page.pixels[offset], page.pixels[offset + 1], page.pixels[offset + 2])) result++
  }
  return result
}

const stack = new Stack()
const scratch = mkdtempSync(join(tmpdir(), 'm8-c4-evidence-'))
let context = { generatedAt: new Date().toISOString(), pages: {}, ink: {} }

try {
  await stack.start()
  await stack.launchBrowser()
  const page = await PageSession.create(stack.browser)
  let fixture
  try {
    await page.navigate(stack.webUrl)
    fixture = await page.evaluate(`(${pdfFidelityFixture.toString()})()`, { timeoutMs: 120_000 })
  } finally {
    await page.close()
  }

  for (const file of fixture.files) {
    const path = join(scratch, `${file.name}.pdf`)
    writeFileSync(path, Buffer.from(file.data, 'base64'))
    const info = execFileSync('pdfinfo', [path], { encoding: 'utf8', timeout: 15_000 })
    context.pages[file.name] = {
      pageCount: file.pages,
      estimate: file.estimates,
      boardPageCount: file.boardPages,
      pdfMetadataPages: Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]),
      skippedItems: file.skipped,
    }
    // PNG is the committed artefact; PPM is only read for the pixel counts.
    execFileSync('pdftoppm', ['-png', '-r', '110', path, join(scratch, file.name)], { timeout: 60_000 })
    execFileSync('pdftoppm', ['-r', '86', path, join(scratch, `${file.name}-ppm`)], { timeout: 60_000 })
  }

  context.immutable = fixture.immutable

  for (const [name, pageNumber, label] of PAGES) {
    writeFileSync(join(evidenceDir, `${label}.png`),
      readFileSync(join(scratch, `${name}-${pageNumber}.png`)))
  }

  const magenta = (r, g, b) => r > 145 && g < 100 && b > 125
  const attachedGreen = (r, g, b) => g > 145 && r < 120 && b < 85
  const equationGreen = (r, g, b) => g >= 85 && g > r * 1.45 && g > b * 1.23
  const blue = (r, g, b) => b > 125 && r < 50 && g < 100
  const orange = (r, g, b) => r > 145 && g > 55 && g < 155 && b < 70

  const board1 = readPpm(join(scratch, 'board-ppm-1.ppm'))
  const board2 = readPpm(join(scratch, 'board-ppm-2.ppm'))
  const board3 = readPpm(join(scratch, 'board-ppm-3.ppm'))
  const view = readPpm(join(scratch, 'current-view-ppm-1.ppm'))
  const subset = readPpm(join(scratch, 'page-2-ppm-1.ppm'))
  const overlap = readPpm(join(scratch, 'overlap-ppm-1.ppm'))
  const alone = readPpm(join(scratch, 'equation-alone-ppm-1.ppm'))
  context.ink = {
    'board page 1 — durable 2D data-space ink (magenta px)': count(board1, magenta),
    'board page 1 — rotated native rectangle (blue px)': count(board1, blue),
    'board page 1 — overlapping equation, painted over the graph (green px)': count(board1, equationGreen),
    'board page 2 — durable 3D surface marks (green px)': count(board2, attachedGreen),
    'board page 2 — 2D ink crossing the page seam (magenta px)': count(board2, magenta),
    'board page 3 — rotated rectangle at the far end (orange px)': count(board3, orange),
    'current view — 2D ink (magenta px)': count(view, magenta),
    'current view — 3D surface marks (green px)': count(view, attachedGreen),
    'selected page 2 — 3D surface marks (green px)': count(subset, attachedGreen),
    'selected page 2 — page-3 rectangle absent (orange px)': count(subset, orange),
    'overlap — equation ink with a graph card over it (green px)': count(overlap, equationGreen),
    'equation alone — same card, nothing over it (green px)': count(alone, equationGreen),
  }
} finally {
  await stack.stop().catch(() => {})
  rmSync(scratch, { recursive: true, force: true })
}

writeFileSync(recordPath, JSON.stringify(context, null, 2) + '\n')
console.log(`Wrote ${recordPath} and ${PAGES.length} page images to ${evidenceDir}`)
console.log(JSON.stringify(context, null, 2))
