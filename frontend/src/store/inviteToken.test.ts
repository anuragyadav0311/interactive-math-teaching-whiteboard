import { describe, expect, it } from 'vitest'
import {
  buildInviteUrl,
  extractInviteToken,
  inviteOriginNotice,
  normalizeRoomCode,
  normalizeRoomIdentifier,
  resolveInviteOrigin,
} from './classroomStore.ts'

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
