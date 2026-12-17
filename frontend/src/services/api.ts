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

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
export const LONG_REQUEST_TIMEOUT_MS = 120_000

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
  /** Request deadline in milliseconds; pass null to disable (unload beacons). */
  timeoutMs?: number | null
  /** 'void' accepts an empty success body (204 or empty 200). */
  expect?: 'json' | 'void'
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

function looksLikeHtmlPage(body: string, contentType: string): boolean {
  if (contentType.toLowerCase().includes('text/html')) return true
  const trimmed = body.trimStart().toLowerCase()
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')
}

const HTML_SHELL_MESSAGE =
  'The server returned a web page instead of an API response. Check that the frontend points at the InkPlot backend API.'

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const {
    auth = true,
    signal: callerSignal,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    expect = 'json',
    ...requestOptions
  } = options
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
  let timedOut = false
  let callerAborted = false
  const abortRequest = () => {
    callerAborted = true
    requestController.abort()
  }
  if (callerSignal) {
    if (callerSignal.aborted) abortRequest()
    else callerSignal.addEventListener('abort', abortRequest, { once: true })
  }
  const sessionSignal = getSessionAbortSignal(session.generation)
  const abortForSession = () => requestController.abort()
  if (sessionSignal.aborted) requestController.abort()
  else sessionSignal.addEventListener('abort', abortForSession, { once: true })

  const timer =
    timeoutMs === null
      ? null
      : setTimeout(() => {
          timedOut = true
          requestController.abort()
        }, Math.max(1, timeoutMs))

  let response: Response
  let bodyText = ''
  let mockParsedBody: unknown = null
  let hasMockParsedBody = false
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...requestOptions,
      headers,
      signal: requestController.signal,
    })
    if (response.status !== 204) {
      if (typeof response.text === 'function') {
        bodyText = await response.text()
      } else if (typeof response.json === 'function') {
        mockParsedBody = await response.json()
        hasMockParsedBody = true
      }
    }
  } catch {
    if (!isSessionCurrent(session.generation)) throw new SessionChangedError()
    if (timedOut) {
      throw new ApiError(
        408,
        'The server took too long to respond. Check your connection and try again.',
      )
    }
    if (callerAborted) {
      throw new ApiError(0, 'The request was cancelled.')
    }
    throw new ApiError(
      0,
      'Could not connect. Check your connection and try again.',
    )
  } finally {
    if (timer !== null) clearTimeout(timer)
    callerSignal?.removeEventListener('abort', abortRequest)
    sessionSignal.removeEventListener('abort', abortForSession)
  }

  if (!isSessionCurrent(session.generation)) throw new SessionChangedError()

  if (response.status === 204) {
    return undefined as T
  }

  const contentType = response.headers?.get?.('content-type') ?? ''
  const htmlShell = bodyText.length > 0 && looksLikeHtmlPage(bodyText, contentType)
  let parsedBody: unknown = hasMockParsedBody ? mockParsedBody : null
  let parsed = hasMockParsedBody
  if (!hasMockParsedBody && !htmlShell && bodyText.trim().length > 0) {
    try {
      parsedBody = JSON.parse(bodyText)
      parsed = true
    } catch {
      parsed = false
    }
  }

  if (!isSessionCurrent(session.generation)) throw new SessionChangedError()

  if (!response.ok) {
    if (token && SESSION_REJECTION_STATUSES.has(response.status)) {
      expireStoredAuthToken(session.generation)
    }
    if (htmlShell) {
      throw new ApiError(response.status, HTML_SHELL_MESSAGE, null)
    }
    const message = extractErrorMessage(
      parsed ? parsedBody : null,
      `Request failed with status ${response.status}`,
    )
    throw new ApiError(response.status, message, extractErrorDetail(parsed ? parsedBody : null))
  }

  if (htmlShell) {
    throw new ApiError(502, HTML_SHELL_MESSAGE, null)
  }
  if (expect === 'void' && bodyText.trim().length === 0) {
    return undefined as T
  }
  if (!parsed) {
    if (expect === 'void' && bodyText.trim().length === 0) return undefined as T
    throw new ApiError(
      502,
      'The server returned an invalid response. Please try again.',
      null,
    )
  }
  return parsedBody as T
}
