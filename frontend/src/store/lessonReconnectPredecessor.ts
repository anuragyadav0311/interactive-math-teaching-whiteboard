import type { LessonRecord } from '../types/lesson.ts'
import type { LessonScene } from './useLessonSync.ts'
import { canonicalData } from './lessonIdentity.ts'
import type { RecoveryDraft } from './recoveryDrafts.ts'

type Bag = Record<string, unknown>
const bag = (value: unknown): Bag | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Bag : null
const omit = (value: Bag, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))
const clocks = ['version', 'versionNonce', 'updated']
// The only allowed content change is an exact extension of the same one pen
// stroke. Dimensions and cached pen endpoints derive from its native points;
// all IDs, styles, origins, bindings, other objects/layers, and assets stay exact.
const strokeDerived = [...clocks, 'points', 'pressures', 'width', 'height', 'lastCommittedPoint']
const finitePair = (p: unknown): p is number[] => Array.isArray(p) && p.length === 2 &&
  p.every(x => typeof x === 'number' && Number.isFinite(x))
const prefix = (before: unknown[], after: unknown[]) => before.length <= after.length &&
  canonicalData(before) === canonicalData(after.slice(0, before.length))

export function exactSingleStrokeContinuation(before: LessonScene, after: LessonScene): boolean {
  if (before.elements.length !== after.elements.length ||
      canonicalData(before.equations) !== canonicalData(after.equations) ||
      canonicalData(before.graphs) !== canonicalData(after.graphs) ||
      canonicalData(before.graphAnnotations) !== canonicalData(after.graphAnnotations)) return false
  let extended = false
  for (let i = 0; i < before.elements.length; i++) {
    const old = bag(before.elements[i]), current = bag(after.elements[i])
    if (!old || !current) return false
    if (canonicalData(omit(old, clocks)) === canonicalData(omit(current, clocks))) continue
    if (extended || old.type !== 'freedraw' || current.type !== 'freedraw' ||
        typeof old.id !== 'string' || old.id !== current.id ||
        old.isDeleted !== false || current.isDeleted !== false ||
        typeof old.version !== 'number' || !Number.isSafeInteger(old.version) ||
        typeof current.version !== 'number' || !Number.isSafeInteger(current.version) ||
        current.version <= old.version ||
        !Array.isArray(old.points) || !Array.isArray(current.points) ||
        old.points.length < 2 || current.points.length <= old.points.length ||
        !old.points.every(finitePair) || !current.points.every(finitePair) ||
        !prefix(old.points, current.points) ||
        !Array.isArray(old.pressures) || !Array.isArray(current.pressures) ||
        !old.pressures.every(x => typeof x === 'number' && Number.isFinite(x)) ||
        !current.pressures.every(x => typeof x === 'number' && Number.isFinite(x)) ||
        !prefix(old.pressures, current.pressures) ||
        ![old.width, old.height, current.width, current.height].every(x => typeof x === 'number' && Number.isFinite(x) && x >= 0) ||
        canonicalData(omit(old, strokeDerived)) !== canonicalData(omit(current, strokeDerived))) return false
    extended = true
  }
  return extended
}

export interface ReconnectReceiptScope {
  room: string
  owner: string | null
  continuity: number
  sessionGeneration: number
  recoveryEpoch: string | null
  lastClearRevision: number | null
}
export interface ReconnectPredecessor {
  scope: ReconnectReceiptScope
  requestBase: number
  record: LessonRecord
  signature: string
}

export function continuousReconnectScope(a: ReconnectReceiptScope, b: ReconnectReceiptScope): boolean {
  return !!a.owner && !!a.recoveryEpoch && a.owner === b.owner && a.room === b.room &&
    a.continuity === b.continuity && a.sessionGeneration === b.sessionGeneration &&
    a.recoveryEpoch === b.recoveryEpoch && a.lastClearRevision === b.lastClearRevision
}

/** An earlier ignored 200 is evidence, never authority. Accept its bounded
 * exact successful request/response only; preflight requires a fresh readback. */
