import type { LessonScene } from './useLessonSync.ts'

const PREFIX = 'inkplot:recovery:v1:'
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_DRAFTS_PER_OWNER = 5
const MAX_DRAFT_BYTES = 400_000

export interface RecoveryDraft {
  savedAt: number
  roomCode: string
  scene: LessonScene
}

export function recoveryDraftKey(ownerId: string, roomCode: string): string {
  return `${PREFIX}${encodeURIComponent(ownerId)}:${encodeURIComponent(roomCode)}`
}

function defaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function parseKey(key: string): { ownerId: string; roomCode: string } | null {
  if (!key.startsWith(PREFIX)) return null
  const rest = key.slice(PREFIX.length)
  const split = rest.indexOf(':')
  if (split < 0) return null
  return {
    ownerId: decodeURIComponent(rest.slice(0, split)),
    roomCode: decodeURIComponent(rest.slice(split + 1)),
  }
}

function remove(storage: Storage, key: string): void {
  try {
    storage.removeItem(key)
  } catch {
    // Storage may have become unavailable.
  }
}

/** Drop expired drafts and keep only the newest bounded set for this owner. */
export function cleanupRecoveryDrafts(
  ownerId: string,
  storage: Storage | null = defaultStorage(),
  now = Date.now(),
): void {
  if (!storage || !ownerId) return
  const own: Array<{ key: string; savedAt: number }> = []
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (!key) continue
      const parsed = parseKey(key)
      if (!parsed || parsed.ownerId !== ownerId) continue
      const raw = storage.getItem(key)
      if (!raw) continue
      try {
        const data = JSON.parse(raw) as Partial<RecoveryDraft>
        if (typeof data.savedAt !== 'number' || now - data.savedAt > MAX_AGE_MS) {
          remove(storage, key)
          continue
        }
        own.push({ key, savedAt: data.savedAt })
      } catch {
        remove(storage, key)
      }
    }
    own.sort((left, right) => right.savedAt - left.savedAt)
    for (const stale of own.slice(MAX_DRAFTS_PER_OWNER)) remove(storage, stale.key)
  } catch {
    // Best-effort cleanup only.
  }
}

export function saveRecoveryDraft(
  ownerId: string,
  roomCode: string,
  scene: LessonScene,
  storage: Storage | null = defaultStorage(),
  now = Date.now(),
): boolean {
  if (!storage || !ownerId || !roomCode) return false
  const draft: RecoveryDraft = { savedAt: now, roomCode, scene }
  let serialized: string
  try {
    serialized = JSON.stringify(draft)
  } catch {
    return false
  }
  if (serialized.length > MAX_DRAFT_BYTES) return false
  try {
    cleanupRecoveryDrafts(ownerId, storage, now)
    storage.setItem(recoveryDraftKey(ownerId, roomCode), serialized)
    return true
  } catch {
    return false
  }
}

export function loadRecoveryDraft(
  ownerId: string,
  roomCode: string,
  storage: Storage | null = defaultStorage(),
  now = Date.now(),
): RecoveryDraft | null {
  if (!storage || !ownerId || !roomCode) return null
  const key = recoveryDraftKey(ownerId, roomCode)
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<RecoveryDraft>
    if (
      typeof data.savedAt !== 'number' ||
      now - data.savedAt > MAX_AGE_MS ||
      data.roomCode !== roomCode ||
      !data.scene ||
      !Array.isArray(data.scene.elements)
    ) {
      remove(storage, key)
      return null
    }
    return {
      savedAt: data.savedAt,
      roomCode,
      scene: {
        elements: data.scene.elements,
        equations: Array.isArray(data.scene.equations) ? data.scene.equations : [],
        graphs: Array.isArray(data.scene.graphs) ? data.scene.graphs : [],
        graphAnnotations: Array.isArray(data.scene.graphAnnotations)
          ? data.scene.graphAnnotations
          : [],
      },
    }
  } catch {
    remove(storage, key)
    return null
  }
}

export function clearRecoveryDraft(
  ownerId: string,
  roomCode: string,
  storage: Storage | null = defaultStorage(),
): void {
  if (!storage || !ownerId || !roomCode) return
  remove(storage, recoveryDraftKey(ownerId, roomCode))
}
