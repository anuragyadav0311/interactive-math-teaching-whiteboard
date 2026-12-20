/**
 * Undo/redo for graph edits, deliberately separate from Excalidraw's history.
 *
 * Why not reuse Excalidraw's undo? Because a graph is not a scene element. It
 * lives in its own versioned store, is written to the server as a graph update,
 * and never enters `elements`. Pushing graph changes into Excalidraw's history
 * would mean either (a) inventing invisible scene elements to carry them, which
 * corrupts the saved scene, or (b) intercepting the global Cmd+Z, which is what
 * the requirement forbids: a teacher undoing a stroke must not silently revert a
 * graph, and vice versa.
 *
 * So this module owns a small, per-graph history and returns an *action* rather
 * than mutating anything. The caller applies the action through the same paths a
 * normal edit uses, which is what keeps revisions, autosave and the socket
 * consistent. Nothing here touches React, the DOM or the network.
 */

import { isGraphSpec, isScene3DSpec, type AnyGraphSpec } from '../types/graph.ts'

export interface GraphHistoryEntry {
  graphId: string
  /** The graph as it was before the edit; `null` when it did not exist yet. */
  before: AnyGraphSpec | null
  /** The graph as it was after the edit; `null` when the edit deleted it. */
  after: AnyGraphSpec | null
  /** Shown in the control's title, so an undo says what it will undo. */
  label: string
  /** Proof of the last accepted delete, scoped to its room lifetime. */
  deletionOperationId?: string
  /** A destructive replay must not erase marks changed since restoration. */
  restoredAnnotationRevision?: number
  restoredGraphObjectRevision?: number
}

export interface GraphHistory {
  past: GraphHistoryEntry[]
  future: GraphHistoryEntry[]
}

/** What applying an undo/redo should do. Applied by the caller, not here. */
export type GraphHistoryAction =
  | { type: 'update'; graphId: string; spec: AnyGraphSpec }
  | { type: 'create'; graphId: string; spec: AnyGraphSpec; deletionOperationId?: string }
  | { type: 'delete'; graphId: string; restoredAnnotationRevision?: number; restoredGraphObjectRevision?: number }

export const EMPTY_HISTORY: GraphHistory = { past: [], future: [] }

/**
 * Bounded so a long session cannot grow without limit. The oldest entry is
 * dropped first, which is what a text editor does too.
 */
export const MAX_HISTORY = 50

export function canUndo(history: GraphHistory): boolean {
  return history.past.length > 0
}

export function canRedo(history: GraphHistory): boolean {
  return history.future.length > 0
}

/** The label of the edit an undo would revert, for the button title. */
export function undoLabel(history: GraphHistory): string | null {
  const entry = history.past[history.past.length - 1]
  return entry ? entry.label : null
}

export function redoLabel(history: GraphHistory): string | null {
  const entry = history.future[history.future.length - 1]
  return entry ? entry.label : null
}

/**
 * Record an edit. A no-op edit (the spec did not actually change) is dropped, so
 * pressing Undo after a click that changed nothing does not appear to do
 * nothing.
 */
export function recordEntry(
  history: GraphHistory,
  entry: GraphHistoryEntry,
): GraphHistory {
  if (sameGraphContent(entry.before, entry.after)) return history
  const past = [...history.past, entry]
  return {
    past: past.length > MAX_HISTORY ? past.slice(past.length - MAX_HISTORY) : past,
    // A fresh edit invalidates the redo branch, exactly like a text editor.
    future: [],
  }
}

export interface GraphHistoryReplay {
  history: GraphHistory
  action: GraphHistoryAction
  label: string
}

export function undo(history: GraphHistory): GraphHistoryReplay | null {
  const entry = history.past[history.past.length - 1]
  if (!entry) return null
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, entry],
    },
    action: actionFor(entry, 'before'),
    label: entry.label,
  }
}

export function redo(history: GraphHistory): GraphHistoryReplay | null {
  const entry = history.future[history.future.length - 1]
  if (!entry) return null
  return {
    history: {
      past: [...history.past, entry],
      future: history.future.slice(0, -1),
    },
    action: actionFor(entry, 'after'),
    label: entry.label,
  }
}

