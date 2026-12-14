#!/usr/bin/env node
/**
 * Reproducible browser verification.
 *
 *   node e2e/run.mjs
 *
 * It starts its own backend (throwaway SQLite database), its own Vite dev
 * server, and its own headless Chrome profile; creates its own accounts and
 * room; runs the scenario suites; then tears everything down. Nothing from a
 * previous run is reused, and no temporary file is left behind.
 *
 * Both accounts are created by public registration. That is the point: there is
 * no teacher account to provision, because any account may host a room.
 *
 * Requirements: Node 22+, a Chrome/Chromium binary (or CHROME_PATH), and the
 * backend virtualenv at backend/.venv (see e2e/README.md).
 */

import { Stack, apiRequest } from './lib/stack.mjs'
import { runAnnotationSuite } from './annotations.spec.mjs'
import { runContrastSuite } from './contrast.spec.mjs'
import { runSceneAnnotationSuite } from './scene-annotations.spec.mjs'
import { runGraph3DSuite } from './graph3d.spec.mjs'
import { runGraphSuite } from './graph.spec.mjs'
import { runHostingSuite } from './hosting.spec.mjs'
import { runPdfFidelitySuite } from './pdf-fidelity.spec.mjs'
import { runProductPagesSuite } from './product-pages.spec.mjs'
import { runPolicySuite } from './policy.spec.mjs'
import { runResponsiveSuite } from './responsive.spec.mjs'
import { runSyncRecoverySuite } from './sync-recovery.spec.mjs'
import { runNavigationSuite } from './navigation-2d3d.spec.mjs'
import { runGraphEditorSuite } from './graph-editor.spec.mjs'

const results = []

const report = {
  check(name, ok, detail = '') {
    results.push({ name, ok: Boolean(ok), detail })
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  },
}

function summarise() {
  const passed = results.filter((item) => item.ok).length
  console.log('')
  console.log(`Browser suite: ${passed}/${results.length} checks passed`)
  const failed = results.filter((item) => !item.ok)
  if (failed.length > 0) {
    console.log('')
    console.log('Failed checks:')
    for (const item of failed) console.log(`  - ${item.name} — ${item.detail}`)
  }
  return failed.length === 0
}

