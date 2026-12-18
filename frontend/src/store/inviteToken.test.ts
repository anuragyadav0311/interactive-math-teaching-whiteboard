import { describe, expect, it } from 'vitest'
import { loginPath, safeContinuation } from '../router/authJourney.ts'
import { parseRoute } from '../router/routes.ts'
import {
  buildInviteUrl,
  extractInviteToken,
  isInvitationToken,
  inviteOriginNotice,
  normalizeRoomCode,
  normalizeRoomIdentifier,
  resolveInviteOrigin,
} from './classroomStore.ts'

// A syntactic fixture only; no signature is generated or used to join a room.
const reusableFormat = 'invc1.26bfd8ec-4e5f-46b1-b6a2-08b07684e20c.1797609600.AbC123_xYz9-QabcdefghijklmnopqrstuvwxyZ123'

/**
 * Invitation tokens are case-sensitive bearer credentials. The room code is a
 * human label and is upper-cased for display. These tests pin the difference:
 * passing a token through room-code normalisation silently corrupts it, which
 * made every invitation link fail to join.
 */
describe('extractInviteToken', () => {
  it('preserves case and punctuation exactly', () => {
    const token = 'AbC-123_xYz-9Q'
    expect(extractInviteToken(token)).toBe(token)
  })

  it('extracts the token from a /join/ link without altering it', () => {
    const token = 'AbC-123_xYz-9Q'
    expect(extractInviteToken(`/join/${token}`)).toBe(token)
  })

  it('extracts the token from an absolute invite URL', () => {
    const token = 'Zz9-_aA'
    expect(extractInviteToken(`https://classroom.example.edu/join/${token}`)).toBe(token)
  })

  it('trims surrounding whitespace from pasted links', () => {
    expect(extractInviteToken('  /join/AbC123  ')).toBe('AbC123')
  })

  it('preserves the complete reusable token from direct and pasted invitation links', () => {
    for (const input of [reusableFormat, `/join/${reusableFormat}`, `https://classroom.example.edu/join/${reusableFormat}`]) {
      const token = extractInviteToken(input)
      expect(token).toBe(reusableFormat)
      expect(isInvitationToken(token)).toBe(true)
    }
  })

  it('refuses room codes, UUIDs and classroom URLs as invitation credentials', () => {
    expect(extractInviteToken('MATH-401')).toBe('')
    expect(extractInviteToken('/classroom/MATH-401')).toBe('')
    expect(extractInviteToken('https://host.example/classroom/26bfd8ec-4e5f-46b1-b6a2-08b07684e20c')).toBe('')
    expect(extractInviteToken('26bfd8ec-4e5f-46b1-b6a2-08b07684e20c')).toBe('')
  })
})

describe('invite links round-trip', () => {
  it('returns the same token that was placed in the link', () => {
    const token = 'AbC-123_xYz'
    expect(extractInviteToken(buildInviteUrl(token))).toBe(token)
  })

  it('round-trips a signed-format reusable invitation without losing any segments', () => {
    expect(extractInviteToken(buildInviteUrl(reusableFormat))).toBe(reusableFormat)
  })

  it('preserves the reusable invitation through the signed-out continuation and join route', () => {
    const origin = 'https://classroom.example.edu'
    const path = `/join/${reusableFormat}`
    const login = new URL(loginPath(path), origin)
    const continuation = safeContinuation(login.searchParams.get('next'), '/dashboard', origin)
    const route = parseRoute(continuation)
    expect(route).toEqual({ name: 'join', roomId: reusableFormat })
    expect(route.name === 'join' && isInvitationToken(extractInviteToken(route.roomId ?? ''))).toBe(true)
  })
})

describe('invitation form token validation', () => {
  it('accepts both issued formats without checking the signature locally', () => {
    expect(isInvitationToken('AbC-123_xYz-9Q')).toBe(true)
    expect(isInvitationToken(reusableFormat)).toBe(true)
  })

  it('rejects incomplete invitations and room references', () => {
    for (const input of ['invc1', 'invc1.26bfd8ec-4e5f-46b1-b6a2-08b07684e20c', 'MATH-401', '/classroom/MATH-401', '/join/MATH-401', 'AbC123']) {
      expect(isInvitationToken(extractInviteToken(input)), input).toBe(false)
    }
  })
})

describe('invitation origin', () => {
  const local = 'http://127.0.0.1:5173'

  it('uses a valid configured site origin and falls back for invalid origins', () => {
    expect(resolveInviteOrigin(local, ' http://192.168.1.20:5173/ ')).toBe('http://192.168.1.20:5173')
    expect(resolveInviteOrigin(local, 'https://class.example.edu/join')).toBe(local)
    expect(resolveInviteOrigin(local, 'https://user@host.example')).toBe(local)
  })

  it('labels private network and loopback links based on both dependencies', () => {
    expect(inviteOriginNotice('http://192.168.1.20:5173', 'http://192.168.1.20:8000')).toMatch(/same network/)
    expect(inviteOriginNotice('https://class.example.edu', 'http://localhost:8000')).toMatch(/only works on this computer/)
    expect(inviteOriginNotice(local, 'https://api.example.edu')).toMatch(/only works on this computer/)
    expect(inviteOriginNotice('https://class.example.edu', 'https://api.example.edu')).toBe('')
  })
})

describe('room-code normalisation is not token normalisation', () => {
  it('would corrupt a mixed-case token', () => {
    // Documents the exact defect: this is why tokens must never be passed
    // through normalizeRoomCode.
    expect(normalizeRoomCode('AbC-123_xYz')).not.toBe('AbC-123_xYz')
  })

  it('still normalises human-entered room codes', () => {
    expect(normalizeRoomCode(' math 401 ')).toBe('MATH-401')
  })
})

describe('room identifiers keep UUID casing', () => {
  const ROOM_ID = '26bfd8ec-4e5f-46b1-b6a2-08b07684e20c'

  it('leaves a UUID room id lower-case so the backend can match it', () => {
    // Regression: /classroom/<uuid> upper-cased the segment, so the room id
    // never matched and the page showed "room not found".
    expect(normalizeRoomIdentifier(ROOM_ID)).toBe(ROOM_ID)
    expect(normalizeRoomIdentifier(`https://host/classroom/${ROOM_ID}`)).toBe(ROOM_ID)
  })

  it('still upper-cases room codes', () => {
    expect(normalizeRoomIdentifier('math-6493')).toBe('MATH-6493')
  })
})
