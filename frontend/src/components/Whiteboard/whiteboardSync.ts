import {
  CaptureUpdateAction,
  getSceneVersion,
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
}

export interface BoardMutationMeta {
  operationId: string
  baseRevision: number
  mode?: 'merge' | 'replace'
  kind?: 'edit' | 'reconnect' | 'restore'
  retransmit?: boolean
}

export interface BoardMutation {
  operationId: string
  baseRevision: number
  mode: 'merge' | 'replace'
  kind: 'edit' | 'reconnect' | 'restore'
  elements: SceneElements
  sceneVersion: number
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
  private acceptedElements: SceneElements = []
  private pendingTimer: number | null = null
  private pendingElements: SceneElements | null = null
  private pendingEmit: EmitMutation | null = null
  private inflight: BoardMutation | null = null
  private conflict: BoardSyncConflict | null = null
  private lastEmit: EmitMutation | null = null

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
      this.applyLiveReconcile(api, elements, options.serverVersion)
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
        localSceneVersion: getSceneVersion(localElements),
        incomingCount: elements.length,
        incomingSceneVersion: getSceneVersion(elements),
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
    this.acceptedElements = remote
    if (serverVersion !== undefined && serverVersion >= 0) {
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, serverVersion)
      this.lastAppliedServerVersion = Math.max(this.lastAppliedServerVersion, serverVersion)
    }
  }

  private applyLiveReconcile(
    api: ExcalidrawImperativeAPI,
    remote: SceneElements,
    serverVersion?: number,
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
          return localCandidate as never
        }
        return element
      })
    }
    this.writeScene(api, reconciled)
    this.acceptedElements = remote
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

  private writeScene(api: ExcalidrawImperativeAPI, elements: SceneElements): void {
    this.isApplyingRemote = true
    try {
      api.updateScene({
        elements,
        captureUpdate: CaptureUpdateAction.NEVER,
      })
    } finally {
      window.setTimeout(() => {
        this.isApplyingRemote = false
      }, 0)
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
    this.acceptedElements = elements
    if (serverVersion !== undefined) {
      this.lastAppliedServerVersion = serverVersion
      this.lastAcceptedRevision = Math.max(this.lastAcceptedRevision, serverVersion)
    }
    this.writeScene(api, elements)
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

  getConflict(): BoardSyncConflict | null {
    return this.conflict
  }

  hasPendingWork(): boolean {
    return this.inflight !== null || this.pendingElements !== null || this.conflict !== null
  }

  /**
   * Queue a local scene for broadcast. The mutation is only marked accepted
   * when its BOARD_ACK arrives; a local timer firing proves nothing.
   */
  scheduleLocalBroadcast(
    elements: SceneElements,
    canWrite: boolean,
    onEmit: (elementsToSend: SceneElements, meta: BoardMutationMeta) => void,
    throttleMs = 60,
  ): void {
    if (!canWrite || this.isApplyingRemote) return
    const version = getSceneVersion(elements)
    const baseline = getSceneVersion(this.acceptedElements)
    if (version === baseline && !this.hasPendingLocalWork()) return
    const sameAsPending =
      this.pendingElements !== null &&
      getSceneVersion(this.pendingElements) === version &&
      elementJson(this.pendingElements) === elementJson(elements)
    if (sameAsPending) return
    const sameAsInflight =
      this.inflight !== null &&
      this.inflight.sceneVersion === version &&
      elementJson(this.inflight.elements) === elementJson(elements)
    if (sameAsInflight) return

    this.pendingElements = elements
    this.pendingEmit = onEmit
    this.lastEmit = onEmit
    if (this.pendingTimer !== null) return
    if (this.inflight !== null) return
    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null
      this.flushPending()
    }, throttleMs)
  }

  private flushPending(): void {
    if (this.inflight !== null || this.conflict !== null) return
    const rawLatest = this.pendingElements
    const emit = this.pendingEmit ?? this.lastEmit
    if (!rawLatest || !emit) return
    this.pendingElements = null
    const version = getSceneVersion(rawLatest)
    if (version === getSceneVersion(this.acceptedElements)) return
    const latest = this.rebaseLocalOverAccepted(rawLatest)
    this.emitMutation(latest, emit, {
      operationId: newOperationId(),
      baseRevision: Math.max(this.lastAcceptedRevision, 0),
      mode: 'merge',
      kind: 'edit',
    })
  }

  /**
   * Excalidraw undo restores an element's older snapshot version. A restored
   * local state that differs from the accepted one is a new user mutation, so
   * give it a version newer than the accepted element; otherwise the server's
   * per-element version merge would reject the undo as stale.
   */
  private rebaseLocalOverAccepted(elements: SceneElements): SceneElements {
    const acceptedById = new Map<string, unknown>()
    for (const element of this.acceptedElements) {
      const id = elementId(element)
      if (id) acceptedById.set(id, element)
    }
    return elements.map((element) => {
      const id = elementId(element)
      if (!id) return element
      const accepted = acceptedById.get(id)
      if (!accepted) return element
      if (elementJson(accepted) === elementJson(element)) return element
      const acceptedVersion = versionNumber(accepted)
      const localVersion = versionNumber(element)
      if (localVersion > acceptedVersion) return element
      return {
        ...element,
        version: acceptedVersion + 1,
        versionNonce: Math.floor(Math.random() * 0x7fffffff),
      } as never
    })
  }

  private emitMutation(
    elements: SceneElements,
    emit: EmitMutation,
    meta: { operationId: string; baseRevision: number; mode: 'merge' | 'replace'; kind: 'edit' | 'reconnect' | 'restore' },
  ): BoardMutation {
    const mutation: BoardMutation = {
      operationId: meta.operationId,
      baseRevision: meta.baseRevision,
      mode: meta.mode,
      kind: meta.kind,
      elements,
      sceneVersion: getSceneVersion(elements),
    }
    this.inflight = mutation
    this.lastEmit = emit
    emit(elements, {
      operationId: meta.operationId,
      baseRevision: meta.baseRevision,
      mode: meta.mode,
      kind: meta.kind,
    })
    return mutation
  }

  /**
   * Retransmit the outstanding mutation (same operation id, so the server's
   * idempotency ledger seals a lost ack). Called after reconnect/snapshot.
   */
  retransmitPending(emit?: EmitMutation): boolean {
    if (this.conflict !== null) return false
    const send = emit ?? this.lastEmit
    if (!send) return false
    if (this.inflight) {
      const mutation = this.inflight
      send(mutation.elements, {
        operationId: mutation.operationId,
        baseRevision: mutation.baseRevision,
        mode: mutation.mode,
        kind: mutation.kind === 'edit' ? 'reconnect' : mutation.kind,
        retransmit: true,
      })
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
        serverElements,
        serverRevision: revision ?? this.lastAcceptedRevision,
      }
      this.conflict = conflict
      if (api) {
        if (conflictIds.length > 0) {
          this.applyReconciledScene(api, api.getSceneElementsIncludingDeleted(), serverElements, revision)
        } else {
          this.acceptedElements = serverElements
        }
      } else {
        this.acceptedElements = serverElements
      }
      return { matched: true, applied: false, duplicate, conflict }
    }

    this.inflight = null
    if (this.conflict && this.conflict.kind === 'conflict') {
      this.conflict = null
    }
    if (api) {
      const local = api.getSceneElementsIncludingDeleted()
      const reconciled = reconcileWithLibrary(api, local, serverElements)
      this.writeScene(api, reconciled)
    }
    this.acceptedElements = serverElements

    // Changes made while the ack was outstanding are sent next, with the new
    // base revision and a fresh operation id.
    const queued = this.pendingElements
    this.pendingElements = null
    const send = emit ?? this.lastEmit
    if (queued && send && this.conflict === null) {
      if (getSceneVersion(queued) !== getSceneVersion(this.acceptedElements)) {
        this.emitMutation(queued, send, {
          operationId: newOperationId(),
          baseRevision: Math.max(this.lastAcceptedRevision, 0),
          mode: 'merge',
          kind: 'edit',
        })
      }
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
      else this.acceptedElements = conflict.serverElements
      this.acceptedElements = conflict.serverElements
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
    this.acceptedElements = conflict.serverElements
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
    this.inflight = null
    this.conflict = null
  }

  dispose(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
    this.pendingElements = null
    this.pendingEmit = null
    this.inflight = null
    this.conflict = null
    this.lastEmit = null
  }
}
