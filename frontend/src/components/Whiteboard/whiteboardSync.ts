import {
  CaptureUpdateAction,
  getSceneVersion,
} from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

export type SceneElements = NonNullable<
  Parameters<ExcalidrawImperativeAPI['updateScene']>[0]['elements']
>

export class WhiteboardSyncController {
  private lastBroadcastVersion = -1
  private isApplyingRemote = false
  private pendingTimer: number | null = null
  private pendingElements: SceneElements | null = null

  applyRemoteElements(
    api: ExcalidrawImperativeAPI | null,
    rawElements: unknown[],
    options: { isSnapshot?: boolean } = {},
  ): void {
    if (!api) return
    const elements = rawElements as SceneElements
    const localElements = api.getSceneElementsIncludingDeleted()

    // An empty server snapshot must not erase strokes drawn before socket handshake finished
    if (options.isSnapshot && elements.length === 0 && localElements.length > 0) {
      return
    }

    const incomingVersion = getSceneVersion(elements)
    const currentVersion = getSceneVersion(localElements)

    if (incomingVersion === currentVersion && elements.length === localElements.length) {
      return
    }

    this.isApplyingRemote = true
    this.lastBroadcastVersion = incomingVersion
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
