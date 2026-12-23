import katex from 'katex'
import type { EquationObject } from '../types/board.ts'

/**
 * Rasterising the app-owned equation layer for export.
 *
 * Equations are **not** Excalidraw elements: they are KaTeX HTML cards rendered
 * in a separate DOM layer above the canvas (`EquationBoardLayer`), so
 * `exportToCanvas` cannot see them. Omitting them would silently lose content,
 * so they are composited onto the exported raster here.
 *
 * The technique is the one the browser already supports: KaTeX HTML inside an
 * SVG `<foreignObject>`, with the KaTeX CSS and its woff2 fonts inlined as data
 * URLs (an SVG loaded as an image cannot fetch external resources), then drawn
 * onto a canvas. If any of that fails the caller is told how many equations
 * were left out — this never fails silently.
 */

export interface EquationPlacement {
  id: string
  /** Pre-rendered KaTeX HTML. */
  html: string
  /** Card top-left in raster pixels. */
  x: number
  y: number
  /** Equation scale × raster scale. */
  scale: number
  rotation?: number
}

/** Card chrome copied from `.equation-card` / `.equation-card-body` in App.css. */
const CARD_CSS = `
.m6-equation { position: absolute; transform-origin: 0 0; display: inline-block;
  padding: 8px 14px 12px; border-radius: 12px; background: rgba(255, 255, 255, 0.94);
  border: 1px solid #cbd5e1; box-sizing: border-box; }
.m6-equation-body { font-size: 16.8px; line-height: 1.3; white-space: nowrap; }
.m6-equation-body .katex-display { margin: 0; }
`

export function renderEquationHtml(latex: string): string {
  const trimmed = latex.trim()
  if (!trimmed) return ''
  try {
    return katex.renderToString(trimmed, {
      displayMode: true,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    })
  } catch {
    return ''
  }
}

/**
 * Build the SVG that draws every equation at its board position.
 *
 * Pure: the KaTeX HTML and the CSS are passed in, so the string can be asserted
 * in tests without a browser.
 */
export function buildEquationOverlaySvg(input: {
  width: number
  height: number
  placements: readonly EquationPlacement[]
  css: string
  dark?: boolean
}): string {
  const { width, height, placements, css, dark } = input
  if (placements.length === 0) return ''

  const cards = placements
    .map(
      (placement) =>
        `<div class="m6-equation" style="left:${Math.round(placement.x)}px;top:${Math.round(
          placement.y,
        )}px;transform:scale(${Number(placement.scale.toFixed(4))})${placement.rotation ? ` rotate(${placement.rotation}deg)` : ''}">` +
        `<div class="m6-equation-body">${placement.html}</div></div>`,
    )
    .join('')

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${width}px;height:${height}px;background:transparent">` +
    `<style type="text/css">${css}${CARD_CSS}${dark ? ".m6-equation {border-color:#8f98a9;color:#111827;background:#fff}" : ".m6-equation {color:#111827;background:#fff}"}</style>` +
    cards +
    `</div></foreignObject></svg>`
  )
}

/**
 * Measure the on-screen size of each equation card.
 *
 * Equations are DOM cards, so their size is only knowable after layout. They are
 * laid out off-screen with the same classes the board uses, which keeps the
 * export bounds honest — an equation that sits outside the drawn strokes would
 * otherwise be clipped out of the page.
 */
export function measureEquationCards(
  equations: readonly EquationObject[],
): Map<string, { width: number; height: number }> {
  const sizes = new Map<string, { width: number; height: number }>()
  if (equations.length === 0) return sizes
  if (typeof document === 'undefined' || !document.body) return sizes

  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText =
    'position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none;'
  document.body.appendChild(host)

  try {
    for (const equation of equations) {
      const html = renderEquationHtml(equation.latex)
      if (!html) continue
      const card = document.createElement('div')
      card.className = 'equation-card is-readonly'
      // The board positions cards absolutely; here they flow so they can be
      // measured.
      card.style.position = 'static'
      const body = document.createElement('div')
      body.className = 'equation-card-body'
      body.innerHTML = html
      card.appendChild(body)
      host.appendChild(card)
      sizes.set(equation.id, {
        width: card.offsetWidth || 0,
        height: card.offsetHeight || 0,
      })
      card.remove()
    }
  } finally {
    host.remove()
  }

  return sizes
}

