import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PageSession } from './lib/cdp.mjs'
import { BOARD_READY, PAGE_HELPERS, TOOL_HELPERS, openRoomAction } from './lib/pageHelpers.mjs'

const EMAIL = 'product-pages@example.com'
const PASSWORD = 'Passw0rd!23'
const NAME = 'Taylor Quinn'
const ROOM = 'Quadratic functions'
const dialog = 'dialog.invite-dialog[open]'

async function click(page, label, selector = 'button, a') {
  const match = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((element) =>
    element.getClientRects().length && !element.disabled &&
    element.textContent.trim().toLowerCase() === ${JSON.stringify(label.toLowerCase())})`
  await page.waitFor(`Boolean(${match})`, { label })
  const point = await page.evaluate(`(() => {
    const button = ${match}
    button.scrollIntoView({block:'nearest'})
    const rect = button.getBoundingClientRect()
    return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2}
  })()`)
  await page.click(point.x, point.y)
}

async function pageIdentity(page, path, heading) {
  await page.waitFor(`location.pathname === ${JSON.stringify(path)} &&
    document.querySelector('main h1')?.textContent.trim() === ${JSON.stringify(heading)} &&
    document.title.endsWith(' | InkPlot')`, { label: `${heading} page identity` })
}

async function fill(page, fields) {
  await page.evaluate(PAGE_HELPERS)
  for (const [selector, value] of Object.entries(fields)) {
    await page.evaluate(`window.__setValue(${JSON.stringify(selector)}, ${JSON.stringify(value)})`)
  }
}

async function inviteStatus(page, label) {
  await page.waitFor(`document.querySelector('${dialog} .invite-status strong')?.textContent === ${JSON.stringify(label)}`, { label })
}

async function link(page, previous = null) {
  return page.waitFor(`(() => {
    const modal = document.querySelector('${dialog}')
    const copy = [...(modal?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent.trim() === 'Copy link')
    const value = modal?.querySelector('textarea')?.value
    return modal?.querySelector('.invite-status strong')?.textContent === 'Active' &&
      copy && !copy.disabled && value && value !== ${JSON.stringify(previous)} ? value : false
  })()`, { label: previous === null ? 'active, copyable invitation URL' : 'active, copyable replacement invitation URL' })
}

async function observeInvitationWrites(page, holdFirst = false) {
  await page.evaluate(`(() => {
    const fetchOriginal = window.fetch
    window.invitationWrites = 0
    window.fetch = async (...args) => {
      const invitationWrite = String(args[0]).includes('/invitations') && ['POST','DELETE'].includes(args[1]?.method)
      if (invitationWrite) window.invitationWrites += 1
      const response = await fetchOriginal(...args)
      if (${holdFirst} && invitationWrite && window.invitationWrites === 1) {
        await new Promise((release) => { window.releaseInvitationResponse = release })
      }
      return response
    }
  })()`)
}

async function capture(page, directory, filename) {
  const dimensions = await page.evaluate(`(() => {
    const viewport = document.documentElement.clientWidth
    const modal = document.querySelector('dialog[open]')
    const renderedWidth = document.documentElement.scrollWidth
    const bounds = [...document.querySelectorAll(modal ? 'dialog[open] :is(textarea,button)' :
      'header :is(a,button), main :is(a,button,input,select)')]
      .map((node) => node.getBoundingClientRect()).filter((rect) => rect.width && rect.height)
    return { viewport, renderedWidth, visible: bounds.every((rect) => rect.left >= -1 && rect.right <= viewport + 1) }
  })()`)
  if (directory) {
    await mkdir(directory, { recursive: true })
    const shot = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(join(directory, filename + '.png'), Buffer.from(shot.data, 'base64'))
  }
  return dimensions.renderedWidth <= dimensions.viewport && dimensions.visible
}

export async function runProductPagesSuite({ stack, report, screenshots = process.env.M8_P4_SCREENSHOTS }) {
  const host = await PageSession.create(stack.browser)
  const second = await PageSession.create(stack.browser)
  try {
    await host.setViewport(1280, 900)
    await second.setViewport(390, 900)
    await host.navigate(stack.webUrl)
    await pageIdentity(host, '/', 'A shared space for mathematics.')
    await host.waitFor('document.querySelector(".hero-math-svg") !== null', { label: 'interactive parabola hero' })
    await host.waitFor('document.querySelector(".hero-math-readout")?.textContent.includes("1.125")', { label: 'default parabola integral' })
    await host.evaluate(`(() => {
      const slider = document.querySelector('#hero-integral-bound')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '2.1')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      slider.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await host.waitFor('document.querySelector(".hero-math-readout")?.textContent.includes("3.087")', { label: 'updated parabola integral' })
    await click(host, 'Create an account', 'main a')
    await pageIdentity(host, '/login', 'Create an account')
    await fill(host, { '#auth-name': 'Taylor Q', '#auth-email': EMAIL, '#auth-password': PASSWORD })
    await click(host, 'Create Account')
    await pageIdentity(host, '/dashboard', 'Dashboard')
    await host.waitFor('document.querySelector("main").innerText.includes("No rooms yet")', { label: 'new dashboard empty state' })
    report.check('landing and registration lead to the rendered dashboard', true)

    await click(host, 'Account', 'nav a')
    await pageIdentity(host, '/account', 'Account settings')
    await host.waitFor(`document.querySelector('#profile-name')?.value === 'Taylor Q'`)
    await fill(host, { '#profile-name': NAME })
    await click(host, 'Save name')
    await host.waitFor(`document.querySelector('main').innerText.includes('Display name saved.')`)
    await click(host, 'Send verification link')
    await host.waitFor(`document.querySelector('button') && document.querySelector('main').innerText.includes('Resend verification link')`)
    await host.navigate(await stack.waitForVerificationLink(EMAIL))
    await pageIdentity(host, '/verify-email', 'Verify your email')
    // The page keeps its own name in every outcome, so the confirmation itself is
    // asserted on the outcome line rather than the heading.
    await host.waitFor(`document.querySelector('main')?.innerText.includes('Address confirmed')`)
    await click(host, 'Go to account settings', 'main a')
    await pageIdentity(host, '/account', 'Account settings')
    await host.waitFor(`document.querySelector('#profile-name')?.value === ${JSON.stringify(NAME)} &&
      document.querySelector('.account-email .room-status-pill')?.textContent === 'Verified'`)
    report.check('account name and verified email survive navigation and reload', true)

    await click(host, 'Dashboard', 'nav a')
    await click(host, 'Create a room', 'main a')
    await pageIdentity(host, '/create', 'Create a room')
    await fill(host, { '#room-title': ROOM })
    await click(host, 'Create & Enter Room')
    await host.waitFor(BOARD_READY, { label: 'new room workspace' })
    const classroomPath = await host.evaluate('location.pathname')
    await host.waitFor(`document.title === ${JSON.stringify(ROOM + ' | InkPlot')}`)
    await host.evaluate(TOOL_HELPERS)
    await host.waitFor(`window.__toolButton('Rectangle') !== null`, { label: 'rectangle tool' })
    await host.evaluate(`window.__clickTool('Rectangle')`)
    await host.waitFor(`document.querySelector('.whiteboard')?.dataset.activeTool === 'rectangle'`, { label: 'the rectangle mode' })
    // Native drawing properties now open automatically on the left. Draw in
    // actual exposed canvas space and verify that the pointer reaches it.
    const points = await host.evaluate(`(() => {
      const canvas = document.querySelector('canvas.excalidraw__canvas.interactive')
      const r = canvas.getBoundingClientRect()
      const from = { x: r.left + r.width * 0.52, y: r.top + r.height * 0.35 }
      const to = { x: r.left + r.width * 0.72, y: r.top + r.height * 0.55 }
      return [from, to].every(p => document.elementFromPoint(p.x, p.y) === canvas) ? { from, to } : null
    })()`)
    if (!points) throw new Error('No exposed canvas at the rectangle fixture gesture')
    await host.drag(points.from, points.to)
    await host.waitFor(`document.querySelector('.lesson-save-label')?.textContent === 'Saved'`,
      { label: 'board autosave' })
    await click(host, 'Leave')
    await pageIdentity(host, '/dashboard', 'Dashboard')
    await click(host, 'Saved boards')
    await click(host, 'Duplicate', '.saved-board-row button')
    await host.waitFor(`document.querySelectorAll('.saved-board-row').length === 2`, { label: 'duplicated saved board' })
    await click(host, 'Open board', '.saved-board-row a')
    await host.waitFor(BOARD_READY, { label: 'opened saved board' })
    await host.navigate(stack.webUrl + '/dashboard')
    await pageIdentity(host, '/dashboard', 'Dashboard')
    await host.waitFor(
      `document.querySelector('.product-list-row:not(.saved-board-row)')?.innerText.includes(${JSON.stringify(ROOM)})`,
      { label: 'dashboard room list' },
    )
    await fill(host, { '#room-filter-input': 'impossible-match' })
    await host.waitFor(`document.querySelector('main').innerText.includes('No matching rooms')`)
    await click(host, 'Clear filters')
    await fill(host, { '#room-filter-input': ROOM })
    report.check('room creation, board save, duplication, reopening and dashboard filtering work', true)

    const originalRow = '.product-list-row:not(.saved-board-row)'
    await observeInvitationWrites(host, true)
    const roomRow = `(() => [...document.querySelectorAll('${originalRow}')].find((row) =>
      row.querySelector('h3')?.textContent === ${JSON.stringify(ROOM)}))()`
    await host.waitFor(`Boolean(${roomRow})`)
    await openRoomAction(host, 'Share invitation', { roomName: ROOM })
    await inviteStatus(host, 'No link yet')
    report.check('opening an empty invitation dialog performs no write',
      await host.evaluate('window.invitationWrites === 0'))
    await host.evaluate(`(() => {
      const create = [...document.querySelectorAll('${dialog} button')].find((button) => button.textContent === 'Create link')
      create.click()
      create.click()
    })()`)
    await host.waitFor('typeof window.releaseInvitationResponse === "function"')
    await click(host, 'Done', dialog + ' button')
    await openRoomAction(host, 'Share invitation', { roomName: ROOM })
    await host.waitFor(`document.querySelector('${dialog} .invite-status strong')?.textContent === 'Checking link…'`)
    await host.evaluate('window.releaseInvitationResponse()')
    await inviteStatus(host, 'Active')
    const original = await link(host)
    report.check('repeated clicks and closing during issuance produce only one link',
      await host.evaluate('window.invitationWrites === 1'))
    await host.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: async (value) => { window.copiedInvite = value } } })`)
    await click(host, 'Copy link', dialog + ' button')
    await host.waitFor(`document.querySelector('${dialog} [role="status"]')?.textContent === 'Link copied.'`)
    report.check('Copy link writes the current invitation URL', await host.evaluate(
      `window.copiedInvite === document.querySelector('${dialog} textarea').value`))
    await host.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })`)
    await click(host, 'Copy link', dialog + ' button')
    await host.waitFor(`document.querySelector('${dialog} [role="status"]')?.textContent.includes('selected link') &&
      document.querySelector('${dialog} textarea').selectionEnd === document.querySelector('${dialog} textarea').value.length`)
    await host.evaluate(`delete navigator.clipboard`)
    report.check('Copy link offers a selectable fallback when the clipboard is unavailable', true)
    await click(host, 'Done', dialog + ' button')
    await openRoomAction(host, 'Share invitation', { roomName: ROOM })
    await inviteStatus(host, 'Active')
    report.check('reopening validates and retains a known active link', await link(host) === original)

    await host.navigate(stack.webUrl + classroomPath)
    await host.waitFor(BOARD_READY, { label: 'original classroom following a reload' })
    await observeInvitationWrites(host)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(`document.querySelector('button[aria-label^="Invite people to"]') !== null`)
    await host.evaluate(`document.querySelector('button[aria-label^="Invite people to"]').click()`)
    await inviteStatus(host, 'Active')
    const recovered = await link(host)
    report.check('classroom navigation recovers the same active, copyable invitation without rotating it',
      recovered === original && await host.evaluate('window.invitationWrites === 0'))
    await click(host, 'Create a new link', dialog + ' button')
    await host.waitFor(`document.querySelector('${dialog}').textContent.includes('The previous invitation link will stop working')`)
    report.check('regeneration waits for explicit confirmation and keeps the current link until confirmed',
      await link(host) === recovered && await host.evaluate('window.invitationWrites === 0'))
    await click(host, 'Replace link', dialog + ' button')
    // The old textarea remains mounted while the request is in flight. Wait
    // for the confirmed status and enabled Copy control with the new URL.
    const replacement = await link(host, recovered)
    report.check('regeneration issues one different active link after confirmation',
      replacement !== original && await host.evaluate('window.invitationWrites === 1'))
    await click(host, 'Done', dialog + ' button')

    await second.navigate(original)
    await second.waitFor(`location.pathname === '/login'`, { label: 'signed-out invite redirects to sign-in' })
    const inviteNext = new URL(original).pathname
    await second.waitFor(`new URLSearchParams(location.search).get('next') === ${JSON.stringify(inviteNext)}`, { label: 'invite continuation preserved' })
    await pageIdentity(second, '/login', 'Sign in')
    await fill(second, { '#auth-email': EMAIL, '#auth-password': PASSWORD })
    await click(second, 'Sign In', 'main button[type="submit"]')
    await pageIdentity(second, new URL(original).pathname, 'Join a room')
    await click(second, 'Join Room', 'main button')
    await second.waitFor(`document.querySelector('main [role="alert"]')?.textContent.includes('invalid or has expired')`)
    report.check('sign-in returns to the invitation and the replaced link is rejected', true)

    await second.navigate(replacement)
    await pageIdentity(second, new URL(replacement).pathname, 'Join a room')
    await click(second, 'Join Room', 'main button')
    await second.waitFor(`location.pathname === ${JSON.stringify(classroomPath)} && (${BOARD_READY})`,
      { label: 'the regenerated invitation opens the original classroom' })
    report.check('the regenerated link is accepted through the join page', true)

    await second.navigate(stack.webUrl + '/dashboard')
    await pageIdentity(second, '/dashboard', 'Dashboard')
    await second.waitFor(`Boolean(${roomRow})`)
    await openRoomAction(second, 'Share invitation', { roomName: ROOM })
    await inviteStatus(second, 'Active')
    report.check('a second authorized host context recovers the regenerated link', await link(second) === replacement)
    await click(second, 'Revoke link', dialog + ' button')
    await click(second, 'Confirm revoke', dialog + ' button')
    await inviteStatus(second, 'Revoked')
    await host.evaluate(`document.querySelector('button[aria-label^="Invite people to"]').click()`)
    await inviteStatus(host, 'Revoked')
    report.check('revoking from another host context hides Copy and reports Revoked',
      await host.evaluate(`!document.querySelector('${dialog} textarea')`))
    await click(host, 'Done', dialog + ' button')
    await click(second, 'Done', dialog + ' button')
    await second.navigate(replacement)
    await pageIdentity(second, new URL(replacement).pathname, 'Join a room')
    await click(second, 'Join Room', 'main button')
    await second.waitFor(`document.querySelector('main [role="alert"]')?.textContent.includes('invalid or has expired')`)
    report.check('the revoked link is rejected on the join page', true)

    await host.navigate(stack.webUrl + '/dashboard')
    await pageIdentity(host, '/dashboard', 'Dashboard')
    await host.waitFor(`Boolean(${roomRow})`)
    await openRoomAction(host, 'Share invitation', { roomName: ROOM })
    await inviteStatus(host, 'Revoked')
    await click(host, 'Create link', dialog + ' button')
    const expiring = await link(host)
    // Move this disposable fixture's expiry into the past using its stored hash.
    const hash = createHash('sha256').update(new URL(expiring).pathname.split('/').at(-1)).digest('hex')
    const db = new DatabaseSync(join(stack.runDir, 'e2e.db'))
    try {
      const result = db.prepare("UPDATE room_invitations SET expires_at = datetime('now', '-1 minute') WHERE token_hash = ?").run(hash)
      assert.equal(Number(result.changes), 1, 'expiry fixture must update exactly the issued invitation')
    } finally {
      db.close()
    }
    await click(host, 'Done', dialog + ' button')
    await openRoomAction(host, 'Share invitation', { roomName: ROOM })
    await inviteStatus(host, 'Expired')
    await second.navigate(expiring)
    await pageIdentity(second, new URL(expiring).pathname, 'Join a room')
    await click(second, 'Join Room', 'main button')
    await second.waitFor(`document.querySelector('main [role="alert"]')?.textContent.includes('invalid or has expired')`)
    report.check('expired links lose Copy and are refused at room entry',
      await host.evaluate(`!document.querySelector('${dialog} textarea')`))
    await click(host, 'Done', dialog + ' button')
    if (screenshots) {
      for (const theme of ['light', 'dark']) {
        for (const width of [390, 768, 1280, 1440]) {
          const height = width === 390 ? 920 : 900
          await host.setViewport(width, height)
          await host.evaluate(`localStorage.setItem('math-classroom-theme', '${theme}')`)
          let fits = true
          for (const [name, path, heading] of [
            ['home', '/', 'A shared space for mathematics.'],
            ['dashboard', '/dashboard', 'Dashboard'],
            ['account', '/account', 'Account settings'],
            ['create', '/create', 'Create a room'],
            ['join', '/join', 'Join a room'],
            ['invite', '/dashboard', 'Dashboard'],
          ]) {
            await host.navigate(stack.webUrl + path)
            await pageIdentity(host, path, heading)
            if (name === 'dashboard' || name === 'invite') await host.waitFor(`Boolean(${roomRow})`)
            if (name === 'account') await host.waitFor(`document.querySelector('#profile-name') !== null`)
            if (name === 'home') await host.waitFor(`document.querySelector('.hero-math-svg') !== null`)
            if (name === 'create') await host.waitFor(`document.querySelector('#room-title') !== null`)
            if (name === 'join') await host.waitFor(`document.querySelector('#join-room-code') !== null`)
            if (name === 'invite') {
              await openRoomAction(host, 'Share invitation', { roomName: ROOM })
              const state = await host.waitFor(`(() => {
                const message = document.querySelector('${dialog} .invite-status strong')?.textContent
                return message && message !== 'Checking link…' && message
              })()`)
              if (state !== 'Active') {
                await click(host, 'Create link', dialog + ' button')
              }
              await link(host)
              // Keep disposable credentials out of the screenshot evidence.
              await host.evaluate(`(() => {
                const field = document.querySelector('${dialog} textarea')
                const masked = field.cloneNode()
                masked.removeAttribute('id')
                masked.value = new URL(field.value).origin + '/join/[redacted-invitation-token]'
                field.style.display = 'none'
                field.after(masked)
              })()`)
            }
            fits = (await capture(host, screenshots, `${name}-${theme}-${width}`)) && fits
          }
          report.check(`product pages and invite fit ${width}px in ${theme} theme`, fits)
        }
      }
    }

    await second.navigate(stack.webUrl + '/account')
    await pageIdentity(second, '/account', 'Account settings')
    await click(second, 'Sign out', 'main button')
    await pageIdentity(second, '/login', 'Sign in')
    await second.navigate(stack.webUrl + '/account')
    await second.waitFor(`document.querySelector('main').innerText.includes('Sign in to manage your account')`)
    report.check('sign-out removes access to account settings', true)
    if (screenshots) {
      for (const theme of ['light', 'dark']) {
        for (const width of [390, 768, 1280, 1440]) {
          await second.setViewport(width, width === 390 ? 920 : 900)
          await second.evaluate(`localStorage.setItem('math-classroom-theme', '${theme}')`)
          await second.navigate(stack.webUrl + '/login')
          await pageIdentity(second, '/login', 'Sign in')
          await capture(second, screenshots, `login-${theme}-${width}`)
          await click(second, 'Register')
          await pageIdentity(second, '/login', 'Create an account')
          await capture(second, screenshots, `register-${theme}-${width}`)
        }
      }
    }
    report.check('product pages produce no page exceptions', host.pageErrors.length + second.pageErrors.length === 0)
  } finally {
    await host.close()
    await second.close()
  }
}
