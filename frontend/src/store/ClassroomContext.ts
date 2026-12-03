import { createContext } from 'react'
import type { ClassroomRoom, UserSession } from '../types/classroom.ts'
import type { UserRole } from '../types/permissions.ts'

export interface CreateRoomInput {
  name: string
  /** Optional: classrooms are identified by name alone. */
  subject?: string
}

export interface JoinRoomInput {
  roomCodeOrLink: string
  displayName?: string
  role?: UserRole
}

export interface RegisterAccountInput {
  name: string
  email: string
  password: string
}

export interface LoginAccountInput {
  email: string
  password: string
}

export interface ClassroomContextValue {
  currentUser: UserSession
  rooms: ClassroomRoom[]
  isAuthenticated: boolean
  authReady: boolean
  getRoomByCode: (roomCode: string) => ClassroomRoom | undefined
  registerAccount: (input: RegisterAccountInput) => Promise<void>
  loginAccount: (input: LoginAccountInput) => Promise<void>
  logoutAccount: () => Promise<void>
  refreshRooms: () => Promise<void>
  refreshRoom: (roomCode: string) => Promise<ClassroomRoom | null>
  updateSession: (session: { name: string; email?: string; role: UserRole }) => void
  switchRolePreview: (role: UserRole) => void
  createRoom: (input: CreateRoomInput) => Promise<ClassroomRoom>
  joinRoom: (input: JoinRoomInput) => Promise<{ room: ClassroomRoom; createdStub: boolean }>
  setStudentWritePermission: (
    roomCode: string,
    userId: string,
    canWrite: boolean,
  ) => Promise<void>
  setStudentHighlightPermission: (
    roomCode: string,
    userId: string,
    canHighlight: boolean,
  ) => Promise<void>
  revokeAllStudentWrite: (roomCode: string) => Promise<void>
  /** Permanently remove an ended classroom the caller owns. */
  deleteRoom: (roomCode: string) => Promise<void>
  /**
   * Answer a pending hand raise with one of the two access levels. Both map onto
   * the existing can_write / can_highlight flags — no new permission model.
   */
  grantStudentAccess: (
    roomCode: string,
    userId: string,
    level: 'write' | 'highlight',
  ) => Promise<void>
  addDemoStudent: (roomCode: string) => void
  removeRoomMember: (roomCode: string, userId: string) => Promise<void>
  admitMember: (roomCode: string, userId: string) => Promise<void>
  admitAllWaiting: (roomCode: string) => Promise<void>
  evictLocalMember: (roomCode: string, userId: string) => void
  endRoom: (roomCode: string) => Promise<void>
  markRoomEnded: (roomCode: string) => void
  applyRoomPresence: (roomCode: string, onlineUserIds: string[]) => void
  applyPermissionEvent: (
    roomCode: string,
    payload: {
      userId: string | null
      canWrite: boolean | null
      canHighlight: boolean | null
      revokeAll?: boolean
    },
  ) => void
  resetDemoWorkspace: () => void
}

export const ClassroomContext = createContext<ClassroomContextValue | null>(null)