/** Update only the entry moved by this confirmed replay, never older edits. */
export function confirmHistoryReplay(
  replay: GraphHistoryReplay, direction: 'undo' | 'redo',
  receipt: Pick<GraphHistoryEntry, 'deletionOperationId' | 'restoredAnnotationRevision' | 'restoredGraphObjectRevision'>,
): GraphHistory {
  const key = direction === 'undo' ? 'future' : 'past'
  const entries = replay.history[key]
  const entry = entries[entries.length - 1]
  return { ...replay.history, [key]: [...entries.slice(0, -1), { ...entry, ...receipt }] }
}

/**
 * Forget a graph's history.
 *
 * Called when the server replaces a graph: once somebody else has changed it,
 * "undo my last edit to it" no longer describes a well-defined state, and
 * replaying an old snapshot over their work would be a silent overwrite. The
 * entry is dropped rather than retargeted, so Undo never does something the
 * teacher did not ask for.
 */
export function dropGraphHistory(history: GraphHistory, graphId: string): GraphHistory {
  const past = history.past.filter((entry) => entry.graphId !== graphId)
  const future = history.future.filter((entry) => entry.graphId !== graphId)
  if (past.length === history.past.length && future.length === history.future.length) {
    return history
  }
  return { past, future }
}

/** Forget everything, e.g. when a lesson is reopened or the room changes. */
export function clearHistory(): GraphHistory {
  return EMPTY_HISTORY
}

function actionFor(
  entry: GraphHistoryEntry,
  direction: 'before' | 'after',
): GraphHistoryAction {
  const target = direction === 'before' ? entry.before : entry.after
  if (target) {
    // Undoing a deletion or redoing a creation starts from no object.
    // Recreate through the normal authorized path, not an update of a missing id.
    const other = direction === 'before' ? entry.after : entry.before
    return other === null
      ? {
          type: 'create', graphId: entry.graphId, spec: target,
          ...(entry.deletionOperationId ? { deletionOperationId: entry.deletionOperationId } : {}),
        }
      : { type: 'update', graphId: entry.graphId, spec: target }
  }
  return {
    type: 'delete', graphId: entry.graphId,
    ...(entry.restoredAnnotationRevision === undefined ? {} : {
      restoredAnnotationRevision: entry.restoredAnnotationRevision,
      restoredGraphObjectRevision: entry.restoredGraphObjectRevision,
    }),
  }
}

// Server JSON equality does not depend on key insertion order. Preserve array
// order (object and construction order are editable) and omit undefined keys
// in the same way the wire encoder does.
function sameJsonTree(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((item, index) => sameJsonTree(item, b[index]))
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left).filter(key => left[key] !== undefined)
  return keys.length === Object.keys(right).filter(key => right[key] !== undefined).length &&
    keys.every(key => Object.hasOwn(right, key) && sameJsonTree(left[key], right[key]))
}

/**
 * Structural comparison of the parts an edit can change.
 *
 * `meta` is deliberately ignored: a save that only differs by revision or
 * timestamp is the same graph as far as the board, the server's no-op check and
 * the undo stack are concerned.
 */
export function sameGraphContent(a: AnyGraphSpec | null, b: AnyGraphSpec | null): boolean {
  if (a === null || b === null) return a === b
  if (a.id !== b.id || a.schemaVersion !== b.schemaVersion || a.kind !== b.kind) return false
  if (isGraphSpec(a) && isGraphSpec(b)) {
    return JSON.stringify(a.definition) === JSON.stringify(b.definition) &&
      JSON.stringify(a.placement) === JSON.stringify(b.placement) &&
      JSON.stringify(a.view) === JSON.stringify(b.view)
  }
  if (isScene3DSpec(a) && isScene3DSpec(b)) {
    return sameJsonTree(a.definition, b.definition) && sameJsonTree(a.placement, b.placement)
  }
  return true // An unsupported historical graph is not editable.
}
