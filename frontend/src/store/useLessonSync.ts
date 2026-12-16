import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchRoomLesson,
  isLessonConflict,
  saveRoomLesson,
} from '../services/lessons.ts'
import type { EquationObject } from '../types/board.ts'
import type { AnyGraphSpec, AnyGraphAnnotation } from '../types/graph.ts'
import type { LessonRecord } from '../types/lesson.ts'
import { LessonAutosave } from './lessonAutosave.ts'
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
  shouldQueueSave,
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
  saveNow: () => Promise<void>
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
  /** True while a just-restored board has not reached the live server yet. */
  shouldIgnoreEmptySnapshot: () => boolean
  /** Tell the hook a snapshot with content arrived, ending the guard. */
  noteSnapshotContent: (elementCount: number) => void
}

interface SaveSnapshot {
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
  const loadStatusRef = useRef<LessonLoadStatus>('idle')
  const restoreGuardUntilRef = useRef(0)
  const enabledRef = useRef(enabled)
  const roomCodeRef = useRef(roomCode)
  const disposedRef = useRef(false)
  /** Bumped whenever the stored copy changes hands: room switch, reload, unmount. */
  const saveEpochRef = useRef(0)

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

  const updateState = useCallback(
    (updater: (previous: LessonSaveState) => LessonSaveState) => {
      setState((previous) => {
        const next = updater(previous)
        stateRef.current = next
        return next
      })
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

  performSaveRef.current = async (snapshot, force) => {
    const code = roomCodeRef.current
    if (!code || !enabledRef.current || disposedRef.current) return
    if (!force && snapshot.signature === lastSignatureRef.current) return
    const epoch = saveEpochRef.current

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
        sameEpoch: saveEpochRef.current === epoch,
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
      if (disposition === 'still-pending') {
        // The room holds what was sent, but the board moved on while the request
        // was in flight. Labeling that "Saved" would tell the author their newer
        // work is stored when it is not; the queued save still has to run.
        updateState(markLessonPending)
        return
      }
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
        if (!uploader) return
        const uploaded = await uploader(saved.missingFileIds).catch(() => false)
        if (
          !uploaded ||
          disposedRef.current ||
          roomCodeRef.current !== code ||
          saveEpochRef.current !== epoch
        ) {
          return
        }
        const scene = getSceneRef.current()
        autosave.schedule({
          scene,
          signature: signatureOfRef.current(scene),
          force: true,
        })
        return
      }
      updateState((previous) =>
        markLessonSaved(previous, saved.revision, saved.updatedAt),
      )
    } catch (error) {
      if (disposedRef.current || roomCodeRef.current !== code || saveEpochRef.current !== epoch) return
      if (isLessonConflict(error)) {
        // Retrying the same payload can only produce another 409. Stop the
        // timer and let the user choose reload or overwrite.
        autosave.cancel()
        updateState((previous) =>
          markLessonConflict(previous, error.currentRevision, error.message),
        )
        return
      }
      updateState((previous) => markLessonFailed(previous, describeError(error)))
    }
  }

  // Load (or re-load) the stored copy for this room.
  useEffect(() => {
    // Any save still in flight belongs to the previous room or stored copy.
    saveEpochRef.current += 1
    if (!enabled || !roomCode) {
      loadStatusRef.current = 'idle'
      setLoadStatus('idle')
      return
    }

    let active = true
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
        if (!active || disposedRef.current) return

        if (!lesson) {
          // No saved copy yet: the first change creates one from revision 0.
          baseRevisionRef.current = 0
          const liveScene = getSceneRef.current()
          if (hasLiveContentRef.current() || liveScene.graphs.length > 0) {
            // The board already has content but nothing was ever saved: a
            // student drew before this page opened, or the first autosave never
            // landed. Recording the current signature as "saved" would strand
            // that content until someone happened to edit again, so queue the
            // write instead and let the status show it is unsaved.
            updateState(markLessonPending)
            autosave.schedule({
              scene: liveScene,
              signature: signatureOfRef.current(liveScene),
            })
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
          autosave.schedule({ scene: liveScene, signature: liveSignature })
        } else {
          lastSignatureRef.current = liveSignature
        }
        loadStatusRef.current = 'ready'
        setLoadStatus('ready')
      } catch (error) {
        if (!active || disposedRef.current) return
        loadStatusRef.current = 'error'
        setLoadStatus('error')
        setLoadError(describeError(error))
      }
    })()

    return () => {
      active = false
    }
  }, [autosave, enabled, roomCode, reloadToken, updateState])

  const notifyChange = useCallback(() => {
    if (!enabledRef.current || !roomCodeRef.current) return
    // Until the stored revision is known, saving would either guess a base
    // revision or overwrite a newer copy. Wait for the load to settle.
    if (loadStatusRef.current !== 'ready') return
    if (stateRef.current.status === 'conflict') return

    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    if (
      !shouldQueueSave({
        signature,
        lastSavedSignature: lastSignatureRef.current,
        queuedSignature: scheduledSignatureRef.current,
      })
    ) {
      return
    }
    scheduledSignatureRef.current = signature
    updateState(markLessonPending)
    autosave.schedule({ scene, signature })
  }, [autosave, updateState])

  const saveNow = useCallback(async () => {
    const scene = getSceneRef.current()
    autosave.schedule({ scene, signature: signatureOfRef.current(scene), force: true })
    await autosave.flush()
  }, [autosave])

  const reloadSaved = useCallback(async () => {
    const code = roomCodeRef.current
    if (!code) return
    const lesson = await fetchRoomLesson(code)
    if (!lesson) {
      updateState(initialLessonSaveState)
      baseRevisionRef.current = 0
      lastSignatureRef.current = signatureOfRef.current(getSceneRef.current())
      return
    }
    const scene: LessonScene = {
      elements: lesson.elements,
      equations: lesson.equations,
      graphs: lesson.graphs,
      graphAnnotations: lesson.graphAnnotations,
    }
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
    await saveNow()
  }, [saveNow])

  const flush = useCallback(async (): Promise<LessonSaveState> => {
    await autosave.flush()
    return stateRef.current
  }, [autosave])

  const flushForExit = useCallback(() => {
    const code = roomCodeRef.current
    if (!code || !enabledRef.current) return
    if (loadStatusRef.current !== 'ready') return
    if (stateRef.current.status === 'conflict') return
    const scene = getSceneRef.current()
    const signature = signatureOfRef.current(scene)
    if (signature === lastSignatureRef.current) return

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
  }, [])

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
      const scene = getSceneRef.current()
      const payload = buildLessonPayload({
        elements: scene.elements,
        equations: scene.equations,
        graphs: scene.graphs,
        graphAnnotations: scene.graphAnnotations,
        baseRevision: baseRevisionRef.current,
      })
      if (canSendKeepalive(payload)) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [enabled])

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

  return {
    state,
    loadStatus,
    loadError,
    retryLoad,
    saveNow,
    reloadSaved,
    overwriteSaved,
    notifyChange,
    flush,
    flushForExit,
    shouldIgnoreEmptySnapshot,
    noteSnapshotContent,
  }
}