function arrayBufferToDataUrl(buffer: ArrayBuffer, mime: string): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  // Chunked to avoid blowing the argument limit on large font files.
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return `data:${mime};base64,${btoa(binary)}`
}

/**
 * Collect the KaTeX rules already loaded by the app and inline their fonts.
 *
 * The stylesheet is read from the document rather than imported as a string so
 * the URLs are the ones the bundler actually served (hashed assets in a
 * production build, `/node_modules/...` in dev).
 */
export async function collectKatexCss(): Promise<string> {
  const rules: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList
    try {
      list = sheet.cssRules
    } catch {
      // Cross-origin sheet; nothing of ours lives there.
      continue
    }
    for (const rule of Array.from(list)) {
      if (rule.cssText && /katex/i.test(rule.cssText)) rules.push(rule.cssText)
    }
  }

  let css = rules.join('\n')
  const urls = Array.from(
    new Set(
      Array.from(css.matchAll(/url\((["']?)([^"')]+)\1\)/g))
        .map((match) => match[2])
        .filter((url) => url.includes('.woff2')),
    ),
  )

  const inlined = new Map<string, string>()
  await Promise.all(
    urls.map(async (url) => {
      try {
        const response = await fetch(url)
        if (!response.ok) return
        const buffer = await response.arrayBuffer()
        inlined.set(url, arrayBufferToDataUrl(buffer, 'font/woff2'))
      } catch {
        // Leave the original URL: the text still renders in a fallback font.
      }
    }),
  )

  css = css.replace(/url\((["']?)([^"')]+)\1\)/g, (match, _quote, url: string) => {
    const data = inlined.get(url)
    return data ? `url("${data}")` : match
  })

  return css
}

let katexCssPromise: Promise<string> | null = null

/** Cached for the session: the fonts do not change between exports. */
export function getKatexCss(): Promise<string> {
  if (!katexCssPromise) katexCssPromise = collectKatexCss()
  return katexCssPromise
}

function loadSvgImage(svg: string, width: number, height: number): Promise<HTMLImageElement> {
  // A `data:` URL, not a `blob:` URL: Chrome taints the canvas when an SVG is
  // drawn from a blob URL (it treats it as cross-origin), which makes the
  // finished page impossible to encode. A data URL is same-origin for this
  // purpose, so the canvas stays exportable.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.width = width
    image.height = height
    const timer = window.setTimeout(() => {
      reject(new Error('Equation overlay timed out.'))
    }, 20_000)
    image.onload = () => {
      window.clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      window.clearTimeout(timer)
      reject(new Error('Equation overlay could not be rendered.'))
    }
    image.src = url
  })
}

/**
 * Draw every equation onto `target` at its board position.
 *
 * Returns false when the overlay could not be produced, so the caller can report
 * the equations as missing instead of pretending the export is complete.
 */
export async function compositeEquations(
  target: HTMLCanvasElement,
  equations: readonly EquationObject[],
  toRaster: (sceneX: number, sceneY: number) => { x: number; y: number },
  rasterScale: number,
  dark = false,
): Promise<boolean> {
  if (equations.length === 0) return true

  const placements: EquationPlacement[] = []
  for (const equation of equations) {
    const html = renderEquationHtml(equation.latex)
    if (!html) continue
    const point = toRaster(equation.x, equation.y)
    placements.push({
      id: equation.id,
      html,
      x: point.x,
      y: point.y,
      scale: equation.scale * rasterScale,
      rotation: equation.rotation,
    })
  }
  if (placements.length === 0) return false

  try {
    const css = await getKatexCss()
    const svg = buildEquationOverlaySvg({
      width: target.width,
      height: target.height,
      placements,
      css, dark,
    })
    const image = await loadSvgImage(svg, target.width, target.height)
    const context = target.getContext('2d')
    if (!context) return false
    // `exportToCanvas` leaves its export scale on the context, so the overlay
    // would otherwise be multiplied by that scale a second time.
    context.save()
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.drawImage(image, 0, 0, target.width, target.height)
    context.restore()
    return true
  } catch {
    return false
  }
}
