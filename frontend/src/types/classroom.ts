import type {
  AdmissionStatus,
  MemberPermissions,
  UserRole,
} from './permissions.ts'

export type PresenceStatus = 'online' | 'away'

export interface UserSession {
  id: string
  name: string
  email: string
  role: UserRole
}

export interface RoomMember {
  id: string
  roomId: string
  userId: string
  name: string
  role: UserRole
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
