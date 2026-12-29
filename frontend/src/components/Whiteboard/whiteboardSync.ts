import {
  CaptureUpdateAction,
  reconcileElements,
} from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import {
  adoptAuthorityState,
  resolveSnapshotDecision,
  type SnapshotDecision,
} from './snapshotAuthority.ts'

export { decideSnapshotAction } from './snapshotAuthority.ts'
export type { SnapshotDecision } from './snapshotAuthority.ts'

type SceneElement = NonNullable<
  Parameters<ExcalidrawImperativeAPI['updateScene']>[0]['elements']
>[number]
export type SceneElements = readonly SceneElement[]

export interface SnapshotOptions {
  isSnapshot?: boolean
  stateLost?: boolean
  epoch?: string
  /**
   * The server's monotonic board version for this snapshot.
   *
   * Omitted for live `BOARD_UPDATE` broadcasts, which the server has already
   * ordered on the socket. Present for `BOARD_SNAPSHOT`, where it is the only
   * correct basis for "is this older than what I already applied?".
   */
  serverVersion?: number
  /** True for a live broadcast, which is reconciled with unsent local edits. */
  live?: boolean
  /** Exactly one locally confirmed, already server-accepted insertion. Never
   * capture a mixed remote update or another tab's edits into local undo. */
  captureAcceptedIds?: readonly string[]
}

export interface BoardMutationMeta {
  operationId: string
  baseRevision: number
  mode?: 'merge' | 'replace'
  kind?: 'edit' | 'reconnect' | 'restore'
  /** Element ids this client deliberately changed since its accepted scene. */
  changedElementIds?: string[]
}

export interface BoardMutation {
  operationId: string
  baseRevision: number
  mode: 'merge' | 'replace'
  kind: 'edit' | 'reconnect' | 'restore'
  elements: SceneElements
  fingerprint: string
  changedElementIds: string[]
}

export interface BoardAckPayload {
  operationId?: string | null
  boardRevision?: number
  version?: number
  applied?: boolean
  duplicate?: boolean
  changedIds?: string[]
  conflictIds?: string[]
  elements?: unknown[]
}

export interface BoardSyncConflict {
  kind: 'conflict' | 'rejected'
  operationId: string
  code?: string
  message?: string
  conflictIds: string[]
  localElements: SceneElements
  serverElements: SceneElements
  serverRevision: number
}

export interface BoardAckOutcome {
  matched: boolean
  applied: boolean
  duplicate: boolean
  conflict: BoardSyncConflict | null
}

type EmitMutation = (elements: SceneElements, meta: BoardMutationMeta) => void
const BOARD_EDIT_INTERVAL_MS = 60
const BOARD_ACK_RETRY_MS = 2000

function newOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function elementKey(element: unknown): [number, number] {
  const record = element as { version?: unknown; versionNonce?: unknown }
  const version = typeof record?.version === 'number' ? record.version : 0
  const nonce = typeof record?.versionNonce === 'number' ? record.versionNonce : 0
  return [version, -nonce]
}

/** Key order is an encoding detail, not a peer edit. Used only when
 * proving an exact origin-only accepted insertion can enter local history. */
function stableElementJson(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(stableElementJson).join(',')+']'
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stableElementJson((value as Record<string,unknown>)[k])).join(',')+'}'
  return JSON.stringify(value)??'null'
}

function elementJson(element: unknown): string {
  try {
    return JSON.stringify(element)
  } catch {
    return String(element)
  }
}

function versionNumber(element: unknown): number {
  const record = element as { version?: unknown }
  return typeof record?.version === 'number' && Number.isFinite(record.version)
    ? record.version
    : 0
}

function elementId(element: unknown): string | null {
  const record = element as { id?: unknown }
  return typeof record?.id === 'string' ? record.id : null
}

function boundedNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 1000) / 1000
    : 0
}

/**
 * Content- and element-aware identity of one scene element.
 *
 * `getSceneVersion` sums element versions, so a move of one element can be
 * cancelled out by an unrelated version bump elsewhere (or by a remote update
 * that lands between queueing and flushing) and the change is suppressed.
 * This fingerprint is computed per element and includes the mutation markers
 * Excalidraw bumps on every edit plus geometry, so transforms that only move
 * x/y (and style fields) are always detected.
 */
export function elementFingerprint(element: unknown): string {
  const record = (element ?? {}) as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  const version = boundedNumber(record.version)
  const nonce = boundedNumber(record.versionNonce)
  const deleted = record.isDeleted ? 1 : 0
  const geometry = [
    record.x,
    record.y,
    record.width,
    record.height,
    record.angle,
    record.opacity,
    record.strokeColor,
    record.backgroundColor,
    record.fillStyle,
    record.strokeStyle,
    record.roughness,
    record.strokeWidth,
    record.fontSize,
    record.points ? (record.points as unknown[]).length : 0,
    record.text ? String(record.text).length : 0,
  ]
    .map((value) =>
      typeof value === 'string' ? value : boundedNumber(value),
    )
    .join(',')
  return `${id}|${version}|${nonce}|${deleted}|${geometry}|${
    typeof record.updated === 'number' ? record.updated : ''
  }`
}

