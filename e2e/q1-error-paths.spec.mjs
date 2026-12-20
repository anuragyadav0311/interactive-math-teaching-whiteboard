/**
 * M8.Q1 follow-up: the error branches the Q1 closure could not cover.
 *
 * Q1-F03 said a failed room-list fetch must not replace the loaded rooms with
 * an empty list; the closure report noted the join page's retryable-network
 * kind was likewise only covered for the invitation itself, not for a failing
 * connection. A unit test would need a DOM this repository does not have
 * installed, so these checks run the real pages on the same disposable stack
 * as every other spec here: its own throwaway database, backend, frontend and
 * browser, with a host account that exists only for this run.
 *
 * A fetch wrapper installed before the page scripts run makes selected API
 * calls fail the way a dead network does - the call rejects with a TypeError,
 * which `api.ts` maps to the retryable network error kind. No server code is
 * harmed; the flags live in sessionStorage so a reload carries them.
 */

import { randomBytes } from 'node:crypto'
import { PageSession } from './lib/cdp.mjs'
import { AUTHENTICATED_HEADER, PAGE_HELPERS, openRoomAction } from './lib/pageHelpers.mjs'
import { apiRequest } from './lib/stack.mjs'

const HOST = {
  name: 'Qiu Q1',
  email: 'q1-error-paths@example.com',
  password: 'Passw0rd!23',
}
const ROOM_NAME = 'Q1 error paths room'
const BAD_TOKEN = `q1dead${randomBytes(6).toString('hex')}`

/**
 * Fails matching API calls until the flag is cleared. Kept as a literal so
 * `Page.addScriptToEvaluateOnNewDocument` can install it before the app boots.
 */
const FAIL_HOOK = `
(() => {
  const originalFetch = window.fetch.bind(window)
  window.__failedRequests = { rooms: 0, join: 0 }
  window.fetch = async (...args) => {
    try {
      const input = args[0]
      const init = args[1] || {}
      const url = new URL(typeof input === 'string' ? input : input.url, window.location.origin)
      const method = (init.method || (input && input.method) || 'GET').toUpperCase()
      const fail = (name) => {
        window.__failedRequests[name] += 1
        throw new TypeError('Simulated network failure (M8.Q1 follow-up)')
      }
      if (
        sessionStorage.getItem('__q1_fail_rooms') === '1' &&
        method === 'GET' &&
        (url.pathname === '/rooms' || url.pathname.startsWith('/rooms/'))
      ) fail('rooms')
      if (sessionStorage.getItem('__q1_fail_join') === '1' && method === 'POST' && url.pathname === '/rooms/join') fail('join')
    } catch (error) {
      if (error instanceof TypeError && String(error.message).includes('Simulated network failure')) throw error
      // Anything else (a request object we cannot parse) goes through as-is.
    }
    return originalFetch(...args)
  }
})()
`

/** Every visible control and the document itself must stay inside the viewport. */
async function fitsViewport(page) {
  return page.evaluate(`(() => {
    const viewport = document.documentElement.clientWidth
    const renderedWidth = document.documentElement.scrollWidth
    const bounds = [...document.querySelectorAll(
      'header :is(a,button), main :is(a,button,input,select,textarea), dialog[open] :is(button,textarea,input)',
    )].map((node) => node.getBoundingClientRect()).filter((rect) => rect.width && rect.height)
    return renderedWidth <= viewport && bounds.every((rect) => rect.left >= -1 && rect.right <= viewport + 1)
  })()`)
}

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

async function openInviteDialog(page) {
  await openRoomAction(page, 'Share invitation')
  await page.waitFor(
    `(() => {
      const status = document.querySelector('.invite-dialog[open] .invite-status strong')?.textContent
      return Boolean(status) && status !== 'Checking link…'
    })()`,
    { label: 'the invitation status to load' },
  )
  if (await page.evaluate(`window.__text().includes('No link yet')`)) {
    await page.evaluate(`window.__clickText('Create link')`)
    await page.waitFor(
      `(() => {
        const input = document.querySelector('.invite-dialog[open] textarea.field-input')
        return Boolean(input && input.value.startsWith('http'))
      })()`,
      { label: 'the share dialog to issue an invite link' },
    )
  }
}

