import { createContext } from 'react'
import type {
  ClassroomRoom,
  JoinDomainPolicy,
  UserSession,
} from '../types/classroom.ts'

export interface CreateRoomInput {
  name: string
  /** Optional: classrooms are identified by name alone. */
  subject?: string
  /**
   * Who may join. Defaults to ``OPEN``; ``EMAIL_DOMAIN`` needs at least one
   * allowed domain and a server that can prove mailbox ownership.
   */
  joinDomainPolicy?: JoinDomainPolicy
  allowedDomains?: string[]
}

export interface JoinRoomInput {
  roomCodeOrLink: string
  displayName?: string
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

export type AuthState =
  | 'loading'
  | 'anonymous'
  | 'authenticated'
  | 'expired'
  | 'error'

export interface ClassroomContextValue {
  currentUser: UserSession
  rooms: ClassroomRoom[]
  isAuthenticated: boolean
  authReady: boolean
  authState: AuthState
  retryAuth: () => void
  getRoomByCode: (roomCode: string) => ClassroomRoom | undefined
  registerAccount: (input: RegisterAccountInput) => Promise<void>
  loginAccount: (input: LoginAccountInput) => Promise<void>
  logoutAccount: () => Promise<boolean>
  refreshRooms: () => Promise<void>
  refreshRoom: (roomCode: string) => Promise<ClassroomRoom | null>
  /**
   * Re-read the signed-in account. Used after verifying an address, where the
   * only thing that changed is the account itself.
   */
  refreshAccount: () => Promise<void>
  updateProfileName: (name: string) => Promise<void>
  updateSession: (session: { name: string; email?: string }) => void
  createRoom: (input: CreateRoomInput) => Promise<ClassroomRoom>
  joinRoom: (input: JoinRoomInput) => Promise<{ room: ClassroomRoom; createdStub: boolean }>
  setParticipantWritePermission: (
    roomCode: string,
    userId: string,
    canWrite: boolean,
  ) => Promise<void>
  setParticipantHighlightPermission: (
    roomCode: string,
    userId: string,
    canHighlight: boolean,
  ) => Promise<void>
  revokeAllParticipantWrite: (roomCode: string) => Promise<void>
  /** Permanently remove an ended classroom the caller owns. */
  deleteRoom: (roomCode: string) => Promise<void>
  /**
   * Answer a pending hand raise with one of the two access levels. Both map onto
   * the existing can_write / can_highlight flags — no new permission model.
   */
  grantParticipantAccess: (
    roomCode: string,
    userId: string,
    level: 'write' | 'highlight',
  ) => Promise<void>
  addDemoParticipant: (roomCode: string) => void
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
  applyViewerSnapshot: (
    roomCode: string,
    viewer: {
      userId: string
      isHost: boolean
      canWrite: boolean
      canHighlight: boolean
    },
  ) => void
  resetDemoWorkspace: () => void
}

export const ClassroomContext = createContext<ClassroomContextValue | null>(null)
