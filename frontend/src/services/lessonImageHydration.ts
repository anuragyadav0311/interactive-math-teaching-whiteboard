import type { BinaryFileData } from '@excalidraw/excalidraw/types'
import { imageFileIds } from './lessonFiles.ts'

type ImageReference = { type?: string; fileId?: unknown; isDeleted?: boolean }
export interface LessonImageCache {
  getFiles(): Readonly<Record<string, BinaryFileData>>
  getSceneElementsIncludingDeleted(): readonly ImageReference[]
  addFiles(files: BinaryFileData[]): void
}

interface HydrationContext {
  scope: object
  api: LessonImageCache
  elements: readonly ImageReference[]
  isCurrent: () => boolean
  load: (fileId: string, signal: AbortSignal) => Promise<BinaryFileData | null>
  rememberStored: (fileId: string) => void
}

type PendingRead = { controller: AbortController; promise: Promise<void> }
const liveIds = (elements: readonly ImageReference[]) =>
  imageFileIds(elements.filter(element => !element.isDeleted))

/**
 * Hydrate the actual mounted editor, not the server's notion of stored bytes.
 * A room may already possess a durable file which is missing from this editor's
 * local binary cache (early join, another tab or remount). Deduplicate reads
 * within one exact room/session/editor scope and retire stale work on clear,
 * removal or deletion. Never add a file to a stale or unreferenced scene.
 */
export class LessonImageHydrator {
  private scope: object | null = null
  private api: LessonImageCache | null = null
  private pending = new Map<string, PendingRead>()

  retire(scope?: object): void {
    if (scope && this.scope !== scope) return
    for (const entry of this.pending.values()) entry.controller.abort()
    this.pending.clear()
    this.scope = null
    this.api = null
  }

  prune(scope: object, api: LessonImageCache, elements: readonly ImageReference[]): void {
    if (this.scope !== scope || this.api !== api || this.pending.size === 0) return
    const referenced = new Set(liveIds(elements))
    for (const [id, entry] of this.pending) {
      if (referenced.has(id)) continue
      this.pending.delete(id)
      entry.controller.abort()
    }
  }

  async hydrate(context: HydrationContext): Promise<void> {
    const { scope, api, elements, isCurrent, load, rememberStored } = context
    if (!isCurrent()) return
    if (scope !== this.scope || api !== this.api) {
      this.retire()
      this.scope = scope
      this.api = api
    }
    const current = () => this.scope === scope && this.api === api && isCurrent()
    const referenced = (id: string) => liveIds(api.getSceneElementsIncludingDeleted()).includes(id)
    for (const id of liveIds(elements)) {
      if (!current()) return
      if (!referenced(id) || api.getFiles()[id]) continue
      const existing = this.pending.get(id)
      if (existing) {
        await existing.promise
        continue
      }
      const controller = new AbortController()
      const entry: PendingRead = { controller, promise: Promise.resolve() }
      this.pending.set(id, entry)
      entry.promise = Promise.resolve().then(async () => {
        try {
          if (controller.signal.aborted || !current() || !referenced(id)) return
          const file = await load(id, controller.signal)
          // Recheck after download/decode. A room-name/account cycle, API
          // replacement, revoked access, clear/delete, or replacement read
          // must not deliver this old completion to the new scene.
          if (!file || file.id !== id || controller.signal.aborted ||
              this.pending.get(id) !== entry || !current() || !referenced(id)) return
          // Remote presence is only for upload idempotency; it must NOT veto
          // a later hydration into a different/missing local binary cache.
          rememberStored(id)
          if (!api.getFiles()[id]) api.addFiles([file])
        } catch {
          // Missing/failed bytes retain the existing placeholder behavior.
          // A later authoritative scene can retry; no permanently marked read.
        } finally {
          if (this.pending.get(id) === entry) this.pending.delete(id)
        }
      })
      await entry.promise
    }
  }
}
