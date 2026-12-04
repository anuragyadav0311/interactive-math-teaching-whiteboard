import type { UserSession } from '../types/classroom.ts'
import {
  apiRequest,
  clearStoredAuthToken,
  setStoredAuthToken,
} from './api.ts'

interface BackendUser {
  id: string
  name: string
  email: string
  created_at: string
}

interface BackendAuthResponse {
  access_token: string
  token_type: 'bearer'
  user: BackendUser
}

function toUserSession(user: BackendUser): UserSession {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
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
  })
  setStoredAuthToken(data.access_token)
  return toUserSession(data.user)
}

export async function logoutUser(): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/auth/logout', { method: 'POST' })
  } catch {
    // Clear local session even if server is offline
  } finally {
    clearStoredAuthToken()
  }
}

export async function fetchCurrentUser(): Promise<UserSession> {
  const data = await apiRequest<BackendUser>('/auth/me')
  return toUserSession(data)
}
