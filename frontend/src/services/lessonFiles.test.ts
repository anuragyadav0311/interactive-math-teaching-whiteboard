import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLessonFile, generateLessonImageId, hasBoundedLessonImageData, imageFileIds, LESSON_FILE_MAX_BYTES } from './lessonFiles.ts'
import { clearStoredAuthToken, setStoredAuthToken } from './session.ts'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')

describe('collecting image file ids', () => {
  it('returns each referenced image file once, in order', () => {
    const elements = [
      { type: 'image', fileId: 'a' },
      { type: 'rectangle' },
      { type: 'image', fileId: 'b' },
      { type: 'image', fileId: 'a' },
      { type: 'image', fileId: null },
      { type: 'image' },
    ]
    expect(imageFileIds(elements)).toEqual(['a', 'b'])
  })

  it('ignores non-image elements that happen to carry a fileId', () => {
    expect(imageFileIds([{ type: 'embeddable', fileId: 'x' }])).toEqual([])
  })
})

describe('lesson files are fetched and uploaded by the page, not by the board', () => {
  const page = read('pages/ClassroomPage.tsx')
  const service = read('services/lessonFiles.ts')

  it('applies file hydration after an initial snapshot queued before the board API', () => {
    const callback = page.slice(page.indexOf('const handleExcalidrawAPI'), page.indexOf('const handleSceneChange'))
    expect(callback).toContain('pendingSnapshotRef.current')
    expect(callback).toContain('void hydrateLessonFiles(api, api.getSceneElementsIncludingDeleted(), undefined, true)')
    // Behavioral scope/cache/cancellation tests live in lessonImageHydration.test.ts.
    expect(page).toContain('rememberStored: (fileId) => stored.add(fileId)')
  })

  it('stages image bytes for room writers and retries missing ones after a save', () => {
    // B-07: bytes are staged before/independently of the host's manifest save,
    // not only after the lesson is labelled saved.
    expect(page).toContain('canUploadLessonImages')
    expect(page).toContain('uploadLessonFile(activeRoomCode, fileId, url)')
    expect(page).toContain('onMissingFiles: handleMissingLessonFiles')
  })

  it('mirrors the server ceilings instead of inventing its own', () => {
    expect(service).toContain('LESSON_FILE_MAX_BYTES')
    expect(LESSON_FILE_MAX_BYTES).toBe(2 * 1024 * 1024)
  })

  it('treats a missing file as a placeholder, never as a fatal error', () => {
    expect(service).toContain('if (!response.ok) {')
    expect(service).toContain('catch {')
  })
})

// The mounted deferred-save browser suite covers the hook and request path.
describe('an unsaved live board is queued, not treated as saved', () => {
  it('plans to keep an existing live room when there is no durable lesson', async () => {
    const {emptyScene,planLessonRecovery,hasStoredContent}=await import('../store/lessonRecoveryPlan.ts')
    const live={...emptyScene(),elements:[{id:'text',type:'text',text:'unsaved'}]}
    const plan=planLessonRecovery(live,null,0,undefined,()=>false)
    expect(plan.scene).toBe(live);expect(hasStoredContent(plan.scene)).toBe(true)
    expect(plan.restore).toEqual([]);expect(plan.conflict).toBe(false)
  })
})

describe('actual stored image request lifecycle', () => {
  afterEach(() => { vi.unstubAllGlobals(); clearStoredAuthToken() })

  it.each([[404,'missing'],[401,'denied'],[403,'denied'],[410,'denied'],[503,'unavailable']] as const)('HTTP %d produces a nonfatal placeholder and classified outcome', async (status, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })))
    const outcome = vi.fn()
    expect(await fetchLessonFile('synthetic-room','file-id',undefined,outcome)).toBeNull()
    expect(outcome).toHaveBeenCalledExactlyOnceWith(expected)
  })

  it('caller cancellation aborts the real network request without producing bytes', async () => {
    const caller = new AbortController()
    let signal: AbortSignal | undefined
    vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
      signal = options.signal as AbortSignal
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    }))
    const pending = fetchLessonFile('synthetic-room', 'file-id', caller.signal)
    caller.abort()
    expect(await pending).toBeNull()
    expect(signal?.aborted).toBe(true)
  })

  it('revoking the signed-in session aborts an already running image read', async () => {
    setStoredAuthToken('synthetic-first-session')
    let signal: AbortSignal | undefined
    vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => {
      signal = options.signal as AbortSignal
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    }))
    const pending = fetchLessonFile('synthetic-room', 'file-id')
    setStoredAuthToken('synthetic-second-session')
    expect(await pending).toBeNull()
    expect(signal?.aborted).toBe(true)
  })

  it('caller cancellation during FileReader decode aborts the reader and returns no old bytes', async () => {
    const caller = new AbortController()
    let started!: () => void
    const reading = new Promise<void>(resolve => { started = resolve })
    let aborted = false
    class ControlledReader {
      static LOADING = 1
      readyState = 0
      onabort?: () => void
      readAsDataURL() { this.readyState = ControlledReader.LOADING; started() }
      abort() { this.readyState = 2; aborted = true; this.onabort?.() }
    }
    vi.stubGlobal('FileReader', ControlledReader)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['synthetic'],{type:'image/png'}))))
    const pending = fetchLessonFile('synthetic-room', 'file-id', caller.signal)
    await reading
    caller.abort()
    expect(await pending).toBeNull()
    expect(aborted).toBe(true)
  })
})

describe('ordinary native image admission', () => {
  it('accepts exactly the existing supported raster data URL MIME and byte ceilings without decoding', () => {
    for (const mime of ['image/png','image/jpeg','image/gif','image/webp']) {
      expect(hasBoundedLessonImageData('data:'+mime+';base64,AA==')).toBe(true)
    }
    const prefix='data:image/png;base64,'
    expect(hasBoundedLessonImageData(prefix+'A'.repeat(Math.ceil(LESSON_FILE_MAX_BYTES/3)*4-1)+'=')).toBe(true)
    expect(hasBoundedLessonImageData(prefix+'A'.repeat(Math.ceil((LESSON_FILE_MAX_BYTES+1)/3)*4))).toBe(false)
    for(const value of ['data:image/svg+xml;base64,AAAA',prefix,prefix+'A',prefix+'==','https://example.invalid/asset.png']) {
      expect(hasBoundedLessonImageData(value)).toBe(false)
    }
  })
  it('refuses SVG before native file initialization, retains deterministic existing digest for raster', async () => {
    await expect(generateLessonImageId(new File(['<svg/>'],'unsafe.svg',{type:'image/svg+xml'}))).rejects.toThrow(/PNG, JPEG/)
    const file = new File(['InkPlot'],'fixture.png',{type:'image/png'})
    const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',await file.arrayBuffer())), b=>b.toString(16).padStart(2,'0')).join('')
    expect(await generateLessonImageId(file)).toBe(expected)
  })
})
