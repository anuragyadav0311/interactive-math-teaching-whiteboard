/**
 * The M8.2 browser scenario: a brand-new account hosts a room end to end.
 *
 * This is the check unit tests cannot make. It proves the whole product claim in
 * a real browser with two independent sessions: registration asks for no role,
 * the account that creates a room becomes its host, a second account joins
 * through an invitation and lands in the waiting room, the host admits them and
 * grants editing, and the participant's board unlocks - without either account
 * ever being "a teacher" or "a student".
 *
 * Both sessions are separate Chrome browser contexts, so cookies and storage are
 * genuinely isolated; nothing is shared through the harness.
 */

import { PageSession } from './lib/cdp.mjs'
import {
  BOARD_READY,
  PAGE_HELPERS,
  WAITING_ROOM_VISIBLE,
  AUTHENTICATED_HEADER,
  openRoomAction,
} from './lib/pageHelpers.mjs'

const HOST = { name: 'Hana Host', email: 'hana@example.com', password: 'Passw0rd!23' }
const GUEST = { name: 'Gus Guest', email: 'gus@example.com', password: 'Passw0rd!23' }

/** Register through the real form and wait until the dashboard renders. */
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

/** Read the invite URL the share dialog issued. */
async function readInviteUrl(page) {
  await openRoomAction(page, 'Share invitation')
  await page.waitFor(`document.querySelector('.invite-dialog .invite-status strong')?.textContent !== 'Checking link…'`,
    { label: 'invitation status to load' })
  if (await page.evaluate(`window.__text().includes('No link yet')`)) {
    await page.evaluate(`window.__clickText('Create link')`)
  }
  await page.waitFor(
    `(() => {
      const input = document.querySelector('.invite-dialog textarea.field-input')
      return Boolean(input && input.value.startsWith('http'))
    })()`,
    { label: 'the share dialog to issue an invite link' },
  )
  return page.evaluate(`document.querySelector('.invite-dialog textarea.field-input').value`)
}

