/**
 * Page geometry for PDF export.
 *
 * Kept pure and free of the DOM so the sizing rules can be unit-tested. The
 * decisions (documented in `docs/lessons.md`):
 *
 * - **A4**, orientation chosen from the board's aspect ratio.
 * - **One page when the board is readable at that size**, otherwise the board is
 *   tiled at 1:1 so each page keeps the original stroke scale.
 * - **Bounded**: never more than `maxPages`, never a raster larger than the
 *   browser can encode.
 */

export const EXPORT_DPI = 150
/** 150 DPI: 1 PDF point = 150/72 px. */
export const PX_PER_PT = EXPORT_DPI / 72

export const PAGE_MARGIN_X_PX = 40
export const PAGE_HEADER_PX = 88
export const PAGE_FOOTER_PX = 44

export const A4_PX = {
  portrait: { width: 1240, height: 1754 },
  landscape: { width: 1754, height: 1240 },
} as const

export const A4_PT = {
  portrait: { width: 595.276, height: 841.89 },
  landscape: { width: 841.89, height: 595.276 },
} as const

/** Below this, a whole-board page would be too small to read: tile instead. */
export const DEFAULT_MIN_SINGLE_PAGE_SCALE = 0.5
/**
 * Small boards are scaled up to fill the page. The board is rendered as vectors,
 * so a higher scale adds real detail rather than blur; the raster caps below are
 * what actually bound the work.
 */
export const DEFAULT_MAX_UPSCALE = 6
export const DEFAULT_MAX_PAGES = 12
export const DEFAULT_MAX_RASTER_EDGE = 8192
export const DEFAULT_MAX_RASTER_AREA = 40_000_000

export type PageOrientation = 'portrait' | 'landscape'

export interface ExportLayout {
  orientation: PageOrientation
  pageWidthPx: number
  pageHeightPx: number
  /** Usable area for the board image, in page pixels. */
  boardAreaWidthPx: number
  boardAreaHeightPx: number
  /** Raster pixels per scene unit. */
  scale: number
  cols: number
  rows: number
  pageCount: number
  rasterWidthPx: number
  rasterHeightPx: number
  singlePage: boolean
  /** True when the board had to be drawn below 1:1 to stay within limits. */
  reducedResolution: boolean
}

export interface ExportLayoutOptions {
  boardWidth: number
  boardHeight: number
  minSinglePageScale?: number
  maxUpscale?: number
  maxPages?: number
  maxRasterEdge?: number
  maxRasterArea?: number
}

function clampPositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/**
 * Choose page count, orientation and raster scale for a board.
 *
 * The board is expected to include the export padding; the caller adds it.
 */
export function computeExportLayout(options: ExportLayoutOptions): ExportLayout {
  const boardWidth = clampPositive(options.boardWidth, 1)
  const boardHeight = clampPositive(options.boardHeight, 1)
  const minSinglePageScale =
    options.minSinglePageScale ?? DEFAULT_MIN_SINGLE_PAGE_SCALE
  const maxUpscale = options.maxUpscale ?? DEFAULT_MAX_UPSCALE
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES)
  const maxRasterEdge = options.maxRasterEdge ?? DEFAULT_MAX_RASTER_EDGE
  const maxRasterArea = options.maxRasterArea ?? DEFAULT_MAX_RASTER_AREA

  const orientation: PageOrientation =
    boardWidth > boardHeight * 1.05 ? 'landscape' : 'portrait'
  const page = A4_PX[orientation]
  const boardAreaWidthPx = page.width - PAGE_MARGIN_X_PX * 2
  const boardAreaHeightPx = page.height - PAGE_HEADER_PX - PAGE_FOOTER_PX

  // A single canvas is capped by both the longest edge and the total area.
  const rasterCap = Math.min(
    maxRasterEdge / Math.max(boardWidth, boardHeight),
    Math.sqrt(maxRasterArea / (boardWidth * boardHeight)),
  )

  const fitScale = Math.min(
    boardAreaWidthPx / boardWidth,
    boardAreaHeightPx / boardHeight,
  )

  let scale: number
  let cols = 1
  let rows = 1

  if (fitScale >= minSinglePageScale) {
    scale = Math.min(fitScale, maxUpscale, rasterCap)
  } else {
    // Tile at the largest scale that fits the page budget, shrinking until the
    // page count is acceptable.
    scale = Math.min(1, rasterCap)
    for (let attempt = 0; attempt < 60; attempt += 1) {
      cols = Math.max(1, Math.ceil((boardWidth * scale) / boardAreaWidthPx))
      rows = Math.max(1, Math.ceil((boardHeight * scale) / boardAreaHeightPx))
      if (cols * rows <= maxPages) break
      scale *= 0.9
    }
  }

  const rasterWidthPx = Math.max(1, Math.round(boardWidth * scale))
  const rasterHeightPx = Math.max(1, Math.round(boardHeight * scale))

  return {
    orientation,
    pageWidthPx: page.width,
    pageHeightPx: page.height,
    boardAreaWidthPx,
    boardAreaHeightPx,
    scale,
    cols,
    rows,
    pageCount: cols * rows,
    rasterWidthPx,
    rasterHeightPx,
    singlePage: cols * rows === 1,
    reducedResolution: scale < 1,
  }
}

