/**
 * Role-neutral accounts in the client.
 *
 * The client no longer has an account role. What someone may do in a room comes
 * from their membership of that room, so these tests pin the two places that
 * decide it locally: the optimistic membership builder, and the reader that
 * upgrades storage written before roles were removed.
 */

import { afterEach, describe, expect, it } from 'vitest'
import {
  applyViewerToRoom,
  buildMember,
  createInitialStoreState,
  loadStoreState,
} from './classroomStore.ts'
import { DEFAULT_PARTICIPANT_PERMISSIONS, HOST_PERMISSIONS } from '../types/permissions.ts'
import type { ClassroomRoom } from '../types/classroom.ts'

const STORAGE_KEY = 'math-classroom-ui-state-v1'

/**
 * These tests run in Node, so there is no DOM. The store only ever touches
 * ``window.localStorage``, so a two-method stand-in is enough - and it keeps the
 * migration behaviour testable without pulling in a whole browser environment.
 */
function installStorage(seed?: string): void {
  const store = new Map<string, string>()
  if (seed !== undefined) store.set(STORAGE_KEY, seed)
  ;(globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    },
  }
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

describe('membership carries authority, not the account', () => {
  it('makes a host admitted, with full permissions', () => {
    const member = buildMember('MATH-1', { id: 'usr_a', name: 'Ada' }, { isHost: true })
    expect(member.isHost).toBe(true)
    expect(member.admissionStatus).toBe('ADMITTED')
    expect(member.permissions).toEqual(HOST_PERMISSIONS)
  })

  it('starts a participant in the waiting room, able to watch but not edit', () => {
    const member = buildMember('MATH-1', { id: 'usr_b', name: 'Bea' })
    expect(member.isHost).toBe(false)
    expect(member.admissionStatus).toBe('WAITING')
    expect(member.permissions).toEqual(DEFAULT_PARTICIPANT_PERMISSIONS)
    expect(member.permissions.canWrite).toBe(false)
    expect(member.permissions.canHighlight).toBe(false)
  })

  it('gives the same account different standing in different rooms', () => {
    const hosting = buildMember('MATH-1', { id: 'usr_a', name: 'Ada' }, { isHost: true })
    const visiting = buildMember('MATH-2', { id: 'usr_a', name: 'Ada' })
    expect(hosting.isHost).toBe(true)
    expect(visiting.isHost).toBe(false)
    expect(hosting.permissions.canWrite).toBe(true)
    expect(visiting.permissions.canWrite).toBe(false)
  })

  it('does not copy permission objects between members', () => {
    const first = buildMember('MATH-1', { id: 'usr_a', name: 'Ada' }, { isHost: true })
    first.permissions.canWrite = false
    const second = buildMember('MATH-1', { id: 'usr_c', name: 'Cy' }, { isHost: true })
    expect(second.permissions.canWrite).toBe(true)
  })
})

function roomWith(...members: ReturnType<typeof buildMember>[]): ClassroomRoom {
  return {
    id: 'r1',
    roomCode: 'MATH-1',
    name: 'Room',
    subject: '',
    ownerId: 'usr_host',
    ownerName: 'Host',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    members,
  }
}

