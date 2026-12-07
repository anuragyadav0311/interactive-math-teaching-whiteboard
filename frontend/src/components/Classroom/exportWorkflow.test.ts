import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (path: string) => readFileSync(join(SRC_ROOT, path), 'utf8')

const classroomPage = read('pages/ClassroomPage.tsx')
const exportService = read('services/exportLesson.ts')
const contentPlan = read('services/exportContent.ts')
const raster = read('services/equationRaster.ts')
const button = read('components/Classroom/ExportLessonButton.tsx')
const panel = read('components/Classroom/PermissionPanel.tsx')

describe('export is a teacher-only action', () => {
  it('is only rendered for the room owner', () => {
    expect(classroomPage).toMatch(/canPersist \? \(?\s*<ExportLessonButton/)
    // Students keep the live board and nothing else.
    expect(classroomPage).not.toContain('canViewerWrite ? <ExportLessonButton')
  })

  it('lives with the other session controls, not in the header', () => {
    expect(panel).toContain('exportAction')
    expect(read('components/Classroom/ClassroomHeader.tsx')).not.toContain('Export')
  })
})

describe('export reads the canonical scene', () => {
  it('reads the live Excalidraw scene at click time', () => {
    expect(classroomPage).toContain('getSceneElementsIncludingDeleted()')
    expect(classroomPage).toContain('api.getAppState()')
    expect(classroomPage).toContain('api.getFiles()')
  })

  it('does not export from a React snapshot or the saved lesson', () => {
    expect(classroomPage).not.toMatch(/elements:\s*lessonSync/)
    expect(exportService).not.toContain('fetchRoomLesson')
    expect(exportService).not.toContain('saveRoomLesson')
  })
})

describe('export cannot mutate the board or trigger a save', () => {
  it('never writes to the scene or the lesson', () => {
    expect(exportService).not.toContain('updateScene')
    expect(exportService).not.toContain('sendBoardUpdate')
    expect(exportService).not.toMatch(/import .*lessons\.ts/)
  })

  it('composites overlays without disturbing the export transform', () => {
    // `exportToCanvas` leaves its scale on the context; drawing the overlay
    // without resetting it would multiply the equations a second time.
    expect(raster).toContain('context.setTransform(1, 0, 0, 1, 0, 0)')
    expect(raster).toContain('context.save()')
    expect(raster).toContain('context.restore()')
  })
})

describe('export stays on this machine', () => {
  it('talks to no third-party service', () => {
    for (const source of [exportService, raster]) {
      // XML namespaces (www.w3.org) are identifiers, not requests.
      expect(source).not.toMatch(/https?:\/\/(?!localhost|www\.w3\.org)/)
      expect(source).not.toMatch(/api\.|cdn\.|cloud|upload/i)
    }
  })

  it('only fetches its own KaTeX font assets', () => {
    // The fonts are the app's own bundled assets, resolved from the stylesheet.
    expect(raster).toContain('document.styleSheets')
    expect(raster).toContain("url.includes('.woff2')")
  })
})

describe('a board larger than one page can be exported page by page', () => {
  const button = read('components/Classroom/ExportLessonButton.tsx')
  const service = read('services/exportLesson.ts')
  const layout = read('services/exportLayout.ts')

  it('offers a page range next to whole board and current view', () => {
    expect(button).toContain('Whole board')
    expect(button).toContain('Current view')
    expect(button).toContain('Page range')
    expect(button).toContain("scope === 'pages'")
  })

  it('reads the real page count from the live scene instead of guessing', () => {
    expect(classroomPage).toContain('getBoardPageCount')
    expect(classroomPage).toContain('estimateBoardPageCount')
    expect(service).toContain('resolveExportTarget')
  })

  it('refuses an empty or out-of-range selection', () => {
    expect(layout).toContain('selectPageIndices')
    expect(layout).toContain('if (from < 1 || to < from || to > layout.pageCount) return []')
    expect(service).toContain("'EMPTY_SELECTION'")
  })

  it('numbers pages within the file and names the board pages it came from', () => {
    expect(service).toContain('board page ${meta.boardPage} of ${layout.pageCount}')
    expect(service).toContain('Page ${meta.position + 1} of ${meta.exportCount}')
  })

  it('does not collide with a whole-board export on disk', () => {
    expect(service).toContain('pages-${pageRange.from}-${pageRange.to}')
  })
})

describe('export reports what it produced', () => {
  it('surfaces skipped equations and missing images', () => {
    expect(button).toContain('equationsSkipped')
    expect(button).toContain('missingImages')
    expect(button).toContain('reducedResolution')
  })

  it('has an accessible name, busy state and status region', () => {
    expect(button).toContain('Download board as PDF')
    expect(button).toContain('aria-busy={busy}')
    expect(button).toContain("role={state.status === 'error' ? 'alert' : 'status'}")
    expect(button).toContain('htmlFor={selectId}')
  })

  it('does not claim success when the export failed', () => {
    expect(button).toMatch(/catch[\s\S]{0,200}status: 'error'/)
    // The success summary is only rendered for the done state.
    expect(button).toContain("state.status === 'done' ? summarise(state.result) : null")
  })
})

describe('equations are never silently dropped', () => {
  it('rasterises the app-owned equation layer', () => {
    expect(raster).toContain('buildEquationOverlaySvg')
    expect(exportService).toContain('compositeEquations')
    expect(exportService).toContain('equationsSkipped')
  })

  it('includes equations in the export bounds so they are not clipped', () => {
    expect(exportService).toContain('planExportContent')
    expect(contentPlan).toContain('measureEquationCards')
  })

  it('uses a data URL, which Chrome does not treat as tainting', () => {
    expect(raster).toContain('data:image/svg+xml;charset=utf-8')
    expect(raster).not.toContain('createObjectURL')
  })
})
