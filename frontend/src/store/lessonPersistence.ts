import {lessonWireBody} from './lessonWire.ts'
import { canonicalData, ordered } from './lessonIdentity.ts'
import type { EquationObject } from '../types/board.ts'
import type { AnyGraphSpec, AnyGraphAnnotation } from '../types/graph.ts'
import { graphSignature } from './graphs.ts'
import { annotationSignature } from '../graph/annotations.ts'
import type { LessonSavePayload } from '../types/lesson.ts'

/**
 * Save-state policy for durable lessons.
 *
 * Kept free of React and Excalidraw so the transitions can be tested directly.
 * The one rule that matters most: `saved` is only ever produced by a confirmed
 * server write. Nothing here optimistically claims success.
 */
export type LessonSaveStatus =
  | 'idle'
  | 'loaded'
  | 'pending'
  | 'saving'
  | 'saved'
  | 'incomplete'
  | 'failed'
  | 'conflict'

export interface LessonSaveState {
  status: LessonSaveStatus
  /** Revision of the stored lesson this client is building on. */
  revision: number
  /** Server timestamp of the last confirmed write (or of the loaded copy). */
  lastSavedAt: string | null
  /** Human-readable reason for `failed` / `conflict`. Empty otherwise. */
  message: string
  /** Revision the server reported in a 409; `null` when there is no conflict. */
  conflictRevision: number | null
  /** Referenced image ids the server reports as missing (status `incomplete`). */
  missingFileIds: string[]
}

export function initialLessonSaveState(): LessonSaveState {
  return {
    status: 'idle',
    revision: 0,
    lastSavedAt: null,
    message: '',
    conflictRevision: null,
    missingFileIds: [],
  }
}

export function markLessonLoaded(
  state: LessonSaveState,
  revision: number,
  updatedAt: string | null,
): LessonSaveState {
  return {
    ...state,
    status: 'loaded',
    revision,
    lastSavedAt: updatedAt,
    message: '',
    conflictRevision: null,
    missingFileIds: [],
  }
}

export function markLessonPending(state: LessonSaveState): LessonSaveState {
  // A conflict stays visible until the user resolves it: pretending the board is
  // merely "pending" would hide the fact that saving is blocked.
  if (state.status === 'conflict') return state
  // Returning the same object keeps a repeated notification from re-rendering:
  // Excalidraw calls onChange on every prop sync, so this runs often.
  if (state.status === 'pending') return state
  return { ...state, status: 'pending', message: '' }
}

export function markLessonSaving(state: LessonSaveState): LessonSaveState {
  return { ...state, status: 'saving', message: '' }
}

/**
 * Record a 200 from the server. A save whose board references images the server
 * does not hold yet is *not* "saved": it becomes `incomplete` until the bytes
 * are uploaded and the manifest is acknowledged complete (B-07).
 */
export function markLessonSaved(
  state: LessonSaveState,
  revision: number,
  savedAt: string | null,
  missingFileIds: readonly string[] = [],
): LessonSaveState {
  const missing = [...missingFileIds]
  if (missing.length > 0) {
    return {
      ...state,
      status: 'incomplete',
      revision,
      lastSavedAt: savedAt,
      message: `${missing.length} image${missing.length === 1 ? '' : 's'} not stored on the server yet.`,
      conflictRevision: null,
      missingFileIds: missing,
    }
  }
  return {
    ...state,
    status: 'saved',
    revision,
    lastSavedAt: savedAt,
    message: '',
    conflictRevision: null,
    missingFileIds: [],
  }
}

export function markLessonFailed(
  state: LessonSaveState,
  message: string,
): LessonSaveState {
  return { ...state, status: 'failed', message }
}

export function markLessonConflict(
  state: LessonSaveState,
  currentRevision: number,
  message: string,
): LessonSaveState {
  return {
    ...state,
    status: 'conflict',
    message,
    conflictRevision: currentRevision,
  }
}

export type LessonSaveTone = 'neutral' | 'ok' | 'warn' | 'danger'

export interface LessonSaveDescription {
  label: string
  detail: string
  tone: LessonSaveTone
  /** True while a request is on the wire. */
  isBusy: boolean
  /** Whether the "Save now" control should be offered. */
  canSaveNow: boolean
  /** Whether local work exists that the server does not have. */
  hasUnsavedChanges: boolean
}

/**
 * What the teacher reads.
 *
 * `saved` is deliberately the only label that says "Saved", and it is only
 * reachable through :func:`markLessonSaved` after a 200 from the server.
 */
