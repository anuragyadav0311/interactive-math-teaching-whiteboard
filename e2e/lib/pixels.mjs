/**
 * Counting painted pixels in a screenshot.
 *
 * The point of measuring pixels rather than camera state is that a camera can
 * move without the picture changing — which is exactly the orthographic zoom
 * defect this suite exists to catch. The browser already owns a PNG decoder, so
 * the screenshot is handed back to the page and decoded there instead of
 * growing a decoder in the harness.
 */

/**
 * Ink statistics for a region: how many pixels differ from the region's most
 * common colour, and the bounding box they occupy.
 */
export async function inkStats(page, clip) {
  const { data } = await page.send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 },
  })
  return page.evaluate(`(async () => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + ${JSON.stringify(data)}
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0)
    const { data: px } = context.getImageData(0, 0, image.width, image.height)

    const counts = new Map()
    for (let i = 0; i < px.length; i += 4) {
      const key = (px[i] >> 3) + ',' + (px[i + 1] >> 3) + ',' + (px[i + 2] >> 3)
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    let background = null
    let best = -1
    for (const [key, count] of counts) {
      if (count > best) { best = count; background = key }
    }
    const [br, bg, bb] = background.split(',').map((value) => Number(value) * 8)

    let ink = 0
    let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1
    for (let i = 0; i < px.length; i += 4) {
      const dr = px[i] - br, dg = px[i + 1] - bg, db = px[i + 2] - bb
      if (dr * dr + dg * dg + db * db < 900) continue
      ink += 1
      const index = i / 4
      const x = index % image.width
      const y = Math.floor(index / image.width)
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    return {
      width: image.width,
      height: image.height,
      ink,
      box: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    }
  })()`)
}
