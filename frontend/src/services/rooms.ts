import type { ClassroomRoom, RoomMember } from '../types/classroom.ts'
import type { AdmissionStatus } from '../types/permissions.ts'
import { apiRequest } from './api.ts'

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
  }
}

export async function fetchMyRooms(): Promise<ClassroomRoom[]> {
  const data = await apiRequest<BackendRoom[]>('/rooms')
  return data.map(mapRoom)
}

export async function createBackendRoom(input: {
  name: string
  subject?: string
}): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>('/rooms', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return mapRoom(data)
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

export async function createRoomInvitation(
  roomId: string,
): Promise<{ token: string; expiresAt: string }> {
  const data = await apiRequest<{ token: string; expires_at: string }>(
    `/rooms/${encodeURIComponent(roomId)}/invitations`,
    { method: 'POST' },
  )
  return { token: data.token, expiresAt: data.expires_at }
}

export async function revokeRoomInvitations(roomId: string): Promise<void> {
  await apiRequest<void>(`/rooms/${encodeURIComponent(roomId)}/invitations`, {
    method: 'DELETE',
  })
}

export async function deleteBackendRoom(roomId: string): Promise<void> {
  await apiRequest<void>(`/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' })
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
    { method: 'DELETE' },
  )
}

export async function endBackendRoom(roomId: string): Promise<ClassroomRoom> {
  const data = await apiRequest<BackendRoom>(
    `/rooms/${encodeURIComponent(roomId)}/end`,
    { method: 'POST' },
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
