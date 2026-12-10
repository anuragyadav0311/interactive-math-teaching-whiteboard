/**
 * Contrast of text against the pixels actually painted behind it.
 *
 * The stylesheet tests measure tokens: they can say that `--text-muted` on
 * `--surface` is legible, and be right, while the page in front of a user is
 * something else entirely. The dashboard heading was drawn straight onto the
 * decorative backdrop, so the token pair was fine and the page was not.
 *
 * This measures the composite. It hides the text, screenshots the page, decodes
 * the screenshot back inside the browser (which already owns a PNG decoder),
 * and computes WCAG 2.x contrast for every pixel the text sits on. A solid
 * surface gives one ratio; a patterned backdrop gives a distribution, and the
 * worst pixel is the one a reader will hit.
 *
 * The threshold is AA for normal text (4.5:1) applied to every pixel, including
 * the 32 px heading, which is stricter than AA requires for large text.
 */

const SAMPLING_SCRIPT = (box, color) => `
(async () => {
  const base64 = ${JSON.stringify('%DATA%')}
  const image = new Image()
  image.src = 'data:image/png;base64,' + base64
  await image.decode()
  const canvas = new OffscreenCanvas(image.width, image.height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(image, 0, 0)
  const { data } = context.getImageData(${box.x}, ${box.y}, ${box.w}, ${box.h})

  const channel = (value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const luminance = (r, g, b) =>
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
  const textLuminance = luminance(${color.r}, ${color.g}, ${color.b})

  let worst = Infinity
  let worstPixel = null
  let below = 0
  let samples = 0
  for (let offset = 0; offset < data.length; offset += 4) {
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const other = luminance(r, g, b)
    const high = Math.max(textLuminance, other)
    const low = Math.min(textLuminance, other)
    const ratio = (high + 0.05) / (low + 0.05)
    samples += 1
    if (ratio < 4.5) below += 1
    if (ratio < worst) {
      worst = ratio
      worstPixel = [r, g, b]
    }
  }
  return { worst, worstPixel, samples, below }
})()
`

function parseColor(value) {
  const match = /rgba?\(([^)]+)\)/.exec(value)
  if (!match) throw new Error(`Unparseable colour: ${value}`)
  const [r, g, b] = match[1].split(',').map((part) => Number(part.trim()))
  return { r, g, b }
}

/**
 * Worst-case contrast for one element's own text, measured on the page as
 * painted. `target` is a CSS selector; the element must have a direct text node.
 */
async function measureTextContrast(page, { selector, theme }) {
  const box = await page.evaluate(`
    (() => {
      const element = document.querySelector(${JSON.stringify(selector)})
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
        color: getComputedStyle(element).color,
        text: (element.textContent || '').trim().slice(0, 40),
      }
    })()
  `)
  if (!box) throw new Error(`No element for ${selector}`)

  const hidden = await page.evaluate(`
    (() => {
      const element = document.querySelector(${JSON.stringify(selector)})
      element.style.visibility = 'hidden'
      return true
    })()
  `)
  let shot
  try {
    shot = await page.send('Page.captureScreenshot', { format: 'png' })
  } finally {
    await page.evaluate(`
      (() => {
        const element = document.querySelector(${JSON.stringify(selector)})
        element.style.visibility = ''
        return true
      })()
    `)
  }

  const script = SAMPLING_SCRIPT(box, parseColor(box.color)).replace(
    JSON.stringify('%DATA%'),
    JSON.stringify(shot.data),
  )
  const result = await page.evaluate(script)
  return { ...box, ...result, theme }
}

export async function runContrastSuite({ stack, report, token }) {
  const { PageSession } = await import('./lib/cdp.mjs')
  const page = await PageSession.create(stack.browser)

  try {
    await page.setViewport(1440, 900)
    await page.navigate(`${stack.webUrl}/`)
    await page.evaluate(
      `localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`,
    )

    const TARGETS = [
      {
        route: '/dashboard',
        selector: '.dashboard-header-row h1',
        name: 'dashboard heading',
        ready: '.dashboard-header-row',
      },
      {
        route: '/dashboard',
        selector: '.dashboard-header-row .muted-copy',
        name: 'dashboard signed-in line',
        ready: '.dashboard-header-row',
      },
      {
        route: '/',
        selector: '.section-heading-row h2',
        name: 'classrooms section heading',
        ready: '.section-heading-row',
      },
    ]

    for (const theme of ['light', 'dark']) {
      for (const target of TARGETS) {
        // The theme has to be in storage *before* the navigation: the provider
        // reads it on mount, so setting the attribute afterwards races a
        // re-render that would put the other theme back.
        await page.evaluate(
          `localStorage.setItem('math-classroom-theme', ${JSON.stringify(theme)})`,
        )
        await page.navigate(`${stack.webUrl}${target.route}`)
        await page.waitFor(`document.querySelector(${JSON.stringify(target.ready)}) !== null`, {
          label: `${target.name} in the ${theme} theme`,
        })
        // The header renders signed-out first and rehydrates from storage.
        await page.waitFor(
          `(() => { const n = document.querySelector('.user-name'); return Boolean(n && n.textContent.trim()) })()`,
          { label: `the session to rehydrate for ${target.name}` },
        )
        const applied = await page.evaluate(
          `document.documentElement.dataset.theme || 'light'`,
        )
        if (applied !== theme) {
          throw new Error(`asked for the ${theme} theme, the page applied ${applied}`)
        }
        // Let the repaint settle before sampling.
        await new Promise((resolve) => setTimeout(resolve, 250))

        const measured = await measureTextContrast(page, { ...target, theme })
        report.check(
          `${target.name} is legible on the ${theme} theme — worst ${measured.worst.toFixed(2)}:1`,
          measured.worst >= 4.5,
          `${measured.below}/${measured.samples} px below 4.5:1; worst pixel rgb(${measured.worstPixel.join(',')}) behind "${measured.text}"`,
        )
      }
    }
  } finally {
    await page.close()
  }
}