/** Collision-free fingerprint of the whole scene (order independent). */
export function sceneFingerprint(elements: readonly unknown[]): string {
  return elements.map(elementFingerprint).sort().join('\n')
}

/** Stable content hash (for snapshot equality checks, not ordering). */
export function sceneContentHash(elements: readonly unknown[]): number {
  const fingerprint = sceneFingerprint(elements)
  let hash = 5381
  for (let index = 0; index < fingerprint.length; index += 1) {
    hash = ((hash << 5) + hash + fingerprint.charCodeAt(index)) >>> 0
  }
  return hash
}

/** Ids whose element content differs between the local scene and a baseline. */
export function changedElementIdsSince(
  elements: readonly unknown[],
  baseline: readonly unknown[],
): string[] {
  const baselineById = new Map<string, string>()
  for (const element of baseline) {
    const id = elementId(element)
    if (id) baselineById.set(id, elementFingerprint(element))
  }
  const changed: string[] = []
  for (const element of elements) {
    const id = elementId(element)
    if (!id) continue
    if (baselineById.get(id) !== elementFingerprint(element)) changed.push(id)
  }
  return changed
}

/**
 * Per-element reconciliation mirroring the server's rule. Excalidraw's
 * `reconcileElements` is preferred (it also understands an element currently
 * being edited/resized), with this deterministic fallback for minimal scenes.
 */
function reconcileWithLibrary(
  api: ExcalidrawImperativeAPI,
  local: SceneElements,
  remote: SceneElements,
): SceneElements {
  try {
    const appState = api.getAppState?.()
    if (appState) {
      const reconciled = reconcileElements(
        local as unknown as Parameters<typeof reconcileElements>[0],
        remote as unknown as Parameters<typeof reconcileElements>[1],
        appState,
      )
      return [...reconciled] as unknown as SceneElements
    }
  } catch {
    // Fall through to the deterministic per-element merge below.
  }
  return reconcileScenes(local, remote)
}

export function reconcileScenes(local: SceneElements, remote: SceneElements): SceneElements {
  const localById = new Map<string, unknown>()
  for (const element of local) {
    const id = elementId(element)
    if (id) localById.set(id, element)
  }
  const remoteIds = new Set<string>()
  const result: SceneElement[] = []
  for (const remoteElement of remote) {
    const id = elementId(remoteElement)
    if (!id) {
      result.push(remoteElement as never)
      continue
    }
    remoteIds.add(id)
    const localElement = localById.get(id)
    if (!localElement) {
      result.push(remoteElement as never)
      continue
    }
    const [localVersion, localNonce] = elementKey(localElement)
    const [remoteVersion, remoteNonce] = elementKey(remoteElement)
    const localNewer =
      localVersion > remoteVersion ||
      (localVersion === remoteVersion && localNonce > remoteNonce)
    const same =
      localVersion === remoteVersion &&
      localNonce === remoteNonce &&
      elementJson(localElement) === elementJson(remoteElement)
    if (localNewer || same) {
      result.push(localElement as never)
    } else {
      result.push(remoteElement as never)
    }
  }
  for (const localElement of local) {
    const id = elementId(localElement)
    if (id && !remoteIds.has(id)) result.push(localElement as never)
  }
  return result
}

function snapshotScene(elements: readonly unknown[]): SceneElements {
  return elements as SceneElements
}

/**
 * Excalidraw mutates element objects in place while dragging or resizing.
 * The controller's baselines and pending snapshots must never share object
 * references with the live scene, or local geometry changes would also mutate
 * the "accepted" baseline and be mistaken for an unchanged scene.
 */
function cloneElement(element: unknown): SceneElement {
  return JSON.parse(JSON.stringify(element)) as SceneElement
}

function cloneElements(elements: readonly unknown[]): SceneElements {
  return elements.map(cloneElement)
}

function randomNonce(): number {
  return Math.floor(Math.random() * 0x7fffffff)
}