describe('the snapshot is the recovery path for a missed permission change', () => {
  it('adopts the server\'s answer for the connecting user', () => {
    const host = buildMember('MATH-1', { id: 'usr_host', name: 'Host' }, { isHost: true })
    const guest = buildMember('MATH-1', { id: 'usr_guest', name: 'Guest' })
    const room = roomWith(host, guest)

    // A grant made while this client had no socket: nothing local knows about it.
    const next = applyViewerToRoom(room, {
      userId: 'usr_guest',
      isHost: false,
      canWrite: true,
      canHighlight: true,
    })
    const updated = next.members.find((member) => member.userId === 'usr_guest')
    expect(updated?.permissions.canWrite).toBe(true)
  })

  it('applies the block as given, so a revoke also lands', () => {
    const guest = buildMember('MATH-1', { id: 'usr_guest', name: 'Guest' })
    guest.permissions.canWrite = true
    const room = roomWith(guest)

    const next = applyViewerToRoom(room, {
      userId: 'usr_guest',
      isHost: false,
      canWrite: false,
      canHighlight: false,
    })
    expect(next.members[0].permissions.canWrite).toBe(false)
    expect(next.members[0].permissions.canHighlight).toBe(false)
  })

  it('never touches anyone else in the room', () => {
    const host = buildMember('MATH-1', { id: 'usr_host', name: 'Host' }, { isHost: true })
    const guest = buildMember('MATH-1', { id: 'usr_guest', name: 'Guest' })
    const room = roomWith(host, guest)

    const next = applyViewerToRoom(room, {
      userId: 'usr_guest',
      isHost: false,
      canWrite: true,
      canHighlight: true,
    })
    expect(next.members[0]).toBe(host)
    expect(next.members[0].permissions).toEqual(HOST_PERMISSIONS)
  })

  it('does not invent a member the room has never seen', () => {
    const host = buildMember('MATH-1', { id: 'usr_host', name: 'Host' }, { isHost: true })
    const room = roomWith(host)

    const next = applyViewerToRoom(room, {
      userId: 'usr_stranger',
      isHost: true,
      canWrite: true,
      canHighlight: true,
    })
    expect(next).toBe(room)
  })
})

describe('the signed-out starting point', () => {
  it('has no role on the session', () => {
    const state = createInitialStoreState()
    expect(state.currentUser).not.toHaveProperty('role')
    expect(state.currentUser.name).toBe('Guest')
  })
})

describe('storage written before roles were removed', () => {
  it('reads host status from room ownership, not the old label', () => {
    // The shape an older build wrote: a `role` field, no `isHost`.
    installStorage(
      JSON.stringify({
        currentUser: { id: 'usr_host', name: 'Host', email: '' },
        rooms: [
          {
            id: 'r1',
            roomCode: 'MATH-1',
            name: 'Room',
            subject: '',
            ownerId: 'usr_host',
            ownerName: 'Host',
            active: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            members: [
              {
                id: 'm1',
                roomId: 'MATH-1',
                userId: 'usr_host',
                name: 'Host',
                role: 'EDUCATOR',
                admissionStatus: 'ADMITTED',
                status: 'online',
                permissions: { canView: true, canHighlight: true, canWrite: true },
                joinedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'm2',
                roomId: 'MATH-1',
                userId: 'usr_guest',
                name: 'Guest',
                role: 'STUDENT',
                admissionStatus: 'ADMITTED',
                status: 'away',
                permissions: { canView: true, canHighlight: true, canWrite: false },
                joinedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          },
        ],
      }),
    )

    const state = loadStoreState()
    const [host, guest] = state.rooms[0].members
    expect(host.isHost).toBe(true)
    expect(guest.isHost).toBe(false)
  })

  it('trusts a stale label even when it disagrees with ownership', () => {
    // Someone once wrote EDUCATOR onto a non-owner's row. Ownership wins.
    installStorage(
      JSON.stringify({
        currentUser: { id: 'usr_guest', name: 'Guest', email: '' },
        rooms: [
          {
            id: 'r1',
            roomCode: 'MATH-1',
            name: 'Room',
            subject: '',
            ownerId: 'usr_owner',
            ownerName: 'Owner',
            active: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            members: [
              {
                id: 'm2',
                roomId: 'MATH-1',
                userId: 'usr_guest',
                name: 'Guest',
                role: 'EDUCATOR',
                admissionStatus: 'ADMITTED',
                status: 'online',
                permissions: { canView: true, canHighlight: true, canWrite: true },
                joinedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          },
        ],
      }),
    )

    const state = loadStoreState()
    expect(state.rooms[0].members[0].isHost).toBe(false)
  })
})
