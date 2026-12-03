export const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ||
  'http://localhost:8000'

const TOKEN_STORAGE_KEY = 'math-classroom-auth-token-v1'

export class ApiError extends Error {
  status: number
  /**
   * The raw `detail` field from the response body, when there was one.
   *
   * Some endpoints answer with a structured detail (`STALE_LESSON` carries
   * `current_revision`), so callers need more than the human-readable message.
   * Untyped on purpose: each caller narrows it to the shape it expects.
   */
  detail: unknown

  constructor(status: number, message: string, detail: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export function getStoredAuthToken(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setStoredAuthToken(token: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredAuthToken(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

function extractErrorMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback
  const detail = (body as { detail?: unknown }).detail
  if (typeof detail === 'string') return detail
  // Structured details carry their own message; falling back to "status 409"
  // would hide the one sentence that explains the conflict.
  if (detail && typeof detail === 'object') {
    const message = (detail as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: unknown }
    if (typeof first?.msg === 'string') return first.msg
  }
  return fallback
}

function extractErrorDetail(body: unknown): unknown {
  if (!body || typeof body !== 'object') return null
  return (body as { detail?: unknown }).detail ?? null
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredAuthToken()
  const headers = new Headers(options.headers)

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    })
  } catch {
    throw new ApiError(
      0,
      'Cannot reach the classroom backend server. Check that FastAPI is running on port 8000.',
    )
  }

  if (response.status === 204) {
    return undefined as T
  }

  let parsedBody: unknown = null
  try {
    parsedBody = await response.json()
  } catch {
    parsedBody = null
  }

  if (!response.ok) {
    const message = extractErrorMessage(
      parsedBody,
      `Request failed with status ${response.status}`,
    )
    throw new ApiError(response.status, message, extractErrorDetail(parsedBody))
  }

  return parsedBody as T
}