export interface PageRange {
  /** 1-based, inclusive. */
  from: number
  /** 1-based, inclusive. */
  to: number
}

/**
 * Which pages a request covers.
 *
 * Returns every page when no range is given, and an empty list for a range that
 * is empty, reversed, or outside the board — the caller turns that into a clear
 * refusal rather than exporting a silently different document.
 */
export function selectPageIndices(
  layout: ExportLayout,
  range?: PageRange | null,
): number[] {
  const all = Array.from({ length: layout.pageCount }, (_, index) => index)
  if (!range) return all

  const from = Math.trunc(range.from)
  const to = Math.trunc(range.to)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return []
  if (from < 1 || to < from || to > layout.pageCount) return []
  return all.slice(from - 1, to)
}

export interface PagePlacement {
  /** Crop in raster pixels. */
  source: { x: number; y: number; width: number; height: number }
  /** Where that crop is drawn on the page, in page pixels. */
  destination: { x: number; y: number; width: number; height: number }
}

/** Where page `index` takes its content from, and where it lands. */
export function pagePlacement(layout: ExportLayout, index: number): PagePlacement {
  const safeIndex = Math.min(Math.max(index, 0), layout.pageCount - 1)
  const col = safeIndex % layout.cols
  const row = Math.floor(safeIndex / layout.cols)

  const x = col * layout.boardAreaWidthPx
  const y = row * layout.boardAreaHeightPx
  const width = Math.max(
    1,
    Math.min(layout.boardAreaWidthPx, layout.rasterWidthPx - x),
  )
  const height = Math.max(
    1,
    Math.min(layout.boardAreaHeightPx, layout.rasterHeightPx - y),
  )

  const destination = layout.singlePage
    ? {
        // A board smaller than the page is centred rather than pinned to a
        // corner, which looks intentional in print.
        x: Math.round((layout.pageWidthPx - width) / 2),
        y: Math.round(PAGE_HEADER_PX + (layout.boardAreaHeightPx - height) / 2),
        width,
        height,
      }
    : {
        x: PAGE_MARGIN_X_PX,
        y: PAGE_HEADER_PX,
        width,
        height,
      }

  return { source: { x, y, width, height }, destination }
}

export interface PageTextLayout {
  title: { x: number; baselineFromTop: number; size: number }
  meta: { x: number; baselineFromTop: number; size: number }
  footer: { x: number; baselineFromTop: number; size: number }
}

/** Text positions in page pixels; the caller converts to PDF points. */
export function pageTextLayout(pageHeightPx: number): PageTextLayout {
  return {
    title: { x: PAGE_MARGIN_X_PX + 64, baselineFromTop: 38, size: 27 },
    meta: { x: PAGE_MARGIN_X_PX + 64, baselineFromTop: 62, size: 17 },
    footer: { x: PAGE_MARGIN_X_PX, baselineFromTop: pageHeightPx - 20, size: 16 },
  }
}