async function main() {
  const stack = new Stack()
  let ok = false

  // A hard ceiling, not a spec: the suite is expected to finish in a few
  // minutes, and the ceiling exists only to stop a hung runner from sitting
  // forever. It was once eight minutes; the sync-recovery scenarios deliberately
  // desynchronise two browsers and wait for recovery (real elapsed time rather
  // than slack), and on this external-disk checkout dev-server module compiles
  // are roughly an order of magnitude slower than on an internal disk (M8.U6
  // measured a 5.7 s classroom navigation). Twenty minutes still fails long
  // before a hung runner would, and the CI job's own limit is 15 minutes.
  //
  // M8.P5.2 adds a one-off override for a machine slower than CI: the default is
  // unchanged, and raising it only delays the "hung runner" verdict — it never
  // skips a check.
  const budgetMinutes = Number(process.env.M8_E2E_BUDGET_MIN ?? 20)
  const watchdog = setTimeout(() => {
    console.error('')
    console.error('Suite exceeded its time budget; dumping what each process said.')
    for (const entry of stack.children ?? []) {
      console.error(`--- ${entry.name} ---`)
      console.error((entry.child.tail?.() ?? '').slice(-3000))
    }
    process.exit(1)
  }, (Number.isFinite(budgetMinutes) && budgetMinutes > 0 ? budgetMinutes : 20) * 60 * 1000)
  watchdog.unref?.()

  try {
    console.log('Starting backend, frontend and browser…')
    // Dev is the default because it catches Vite-time errors. `M8_E2E_FRONTEND=preview`
    // runs the same checks against the built bundle, which is what a user loads and
    // which removes the on-demand compile cost that dominates a slow disk.
    await stack.start({ frontendMode: process.env.M8_E2E_FRONTEND === 'preview' ? 'preview' : 'dev' })
    console.log(`  backend  ${stack.apiUrl}`)
    console.log(`  frontend ${stack.webUrl}`)

    // Both accounts come from the public registration endpoint. No CLI, no
    // pre-seeded teacher: creating a room is what makes an account a host.
    const hostAuth = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
      body: { name: 'A. Host', email: 'host@example.com', password: 'Passw0rd!23' },
    })
    const participantAuth = await apiRequest(stack.apiUrl, 'POST', '/auth/register', {
      body: {
        name: 'P. Participant',
        email: 'participant@example.com',
        password: 'Passw0rd!23',
      },
    })

    const room = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token: hostAuth.access_token,
      body: { name: 'Graph acceptance', subject: 'Mathematics' },
    })
    // Joining needs an invitation token, not the room code: the code is only a
    // label. The host issues one, the participant redeems it, and the host then
    // admits them — the same two-step admission a real room goes through.
    const invitation = await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${room.id}/invitations`,
      { token: hostAuth.access_token, body: {} },
    )
    await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
      token: participantAuth.access_token,
      body: { token: invitation.token },
    })
    await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${room.id}/members/${participantAuth.user.id}/admit`,
      { token: hostAuth.access_token, body: {} },
    )

    // An invitation to the *unrestricted* room above, so the policy suite can
    // prove the domain rule belongs to one room and does not follow the account.
    const openInvitation = await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${room.id}/invitations`,
      { token: hostAuth.access_token, body: {} },
    )
    const openRoomInviteUrl = `${stack.webUrl}/join/${openInvitation.token}`

    await stack.launchBrowser()
    await runProductPagesSuite({ stack, report })
    await runGraphSuite({
      stack,
      report,
      teacherToken: hostAuth.access_token,
      studentToken: participantAuth.access_token,
      room,
    })

    // 3D runs against its own room: the suite creates and deletes cards, and the
    // graph checks above count cards on the board they share.
    const sceneRoom = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token: hostAuth.access_token,
      body: { name: '3D scenes' },
    })
    // The participant joins the 3D room too: the 3D checks are the only ones that
    // exercise a second browser looking at the same *scene*, which is the whole
    // point of the batch.
    const sceneInvitation = await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${sceneRoom.id}/invitations`,
      { token: hostAuth.access_token, body: {} },
    )
    await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
      token: participantAuth.access_token,
      body: { token: sceneInvitation.token },
    })
    await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${sceneRoom.id}/members/${participantAuth.user.id}/admit`,
      { token: hostAuth.access_token, body: {} },
    )
    await runGraph3DSuite({
      stack,
      report,
      teacherToken: hostAuth.access_token,
      studentToken: participantAuth.access_token,
      room: sceneRoom,
    })

    await runSceneAnnotationSuite({
      stack, report, teacherToken: hostAuth.access_token,
      studentToken: participantAuth.access_token, studentId: participantAuth.user.id,
    })

    // A second room for the annotation scenarios, created after the graph suite
    // has finished. The annotation checks measure axis ranges and path geometry,
    // so they need a board with exactly one graph on it — sharing a room would
    // make a failure ambiguous.
    const annotationRoom = await apiRequest(stack.apiUrl, 'POST', '/rooms', {
      token: hostAuth.access_token,
      body: { name: 'Annotation acceptance', subject: 'Mathematics' },
    })
    const annotationInvitation = await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${annotationRoom.id}/invitations`,
      { token: hostAuth.access_token, body: {} },
    )
    await apiRequest(stack.apiUrl, 'POST', '/rooms/join', {
      token: participantAuth.access_token,
      body: { token: annotationInvitation.token },
    })
    await apiRequest(
      stack.apiUrl,
      'POST',
      `/rooms/${annotationRoom.id}/members/${participantAuth.user.id}/admit`,
      { token: hostAuth.access_token, body: {} },
    )
    await runAnnotationSuite({
      stack,
      report,
      teacherToken: hostAuth.access_token,
      participantToken: participantAuth.access_token,
      room: annotationRoom,
    })

    await runHostingSuite({ stack, report })
    await runPolicySuite({ stack, report, openRoomInviteUrl })
    await runPdfFidelitySuite({ stack, report })
    await runContrastSuite({ stack, report, token: hostAuth.access_token })
    // Its own rooms and accounts: the sync scenarios deliberately desynchronise
    // two tabs, which would disturb a suite sharing their board.
    await runSyncRecoverySuite({ stack, report })
    await runNavigationSuite({ stack, report })
    await runGraphEditorSuite({ stack, report })
    // Last: it changes the viewport and navigates away from the board, which
    // would disturb a suite that expects the desktop layout it started with.
    await runResponsiveSuite({
      stack,
      report,
      room,
      token: hostAuth.access_token,
    })
    ok = summarise()
  } catch (error) {
    console.error('')
    console.error(`Suite aborted: ${error.message}`)
    for (const entry of stack.children ?? []) {
      console.error(`--- ${entry.name} ---`)
      console.error((entry.child.tail?.() ?? '').slice(-2000))
    }
    ok = false
  } finally {
    clearTimeout(watchdog)
    await stack.stop()
  }

  // Exit explicitly rather than waiting for the event loop to drain: a stray
  // handle from a child process must not turn a finished suite into a hang.
  console.log('')
  console.log(ok ? 'Browser suite finished.' : 'Browser suite finished with failures.')
  process.exit(ok ? 0 : 1)
}

await main()