export function describeLessonSave(state: LessonSaveState): LessonSaveDescription {
  switch (state.status) {
    case 'loaded':
      return {
        label: 'Loaded saved lesson',
        detail:
          state.lastSavedAt !== null
            ? `Revision ${state.revision} · ${state.lastSavedAt}`
            : `Revision ${state.revision}`,
        tone: 'neutral',
        isBusy: false,
        canSaveNow: false,
        hasUnsavedChanges: false,
      }
    case 'pending':
      return {
        label: 'Unsaved changes',
        detail: 'Saving shortly…',
        tone: 'warn',
        isBusy: false,
        canSaveNow: true,
        hasUnsavedChanges: true,
      }
    case 'saving':
      return {
        label: 'Saving…',
        detail: 'Waiting for the server to confirm.',
        tone: 'neutral',
        isBusy: true,
        canSaveNow: false,
        hasUnsavedChanges: true,
      }
    case 'saved':
      return {
        label: 'Saved',
        detail:
          state.lastSavedAt !== null
            ? `Revision ${state.revision} · ${state.lastSavedAt}`
            : `Revision ${state.revision}`,
        tone: 'ok',
        isBusy: false,
        canSaveNow: false,
        hasUnsavedChanges: false,
      }
    case 'incomplete':
      return {
        label: 'Save incomplete — images pending',
        detail:
          state.message || 'Some images on the board are not stored yet.',
        tone: 'warn',
        isBusy: false,
        canSaveNow: true,
        hasUnsavedChanges: true,
      }
    case 'failed':
      return {
        label: 'Save failed',
        detail: state.message || 'The server did not accept the save.',
        tone: 'danger',
        isBusy: false,
        canSaveNow: true,
        hasUnsavedChanges: true,
      }
    case 'conflict':
      return {
        label: 'Save conflict',
        detail:
          state.message ||
          'A newer saved copy exists. Choose which copy to keep.',
        tone: 'danger',
        isBusy: false,
        canSaveNow: false,
        hasUnsavedChanges: true,
      }
    case 'idle':
    default:
      return {
        label: 'Not saved yet',
        detail: 'Changes save automatically.',
        tone: 'neutral',
        isBusy: false,
        canSaveNow: false,
        hasUnsavedChanges: false,
      }
  }
}

/**
 * Whether the board on screen is exactly the copy the server holds.
 *
 * Only `loaded` and `saved` are confirmed by the server: the first is the copy
 * it sent us, the second is a copy it acknowledged writing. Every other state —
 * never saved, an edit waiting to go, a request in flight, a failed write, an
 * unresolved conflict — means the live board can differ from the stored lesson.
 *
 * This is what the PDF export uses to decide whether its page may say "may
 * include unsaved changes". Saying it on a clean export is not a harmless
 * hedge: it tells a teacher the artifact they are about to hand out is not the
 * lesson they saved, when it is.
 */
export function lessonMatchesSavedCopy(state: LessonSaveState): boolean {
  return state.status === 'loaded' || state.status === 'saved'
}

/**
 * Who may write the durable copy.
 *
 * The backend is the authority (host-only: 403 for anyone else), so this gate
 * exists to avoid offering a control that can only fail - and to keep a
 * participant's board from ever entering the save path.
 */
export function canPersistLesson(input: {
  isAuthenticated: boolean
  isOwner: boolean
}): boolean {
  return input.isAuthenticated && input.isOwner
}

/**
 * Build the save payload.
 *
 * Only these fields exist, by construction: cursors, hand raises and presence
 * are separate React state and have no way in. The elements are sent verbatim —
 * the renderer owns their shape, and filtering fields would corrupt a restored
 * board.
 */
export function buildLessonPayload(input: {
  elements: readonly unknown[]
  equations: readonly EquationObject[]
  /**
   * Required, not optional.
   *
   * A save *replaces* the stored graph collection, so a caller that silently
   * omits this writes `[]` and deletes the teacher's graphs. Making it required
   * turns that into a compile error at the call site.
   */
  graphs: readonly AnyGraphSpec[]
  /** Required for exactly the same reason: the save replaces this collection. */
  graphAnnotations: readonly AnyGraphAnnotation[]
  notes?: string
  baseRevision: number
}): LessonSavePayload {
  return {
    elements: [...input.elements],
    equations: input.equations.map((equation) => ({ ...equation })),
    // Copied, not referenced: a save must capture the graph list as it was when
    // the snapshot was taken, not whatever it becomes while the request is open.
    graphs: input.graphs.map((graph) => JSON.parse(JSON.stringify(graph))),
    // Points are copied pair by pair rather than by reference: the annotation
    // overlay appends to the array it is drawing from, and a save that held the
    // same array would serialize whatever it had become by the time the request
    // left.
    graphAnnotations: input.graphAnnotations.map((annotation) => ({
      ...annotation,
      points: annotation.points.map((point) => [point[0], point[1]] as [number, number]),
    })),
    ...(input.notes === undefined ? {} : { notes: input.notes }),
    baseRevision: input.baseRevision,
  }
}

export type LessonRestoreDecision = 'restore' | 'keep-live'

