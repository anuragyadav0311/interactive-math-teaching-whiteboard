import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const eulerEquation = String.raw`\color{#0f9d50}{e^{i\pi}+1=0}`

export const equationGreen = (r, g, b) => g >= 85 && g > r * 1.45 && g > b * 1.23

export function readPpm(path) {
  const source = readFileSync(path)
  const header = /^(P6\n(\d+) (\d+)\n255\n)/.exec(source.subarray(0, 120).toString('ascii'))
  if (!header) throw new Error('Poppler did not produce a binary PPM page.')
  return { width: Number(header[2]), height: Number(header[3]), pixels: source.subarray(header[1].length) }
}

/**
 * Count horizontal copies of this particular test identity, not individual
 * glyphs. Its final 0 is isolated on the right, under neither the exponent nor
 * the dot on i. Occupied rows through that glyph distinguish a second visibly
 * drawn baseline even if the two copies use different fonts. Positions, pixels
 * per inch, glyph widths and matching image snapshots are not pass criteria.
 */
export function inspectEulerInk({ width, height, pixels }) {
  const rows = []
  let left = width
  let right = -1
  let ink = 0
  for (let y = 0; y < height; y++) {
    const row = []
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      if (!equationGreen(pixels[i], pixels[i + 1], pixels[i + 2])) continue
      row.push(x)
      left = Math.min(left, x)
      right = Math.max(right, x)
      ink++
    }
    rows.push(row)
  }
  const span = right - left + 1
  if (span < 24 || ink < 30) return { ink, lines: 0 }
  const terminalGlyph = right - Math.round(span * 0.15)
  const marks = rows.flatMap((row, y) =>
    row.filter(x => x >= terminalGlyph).length >= 2 ? [y] : [])
  let lines = 0
  let start = marks[0]
  let end = start
  for (const y of marks.slice(1)) {
    if (y - end > 2) {
      if (end - start + 1 >= 3) lines++
      start = y
    }
    end = y
  }
  if (end - start + 1 >= 3) lines++
  return { ink, lines }
}

/** The colored test identity occurs once in the entire document. Raster
 * semantics matter: the exporter paints equations, so pdftotext cannot see
 * whether one formula or two were actually rendered. */
export function inspectEulerPdf(path, prefix) {
  const info = execFileSync('pdfinfo', [path], { encoding: 'utf8', timeout: 15_000 })
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1])
  if (!Number.isSafeInteger(pages) || pages < 1) throw new Error('PDF has no rasterisable pages.')
  execFileSync('pdftoppm', ['-r', '144', path, prefix], { timeout: 30_000 })
  return Array.from({ length: pages }, (_, index) => {
    const number = String(index + 1).padStart(String(pages).length, '0')
    return inspectEulerInk(readPpm(prefix + '-' + number + '.ppm'))
  })
}

/** Called inside the browser with the actual equation card, before export. */
export async function inspectRenderedEquation(card, latex) {
  await document.fonts.ready
  const semantics = card.querySelectorAll('.katex-mathml')
  const visuals = card.querySelectorAll('.katex-html')
  const semantic = semantics[0]
  const visual = visuals[0]
  const styling = semantic && getComputedStyle(semantic)
  const layout = semantic?.getBoundingClientRect()
  return {
    semanticSource: semantics.length === 1 && semantic.querySelector('annotation[encoding="application/x-tex"]')?.textContent === latex
      && !semantic.closest('[aria-hidden="true"]'),
    semanticClipped: Boolean(styling?.position === 'absolute' && styling.clipPath !== 'none'
      && layout?.width <= 2 && layout.height <= 2),
    visibleHTML: Boolean(visuals.length === 1 && visual.getAttribute('aria-hidden') === 'true' && visual.getBoundingClientRect().width > 20
      && getComputedStyle(visual).visibility === 'visible'),
    katexFontLoaded: Array.from(document.fonts).some(font => font.family === 'KaTeX_Main' && font.status === 'loaded'),
  }
}
