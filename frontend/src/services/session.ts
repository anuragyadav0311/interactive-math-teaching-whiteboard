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
let storageWritable = true
let abortController = new AbortController()
let channel: BroadcastChannel | null = null
const listeners = new Set<SessionListener>()

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    // Reading the property itself throws SecurityError in some private modes.
    return window.localStorage
  } catch {
    return null
  }
}

function readStorageState(): { ok: true; token: string | null } | { ok: false } {
  const store = storage()
  if (!store) return { ok: false }
  try {
    return { ok: true, token: store.getItem(SESSION_STORAGE_KEY) }
  } catch {
    return { ok: false }
  }
}

function readStoredToken(): string | null {
  const snapshot = readStorageState()
  return snapshot.ok ? snapshot.token : currentToken
}

function writeStoredToken(token: string | null): boolean {
  const store = storage()
  if (!store) return false
  try {
    if (token === null) store.removeItem(SESSION_STORAGE_KEY)
    else store.setItem(SESSION_STORAGE_KEY, token)
    return true
  } catch {
    // A quota or security failure can leave reads working but stale.
    return false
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
      // Include the token so private-storage tabs (where localStorage is
      // unavailable) still converge on one active account per origin.
      channel.postMessage({ type: 'session-changed', reason: nextReason, token: nextToken, stored: storageWritable })
    } catch {
      // A closed channel is equivalent to a tab teardown.
    }
  }
}

function syncFromBroadcast(data: unknown, fallbackReason: SessionChangeReason): void {
  if (!data || typeof data !== 'object') return
  const message = data as { token?: unknown; stored?: boolean }
  if (message.stored === false) storageWritable = false
  if (message.stored === true) {
    // A delayed channel event must not restore an older persisted account over
    // a newer storage event. Read the current generation from storage instead.
    const latest = readStorageState()
    if (latest.ok) {
      storageWritable = true
      transition(latest.token, fallbackReason, false)
      return
    }
  }
  if (typeof message.token === 'string' || message.token === null) {
    if (message.token !== currentToken) {
      transition(message.token, fallbackReason, false)
    }
    return
  }
  syncFromStorage(fallbackReason)
}

function syncFromStorage(remoteReason?: SessionChangeReason): void {
  if (!storageWritable) return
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
        if (event.storageArea !== storage() || !readStorageState().ok) return
        storageWritable = true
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
        syncFromBroadcast(event.data, nextReason)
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
  storageWritable = writeStoredToken(token)
  transition(token, 'login', true)
}

export function clearStoredAuthToken(nextReason: 'logout' | 'expired' = 'logout'): void {
  initialize()
  const hadToken = currentToken !== null || readStoredToken() !== null
  storageWritable = writeStoredToken(null)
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
