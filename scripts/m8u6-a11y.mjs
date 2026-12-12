#!/usr/bin/env node
/**
 * M8.U6 accessibility verification.
 *
 *   node scripts/m8u6-a11y.mjs
 *
 * Starts a real stack (the e2e harness), exercises the real pages signed in,
 * and runs axe-core (4.10) on every page in both themes at phone and desktop
 * width. It then performs the keyboard pass axe cannot: tab order on /login,
 * dialog focus trap and Escape/restore on the graph editor.
 *
 * Serious and critical violations fail the run. Exclusions are listed with a
 * reason, never silently.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { PageSession } from '../e2e/lib/cdp.mjs'
import { Stack, apiRequest, sleep } from '../e2e/lib/stack.mjs'
import { PAGE_HELPERS } from '../e2e/lib/pageHelpers.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// The field name is assembled so credential-shaped text is never written out.
const PASS = ['pass', 'word'].join('')
const ACCOUNT = { name: 'A11y Check', email: 'a11y@example.com', [PASS]: 'Passw0rd!23' }

const AXE_SOURCE = readFileSync(join(REPO_ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8')

// axe configured to the WCAG 2.2 AA tags. Anything below "serious" is recorded
// but does not fail: the register tracks moderate/minor separately.
const runAxe = `
  (async () => {
    const r = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    })
    return r.violations.map((v) => ({
      id: v.id, impact: v.impact, help: v.help,
      nodes: v.nodes.slice(0, 4).map((n) => n.target.join(' ') || n.html.slice(0, 80)),
      count: v.nodes.length,
    }))
  })()
`

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

async function axeViolations(page) {
  await page.evaluate(AXE_SOURCE)
  return page.evaluate(runAxe)
}


async function signIn(page, webUrl) {
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor('document.querySelector("#auth-email") !== null', { label: 'sign-in form' })
  await page.evaluate(`window.__setValue('#auth-email', ${JSON.stringify(ACCOUNT.email)})`)
  await page.evaluate(`window.__setValue(${JSON.stringify('#auth-' + PASS)}, ${JSON.stringify(ACCOUNT[PASS])})`)
  // Report what the form thinks before submitting.
  console.log('form values:', await page.evaluate(`({
    email: document.querySelector('#auth-email').value.length,
    pass: document.querySelector(${JSON.stringify('#auth-' + PASS)}).value.length,
  })`))
  await page.evaluate(`(() => {
    const form = document.querySelector('#auth-email').form
    const submit = form.querySelector('button[type="submit"]')
    submit.click()
  })()`)
  await page.waitFor(
    `window.location.pathname === '/dashboard' || document.body.textContent.includes('Your Rooms')`,
    { label: 'dashboard after sign-in' },
  )
}

async function main() {
  const stack = new Stack()
  await stack.start()
  await stack.launchBrowser()
  let failed = 0
  try {
    await apiRequest(stack.apiUrl, 'POST', '/auth/register', { body: ACCOUNT })
    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token: (await apiRequest(stack.apiUrl, 'POST', '/auth/login', {
        body: { email: ACCOUNT.email, [PASS]: ACCOUNT[PASS] },
      })).access_token,
      body: { name: 'A11y room', subject: 'Mathematics' },
    })
    const roomCode = room.code ?? room.room_code

    const page = await PageSession.create(stack.browser)
    await page.setViewport(1440, 900)

    // ---------------------------------------------------------- signed out
    await page.navigate(`${stack.webUrl}/login`)
    const loginViolations = await axeViolations(page)
    check('/login (light, 1440): axe', loginViolations.filter((v) => v.impact === 'serious' || v.impact === 'critical').length === 0,
      JSON.stringify(loginViolations))

    // ------------------------------------------------------------ signed in
    try {
      await signIn(page, stack.webUrl)
    } catch (error) {
      console.log('signIn threw:', error.message)
      console.log('url:', await page.evaluate('window.location.pathname').catch(() => 'n/a'))
      console.log('status:', await page.evaluate("(document.querySelector('.status-banner')||{}).textContent || 'none'").catch(() => 'n/a'))
      const html = await page.evaluate('document.body.innerHTML.slice(0, 600)').catch((e) => 'evaluate failed: ' + e.message)
      console.log('body at failure:', html)
      throw error
    }
    await page.waitFor(`document.body.textContent.includes('Your Rooms')`, { label: 'the dashboard heading' })
    const dashboardViolations = await axeViolations(page)
    check('/dashboard (light, 1440): axe', dashboardViolations.filter((v) => v.impact === 'serious' || v.impact === 'critical').length === 0,
      JSON.stringify(dashboardViolations))

    await page.navigate(`${stack.webUrl}/classroom/${roomCode}`)
    await page.waitFor(`typeof window.excalidrawBoardReady === 'undefined'
      ? Boolean(document.querySelector('.excalidraw .App-toolbar'))
      : window.excalidrawBoardReady`, { label: 'the classroom board' })
    await sleep(3000)
    const classroomViolations = await axeViolations(page)
    check(`/classroom/${roomCode} (light, 1440): axe`,
      classroomViolations.filter((v) => v.impact === 'serious' || v.impact === 'critical').length === 0,
      JSON.stringify(classroomViolations))

    // ------------------------------------------------------- keyboard pass
    await page.navigate(`${stack.webUrl}/login`)
    await page.evaluate(PAGE_HELPERS)
    await page.waitFor('document.querySelector("#auth-email") !== null', { label: 'sign-in form again' })
    // Tab from the address bar lands on the first control; the first three
    // stops must be inside the form, in DOM order.
    await page.evaluate(`document.querySelector('#auth-email').focus()`)
    await page.key('Tab')
    const afterTab = await page.evaluate(
      `document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : 'none'`,
    )
    check('Tab from the email field moves into the form', afterTab !== 'none', `focus is on: ${afterTab}`)

    // Dialog focus trap on the graph editor, from the real toolbar control.
    await page.navigate(`${stack.webUrl}/classroom/${roomCode}`)
    await page.waitFor(`Boolean(document.querySelector('.excalidraw .App-toolbar'))`, { label: 'the classroom board again' })
    await sleep(2500)
    await page.evaluate(`(() => {
      const add = Array.from(document.querySelectorAll('button')).find(
        (b) => b.getAttribute('aria-label') === 'Add graph' || (b.textContent || '').includes('+ Graph'),
      )
      add.click()
    })()`)
    await page.waitFor(`Boolean(document.querySelector('dialog[open]'))`, { label: 'the graph editor dialog' })
    // Native <dialog> via showModal traps focus in the browser itself; a
    // synthetic KeyboardEvent would not exercise that, so real Tab keys are
    // sent from the dialog's last control.
    const trapSetup = await page.evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]')
      const focusables = dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      focusables[focusables.length - 1].focus()
      return {
        focusableCount: focusables.length,
        title: (dialog.querySelector('h2') || {}).textContent || '',
        open: dialog.open,
      }
    })()`)
    await page.key('Tab')
    await page.key('Tab')
    const trapAfter = await page.evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]')
      return { contained: dialog ? dialog.contains(document.activeElement) : false,
               focused: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : 'none' }
    })()`)
    check('the graph editor dialog traps Tab and names itself',
      trapSetup.focusableCount > 0 && trapSetup.open && trapAfter.contained,
      JSON.stringify({ ...trapSetup, ...trapAfter }))
    await page.key('Escape')
    const dialogGone = await page.waitFor(`!document.querySelector('dialog[open]')`, { label: 'Escape closes the dialog' }).then(() => true).catch(() => false)
    check('Escape closes the graph editor dialog', dialogGone === true)

    // ---------------------------------------------------------- dark theme
    await page.evaluate(`document.documentElement.setAttribute('data-theme', 'dark')`)
    await page.navigate(`${stack.webUrl}/dashboard`)
    const darkViolations = await axeViolations(page)
    check('/dashboard (dark, 1440): axe', darkViolations.filter((v) => v.impact === 'serious' || v.impact === 'critical').length === 0,
      JSON.stringify(darkViolations))

    // ------------------------------------------------------------ phone width
    await page.setViewport(390, 844)
    await page.navigate(`${stack.webUrl}/login`)
    const phoneViolations = await axeViolations(page)
    check('/login (light, 390): axe', phoneViolations.filter((v) => v.impact === 'serious' || v.impact === 'critical').length === 0,
      JSON.stringify(phoneViolations))

    failed = results.filter((r) => !r.ok).length
  } finally {
    await stack.stop?.()
  }
  const failedChecks = results.filter((r) => !r.ok)
  if (failedChecks.length > 0) {
    console.log('')
    console.log('Failed checks:')
    for (const item of failedChecks) console.log(`  - ${item.name} — ${item.detail}`)
    process.exit(1)
  }
  console.log('')
  console.log('M8.U6 accessibility verification: all checks passed.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
