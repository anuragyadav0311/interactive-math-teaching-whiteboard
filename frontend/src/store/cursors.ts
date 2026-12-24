/**
 * Live cursor bookkeeping for named cursors.
 *
 * Cursors are a live signal, never data: they are relayed by the server, held
 * only in memory here, and dropped after a short idle window. Nothing in this
 * module is persisted or written to storage.
 */

export interface CursorPointer {
  x: number
  y: number
  graphId?: string
  erasing?: boolean
}
export interface CursorTrailPoint { x: number; y: number; at: number }
export interface LiveCursor extends CursorPointer {
  userId: string
  userName: string
  /** Short, purely local trace of accepted samples during a held eraser. */
  eraseTrail?: readonly CursorTrailPoint[]
  /** Local receive time, used only for the idle timeout. */
  updatedAt: number
}

export type CursorMap = Readonly<Record<string, LiveCursor>>

/** How long a cursor stays visible after its last update. */
export const CURSOR_TTL_MS = 5_000

/** Minimum gap between outbound cursor frames. */
export const CURSOR_SEND_INTERVAL_MS = 80
export const ERASER_TRAIL_TTL_MS = 900
export const ERASER_TRAIL_MAX_POINTS = 12

/**
 * Stable per-participant colour. Derived from the user id so every client shows
 * the same person in the same colour without the server having to send one.
 */
const CURSOR_COLORS = [
  '#e11d48',
  '#0ea5e9',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
] as const

export function cursorColorFor(userId: string): string {
  let hash = 0
  for (let index = 0; index < userId.length; index += 1) {
    hash = (hash * 31 + userId.charCodeAt(index)) | 0
  }
  return CURSOR_COLORS[Math.abs(hash) % CURSOR_COLORS.length]
}

export function upsertCursor(map: CursorMap, cursor: LiveCursor): CursorMap {
  const previous = map[cursor.userId]
  if (!cursor.erasing) return { ...map, [cursor.userId]: cursor }
  const trail = previous?.erasing && previous.graphId === cursor.graphId
    ? (previous.eraseTrail ?? []).filter(point => cursor.updatedAt - point.at <= ERASER_TRAIL_TTL_MS)
    : []
  const point = { x: cursor.x, y: cursor.y, at: cursor.updatedAt }
  return { ...map, [cursor.userId]: { ...cursor, eraseTrail: [...trail, point].slice(-ERASER_TRAIL_MAX_POINTS) } }
}

/** Permission or gesture loss retires only this transient trail, not the cursor. */
export function clearEraserTrails(map: CursorMap, match: (userId: string) => boolean): CursorMap {
  let next: Record<string, LiveCursor> | null = null
  for (const cursor of Object.values(map)) {
    if (!match(cursor.userId) || !cursor.erasing) continue
    next ??= { ...map }
    next[cursor.userId] = { ...cursor, erasing: false, eraseTrail: undefined }
  }
  return next ?? map
}

export function removeCursor(map: CursorMap, userId: string): CursorMap {
  if (!(userId in map)) return map
  const next = { ...map }
  delete next[userId]
  return next
}

/**
 * Drop cursors that have not moved recently.
 *
 * A participant who closes their laptop never sends a "leave" frame, so the
 * idle timeout is what actually clears them.
 */
export function pruneCursors(
  map: CursorMap,
  now: number,
  ttlMs: number = CURSOR_TTL_MS,
): CursorMap {
  const stale = Object.values(map).filter((cursor) => now - cursor.updatedAt > ttlMs)
  const clean = clearEraserTrails(map, id => now - map[id].updatedAt > ERASER_TRAIL_TTL_MS)
  if (stale.length === 0) return clean
  const next = { ...clean }
  for (const cursor of stale) delete next[cursor.userId]
  return next
}

/** Whether enough time has passed to send another cursor frame. */
export function shouldSendCursor(
  lastSentAt: number,
  now: number,
  intervalMs: number = CURSOR_SEND_INTERVAL_MS,
): boolean {
  return now - lastSentAt >= intervalMs
}

/** Drop cursors for participants who are no longer connected. */
export function retainOnlineCursors(
  map: CursorMap,
  onlineUserIds: readonly string[],
): CursorMap {
  const online = new Set(onlineUserIds)
  const offline = Object.keys(map).filter((userId) => !online.has(userId))
  if (offline.length === 0) return map
  const next = { ...map }
  for (const userId of offline) delete next[userId]
  return next
}
