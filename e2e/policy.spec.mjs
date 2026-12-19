/**
 * The PRE-M8.3 browser scenario: a room that only accepts one institution.
 *
 * Three independent accounts, three browser contexts:
 *
 *   host      creates the room with a domain restriction, from the real form
 *   insider   starts unverified, is refused, verifies, and is then let in
 *   outsider  verifies too, is still refused for the wrong domain, and joins an
 *             open room to prove the rule is per room and not per account
 *
 * The verification link is read from the backend's own stdout - the development
 * delivery path - so the test drives exactly the flow a person does: ask for a
 * link, open it, come back. Nothing hands the token to the browser through an
 * API that a real deployment would not have.
 */

import { PageSession } from './lib/cdp.mjs'
import {
  BOARD_READY,
  PAGE_HELPERS,
  WAITING_ROOM_VISIBLE,
  AUTHENTICATED_HEADER,
  openRoomAction,
} from './lib/pageHelpers.mjs'

const ALLOWED_DOMAIN = 'insider.edu'

const HOST = { name: 'Hana Host', email: 'hana@insider.edu', password: 'Passw0rd!23' }
const INSIDER = { name: 'Ines Insider', email: 'ines@insider.edu', password: 'Passw0rd!23' }
const OUTSIDER = { name: 'Omar Outsider', email: 'omar@elsewhere.dev', password: 'Passw0rd!23' }

async function registerInBrowser(page, account, webUrl) {
  await page.navigate(`${webUrl}/login`)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor('document.querySelector(\'[role="tab"]\') !== null', {
    label: 'the auth form',
  })
  await page.evaluate(`window.__clickText('Register', '[role="tab"]')`)
  await page.waitFor('document.querySelector("#auth-name") !== null', {
    label: 'the registration form',
  })
  await page.evaluate(`window.__setValue('#auth-name', ${JSON.stringify(account.name)})`)
  await page.evaluate(`window.__setValue('#auth-email', ${JSON.stringify(account.email)})`)
  await page.evaluate(`window.__setValue('#auth-password', ${JSON.stringify(account.password)})`)
  await page.evaluate(`window.__clickText('Create Account')`)
  await page.waitFor('window.location.pathname === "/dashboard"', {
    label: 'the dashboard after registration',
  })
}

/** Ask for a link from the banner, then open the one the server printed. */
async function verifyInBrowser(page, stack, account) {
  await page.navigate(`${stack.webUrl}/dashboard`)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor(AUTHENTICATED_HEADER, { label: 'the session to rehydrate' })
  await page.evaluate(`window.__clickText('Account', 'a')`)
  await page.waitFor(`document.querySelector('#profile-name') !== null`, { label: 'account settings' })
  await page.evaluate(`window.__clickText('Send verification link')`)
  await page.waitFor(
    `window.__text().includes('local preview') || window.__text().includes('Check your inbox')`,
    { label: 'the sent confirmation' },
  )
  const link = await stack.waitForVerificationLink(account.email)
  await page.navigate(link)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor(
    `window.__text().includes('Address confirmed') || window.__text().includes('Already confirmed')`,
    { label: 'the confirmation page' },
  )
}

/** Open an invite link and press Join. Returns the text the page settled on. */
async function attemptJoin(page, inviteUrl, expected) {
  await page.navigate(inviteUrl)
  await page.evaluate(PAGE_HELPERS)
  await page.waitFor(AUTHENTICATED_HEADER, { label: 'the session to rehydrate' })
  await page.waitFor('document.querySelector("#join-room-code") !== null', {
    label: 'the join form behind the invitation',
  })
  await page.evaluate(`window.__clickText('Join Room')`)
  await page.waitFor(
    `window.location.pathname.startsWith('/classroom/') || document.querySelector('.error-banner') !== null`,
    { label: 'the join to settle' },
  )
  // The route changes before the page it renders has finished filling in, so a
  // text read straight after the navigation can catch a loading state and report
  // the wrong outcome. Wait for the outcome the caller expects, then read once.
  if (expected) {
    await page
      .waitFor(`window.__text().includes(${JSON.stringify(expected)})`, {
        label: `the "${expected}" outcome`,
        timeoutMs: 8_000,
      })
      .catch(() => {})
  }
  return page.evaluate(`window.__text()`)
}

