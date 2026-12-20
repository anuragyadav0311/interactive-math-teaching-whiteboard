/**
 * M8.Q7: one central auth journey, owner room management and honest deletion.
 *
 * Runs on the same disposable stack as every other spec: its own database,
 * backend, frontend and browser, with accounts registered through the real
 * forms and rooms created through the real create-room form.
 */
import { PageSession } from './lib/cdp.mjs'
import { AUTHENTICATED_HEADER, PAGE_HELPERS, openRoomAction } from './lib/pageHelpers.mjs'

const HOST = { name: 'Q7 Host', email: 'q7-host@example.com', password: 'Passw0rd!23' }
const GUEST = { name: 'Q7 Guest', email: 'q7-guest@example.com', password: 'Passw0rd!23' }

async function registerForm(page, account, webUrl, { fromLogin = false } = {}) {
  if (!fromLogin) {
    await page.navigate(`${webUrl}/login`)
    await page.evaluate(PAGE_HELPERS)
  }
  await page.waitFor('document.querySelector("#auth-tab-register") !== null', { label: 'auth form' })
  await page.evaluate(`document.querySelector('#auth-tab-register').click()`)
  await page.waitFor('document.querySelector("#auth-name") !== null', { label: 'register form' })
  await page.evaluate(PAGE_HELPERS)
  await page.evaluate(`window.__setValue('#auth-name', ${JSON.stringify(account.name)})`)
  await page.evaluate(`window.__setValue('#auth-email', ${JSON.stringify(account.email)})`)
  await page.evaluate(`window.__setValue('#auth-password', ${JSON.stringify(account.password)})`)
  await page.evaluate(`window.__clickText('Create Account')`)
}

async function menuLabels(page) {
  return page.evaluate(`[...document.querySelectorAll('.menu-popover [role="menuitem"]')]
    .map((item) => item.getAttribute('aria-label'))`)
}

async function createRoomFromForm(page, name) {
  await page.evaluate(`window.__setValue('#room-title', ${JSON.stringify(name)})`)
  await page.evaluate(`window.__clickText('Create & Enter Room')`)
  await page.waitFor('window.location.pathname.startsWith("/classroom/")', {
    label: `classroom for ${name}`,
  })
}