export function captureReconnectPredecessor(
  scope: ReconnectReceiptScope, requestBase: number, attemptedSignature: string,
  returnedSignature: string, record: LessonRecord,
): ReconnectPredecessor | null {
  if (!scope.owner || !scope.recoveryEpoch || !Number.isSafeInteger(requestBase) || requestBase < 0 ||
      !Number.isSafeInteger(record.revision) || record.revision !== requestBase + 1 ||
      record.roomCode !== scope.room || !record.id || !record.roomId ||
      record.schemaVersion !== 3 || record.archived || record.missingFileIds.length !== 0 ||
      returnedSignature !== attemptedSignature) return null
  return { scope, requestBase, record, signature: returnedSignature }
}

/** One fresh exact authorized read may prove an old successful predecessor as
 * the latest durable base, only for the same live stroke continuation.
 * Any other revision/content, archive/asset change, scope or intent refuses. */
interface ReconnectReadback {
  currentScope: ReconnectReceiptScope
  currentBase: number
  predecessor: ReconnectPredecessor
  attemptedScene: LessonScene
  attemptedSignature: string
  currentSignature: string
  validLiveAuthority: boolean
  record: LessonRecord | null
  recordSignature: string | null
}

function verifiedPredecessorReadback(input: ReconnectReadback): boolean {
  const old = input.predecessor, record = input.record
  if (!input.validLiveAuthority || !continuousReconnectScope(old.scope, input.currentScope) ||
      input.currentBase !== old.requestBase || input.currentSignature !== input.attemptedSignature ||
      !record || input.recordSignature !== old.signature ||
      record.schemaVersion !== 3 || record.archived || record.missingFileIds.length !== 0 ||
      record.revision !== old.record.revision || record.id !== old.record.id ||
      record.roomId !== old.record.roomId || record.roomCode !== old.record.roomCode ||
      record.title !== old.record.title || record.notes !== old.record.notes ||
      record.createdAt !== old.record.createdAt || record.updatedAt !== old.record.updatedAt) return false
  return true
}

export function authorizeReconnectPredecessor(input: ReconnectReadback): boolean {
  return verifiedPredecessorReadback(input) && exactSingleStrokeContinuation(input.predecessor.record, input.attemptedScene)
}

// Equal full content is a receipt confirmation, never authority for a new PUT.
// In addition to the established identity, compare every editable layer; native
// transport clocks alone are not content. The fresh record is already proven
// to be the exact same predecessor by the common narrow authority check.
const exactEditableScene = (a: LessonScene, b: LessonScene): boolean => {
  const native = (scene: LessonScene) => scene.elements.map(el => {const row=bag(el);return row ? omit(row, clocks) : el})
  return canonicalData(native(a)) === canonicalData(native(b)) &&
    canonicalData(a.equations) === canonicalData(b.equations) &&
    canonicalData(a.graphs) === canonicalData(b.graphs) &&
    canonicalData(a.graphAnnotations) === canonicalData(b.graphAnnotations)
}
export function confirmsReconnectPredecessor(input: ReconnectReadback): boolean {
  return verifiedPredecessorReadback(input) && input.attemptedSignature === input.predecessor.signature &&
    !!input.record && exactEditableScene(input.predecessor.record, input.record) &&
    exactEditableScene(input.record, input.attemptedScene)
}

/** Only an exact immutable own-writer recovery record from the predecessor
 * lifecycle can be retired. A rotated record while the GET was in flight is
 * a different decision, even if its content happens to be equal. */
export function reconnectDraftCandidate(row: RecoveryDraft, scope: ReconnectReceiptScope,
    writer: string, baseRevision: number, rowSignature: string, confirmedSignature: string): boolean {
  return row.formatVersion === 2 && !!scope.owner && !!scope.recoveryEpoch &&
    row.ownerId === scope.owner && row.roomCode === scope.room && row.writer === writer &&
    row.baseRevision === baseRevision && row.epoch === scope.recoveryEpoch &&
    row.lastClearRevision === scope.lastClearRevision && rowSignature === confirmedSignature
}
export function sameReconnectDraftRecord(before: RecoveryDraft, after: RecoveryDraft): boolean {
  return before.key === after.key && before.recordId === after.recordId &&
    canonicalData(before) === canonicalData(after)
}
