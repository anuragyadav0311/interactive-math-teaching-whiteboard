import { describe, expect, it } from 'vitest'
import {
  applyPresenceToRoom,
  countOnlineAdmittedMembers,
  forgetRoomPresence,
  recordPresence,
  reconcileRoomPresence,
  type PresenceByRoom,
} from './presence.ts'
import type { ClassroomRoom, RoomMember } from '../types/classroom.ts'

/**
 * Regression coverage for the stale "Students (online/total)" count.
 *
 * The bug: presence lived inside `RoomMember.status`, but the HTTP roster always
 * reports `status: 'away'`. Any path that spliced roster data into state —
 * a refresh, a permission toggle, an admission — reset a connected student to
 * "away", and the header stayed wrong until the next presence broadcast.
 *
 * These tests drive the same helpers the provider uses, in the same order the
 * real event sequence produces, so the defect cannot come back unnoticed.
 */

const ROOM_CODE = 'MATH-1234'
const EDUCATOR = 'usr_educator'
const STUDENT = 'usr_student'
const WAITING = 'usr_waiting'

function member(
  userId: string,
  overrides: Partial<RoomMember> = {},
): RoomMember {
  return {
    id: `mem_${userId}`,
    roomId: ROOM_CODE,
    userId,
    name: userId,
    role: userId === EDUCATOR ? 'EDUCATOR' : 'STUDENT',
    admissionStatus: 'ADMITTED',
    status: 'away',
    permissions: { canView: true, canWrite: false, canHighlight: true },
    joinedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function room(members: RoomMember[]): ClassroomRoom {
  return {
    id: 'room_1',
    roomCode: ROOM_CODE,
    name: 'Algebra I',
    subject: 'Mathematics',
    ownerId: EDUCATOR,
    ownerName: 'Educator',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    members,
  }
}

/** Exactly what `services/rooms.ts` produces from a backend room payload. */
function rosterFromApi(members: RoomMember[]): RoomMember[] {
  return members.map((m) => ({ ...m, status: 'away' }))
}

describe('presence is authoritative over the roster', () => {
  it('keeps newer presence when a roster refresh arrives with stale away statuses', () => {
    let presence: PresenceByRoom = {}
    let current = room([member(EDUCATOR), member(STUDENT)])

    // 1. Both connect: the server broadcasts presence.
    presence = recordPresence(presence, ROOM_CODE, [EDUCATOR, STUDENT])
    current = applyPresenceToRoom(current, presence[ROOM_CODE])
    expect(countOnlineAdmittedMembers(current)).toBe(2)

    // 2. A roster refresh lands with the API's statuses (all "away").
    const refreshed = rosterFromApi(current.members)
    current = reconcileRoomPresence({ ...current, members: refreshed }, presence)

    // 3. The count must not regress.
    expect(countOnlineAdmittedMembers(current)).toBe(2)
    expect(current.members.every((m) => m.status === 'online')).toBe(true)
  })

  it('does not drop presence when a permission toggle splices in an API member', () => {
    let presence: PresenceByRoom = recordPresence({}, ROOM_CODE, [EDUCATOR, STUDENT])
    let current = applyPresenceToRoom(room([member(EDUCATOR), member(STUDENT)]), presence[ROOM_CODE])

    // `setParticipantWritePermission` replaces the member with the API response,
    // which carries status "away". The room is then reconciled.
    const apiMember = { ...member(STUDENT), status: 'away' as const, permissions: { canView: true, canWrite: true, canHighlight: true } }
    current = reconcileRoomPresence(
      { ...current, members: current.members.map((m) => (m.userId === STUDENT ? apiMember : m)) },
      presence,
    )

    expect(current.members.find((m) => m.userId === STUDENT)?.status).toBe('online')
    expect(current.members.find((m) => m.userId === STUDENT)?.permissions.canWrite).toBe(true)
    expect(countOnlineAdmittedMembers(current)).toBe(2)
  })

  it('marks a newly admitted student online immediately when they are already connected', () => {
    // The waiting student's socket exists, but the server lists admitted users
    // only, so presence arrives with them once admission is processed.
    let presence: PresenceByRoom = recordPresence({}, ROOM_CODE, [EDUCATOR, WAITING])
    const waiting = member(WAITING, { admissionStatus: 'WAITING' })

    // Roster refresh brings the admitted version of that member.
    const admitted = member(WAITING, { admissionStatus: 'ADMITTED' })
    const current = reconcileRoomPresence(
      room([member(EDUCATOR), admitted]),
      presence,
    )

    expect(waiting.admissionStatus).toBe('WAITING')
    expect(current.members.find((m) => m.userId === WAITING)?.status).toBe('online')
    expect(countOnlineAdmittedMembers(current)).toBe(2)
  })
})

describe('join and leave update the count', () => {
  it('increments the count on join and survives a following roster refresh', () => {
    let presence: PresenceByRoom = recordPresence({}, ROOM_CODE, [EDUCATOR])
    let current = applyPresenceToRoom(room([member(EDUCATOR)]), presence[ROOM_CODE])
    expect(countOnlineAdmittedMembers(current)).toBe(1)

    // Student joins: presence now includes them, roster gains the member.
    presence = recordPresence(presence, ROOM_CODE, [EDUCATOR, STUDENT])
    current = applyPresenceToRoom(
      { ...current, members: [...current.members, member(STUDENT)] },
      presence[ROOM_CODE],
    )
    expect(countOnlineAdmittedMembers(current)).toBe(2)

    current = reconcileRoomPresence(
      { ...current, members: rosterFromApi(current.members) },
      presence,
    )
    expect(countOnlineAdmittedMembers(current)).toBe(2)
  })

  it('decrements the count on leave and a later refresh cannot resurrect the student', () => {
    let presence: PresenceByRoom = recordPresence({}, ROOM_CODE, [EDUCATOR, STUDENT])
    let current = applyPresenceToRoom(
      room([member(EDUCATOR), member(STUDENT)]),
      presence[ROOM_CODE],
    )
    expect(countOnlineAdmittedMembers(current)).toBe(2)

    // Student's socket closes; the broadcast no longer lists them.
    presence = recordPresence(presence, ROOM_CODE, [EDUCATOR])
    current = applyPresenceToRoom(current, presence[ROOM_CODE])
    expect(countOnlineAdmittedMembers(current)).toBe(1)
    expect(current.members.find((m) => m.userId === STUDENT)?.status).toBe('away')

    // A stale roster snapshot must not bring them back online.
    current = reconcileRoomPresence(
      { ...current, members: rosterFromApi(current.members) },
      presence,
    )
    expect(countOnlineAdmittedMembers(current)).toBe(1)
  })

  it('reports zero online when the last socket leaves', () => {
    let presence: PresenceByRoom = recordPresence({}, ROOM_CODE, [STUDENT])
    let current = applyPresenceToRoom(room([member(STUDENT)]), presence[ROOM_CODE])
    expect(countOnlineAdmittedMembers(current)).toBe(1)

    presence = recordPresence(presence, ROOM_CODE, [])
    current = applyPresenceToRoom(current, presence[ROOM_CODE])
    expect(countOnlineAdmittedMembers(current)).toBe(0)
  })
})

describe('privacy and fallbacks', () => {
  it('never counts a waiting-room student as online', () => {
    // The server's presence list only contains admitted sockets.
    const presence = recordPresence({}, ROOM_CODE, [EDUCATOR])
    const current = applyPresenceToRoom(
      room([
        member(EDUCATOR),
        member(WAITING, { admissionStatus: 'WAITING' }),
      ]),
      presence[ROOM_CODE],
    )

    expect(current.members.find((m) => m.userId === WAITING)?.status).toBe('away')
    expect(countOnlineAdmittedMembers(current)).toBe(1)
  })

  it('leaves statuses untouched before any presence frame arrives', () => {
    // Offline demo mode assigns "online" locally; no presence key exists yet.
    const demo = room([member(EDUCATOR, { status: 'online' })])
    const reconciled = reconcileRoomPresence(demo, {})

    expect(reconciled.members[0].status).toBe('online')
    expect(countOnlineAdmittedMembers(reconciled)).toBe(1)
  })

  it('forgets a room without disturbing the others', () => {
    const presence: PresenceByRoom = {
      [ROOM_CODE]: [EDUCATOR],
      'MATH-9999': [STUDENT],
    }
    const next = forgetRoomPresence(presence, ROOM_CODE)

    expect(next[ROOM_CODE]).toBeUndefined()
    expect(next['MATH-9999']).toEqual([STUDENT])
  })

  it('deduplicates ids so a repeated frame cannot inflate anything', () => {
    const presence = recordPresence({}, ROOM_CODE, [STUDENT, STUDENT, ''])
    expect(presence[ROOM_CODE]).toEqual([STUDENT])
  })
})
