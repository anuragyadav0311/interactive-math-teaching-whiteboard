import { createContext } from 'react'
import type { ClassroomRoom, UserSession } from '../types/classroom.ts'
import type { UserRole } from '../types/permissions.ts'

export interface CreateRoomInput {
  name: string
  subject: string
}

export interface JoinRoomInput {
  roomCodeOrLink: string
  displayName?: string
  role?: UserRole
}

export interface ClassroomContextValue {
  currentUser: UserSession
  rooms: ClassroomRoom[]
  getRoomByCode: (roomCode: string) => ClassroomRoom | undefined
  updateSession: (session: { name: string; email?: string; role: UserRole }) => void
  switchRolePreview: (role: UserRole) => void
  createRoom: (input: CreateRoomInput) => ClassroomRoom
  joinRoom: (input: JoinRoomInput) => { room: ClassroomRoom; createdStub: boolean }
  setStudentWritePermission: (roomCode: string, userId: string, canWrite: boolean) => void
  setStudentHighlightPermission: (roomCode: string, userId: string, canHighlight: boolean) => void
  revokeAllStudentWrite: (roomCode: string) => void
  addDemoStudent: (roomCode: string) => void
  removeRoomMember: (roomCode: string, userId: string) => void
  resetDemoWorkspace: () => void
}

export const ClassroomContext = createContext<ClassroomContextValue | null>(null)
