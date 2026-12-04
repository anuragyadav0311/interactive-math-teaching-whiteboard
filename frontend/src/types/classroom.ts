import type { AdmissionStatus, MemberPermissions } from './permissions.ts'

export type PresenceStatus = 'online' | 'away'

/**
 * ``OPEN`` admits any signed-in account. ``EMAIL_DOMAIN`` also requires a
 * verified address on one of the room's allowed domains.
 *
 * The policy belongs to the room. The same account can be a stranger to one
 * room's rule and welcome in another.
 */
export type JoinDomainPolicy = 'OPEN' | 'EMAIL_DOMAIN'

export interface UserSession {
  id: string
  name: string
  email: string
  /**
   * The address was proved to belong to this account by redeeming a link.
   * Optional because a guest session has no account at all.
   */
  emailVerified?: boolean
  /**
   * Whether this deployment can verify an address at all. A server with no mail
   * relay cannot, and then a host may not turn on a domain restriction: it could
   * not be enforced.
   */
  emailVerificationAvailable?: boolean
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
  /**
   * Host-only detail. The server omits both for anyone but the host, who is the
   * one person for whom they change an admission decision.
   */
  emailVerified?: boolean | null
  domainMatchesPolicy?: boolean | null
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
  joinDomainPolicy: JoinDomainPolicy
  allowedDomains: string[]
}