export async function runQ7RefinementSuite({ stack, report }) {
  const host = await PageSession.create(stack.browser)
  try {
    await host.setViewport(1280, 900)
    await host.evaluate(PAGE_HELPERS)

    // --- 1. Signed-out Home -> Create room lands on the one central auth page.
    await host.navigate(`${stack.webUrl}/`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector(\'.product-hero\') !== null', { label: 'home hero' })
    const createHref = await host.evaluate(
      `document.querySelector('a[href="/login?next=%2Fcreate"]') !== null`,
    )
    report.check('signed-out Home "Create room" points at the central sign-in with continuation',
      createHref)
    await host.evaluate(`document.querySelector('a[href="/login?next=%2Fcreate"]').click()`)
    await host.waitFor('window.location.pathname === "/login"', { label: 'login route' })
    const loginSearch = await host.evaluate('window.location.search')
    report.check('Create room carries ?next=/create into sign-in', loginSearch === '?next=%2Fcreate', loginSearch)
    const loginShape = await host.evaluate(`(() => ({
      forms: document.querySelectorAll('main form').length,
      hero: document.querySelectorAll('.product-hero').length,
      eyebrow: document.querySelector('.eyebrow')?.textContent ?? '',
      heading: document.querySelector('h1')?.textContent ?? '',
    }))()`)
    report.check('the central auth page has one form, no hero and names the create task',
      loginShape.forms === 1 && loginShape.hero === 0 && loginShape.heading === 'Sign in' &&
      loginShape.eyebrow === 'Create a room', JSON.stringify(loginShape))

    // A direct signed-out /create redirects to the same central page.
    await host.navigate(`${stack.webUrl}/create`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('window.location.pathname === "/login"', { label: 'create redirect to login' })
    await host.waitFor('document.querySelector("#auth-email") !== null', { label: 'central sign-in rendered' })
    const redirected = await host.evaluate('window.location.search')
    report.check('a signed-out /create visit redirects to sign-in, not a second login form',
      redirected === '?next=%2Fcreate' &&
      await host.evaluate('document.querySelectorAll("main form").length === 1'),
      redirected)

    // Register from the continuation, then land on the create form.
    await registerForm(host, HOST, stack.webUrl, { fromLogin: true })
    await host.waitFor('window.location.pathname === "/create"', { label: 'create after register' })
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector("#room-title") !== null', { label: 'create form' })
    report.check('registration resumes the create-room workflow', true)
    await host.navigate(`${stack.webUrl}/create`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(AUTHENTICATED_HEADER, { label: 'host session' })
    await host.waitFor('document.querySelector("#room-title") !== null', { label: 'create form after reload' })
    report.check('reloading /create while signed in keeps the create form', true)

    // Browser Back never returns to a credential form: the consumed sign-in
    // entry redirects straight back, and continuing Back reaches Home.
    await host.evaluate('window.history.back()')
    await host.waitFor('["/","/create"].includes(window.location.pathname)', { label: 'back past sign-in' })
    if ((await host.evaluate('window.location.pathname')) === '/create') {
      await host.evaluate('window.history.back()')
      await host.waitFor('window.location.pathname === "/"', { label: 'back to home' })
    }
    report.check('Back from create never shows a credential form again and reaches Home',
      await host.evaluate('document.querySelector("#auth-email") === null'))
    await host.evaluate('window.history.forward()')
    await host.waitFor('window.location.pathname === "/create"', { label: 'forward to create' })
    await host.waitFor('document.querySelector("#room-title") !== null', { label: 'create form after forward' })
    report.check('browser forward returns to the create form', true)

    // Create the room, then Back skips the consumed form (no duplicate creation).
    await host.evaluate(PAGE_HELPERS)
    await createRoomFromForm(host, 'Q7 reflection room')
    await host.evaluate('window.history.back()')
    // The history URL can update before React has mounted the destination.
    await host.waitFor(`(() => {
      const path = window.location.pathname
      if (path === '/create') return Boolean(document.querySelector('form #room-title')?.getClientRects().length)
      return path === '/' && Boolean(document.querySelector('#home-title')?.getClientRects().length)
    })()`, { label: 'Home or Create form rendered after Back' })
    report.check('Back after creating offers no filled form to resubmit',
      await host.evaluate(`(window.location.pathname !== '/create') ||
        document.querySelector('#room-title').value === ''`))

    // --- 2. Owner menu with all applicable actions.
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('window.__text().includes("Q7 reflection room")', { label: 'dashboard room' })
    const hasVisibleOpenRoom = await host.evaluate(`(() => {
      const row = [...document.querySelectorAll('.product-list-row')].find((el) =>
        el.querySelector('h3')?.textContent === 'Q7 reflection room')
      const openLink = row && [...row.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Open room')
      return Boolean(openLink && openLink.getBoundingClientRect().width > 0)
    })()`)
    report.check('an owned active room shows a directly visible Open room action', hasVisibleOpenRoom)
    const hasOwnerMenu = await host.evaluate(
      `document.querySelector('button[aria-label="Room actions for Q7 reflection room"]') !== null`,
    )
    report.check('an owned room exposes the three-dot action menu', hasOwnerMenu)
    await host.evaluate(
      `document.querySelector('button[aria-label="Room actions for Q7 reflection room"]').click()`,
    )
    await host.waitFor(`document.querySelector('.menu-popover [role="menuitem"]') !== null`, { label: 'menu' })
    const actions = await menuLabels(host)
    report.check('the owner menu lists secondary actions: Share, Room access, End session and Delete permanently',
      JSON.stringify(actions) === JSON.stringify(
        ['Share invitation', 'Room access', 'End session', 'Delete permanently']),
      JSON.stringify(actions))
    await host.key('Escape')
    await host.waitFor(`document.querySelector('.menu-popover [role="menuitem"]') === null`, { label: 'menu closed' })

    // Share invitation opens the real dialog.
    await openRoomAction(host, 'Share invitation', { roomName: 'Q7 reflection room' })
    await host.waitFor('document.querySelector("dialog[open]") !== null', { label: 'share dialog' })
    report.check('Share invitation opens the invite dialog',
      await host.evaluate(`document.querySelector('dialog[open] h2')?.textContent !== null &&
        document.querySelector('dialog[open]').textContent.includes('Invite participants')`))
    await host.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Done')?.click()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', { label: 'share dialog closed' })

    // Room access loads from the server.
    await openRoomAction(host, 'Room access', { roomName: 'Q7 reflection room' })
    await host.waitFor('document.querySelector("dialog[open]") !== null', { label: 'access dialog' })
    await host.waitFor(`document.querySelector('dialog[open] input[name="policyChoice"]') !== null`, { label: 'policy loaded' })
    report.check('Room access opens the policy dialog with loaded controls',
      await host.evaluate(`document.querySelector('dialog[open]').querySelectorAll('input, select').length > 0`))
    await host.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Done')?.click()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', { label: 'access dialog closed' })

    // --- 3. Active-room permanent deletion states B-17 and ends safely first.
    await openRoomAction(host, 'Delete permanently', { roomName: 'Q7 reflection room' })
    await host.waitFor('document.querySelector("dialog[open]") !== null', { label: 'delete dialog' })
    const deleteText = await host.evaluate(`document.querySelector('dialog[open]').textContent`)
    report.check('delete dialog states room, saved lesson and stored image files are removed (B-17)',
      deleteText.includes('saved lesson') && deleteText.includes('stored image files') &&
      deleteText.includes('cannot be undone') && deleteText.includes('still open'))
    const deleteDisabled = await host.evaluate(`(() => {
      const button = [...document.querySelectorAll('dialog[open] button')]
        .find((b) => b.textContent.trim() === 'Delete permanently')
      return button ? button.disabled : null
    })()`)
    report.check('Delete permanently stays disabled until the consequence is confirmed',
      deleteDisabled === true, String(deleteDisabled))
    await host.evaluate(`document.querySelector('dialog[open] input[type="checkbox"]').click()`)
    await host.waitFor(`(() => {
      const button = [...document.querySelectorAll('dialog[open] button')]
        .find((b) => b.textContent.trim() === 'Delete permanently')
      return button && !button.disabled
    })()`, { label: 'delete enabled' })
    const prevTheme = await host.evaluate(`document.documentElement.dataset.theme || 'light'`)
    await host.evaluate(`document.documentElement.dataset.theme = 'dark'`)
    const darkDangerColors = await host.evaluate(`(() => {
      const button = [...document.querySelectorAll('dialog[open] button')]
        .find((b) => b.textContent.trim() === 'Delete permanently')
      const style = getComputedStyle(button)
      return { bg: style.backgroundColor, color: style.color }
    })()`)
    await host.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(prevTheme)}`)
    report.check('dark-theme Delete permanently uses a solid destructive background with white text',
      darkDangerColors.bg === 'rgb(185, 28, 28)' && darkDangerColors.color === 'rgb(255, 255, 255)',
      JSON.stringify(darkDangerColors))
    await host.evaluate(`(() => {
      const button = [...document.querySelectorAll('dialog[open] button')]
        .find((b) => b.textContent.trim() === 'Delete permanently')
      button.click()
      button.click()
    })()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', { label: 'delete dialog closed' })
    await host.waitFor(`window.__text().includes('deleted permanently')`, { label: 'delete notice' })
    await host.waitFor(`!document.querySelector('section[aria-label="Recent rooms"]').textContent.includes('Q7 reflection room')`, { label: 'room row gone' })
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('window.__text().includes("Dashboard")', { label: 'dashboard reloaded' })
    await host.waitFor('document.querySelector(\'#room-filter-input\') !== null', { label: 'rooms loaded' })
    report.check('an active room deleted from the dashboard is gone after reload',
      await host.evaluate(`!window.__text().includes('Q7 reflection room')`))

    // --- 4. Signed-out invitation link keeps its context through sign-in.
    await host.navigate(`${stack.webUrl}/create`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector("#room-title") !== null', { label: 'create form' })
    await createRoomFromForm(host, 'Q7 invitation room')
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('window.__text().includes("Q7 invitation room")', { label: 'invitation room row' })
    await openRoomAction(host, 'Share invitation', { roomName: 'Q7 invitation room' })
    await host.waitFor(`[...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent.trim() === 'Create link' && !b.disabled)`, { label: 'create link ready' })
    await host.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Create link')?.click()`)
    await host.waitFor('document.querySelector("dialog[open] textarea") !== null', { label: 'invite link' })
    const inviteUrl = await host.evaluate(`document.querySelector('dialog[open] textarea').value`)
    report.check('the invitation link is an absolute reachable URL', /^https?:\/\//.test(inviteUrl), inviteUrl)
    await host.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Done')?.click()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', { label: 'share closed' })
    const invitePath = new URL(inviteUrl).pathname

    const guest = await PageSession.create(stack.browser)
    try {
      await guest.setViewport(1280, 900)
      await guest.navigate(`${stack.webUrl}${invitePath}`)
      await guest.evaluate(PAGE_HELPERS)
      await guest.waitFor('window.location.pathname === "/login"', { label: 'invitation redirect to login' })
      const guestSearch = await guest.evaluate('window.location.search')
      report.check('a signed-out invitation route redirects to sign-in with the token preserved',
        decodeURIComponent(guestSearch) === `?next=${invitePath}`, decodeURIComponent(guestSearch))
      report.check('the sign-in page names the invitation and shows one form',
        await guest.evaluate(`document.querySelector('.eyebrow')?.textContent === 'Invitation to a classroom' &&
          document.querySelectorAll('main form').length === 1`))
      await registerForm(guest, GUEST, stack.webUrl, { fromLogin: true })
      await guest.waitFor(`window.location.pathname === ${JSON.stringify(invitePath)}`, {
        label: 'invitation after register',
      })
      await guest.evaluate(PAGE_HELPERS)
      await guest.waitFor('document.querySelector("#join-invite") !== null || document.querySelector("input") !== null', {
        label: 'join form',
      })
      const invitePrefilled = await guest.evaluate(`(() => {
        const input = document.querySelector('#join-room-code')
        const token = ${JSON.stringify(invitePath.split('/').filter(Boolean).pop())}
        return Boolean(input && input.value && input.value.includes(token))
      })()`)
      report.check('after registration the invitation context is restored', invitePrefilled)
      await guest.evaluate(`window.__clickText('Join Room')`)
      await guest.waitFor('window.location.pathname.startsWith("/classroom/")', { label: 'guest classroom' })

      // A participant does not get the owner menu.
      await guest.navigate(`${stack.webUrl}/dashboard`)
      await guest.evaluate(PAGE_HELPERS)
      await guest.waitFor('document.querySelector(\'#room-filter-input\') !== null', { label: 'guest dashboard' })
      const guestMenu = await guest.evaluate(
        `document.querySelector('button[aria-label^="Room actions for"]') !== null`,
      )
      report.check('a participant sees no owner room action menu', guestMenu === false)
    } finally {
      await guest.close()
    }

    // --- 4b. Signed-out invite -> sign in with an existing account -> return to the invite.
    const returning = await PageSession.create(stack.browser)
    try {
      await returning.setViewport(1280, 900)
      await returning.navigate(`${stack.webUrl}${invitePath}`)
      await returning.evaluate(PAGE_HELPERS)
      await returning.waitFor('window.location.pathname === "/login"', { label: 'invite redirect to sign-in' })
      await returning.waitFor('document.querySelector("#auth-email") !== null', { label: 'sign-in form' })
      const returningSearch = await returning.evaluate('window.location.search')
      report.check('a signed-out invite names the invitation before sign-in',
        decodeURIComponent(returningSearch) === `?next=${invitePath}`,
        decodeURIComponent(returningSearch))
      await returning.evaluate(PAGE_HELPERS)
      await returning.evaluate(`window.__setValue('#auth-email', ${JSON.stringify(GUEST.email)})`)
      await returning.evaluate(`window.__setValue('#auth-password', ${JSON.stringify(GUEST.password)})`)
      await returning.evaluate(`window.__clickText('Sign In')`)
      await returning.waitFor(`window.location.pathname === ${JSON.stringify(invitePath)}`, {
        label: 'invitation after sign-in',
      })
      await returning.evaluate(PAGE_HELPERS)
      await returning.waitFor('document.querySelector("#join-room-code") !== null || document.querySelector("#join-invite") !== null', {
        label: 'join form after sign-in',
      })
      const returningToken = invitePath.split('/').filter(Boolean).pop()
      const returningPrefilled = await returning.evaluate(`(() => {
        const input = document.querySelector('#join-room-code')
        return Boolean(input && input.value && input.value.includes(${JSON.stringify(returningToken)}))
      })()`)
      report.check('sign-in with an existing account returns to the invite with the token preserved',
        returningPrefilled)
      await returning.evaluate(`window.__clickText('Join Room')`)
      await returning.waitFor('window.location.pathname.startsWith("/classroom/")', {
        label: 'classroom after signing in to the invite',
      })
      report.check('joining from the returned invite enters the classroom lobby', true)
    } finally {
      await returning.close()
    }

    // --- 5. Ended rooms keep the board and only offer Delete permanently.
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('window.__text().includes("Q7 invitation room")', { label: 'invitation row' })
    await openRoomAction(host, 'End session', { roomName: 'Q7 invitation room' })
    await host.waitFor('document.querySelector("dialog[open]") !== null', { label: 'end dialog' })
    report.check('End session explains the saved board is kept',
      await host.evaluate(`document.querySelector('dialog[open]').textContent.includes('saved board stays')`))
    await host.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'End session').click()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', { label: 'end dialog closed' })
    await host.waitFor(`window.__text().includes('Session ended')`, { label: 'ended notice' })
    await host.waitFor(`window.__text().includes('Ended')`, { label: 'ended status' })
    await openRoomAction(host, 'Delete permanently', { roomName: 'Q7 invitation room' })
    await host.waitFor('document.querySelector("dialog[open]") !== null', { label: 'delete dialog ended' })
    await host.evaluate(`document.querySelector('dialog[open] input[type="checkbox"]').click()`)
    await host.waitFor(`(() => {
      const button = [...document.querySelectorAll('dialog[open] button')]
        .find((b) => b.textContent.trim() === 'Delete permanently')
      return button && !button.disabled
    })()`, { label: 'delete enabled' })
    const endedPrevTheme = await host.evaluate(`document.documentElement.dataset.theme || 'light'`)
    await host.evaluate(`document.documentElement.dataset.theme = 'dark'`)
    const endedDarkDangerColors = await host.evaluate(`(() => {
      const button = [...document.querySelectorAll('dialog[open] button')]
        .find((b) => b.textContent.trim() === 'Delete permanently')
      const style = getComputedStyle(button)
      return { bg: style.backgroundColor, color: style.color }
    })()`)
    await host.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(endedPrevTheme)}`)
    report.check('dark-theme ended-room Delete permanently uses a solid destructive background with white text',
      endedDarkDangerColors.bg === 'rgb(185, 28, 28)' && endedDarkDangerColors.color === 'rgb(255, 255, 255)',
      JSON.stringify(endedDarkDangerColors))
    await host.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Delete permanently').click()`)
    await host.waitFor('document.querySelector("dialog[open]") === null', { label: 'delete closed' })
    await host.waitFor(`!document.querySelector('section[aria-label="Recent rooms"]').textContent.includes('Q7 invitation room')`, { label: 'invitation row gone' })
    report.check('an ended room deletes permanently and leaves the dashboard empty',
      await host.evaluate(`window.__text().includes('No rooms yet')`))
  } finally {
    await host.close()
  }
}
