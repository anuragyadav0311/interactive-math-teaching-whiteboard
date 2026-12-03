import type { ClassroomRoom, RoomMember, UserSession } from '../types/classroom.ts'
import {
  DEFAULT_STUDENT_PERMISSIONS,
  EDUCATOR_PERMISSIONS,
  type AdmissionStatus,
  type UserRole,
} from '../types/permissions.ts'

export interface ClassroomStoreState {
  currentUser: UserSession
  rooms: ClassroomRoom[]
}

const STORAGE_KEY = 'math-classroom-ui-state-v1'

const SAMPLE_USERS = [
  'Aarav Patel',
  'Maya Lin',
  'Sofia Garcia',
  'Noah Kim',
  'Elena Rostova',
]

function makeId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}_${random}`
}

export function generateRoomCode(): string {
  const digits = Math.floor(1000 + Math.random() * 9000)
  return `MATH-${digits}`
}

export function normalizeRoomCode(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''

  // Support pasting a full shareable URL like https://host/join/MATH-401 or /classroom/MATH-401
  const urlMatch = trimmed.match(/\/(?:join|classroom)\/([A-Za-z0-9_-]+)/i)
  const rawCode = urlMatch?.[1] ?? trimmed
  return decodeURIComponent(rawCode).trim().toUpperCase().replace(/\s+/g, '-')
}

export function buildShareableRoomUrl(roomCode: string): string {
  if (typeof window === 'undefined') {
    return `/join/${encodeURIComponent(roomCode)}`
  }
  return `${window.location.origin}/join/${encodeURIComponent(roomCode)}`
}

/**
 * Accepts either a raw invitation token or a pasted invitation link and returns
 * the token. Tokens are case-sensitive, so this deliberately does not normalise
 * them the way room codes are normalised.
 */
export function extractInviteToken(input: string): string {
  const trimmed = input.trim()
  const urlMatch = trimmed.match(/\/(?:join|classroom)\/([A-Za-z0-9_-]+)/i)
  return (urlMatch?.[1] ?? trimmed).trim()
}

export function buildInviteUrl(token: string): string {
  if (typeof window === 'undefined') {
    return `/join/${encodeURIComponent(token)}`
  }
  return `${window.location.origin}/join/${encodeURIComponent(token)}`
}

export function createInitialStoreState(): ClassroomStoreState {
  const educatorId = 'usr_educator_demo'
  const now = new Date().toISOString()

  const seededRooms: ClassroomRoom[] = [
    {
      id: 'MATH-401',
      roomCode: 'MATH-401',
      name: 'Multivariable Calculus — Partial Derivatives',
      subject: 'Calculus III',
      ownerId: educatorId,
      ownerName: 'Dr. Priya Nair',
      active: true,
      createdAt: now,
      members: [
        {
          id: 'mem_edu_401',
          roomId: 'MATH-401',
          userId: educatorId,
          name: 'Dr. Priya Nair',
          role: 'EDUCATOR',
          admissionStatus: 'ADMITTED',
          status: 'online',
          permissions: { ...EDUCATOR_PERMISSIONS },
          joinedAt: now,
        },
        {
          id: 'mem_stu_1',
          roomId: 'MATH-401',
          userId: 'usr_student_1',
          name: 'Aarav Patel',
          role: 'STUDENT',
          admissionStatus: 'ADMITTED',
          status: 'online',
          permissions: { ...DEFAULT_STUDENT_PERMISSIONS },
          joinedAt: now,
        },
        {
          id: 'mem_stu_2',
          roomId: 'MATH-401',
          userId: 'usr_student_2',
          name: 'Maya Lin',
          role: 'STUDENT',
          admissionStatus: 'ADMITTED',
          status: 'online',
          permissions: { ...DEFAULT_STUDENT_PERMISSIONS, canWrite: true },
          joinedAt: now,
        },
        {
          id: 'mem_stu_3',
          roomId: 'MATH-401',
          userId: 'usr_student_3',
          name: 'Sofia Garcia',
          role: 'STUDENT',
          admissionStatus: 'WAITING',
          status: 'online',
          permissions: { ...DEFAULT_STUDENT_PERMISSIONS },
          joinedAt: now,
        },
      ],
    },
    {
      id: 'MATH-215',
      roomCode: 'MATH-215',
      name: 'Linear Algebra — Eigenvalues & Eigenvectors',
      subject: 'Linear Algebra',
      ownerId: educatorId,
      ownerName: 'Dr. Priya Nair',
      active: true,
      createdAt: now,
      members: [
        {
          id: 'mem_edu_215',
          roomId: 'MATH-215',
          userId: educatorId,
          name: 'Dr. Priya Nair',
          role: 'EDUCATOR',
          admissionStatus: 'ADMITTED',
          status: 'online',
          permissions: { ...EDUCATOR_PERMISSIONS },
          joinedAt: now,
        },
        {
          id: 'mem_stu_4',
          roomId: 'MATH-215',
          userId: 'usr_student_4',
          name: 'Noah Kim',
          role: 'STUDENT',
          admissionStatus: 'ADMITTED',
          status: 'online',
          permissions: { ...DEFAULT_STUDENT_PERMISSIONS },
          joinedAt: now,
        },
      ],
    },
  ]

  return {
    currentUser: {
      id: educatorId,
      name: 'Dr. Priya Nair',
      email: 'priya.nair@mathclass.edu',
      role: 'EDUCATOR',
    },
    rooms: seededRooms,
  }
}

export function loadStoreState(): ClassroomStoreState {
  if (typeof window === 'undefined') {
    return createInitialStoreState()
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return createInitialStoreState()
    const parsed = JSON.parse(raw) as Partial<ClassroomStoreState>
    if (!parsed.currentUser || !Array.isArray(parsed.rooms)) {
      return createInitialStoreState()
    }
    return {
      currentUser: parsed.currentUser,
      rooms: parsed.rooms.map((room) => ({
        ...room,
        members: room.members.map((member) => ({
          ...member,
          admissionStatus: member.admissionStatus ?? 'ADMITTED',
        })),
      })),
    }
  } catch {
    return createInitialStoreState()
  }
}

export function saveStoreState(state: ClassroomStoreState): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function buildMember(
  roomId: string,
  user: { id: string; name: string; role: UserRole },
  admissionStatus: AdmissionStatus = user.role === 'EDUCATOR' ? 'ADMITTED' : 'WAITING',
): RoomMember {
  return {
    id: makeId('mem'),
    roomId,
    userId: user.id,
    name: user.name,
    role: user.role,
    admissionStatus,
    status: 'online',
    permissions:
      user.role === 'EDUCATOR'
        ? { ...EDUCATOR_PERMISSIONS }
        : { ...DEFAULT_STUDENT_PERMISSIONS },
    joinedAt: new Date().toISOString(),
  }
}

export function pickNextDemoStudentName(existingMembers: RoomMember[]): string {
  const existingNames = new Set(existingMembers.map((m) => m.name))
  const unused = SAMPLE_USERS.find((name) => !existingNames.has(name))
  if (unused) return unused
  return `Student ${existingMembers.length}`
}

export function createUserId(): string {
  return makeId('usr')
}