export async function runPolicySuite({ stack, report, openRoomInviteUrl }) {
  // ------------------------------------------------------------------- host
  const host = await PageSession.create(stack.browser)
  await host.setViewport(1440, 900)
  await registerInBrowser(host, HOST, stack.webUrl)

  await host.navigate(`${stack.webUrl}/`)
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session to rehydrate' })
  await host.evaluate(`window.__clickText('Create a room', 'main a')`)
  await host.waitFor('document.querySelector("#room-title") !== null', {
    label: 'the create-room form',
  })

  // The restricted option must be offered at all: this deployment prints mail to
  // its console, so it can prove ownership.
  const restrictionOffered = await host.evaluate(
    `!Array.from(document.querySelectorAll('input[name="joinPolicy"]'))
       .find((input) => input.value === 'EMAIL_DOMAIN').disabled`,
  )
  report.check(
    'a server that can send mail offers the domain restriction',
    restrictionOffered === true,
    'the restricted join option is enabled on the create form',
  )

  await host.evaluate(`window.__setValue('#room-title', 'Insider-only seminar')`)
  await host.evaluate(
    `(() => {
      const input = Array.from(document.querySelectorAll('input[name="joinPolicy"]'))
        .find((candidate) => candidate.value === 'EMAIL_DOMAIN')
      input.click()
      return true
    })()`,
  )
  await host.waitFor('document.querySelector("#room-domains") !== null', {
    label: 'the allowed-domains field',
  })
  await host.evaluate(
    `window.__setValue('#room-domains', ${JSON.stringify(`  ${ALLOWED_DOMAIN.toUpperCase()}. , ${ALLOWED_DOMAIN}`)})`,
  )
  await host.evaluate(`window.__clickText('Create & Enter Room')`)
  await host.waitFor('window.location.pathname.startsWith("/classroom/")', {
    label: 'the classroom after creating a restricted room',
  })
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(BOARD_READY, { label: 'the host board' })
  const restrictedRoomCode = await host.evaluate(
    `decodeURIComponent(window.location.pathname.split('/classroom/')[1] || '')`,
  )
  report.check(
    'the host enters their own restricted room',
    Boolean(restrictedRoomCode),
    `room ${restrictedRoomCode} is hosted by an account at ${HOST.email}`,
  )

  // The host can read the rule back from the roster panel (People is closed by default).
  if (!(await host.evaluate(`document.querySelector('button[aria-controls][aria-expanded="true"]') !== null`))) {
    await host.evaluate(`document.querySelector('button[aria-controls]')?.click()`)
  }
  await host.waitFor(`window.__text().includes('Who can join')`, {
    label: 'the join-policy control in the roster',
  })
  await host.evaluate(`window.__clickText('Who can join')`)
  await host.waitFor(`document.querySelector('.product-policy-dialog[open]')?.innerText.includes(${JSON.stringify(ALLOWED_DOMAIN)})`, {
    label: 'the loaded room access policy',
  })
  // Two dialogs live in the DOM; only one is open, and a closed one renders no
  // text. Selecting `[open]` is what makes this read the right one.
  const policyDialogText = await host.evaluate(
    `(document.querySelector('.classroom-dialog[open]') || {}).innerText || ''`,
  )
  report.check(
    'the policy dialog names the domains the room accepts',
    policyDialogText.includes(ALLOWED_DOMAIN),
    `dialog reads "${policyDialogText.split('\n').find((line) => line.includes(ALLOWED_DOMAIN)) ?? ''}"`,
  )
  await host.evaluate(
    `(() => {
      const dialog = document.querySelector('.classroom-dialog[open]')
      const done = dialog && Array.from(dialog.querySelectorAll('button'))
        .find((button) => (button.textContent || '').trim() === 'Done')
      if (done) done.click()
      return Boolean(done)
    })()`,
  )
  await host.waitFor(`document.querySelector('.classroom-dialog[open]') === null`, {
    label: 'the policy dialog to close',
  })

  // Re-open the room from the dashboard to get its invitation link from the
  // share dialog, exactly as a host would.
  await host.navigate(`${stack.webUrl}/dashboard`)
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(`window.__text().includes('Insider-only seminar')`, {
    label: 'the restricted room on the dashboard',
  })
  await openRoomAction(host, 'Share invitation', { roomName: 'Insider-only seminar' })
  await host.waitFor(`window.__text().includes('No link yet')`, { label: 'empty invitation status' })
  await host.evaluate(`window.__clickText('Create link')`)
  await host.waitFor(
    `(() => {
      const input = document.querySelector('.invite-dialog textarea.field-input')
      return Boolean(input && input.value.startsWith('http'))
    })()`,
    { label: 'the share dialog to issue an invite link' },
  )
  const restrictedInviteUrl = await host.evaluate(
    `document.querySelector('.invite-dialog[open] textarea.field-input').value`,
  )
  await host.evaluate(
    `(() => {
      const dialog = document.querySelector('.classroom-dialog[open]')
      const done = dialog && Array.from(dialog.querySelectorAll('button'))
        .find((button) => (button.textContent || '').trim() === 'Done')
      if (done) done.click()
      return Boolean(done)
    })()`,
  )

  // ---------------------------------------------------------------- insider
  const insider = await PageSession.create(stack.browser)
  await insider.setViewport(1440, 900)
  await registerInBrowser(insider, INSIDER, stack.webUrl)

  const refusedWhileUnverified = await attemptJoin(
    insider,
    restrictedInviteUrl,
    'verified email address',
  )
  report.check(
    'an unverified account is refused, and told to verify',
    refusedWhileUnverified.includes('verified email address'),
    'the refusal names verification as the remedy',
  )

  await verifyInBrowser(insider, stack, INSIDER)
  report.check(
    'account settings send a link and the link confirms the address',
    true,
    `${INSIDER.email} confirmed through the development console link`,
  )

  const admittedAfterVerification = await attemptJoin(
    insider,
    restrictedInviteUrl,
    'waiting room',
  )
  report.check(
    'a verified address on the allowed domain gets in',
    !admittedAfterVerification.includes('only accepts email addresses at'),
    'the join was accepted',
  )
  await insider.waitFor(WAITING_ROOM_VISIBLE, { label: 'the waiting room' })

  // --------------------------------------------------------------- outsider
  const outsider = await PageSession.create(stack.browser)
  await outsider.setViewport(1440, 900)
  await registerInBrowser(outsider, OUTSIDER, stack.webUrl)
  await verifyInBrowser(outsider, stack, OUTSIDER)

  const refusedByDomain = await attemptJoin(
    outsider,
    restrictedInviteUrl,
    'only accepts email addresses at',
  )
  report.check(
    'a verified address on another domain is still refused',
    refusedByDomain.includes('only accepts email addresses at'),
    'the refusal names the domains the room accepts',
  )

  const joinedOpenRoom = await attemptJoin(
    outsider,
    openRoomInviteUrl,
    'waiting room',
  )
  const inWaitingRoom =
    joinedOpenRoom.includes('waiting room') || joinedOpenRoom.includes('Waiting for the host')
  report.check(
    'the same account joins an open room, so the rule is per room',
    inWaitingRoom,
    // Quote the page when it disagrees, so a failure says what the joiner saw
    // instead of only that the text was unexpected.
    inWaitingRoom
      ? 'the outsider is in the waiting room of the unrestricted room'
      : joinedOpenRoom.replace(/\s+/g, ' ').slice(0, 180),
  )

  await host.close()
  await insider.close()
  await outsider.close()
}
