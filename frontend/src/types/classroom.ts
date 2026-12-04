import type { AdmissionStatus, MemberPermissions } from './permissions.ts'

export type PresenceStatus = 'online' | 'away'

export interface UserSession {
  id: string
  name: string
  email: string
}

export interface RoomMember {
  id: string
  roomId: string
  userId: string
  name: string
  /** True when this membership belongs to the room's host. */
  isHost: boolean
  admissionStatus: AdmissionStatus
  status: PresenceStatus
  permissions: MemberPermissions
  joinedAt: string
}

export interface ClassroomRoom {
  id: string
  roomCode: string
  name: string
  subject: string
  ownerId: string
  ownerName: string
  active: boolean
  createdAt: string
  members: RoomMember[]
}
