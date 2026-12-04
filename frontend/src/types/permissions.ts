/**
 * Room-scoped access types.
 *
 * There is deliberately no account role here. Accounts are role-neutral: the
 * same person can host the room they created and be an ordinary participant in
 * someone else's room, at the same time. What someone may do is described by
 * their membership of one room - ``isHost`` plus the three permission flags.
 */

export type AdmissionStatus = 'WAITING' | 'ADMITTED'

export interface MemberPermissions {
  canView: boolean
  canHighlight: boolean
  canWrite: boolean
}

/** Defaults for someone who joined a room: they may watch and point, not edit. */
export const DEFAULT_PARTICIPANT_PERMISSIONS: MemberPermissions = {
  canView: true,
  canHighlight: true,
  canWrite: false,
}

/** What the host of a room can do in that room. */
export const HOST_PERMISSIONS: MemberPermissions = {
  canView: true,
  canHighlight: true,
  canWrite: true,
}
