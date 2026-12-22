import type {
  ClassroomRoom,
  JoinDomainPolicy,
  RoomMember,
} from '../types/classroom.ts'
import type { AdmissionStatus } from '../types/permissions.ts'
import { ApiError, apiRequest, isConflictError } from './api.ts'

interface BackendRoomMember {
  id: string
  room_id: string
  user_id: string
  name: string
  is_host: boolean
  admission_status: AdmissionStatus
  can_view: boolean
  can_write: boolean
  can_highlight: boolean
  joined_at: string
  email_verified?: boolean | null
  domain_matches_policy?: boolean | null
}

interface BackendRoom {
  id: string
  room_code: string
  name: string
  subject: string
  owner_id: string
  owner_name: string
  active: boolean
  created_at: string
  members: BackendRoomMember[]
  join_domain_policy: JoinDomainPolicy
  allowed_domains: string[]
}

export interface RoomPolicy {
  joinDomainPolicy: JoinDomainPolicy
  allowedDomains: string[]
  /** Whether this deployment can prove a mailbox, so a restriction is enforceable. */
  enforcementAvailable: boolean
  /** Admitted participants the current policy would no longer let in. */
  admittedOutsidePolicy: number
}

interface BackendRoomPolicy {
  join_domain_policy: JoinDomainPolicy
  allowed_domains: string[]
  enforcement_available: boolean
  admitted_outside_policy: number
}

function mapMember(member: BackendRoomMember): RoomMember {
  return {
    id: member.id,
    roomId: member.room_id,
    userId: member.user_id,
    name: member.name,
    isHost: member.is_host,
    admissionStatus: member.admission_status,
    status: 'away',
    permissions: {
      canView: member.can_view,
      canHighlight: member.can_highlight,
      canWrite: member.can_write,
    },
    joinedAt: member.joined_at,
    emailVerified: member.email_verified ?? null,
    domainMatchesPolicy: member.domain_matches_policy ?? null,
  }
}

function mapRoom(room: BackendRoom): ClassroomRoom {
  return {
    id: room.id,
    roomCode: room.room_code,
    name: room.name,
    subject: room.subject,
    ownerId: room.owner_id,
    ownerName: room.owner_name,
    active: room.active,
    createdAt: room.created_at,
    members: room.members.map(mapMember),
    joinDomainPolicy: room.join_domain_policy,
    allowedDomains: room.allowed_domains,
  }
}

function mapPolicy(policy: BackendRoomPolicy): RoomPolicy {
  return {
    joinDomainPolicy: policy.join_domain_policy,
    allowedDomains: policy.allowed_domains,
    enforcementAvailable: policy.enforcement_available,
    admittedOutsidePolicy: policy.admitted_outside_policy,
  }
}

export async function fetchMyRooms(): Promise<ClassroomRoom[]> {
  const data = await apiRequest<BackendRoom[]>('/rooms')
  return data.map(mapRoom)
}

export async function createBackendRoom(input: {
  name: string
  subject?: string
  joinDomainPolicy?: JoinDomainPolicy
  allowedDomains?: string[]
}): Promise<ClassroomRoom> {
  // Built explicitly rather than spread: the API speaks snake_case and ignores
  // unknown fields, so a camelCase key would be silently dropped and the room
  // would quietly be created OPEN.
  const body: Record<string, unknown> = {
    name: input.name,
    subject: input.subject ?? '',
  }
  if (input.joinDomainPolicy) {
    body.join_domain_policy = input.joinDomainPolicy
    body.allowed_domains = input.allowedDomains ?? []
  }
  const data = await apiRequest<BackendRoom>('/rooms', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return mapRoom(data)
}

export async function fetchRoomPolicy(roomId: string): Promise<RoomPolicy> {
  const data = await apiRequest<BackendRoomPolicy>(
    `/rooms/${encodeURIComponent(roomId)}/policy`,
  )
  return mapPolicy(data)
}

export async function updateRoomPolicy(
  roomId: string,
  input: { joinDomainPolicy: JoinDomainPolicy; allowedDomains: string[] },
): Promise<RoomPolicy> {
  const data = await apiRequest<BackendRoomPolicy>(
    `/rooms/${encodeURIComponent(roomId)}/policy`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        join_domain_policy: input.joinDomainPolicy,
        allowed_domains: input.allowedDomains,
      }),
    },
  )
  return mapPolicy(data)
}

export async function fetchBackendRoom(roomId: string): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(`/rooms/${encodeURIComponent(roomId)}`)
  return mapRoom(data)
}

export async function joinBackendRoom(invitationToken: string): Promise<ClassroomRoom> {
  // The invitation token is the credential; the room code is only a label.
  const data = await apiRequest<BackendRoom>('/rooms/join', {
    method: 'POST',
    body: JSON.stringify({ token: invitationToken }),
  })
  return mapRoom(data)
}

export interface InvitationStatus {
  room_active: boolean
  active: boolean
  invitation_id: string | null
  expires_at: string | null
  revoked_at: string | null
  retrievable: boolean
}

export interface IssuedInvitation {
  token: string
  invitation_id: string
}

function invitationPath(roomId: string, expected?: string): string {
  const path = `/rooms/${encodeURIComponent(roomId)}/invitations`
  return expected === undefined ? path : `${path}?expected=${encodeURIComponent(expected)}`
}

