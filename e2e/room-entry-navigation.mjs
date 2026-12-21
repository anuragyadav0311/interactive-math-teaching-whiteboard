import assert from 'node:assert/strict'

/** Release a real, already accepted request after the user has left the form. */
export async function checkRoomEntryCancel(page, { path, apiPath, label, fill }) {
  await page.goto(path)
  await fill?.()
  let received, release
  const serverFinished = new Promise(resolve => { received = resolve })
  const deliver = new Promise(resolve => { release = resolve })
  const handler = async route => {
    if (route.request().method() !== 'POST') return route.continue()
    let pending
    try {
      pending = await route.fetch({ timeout: 10000 })
    } catch {
      received({ ok: false })
      return route.abort()
    }
    received({ ok: pending.ok() })
    await deliver
    await route.fulfill({ response: pending })
  }
  const destination = new URL(apiPath, path).href
  await page.route(destination, handler)
  let deadline
  try {
    await page.getByRole('button', { name: label, exact: true }).click()
    const result = await Promise.race([
      serverFinished,
      new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('Room response did not arrive')), 12000) }),
    ])
    assert.equal(result.ok, true, 'server accepted the ordinary operation')
    await page.getByRole('link', { name: 'Cancel', exact: true }).click()
    await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor()
    const response = page.waitForResponse(res => res.url() === destination && res.request().method() === 'POST')
    release()
    await response
    const navigated = await page.waitForURL('**/classroom/*', { timeout: 1000 }).then(() => true, () => false)
    assert.equal(navigated, false, 'an old response must not take the user into the classroom')
    assert.equal(new URL(page.url()).pathname, '/dashboard')
  } finally {
    clearTimeout(deadline)
    release()
    await page.unroute(destination, handler)
  }
}
