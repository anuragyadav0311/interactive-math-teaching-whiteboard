/**
 * Debounced autosave for the board's durable copy.
 *
 * Two timers, not one:
 *
 * - **debounce** (`1200 ms`) collapses a burst of drawing into a single save.
 * - **max wait** (`8000 ms`) guarantees a bound: a teacher who draws without
 *   pause for a minute still gets a save, instead of one giant write when they
 *   finally stop.
 *
 * Failures are reported through `onError` and do not wedge the controller — the
 * next change (or an explicit flush) tries again. Edits made while a request is
 * in flight are kept and saved immediately afterwards, so a slow server cannot
 * swallow the last stroke.
 *
 * The controller owns no React state and no network code, which is what makes
 * the timing testable with fake timers.
 */
export interface LessonAutosaveOptions<T> {
  save: (snapshot: T) => Promise<void>
  debounceMs?: number
  maxWaitMs?: number
  onError?: (error: unknown) => void
}

export const LESSON_AUTOSAVE_DEBOUNCE_MS = 1200
export const LESSON_AUTOSAVE_MAX_WAIT_MS = 8000

export class LessonAutosave<T> {
  private readonly save: (snapshot: T) => Promise<void>
  private readonly debounceMs: number
  private readonly maxWaitMs: number
  private readonly onError: ((error: unknown) => void) | undefined

  private pending: T | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> = Promise.resolve()
  private isRunning = false
  private disposed = false

  constructor(options: LessonAutosaveOptions<T>) {
    this.save = options.save
    this.debounceMs = options.debounceMs ?? LESSON_AUTOSAVE_DEBOUNCE_MS
    this.maxWaitMs = options.maxWaitMs ?? LESSON_AUTOSAVE_MAX_WAIT_MS
    this.onError = options.onError
  }

  /** Record a change; the latest snapshot wins. */
  schedule(snapshot: T): void {
    if (this.disposed) return
    this.pending = snapshot
    // A running save will re-arm the timers when it settles, so a snapshot that
    // arrives mid-flight is not dropped.
    if (this.isRunning) return
    this.armDebounce()
    this.armMaxWait()
  }

  /** Save anything outstanding right now and wait for it. */
  async flush(): Promise<void> {
    this.clearTimers()
    await this.running
    while (this.pending !== null && !this.disposed) {
      await this.runNow()
      await this.running
    }
  }

  /**
   * Drop the queued snapshot without saving it.
   *
   * Used when the server rejected the base revision: retrying the same payload
   * would only produce another 409, and the user has to choose between reloading
   * and overwriting first.
   */
  cancel(): void {
    this.clearTimers()
    this.pending = null
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
  }

  get hasPendingWork(): boolean {
    return this.pending !== null || this.isRunning
  }

  private runNow(): Promise<void> {
    if (this.pending === null || this.isRunning || this.disposed) {
      return this.running
    }
    const snapshot = this.pending
    this.pending = null
    this.clearTimers()
    this.isRunning = true

    const task = this.save(snapshot).catch((error: unknown) => {
      this.onError?.(error)
    })
    this.running = task.then(() => {
      this.isRunning = false
      if (this.pending !== null && !this.disposed) {
        this.armDebounce()
        this.armMaxWait()
      }
    })
    return this.running
  }

  private armDebounce(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.runNow()
    }, this.debounceMs)
  }

  private armMaxWait(): void {
    if (this.maxWaitTimer !== null) return
    this.maxWaitTimer = setTimeout(() => {
      this.maxWaitTimer = null
      void this.runNow()
    }, this.maxWaitMs)
  }

  private clearTimers(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.maxWaitTimer !== null) {
      clearTimeout(this.maxWaitTimer)
      this.maxWaitTimer = null
    }
  }
}
