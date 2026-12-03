import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Guards for the hand-raise UI.
 *
 * The repo has no DOM test environment, so structure and wiring are asserted by
 * reading the tree; the behaviour itself is proven in a real browser. What is
 * pinned here is the part that is easy to regress silently: where the request
 * queue renders, who can see it, and that a raise never touches permissions.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p: string) => readFileSync(join(SRC, p), 'utf8')

const panel = read('components/Classroom/PermissionPanel.tsx')
const header = read('components/Classroom/ClassroomHeader.tsx')
const page = read('pages/ClassroomPage.tsx')
const provider = read('store/ClassroomProvider.tsx')
const socket = read('services/websocket.ts')

describe('request queue placement', () => {
  it('renders above the roster, not buried in it', () => {
    const queue = panel.indexOf('request-queue')
    const roster = panel.indexOf('<StudentList')
    expect(queue).toBeGreaterThan(-1)
    expect(roster).toBeGreaterThan(-1)
    expect(queue).toBeLessThan(roster)
  })

  it('is shown to the educator only', () => {
    expect(panel).toContain('isEducatorView && handRequests.length > 0')
    // The page passes an empty queue to non-educators as a second guard.
    expect(page).toContain('handRequests={isEducatorView ? handRequests : []}')
  })

  it('identifies the student and what they want', () => {
    expect(panel).toContain('{request.userName}')
    expect(panel).toMatch(/help or board access|Wants to write or highlight/)
  })

  it('offers both grant levels plus dismissal, in the request card', () => {
    expect(panel).toContain('Allow writing')
    expect(panel).toContain('Laser/highlight only')
    expect(panel).toContain('Dismiss')
    expect(panel).toContain('onGrantWrite(request.userId)')
    expect(panel).toContain('onGrantHighlight(request.userId)')
    expect(panel).toContain('onDismissRequest(request.userId)')
  })
})

describe('grant levels map onto the existing permission flags', () => {
  it('grants writing by flipping can_write only', () => {
    expect(provider).toContain("{ canWrite: true }")
  })

  it('grants highlight-only as an explicit pair', () => {
    // Sending both together avoids a window where the student has neither.
    expect(provider).toContain('{ canWrite: false, canHighlight: true }')
  })
})

describe('the student control', () => {
  it('is offered to admitted students only', () => {
    expect(header).toContain('canRaiseHand')
    expect(page).toContain("canRaiseHand={isAuthenticated && !isEducatorView && myAdmissionStatus === 'ADMITTED'}")
  })

  it('reflects pending state and can be cancelled', () => {
    expect(header).toContain('Hand raised · Cancel')
    expect(header).toContain('Raise hand')
    expect(header).toContain('aria-pressed={myRequestPending}')
    expect(page).toContain('onLowerHand={() => wsClientRef.current?.sendLowerHand()}')
  })

  it('raises without sending any permission value', () => {
    const raise = socket.slice(
      socket.indexOf('sendRaiseHand'),
      socket.indexOf('sendLowerHand'),
    )
    expect(raise).toContain("type: 'RAISE_HAND'")
    expect(raise).not.toMatch(/canWrite|canHighlight|role/)
  })
})

describe('server-driven state', () => {
  it('parses the queue defensively instead of trusting the payload', () => {
    expect(page).toContain('parseHandRequests(event.payload?.requests)')
  })

  it('clears the queue when the student is removed', () => {
    const removed = page.slice(page.indexOf("event.type === 'MEMBER_REMOVED'"))
    expect(removed.slice(0, 400)).toContain('setHandRequests([])')
  })

  it('notifies the educator in the header when requests are pending', () => {
    expect(header).toContain('request-alert-chip')
    expect(header).toContain('pendingRequestCount')
  })
})
