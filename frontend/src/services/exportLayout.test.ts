import { describe, expect, it } from 'vitest'
import {
  A4_PX,
  computeExportLayout,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_RASTER_EDGE,
  pagePlacement,
  pageTextLayout,
  selectPageIndices,
  PAGE_HEADER_PX,
  PAGE_MARGIN_X_PX,
} from './exportLayout.ts'

describe('page orientation and sizing', () => {
  it('uses a landscape page for a wide board', () => {
    const layout = computeExportLayout({ boardWidth: 1200, boardHeight: 400 })
    expect(layout.orientation).toBe('landscape')
    expect(layout.pageWidthPx).toBe(A4_PX.landscape.width)
    expect(layout.pageHeightPx).toBe(A4_PX.landscape.height)
  })

  it('uses a portrait page for a tall or square board', () => {
    expect(computeExportLayout({ boardWidth: 400, boardHeight: 1200 }).orientation).toBe(
      'portrait',
    )
    expect(computeExportLayout({ boardWidth: 800, boardHeight: 800 }).orientation).toBe(
      'portrait',
    )
  })

  it('reserves a header and footer band outside the board area', () => {
    const layout = computeExportLayout({ boardWidth: 800, boardHeight: 600 })
    expect(layout.boardAreaWidthPx).toBe(layout.pageWidthPx - PAGE_MARGIN_X_PX * 2)
    expect(layout.boardAreaHeightPx).toBe(
      layout.pageHeightPx - PAGE_HEADER_PX - 44,
    )
  })
})

