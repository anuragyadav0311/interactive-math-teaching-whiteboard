import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LESSON_AUTOSAVE_DEBOUNCE_MS,
  LESSON_AUTOSAVE_MAX_WAIT_MS,
  LessonAutosave,
} from './lessonAutosave.ts'

function deferred() {
  let resolve: () => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('LessonAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('collapses a burst of changes into one save of the latest snapshot', async () => {
    const saved: string[] = []
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        saved.push(snapshot)
      },
      debounceMs: 1000,
      maxWaitMs: 5000,
    })

    autosave.schedule('stroke-1')
    await vi.advanceTimersByTimeAsync(500)
    autosave.schedule('stroke-2')
    await vi.advanceTimersByTimeAsync(500)
    autosave.schedule('stroke-3')
    expect(saved).toEqual([])

    await vi.advanceTimersByTimeAsync(1000)
    expect(saved).toEqual(['stroke-3'])
  })

  it('waits the full debounce before writing', async () => {
    const saved: string[] = []
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        saved.push(snapshot)
      },
      debounceMs: 1000,
    })
    autosave.schedule('a')
    await vi.advanceTimersByTimeAsync(999)
    expect(saved).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(saved).toEqual(['a'])
  })

  it('saves within the max-wait bound while the teacher keeps drawing', async () => {
    const saved: string[] = []
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        saved.push(snapshot)
      },
      debounceMs: 1000,
      maxWaitMs: 5000,
    })

    // A change every 600 ms keeps resetting the debounce; the bound must still
    // fire at 5000 ms instead of waiting for the teacher to stop.
    for (let step = 0; step < 10; step += 1) {
      autosave.schedule(`stroke-${step}`)
      await vi.advanceTimersByTimeAsync(600)
    }
    expect(saved.length).toBeGreaterThanOrEqual(1)
    // Fired at the 5000 ms bound, carrying whatever was latest at that moment
    // (the change scheduled at 4800 ms) rather than waiting for silence.
    expect(saved[0]).toBe('stroke-8')
    expect(saved.length).toBeLessThanOrEqual(2)
  })

  it('drops the queued snapshot when cancelled', async () => {
    const saved: string[] = []
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        saved.push(snapshot)
      },
      debounceMs: 1000,
      maxWaitMs: 5000,
    })
    autosave.schedule('a')
    autosave.cancel()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(saved).toEqual([])
    expect(autosave.hasPendingWork).toBe(false)
  })

  it('flushes immediately without waiting for the debounce', async () => {
    const saved: string[] = []
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        saved.push(snapshot)
      },
      debounceMs: 5000,
      maxWaitMs: 10_000,
    })
    autosave.schedule('final')
    await autosave.flush()
    expect(saved).toEqual(['final'])
  })

  it('flush is a no-op when nothing is pending', async () => {
    const save = vi.fn(async () => {})
    const autosave = new LessonAutosave<string>({ save })
    await autosave.flush()
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps edits made during an in-flight save', async () => {
    const saved: string[] = []
    const first = deferred()
    let call = 0
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        call += 1
        saved.push(snapshot)
        if (call === 1) await first.promise
      },
      debounceMs: 1000,
      maxWaitMs: 5000,
    })

    autosave.schedule('a')
    await vi.advanceTimersByTimeAsync(1000)
    expect(saved).toEqual(['a'])

    // The teacher keeps drawing while the request is still open.
    autosave.schedule('b')
    first.resolve()
    await vi.advanceTimersByTimeAsync(1000)
    expect(saved).toEqual(['a', 'b'])
  })

  it('does not wedge after a failed save', async () => {
    const onError = vi.fn()
    const saved: string[] = []
    let attempt = 0
    const autosave = new LessonAutosave<string>({
      save: async (snapshot) => {
        attempt += 1
        if (attempt === 1) throw new Error('offline')
        saved.push(snapshot)
      },
      debounceMs: 1000,
      maxWaitMs: 5000,
      onError,
    })

    autosave.schedule('a')
    await vi.advanceTimersByTimeAsync(1000)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(saved).toEqual([])

    autosave.schedule('b')
    await vi.advanceTimersByTimeAsync(1000)
    expect(saved).toEqual(['b'])
  })

  it('uses a bounded debounce and max wait by default', () => {
    expect(LESSON_AUTOSAVE_DEBOUNCE_MS).toBeGreaterThan(0)
    expect(LESSON_AUTOSAVE_DEBOUNCE_MS).toBeLessThanOrEqual(2000)
    expect(LESSON_AUTOSAVE_MAX_WAIT_MS).toBeGreaterThan(LESSON_AUTOSAVE_DEBOUNCE_MS)
    expect(LESSON_AUTOSAVE_MAX_WAIT_MS).toBeLessThanOrEqual(15_000)
  })

  it('stops scheduling after dispose', async () => {
    const save = vi.fn(async () => {})
    const autosave = new LessonAutosave<string>({ save, debounceMs: 1000 })
    autosave.dispose()
    autosave.schedule('a')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(save).not.toHaveBeenCalled()
  })
})
