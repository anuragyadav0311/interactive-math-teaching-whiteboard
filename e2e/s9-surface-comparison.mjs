/** S9 regression on the real "Volume between surfaces" classroom controls. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { apiRequest, FRONTEND_DIR, Stack } from './lib/stack.mjs'

export async function runSurfaceComparisonReadouts({ stack, browser }) {
  const actor = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Surface tester', email: 'surface-order-fixture@example.com', password: 'SurfaceFixture!2026' },
  })
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: actor.access_token, body: { name: 'Surface comparison fixture', subject: 'Mathematics' },
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const editor = page.locator('dialog.graph-editor-dialog[open]')
  const card = page.locator('[data-graph3d-card]')
  const panel = page.getByRole('region', { name: '3D math tools' })
  const readout = panel.locator('.graph-math-readout')
  const detail = panel.locator('.graph-math-detail')
  const fields = editor.getByRole('textbox', { name: /^Expression for / })
  const openAction = async name => {
    await card.getByRole('button', { name: 'More 3D graph actions' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const openMath = async () => {
    if (!await panel.isVisible()) await openAction('Math tools')
    await panel.waitFor()
  }
  const edit = async (first, second) => {
    await openAction('Edit 3D graph')
    await fields.nth(0).fill(first)
    await fields.nth(1).fill(second)
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await openMath()
  }
  const when = async (geometric, signed, explanation) => {
    await page.waitForFunction(({ geometric, signed, explanation }) => {
      const row = document.querySelector('[data-scene-math-tools] .graph-math-item')
      const result = row?.querySelector('.graph-math-readout')
      if (!result) return false
      const values = Object.fromEntries([...result.querySelectorAll('dt')].map(label =>
        [label.textContent, label.nextElementSibling.dataset.resultValue],
      ))
      const shown = geometric === null
        ? result.querySelector('.math-result-status')?.textContent === 'No volume estimate' && !Object.keys(values).length
        : geometric === 'partial'
          ? Boolean(values['Geometric volume'] && values['Signed integral']) &&
            result.querySelector('.math-result-caveat')?.textContent?.includes('defined samples only')
          : values['Geometric volume'] === geometric && values['Signed integral'] === signed
      return shown && (!explanation || row.querySelector('.graph-math-detail')?.textContent?.includes(explanation))
    }, { geometric, signed, explanation }, { timeout: 12000 })
  }
  try {
    await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), actor.access_token)
    await page.goto(stack.webUrl + '/classroom/' + room.room_code)
    await page.getByText('Live', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add graph', exact: true }).click()
    await page.locator('.add-graph-option').filter({ hasText: '3D scene' }).click()
    await editor.getByRole('button', {
      name: 'Surface z = f(x, y) A shape whose height is a formula, like a bowl or a wave.', exact: true,
    }).click()
    await fields.nth(0).fill('1')
    await editor.getByRole('button', { name: 'Add another object' }).click()
    await editor.getByRole('button', { name: 'Surface z = f(x, y)', exact: true }).click()
    await fields.nth(1).fill('3')
    await editor.getByRole('button', { name: 'Add to board', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await card.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
    await openMath()
    await panel.getByRole('button', { name: 'Add Volume between surfaces' }).click()
    const construction = panel.getByRole('button', { name: /^Volume between / })
    if (await construction.getAttribute('aria-expanded') !== 'true') await construction.click()
    await panel.getByText('Settings', { exact: true }).click()
    await panel.getByText('Calculation details', { exact: true }).click()
    for (const [label, value] of [['x min', '0'], ['x max', '1'], ['y min', '0'], ['y max', '1']]) {
      const field = panel.getByLabel(label, { exact: true })
      await field.fill(value)
      await field.press('Enter')
    }
    await when('2', '-2')
    // Both distinct planes are parallel. Fail on the exact previously shown claim.
    assert.doesNotMatch(await detail.innerText(), /surfaces exchange order|the signed value cancels/i)
    await when('2', '-2', 'The second surface is higher on average in the samples.')
    await edit('5', '3')
    await when('2', '2', 'The first surface is higher on average in the samples.')
    await edit('2*x', '1')
    await when('0.5', '0', 'The sampled height differences have both signs')
    assert.match(await detail.innerText(), /does not.*prove.*intersection/i)
    console.log('PASS S9 surface comparison distinguishes signed order from sampled cancellation in the real classroom')

    await edit('1+(2*x-1)^2', '1')
    await when('0.33333', '0.33333', 'higher on average')
    assert.doesNotMatch(await detail.innerText(), /cancel|never meet/i)
    await edit('1', '1')
    await when('0', '0', 'does not prove the surfaces coincide')
    await edit('sqrt(x-0.25)', '0.1')
    await when('partial', null, 'defined samples')
    assert.doesNotMatch(await detail.innerText(), /higher on average|both signs|intersect|coincide/i)
    await edit('sqrt(x-1.5)', '0.1')
    await when(null, null, 'undefined on this rectangle')
    assert.doesNotMatch(await readout.innerText(), /≈/)
    await edit('sqrt(16000000/pi)*exp(-16000000*(x-.5)^2)', '0')
    await when(null, null, 'Insufficient resolution')
    assert.doesNotMatch(await readout.innerText(), /≈/)
    assert.deepEqual(errors, [])
    console.log('PASS S9 surface comparison leaves tangency, equality and incomplete domains as qualified measurements')
  } finally {
    await page.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const stack = new Stack()
  const { chromium } = createRequire(join(FRONTEND_DIR, 'package.json'))('playwright')
  let browser
  try {
    await stack.start()
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', headless: true,
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-dev-shm-usage', '--disable-crash-reporter'],
    })
    await runSurfaceComparisonReadouts({ stack, browser })
  } finally {
    await browser?.close()
    await stack.stop()
  }
}