export async function runQ1ErrorPathsSuite({ stack, report }) {
  const host = await PageSession.create(stack.browser)
  try {
    await host.setViewport(1280, 900)
    await host.send('Page.addScriptToEvaluateOnNewDocument', { source: FAIL_HOOK })

    // The disposable host account, registered through the real form.
    await registerInBrowser(host, HOST, stack.webUrl)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(AUTHENTICATED_HEADER, { label: 'the host session to rehydrate' })
    report.check('the disposable host account registers and reaches the dashboard', true, HOST.email)

    // One real room, created through the real form, so the list has something
    // a temporary failure could have destroyed.
    await host.navigate(`${stack.webUrl}/create`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector("#room-title") !== null', { label: 'the create-room form' })
    await host.evaluate(`window.__setValue('#room-title', ${JSON.stringify(ROOM_NAME)})`)
    await host.evaluate(`window.__clickText('Create & Enter Room')`)
    await host.waitFor('window.location.pathname.startsWith("/classroom/")', {
      label: 'the classroom after creating a room',
    })
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(`window.__text().includes(${JSON.stringify(ROOM_NAME)})`, {
      label: 'the room on the dashboard',
    })
    report.check('the host has one loaded room on the dashboard before the failure', true, ROOM_NAME)

    // --- Q1-F03: a temporary room-list failure must not read as an empty list.
    await host.evaluate(`sessionStorage.setItem('__q1_fail_rooms', '1')`)
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(`window.__text().includes('Could not load your rooms.')`, {
      label: 'the retryable rooms error state',
    })
    const emptyListClaimed = await host.evaluate(`window.__text().includes('No rooms yet')`)
    const failedRooms = await host.evaluate('window.__failedRequests.rooms')
    report.check(
      'a temporary room-list failure shows a retryable error state, not an empty list (Q1-F03)',
      !emptyListClaimed && failedRooms >= 1,
      emptyListClaimed
        ? 'the dashboard claimed "No rooms yet" during the outage'
        : `${failedRooms} room-list request(s) failed and the dashboard offered Retry`,
    )
    report.check('the room-list error state fits the viewport at 1280px', await fitsViewport(host))

    await host.evaluate(`sessionStorage.removeItem('__q1_fail_rooms')`)
    await host.evaluate(`window.__clickText('Retry')`)
    await host.waitFor(`window.__text().includes(${JSON.stringify(ROOM_NAME)})`, {
      label: 'the rooms list after a successful retry',
    })
    report.check('retrying after the temporary failure restores the previously loaded room', true, ROOM_NAME)
    report.check('the dashboard room list fits the viewport at 1280px', await fitsViewport(host))
    await openInviteDialog(host)
    report.check('the host invitation dialog fits the viewport at 1280px', await fitsViewport(host))
    await host.evaluate(`window.__clickText('Done')`)
    await host.waitFor(`document.querySelector('.invite-dialog[open]') === null`, {
      label: 'the share dialog to close at 1280px',
    })

    // Q1-F03's actual branch: a restore with a previously cached room list. Seed
    // the exact store snapshot the app itself writes while signed out, then fail
    // the restore fetch. The retained cached room must stay in provider state,
    // visible when opening the room in the SPA without a reload; the old
    // catch-to-empty behavior showed "Could not load this room" instead.
    const hostToken = await host.evaluate(
      `window.localStorage.getItem('math-classroom-auth-token-v1')`,
    )
    const me = await apiRequest(stack.apiUrl, 'GET', '/auth/me', { token: hostToken })
    const backendRooms = await apiRequest(stack.apiUrl, 'GET', '/rooms', { token: hostToken })
    const cachedRoom = backendRooms[0]
    const cachedState = {
      currentUser: { id: me.id, name: me.name, email: me.email },
      rooms: [{
        id: cachedRoom.id,
        roomCode: cachedRoom.room_code,
        name: cachedRoom.name,
        subject: cachedRoom.subject,
        ownerId: cachedRoom.owner_id,
        ownerName: cachedRoom.owner_name,
        active: cachedRoom.active,
        createdAt: cachedRoom.created_at,
        joinDomainPolicy: cachedRoom.join_domain_policy,
        allowedDomains: cachedRoom.allowed_domains,
        members: cachedRoom.members.map((member) => ({
          id: member.id,
          roomId: member.room_id,
          userId: member.user_id,
          name: member.name,
          isHost: member.is_host,
          admissionStatus: member.admission_status,
          status: 'away',
          joinedAt: member.joined_at,
          permissions: {
            canView: member.can_view,
            canHighlight: member.can_highlight,
            canWrite: member.can_write,
          },
        })),
      }],
    }
    await host.evaluate(
      `window.localStorage.setItem('math-classroom-ui-state-v1', ${JSON.stringify(JSON.stringify(cachedState))})`,
    )
    await host.evaluate(`sessionStorage.setItem('__q1_fail_rooms', '1')`)
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(`window.__text().includes('Could not load your rooms.')`, {
      label: 'the restore failure on the dashboard',
    })
    const retainedInList = await host.evaluate(`[...document.querySelectorAll('.product-list-row')]
      .some(row => row.textContent.includes(${JSON.stringify(ROOM_NAME)}) &&
        [...row.querySelectorAll('a')].some(link => link.textContent.trim() === 'Open room'))`)
    report.check(
      'a returning host can still see and open their loaded room while list refresh fails',
      retainedInList && await host.evaluate(`window.__text().includes('Showing the last loaded rooms.')`),
    )
    await host.evaluate(
      `window.history.pushState(null, '', ${JSON.stringify(`/classroom/${cachedRoom.room_code}`)}); window.dispatchEvent(new PopStateEvent('popstate'))`,
    )
    await host.waitFor(
      `window.__text().includes(${JSON.stringify(ROOM_NAME)}) && !window.__text().includes('Could not load this room')`,
      { label: 'the retained cached room in the SPA after a failed restore fetch' },
    )
    report.check(
      'a temporary room-list failure during restore retains the previously loaded cached room (Q1-F03)',
      true,
      `cached room ${cachedRoom.room_code} stayed visible without a reload`,
    )
    await host.evaluate(`sessionStorage.removeItem('__q1_fail_rooms')`)

    // --- Retryable network failure vs invalid invitation on the join page.
    await host.navigate(`${stack.webUrl}/join/${BAD_TOKEN}`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector("#join-room-code") !== null', {
      label: 'the join form behind the invitation path',
    })
    await host.evaluate(`window.__setValue('#join-room-code', ${JSON.stringify(BAD_TOKEN)})`)
    await host.evaluate(`sessionStorage.setItem('__q1_fail_join', '1')`)
    await host.evaluate(`window.__clickText('Join Room')`)
    await host.waitFor(
      `document.querySelector('main .error-banner')?.getAttribute('data-error-kind') === 'network'`,
      { label: 'the retryable network banner' },
    )
    const networkText = await host.evaluate(`document.querySelector('main .error-banner').textContent`)
    report.check(
      'a failing connection on join is reported as retryable, not as a dead invitation',
      networkText.includes('Could not reach the classroom server'),
      `banner: "${networkText.trim()}"`,
    )
    report.check('the retryable network banner fits the viewport at 1280px', await fitsViewport(host))

    await host.evaluate(`sessionStorage.removeItem('__q1_fail_join')`)
    await host.evaluate(`window.__setValue('#join-room-code', ${JSON.stringify(BAD_TOKEN)})`)
    await host.evaluate(`window.__clickText('Join Room')`)
    await host.waitFor(
      `document.querySelector('main .error-banner')?.getAttribute('data-error-kind') === 'invitation'`,
      { label: 'the invalid-invitation banner' },
    )
    const invitationText = await host.evaluate(`document.querySelector('main .error-banner').textContent`)
    report.check(
      'the same token is then rejected as an invalid invitation, with its own kind',
      invitationText.includes('invalid or has expired') && invitationText.trim() !== networkText.trim(),
      `banner: "${invitationText.trim()}"`,
    )

    // --- Phone layout: the affected host and invitation paths at 390px.
    await host.setViewport(390, 900)
    await host.navigate(`${stack.webUrl}/dashboard`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor(`window.__text().includes(${JSON.stringify(ROOM_NAME)})`, {
      label: 'the rooms list at 390px',
    })
    report.check('the dashboard room list fits the viewport at 390px', await fitsViewport(host))

    await openInviteDialog(host)
    report.check('the host invitation dialog fits the viewport at 390px', await fitsViewport(host))
    await host.evaluate(`window.__clickText('Done')`)
    await host.waitFor(`document.querySelector('.invite-dialog[open]') === null`, {
      label: 'the share dialog to close',
    })

    await host.navigate(`${stack.webUrl}/join/${BAD_TOKEN}`)
    await host.evaluate(PAGE_HELPERS)
    await host.waitFor('document.querySelector("#join-room-code") !== null', {
      label: 'the join form at 390px',
    })
    await host.evaluate(`window.__setValue('#join-room-code', ${JSON.stringify(BAD_TOKEN)})`)
    await host.evaluate(`window.__clickText('Join Room')`)
    await host.waitFor(
      `document.querySelector('main .error-banner')?.getAttribute('data-error-kind') === 'invitation'`,
      { label: 'the invalid-invitation banner at 390px' },
    )
    report.check('the invalid-invitation banner fits the viewport at 390px', await fitsViewport(host))
    await host.evaluate(`sessionStorage.setItem('__q1_fail_join', '1')`)
    await host.evaluate(`window.__clickText('Join Room')`)
    await host.waitFor(
      `document.querySelector('main .error-banner')?.getAttribute('data-error-kind') === 'network'`,
      { label: 'the retryable network banner at 390px' },
    )
    report.check('the retryable network banner fits the viewport at 390px', await fitsViewport(host))
  } finally {
    await host.evaluate(`sessionStorage.removeItem('__q1_fail_rooms')`).catch(() => {})
    await host.evaluate(`sessionStorage.removeItem('__q1_fail_join')`).catch(() => {})
    await host.setViewport(1280, 900).catch(() => {})
  }
}