export function fetchRoomInvitationStatus(roomId: string): Promise<InvitationStatus> {
  return apiRequest(invitationPath(roomId), { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
}

export async function createRoomInvitation(roomId: string, expected: string): Promise<IssuedInvitation> {
  return apiRequest<IssuedInvitation>(
    invitationPath(roomId, expected),
    { method: 'POST', signal: AbortSignal.timeout(15_000) },
  )
}

export function fetchCurrentRoomInvitation(roomId: string): Promise<IssuedInvitation> {
  return apiRequest<IssuedInvitation>(
    `${invitationPath(roomId)}/current`,
    { cache: 'no-store', signal: AbortSignal.timeout(15_000) },
  )
}

export async function revokeRoomInvitations(roomId: string, expected: string): Promise<void> {
  await apiRequest<void>(invitationPath(roomId, expected), {
    method: 'DELETE',
    expect: 'void',
    signal: AbortSignal.timeout(15_000),
  })
}

export async function deleteBackendRoom(roomId: string): Promise<void> {
  await apiRequest<void>(`/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE', expect: 'void' })
}

export function isUnsavedWorkError(error: unknown): boolean {
  if (!isConflictError(error)) return false
  const detail = error instanceof ApiError ? error.detail : null
  return typeof detail === 'object' && detail !== null &&
    (detail as { code?: unknown }).code === 'UNSAVED_WORK'
}

export type SafeEndOutcome =
  | { outcome: 'ended'; room: ClassroomRoom }
  | { outcome: 'unsaved' }

/**
 * Drive the server's staged end (Q3): freeze the room, then confirm. When the
 * server reports unsaved work the room is restored to active and the caller
 * must ask the owner before retrying with `discardUnsaved: true`.
 */
export async function endRoomSafely(
  roomId: string,
  options: { discardUnsaved?: boolean } = {},
): Promise<SafeEndOutcome> {
  if (!options.discardUnsaved) {
    await prepareEndBackendRoom(roomId)
    try {
      const room = await confirmEndBackendRoom(roomId)
      return { outcome: 'ended', room }
    } catch (error) {
      if (isUnsavedWorkError(error)) {
        await cancelEndBackendRoom(roomId).catch(() => {})
        return { outcome: 'unsaved' }
      }
      await cancelEndBackendRoom(roomId).catch(() => {})
      throw error
    }
  }
  await prepareEndBackendRoom(roomId)
  try {
    const room = await confirmEndBackendRoom(roomId, { discardUnsaved: true })
    return { outcome: 'ended', room }
  } catch (error) {
    await cancelEndBackendRoom(roomId).catch(() => {})
    throw error
  }
}

export async function updateBackendMemberPermissions(
  roomId: string,
  userId: string,
  permissions: { canWrite?: boolean; canHighlight?: boolean },
): Promise<RoomMember> {
  const data = await apiRequest<BackendRoomMember>(
    `/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}/permissions`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        can_write: permissions.canWrite,
        can_highlight: permissions.canHighlight,
      }),
    },
  )
  return mapMember(data)
}

export async function revokeAllBackendParticipantWrite(
  roomId: string,
): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/permissions/revoke-all`,
    { method: 'POST' },
  )
  return mapRoom(data)
}

export async function removeBackendRoomMember(
  roomId: string,
  userId: string,
): Promise<void> {
  await apiRequest<void>(
    `/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE', expect: 'void' },
  )
}

export async function endBackendRoom(roomId: string): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/end`,
    { method: 'POST' },
  )
  return mapRoom(data)
}

/**
 * Freeze the room before the host settles the final save (B-06). Every mutation
 * surface refuses work from the moment this returns, and peers get
 * MEETING_ENDING so their boards stop accepting input.
 */
export async function prepareEndBackendRoom(roomId: string): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/end/prepare`,
    { method: 'POST' },
  )
  return mapRoom(data)
}

/** Undo a prepared end when the final save failed; the room accepts work again. */
export async function cancelEndBackendRoom(roomId: string): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/end/cancel`,
    { method: 'POST' },
  )
  return mapRoom(data)
}

export interface FinalLessonBody {
  elements: readonly unknown[]
  equations: readonly unknown[]
  graphs: readonly unknown[]
  graph_annotations: readonly unknown[]
  notes?: string
  schema_version: number
  base_revision: number
}

/**
 * Close an ENDING room. Either the authoritative final lesson travels with the
 * request (saved atomically with the room close) or the host explicitly sets
 * `discard_unsaved: true` after a separate destructive confirmation.
 */
export async function confirmEndBackendRoom(
  roomId: string,
  options: { finalLesson?: FinalLessonBody; discardUnsaved?: boolean } = {},
): Promise<ClassroomRoom> {
  const body = {
    final_lesson: options.finalLesson ?? null,
    discard_unsaved: Boolean(options.discardUnsaved),
  }
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/end/confirm`,
    { method: 'POST', body: JSON.stringify(body) },
  )
  return mapRoom(data)
}

export async function admitBackendMember(
  roomId: string,
  userId: string,
): Promise<RoomMember> {
  const data = await apiRequest<BackendRoomMember>(
    `/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}/admit`,
    { method: 'POST' },
  )
  return mapMember(data)
}

export async function admitAllBackendWaiting(
  roomId: string,
): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/waiting/admit-all`,
    { method: 'POST' },
  )
  return mapRoom(data)
}
