/**
 * Layout at representative widths: phone, tablet, desktop.
 *
 * The whiteboard is a spatial editor, so "responsive" cannot mean the same
 * toolbar arrangement on a phone as on a laptop. What it must mean is that
 * nothing is pushed off the edge: no horizontal scrolling, and no control whose
 * box sits outside the viewport where it cannot be tapped.
 *
 * These checks are deliberately geometric rather than visual. They do not claim
 * the mobile layout is *good* — only that a control is reachable, which is the
 * part that can be asserted without a human looking at it.
 */

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
]

const METRICS = `(() => {
  const doc = document.documentElement
  const offscreen = []
  for (const node of document.querySelectorAll('button, [role="toolbar"], .toolbar, canvas')) {
    const box = node.getBoundingClientRect()
    if (!box.width || !box.height) continue
    if (box.right > doc.clientWidth + 1 || box.left < -1) {
      offscreen.push((node.className || node.tagName).toString().slice(0, 48))
    }
  }
  return {
    overflow: doc.scrollWidth > doc.clientWidth + 1,
    scrollWidth: doc.scrollWidth,
    clientWidth: doc.clientWidth,
    offscreen: offscreen.slice(0, 6),
  }
})()`

export async function runResponsiveSuite({ stack, report, room, token, accountName }) {
  const { PageSession } = await import('./lib/cdp.mjs')
  const page = await PageSession.create(stack.browser)

  try {
    await page.navigate(`${stack.webUrl}/`)
    // The key the application actually reads (services/api.ts). Seeding a
    // different key leaves the suite signed out, and then "the dashboard"
    // measured here is the public landing page: no room list, no email banner,
    // no saved lessons - none of the dense layout the check claims to cover.
    await page.evaluate(
      `localStorage.setItem('math-classroom-auth-token-v1', ${JSON.stringify(token)})`,
    )

    for (const viewport of VIEWPORTS) {
      await page.setViewport(viewport.width, viewport.height)

      await page.navigate(`${stack.webUrl}/dashboard`)
      await page.waitFor('document.querySelector(".dashboard-header-row") !== null', {
        label: `the dashboard at ${viewport.name} width`,
      })
      // A session that did not rehydrate would render the signed-out landing
      // page, whose geometry says nothing about the dashboard. The header
      // paints before /me answers, so wait for the account name rather than
      // reading "Guest" from the first frame.
      let signedIn = ''
      for (let attempt = 0; attempt < 50; attempt += 1) {
        signedIn = await page.evaluate(
          `((document.querySelector('.user-name') || {}).textContent || '').trim()`,
        )
        if (accountName ? signedIn === accountName : signedIn.length > 0) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      report.check(
        `the dashboard is signed in at ${viewport.name} width`,
        accountName ? signedIn === accountName : signedIn.length > 0,
        `header shows "${signedIn}"`,
      )
      const dashboard = await page.evaluate(METRICS)
      report.check(
        `the dashboard fits a ${viewport.name} viewport`,
        dashboard.overflow === false,
        `${dashboard.scrollWidth}px content in ${dashboard.clientWidth}px`,
      )

      await page.navigate(`${stack.webUrl}/classroom/${room.room_code}`)
      await page.waitFor('document.querySelector("canvas") !== null', {
        label: `the classroom at ${viewport.name} width`,
      })
      const classroom = await page.evaluate(METRICS)
      report.check(
        `the classroom fits a ${viewport.name} viewport`,
        classroom.overflow === false,
        `${classroom.scrollWidth}px content in ${classroom.clientWidth}px`,
      )
      report.check(
        `no classroom control sits outside a ${viewport.name} viewport`,
        classroom.offscreen.length === 0,
        classroom.offscreen.length ? classroom.offscreen.join(', ') : 'every control is inside',
      )
      // U-01: below the docked breakpoint the roster is an overlay, so opening
      // it on entry would hide the board the classroom just loaded. Measured as
      // rectangles, not z-order: whatever sits on top at the board's centre, an
      // overlaying roster would intersect the board's own box.
      const layout = await page.evaluate(`(() => {
        const panel = document.querySelector('.classroom-sidebar')
        const board = document.querySelector('.excalidraw') || document.querySelector('main')
        if (!board) return { board: null, roster: null }
        const b = board.getBoundingClientRect()
        return {
          board: { left: b.left, right: b.right, top: b.top, bottom: b.bottom },
          roster: panel ? (() => { const r = panel.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } })() : null,
        }
      })()`)
      const overlap = layout.board && layout.roster
        ? layout.roster.left < layout.board.right - 8 && layout.roster.right > layout.board.left + 8
          && layout.roster.top < layout.board.bottom - 8 && layout.roster.bottom > layout.board.top + 8
        : false
      report.check(
        `the roster does not cover the board on entry at ${viewport.name} width`,
        Boolean(layout.board) && (layout.roster === null || viewport.width >= 901 ? !overlap : !overlap && layout.roster === null),
        layout.roster === null
          ? 'roster closed on entry'
          : overlap ? 'roster overlays the board' : 'roster docked beside the board',
      )
      // Prove the closed state is a choice, not an absence: with the roster
      // docked at this width, shrinking the window below the breakpoint must
      // close it rather than leave the overlay over the board.
      if (viewport.name === 'desktop' && layout.roster !== null) {
        await page.setViewport(390, 844)
        const closed = await page.waitFor('document.querySelector(".classroom-sidebar") === null', { label: 'the roster closes when the window shrinks', timeout: 5000 }).then(() => true, () => false)
        await page.setViewport(viewport.width, viewport.height)
        report.check(
          'shrinking below the docked breakpoint closes the roster',
          closed,
          `docked at ${viewport.width}, closed at 390: ${closed}`,
        )
      }
    }
  } finally {
    await page.close()
  }
}
