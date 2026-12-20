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
const dialog = read('components/Classroom/ExportBoardDialog.tsx')
const wrapper = read('components/Whiteboard/ExcalidrawWrapper.tsx')
const panel = read('components/Classroom/PermissionPanel.tsx')

describe('export is a teacher-only action in the main board menu', () => {
  it('is only rendered for the room owner', () => {
    // The menu entry exists only behind the owner gate the page passes down.
    expect(wrapper).toMatch(/if \(canExportBoard && onOpenExport\) boardMenuActions.push\(\{ key: 'export'.*run: onOpenExport/)
    expect(classroomPage).toContain('canExportBoard={canPersist}')
    // Students keep the live board and nothing else.
    expect(classroomPage).not.toMatch(/canExportBoard=\{canViewerWrite\}/)
  })

  it('moved out of the roster into the board menu', () => {
    expect(panel).not.toContain('exportAction')
    expect(panel).not.toContain('ExportLessonButton')
    expect(wrapper).toContain('Export board…')
    expect(read('components/Classroom/ClassroomHeader.tsx')).not.toContain('Export')
  })

  it('does not surface Excalidraw’s own save/export affordances', () => {
    expect(wrapper).toContain('saveToActiveFile: false')
    expect(wrapper).toContain('saveAsImage: false')
    expect(wrapper).toContain('export: false')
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

describe('the export dialog offers whole board, current view and a page range', () => {
  const layout = read('services/exportLayout.ts')

  it('offers a page range next to whole board and current view', () => {
    expect(dialog).toContain('Whole board')
    expect(dialog).toContain('Current view')
    expect(dialog).toContain('Page range')
    expect(dialog).toContain("scope === 'pages'")
  })

  it('reads the real page count from the live scene instead of guessing', () => {
    expect(classroomPage).toContain('getBoardPageCount')
    expect(classroomPage).toContain('estimateBoardPageCount')
    expect(exportService).toContain('resolveExportTarget')
    expect(dialog).toContain('getBoardPageCount')
  })

  it('refuses an empty or out-of-range selection', () => {
    expect(layout).toContain('selectPageIndices')
    expect(layout).toContain('if (from < 1 || to < from || to > layout.pageCount) return []')
    expect(exportService).toContain("'EMPTY_SELECTION'")
    expect(dialog).toMatch(/toNumber <= pageCount/)
  })

  it('numbers pages within the file and names the board pages it came from', () => {
    expect(exportService).toContain('board page ${meta.boardPage} of ${layout.pageCount}')
    expect(exportService).toContain('Page ${meta.position + 1} of ${meta.exportCount}')
  })

  it('does not collide with a whole-board export on disk', () => {
    expect(exportService).toContain('pages-${pageRange.from}-${pageRange.to}')
  })
})

describe('the export dialog reports what it produced', () => {
  it('surfaces skipped equations, missing images and reduced rasters', () => {
    expect(dialog).toContain('equationsSkipped')
    expect(dialog).toContain('missingImages')
    expect(dialog).toContain('nativeRasterReduced')
  })

  it('never sends a duplicate export request', () => {
    expect(dialog).toContain('inFlight.current')
    expect(dialog).toContain('if (inFlight.current || !canSubmit) return')
  })

  it('does not claim PDF is an editable backup', () => {
    expect(dialog).toContain('not an editable backup')
  })

  it('has a labelled dialog, busy state and live status regions', () => {
    expect(dialog).toContain('aria-labelledby={titleId}')
    expect(dialog).toContain('Exporting…')
    expect(dialog).toMatch(/role="status" aria-live="polite"/)
    expect(dialog).toMatch(/role="alert"/)
  })

  it('does not claim success when the export failed', () => {
    expect(dialog).toMatch(/catch \(error\)[\s\S]{0,320}setState\(\{ status: 'error', message \}\)/)
    // The success summary is only rendered for the done state.
    expect(dialog).toContain("state.status === 'done' ? state.result : null")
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