export async function runHostingSuite({ stack, report }) {
  // ------------------------------------------------------------------ host
  const host = await PageSession.create(stack.browser)
  await host.setViewport(1440, 900)

  await registerInBrowser(host, HOST, stack.webUrl)
  report.check(
    'a brand-new account registers with no role and no institutional email',
    true,
    `${HOST.email} signed in and reached the dashboard`,
  )

  // Create a room from the home page. Wait for auth to rehydrate first: a full
  // page load renders the signed-out header before storage is read.
  await host.navigate(`${stack.webUrl}/`)
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session to rehydrate' })
  await host.evaluate(`window.__clickText('Create a room', 'main a')`)
  await host.waitFor('document.querySelector("#room-title") !== null', {
    label: 'the create-room form',
  })
  await host.evaluate(`window.__setValue('#room-title', 'Hosting acceptance room')`)
  await host.evaluate(`window.__clickText('Create & Enter Room')`)
  await host.waitFor('window.location.pathname.startsWith("/classroom/")', {
    label: 'the classroom after creating a room',
  })
  const roomCode = await host.evaluate(
    `decodeURIComponent(window.location.pathname.split('/classroom/')[1] || '')`,
  )
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(BOARD_READY, { label: 'the host board' })

  const hostBadge = await host.evaluate(
    `(document.querySelector('.access-badge') || {}).textContent || ''`,
  )
  report.check(
    'the account that creates a room is its host',
    hostBadge.includes('Host'),
    `access badge reads "${hostBadge.trim()}"`,
  )

  // The invite link comes from the real share dialog, not from an API call.
  await host.navigate(`${stack.webUrl}/dashboard`)
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session again' })
  await host.waitFor(`window.__text().includes('Hosting acceptance room')`, {
    label: 'the room to appear on the dashboard',
  })
  const inviteUrl = await readInviteUrl(host)
  report.check(
    'the host can issue an invitation link',
    inviteUrl.includes('/join/'),
    inviteUrl.replace(/\/join\/.*/, '/join/<token>'),
  )

  // The link is handed to a class, and the host will open this dialog again -
  // to copy it a second time, or because someone arrived late. That must not
  // silently revoke the link the room is already holding: issuing a new
  // invitation is a revocation, so re-opening the dialog has to keep the one it
  // already issued rather than quietly replacing it.
  await host.evaluate(`window.__clickText('Done')`)
  await host.waitFor(`document.querySelector('.classroom-dialog[open]') === null`, {
    label: 'the share dialog to close',
  })
  const reopenedUrl = await readInviteUrl(host)
  report.check(
    're-opening the share dialog keeps the link it already issued',
    reopenedUrl === inviteUrl,
    reopenedUrl === inviteUrl
      ? 'the same token is shown again'
      : 'the displayed link changed',
  )
  await host.evaluate(`window.__clickText('Done')`)

  // ------------------------------------------------------------- participant
  const guest = await PageSession.create(stack.browser)
  await guest.setViewport(1440, 900)

  await registerInBrowser(guest, GUEST, stack.webUrl)
  report.check(
    'a second account registers independently',
    true,
    `${GUEST.email} signed in in its own browser context`,
  )

  await guest.navigate(inviteUrl)
  await guest.evaluate(PAGE_HELPERS)
  await guest.waitFor(AUTHENTICATED_HEADER, { label: 'the guest session to rehydrate' })
  // A signed-in guest is already known, so the form asks only for the join
  // action - the display-name field appears for signed-out visitors.
  await guest.waitFor('document.querySelector("#join-room-code") !== null', {
    label: 'the join form behind the invitation',
  })
  await guest.evaluate(`window.__clickText('Join Room')`)
  await guest.waitFor(WAITING_ROOM_VISIBLE, { label: 'the waiting room' })

  const guestBoardVisible = await guest.evaluate(BOARD_READY)
  report.check(
    'an invitation puts the participant in the waiting room, with no board',
    guestBoardVisible === false,
    'the waiting room is shown and the board toolbar is absent',
  )

  // ------------------------------------------------------------------- host
  await host.navigate(`${stack.webUrl}/classroom/${roomCode}`)
  await host.evaluate(PAGE_HELPERS)
  await host.waitFor(BOARD_READY, { label: 'the host board again' })
  // M8.Q6 canvas-first: People starts closed on every width, so open it before
  // waiting for roster content (the helper is a no-op when already open).
  // The roster heading is CSS-uppercased, so innerText reports "WAITING ROOM".
  await host.waitFor(`window.__openPeoplePanel()`, {
    label: 'the People panel toggle',
  })
  await host.waitFor(`window.__text().toUpperCase().includes('WAITING ROOM')`, {
    label: 'the waiting room section of the roster',
  })
  report.check(
    'the host sees the access request',
    await host.evaluate(`window.__text().includes(${JSON.stringify(GUEST.name)})`),
    `${GUEST.name} is listed as waiting`,
  )

  // The admit control names the person it admits ("Admit Gus Guest"), so this
  // cannot accidentally hit a different row or the "Admit All" button.
  await host.evaluate(`window.__clickText(${JSON.stringify(`Admit ${GUEST.name}`)})`)
  await host.waitFor(
    `(() => {
      const text = window.__text().toUpperCase()
      return text.includes('PARTICIPANTS (') && text.includes(${JSON.stringify(GUEST.name.toUpperCase())})
    })()`,
    { label: 'the admitted participant in the roster' },
  )
  report.check(
    'only the host can admit, and the roster reflects it',
    true,
    `${GUEST.name} moved out of the waiting room`,
  )

  // The participant's board unlocks on its own, driven by the server event.
  await guest.waitFor(BOARD_READY, { label: 'the participant board after admission' })
  report.check(
    'admission opens the board for the participant',
    true,
    'the board appeared without a reload',
  )

  const guestBadgeAfterAdmit = await guest.evaluate(
    `(document.querySelector('.access-badge') || {}).textContent || ''`,
  )
  report.check(
    'admission allows navigation but not writing or highlighting',
    guestBadgeAfterAdmit.includes('View only') && await guest.evaluate(
      `Boolean(document.querySelector('.math-toolbar button[aria-label="Navigate"]')) &&
       !document.querySelector('.math-toolbar button[aria-label="Highlighter"], .math-toolbar button[aria-label="Laser pointer"]')`,
    ),
    `participant badge reads "${guestBadgeAfterAdmit.trim()}"`,
  )

  // Grant writing from the row menu.
  await host.waitFor('document.querySelector(\'button[aria-label^="Actions for"]\') !== null', {
    label: 'the participant row menu button',
  })
  await host.evaluate(`document.querySelector('button[aria-label^="Actions for"]').click()`)
  await host.waitFor(`window.__text().includes('Writing permission')`, {
    label: 'the permission menu',
  })
  const writeBefore = await host.evaluate(
    `document.querySelector('.row-menu-panel button[aria-pressed]').getAttribute('aria-pressed')`,
  )
  // Choosing an item closes the menu, so the outcome is read from the roster and
  // from the participant's own view rather than from the panel it just closed.
  await host.evaluate(`window.__clickTextContaining('Writing permission')`)
  await host.waitFor(`window.__text().toUpperCase().includes('WRITE: ALLOWED')`, {
    label: 'the roster to report writing allowed',
  })
  report.check(
    'the host can grant writing permission',
    writeBefore === 'false',
    'the menu reported Off before the grant; the roster now reports Write: Allowed',
  )

  await guest.waitFor(
    `((document.querySelector('.access-badge') || {}).textContent || '').includes('Can edit')`,
    { label: 'the participant to receive the edit grant' },
  )
  report.check(
    'the participant receives the grant live',
    true,
    'their badge switched to "Can edit" without a reload',
  )

  // A participant must not see the host's controls.
  const guestHasHostControls = await guest.evaluate(
    `Array.from(document.querySelectorAll('button')).some((button) =>
       (button.textContent || '').trim().startsWith('Admit '),
     )`,
  )
  report.check(
    'the participant is not offered host controls',
    guestHasHostControls === false,
    'no Admit control exists in their UI',
  )

  await host.close()
  await guest.close()
}
