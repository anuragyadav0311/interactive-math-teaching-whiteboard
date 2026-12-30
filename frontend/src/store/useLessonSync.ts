import {emptyScene, hasStoredContent, planLessonRecovery, type LayerName, type RecoveryEvidence} from './lessonRecoveryPlan.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchRoomLesson,
  isLessonConflict,
  saveRoomLesson,
} from '../services/lessons.ts'
import type { EquationObject } from '../types/board.ts'
import type { AnyGraphSpec, AnyGraphAnnotation } from '../types/graph.ts'
import type { LessonRecord } from '../types/lesson.ts'
import { SessionChangedError } from '../services/api.ts'
import { getSessionGeneration, isSessionCurrent, subscribeSession } from '../services/session.ts'
import {
  authorizeReconnectPredecessor, captureReconnectPredecessor, continuousReconnectScope,
  confirmsReconnectPredecessor, reconnectDraftCandidate, sameReconnectDraftRecord,
  type ReconnectPredecessor, type ReconnectReceiptScope,
} from './lessonReconnectPredecessor.ts'
import { LessonAutosave } from './lessonAutosave.ts'
import {
  discardExactDraft, draftWriter, listRecoveryDrafts, type RecoveryDraft,
  saveRecoveryDraft,
} from './recoveryDrafts.ts'
import {
  buildLessonPayload,
  canSendKeepalive,
  classifyConflictReadback,
  classifySaveAnswer,
  initialLessonSaveState,
  markLessonConflict,
  markLessonFailed,
  markLessonLoaded,
  markLessonPending,
  markLessonSaved,
  markLessonSaving,
  shouldIgnoreSnapshot,
  type LessonSaveState,
} from './lessonPersistence.ts'

/** How long an empty live snapshot is ignored after restoring a saved lesson. */
const RESTORE_GUARD_MS = 10_000

export interface LessonScene {
  elements: readonly unknown[]
  equations: readonly EquationObject[]
  /**
   * Canonical graph specifications. They belong in the scene because they are
   * saved, restored and signature-compared exactly like elements and equations —
   * and because a lesson holding only graphs must still restore.
   */
  graphs: readonly AnyGraphSpec[]
  /**
   * Durable marks over graphs.
   *
   * Part of the scene for the same reason as `graphs`: it is saved, restored and
   * compared. Keeping it out of `graphs` is what stops a stroke from competing
   * with a card drag over the same spec revision.
   */
  graphAnnotations: readonly AnyGraphAnnotation[]
}

export type LessonLoadStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface UseLessonSyncOptions {
  /** Room whose lesson is saved; `null` disables everything. */
  roomCode: string | null
  /** Owner account id used to scope bounded local recovery drafts. */
  draftOwnerId?: string | null
  /** Only an authenticated educator who owns the room may persist. */
  enabled: boolean
  /** Saving must wait for live authority; private retention does not. */
  canKeepPrivateDraft?: boolean
  /** A private optimistic scene exists only while the room has not confirmed it. */
  getUnconfirmedScene?: () => LessonScene | null
  getScene: () => LessonScene
  /**
   * Content signature of a scene. Injected so this hook stays free of the
   * Excalidraw import and the rules stay unit-testable.
   */
  signatureOf: (scene: LessonScene) => string
  /** Apply a saved copy to the board. Must be synchronous. */
  onRestore: (scene: LessonScene, lesson: LessonRecord, layers?: readonly LayerName[]) => void
  recoveryEvidence?: () => RecoveryEvidence | undefined
  /**
   * Whether the live board (or a snapshot that has not been applied yet)
   * already holds content. Used to avoid replacing newer live work.
   */
  hasLiveContent: () => boolean
  onNotice?: (message: string) => void
  /**
   * Upload the bytes for image ids a save response reported missing (B-07).
   * Resolves true once every id is stored, which arms a follow-up save that
   * commits the manifest; false keeps the status `incomplete` so the author is
   * never told the board is saved while referenced images are absent.
   */
  onMissingFiles?: (fileIds: string[]) => Promise<boolean>
}

export interface LessonSync {
  state: LessonSaveState
  loadStatus: LessonLoadStatus
  loadError: string
  retryLoad: () => void
  /** Adopt an authoritative clear already written to the lesson by the server. */
  acceptDurableClear: (revision: number) => void
  /** Force a save attempt; resolves true only when the server confirmed it. */
  saveNow: () => Promise<boolean>
  /** Replace the board with the stored copy. Caller must confirm first. */
  reloadSaved: () => Promise<void>
  /** Keep this board and write over the newer stored copy. Caller confirms. */
  overwriteSaved: () => Promise<void>
  notifyChange: () => void
  /**
   * Awaitable flush, used before deliberate navigation. Resolves with the
   * save state the flush settled on: a resolved promise alone is not proof
   * the content is durable (B-06), callers must read `status`.
   */
  flush: () => Promise<LessonSaveState>
  /** Best-effort flush during page unload. */
  flushForExit: () => void
  /** Persist a bounded user+room scoped recovery draft right now. */
  comparisonScene:()=>LessonScene|null
  recoveryChoices: RecoveryDraft[]
  dismissDraft: (draft: RecoveryDraft, discard: boolean) => boolean
  abandonWithoutDraft: () => void
  hasUnconfirmedChanges: () => boolean
  persistDraftNow: () => boolean
  /** True while a just-restored board has not reached the live server yet. */
  shouldIgnoreEmptySnapshot: () => boolean
  /** Tell the hook a snapshot with content arrived, ending the guard. */
  noteSnapshotContent: (elementCount: number) => void
}

