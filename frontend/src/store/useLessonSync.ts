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
import { LessonAutosave } from './lessonAutosave.ts'
import {
  clearRecoveryDraft,
  loadRecoveryDraft,
  saveRecoveryDraft,
} from './recoveryDrafts.ts'
import {
  buildLessonPayload,
  canSendKeepalive,
  classifySaveAnswer,
  decideLessonRestore,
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
  getScene: () => LessonScene
  /**
   * Content signature of a scene. Injected so this hook stays free of the
   * Excalidraw import and the rules stay unit-testable.
   */
  signatureOf: (scene: LessonScene) => string
  /** Apply a saved copy to the board. Must be synchronous. */
  onRestore: (scene: LessonScene, lesson: LessonRecord) => void
  /**
   * Adopt the stored equations without touching the scene.
   *
   * The live board can outlive the equation layer (equations are process-local),
   * so "keep the live board" must still take the stored equations rather than
   * saving a copy that silently drops them.
   */
  onRestoreEquations: (equations: readonly EquationObject[]) => void
  /**
   * Adopt the stored graphs without touching the board.
   *
   * Same reason as equations: the live room's graph collection is process-local,
   * so "keep the live board" must still take the stored graphs or the next save
   * would erase them.
   */
  onRestoreGraphs: (graphs: readonly AnyGraphSpec[]) => void
  /**
   * Adopt the stored annotations without touching the board or the specs.
   *
   * Same reason as graphs: the live room's annotation collection is
   * process-local, so "keep the live board" must still take the stored marks or
   * the next save would erase them.
   */
  onRestoreAnnotations: (annotations: readonly AnyGraphAnnotation[]) => void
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
  persistDraftNow: () => boolean
  /** True while a just-restored board has not reached the live server yet. */
  shouldIgnoreEmptySnapshot: () => boolean
  /** Tell the hook a snapshot with content arrived, ending the guard. */
  noteSnapshotContent: (elementCount: number) => void
}