describe('single page vs pagination', () => {
  it('fits a small board on one page, scaled up for print', () => {
    const layout = computeExportLayout({ boardWidth: 200, boardHeight: 150 })
    expect(layout.singlePage).toBe(true)
    expect(layout.pageCount).toBe(1)
    // Up-scaled: the board is rendered as vectors, so this adds detail.
    expect(layout.scale).toBeGreaterThan(1)
    expect(layout.reducedResolution).toBe(false)
  })

  it('does not blow a tiny sketch up beyond the upscale cap', () => {
    const layout = computeExportLayout({
      boardWidth: 20,
      boardHeight: 20,
      maxUpscale: 3,
    })
    expect(layout.scale).toBeLessThanOrEqual(3)
  })

  it('fits a moderately large board on one page instead of tiling it', () => {
    // 0.6× of an A4 area is still readable, so one page wins.
    const layout = computeExportLayout({ boardWidth: 2600, boardHeight: 1800 })
    expect(layout.singlePage).toBe(true)
    expect(layout.scale).toBeGreaterThanOrEqual(0.5)
  })

  it('tiles a board that would be unreadable on a single page', () => {
    const layout = computeExportLayout({ boardWidth: 6000, boardHeight: 4000 })
    expect(layout.singlePage).toBe(false)
    expect(layout.pageCount).toBeGreaterThan(1)
    expect(layout.scale).toBeLessThanOrEqual(1)
  })

  it('never exceeds the page budget', () => {
    const layout = computeExportLayout({ boardWidth: 30_000, boardHeight: 20_000 })
    expect(layout.pageCount).toBeLessThanOrEqual(DEFAULT_MAX_PAGES)
    expect(layout.cols * layout.rows).toBe(layout.pageCount)
  })

  it('reports reduced resolution when the raster cap forces a smaller render', () => {
    const layout = computeExportLayout({ boardWidth: 20_000, boardHeight: 20_000 })
    expect(layout.reducedResolution).toBe(true)
    expect(Math.max(layout.rasterWidthPx, layout.rasterHeightPx)).toBeLessThanOrEqual(
      DEFAULT_MAX_RASTER_EDGE,
    )
  })

  it('keeps the raster inside the browser canvas limits', () => {
    for (const size of [5000, 20_000, 60_000]) {
      const layout = computeExportLayout({ boardWidth: size, boardHeight: size / 2 })
      expect(layout.rasterWidthPx).toBeLessThanOrEqual(DEFAULT_MAX_RASTER_EDGE)
      expect(layout.rasterWidthPx * layout.rasterHeightPx).toBeLessThanOrEqual(
        40_000_000,
      )
    }
  })

  it('produces usable numbers for degenerate input', () => {
    for (const boardWidth of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      const layout = computeExportLayout({ boardWidth, boardHeight: 100 })
      expect(layout.rasterWidthPx).toBeGreaterThan(0)
      expect(Number.isFinite(layout.scale)).toBe(true)
      expect(layout.pageCount).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('page placement', () => {
  it('centres a single-page board horizontally and in the board area', () => {
    const layout = computeExportLayout({ boardWidth: 300, boardHeight: 200 })
    const { source, destination } = pagePlacement(layout, 0)
    expect(source.x).toBe(0)
    expect(source.y).toBe(0)
    expect(source.width).toBe(layout.rasterWidthPx)
    expect(destination.x).toBe(
      Math.round((layout.pageWidthPx - layout.rasterWidthPx) / 2),
    )
    expect(destination.y).toBeGreaterThanOrEqual(PAGE_HEADER_PX)
  })

  it('walks pages left to right, then down', () => {
    const layout = computeExportLayout({ boardWidth: 6000, boardHeight: 4000 })
    expect(layout.cols).toBeGreaterThan(1)
    const first = pagePlacement(layout, 0)
    const second = pagePlacement(layout, 1)
    expect(first.source.x).toBe(0)
    expect(second.source.x).toBe(layout.boardAreaWidthPx)
    expect(second.source.y).toBe(0)

    const nextRow = pagePlacement(layout, layout.cols)
    expect(nextRow.source.x).toBe(0)
    expect(nextRow.source.y).toBe(layout.boardAreaHeightPx)
  })

  it('clips the last page to the remaining raster', () => {
    const layout = computeExportLayout({ boardWidth: 6000, boardHeight: 4000 })
    const last = pagePlacement(layout, layout.pageCount - 1)
    expect(last.source.x + last.source.width).toBeLessThanOrEqual(layout.rasterWidthPx)
    expect(last.source.y + last.source.height).toBeLessThanOrEqual(
      layout.rasterHeightPx,
    )
  })

  it('clamps an out-of-range page index', () => {
    const layout = computeExportLayout({ boardWidth: 300, boardHeight: 200 })
    expect(pagePlacement(layout, 99)).toEqual(pagePlacement(layout, 0))
    expect(pagePlacement(layout, -3)).toEqual(pagePlacement(layout, 0))
  })
})

describe('page text layout', () => {
  it('keeps the header above the board and the footer below it', () => {
    const layout = computeExportLayout({ boardWidth: 800, boardHeight: 600 })
    const text = pageTextLayout(layout.pageHeightPx)
    expect(text.title.baselineFromTop).toBeLessThan(PAGE_HEADER_PX)
    expect(text.meta.baselineFromTop).toBeLessThan(PAGE_HEADER_PX)
    expect(text.footer.baselineFromTop).toBeGreaterThan(
      layout.pageHeightPx - 44,
    )
    expect(text.title.x).toBeGreaterThanOrEqual(PAGE_MARGIN_X_PX + 50 + 10)
    expect(text.meta.x).toBe(text.title.x)
  })
})

describe('page selection', () => {
  const layout = computeExportLayout({ boardWidth: 6000, boardHeight: 4000 })

  it('covers every page when no range is asked for', () => {
    expect(selectPageIndices(layout, null)).toEqual(
      Array.from({ length: layout.pageCount }, (_, index) => index),
    )
  })

  it('returns the pages of a 1-based inclusive range', () => {
    const selected = selectPageIndices(layout, { from: 2, to: 3 })
    expect(selected).toEqual([1, 2])
  })

  it('accepts a single page', () => {
    expect(selectPageIndices(layout, { from: 2, to: 2 })).toEqual([1])
  })

  it('rejects an empty, reversed or out-of-range selection', () => {
    expect(selectPageIndices(layout, { from: 3, to: 2 })).toEqual([])
    expect(selectPageIndices(layout, { from: 0, to: 1 })).toEqual([])
    expect(selectPageIndices(layout, { from: 1, to: layout.pageCount + 1 })).toEqual([])
    expect(selectPageIndices(layout, { from: Number.NaN, to: 2 })).toEqual([])
  })

  it('truncates fractional input rather than exporting a surprise page', () => {
    expect(selectPageIndices(layout, { from: 1.9, to: 2.9 })).toEqual([0, 1])
  })
})