export class WhiteboardSyncController {
  /** Last authoritative server revision this client accepted (snapshot/ack/broadcast). */
  private lastAcceptedRevision = -1
  private lastSeenSnapshotRevision = 0
  private lastAppliedServerVersion = -1
  private lastEpoch: string | null = null
  private isApplyingRemote = false
  /**
   * The scene this client treats as authoritative: the last snapshot, ack or
   * explicit recovery it applied. A non-writer is compared against it so a stray
   * local edit can be undone instead of being left on screen unsent.
   */
  private accepted: SceneElements = []
  private acceptedFingerprintCache: string | null = null
  private get acceptedElements(): SceneElements { return this.accepted }
  private set acceptedElements(next: SceneElements) {
    this.accepted = next
    this.acceptedFingerprintCache = null
  }
  /** Accepted arrays are cloned before assignment; live vendor arrays may mutate in place. */
  getAcceptedFingerprint(): string {
    return this.acceptedFingerprintCache ??= sceneFingerprint(this.accepted)
  }
  private pendingTimer: number | null = null
  private pendingIntervalMs = BOARD_EDIT_INTERVAL_MS
  private pendingElements: SceneElements | null = null
  private pendingEmit: EmitMutation | null = null
  private readyImageForFrame: ((element: SceneElement) => boolean) | undefined
  private inflight: BoardMutation | null = null
  private ackRetryTimer: number | null = null
  private transportPaused = false
  private transportEpoch = 0
  private conflict: BoardSyncConflict | null = null
  private lastEmit: EmitMutation | null = null
  /**
   * Element ids this client deliberately mutated since the accepted scene.
   * Remote writes never enter this set, so a stale copy that merely differs
   * from a newer accepted element is never promoted over it (C-02).
   */
  private locallyMutatedIds = new Set<string>()
  /** Last scene frame observed locally, used to detect genuine local edits. */
  private lastObservedElements: SceneElements = []

  /**
   * Apply an authoritative snapshot when it is safe to do so.
   *
   * Returns the decision taken so callers can surface conflicts instead of
   * silently ignoring them (the previous behaviour).
   */
  applyRemoteElements(
    api: ExcalidrawImperativeAPI | null,
    rawElements: readonly unknown[],
    options: SnapshotOptions = {},
  ): SnapshotDecision {
    const elements = snapshotScene(rawElements)
    if (options.serverVersion !== undefined && options.serverVersion >= 0) {
      this.lastSeenSnapshotRevision = options.serverVersion
    }

    if (!api) {
      return elements.length === 0 ? 'apply-empty' : 'apply'
    }

    if (options.live) {
      this.applyLiveReconcile(api, elements, options.serverVersion, options.captureAcceptedIds)
      return elements.length === 0 ? 'apply-empty' : 'apply'
    }

    // A live update carries no server version: it arrives on an ordered socket
    // and the server has already accepted it as the new board.
    if (options.serverVersion === undefined && !options.isSnapshot) {
      this.applyLiveReconcile(api, elements, undefined)
      return elements.length === 0 ? 'apply-empty' : 'apply'
    }

    const localElements = api.getSceneElementsIncludingDeleted()

    const { decision } = resolveSnapshotDecision(
      {
        lastAppliedServerVersion: this.lastAppliedServerVersion,
        lastEpoch: this.lastEpoch,
      },
      {
        localCount: localElements.length,
        localSceneVersion: sceneContentHash(localElements),
        incomingCount: elements.length,
        incomingSceneVersion: sceneContentHash(elements),
        serverVersion: options.serverVersion ?? this.lastAcceptedRevision,
        stateLost: Boolean(options.stateLost),
        epoch: options.epoch,
      },
    )

    if (
      decision === 'stale' ||
      decision === 'state-lost' ||
      decision === 'conflict-local-content'
    ) {
      // Keep the previous baseline: an unresolved conflict must stay visible on
      // the next snapshot rather than being reclassified as "stale".
      return decision
    }

    if (this.hasPendingLocalWork()) {
      // A reconnect snapshot must not erase an edit whose ack is still
      // outstanding. Reconcile it and let the pending mutation retransmit.
      this.applyReconciledScene(api, localElements, elements, options.serverVersion)
    } else {
      this.forceApply(api, elements, options.serverVersion)
    }

    const nextState = adoptAuthorityState(
      {
        lastAppliedServerVersion: this.lastAppliedServerVersion,
        lastEpoch: this.lastEpoch,
      },
      decision,
      options.epoch,
      options.serverVersion ?? this.lastAcceptedRevision,
    )
    this.lastAppliedServerVersion = nextState.lastAppliedServerVersion
    this.lastEpoch = nextState.lastEpoch
    if (options.serverVersion !== undefined) {
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, options.serverVersion)
    }

