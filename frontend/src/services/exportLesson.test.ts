import { describe, expect, it, vi } from 'vitest'

// The board renderer pulls in a browser-only module graph; the guards under test
// run before any rendering happens.
vi.mock('@excalidraw/excalidraw', () => ({
  exportToCanvas: vi.fn(async () => null),
  getCommonBounds: vi.fn(() => [0, 0, 100, 100]),
}))

const { countMissingImages, exportFileName, exportLessonToPdf, LessonExportError } =
  await import('./exportLesson.ts')

describe('export file names', () => {
  const date = new Date('2026-12-03T16:24:00Z')

  it('identifies the room, the date and the scope', () => {
    expect(exportFileName('MATH-1234', date, 'board')).toBe(
      'lesson-MATH-1234-2026-12-03-board.pdf',
    )
    // A different scope must not overwrite the first file.
    expect(exportFileName('MATH-1234', date, 'view')).toBe(
      'lesson-MATH-1234-2026-12-03-view.pdf',
    )
  })

  it('sanitises a room code that is not filename-safe', () => {
    expect(exportFileName('room/../x y', date)).toBe('lesson-room-x-y-2026-12-03-board.pdf')
  })

  it('falls back to a usable name when nothing survives sanitising', () => {
    expect(exportFileName('///', date)).toBe('lesson-lesson-2026-12-03-board.pdf')
  })
})

describe('images without stored bytes', () => {
  const image = (fileId: string | null) =>
    ({ type: 'image', isDeleted: false, fileId }) as never

  it('counts image elements whose binary is not in the scene', () => {
    expect(countMissingImages([image('f1')], {})).toBe(1)
    expect(countMissingImages([image(null)], {})).toBe(1)
  })

  it('does not count images that are present', () => {
    expect(countMissingImages([image('f1')], { f1: { id: 'f1' } } as never)).toBe(0)
  })

  it('ignores everything that is not an image', () => {
    const rectangle = { type: 'rectangle', isDeleted: false } as never
    expect(countMissingImages([rectangle], {})).toBe(0)
  })
})

describe('export scopes', () => {
  it('refuses a current-view export when the viewport is unknown', async () => {
    const error = await exportLessonToPdf({
      elements: [{ isDeleted: false } as never],
      appState: {},
      files: {},
      equations: [],
      graphs: [],
      title: 'Scoped',
      roomCode: 'MATH-0001',
      exportedAt: new Date('2026-12-03T16:24:00Z'),
      scope: 'view',
    }).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(LessonExportError)
    expect((error as LessonExportError).code).toBe('NOTHING_IN_VIEW')
  })
})

describe('empty boards', () => {
  it('refuses to export nothing, with a message the teacher can act on', async () => {
    const error = await exportLessonToPdf({
      elements: [],
      appState: {},
      files: {},
      equations: [],
      graphs: [],
      title: 'Empty',
      roomCode: 'MATH-0000',
      exportedAt: new Date('2026-12-03T16:24:00Z'),
      scope: 'board',
    }).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(LessonExportError)
    expect((error as LessonExportError).code).toBe('EMPTY_BOARD')
    expect((error as LessonExportError).message).toMatch(/empty/i)
  })
})
