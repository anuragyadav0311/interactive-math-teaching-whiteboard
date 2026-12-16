import type { UserSession } from '../types/classroom.ts'
import {
  apiRequest,
  clearStoredAuthToken,
  getStoredAuthToken,
  setStoredAuthToken,
} from './api.ts'

interface BackendUser {
  id: string
  name: string
  email: string
  created_at: string
  email_verified: boolean
  email_verified_at: string | null
  /** Deployment-wide, not personal: can this server prove a mailbox at all. */
  email_verification_available: boolean
}

interface BackendAuthResponse {
  access_token: string
  token_type: 'bearer'
  user: BackendUser
}

export type DeliveryMode = 'smtp' | 'console' | 'disabled'

export interface VerificationRequestResult {
  status: 'sent' | 'already_verified'
  delivery: DeliveryMode
  expires_in: number
}

export interface VerificationConfirmResult {
  status: 'verified' | 'invalid' | 'expired' | 'already_verified'
  user: BackendUser | null
}

function toUserSession(user: BackendUser): UserSession {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.email_verified,
    emailVerificationAvailable: user.email_verification_available,
  }
}

export async function registerUser(input: {
  name: string
  email: string
  password: string
}): Promise<UserSession> {
  // Registration creates a plain account. There is no role to choose, and any
  // account can host a room by creating one.
  const data = await apiRequest<BackendAuthResponse>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
    auth: false,
  })
  setStoredAuthToken(data.access_token)
  return toUserSession(data.user)
}

export async function loginUser(input: {
  email: string
  password: string
}): Promise<UserSession> {
  const data = await apiRequest<BackendAuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
    auth: false,
  })
  setStoredAuthToken(data.access_token)
  return toUserSession(data.user)
}

export async function logoutUser(): Promise<boolean> {
  const token = getStoredAuthToken()
  try {
    await apiRequest<{ ok: boolean }>('/auth/logout', { method: 'POST' })
    return true
  } catch {
    return false
  } finally {
    // If another tab signed in while this request was in flight, that new
    // session must survive the old tab's logout completion.
    if (getStoredAuthToken() === token) clearStoredAuthToken()
  }
}

export async function fetchCurrentUser(): Promise<UserSession> {
  const data = await apiRequest<BackendUser>('/auth/me')
  return toUserSession(data)
}

export async function updateDisplayName(name: string): Promise<UserSession> {
  const data = await apiRequest<BackendUser>('/auth/me', {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })
  return toUserSession(data)
}

/**
 * Ask the server to send a fresh verification link.
 *
 * The link itself never comes back in the response: handing the token to an
 * HTTP client would put it in proxy logs and browser history. In development the
 * server prints it to its own console instead.
 */
export async function requestEmailVerification(): Promise<VerificationRequestResult> {
  return apiRequest<VerificationRequestResult>('/auth/email/verification', {
    method: 'POST',
  })
}

/** Redeem a link. Signing in is optional: the token is the credential. */
export async function confirmEmailVerification(
  token: string,
): Promise<VerificationConfirmResult> {
  return apiRequest<VerificationConfirmResult>('/auth/email/verify', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
}
