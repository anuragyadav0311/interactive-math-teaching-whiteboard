/** Real product controls for the S9 signed/geometric volume readouts. */
import assert from 'node:assert/strict'
import { apiRequest } from './lib/stack.mjs'

export async function runDoubleIntegralReadouts({ stack, browser }) {
  const actor = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
    body: { name: 'Calculus tester', email: 'volume-fixture@example.com', password: 'VolumeFixture!2026' },
  })
  const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
    token: actor.access_token, body: { name: 'Volume measurement fixture', subject: 'Mathematics' },
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  const dialog = page.locator('dialog.graph-editor-dialog[open]')
  const card = page.locator('[data-graph3d-card]')
  const tools = page.getByRole('region', { name: '3D math tools' })
  const readout = tools.locator('.graph-math-readout')
  const openAction = async (name) => {
    await card.getByRole('button', { name: 'More 3D graph actions' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const inspect = async () => {
    if (!await tools.isVisible()) await openAction('Math tools')
    await tools.waitFor()
  }
  const change = async (label, value) => {
    const number = tools.getByLabel(label, { exact: true })
    await number.fill(String(value))
    await number.press('Tab')
  }
  const check = async (signed, geometric, detail, tone, formula) => {
    await page.waitForFunction(({ signed, geometric, detail, tone, formula }) => {
      const row = document.querySelector('[data-scene-math-tools] .graph-math-item')
      const text = row?.querySelector('.graph-math-readout')
      if (!text) return false
      const values = Object.fromEntries([...text.querySelectorAll('dt')].map(label =>
        [label.textContent, label.nextElementSibling.dataset.resultValue],
      ))
      const hasValue = signed === null
        ? text.querySelector('.math-result-status')?.textContent === 'No volume estimate' && !Object.keys(values).length
        : values['Signed integral'] === signed && values['Geometric volume'] === geometric
      return hasValue && !!row.querySelector('.graph-math-detail')?.textContent?.includes(detail) &&
        (!formula || text.querySelector('.math-result-formula')?.textContent === formula) &&
        text.classList.contains('is-' + tone)
    }, { signed, geometric, detail, tone, formula }, { timeout: 15000 })
  }
  const expression = () => dialog.getByRole('textbox', { name: /^Expression for / })
  const editExpression = async (value) => {
    await openAction('Edit 3D graph')
    await expression().fill(value)
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await inspect()
  }
  try {
    await page.addInitScript(token => localStorage.setItem('math-classroom-auth-token-v1', token), actor.access_token)
    await page.goto(stack.webUrl + '/classroom/' + room.room_code)
    await page.getByText('Live', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add graph', exact: true }).click()
    await page.locator('.add-graph-option').filter({ hasText: '3D scene' }).click()
    await dialog.locator('.editor-choice').filter({ hasText: 'Surface' }).first().click()
    await expression().fill('3')
    await dialog.getByRole('button', { name: 'Add to board', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await card.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
    await inspect()
    await tools.getByRole('button', { name: 'Add Volume under surface' }).click()
    const construction = tools.getByRole('button', { name: /^Volume under .*above z =/ })
    if (await construction.getAttribute('aria-expanded') !== 'true') await construction.click()
    await tools.getByText('Settings', { exact: true }).click()
    await tools.getByText('Calculation details', { exact: true }).click()
    for (const [label, value] of [['x min', 0], ['x max', 1], ['y min', 0], ['y max', 1], ['Reference plane', 2]]) {
      await change(label, value)
    }
    await check('1', '1', 'Independent grid', 'ok', '∫∫(f − 2) dA')
    await editExpression('1')
    await check('-1', '1', 'Independent grid', 'ok', '∫∫(f − 2) dA')
    await editExpression('2*x')
    await change('Reference plane', 1)
    await check('0', '0.5', 'cancel', 'ok', '∫∫(f − 1) dA')
    console.log('PASS S9 3D volume UI: edited reference plane, above/below and crossing signed/geometric values')

    await change('Reference plane', 0)
    for (const value of [
      '200*(1-200*abs(x-.5)+abs(1-200*abs(x-.5)))/2',
      'sqrt(16000000/pi)*exp(-16000000*(x-.5)^2)',
    ]) {
      await editExpression(value)
      await check(null, null, 'Insufficient resolution', 'warn')
      assert.doesNotMatch(await readout.innerText(), /≈/)
    }
    await editExpression('sin(48*pi*x)^2')
    await check('0.5', '0.5', 'Independent grid', 'ok')
    console.log('PASS S9 3D volume UI: tent and Gaussian are unresolved; original oscillatory regression is 0.5')

    await editExpression('2000000000')
    await check('2.000e+9', '2.000e+9', 'outside the drawing range', 'warn')
    await editExpression('sqrt(x - 1.5)')
    await check(null, null, 'undefined on this rectangle', 'error')
    // The graph has a real surface outside these bounds. The range message did
    // not change the contract by accepting a globally undefined graph.
    await card.locator('canvas.graph3d-canvas[data-graph3d-frames]').waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS S9 3D volume UI: finite off-scale and mathematically undefined states are distinct')
  } finally {
    await page.close()
  }
}
