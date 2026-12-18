import type { ClassroomRoom, RoomMember, UserSession } from '../types/classroom.ts'
import {
  DEFAULT_PARTICIPANT_PERMISSIONS,
  HOST_PERMISSIONS,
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

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LEGACY_INVITATION_PATTERN = /^[A-Za-z0-9_-]{8,200}$/
const REUSABLE_INVITATION_PATTERN = /^invc1\.[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.\d+\.[A-Za-z0-9_-]+$/

export function normalizeRoomCode(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''

  // Support pasting a full shareable URL like https://host/join/MATH-401 or /classroom/MATH-401
  const urlMatch = trimmed.match(/\/(?:join|classroom)\/([A-Za-z0-9_-]+)/i)
  const rawCode = urlMatch?.[1] ?? trimmed
  return decodeURIComponent(rawCode).trim().toUpperCase().replace(/\s+/g, '-')
}

// A room can be addressed by its code or its id (both appear in /classroom/…).
// Codes are case-insensitive and upper-cased; ids are case-sensitive UUIDs, so
// upper-casing one turns a valid room id into a missing room.
export function normalizeRoomIdentifier(input: string): string {
  const code = normalizeRoomCode(input)
  return UUID_PATTERN.test(code) ? code.toLowerCase() : code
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
export function isRoomReferenceNotInvitation(input: string): boolean {
  const trimmed = input.trim()
  return (
    /^MATH-\d+$/i.test(trimmed) ||
    UUID_PATTERN.test(trimmed) ||
    /\/classroom\//i.test(trimmed)
  )
}

export function extractInviteToken(input: string): string {
  const trimmed = input.trim()
  if (!trimmed || isRoomReferenceNotInvitation(trimmed)) return ''
  if (!trimmed.startsWith('/') && !/^https?:\/\//i.test(trimmed)) return trimmed

  try {
    const url = new URL(trimmed, 'https://invitation.invalid')
    const match = url.pathname.match(/^\/join\/([^/]+)\/?$/i)
    if (!match) return ''
    const token = decodeURIComponent(match[1])
    return isRoomReferenceNotInvitation(token) ? '' : token
  } catch {
    return ''
  }
}

/** Accept the two invitation formats issued by the backend. The backend checks validity. */
export function isInvitationToken(token: string): boolean {
  return token.length <= 200 && !isRoomReferenceNotInvitation(token) &&
    (REUSABLE_INVITATION_PATTERN.test(token) || LEGACY_INVITATION_PATTERN.test(token))
}

export function resolveInviteOrigin(current: string, configured?: string): string {
  if (!configured?.trim()) return current
  try {
    const url = new URL(configured.trim())
    if (['http:', 'https:'].includes(url.protocol) && url.pathname === '/' &&
        !url.username && !url.password && !url.search && !url.hash) return url.origin
  } catch {
    // Fall back to the current site if the configured origin is malformed.
  }
  return current
}

export function isLocalOnlyInviteHost(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' ||
    host === '[::]' || host.startsWith('127.') || host === '0.0.0.0'
}

export function inviteOriginNotice(origin: string, apiBase: string): string {
  const host = new URL(origin).hostname
  const apiHost = new URL(apiBase, origin).hostname
  if (isLocalOnlyInviteHost(host) || isLocalOnlyInviteHost(apiHost)) {
    return 'This link only works on this computer. For other devices, open the app at its network address.'
  }
  const localNetwork = (name: string) => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|\[(?:fc|fd|fe80))|\.local$/i.test(name)
  if (localNetwork(host) || localNetwork(apiHost)) {
    return 'Local network link. Participants need access to the same network.'
  }
  return ''
}

export function buildInviteUrl(token: string): string {
  const current = typeof window === 'undefined' ? '' : window.location.origin
  const origin = resolveInviteOrigin(current, import.meta.env.VITE_INVITE_ORIGIN)
  return `${origin}/join/${encodeURIComponent(token)}`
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
    },
    rooms: [],
  }
}

/** A member as it may appear in storage written by an older build. */
type StoredMember = Omit<RoomMember, 'isHost'> & { isHost?: boolean }

export function loadStoreState(): ClassroomStoreState {
  if (typeof window === 'undefined') {
    return createInitialStoreState()
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return createInitialStoreState()
    const parsed = JSON.parse(raw) as {
      currentUser?: UserSession
      rooms?: Array<Omit<ClassroomRoom, 'members'> & { members: StoredMember[] }>
    }
    if (!parsed.currentUser || !Array.isArray(parsed.rooms)) {
      return createInitialStoreState()
    }
    return {
      currentUser: parsed.currentUser,
      rooms: parsed.rooms.map((room) => ({
        ...room,
        // Storage written before rooms had a join policy cannot have had one.
        // Reading it as OPEN is what those rooms were, not a guess.
        joinDomainPolicy: room.joinDomainPolicy ?? 'OPEN',
        allowedDomains: room.allowedDomains ?? [],
        members: room.members.map((member) => ({
          ...member,
          // Storage from before role-neutral accounts holds ``role`` instead of
          // ``isHost``. Ownership of the room is the only correct reading, and
          // the room record already carries it.
          isHost: member.isHost ?? member.userId === room.ownerId,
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

/**
 * Build a membership for optimistic local state.
 *
 * Host status is passed in rather than derived from the person, because the same
 * account can be a host in one room and a participant in another. A host is
 * admitted with full permissions; anyone else starts waiting, able to watch and
 * point but not to edit.
 */
export function buildMember(
  roomId: string,
  user: { id: string; name: string },
  { isHost = false }: { isHost?: boolean } = {},
): RoomMember {
  return {
    id: makeId('mem'),
    roomId,
    userId: user.id,
    name: user.name,
    isHost,
    admissionStatus: isHost ? 'ADMITTED' : 'WAITING',
    status: 'online',
    permissions: isHost
      ? { ...HOST_PERMISSIONS }
      : { ...DEFAULT_PARTICIPANT_PERMISSIONS },
    joinedAt: new Date().toISOString(),
  }
}

export function pickNextDemoParticipantName(existingMembers: RoomMember[]): string {
  const existingNames = new Set(existingMembers.map((m) => m.name))
  const unused = SAMPLE_USERS.find((name) => !existingNames.has(name))
  if (unused) return unused
  return `Student ${existingMembers.length}`
}

/**
 * Apply the server's own answer about this connection's standing.
 *
 * Every BOARD_SNAPSHOT carries it, so this runs on every connect. It is the
 * recovery path for a permission change that happened while this client had no
 * socket: without it the badge would keep whatever it last heard until some
 * unrelated presence frame happened to refresh the roster.
 *
 * The block is authoritative, so it is applied as given - it is never merged
 * with the local flags. A member the room does not know about is left alone;
 * the roster refresh is what adds people, and inventing a row here would put a
 * member on the board that the server never admitted.
 */
export function applyViewerToRoom(
  room: ClassroomRoom,
  viewer: {
    userId: string
    isHost: boolean
    canWrite: boolean
    canHighlight: boolean
  },
): ClassroomRoom {
  if (!room.members.some((member) => member.userId === viewer.userId)) return room
  return {
    ...room,
    members: room.members.map((member) =>
      member.userId === viewer.userId
        ? {
            ...member,
            isHost: viewer.isHost,
            permissions: {
              ...member.permissions,
              canWrite: viewer.canWrite,
              canHighlight: viewer.canHighlight,
            },
          }
        : member,
    ),
  }
}

export function createUserId(): string {
  return makeId('usr')
}
