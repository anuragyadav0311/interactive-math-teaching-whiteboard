import type { ClassroomRoom, RoomMember } from '../types/classroom.ts'

/**
 * Presence is the single source of truth for `RoomMember.status`.
 *
 * The HTTP roster has no idea who is connected: `services/rooms.ts` maps every
 * member it reads from the API to `status: 'away'` because the database only
 * records membership, not connections. Only the WebSocket stream knows who is
 * live, via `USER_PRESENCE` / `BOARD_SNAPSHOT`.
 *
 * Storing presence *inside* the member object made it destructible: any code
 * path that spliced an API-derived member into state (permission toggles,
 * admission, a roster refresh) silently reset a live student to "away", and the
 * header count stayed wrong until the next presence broadcast.
 *
 * These helpers keep presence in its own map keyed by room code, so roster data
 * can be refreshed at any time without touching it. Every function here is pure
 * and is what `ClassroomProvider` uses, so the regression tests exercise the
 * same code the app runs.
 */

export type PresenceByRoom = Readonly<Record<string, readonly string[]>>

/** Drop duplicate and non-string ids so a malformed frame cannot corrupt a set. */
export function normalizeOnlineIds(ids: readonly string[]): string[] {
  const seen = new Set<string>()
  for (const id of ids) {
    if (typeof id === 'string' && id.length > 0) seen.add(id)
  }
  return [...seen]
}

/** Record the latest presence frame for one room, leaving other rooms intact. */
export function recordPresence(
  previous: PresenceByRoom,
  roomCode: string,
  onlineUserIds: readonly string[],
): PresenceByRoom {
  return { ...previous, [roomCode]: normalizeOnlineIds(onlineUserIds) }
}

export function forgetRoomPresence(
  previous: PresenceByRoom,
  roomCode: string,
): PresenceByRoom {
  if (!(roomCode in previous)) return previous
  const next = { ...previous }
  delete next[roomCode]
  return next
}

/**
 * Re-stamp every member from an authoritative online set.
 *
 * Members absent from the set are "away" — including waiting-room students,
 * who never appear in `onlineUserIds` (the server only lists admitted sockets),
 * so waiting-room privacy is preserved by construction.
 */
export function applyPresenceToMembers(
  members: readonly RoomMember[],
  onlineUserIds: readonly string[],
): RoomMember[] {
  const online = new Set(normalizeOnlineIds(onlineUserIds))
  return members.map((member) => ({
    ...member,
    status: online.has(member.userId) ? 'online' : 'away',
  }))
}

export function applyPresenceToRoom(
  room: ClassroomRoom,
  onlineUserIds: readonly string[],
): ClassroomRoom {
  return { ...room, members: applyPresenceToMembers(room.members, onlineUserIds) }
}

/**
 * Re-apply the known presence for a room after roster data replaced its members.
 *
 * This is the guard that makes a roster refresh safe. When no presence frame has
 * arrived yet (offline demo mode, or before the socket's first snapshot) the
 * room is returned untouched, so locally assigned statuses survive.
 */
export function reconcileRoomPresence(
  room: ClassroomRoom,
  presence: PresenceByRoom,
): ClassroomRoom {
  const onlineUserIds = presence[room.roomCode]
  if (onlineUserIds === undefined) return room
  return applyPresenceToRoom(room, onlineUserIds)
}

/**
 * The header's "Students (online/total)" numerator.
 *
 * Waiting-room students are excluded: they are not in the classroom yet, and
 * counting them would leak their presence to the educator's header.
 */
export function countOnlineAdmittedMembers(room: ClassroomRoom): number {
  return room.members.filter(
    (member) => member.admissionStatus === 'ADMITTED' && member.status === 'online',
  ).length
}