    return decision
  }

  private hasPendingLocalWork(): boolean {
    return this.inflight !== null || this.pendingElements !== null || this.conflict !== null
  }

  private applyReconciledScene(
    api: ExcalidrawImperativeAPI,
    local: SceneElements,
    remote: SceneElements,
    serverVersion?: number,
  ): void {
    const conflict = this.conflict
    let reconciled = reconcileWithLibrary(api, local, remote)
    if (conflict && conflict.conflictIds.length > 0) {
      const localById = new Map<string, unknown>()
      for (const element of local) {
        const id = elementId(element)
        if (id) localById.set(id, element)
      }
      const conflictIds = new Set(conflict.conflictIds)
      reconciled = reconciled.map((element) => {
        const id = elementId(element)
        if (id && conflictIds.has(id) && localById.has(id)) {
          return localById.get(id) as never
        }
        return element
      })
    }
    this.writeScene(api, reconciled)
    this.acceptedElements = cloneElements(remote)
    this.pruneLocallyMutated(reconciled)
    if (serverVersion !== undefined && serverVersion >= 0) {
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, serverVersion)
      this.lastAppliedServerVersion = Math.max(this.lastAppliedServerVersion, serverVersion)
    }
  }

  private applyLiveReconcile(
    api: ExcalidrawImperativeAPI,
    remote: SceneElements,
    serverVersion?: number,
    captureAcceptedIds?: readonly string[],
  ): void {
    const local = api.getSceneElementsIncludingDeleted()
    let reconciled = reconcileWithLibrary(api, local, remote)
    // Never let a broadcast silently erase an edit this client has not had
    // acknowledged yet. Keep those elements visible until the ack settles the
    // conflict explicitly.
    const unsent = new Map<string, unknown>()
    for (const source of [this.inflight?.elements, this.pendingElements]) {
      if (!source) continue
      for (const element of source) {
        const id = elementId(element)
        if (id) unsent.set(id, element)
      }
    }
    const remoteById = new Map<string, unknown>()
    for (const element of remote) {
      const id = elementId(element)
      if (id) remoteById.set(id, element)
    }
    if (unsent.size > 0) {
      reconciled = reconciled.map((element) => {
        const id = elementId(element)
        if (!id || !unsent.has(id)) return element
        const localCandidate = unsent.get(id)
        const remoteCandidate = remoteById.get(id)
        if (
          remoteCandidate &&
          elementJson(localCandidate) !== elementJson(remoteCandidate) &&
          !this.isElementFromAccepted(localCandidate)
        ) {
          return cloneElement(localCandidate) as never
        }
        return element
      })
    }
    // S8 origin may undo only the exact accepted additions. Refuse capture
    // if reconciliation brings in another edit or any intended id is already
    // here. The ordinary remote frame is still applied in either case.
    let canCapture=false
    if(captureAcceptedIds?.length&&unsent.size===0){
      const ids=new Set(captureAcceptedIds)
      const before=new Map(local.map(e=>[elementId(e),stableElementJson(e)]))
      const other=reconciled.filter(e=>!ids.has(elementId(e)??''))
      canCapture=other.length===local.length&&
      other.every(e=>before.get(elementId(e))===stableElementJson(e))&&
      [...ids].every(id=>!before.has(id)&&reconciled.some(e=>elementId(e)===id&&!e.isDeleted))
    }
    this.writeScene(api, reconciled, canCapture?CaptureUpdateAction.IMMEDIATELY:CaptureUpdateAction.NEVER)
    this.acceptedElements = cloneElements(remote)
    this.pruneLocallyMutated(reconciled)
    if (serverVersion !== undefined && serverVersion >= 0) {
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, serverVersion)
      this.lastAppliedServerVersion = Math.max(this.lastAppliedServerVersion, serverVersion)
    }
  }

  private isElementFromAccepted(element: unknown): boolean {
    const id = elementId(element)
    if (!id) return false
    return this.acceptedElements.some(
      (accepted) => elementId(accepted) === id && elementJson(accepted) === elementJson(element),
    )
  }

  private writeScene(api: ExcalidrawImperativeAPI, elements: SceneElements, captureUpdate:NonNullable<Parameters<ExcalidrawImperativeAPI['updateScene']>[0]['captureUpdate']>=CaptureUpdateAction.NEVER): void {
    this.isApplyingRemote = true
    // Excalidraw emits onChange asynchronously after updateScene, possibly
    // after isApplyingRemote has been cleared. Recording the written frame as
    // the observed frame keeps that echo from looking like a local mutation.
    this.lastObservedElements = cloneElements(elements)
    try {
      api.updateScene({
        elements,
        captureUpdate,
      })
    } finally {
      window.setTimeout(() => {
        this.isApplyingRemote = false
      }, 0)
    }
  }

  private noteLocalFrame(elements: SceneElements): void {
    const previous = new Map<string, string>()
    for (const element of this.lastObservedElements) {
      const id = elementId(element)
      if (id) previous.set(id, elementFingerprint(element))
    }
    for (const element of elements) {
      const id = elementId(element)
      if (!id) continue
      if (previous.get(id) !== elementFingerprint(element)) {
        this.locallyMutatedIds.add(id)
      }
    }
    this.lastObservedElements = cloneElements(elements)
  }

  private acceptedById(): Map<string, unknown> {
    const map = new Map<string, unknown>()
    for (const element of this.acceptedElements) {
      const id = elementId(element)
      if (id) map.set(id, element)
    }
    return map
  }

  private pruneLocallyMutated(localElements: readonly unknown[]): void {
    if (this.locallyMutatedIds.size === 0) return
    const localById = new Map<string, string>()
    for (const element of localElements) {
      const id = elementId(element)
      if (id) localById.set(id, elementFingerprint(element))
    }
    const accepted = this.acceptedById()
    for (const id of [...this.locallyMutatedIds]) {
      const acceptedElement = accepted.get(id)
      const localFingerprint = localById.get(id)
      if (!acceptedElement && localFingerprint === undefined) {
        this.locallyMutatedIds.delete(id)
      } else if (
        acceptedElement !== undefined &&
        localFingerprint === elementFingerprint(acceptedElement)
      ) {
        this.locallyMutatedIds.delete(id)
      }
    }
  }

  /**
   * Apply a snapshot regardless of local content. Used by explicit recovery.
   *
   * When `serverVersion` is supplied the authority baseline is adopted too, so
   * the next snapshot is ordered against the board the user just accepted.
   */
  forceApply(
    api: ExcalidrawImperativeAPI | null,
    rawElements: readonly unknown[],
    serverVersion?: number,
  ): void {
    if (!api) return
    const elements = snapshotScene(rawElements)
    this.acceptedElements = cloneElements(elements)
    this.locallyMutatedIds.clear()
    if (serverVersion !== undefined) {
      this.lastAppliedServerVersion = serverVersion
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, serverVersion)
    }
    this.writeScene(api, elements)
  }

  /** Reset counters from a correlated recovery receipt without repainting over local work. */
  adoptRecoveredSnapshot(elements: readonly unknown[], revision: number, epoch?: string): void {
    if (!epoch || !Number.isInteger(revision) || revision < 0) return
    if (this.lastEpoch === epoch && this.lastAcceptedRevision > revision) return
    this.lastEpoch = epoch
    this.lastAcceptedRevision = revision
    this.lastAppliedServerVersion = revision
    this.lastSeenSnapshotRevision = revision
    this.acceptedElements = cloneElements(snapshotScene(elements))
  }

  /** True while a remote scene is being written into the board. */
  get isApplyingRemoteNow(): boolean {
    return this.isApplyingRemote
  }

  /** The last scene this client accepted from the server or a saved lesson. */
  getAcceptedElements(): SceneElements {
    return this.acceptedElements
  }

  getAcceptedRevision(): number {
    return this.lastAcceptedRevision
  }

  getSnapshotRevision(): number {
    return this.lastSeenSnapshotRevision
  }

  getPendingMutation(): BoardMutation | null {
    return this.inflight
  }

  /**
   * Apply an authoritative whole-board reset (host clear or BOARD_CLEARED).
   * Drops any queued/inflight local mutation so it cannot resurrect content
   * that the server just cleared.
   */
  applyAuthoritativeReset(
    api: ExcalidrawImperativeAPI | null,
    rawElements: readonly unknown[],
    serverVersion: number,
  ): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
    this.pendingElements = null
    this.pendingEmit = null
    this.readyImageForFrame = undefined
    this.clearAckRetry()
    this.inflight = null
    this.conflict = null
    this.locallyMutatedIds.clear()
    const elements = snapshotScene(rawElements)
    this.acceptedElements = cloneElements(elements)
    this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, serverVersion)
    this.lastAppliedServerVersion = Math.max(this.lastAppliedServerVersion, serverVersion)
    this.lastSeenSnapshotRevision = Math.max(this.lastSeenSnapshotRevision, serverVersion)
    if (api) this.writeScene(api, elements)
  }

  getConflict(): BoardSyncConflict | null {
    return this.conflict
  }

  hasPendingWork(): boolean {
    return this.inflight !== null || this.pendingElements !== null || this.conflict !== null
  }

  /**
   * A native paste/drop creates an image object before its asynchronous file
   * id is assigned. A server echo of that incomplete object replaces the
   * live object Excalidraw is still initializing. Keep new incomplete images
   * private until their native identity and geometry are ready. Known
   * server/in-flight ids must remain eligible for ordinary edits/deletions.
   */
  projectShareableElements(
    elements: SceneElements,
    readyImage?: (element: SceneElement) => boolean,
  ): SceneElements {
    if (!elements.some(e => e.type === 'image')) return elements
    const known = new Set([...this.acceptedElements, ...(this.inflight?.elements ?? [])].map(e => e.id))
    return elements.filter(element => element.type !== 'image' || known.has(element.id) ||
      (!element.isDeleted && typeof element.fileId === 'string' && element.fileId.length > 0 &&
       element.width > 0 && element.height > 0 && (!readyImage || readyImage(element))))
  }

  /**
   * Queue a local scene for broadcast. The mutation is only marked accepted
   * when its BOARD_ACK arrives; a local timer firing proves nothing.
   */
  scheduleLocalBroadcast(
    elements: SceneElements,
    canWrite: boolean,
    onEmit: (elementsToSend: SceneElements, meta: BoardMutationMeta) => void,
    throttleMs = BOARD_EDIT_INTERVAL_MS,
    readyImage?: (element: SceneElement) => boolean,
  ): void {
    if (!canWrite) return
    // Ignore the echo of writeScene's own updateScene, but not a genuine local
    // frame that arrives before the remote-apply gate closes: Excalidraw can
    // dispatch the pointerup finalize ahead of the 0 ms timer, and a dropped
    // finalize frame (a rotation, an arrow binding) is never reported again.
    if (
      this.isApplyingRemote &&
      sceneFingerprint(elements) === sceneFingerprint(this.lastObservedElements)
    ) {
      return
    }
    // Record which elements this frame changed locally before any early return.
    this.noteLocalFrame(elements)
    this.readyImageForFrame = readyImage
    const shareable = this.projectShareableElements(elements, readyImage)
    const fingerprint = sceneFingerprint(shareable)
    if (fingerprint === this.getAcceptedFingerprint() && !this.hasPendingLocalWork()) {
      return
    }
    if (
      this.pendingElements !== null &&
      sceneFingerprint(this.pendingElements) === fingerprint
    ) {
      return
    }
    if (this.inflight !== null && this.inflight.fingerprint === fingerprint) return

    this.pendingElements = cloneElements(shareable)
    this.pendingEmit = onEmit
    this.pendingIntervalMs = throttleMs
    this.lastEmit = onEmit
    this.schedulePendingFlush()
  }

  private schedulePendingFlush(api?: ExcalidrawImperativeAPI | null): void {
    if (this.transportPaused || this.pendingTimer !== null || this.inflight !== null || this.conflict !== null) return
    const epoch = this.transportEpoch
    this.pendingTimer = window.setTimeout(() => {
      if (epoch !== this.transportEpoch || this.transportPaused) return
      this.pendingTimer = null
      this.flushPending(api)
    }, this.pendingIntervalMs)
  }

  private flushPending(api?: ExcalidrawImperativeAPI | null): void {
    if (this.transportPaused || this.inflight !== null || this.conflict !== null) return
    const rawLatest = this.pendingElements
    const emit = this.pendingEmit ?? this.lastEmit
    if (!rawLatest || !emit) return
    this.pendingElements = null
    const latest = this.rebaseLocalOverAccepted(rawLatest)
    if (sceneFingerprint(latest) === this.getAcceptedFingerprint()) {
      if (api) {
        const current = api.getSceneElementsIncludingDeleted()
        const shareable = this.projectShareableElements(current, this.readyImageForFrame)
        if (sceneFingerprint(shareable) !== this.getAcceptedFingerprint()) {
          // Reconcile only locally private image objects here, retaining the
          // live references used by the vendor asynchronous initializer.
          const shareableIds = new Set(shareable.map(e => e.id))
          const privateImages = current.filter(e => !shareableIds.has(e.id))
          const reconciled = reconcileWithLibrary(api, privateImages, cloneElements(this.acceptedElements))
          this.writeScene(api, reconciled)
          this.pruneLocallyMutated(reconciled)
        }
      }
      return
    }
    this.emitMutation(latest, emit, {
      operationId: newOperationId(),
      baseRevision: Math.max(this.lastAcceptedRevision, 0),
      mode: 'merge',
      kind: 'edit',
    })
  }

  /**
   * Reconcile a local candidate against the accepted scene before sending.
   *
   * - An element this client never touched (not in `locallyMutatedIds`) that
   *   merely differs from a newer accepted version is stale: adopt the accepted
   *   element instead of promoting old geometry above it (C-02).
   * - A deliberate local edit or undo of a touched element that restored an
   *   older Excalidraw version is promoted above the accepted version so the
   *   server's per-element version merge accepts it.
   */
  private rebaseLocalOverAccepted(elements: SceneElements): SceneElements {
    const acceptedById = this.acceptedById()
    return elements.map((element) => {
      const id = elementId(element)
      if (!id) return element
      const accepted = acceptedById.get(id)
      if (!accepted) return element
      if (elementJson(accepted) === elementJson(element)) {
        this.locallyMutatedIds.delete(id)
        return element
      }
      if (!this.locallyMutatedIds.has(id)) {
        return accepted as never
      }
      const acceptedVersion = versionNumber(accepted)
      const localVersion = versionNumber(element)
      if (localVersion > acceptedVersion) return element
      return {
        ...element,
        version: acceptedVersion + 1,
        versionNonce: randomNonce(),
      } as never
    })
  }

  private emitMutation(
    elements: SceneElements,
    emit: EmitMutation,
    meta: { operationId: string; baseRevision: number; mode: 'merge' | 'replace'; kind: 'edit' | 'reconnect' | 'restore' },
  ): BoardMutation {
    const snapshot = cloneElements(elements)
    const changedElementIds = changedElementIdsSince(snapshot, this.acceptedElements)
    const mutation: BoardMutation = {
      operationId: meta.operationId,
      baseRevision: meta.baseRevision,
      mode: meta.mode,
      kind: meta.kind,
      elements: snapshot,
      fingerprint: sceneFingerprint(snapshot),
      changedElementIds,
    }
    this.inflight = mutation
    this.lastEmit = emit
    this.armAckRetry(mutation, emit)
    this.sendMutation(mutation, emit)
    return mutation
  }

  private sendMutation(mutation: BoardMutation, emit: EmitMutation): void {
    if (this.transportPaused) return
    emit(mutation.elements, {
      operationId: mutation.operationId,
      baseRevision: mutation.baseRevision,
      mode: mutation.mode,
      kind: mutation.kind,
      changedElementIds: mutation.changedElementIds,
    })
  }

  private clearAckRetry(): void {
    if (this.ackRetryTimer === null) return
    window.clearTimeout(this.ackRetryTimer)
    this.ackRetryTimer = null
  }

  private armAckRetry(mutation: BoardMutation, emit: EmitMutation): void {
    this.clearAckRetry()
    if (this.transportPaused || mutation.mode !== 'merge') return
    const epoch = this.transportEpoch
    // A frame discarded before the server reads its operation id has no
    // matching response. Retry once with the same id so queued edits can drain.
    this.ackRetryTimer = window.setTimeout(() => {
      if (epoch !== this.transportEpoch || this.transportPaused) return
      this.ackRetryTimer = null
      if (this.inflight === mutation) this.sendMutation(mutation, emit)
    }, BOARD_ACK_RETRY_MS)
  }

  /** A socket generation ended. Preserve the original immutable in-flight
   * envelope and queued local edits but fence all automatic sends until the
   * next authority snapshot has been applied and its receipt confirmed. */
  pauseTransport(): void {
    this.transportPaused = true
    this.transportEpoch++
    this.clearAckRetry()
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
  }

  /** The matching socket is ready. Explicit conflict recovery may allow its
   * reviewed replacement without first replaying competing automatic ink. */
  resumeTransport(emit?: EmitMutation, replay = true): boolean {
    this.transportPaused = false
    return replay && this.retransmitPending(emit)
  }

  /**
   * Retransmit the outstanding mutation (same operation id, so the server's
   * idempotency ledger seals a lost ack). Called after reconnect/snapshot.
   */
  retransmitPending(emit?: EmitMutation): boolean {
    if (this.transportPaused || this.conflict !== null) return false
    const send = emit ?? this.lastEmit
    if (!send) return false
    if (this.inflight) {
      const mutation = this.inflight
      this.armAckRetry(mutation, send)
      // Reconnect is the transport event, not a new meaning for an edit
      // already sent. A replay keeps the entire original operation envelope.
      this.sendMutation(mutation, send)
      return true
    }
    if (this.pendingElements) {
      if (this.pendingTimer !== null) {
        window.clearTimeout(this.pendingTimer)
        this.pendingTimer = null
      }
      this.flushPending()
      return true
    }
    return false
  }

  /**
   * Handle a BOARD_ACK (or an idempotent duplicate). Out-of-order acks for an
   * operation that is no longer outstanding are ignored.
   */
  handleBoardAck(
    api: ExcalidrawImperativeAPI | null,
    payload: BoardAckPayload,
    emit?: EmitMutation,
  ): BoardAckOutcome {
    const incomingOperationId =
      typeof payload.operationId === 'string' ? payload.operationId : null
    if (
      incomingOperationId !== null &&
      this.inflight !== null &&
      incomingOperationId !== this.inflight.operationId
    ) {
      return { matched: false, applied: false, duplicate: false, conflict: this.conflict }
    }
    if (this.inflight === null) {
      // A late ack for an already settled operation: harmless, never re-applied.
      return { matched: false, applied: false, duplicate: true, conflict: this.conflict }
    }
    this.clearAckRetry()
    const operation = this.inflight
    const revision = payload.boardRevision ?? payload.version
    const serverElements = snapshotScene(payload.elements ?? [])
    const conflictIds = Array.isArray(payload.conflictIds)
      ? payload.conflictIds.filter((id): id is string => typeof id === 'string')
      : []
    const applied = payload.applied !== false
    const duplicate = Boolean(payload.duplicate)

    if (revision !== undefined && revision >= 0) {
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, revision)
      this.lastAppliedServerVersion = Math.max(this.lastAppliedServerVersion, revision)
    }

    if (!applied || conflictIds.length > 0) {
      this.inflight = null
      const conflict: BoardSyncConflict = {
        kind: 'conflict',
        operationId: operation.operationId,
        conflictIds,
        localElements: operation.elements,
        serverElements: cloneElements(serverElements),
        serverRevision: revision ?? this.lastAcceptedRevision,
      }
      this.conflict = conflict
      if (api) {
        if (conflictIds.length > 0) {
          this.applyReconciledScene(api, api.getSceneElementsIncludingDeleted(), serverElements, revision)
        } else {
          this.acceptedElements = cloneElements(serverElements)
        }
      } else {
        this.acceptedElements = cloneElements(serverElements)
      }
      return { matched: true, applied: false, duplicate, conflict }
    }

    this.inflight = null
    if (this.conflict && this.conflict.kind === 'conflict') {
      this.conflict = null
    }
    let localAfterAck: readonly unknown[] = []
    if (api) {
      const local = api.getSceneElementsIncludingDeleted()
      const reconciled = reconcileWithLibrary(api, local, serverElements)
      this.writeScene(api, reconciled)
      localAfterAck = reconciled
    }
    this.acceptedElements = cloneElements(serverElements)
    this.pruneLocallyMutated(
      localAfterAck.length > 0
        ? localAfterAck
        : api
          ? api.getSceneElementsIncludingDeleted()
          : serverElements,
    )

    // A quick acknowledgement must not bypass the send interval. Keep
    // collecting points and send the latest frame against the new revision.
    if (this.pendingElements !== null) {
      this.pendingEmit = emit ?? this.pendingEmit
      this.schedulePendingFlush(api)
    }
    return { matched: true, applied: true, duplicate, conflict: null }
  }

  /** Handle an ERROR frame carrying this board operation's id. */
  handleBoardReject(
    code: string,
    message: string,
    operationId: string | null,
    boardRevision?: number,
  ): BoardSyncConflict | null {
    if (operationId !== null) {
      if (this.inflight === null || this.inflight.operationId !== operationId) {
        return this.conflict
      }
    } else if (this.inflight === null) {
      return this.conflict
    }
    const operation = this.inflight
    if (!operation) return this.conflict
    this.clearAckRetry()
    this.inflight = null
    if (boardRevision !== undefined && boardRevision >= 0) {
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, boardRevision)
    }
    const conflict: BoardSyncConflict = {
      kind: 'rejected',
      operationId: operation.operationId,
      code,
      message,
      conflictIds: [],
      localElements: operation.elements,
      serverElements: this.acceptedElements,
      serverRevision: boardRevision ?? this.lastAcceptedRevision,
    }
    this.conflict = conflict
    return conflict
  }

  /**
   * Resolve an explicit conflict. `keepLocal` rebases the local elements above
   * the server's versions and retransmits; `acceptServer` discards the local
   * conflicting state.
   */
  resolveConflict(
    api: ExcalidrawImperativeAPI | null,
    choice: 'keepLocal' | 'acceptServer',
    emit?: EmitMutation,
  ): BoardSyncConflict | null {
    const conflict = this.conflict
    if (!conflict) return null
    if (choice === 'acceptServer') {
      if (api) this.forceApply(api, conflict.serverElements, conflict.serverRevision)
      else this.acceptedElements = cloneElements(conflict.serverElements)
      this.acceptedElements = cloneElements(conflict.serverElements)
      this.locallyMutatedIds.clear()
      this.conflict = null
      this.pendingElements = null
      return null
    }

    const source = api ? api.getSceneElementsIncludingDeleted() : conflict.localElements
    const serverById = new Map<string, unknown>()
    for (const element of conflict.serverElements) {
      const id = elementId(element)
      if (id) serverById.set(id, element)
    }
    const conflictIds = new Set(conflict.conflictIds)
    const rebased = source.map((element) => {
      const id = elementId(element)
      if (!id) return element
      const server = serverById.get(id)
      const shouldRebase =
        server !== undefined &&
        (conflictIds.has(id) || elementJson(server) !== elementJson(element))
      if (!shouldRebase) return element
      const [serverVersion] = elementKey(server)
      const [localVersion] = elementKey(element)
      return {
        ...(element as Record<string, unknown>),
        version: Math.max(serverVersion, localVersion) + 1,
        versionNonce: randomNonce(),
      } as never
    })
    this.acceptedElements = cloneElements(conflict.serverElements)
    this.conflict = null
    if (api) this.writeScene(api, rebased)
    const send = emit ?? this.lastEmit
    if (send) {
      this.emitMutation(rebased, send, {
        operationId: newOperationId(),
        baseRevision: Math.max(conflict.serverRevision, this.lastAcceptedRevision, 0),
        mode: 'merge',
        kind: 'edit',
      })
    }
    return null
  }

  /**
   * Deliberately replace the whole board (restart recovery / lesson upload).
   * Still acknowledged; a stale base revision is refused by the server rather
   * than overwriting concurrent work.
   */
  requestReplacement(
    elements: SceneElements,
    baseRevision: number,
    emit: EmitMutation,
    kind: 'edit' | 'reconnect' | 'restore' = 'restore',
  ): BoardMutation {
    const operation = this.emitMutation(elements, emit, {
      operationId: newOperationId(),
      baseRevision,
      mode: 'replace',
      kind,
    })
    this.pendingElements = null
    return operation
  }

  /** Drop outstanding local state after the user accepts the server copy. */
  discardLocalChanges(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
    this.pendingElements = null
    this.clearAckRetry()
    this.inflight = null
    this.conflict = null
    this.locallyMutatedIds.clear()
  }

  dispose(): void {
    this.transportEpoch++
    this.transportPaused = false
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
    this.pendingElements = null
    this.pendingEmit = null
    this.clearAckRetry()
    this.inflight = null
    this.conflict = null
    this.lastEmit = null
  }
}
