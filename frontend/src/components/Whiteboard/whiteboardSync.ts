import {
  CaptureUpdateAction,
  getSceneVersion,
} from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import {
  adoptAuthorityState,
  resolveSnapshotDecision,
  type SnapshotDecision,
} from './snapshotAuthority.ts'

export { decideSnapshotAction } from './snapshotAuthority.ts'
export type { SnapshotDecision } from './snapshotAuthority.ts'

export type SceneElements = NonNullable<
  Parameters<ExcalidrawImperativeAPI['updateScene']>[0]['elements']
>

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
}

export class WhiteboardSyncController {
  private lastBroadcastVersion = -1
  private lastAppliedServerVersion = -1
  private lastEpoch: string | null = null
  private isApplyingRemote = false
  /**
   * The scene this client treats as authoritative: the last snapshot, restore or
   * explicit recovery it applied. A non-writer is compared against it so a stray
   * local edit can be undone instead of being left on screen unsent.
   */
  private acceptedElements: SceneElements = []
  private pendingTimer: number | null = null
  private pendingElements: SceneElements | null = null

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
    const elements = rawElements as SceneElements

    if (!api) {
      return elements.length === 0 ? 'apply-empty' : 'apply'
    }

    // A live update carries no server version: it arrives on an ordered socket
    // and the server has already accepted it as the new board. Mirroring it is
    // the only way to stay converged - treating a remote clear as a "conflict"
    // silently diverged this client from everyone else.
    if (options.serverVersion === undefined) {
      this.forceApply(api, elements)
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
        serverVersion: options.serverVersion,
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

    this.forceApply(api, elements)

    const nextState = adoptAuthorityState(
      {
        lastAppliedServerVersion: this.lastAppliedServerVersion,
        lastEpoch: this.lastEpoch,
      },
      decision,
      options.epoch,
      options.serverVersion,
    )
    this.lastAppliedServerVersion = nextState.lastAppliedServerVersion
    this.lastEpoch = nextState.lastEpoch

    return decision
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
    const elements = rawElements as SceneElements
    const sceneVersion = getSceneVersion(elements)
    this.acceptedElements = elements

    this.isApplyingRemote = true
    this.lastBroadcastVersion = sceneVersion
    if (serverVersion !== undefined) {
      this.lastAppliedServerVersion = serverVersion
    }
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

  /** True while a remote scene is being written into the board. */
  get isApplyingRemoteNow(): boolean {
    return this.isApplyingRemote
  }

  /** The last scene this client accepted from the server or a saved lesson. */
  getAcceptedElements(): SceneElements {
    return this.acceptedElements
  }

  scheduleLocalBroadcast(
    elements: SceneElements,
    canWrite: boolean,
    onEmit: (elementsToSend: SceneElements) => void,
    throttleMs = 60,
  ): void {
    if (!canWrite || this.isApplyingRemote) return

    const version = getSceneVersion(elements)
    if (version === this.lastBroadcastVersion) return

    this.pendingElements = elements
    if (this.pendingTimer !== null) return

    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null
      const latest = this.pendingElements
      this.pendingElements = null
      if (!latest || this.isApplyingRemote) return

      const latestVersion = getSceneVersion(latest)
      if (latestVersion === this.lastBroadcastVersion) return
      this.lastBroadcastVersion = latestVersion
      onEmit(latest)
    }, throttleMs)
  }

  dispose(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
    this.pendingElements = null
  }
}
