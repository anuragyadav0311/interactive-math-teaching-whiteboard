import {
  expireStoredAuthToken,
  getSessionAbortSignal,
  getSessionSnapshot,
  isSessionCurrent,
} from './session.ts'

export { clearStoredAuthToken, getStoredAuthToken, setStoredAuthToken } from './session.ts'

// An authenticated request answered with a rejected credential ends the stored
// session for that generation; other failures keep it intact.
const SESSION_REJECTION_STATUSES: ReadonlySet<number> = new Set([401])

export const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ||
  (import.meta.env.DEV ? 'http://localhost:8000' : '')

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

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

export function isConflictError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409
}

/**
 * The account changed while this request was in flight. Callers must ignore its
 * result instead of writing it into the newly authenticated session.
 */
export class SessionChangedError extends Error {
  constructor() {
    super('The signed-in account changed before this request finished.')
    this.name = 'SessionChangedError'
  }
}

export interface ApiRequestOptions extends RequestInit {
  auth?: boolean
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
  options: ApiRequestOptions = {},
): Promise<T> {
  const { auth = true, signal: callerSignal, ...requestOptions } = options
  const session = getSessionSnapshot()
  const token = auth ? session.token : null
  const headers = new Headers(requestOptions.headers)

  if (requestOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const requestController = new AbortController()
  const abortRequest = () => requestController.abort()
  if (callerSignal) {
    if (callerSignal.aborted) requestController.abort()
    else callerSignal.addEventListener('abort', abortRequest, { once: true })
  }
  const sessionSignal = getSessionAbortSignal(session.generation)
  if (sessionSignal.aborted) requestController.abort()
  else sessionSignal.addEventListener('abort', abortRequest, { once: true })

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...requestOptions,
      headers,
      signal: requestController.signal,
    })
  } catch {
    if (!isSessionCurrent(session.generation)) throw new SessionChangedError()
    throw new ApiError(
      0,
      'Could not connect. Check your connection and try again.',
    )
  } finally {
    callerSignal?.removeEventListener('abort', abortRequest)
    sessionSignal.removeEventListener('abort', abortRequest)
  }

  if (!isSessionCurrent(session.generation)) throw new SessionChangedError()

  if (response.status === 204) {
    return undefined as T
  }

  let parsedBody: unknown = null
  try {
    parsedBody = await response.json()
  } catch {
    parsedBody = null
  }

  if (!isSessionCurrent(session.generation)) throw new SessionChangedError()

  if (!response.ok) {
    if (token && SESSION_REJECTION_STATUSES.has(response.status)) {
      expireStoredAuthToken(session.generation)
    }
    const message = extractErrorMessage(
      parsedBody,
      `Request failed with status ${response.status}`,
    )
    throw new ApiError(response.status, message, extractErrorDetail(parsedBody))
  }

  return parsedBody as T
}
