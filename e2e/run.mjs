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
import { runQ1ErrorPathsSuite } from './q1-error-paths.spec.mjs'
import { runQ2BoardSyncSuite, runM8S1TransformsSuite } from './q2-board-sync.spec.mjs'
import { runQ7RefinementSuite } from './q7-product-refinement.spec.mjs'
import { runQ3DurabilitySuite } from './q3-durability.spec.mjs'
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

// A focused run for one suite on the same disposable stack, without re-running
// the whole browser matrix (M8.Q1 follow-up). Unset, every suite runs.
const onlySuite = process.env.M8_E2E_ONLY?.trim()
const run = (name, suite) => (!onlySuite || onlySuite === name ? suite() : Promise.resolve())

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
  let exiting = false
  const interrupt = async (message, exitCode) => {
    if (exiting) return
    exiting = true
    console.error(message)
    try { await stack.stop() } finally { process.exit(exitCode) }
  }
  const signals = {
    SIGINT: () => void interrupt('Browser suite interrupted.', 130),
    SIGTERM: () => void interrupt('Browser suite terminated.', 143),
  }
  for (const [signal, handler] of Object.entries(signals)) process.on(signal, handler)
  const watchdog = setTimeout(() => void interrupt(
    'Suite exceeded its time budget; stopped its private browser stack.',
    1,
  ), (Number.isFinite(budgetMinutes) && budgetMinutes > 0 ? budgetMinutes : 20) * 60 * 1000)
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
    await run('product-pages', () => runProductPagesSuite({ stack, report }))
    await run('graph', () => runGraphSuite({
      stack,
      report,
      teacherToken: hostAuth.access_token,
      studentToken: participantAuth.access_token,
      room,
    }))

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
    await run('graph3d', () => runGraph3DSuite({
      stack,
      report,
      teacherToken: hostAuth.access_token,
      studentToken: participantAuth.access_token,
      room: sceneRoom,
    }))

    await run('scene-annotations', () => runSceneAnnotationSuite({
      stack, report, teacherToken: hostAuth.access_token,
      studentToken: participantAuth.access_token, studentId: participantAuth.user.id,
    }))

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
    // This suite exercises explicitly permitted transient marks without editing.
    await apiRequest(stack.apiUrl,'PATCH',`/rooms/${annotationRoom.id}/members/${participantAuth.user.id}/permissions`,
      {token:hostAuth.access_token,body:{can_highlight:true}})
    await run('annotations', () => runAnnotationSuite({
      stack,
      report,
      teacherToken: hostAuth.access_token,
      participantToken: participantAuth.access_token,
      room: annotationRoom,
    }))

    await run('hosting', () => runHostingSuite({ stack, report }))
    await run('policy', () => runPolicySuite({ stack, report, openRoomInviteUrl }))
    await run('pdf-fidelity', () => runPdfFidelitySuite({ stack, report }))
    await run('contrast', () => runContrastSuite({ stack, report, token: hostAuth.access_token }))
    // Its own rooms and accounts: the sync scenarios deliberately desynchronise
    // two tabs, which would disturb a suite sharing their board.
    await run('sync-recovery', () => runSyncRecoverySuite({ stack, report }))
    await run('navigation-2d3d', () => runNavigationSuite({ stack, report }))
    await run('graph-editor', () => runGraphEditorSuite({ stack, report }))
    // M8.Q1 follow-up: error paths on the current source, with its own
    // disposable host account. Runs before the responsive suite, which owns
    // the viewport from the point it starts.
    await run('q1-error-paths', () => runQ1ErrorPathsSuite({ stack, report }))
    await run('q2-board-sync', () => runQ2BoardSyncSuite({ stack, report }))
    await run('m8s1-transforms', () => runM8S1TransformsSuite({ stack, report }))
    // M8.Q7: central auth journey, owner room management and deletion copy.
    await run('q7-product-refinement', () => runQ7RefinementSuite({ stack, report }))
    // M8.Q3: image durability/delivery after restore, PDF image presence and
    // the end-session dialog, with its own accounts and room.
    await run('q3-durability', () => runQ3DurabilitySuite({ stack, report }))
    // Last: it changes the viewport and navigates away from the board, which
    // would disturb a suite that expects the desktop layout it started with.
    await run('responsive', () => runResponsiveSuite({
      stack,
      report,
      room,
      token: hostAuth.access_token,
    }))
    ok = summarise()
  } catch (error) {
    console.error('')
    console.error(`Suite aborted: ${error.message}`)
    ok = false
  } finally {
    clearTimeout(watchdog)
    await stack.stop()
    for (const [signal, handler] of Object.entries(signals)) process.off(signal, handler)
  }

  // Exit explicitly rather than waiting for the event loop to drain: a stray
  // handle from a child process must not turn a finished suite into a hang.
  console.log('')
  console.log(ok ? 'Browser suite finished.' : 'Browser suite finished with failures.')
  process.exit(ok ? 0 : 1)
}

await main()