interface SaveSnapshot {
  owner: string | null
  epoch: number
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
  getScene,
  signatureOf,
  onRestore,
  onRestoreEquations,
  onRestoreGraphs,
  onRestoreAnnotations,
  hasLiveContent,
  onNotice,
  onMissingFiles,
}: UseLessonSyncOptions): LessonSync {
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
  const latestObservedRef = useRef<{ owner: string | null; room: string | null; scene: LessonScene } | null>(null)
  const disposedRef = useRef(false)
  /** Bumped whenever the stored copy changes hands: room switch, reload, unmount. */
  const saveEpochRef = useRef(0)
  const manualReloadRef = useRef(0)

  const getSceneRef = useRef(getScene)
  const signatureOfRef = useRef(signatureOf)
  const onRestoreRef = useRef(onRestore)
  const onRestoreEquationsRef = useRef(onRestoreEquations)
  const onRestoreGraphsRef = useRef(onRestoreGraphs)
  const onRestoreAnnotationsRef = useRef(onRestoreAnnotations)
  const hasLiveContentRef = useRef(hasLiveContent)
  const onNoticeRef = useRef(onNotice)
  const onMissingFilesRef = useRef(onMissingFiles)
  const performSaveRef = useRef<(snapshot: SaveSnapshot, force: boolean) => Promise<void>>(
    async () => {},
  )

  getSceneRef.current = getScene
  signatureOfRef.current = signatureOf
  onRestoreRef.current = onRestore
  onRestoreEquationsRef.current = onRestoreEquations
  // These two were never re-assigned, so the hook kept the first render's
  // closure forever. It happened to work only because the page memoises both
  // callbacks, which is an accident rather than a guarantee.
  onRestoreGraphsRef.current = onRestoreGraphs
  onRestoreAnnotationsRef.current = onRestoreAnnotations
  hasLiveContentRef.current = hasLiveContent
  onNoticeRef.current = onNotice
  onMissingFilesRef.current = onMissingFiles
  enabledRef.current = enabled
  roomCodeRef.current = roomCode
  draftOwnerIdRef.current = draftOwnerId

  const persistDraftFor = useCallback((ownerId: string | null, code: string | null): boolean => {
    if (!ownerId || !code) return false
    if (loadStatusRef.current !== 'ready') return false
    const status = stateRef.current.status
    if (status === 'saved' || status === 'loaded' || status === 'idle') return false
    // A new render can replace getScene/owner before React unmounts the
    // previous scope's effects. Do not store the new user's scene in its key.
    if (ownerId === draftOwnerIdRef.current && code === roomCodeRef.current && enabledRef.current) {
      return saveRecoveryDraft(ownerId, code, getSceneRef.current())
    }
    const observed = latestObservedRef.current
    return observed?.owner === ownerId && observed.room === code
      ? saveRecoveryDraft(ownerId, code, observed.scene)
      : false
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
      // `cancel`, not `dispose`: React StrictMode runs setup → cleanup → setup
      // on the same hook instance, and a disposed controller would never save
      // again in development.
      autosave.cancel()
    }
  }, [autosave])

  const enqueue = useCallback((scene: LessonScene, signature: string, force = false, imageRetry = false) => {
    const room = roomCodeRef.current
    if (!room) return
    scheduledSignatureRef.current = signature
    queuedForceRef.current = force
    const owner = draftOwnerIdRef.current
    latestObservedRef.current = { owner, room, scene }
    autosave.schedule({ scene, signature, force, imageRetry, owner, room, epoch: saveEpochRef.current })
  }, [autosave])

  performSaveRef.current = async (snapshot, force) => {
    const code = roomCodeRef.current
    const currentScope = () => !disposedRef.current && enabledRef.current &&
      roomCodeRef.current === snapshot.room && draftOwnerIdRef.current === snapshot.owner &&
      saveEpochRef.current === snapshot.epoch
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
      const saved = await saveRoomLesson(
        code,
        buildLessonPayload({
          elements: snapshot.scene.elements,
          equations: snapshot.scene.equations,
          graphs: snapshot.scene.graphs,
          graphAnnotations: snapshot.scene.graphAnnotations,
          baseRevision: baseRevisionRef.current,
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
        // claim a revision it never had.
        return
      }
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
      const owner = draftOwnerIdRef.current
      if (owner) clearRecoveryDraft(owner, code)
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
        // Retrying the same payload can only produce another 409. Stop the
        // timer and let the user choose reload or overwrite.
        autosave.cancel()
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
            updateState(() => durableStateRef.current)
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

        if (!lesson) {
          // No saved copy yet: the first change creates one from revision 0.
          baseRevisionRef.current = 0
          const liveScene = getSceneRef.current()
          const owner = draftOwnerIdRef.current
          const draft =
            !hasLiveContentRef.current() && liveScene.graphs.length === 0 && owner
              ? loadRecoveryDraft(owner, roomCode)
              : null
          if (draft) {
            const recovered: LessonRecord = {
              id: '',
              roomId: '',
              roomCode,
              title: '',
              schemaVersion: 1,
              revision: 0,
              archived: false,
              elements: [...draft.scene.elements],
              equations: [...draft.scene.equations],
              graphs: [...draft.scene.graphs],
              graphAnnotations: [...draft.scene.graphAnnotations],
              notes: '',
              missingFileIds: [],
              createdAt: new Date(draft.savedAt).toISOString(),
              updatedAt: null,
            }
            onRestoreRef.current(draft.scene, recovered)
            updateState(markLessonPending)
            enqueue(draft.scene, signatureOfRef.current(draft.scene))
            onNoticeRef.current?.('Recovered unsaved changes kept in this browser.')
            loadStatusRef.current = 'ready'
            setLoadStatus('ready')
            return
          }
          if (hasLiveContentRef.current() || liveScene.graphs.length > 0) {
            // The board already has content but nothing was ever saved: a
            // student drew before this page opened, or the first autosave never
            // landed. Recording the current signature as "saved" would strand
            // that content until someone happened to edit again, so queue the
            // write instead and let the status show it is unsaved.
            updateState(markLessonPending)
            enqueue(liveScene, signatureOfRef.current(liveScene))
          } else {
            lastSignatureRef.current = signatureOfRef.current(liveScene)
          }
          loadStatusRef.current = 'ready'
          setLoadStatus('ready')
          return
        }

        baseRevisionRef.current = lesson.revision
        const lessonScene: LessonScene = {
          elements: lesson.elements,
          equations: lesson.equations,
          graphs: lesson.graphs,
          graphAnnotations: lesson.graphAnnotations,
        }
        const decision = decideLessonRestore({
          liveItemCount: hasLiveContentRef.current() ? 1 : 0,
          // Graphs count as content: a lesson whose only content is a graph must
          // still be restored rather than treated as empty. Annotations always
          // come with a graph, so counting them changes nothing — it is written
          // out anyway so a future annotation-only kind cannot slip through.
          lessonItemCount:
            lesson.elements.length +
            lesson.equations.length +
            lesson.graphs.length +
            lesson.graphAnnotations.length,
        })

        if (decision === 'restore') {
          if (draftOwnerIdRef.current) clearRecoveryDraft(draftOwnerIdRef.current, roomCode)
          // Adopt the signature before applying the scene: `onRestore` sets
          // React state, and the resulting render must not queue a save for
          // content the server already has.
          lastSignatureRef.current = signatureOfRef.current(lessonScene)
          scheduledSignatureRef.current = null
          onRestoreRef.current(lessonScene, lesson)
          restoreGuardUntilRef.current = Date.now() + RESTORE_GUARD_MS
          updateState((previous) =>
            markLessonLoaded(previous, lesson.revision, lesson.updatedAt),
          )
          onNoticeRef.current?.('Restored your saved lesson for this classroom.')
          loadStatusRef.current = 'ready'
          setLoadStatus('ready')
          return
        }

        // The live board already has content and is therefore newer than the
        // stored copy. Keep it, and save it rather than leaving it unsaved.
        const liveScene = getSceneRef.current()
        updateState((previous) =>
          markLessonLoaded(previous, lesson.revision, lesson.updatedAt),
        )

        if (liveScene.equations.length === 0 && lesson.equations.length > 0) {
          // The board survived a process restart but the equation layer did not:
          // the live room never had them. Adopting the stored equations is safer
          // than saving a board that erases them.
          onRestoreEquationsRef.current(lesson.equations)
          lastSignatureRef.current = signatureOfRef.current({
            elements: liveScene.elements,
            equations: lesson.equations,
            graphs: liveScene.graphs,
            graphAnnotations: liveScene.graphAnnotations,
          })
          loadStatusRef.current = 'ready'
          setLoadStatus('ready')
          return
        }

        if (liveScene.graphs.length === 0 && lesson.graphs.length > 0) {
          // Same reasoning for graphs, which are also process-local on the room.
          // Their marks travel with them: a mark is keyed by `graphId`, so a live
          // room with no graphs cannot be holding any, and adopting the specs
          // without the marks would leave them permanently orphaned.
          onRestoreGraphsRef.current(lesson.graphs)
          onRestoreAnnotationsRef.current(lesson.graphAnnotations)
          lastSignatureRef.current = signatureOfRef.current({
            elements: liveScene.elements,
            equations: liveScene.equations,
            graphs: lesson.graphs,
            graphAnnotations: lesson.graphAnnotations,
          })
          loadStatusRef.current = 'ready'
          setLoadStatus('ready')
          return
        }

        if (
          liveScene.graphAnnotations.length === 0 &&
          lesson.graphAnnotations.length > 0
        ) {
          // The graphs survived but their marks did not — a reconnect after a
          // server restart, or a client that predates annotations. Adopting them
          // is what stops the next save from writing an annotation-less lesson.
          onRestoreAnnotationsRef.current(lesson.graphAnnotations)
          lastSignatureRef.current = signatureOfRef.current({
            elements: liveScene.elements,
            equations: liveScene.equations,
            graphs: liveScene.graphs,
            graphAnnotations: lesson.graphAnnotations,
          })
          loadStatusRef.current = 'ready'
          setLoadStatus('ready')
          return
        }

        const liveSignature = signatureOfRef.current(liveScene)
        const lessonSignature = signatureOfRef.current(lessonScene)
        if (hasLiveContentRef.current() && liveSignature !== lessonSignature) {
          lastSignatureRef.current = lessonSignature
          updateState(markLessonPending)
          enqueue(liveScene, liveSignature)
        } else {
          lastSignatureRef.current = liveSignature
        }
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
  }, [autosave, enabled, roomCode, draftOwnerId, reloadToken, updateState, enqueue])

  const notifyChange = useCallback(() => {
    if (!enabledRef.current || !roomCodeRef.current) return
    // Until the stored revision is known, saving would either guess a base
    // revision or overwrite a newer copy. Wait for the load to settle.
    if (loadStatusRef.current !== 'ready') return
    if (stateRef.current.status === 'conflict') return

    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    latestObservedRef.current = { owner: draftOwnerIdRef.current, room: roomCodeRef.current, scene }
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
    saveEpochRef.current += 1
    inFlightRef.current = null
    failedSignatureRef.current = null
    autosave.cancel()
    baseRevisionRef.current = revision
    lastSignatureRef.current = signatureOfRef.current(getSceneRef.current())
    scheduledSignatureRef.current = null
    if (draftOwnerIdRef.current) clearRecoveryDraft(draftOwnerIdRef.current, roomCodeRef.current)
    updateState((previous) => markLessonSaved(previous, revision, null))
    loadStatusRef.current = 'ready'
    setLoadStatus('ready')
    setLoadError('')
  }, [autosave, updateState])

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
      stateRef.current.status === 'saved' &&
      lastSignatureRef.current === signatureOfRef.current(getSceneRef.current())
  }, [autosave, enqueue, notifyChange])
  const saveNow = useCallback(() => forceLatest(), [forceLatest])

  const reloadSaved = useCallback(async () => {
    const code = roomCodeRef.current
    if (!code || !enabledRef.current) return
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
    if (draftOwnerIdRef.current) clearRecoveryDraft(draftOwnerIdRef.current, code)
    autosave.cancel()
    lastSignatureRef.current = signatureOfRef.current(scene)
    scheduledSignatureRef.current = null
    onRestoreRef.current(scene, lesson)
    baseRevisionRef.current = lesson.revision
    restoreGuardUntilRef.current = Date.now() + RESTORE_GUARD_MS
    updateState((previous) =>
      markLessonLoaded(previous, lesson.revision, lesson.updatedAt),
    )
  }, [autosave, updateState])

  const overwriteSaved = useCallback(async () => {
    const revision = stateRef.current.conflictRevision
    if (revision === null || revision < 0) return
    // Adopt the revision the server reported, then write this board over it.
    baseRevisionRef.current = revision
    await forceLatest(true)
  }, [forceLatest])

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
    if (!code || !enabledRef.current) return
    if (loadStatusRef.current !== 'ready') return
    if (stateRef.current.status === 'conflict') return
    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    if (inFlightRef.current) {
      // A save is already using the current base revision. A concurrent
      // keepalive could race it, even if the user has returned to A. Preserve
      // the newest local intent; the running writer serializes it if still live.
      persistDraftFor(draftOwnerIdRef.current, code)
      return
    }
    if (signature === lastSignatureRef.current) return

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
    if (!enabled) return
    const onPageHide = () => flushForExit()
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [enabled, flushForExit])

  useEffect(() => {
    if (!enabled) return
    // A board too large for a keepalive request cannot be rescued during
    // unload, so navigation away while it has unsaved work must ask first
    // instead of silently dropping it (H-09).
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const status = stateRef.current.status
      if (status === 'idle' || status === 'loaded' || status === 'saved') return
      if (loadStatusRef.current !== 'ready') return
      persistDraftFor(draftOwnerIdRef.current, roomCodeRef.current)
      // Even when a keepalive request is attempted, the browser can cancel it;
      // ask before leaving while any change is unconfirmed.
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [enabled, persistDraftFor])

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

  return {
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
    persistDraftNow,
    shouldIgnoreEmptySnapshot,
    noteSnapshotContent,
  }
}
