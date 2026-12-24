import type { BinaryFileData } from '@excalidraw/excalidraw/types'
import { imageFileIds, type LessonFileFailure } from './lessonFiles.ts'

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
  load: (fileId: string, signal: AbortSignal, onFailure?: (reason: LessonFileFailure) => void) => Promise<BinaryFileData | null>
  /** Explicit post-commit notification, never a speculative drawing event. */
  readyFileId?: string
  /** A fresh authenticated snapshot is a new chance to resolve missing bytes. */
  freshSnapshot?: boolean
  rememberStored: (fileId: string) => void
}

type PendingRead = { controller: AbortController; promise: Promise<void>; replayReady: boolean }
type Attempts = { regular: number; ready: boolean; denied: boolean }
const MAX_REGULAR_READS = 3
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
  private attempts = new Map<string, Attempts>()

  retire(scope?: object): void {
    if (scope && this.scope !== scope) return
    for (const entry of this.pending.values()) entry.controller.abort()
    this.pending.clear()
    this.attempts.clear()
    this.scope = null
    this.api = null
  }

  prune(scope: object, api: LessonImageCache, elements: readonly ImageReference[]): void {
    if (this.scope !== scope || this.api !== api || (!this.pending.size && !this.attempts.size)) return
    const referenced = new Set(liveIds(elements))
    for (const id of this.attempts.keys()) if (!referenced.has(id)) this.attempts.delete(id)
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
    const ids = liveIds(elements).filter(id => !context.readyFileId || context.readyFileId === id)
    for (const id of ids) {
      if (!current()) return
      if (!referenced(id) || api.getFiles()[id]) continue
      const existing = this.pending.get(id)
      let attempt = this.attempts.get(id)
      if (!attempt || (context.freshSnapshot && !existing)) {
        attempt = { regular: 0, ready: false, denied: false }
        this.attempts.set(id, attempt)
      }
      if (attempt.denied) continue
      if (context.readyFileId && attempt.ready) continue
      if (existing) {
        // A GET issued before the actual upload can still report its old
        // 404 after the ready event. Coalesce that event into one immediate
        // follow-up on the same owned read, instead of dropping it.
        if (context.readyFileId) {
          attempt.ready = true
          existing.replayReady = true
        }
        await existing.promise
        continue
      }
      if (context.readyFileId) attempt.ready = true
      else {
        if (attempt.regular >= MAX_REGULAR_READS) continue
        attempt.regular += 1
      }
      const controller = new AbortController()
      const entry: PendingRead = { controller, promise: Promise.resolve(), replayReady: false }
      this.pending.set(id, entry)
      entry.promise = Promise.resolve().then(async () => {
        try {
          if (controller.signal.aborted || !current() || !referenced(id)) return
          const reportFailure = (reason: LessonFileFailure) => { if (reason === 'denied') attempt.denied = true }
          const read = async () => {
            try { return await load(id, controller.signal, reportFailure) }
            catch { return null }
          }
          let file = await read()
          if (!file && entry.replayReady && !attempt.denied && current() && referenced(id) &&
              this.pending.get(id) === entry && !controller.signal.aborted && !api.getFiles()[id]) {
            entry.replayReady = false
            file = await read()
          }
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
          // Keep a placeholder for invalid or permanently missing content.
          // Three authoritative reads per reference plus one verified ready
          // replay are bounded; fresh snapshot/authority or deletion resets.
        } finally {
          if (this.pending.get(id) === entry) this.pending.delete(id)
        }
      })
      await entry.promise
    }
  }
}