/**
 * Whether to load the saved copy onto the board.
 *
 * The live board wins when it already has content: it is the newer state, and
 * replacing it with the saved copy would erase work the teacher just did. Only
 * an empty live board — the cold-start case this milestone exists for — is
 * restored from the durable copy.
 */
export function decideLessonRestore(input: {
  liveItemCount: number
  lessonItemCount: number
}): LessonRestoreDecision {
  if (input.lessonItemCount === 0) return 'keep-live'
  if (input.liveItemCount > 0) return 'keep-live'
  return 'restore'
}

/**
 * Compatibility helper for callers with an existing native scene version.
 *
 * `sceneVersion` comes from Excalidraw (the caller computes it), equations and
 * annotations use the shared canonical projection. The live board uses the full,
 * cached native projection in createLessonIdentity. This is a change detector,
 * not an ordering mechanism — the server's `revision` orders saves.
 */
export function sceneSignature(
  sceneVersion: number,
  equations: readonly EquationObject[],
  graphs: readonly AnyGraphSpec[] = [],
  annotations: readonly AnyGraphAnnotation[] = [],
): string {
  return ordered([String(sceneVersion), canonicalData(equations), graphSignature(graphs), annotationSignature(annotations)])
}

/**
 * What one save answer is allowed to change.
 *
 * A save request outlives the page state it was made from: the author can keep
 * editing, switch rooms, or leave the page while it is in flight. `saved` is
 * the only answer that may say the stored copy is up to date — an answer whose
 * content is already superseded leaves the state pending so the queued save
 * still runs, and an answer from another room (or another stored copy) changes
 * nothing at all, because its revision says nothing about this one.
 */
export type SaveAnswerDisposition = 'ignore' | 'still-pending' | 'saved'

export function classifySaveAnswer(input: {
  disposed: boolean
  sameRoom: boolean
  sameEpoch: boolean
  savedSignature: string
  currentSignature: string
}): SaveAnswerDisposition {
  if (input.disposed || !input.sameRoom || !input.sameEpoch) return 'ignore'
  if (input.savedSignature !== input.currentSignature) return 'still-pending'
  return 'saved'
}

/** A rejected CAS is not proof of a failed durable edit: another exact
 * request may already have committed it during reconnect. Never authorize a
 * retry here. Accept only a fresh, same-room, current-scope exact receipt. */
export function classifyConflictReadback(input: {
  currentScope: boolean
  expectedRoom: string
  reportedRevision: number
  attemptedSignature: string
  currentSignature: string
  record: { roomCode: string; archived: boolean; schemaVersion: number; revision: number; signature: string } | null
}): 'ignore' | 'conflict' | 'confirmed' {
  if (!input.currentScope) return 'ignore'
  const record = input.record
  if (!record || record.roomCode !== input.expectedRoom || record.archived ||
      record.schemaVersion !== 3 || !Number.isSafeInteger(input.reportedRevision) ||
      input.reportedRevision < 0 || !Number.isSafeInteger(record.revision) ||
      record.revision < 1 || record.revision < input.reportedRevision ||
      record.signature !== input.attemptedSignature || record.signature !== input.currentSignature) {
    return 'conflict'
  }
  return 'confirmed'
}

/**
 * Whether a reported scene should enter the save queue.
 *
 * `queuedSignature` is what was last scheduled, not what was last saved, and it
 * survives a failed attempt on purpose: Excalidraw reports the same scene on
 * every prop sync, so without this a failed save would be re-queued by the very
 * render that displayed "Save failed", and the message would flicker away.
 * New content always queues; retrying identical content is an explicit action.
 */
export function shouldQueueSave(input: {
  signature: string
  lastSavedSignature: string | null
  queuedSignature: string | null
}): boolean {
  if (input.signature === input.lastSavedSignature) return false
  if (input.signature === input.queuedSignature) return false
  return true
}

/**
 * Whether an incoming live snapshot must be ignored.
 *
 * Right after a saved lesson is restored, the live room can still report the
 * empty board it had before the restore reached it. Applying that snapshot would
 * wipe the work that was just recovered, so empty snapshots are ignored for a
 * bounded window. A snapshot with content always ends the window — that is the
 * live room catching up, not a loss.
 */
export function shouldIgnoreSnapshot(input: {
  incomingCount: number
  restoreGuardUntil: number
  now: number
}): boolean {
  return input.incomingCount === 0 && input.restoreGuardUntil > input.now
}

/** Boards larger than this are not sent with `keepalive` on page unload. */
export const MAX_KEEPALIVE_PAYLOAD_BYTES = 60_000

export function canSendKeepalive(payload: LessonSavePayload): boolean {
  try {
    return new TextEncoder().encode(JSON.stringify(lessonWireBody(payload))).byteLength <= MAX_KEEPALIVE_PAYLOAD_BYTES
  } catch {
    return false
  }
}
