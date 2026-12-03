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

/**
 * The signed-out starting point.
 *
 * This used to seed a fake classroom ("Dr. Priya Nair", invented students) so the
 * app looked populated before sign-in. That demo data was the least professional
 * thing on the site, so the starting state is simply empty: the product shows real
 * classrooms or an honest empty state.
 */
export function createInitialStoreState(): ClassroomStoreState {
  return {
    currentUser: {
      id: 'usr_anonymous',
      name: 'Guest',
      email: '',
      role: 'STUDENT',
    },
    rooms: [],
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
