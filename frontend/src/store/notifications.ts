/**
 * One notice model for the classroom.
 *
 * Before this, every message was a string in one state variable that nothing
 * ever cleared: a notice shown once stayed on screen for the rest of the
 * session, a repeated incident produced the same line again and again, and a
 * notice about a recovered problem outlived the recovery.
 *
 * The rules are here, pure and testable:
 *
 * - A notice has a kind, and the kind decides whether it may expire.
 * - Identical unresolved notices are one notice, keyed by `dedupeKey`.
 * - Only notices with a lifetime expire. A data-loss warning never does.
 * - Resolution is explicit: the caller clears the notices the recovery makes
 *   untrue, so a stale warning cannot survive it.
 */

export type NoticeKind =
  /** Ordinary saving and synchronisation. */
  | 'status'
  /** A background recovery succeeded. */
  | 'recovered'
  /** A recoverable connection problem. */
  | 'connection'
  /** A write was refused and the client is acting on it. */
  | 'rejected'
  /** Two edits to the same content; a person must choose. */
  | 'conflict'
  /** Content may be unrecoverable. Never expires on a timer. */
  | 'data-loss'

export interface Notice {
  id: string
  kind: NoticeKind
  message: string
  /** Notices sharing a key collapse into one while unresolved. */
  dedupeKey: string
  createdAt: number
  /** Milliseconds after `createdAt`, or null to stay until resolved. */
  ttlMs: number | null
  dismissible: boolean
}

export interface NoticeState {
  items: readonly Notice[]
}

export const EMPTY_NOTICES: NoticeState = { items: [] }

/** How long each kind survives without being resolved. */
export const NOTICE_TTL_MS: Record<NoticeKind, number | null> = {
  status: 4_000,
  recovered: 6_000,
  connection: 12_000,
  rejected: 8_000,
  // A conflict is a question, not a status line: it stays until answered.
  conflict: null,
  // Never. A warning that disappears on a timer is a warning nobody read.
  'data-loss': null,
}

/** Higher sorts first. Data loss outranks everything. */
const SEVERITY: Record<NoticeKind, number> = {
  'data-loss': 0,
  conflict: 1,
  rejected: 2,
  connection: 3,
  recovered: 4,
  status: 5,
}

export interface NoticeDraft {
  kind: NoticeKind
  message: string
  /** Defaults to the kind plus the message, so a repeated incident is one notice. */
  dedupeKey?: string
  ttlMs?: number | null
  dismissible?: boolean
  id?: string
}

let sequence = 0

function nextId(kind: NoticeKind, now: number): string {
  sequence += 1
  return `${kind}-${now}-${sequence}`
}

/**
 * Add a notice, collapsing an identical unresolved one.
 *
 * Returns the same state object when the notice already exists, so React does
 * not re-render for a duplicate — a reconnect loop must not repaint the board
 * on every attempt.
 */
export function addNotice(
  state: NoticeState,
  draft: NoticeDraft,
  now: number,
): NoticeState {
  const dedupeKey = draft.dedupeKey ?? `${draft.kind}:${draft.message}`
  if (state.items.some((item) => item.dedupeKey === dedupeKey)) return state
  const ttl = draft.ttlMs === undefined ? NOTICE_TTL_MS[draft.kind] : draft.ttlMs
  const notice: Notice = {
    id: draft.id ?? nextId(draft.kind, now),
    kind: draft.kind,
    message: draft.message,
    dedupeKey,
    createdAt: now,
    ttlMs: ttl,
    dismissible: draft.dismissible ?? true,
  }
  return { items: [...state.items, notice] }
}

/** Drop notices whose lifetime has run out. Never touches an open-ended one. */
export function expireNotices(state: NoticeState, now: number): NoticeState {
  const kept = state.items.filter(
    (item) => item.ttlMs === null || now - item.createdAt < item.ttlMs,
  )
  return kept.length === state.items.length ? state : { items: kept }
}

export function dismissNotice(state: NoticeState, id: string): NoticeState {
  const kept = state.items.filter((item) => item.id !== id)
  return kept.length === state.items.length ? state : { items: kept }
}

/** Remove every notice of a kind, or those matching a predicate. */
export function clearNotices(
  state: NoticeState,
  match: NoticeKind | ((notice: Notice) => boolean),
): NoticeState {
  const predicate = typeof match === 'function' ? match : (notice: Notice) => notice.kind === match
  const kept = state.items.filter((notice) => !predicate(notice))
  return kept.length === state.items.length ? state : { items: kept }
}

/** Remove a notice by its dedupe key — the handle a recovery knows about. */
export function clearNoticeKey(state: NoticeState, dedupeKey: string): NoticeState {
  return clearNotices(state, (notice) => notice.dedupeKey === dedupeKey)
}

/** What the UI should show now: expired items gone, most serious first. */
export function visibleNotices(state: NoticeState, now: number): Notice[] {
  return orderedNotices(expireNotices(state, now))
}

/**
 * The same ordering without consulting the clock.
 *
 * Expiry is already applied to the stored state by the ticker, so rendering can
 * be a pure function of state — calling `Date.now()` during render is exactly
 * the impurity React forbids.
 */
export function orderedNotices(state: NoticeState): Notice[] {
  return state.items
    .slice()
    .sort((a, b) => SEVERITY[a.kind] - SEVERITY[b.kind] || a.createdAt - b.createdAt)
}

/** True when nothing needs a person's attention. */
export function hasBlockingNotice(state: NoticeState): boolean {
  return state.items.some(
    (notice) => notice.kind === 'conflict' || notice.kind === 'data-loss',
  )
}