interface SaveSnapshot {
  owner: string | null
  epoch: number
  reconnectScope: ReconnectReceiptScope
  room: string
  imageRetry?: boolean
  force?: boolean
  scene: LessonScene
  signature: string
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'The server did not accept the save.'
}

/**
 * Save/restore workflow for the durable lesson.
 *
 * Ownership of the pieces:
 * - `services/lessons.ts` speaks HTTP.
 * - `lessonPersistence.ts` decides states, labels and who may save.
 * - `lessonAutosave.ts` decides *when*.
 * - this hook wires them to the page, and never claims success before the
 *   server answers.
 */
export function useLessonSync({
  roomCode,
  draftOwnerId = null,
  enabled,
  canKeepPrivateDraft = enabled,
  getScene,
  getUnconfirmedScene,
  signatureOf,
  onRestore,
  recoveryEvidence,
  hasLiveContent,
  onNotice,
  onMissingFiles,
}: UseLessonSyncOptions): LessonSync {
  const [choices, setChoices] = useState<RecoveryDraft[]>([])
  const dismissed = useRef(new Set<string>())
  const comparisonScene=useRef<LessonScene|null>(null)
  const intentionallyLeft = useRef(false)
  const ownerRecoveryAllowed = useRef(canKeepPrivateDraft)
  ownerRecoveryAllowed.current = canKeepPrivateDraft
  const evidenceRef = useRef(recoveryEvidence)
  evidenceRef.current = recoveryEvidence
  const [state, setState] = useState<LessonSaveState>(initialLessonSaveState)
  const [loadStatus, setLoadStatus] = useState<LessonLoadStatus>('idle')
  const [loadError, setLoadError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)

  const stateRef = useRef(state)
  const baseRevisionRef = useRef(0)
  const lastSignatureRef = useRef<string | null>(null)
  /** Signature already queued for autosave, to keep notifications idempotent. */
  const scheduledSignatureRef = useRef<string | null>(null)
  const queuedForceRef = useRef(false)
  const loadStatusRef = useRef<LessonLoadStatus>('idle')
  const restoreGuardUntilRef = useRef(0)
  const enabledRef = useRef(enabled)
  const roomCodeRef = useRef(roomCode)
  const draftOwnerIdRef = useRef(draftOwnerId)
  // Separate facts: the last durable receipt, the one request on the wire,
  // latest queued intent, and the content whose attempt failed.
  const durableStateRef = useRef(initialLessonSaveState())
  const inFlightRef = useRef<SaveSnapshot | null>(null)
  const failedSignatureRef = useRef<string | null>(null)
  const latestObservedRef = useRef<{ owner: string | null; room: string | null; scene: LessonScene; privateIntent?: boolean; evidence: RecoveryEvidence | undefined; baseRevision:number; savedSignature:string|null } | null>(null)
  const disposedRef = useRef(false)
  /** Bumped whenever the stored copy changes hands: room switch, reload, unmount. */
  const saveEpochRef = useRef(0)
  const manualReloadRef = useRef(0)
  // Only a continuous same-owner, same-auth, same-server-epoch rejoin can
  // retain evidence of a prior successful PUT. It is not a new revision grant.
  const reconnectContinuityRef = useRef(0)
  const reconnectReceiptRef = useRef<ReconnectPredecessor | null>(null)
  const logicalScopeRef = useRef({ roomCode, draftOwnerId, reloadToken, canKeepPrivateDraft })
  const invalidateReconnectReceipt = useCallback(() => {
    reconnectContinuityRef.current += 1
    reconnectReceiptRef.current = null
  }, [])
  useEffect(() => {
    const previous = logicalScopeRef.current
    if (previous.roomCode !== roomCode || previous.draftOwnerId !== draftOwnerId ||
        previous.reloadToken !== reloadToken || previous.canKeepPrivateDraft !== canKeepPrivateDraft) {
      invalidateReconnectReceipt()
      logicalScopeRef.current = { roomCode, draftOwnerId, reloadToken, canKeepPrivateDraft }
    }
  }, [roomCode, draftOwnerId, reloadToken, canKeepPrivateDraft, invalidateReconnectReceipt])
  useEffect(() => subscribeSession(invalidateReconnectReceipt), [invalidateReconnectReceipt])

  const getPrivateRef = useRef(getUnconfirmedScene)
  getPrivateRef.current = getUnconfirmedScene
  const getSceneRef = useRef(getScene)
  const signatureOfRef = useRef(signatureOf)
  const onRestoreRef = useRef(onRestore)
  const hasLiveContentRef = useRef(hasLiveContent)
  const onNoticeRef = useRef(onNotice)
  const onMissingFilesRef = useRef(onMissingFiles)
  const performSaveRef = useRef<(snapshot: SaveSnapshot, force: boolean) => Promise<void>>(
    async () => {},
  )

  getSceneRef.current = getScene
  signatureOfRef.current = signatureOf
  onRestoreRef.current = onRestore
  // These two were never re-assigned, so the hook kept the first render's
  // closure forever. It happened to work only because the page memoises both
  // callbacks, which is an accident rather than a guarantee.
  hasLiveContentRef.current = hasLiveContent
  onNoticeRef.current = onNotice
  onMissingFilesRef.current = onMissingFiles
  enabledRef.current = enabled
  roomCodeRef.current = roomCode
  draftOwnerIdRef.current = draftOwnerId

  const reconnectScope = useCallback((): ReconnectReceiptScope => {
    const evidence = evidenceRef.current?.()
    return { room: roomCodeRef.current ?? '', owner: draftOwnerIdRef.current,
      continuity: reconnectContinuityRef.current, sessionGeneration: getSessionGeneration(),
      recoveryEpoch: evidence?.epoch ?? null, lastClearRevision: evidence?.lastClearRevision ?? null }
  }, [])

  const refreshChoices = useCallback(() => {
    const owner=draftOwnerIdRef.current, code=roomCodeRef.current
    if(!owner||!code||!enabledRef.current){setChoices([]);return}
    const stored=lastSignatureRef.current
    setChoices(listRecoveryDrafts(owner,code).filter(d=>!dismissed.current.has(d.recordId)&&
      (stored===null||signatureOfRef.current(d.scene)!==stored)))
  },[])
  const dismissDraft = useCallback((draft:RecoveryDraft,discard:boolean)=>{
    if(draft.ownerId!==draftOwnerIdRef.current||draft.roomCode!==roomCodeRef.current)return false
    if(discard&&!discardExactDraft(draft)){refreshChoices();return false}
    dismissed.current.add(draft.recordId);refreshChoices();return true
  },[refreshChoices])
  // A same-tab localStorage deletion does not fire a storage event. If a
  // reconnect opened a comparison before this receipt arrived, reconcile its
  // displayed row as well. Do not open unrelated drafts during a live class.
  const clearConfirmedDraft = useCallback((code: string, signature: string) => {
    const owner = draftOwnerIdRef.current
    if (!owner || roomCodeRef.current !== code || !enabledRef.current) return
    const matches = (draft: RecoveryDraft) =>
      draft.ownerId === owner && draft.roomCode === code && signatureOfRef.current(draft.scene) === signature
    for (const draft of listRecoveryDrafts(owner, code)) {
      if (draft.writer === draftWriter() && matches(draft)) discardExactDraft(draft)
    }
    setChoices(previous => {
      const next = previous.filter(draft => !matches(draft))
      return next.length === previous.length ? previous : next
    })
  }, [])
  const persistDraftFor = useCallback((ownerId: string | null, code: string | null): boolean => {
    if (!ownerId || !code || intentionallyLeft.current) return false
    const ready = loadStatusRef.current === 'ready'
    const status = stateRef.current.status
    const sameScope = ownerId === draftOwnerIdRef.current && code === roomCodeRef.current
    const privateScene = sameScope && ownerRecoveryAllowed.current ? getPrivateRef.current?.() : null
    const previous = latestObservedRef.current
    const wasPrivate = !sameScope && previous?.owner === ownerId && previous?.room === code && previous.privateIntent
    if (!privateScene && !wasPrivate && ready && (status === 'saved' || status === 'loaded' || status === 'idle')) return false
    // A new render can replace getScene/owner before React unmounts the
    // previous scope's effects. Do not store the new user's scene in its key.
    const observed=latestObservedRef.current
    const scene=ownerId===draftOwnerIdRef.current && code===roomCodeRef.current && ownerRecoveryAllowed.current
      ? privateScene ?? getSceneRef.current()
      : observed?.owner===ownerId && observed.room===code ? observed.scene : null
    if(!scene || (!ready && !hasStoredContent(scene)))return false
    const current=ownerId===draftOwnerIdRef.current && code===roomCodeRef.current
    const evidence=current?evidenceRef.current?.():observed?.evidence
    return saveRecoveryDraft(ownerId,code,scene,undefined,Date.now(),{writer:draftWriter(),
      baseRevision:current?(ready?baseRevisionRef.current:undefined):observed?.baseRevision,epoch:evidence?.epoch,lastClearRevision:evidence?.lastClearRevision,
      savedSignature:current?(ready?lastSignatureRef.current:null):observed?.savedSignature,liveSignature:signatureOfRef.current(scene)})
  }, [])

  const updateState = useCallback(
    (updater: (previous: LessonSaveState) => LessonSaveState) => {
      const next = updater(stateRef.current)
      if (next === stateRef.current) return
      stateRef.current = next
      if (['loaded', 'saved', 'incomplete', 'idle'].includes(next.status)) durableStateRef.current = next
      setState(next)
    },
    [],
  )

  const [autosave] = useState(
    () =>
      new LessonAutosave<SaveSnapshot>({
        save: (snapshot) => performSaveRef.current(snapshot, snapshot.force ?? false),
        // performSave reports failures through state; the controller must not
        // reject, or a failed save would stop the next one from being armed.
        onError: () => {},
      }),
  )

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      invalidateReconnectReceipt()
      // `cancel`, not `dispose`: React StrictMode runs setup → cleanup → setup
      // on the same hook instance, and a disposed controller would never save
      // again in development.
      autosave.cancel()
    }
  }, [autosave, invalidateReconnectReceipt])

  const enqueue = useCallback((scene: LessonScene, signature: string, force = false, imageRetry = false) => {
    const room = roomCodeRef.current
    if (!room) return
    scheduledSignatureRef.current = signature
    queuedForceRef.current = force
    const owner = draftOwnerIdRef.current
    const privateScene = getPrivateRef.current?.()
    latestObservedRef.current = { owner, room, scene: privateScene ?? scene, privateIntent: !!privateScene, evidence:evidenceRef.current?.(), baseRevision:baseRevisionRef.current, savedSignature:lastSignatureRef.current }
    autosave.schedule({ scene, signature, force, imageRetry, owner, room, epoch: saveEpochRef.current, reconnectScope: reconnectScope() })
  }, [autosave, reconnectScope])

  performSaveRef.current = async (snapshot, force) => {
    const code = roomCodeRef.current
    const currentScope = () => !disposedRef.current && enabledRef.current &&
      roomCodeRef.current === snapshot.room && draftOwnerIdRef.current === snapshot.owner &&
      saveEpochRef.current === snapshot.epoch && isSessionCurrent(snapshot.reconnectScope.sessionGeneration)
    if (!code || !currentScope()) return
    scheduledSignatureRef.current = null
    queuedForceRef.current = false
    if (!force && snapshot.signature === lastSignatureRef.current) {
      updateState(() => durableStateRef.current)
      return
    }
    inFlightRef.current = snapshot
    failedSignatureRef.current = null
    updateState(markLessonSaving)
    try {
      const predecessor = reconnectReceiptRef.current
      reconnectReceiptRef.current = null
      if (predecessor && baseRevisionRef.current === predecessor.requestBase &&
          continuousReconnectScope(predecessor.scope, snapshot.reconnectScope)) {
        const exactLiveScope = () => currentScope() && ownerRecoveryAllowed.current &&
          continuousReconnectScope(snapshot.reconnectScope, reconnectScope()) &&
          !evidenceRef.current?.()?.uncertainLayers?.includes('elements') &&
          !getPrivateRef.current?.()
        const conflict = (revision: number) => {
          persistDraftFor(draftOwnerIdRef.current, code)
          failedSignatureRef.current = snapshot.signature
          autosave.cancel()
          scheduledSignatureRef.current = null
          queuedForceRef.current = false
          updateState(previous => markLessonConflict(previous, revision,
            'Another saved copy exists. Compare your private draft before choosing which to keep.'))
        }
        // The old PUT was sent before a real reconnect; its response was
        // ignored by the old save epoch. The new GET may have raced ahead of
        // that commit. Never adopt the stale answer, and never retry a 409.
        // Authorize at most this one preflight with exact fresh readback.
        const exactScopedDrafts = () => listRecoveryDrafts(snapshot.owner ?? '', code).filter(row =>
          reconnectDraftCandidate(row, snapshot.reconnectScope, draftWriter(), predecessor.requestBase,
            signatureOfRef.current(row.scene), snapshot.signature))
        const beforeRead = snapshot.signature === predecessor.signature ? exactScopedDrafts() : []
        let record: LessonRecord | null = null
        try {
          if (exactLiveScope()) record = await fetchRoomLesson(code)
        } catch {
          if (!currentScope() || !continuousReconnectScope(snapshot.reconnectScope, reconnectScope())) return
          conflict(predecessor.record.revision)
          return
        }
        if (!currentScope() || !continuousReconnectScope(snapshot.reconnectScope, reconnectScope())) return
        const verified = record ? signatureOfRef.current(record) : null
        const readback = {
          currentScope: reconnectScope(), currentBase: baseRevisionRef.current, predecessor,
          attemptedScene: snapshot.scene, attemptedSignature: snapshot.signature,
          currentSignature: signatureOfRef.current(getSceneRef.current()),
          validLiveAuthority: exactLiveScope() && signatureOfRef.current(snapshot.scene) === snapshot.signature,
          record, recordSignature: verified,
        }
        if (record && verified !== null && confirmsReconnectPredecessor(readback)) {
          if (!exactLiveScope() || signatureOfRef.current(getSceneRef.current()) !== snapshot.signature) return
          // The fresh, continuous same-owner GET proves the *complete* current
          // scene was already written. Nothing needs to be sent again.
          autosave.cancel()
          scheduledSignatureRef.current = null
          queuedForceRef.current = false
          failedSignatureRef.current = null
          baseRevisionRef.current = record.revision
          lastSignatureRef.current = verified
          comparisonScene.current = record
          updateState(previous => markLessonSaved(previous, record.revision, record.updatedAt))
          const retired: RecoveryDraft[] = []
          for (const row of exactScopedDrafts()) {
            if (beforeRead.some(prior => sameReconnectDraftRecord(prior, row)) && discardExactDraft(row)) retired.push(row)
          }
          if (retired.length) setChoices(previous => previous.filter(row =>
            !retired.some(exact => sameReconnectDraftRecord(exact, row))))
          return
        }
        if (!authorizeReconnectPredecessor(readback) || !record || verified === null) {
          conflict(record?.revision ?? predecessor.record.revision)
          return
        }
        // Readback proves the exact old partial save. Keep the latest native
        // draft pending until its own new CAS succeeds, not already "saved".
        baseRevisionRef.current = record.revision
        lastSignatureRef.current = verified
        comparisonScene.current = record
        durableStateRef.current = markLessonSaved(stateRef.current, record.revision, record.updatedAt)
        if (!exactLiveScope() || signatureOfRef.current(getSceneRef.current()) !== snapshot.signature) return
      }
      const requestBase = baseRevisionRef.current
      const saved = await saveRoomLesson(
        code,
        buildLessonPayload({
          elements: snapshot.scene.elements,
          equations: snapshot.scene.equations,
          graphs: snapshot.scene.graphs,
          graphAnnotations: snapshot.scene.graphAnnotations,
          baseRevision: requestBase,
        }),
      )
      const disposition = classifySaveAnswer({
        disposed: disposedRef.current,
        sameRoom: roomCodeRef.current === code,
        sameEpoch: currentScope(),
        savedSignature: snapshot.signature,
        currentSignature: signatureOfRef.current(getSceneRef.current()),
      })
      if (disposition === 'ignore') {
        // The answer belongs to a room (or a stored copy) that is no longer
        // open. Adopting its revision would make the next save of this room
        // claim a revision it never had. Record evidence only when a *real*
        // continuous reconnect superseded this epoch; the next save must
        // independently read back and prove that exact predecessor.
        if (!disposedRef.current && ownerRecoveryAllowed.current &&
            snapshot.epoch < saveEpochRef.current &&
            continuousReconnectScope(snapshot.reconnectScope, reconnectScope())) {
          reconnectReceiptRef.current = captureReconnectPredecessor(
            snapshot.reconnectScope, requestBase, snapshot.signature,
            signatureOfRef.current(saved), saved)
        }
        return
      }
      comparisonScene.current=snapshot.scene
      baseRevisionRef.current = saved.revision
      lastSignatureRef.current = snapshot.signature
      durableStateRef.current = markLessonSaved(stateRef.current, saved.revision, saved.updatedAt, saved.missingFileIds)
      if (disposition === 'still-pending') {
        // The room holds what was sent, but the board moved on while the request
        // was in flight. Labeling that "Saved" would tell the author their newer
        // work is stored when it is not; the queued save still has to run.
        const latest = getSceneRef.current()
        enqueue(latest, signatureOfRef.current(latest))
        updateState(() => markLessonPending(durableStateRef.current))
        return
      }
      // A→B→C→B: the B receipt already covers the latest B; stale C must not run.
      autosave.cancel()
      scheduledSignatureRef.current = null
      if (saved.missingFileIds.length > 0) {
        // The manifest is stored, but referenced image bytes are not: never
        // label this Saved. Ask for the bytes, then write the manifest again so
        // the server commits them atomically with the lesson.
        updateState((previous) =>
          markLessonSaved(
            previous,
            saved.revision,
            saved.updatedAt,
            saved.missingFileIds,
          ),
        )
        const uploader = onMissingFilesRef.current
        if (!uploader || snapshot.imageRetry) return
        const uploaded = await uploader(saved.missingFileIds).catch(() => false)
        if (!uploaded || !currentScope()) return
        const scene = getSceneRef.current()
        enqueue(scene, signatureOfRef.current(scene), true, true)
        return
      }
      updateState((previous) =>
        markLessonSaved(previous, saved.revision, saved.updatedAt),
      )
      clearConfirmedDraft(code,snapshot.signature)
    } catch (error) {
      if (!currentScope()) return
      failedSignatureRef.current = snapshot.signature
      if (error instanceof SessionChangedError) {
        autosave.cancel()
        scheduledSignatureRef.current = null
        updateState(previous => markLessonFailed(previous, 'Your sign-in changed. The save was not confirmed.'))
        return
      }
      persistDraftFor(draftOwnerIdRef.current, code)
      if (isLessonConflict(error)) {
        // Never retry a rejected CAS. An older save may already have committed
        // this exact scene during reconnect; one authorized read can prove it.
        // Any different/missing/stale copy or changed local intent stays a
        // genuine conflict, with the retained recovery draft and explicit UI.
        autosave.cancel()
        scheduledSignatureRef.current = null
        queuedForceRef.current = false
        try {
          const record = await fetchRoomLesson(code)
          if (!currentScope()) return
          const verified = record ? signatureOfRef.current(record) : null
          const outcome = classifyConflictReadback({
            currentScope: currentScope(),
            expectedRoom: code,
            reportedRevision: error.currentRevision,
            attemptedSignature: snapshot.signature,
            currentSignature: signatureOfRef.current(getSceneRef.current()),
            record: record && verified !== null ? {
              roomCode: record.roomCode, archived: record.archived,
              schemaVersion: record.schemaVersion, revision: record.revision, signature: verified,
            } : null,
          })
          if (outcome === 'ignore') return
          if (outcome === 'confirmed' && record && verified !== null) {
            autosave.cancel()
            scheduledSignatureRef.current = null
            queuedForceRef.current = false
            failedSignatureRef.current = null
            baseRevisionRef.current = record.revision
            lastSignatureRef.current = verified
            comparisonScene.current = record
            updateState(previous => markLessonSaved(previous, record.revision, record.updatedAt, record.missingFileIds))
            // A confirmed manifest with missing bytes is not a complete save.
            if (record.missingFileIds.length === 0) clearConfirmedDraft(code, verified)
            return
          }
        } catch {
          if (!currentScope()) return
          // Lost/denied readback cannot prove the rejected write is durable.
        }
        // A new local edit may have been queued while the read was pending.
        // Never let it use a competing revision without teacher confirmation,
        // and keep that newer local intent rather than only the old attempt.
        if (signatureOfRef.current(getSceneRef.current()) !== snapshot.signature) {
          persistDraftFor(draftOwnerIdRef.current, code)
        }
        autosave.cancel()
        scheduledSignatureRef.current = null
        queuedForceRef.current = false
        updateState((previous) =>
          markLessonConflict(previous, error.currentRevision, error.message),
        )
        return
      }
      // A lost response cannot distinguish a rejected write from a committed
      // one. Re-read once; never retry a failed signature on a timer and never
      // adopt a competing writer's revision as permission to overwrite it.
      const previousConfirmed = lastSignatureRef.current
      try {
        const record = await fetchRoomLesson(code)
        if (!currentScope()) return
        if (record) {
          const verified = signatureOfRef.current(record)
          const currentScene = getSceneRef.current()
          const current = signatureOfRef.current(currentScene)
          if (verified !== current && verified !== previousConfirmed && verified !== snapshot.signature) {
            autosave.cancel()
            scheduledSignatureRef.current = null
            updateState(previous => markLessonConflict(previous, record.revision,
              'Another client changed the saved board. Reload it or explicitly keep your version.'))
            return
          }
          baseRevisionRef.current = record.revision
          lastSignatureRef.current = verified
          durableStateRef.current = markLessonSaved(stateRef.current, record.revision, record.updatedAt, record.missingFileIds)
          if (current === verified) {
            autosave.cancel()
            scheduledSignatureRef.current = null
            comparisonScene.current = record
            updateState(() => durableStateRef.current)
            if (record.missingFileIds.length === 0) clearConfirmedDraft(code, verified)
          } else if (current !== snapshot.signature) {
            enqueue(currentScene, current)
            updateState(() => markLessonPending(durableStateRef.current))
          } else {
            autosave.cancel()
            scheduledSignatureRef.current = null
            updateState(previous => markLessonFailed(previous, describeError(error)))
          }
          return
        }
      } catch {
        if (!currentScope()) return
      }
      // Even the read failed (or no record exists). Preserve the draft and
      // require a deliberate retry. Do not infer that historic A is still safe.
      lastSignatureRef.current = null
      autosave.cancel()
      scheduledSignatureRef.current = null
      failedSignatureRef.current = signatureOfRef.current(getSceneRef.current())
      updateState((previous) => markLessonFailed(previous, describeError(error)))
    } finally {
      if (inFlightRef.current === snapshot) inFlightRef.current = null
    }
  }

  // Load (or re-load) the stored copy for this room.
  useEffect(() => {
    // Any save still in flight belongs to the previous room or stored copy.
    saveEpochRef.current += 1
    inFlightRef.current = null
    failedSignatureRef.current = null
    autosave.cancel()
    durableStateRef.current = initialLessonSaveState()
    latestObservedRef.current = null
    queuedForceRef.current = false
    intentionallyLeft.current=false
    dismissed.current.clear()
    setChoices([])
    if (!enabled || !roomCode) {
      loadStatusRef.current = 'idle'
      setLoadStatus('idle')
      return
    }

    let active = true
    const epoch = saveEpochRef.current
    const currentLoad = () => active && !disposedRef.current && enabledRef.current &&
      epoch === saveEpochRef.current && draftOwnerIdRef.current === draftOwnerId && roomCodeRef.current === roomCode
    baseRevisionRef.current = 0
    lastSignatureRef.current = null
    scheduledSignatureRef.current = null
    restoreGuardUntilRef.current = 0
    stateRef.current = initialLessonSaveState()
    setState(initialLessonSaveState())
    loadStatusRef.current = 'loading'
    setLoadStatus('loading')
    setLoadError('')

    void (async () => {
      try {
        const lesson = await fetchRoomLesson(roomCode)
        if (!currentLoad()) return

        const liveScene=getSceneRef.current()
        const signature=signatureOfRef.current
        const evidence=evidenceRef.current?.()
        const stored=lesson&&lesson.revision>0?lesson:null
        baseRevisionRef.current=lesson?.revision??0
        const disk:LessonScene=stored?{elements:stored.elements,equations:stored.equations,
          graphs:stored.graphs,graphAnnotations:stored.graphAnnotations}:emptyScene()
        comparisonScene.current=disk
        lastSignatureRef.current=signature(disk)
        const plan=planLessonRecovery(liveScene,stored?disk:null,baseRevisionRef.current,evidence,
          (a,b)=>signature(a)===signature(b))
        if(plan.conflict){
          updateState(prev=>markLessonConflict(prev,baseRevisionRef.current,
            'The live and saved boards differ and their order is unknown. Compare your private copy before choosing which to keep.'))
        }else{
          if(stored)updateState(prev=>stored.missingFileIds.length
            ?markLessonSaved(prev,stored.revision,stored.updatedAt,stored.missingFileIds)
            :markLessonLoaded(prev,stored.revision,stored.updatedAt))
          if(stored&&plan.restore.length){
            // Every mirror is updated before any component observes the result.
            onRestoreRef.current(plan.scene,stored,plan.restore)
            restoreGuardUntilRef.current=Date.now()+RESTORE_GUARD_MS
          }
          if(signature(plan.scene)!==lastSignatureRef.current && (stored||hasStoredContent(plan.scene)||hasLiveContentRef.current())){
            updateState(markLessonPending);enqueue(plan.scene,signature(plan.scene))
          }
        }
        refreshChoices()
        loadStatusRef.current = 'ready'
        setLoadStatus('ready')
      } catch (error) {
        if (!currentLoad()) return
        if (error instanceof SessionChangedError) return
        loadStatusRef.current = 'error'
        setLoadStatus('error')
        setLoadError(describeError(error))
      }
    })()

    return () => {
      active = false
    }
  }, [autosave, enabled, roomCode, draftOwnerId, reloadToken, updateState, enqueue, refreshChoices])

  const notifyChange = useCallback(() => {
    if (!enabledRef.current || !roomCodeRef.current) return
    // Until the stored revision is known, saving would either guess a base
    // revision or overwrite a newer copy. Wait for the load to settle.
    if (loadStatusRef.current !== 'ready') return
    if (stateRef.current.status === 'conflict') return

    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    const privateScene = getPrivateRef.current?.()
    latestObservedRef.current = { owner: draftOwnerIdRef.current, room: roomCodeRef.current, scene: privateScene ?? scene, privateIntent: !!privateScene, evidence:evidenceRef.current?.(), baseRevision:baseRevisionRef.current, savedSignature:lastSignatureRef.current }
    const flight = inFlightRef.current
    if (queuedForceRef.current && signature === scheduledSignatureRef.current) return
    if (flight?.room === roomCodeRef.current && flight.epoch === saveEpochRef.current && signature === flight.signature) {
      if (scheduledSignatureRef.current !== null) {
        autosave.cancel()
        scheduledSignatureRef.current = null
        updateState(markLessonSaving)
      }
      return
    }
    if (!flight && signature === lastSignatureRef.current) {
      // Undo before debounce should leave the *existing* confirmed outcome.
      if (scheduledSignatureRef.current !== null || stateRef.current.status === 'pending') {
        autosave.cancel()
        scheduledSignatureRef.current = null
        updateState(() => durableStateRef.current)
      }
      return
    }
    if (signature === scheduledSignatureRef.current ||
        (failedSignatureRef.current === signature && stateRef.current.status === 'failed')) return
    failedSignatureRef.current = null
    enqueue(scene, signature)
    updateState(markLessonPending)
  }, [autosave, enqueue, updateState])

  const acceptDurableClear = useCallback((revision: number) => {
    if (!enabledRef.current || !roomCodeRef.current) return
    invalidateReconnectReceipt()
    saveEpochRef.current += 1
    inFlightRef.current = null
    failedSignatureRef.current = null
    autosave.cancel()
    baseRevisionRef.current = revision
    lastSignatureRef.current = signatureOfRef.current(getSceneRef.current())
    scheduledSignatureRef.current = null
    comparisonScene.current = getSceneRef.current()
    // A clear of the shared room must not erase a distinct private draft.
    updateState((previous) => markLessonSaved(previous, revision, null))
    loadStatusRef.current = 'ready'
    setLoadStatus('ready')
    setLoadError('')
  }, [autosave, updateState, invalidateReconnectReceipt])

  const forceLatest = useCallback(async (overwrite = false) => {
    if (!enabledRef.current || !roomCodeRef.current || loadStatusRef.current !== 'ready' ||
      (!overwrite && stateRef.current.status === 'conflict')) return false
    const epoch = saveEpochRef.current
    const code = roomCodeRef.current
    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    const flight = inFlightRef.current
    if (flight?.signature === signature) notifyChange()
    else enqueue(scene, signature, true)
    await autosave.flush()
    return epoch === saveEpochRef.current && code === roomCodeRef.current &&
      !getPrivateRef.current?.() && stateRef.current.status === 'saved' &&
      lastSignatureRef.current === signatureOfRef.current(getSceneRef.current())
  }, [autosave, enqueue, notifyChange])
  const saveNow = useCallback(() => forceLatest(), [forceLatest])

  const reloadSaved = useCallback(async () => {
    const code = roomCodeRef.current
    if (!code || !enabledRef.current) return
    invalidateReconnectReceipt()
    const owner = draftOwnerIdRef.current
    const epoch = saveEpochRef.current
    const attempt = ++manualReloadRef.current
    const stillCurrent = () => !disposedRef.current && enabledRef.current &&
      roomCodeRef.current === code && draftOwnerIdRef.current === owner &&
      saveEpochRef.current === epoch && manualReloadRef.current === attempt

    let lesson: LessonRecord | null
    try {
      lesson = await fetchRoomLesson(code)
    } catch (error) {
      if (stillCurrent() && !(error instanceof SessionChangedError)) {
        onNoticeRef.current?.(`Could not reload the saved board. Your current work is still here. ${describeError(error)}`)
      }
      return
    }
    if (!stillCurrent()) return
    if (!lesson) {
      onNoticeRef.current?.('No saved board exists. Your current work is still here.')
      return
    }
    saveEpochRef.current += 1
    inFlightRef.current = null
    failedSignatureRef.current = null
    const scene: LessonScene = {
      elements: lesson.elements,
      equations: lesson.equations,
      graphs: lesson.graphs,
      graphAnnotations: lesson.graphAnnotations,
    }
    comparisonScene.current = scene
    // Preserve different tab drafts across explicit reload.
    autosave.cancel()
    lastSignatureRef.current = signatureOfRef.current(scene)
    scheduledSignatureRef.current = null
    onRestoreRef.current(scene, lesson)
    baseRevisionRef.current = lesson.revision
    restoreGuardUntilRef.current = Date.now() + RESTORE_GUARD_MS
    updateState(previous=>lesson.missingFileIds.length ? markLessonSaved(previous,lesson.revision,lesson.updatedAt,lesson.missingFileIds) : markLessonLoaded(previous,lesson.revision,lesson.updatedAt))
    refreshChoices()
  }, [autosave, updateState,refreshChoices,invalidateReconnectReceipt])

  const overwriteSaved = useCallback(async () => {
    const revision = stateRef.current.conflictRevision
    if (revision === null || revision < 0) return
    // Explicit user-approved resolution does not inherit reconnect proof.
    invalidateReconnectReceipt()
    // Adopt the revision the server reported, then write this board over it.
    baseRevisionRef.current = revision
    await forceLatest(true)
  }, [forceLatest, invalidateReconnectReceipt])

  const flush = useCallback(async (): Promise<LessonSaveState> => {
    const epoch = saveEpochRef.current
    if (enabledRef.current && loadStatusRef.current !== 'ready') {
      return markLessonFailed(stateRef.current, 'The saved board has not finished loading.')
    }
    notifyChange()
    await autosave.flush()
    if (epoch !== saveEpochRef.current) return markLessonFailed(initialLessonSaveState(), 'The active room changed.')
    return stateRef.current
  }, [autosave, notifyChange])

  const flushForExit = useCallback(() => {
    const code = roomCodeRef.current
    if (!code || !ownerRecoveryAllowed.current) return
    if (!enabledRef.current || loadStatusRef.current !== 'ready' || stateRef.current.status === 'conflict') {
      persistDraftFor(draftOwnerIdRef.current, code)
      return
    }
    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    if (inFlightRef.current) {
      // A save is already using the current base revision. A concurrent
      // keepalive could race it, even if the user has returned to A. Preserve
      // the newest local intent; the running writer serializes it if still live.
      persistDraftFor(draftOwnerIdRef.current, code)
      return
    }
    if (signature === lastSignatureRef.current) {
      if (getPrivateRef.current?.()) persistDraftFor(draftOwnerIdRef.current, code)
      return
    }

    // Keep a bounded owner+room draft in case the unload request never lands.
    persistDraftFor(draftOwnerIdRef.current, code)
    const payload = buildLessonPayload({
      elements: scene.elements,
      equations: scene.equations,
      graphs: scene.graphs,
      graphAnnotations: scene.graphAnnotations,
      baseRevision: baseRevisionRef.current,
    })
    // `keepalive` bodies are capped by browsers; a large board would throw
    // instead of saving, so it is left to the next session rather than risking
    // an exception during unload.
    if (!canSendKeepalive(payload)) return
    void saveRoomLesson(code, payload, { keepalive: true }).catch(() => {
      // Unload-time saves are best effort by definition.
    })
  }, [persistDraftFor])

  useEffect(() => {
    if (!canKeepPrivateDraft) return
    const onPageHide = () => { if(!intentionallyLeft.current)flushForExit() }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [canKeepPrivateDraft, flushForExit])

  useEffect(() => {
    if (!canKeepPrivateDraft) return
    // A board too large for a keepalive request cannot be rescued during
    // unload, so navigation away while it has unsaved work must ask first
    // instead of silently dropping it (H-09).
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const status = stateRef.current.status
      if (intentionallyLeft.current) return
      if (!getPrivateRef.current?.() && (loadStatusRef.current === 'ready' ? (status === 'idle' || status === 'loaded' || status === 'saved') : !hasStoredContent(getSceneRef.current()))) return
      persistDraftFor(draftOwnerIdRef.current, roomCodeRef.current)
      // Even when a keepalive request is attempted, the browser can cancel it;
      // ask before leaving while any change is unconfirmed.
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [canKeepPrivateDraft, persistDraftFor])

  useEffect(() => {
    if (!enabled || !roomCode || !draftOwnerId) return
    const code = roomCode
    const owner = draftOwnerId
    return () => {
      // Room switch, sign-out and unmount all pass through here: retain the
      // local board only under this owner's key until a save is confirmed.
      persistDraftFor(owner, code)
    }
  }, [enabled, roomCode, draftOwnerId, persistDraftFor])

  const shouldIgnoreEmptySnapshot = useCallback(
    () =>
      shouldIgnoreSnapshot({
        incomingCount: 0,
        restoreGuardUntil: restoreGuardUntilRef.current,
        now: Date.now(),
      }),
    [],
  )

  const noteSnapshotContent = useCallback((elementCount: number) => {
    if (elementCount > 0) restoreGuardUntilRef.current = 0
  }, [])

  const retryLoad = useCallback(() => {
    setReloadToken((token) => token + 1)
  }, [])

  const persistDraftNow = useCallback(
    () => persistDraftFor(draftOwnerIdRef.current, roomCodeRef.current),
    [persistDraftFor],
  )

  useEffect(()=>{
    // Do not interrupt a live class every time a different tab retains a draft.
    // A visible comparison still reflects exact-record changes from other tabs.
    if(!enabled || !choices.length)return
    window.addEventListener('storage',refreshChoices)
    return ()=>window.removeEventListener('storage',refreshChoices)
  },[enabled,refreshChoices,choices.length])
  return {
    comparisonScene:()=>comparisonScene.current,
    recoveryChoices:choices.filter(d=>d.ownerId===draftOwnerId && d.roomCode===roomCode && enabled),
    dismissDraft,
    abandonWithoutDraft:()=>{intentionallyLeft.current=true;autosave.cancel()},
    state,
    loadStatus,
    loadError,
    retryLoad,
    acceptDurableClear,
    saveNow,
    reloadSaved,
    overwriteSaved,
    notifyChange,
    flush,
    flushForExit,
    hasUnconfirmedChanges: () => Boolean(getPrivateRef.current?.()),
    persistDraftNow,
    shouldIgnoreEmptySnapshot,
    noteSnapshotContent,
  }
}
