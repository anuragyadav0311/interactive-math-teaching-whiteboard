import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { imageFileIds, LESSON_FILE_MAX_BYTES } from './lessonFiles.ts'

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

  it('hydrates restored images before the board is shown', () => {
    expect(page).toContain('hydrateLessonFiles')
    expect(page).toContain('api.addFiles(loaded)')
    // Files that came from the server must not be uploaded straight back.
    expect(page).toContain('storedLessonFilesRef')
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
    expect(service).toContain('if (!response.ok) return null')
    expect(service).toContain('catch {')
  })
})

describe('an unsaved live board is queued, not treated as saved', () => {
  const hook = read('store/useLessonSync.ts')

  it('queues a save when a room has live content but no lesson', () => {
    expect(hook).toContain('hasLiveContentRef.current()')
    // The queued branch must schedule, not just adopt the signature.
    const start = hook.indexOf('if (!lesson) {')
    const branch = hook.slice(start, hook.indexOf('baseRevisionRef.current = lesson.revision', start))
    expect(branch).toContain('enqueue(liveScene, signatureOfRef.current(liveScene))')
    expect(hook).toContain('autosave.schedule({ scene, signature, force, imageRetry, room, epoch: saveEpochRef.current })')
    expect(branch).toContain('markLessonPending')
  })
})
