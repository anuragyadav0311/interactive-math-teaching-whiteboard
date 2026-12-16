export const SESSION_STORAGE_KEY = 'math-classroom-auth-token-v1'
export const SESSION_CHANNEL_NAME = 'math-classroom-session-v1'

export type SessionChangeReason =
  | 'initial'
  | 'login'
  | 'logout'
  | 'expired'
  | 'remote'

export interface SessionSnapshot {
  token: string | null
  generation: number
  reason: SessionChangeReason
}

type SessionListener = (snapshot: SessionSnapshot) => void

let initialized = false
let currentToken: string | null = null
let generation = 0
let reason: SessionChangeReason = 'initial'
let abortController = new AbortController()
let channel: BroadcastChannel | null = null
const listeners = new Set<SessionListener>()

function storageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function readStoredToken(): string | null {
  if (!storageAvailable()) return currentToken
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY)
  } catch {
    return currentToken
  }
}

function writeStoredToken(token: string | null): void {
  if (!storageAvailable()) return
  try {
    if (token === null) window.localStorage.removeItem(SESSION_STORAGE_KEY)
    else window.localStorage.setItem(SESSION_STORAGE_KEY, token)
  } catch {
    // Storage can be unavailable in private modes; the in-memory identity stays.
  }
}

function notify(): void {
  const snapshot: SessionSnapshot = {
    token: currentToken,
    generation,
    reason,
  }
  for (const listener of [...listeners]) {
    try {
      listener(snapshot)
    } catch {
      // One subscriber must not stop the other tabs/components from updating.
    }
  }
}

function transition(
  nextToken: string | null,
  nextReason: SessionChangeReason,
  broadcast: boolean,
): void {
  if (nextToken === currentToken) return
  generation += 1
  currentToken = nextToken
  reason = nextReason
  abortController.abort()
  abortController = new AbortController()
  notify()
  if (broadcast && channel) {
    try {
      channel.postMessage({ type: 'session-changed', reason: nextReason })
    } catch {
      // A closed channel is equivalent to a tab teardown.
    }
  }
}

function syncFromStorage(remoteReason?: SessionChangeReason): void {
  const stored = readStoredToken()
  if (stored !== currentToken) {
    transition(stored, remoteReason ?? 'remote', false)
  }
}

function initialize(): void {
  if (initialized) return
  initialized = true
  currentToken = readStoredToken()
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === SESSION_STORAGE_KEY || event.key === null) {
        syncFromStorage('remote')
      }
    })
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(SESSION_CHANNEL_NAME)
      channel.onmessage = (event: MessageEvent) => {
        if (event.data?.type !== 'session-changed') return
        const nextReason: SessionChangeReason =
          event.data.reason === 'expired' ? 'expired' : 'remote'
        syncFromStorage(nextReason)
      }
    } catch {
      channel = null
    }
  }
}

export function getSessionSnapshot(): SessionSnapshot {
  initialize()
  // Reading first keeps every HTTP call on the same identity even before the
  // asynchronous storage event from another tab has been delivered.
  syncFromStorage('remote')
  return { token: currentToken, generation, reason }
}

export function getStoredAuthToken(): string | null {
  return getSessionSnapshot().token
}

export function getSessionGeneration(): number {
  return getSessionSnapshot().generation
}

export function isSessionCurrent(sessionGeneration: number): boolean {
  initialize()
  syncFromStorage('remote')
  return sessionGeneration === generation
}

export function getSessionAbortSignal(sessionGeneration?: number): AbortSignal {
  initialize()
  if (sessionGeneration !== undefined && sessionGeneration !== generation) {
    const stale = new AbortController()
    stale.abort()
    return stale.signal
  }
  return abortController.signal
}

export function setStoredAuthToken(token: string): void {
  initialize()
  if (token === currentToken) return
  writeStoredToken(token)
  transition(token, 'login', true)
}

export function clearStoredAuthToken(nextReason: 'logout' | 'expired' = 'logout'): void {
  initialize()
  const hadToken = currentToken !== null || readStoredToken() !== null
  writeStoredToken(null)
  if (hadToken) transition(null, nextReason, true)
}

export function expireStoredAuthToken(sessionGeneration?: number): void {
  initialize()
  if (sessionGeneration !== undefined && sessionGeneration !== generation) return
  if (currentToken === null) return
  clearStoredAuthToken('expired')
}

export function subscribeSession(listener: SessionListener): () => void {
  initialize()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
