import { exportToCanvas, getCommonBounds } from '@excalidraw/excalidraw'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { EquationObject } from '../types/board.ts'
import { compositeEquations, measureEquationCards } from './equationRaster.ts'
import {
  computeExportLayout,
  pagePlacement,
  pageTextLayout,
  PX_PER_PT,
  selectPageIndices,
  type ExportLayout,
  type PageRange,
} from './exportLayout.ts'
import { buildPdf, type PdfPage, type PdfTextLine } from './pdf.ts'

/**
 * Teacher PDF export.
 *
 * Everything here is client-side: the scene is read from the live Excalidraw
 * instance at click time (never from React state or a saved snapshot), rendered
 * by the board's own renderer, and assembled into a PDF in the browser. No
 * lesson content leaves the machine.
 */

export const EXPORT_PADDING = 24

export type ExportScope = 'board' | 'view' | 'pages'

export class LessonExportError extends Error {
  code:
    | 'EMPTY_BOARD'
    | 'NOTHING_IN_VIEW'
    | 'EMPTY_SELECTION'
    | 'RENDER_FAILED'
    | 'PDF_FAILED'

  constructor(code: LessonExportError['code'], message: string) {
    super(message)
    this.name = 'LessonExportError'
    this.code = code
  }
}

export interface LessonExportInput {
  /** Non-deleted scene elements, read from the live board. */
  elements: readonly ExcalidrawElement[]
  appState: Partial<Omit<AppState, 'offsetTop' | 'offsetLeft'>>
  files: BinaryFiles
  equations: readonly EquationObject[]
  title: string
  roomCode: string
  exportedAt: Date
  scope: ExportScope
  /** Visible scene rectangle for `scope: 'view'`. */
  viewport?: { x: number; y: number; width: number; height: number }
  /** 1-based inclusive page range for `scope: 'pages'`. */
  pageRange?: PageRange
}

export interface LessonExportResult {
  bytes: Uint8Array
  fileName: string
  /** Pages in the file. */
  pageCount: number
  /** Pages the whole board would need, so the UI can describe a subset. */
  boardPageCount: number
  /** 1-based range covered by this file, or null for the whole board. */
  pageRange: PageRange | null
  equationsIncluded: number
  /** Equations that could not be drawn; the caller must surface this. */
  equationsSkipped: number
  /** Pasted images referenced by the board whose bytes are not available. */
  missingImages: number
  layout: ExportLayout
}

interface SceneRect {
  minX: number
  minY: number
  width: number
  height: number
}

function unionRect(a: SceneRect, b: SceneRect): SceneRect | null {
  const minX = Math.max(a.minX, b.minX)
  const minY = Math.max(a.minY, b.minY)
  const maxX = Math.min(a.minX + a.width, b.minX + b.width)
  const maxY = Math.min(a.minY + a.height, b.minY + b.height)
  if (maxX - minX <= 0 || maxY - minY <= 0) return null
  return { minX, minY, width: maxX - minX, height: maxY - minY }
}

/**
 * Bounds of the equation layer, using measured card sizes when available.
 *
 * A card placed beside the strokes is still board content: leaving it out of the
 * bounds would crop it off the page.
 */
function equationBounds(
  equations: readonly EquationObject[],
  sizes: Map<string, { width: number; height: number }>,
): SceneRect | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const equation of equations) {
    const measured = sizes.get(equation.id)
    // Fall back to a generous estimate if layout was unavailable.
    const width = (measured?.width || 200) * equation.scale
    const height = (measured?.height || 70) * equation.scale
    minX = Math.min(minX, equation.x)
    minY = Math.min(minY, equation.y)
    maxX = Math.max(maxX, equation.x + width)
    maxY = Math.max(maxY, equation.y + height)
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
}

function sceneBounds(
  input: Pick<LessonExportInput, 'elements' | 'equations'>,
  sizes: Map<string, { width: number; height: number }>,
): SceneRect {
  const elements = input.elements.filter((element) => !element.isDeleted)
  const elementsRect: SceneRect | null =
    elements.length > 0
      ? (() => {
          const [minX, minY, maxX, maxY] = getCommonBounds(elements)
          return {
            minX,
            minY,
            width: Math.max(1, maxX - minX),
            height: Math.max(1, maxY - minY),
          }
        })()
      : null

  const equationsRect = equationBounds(input.equations, sizes)
  if (elementsRect && equationsRect) {
    const minX = Math.min(elementsRect.minX, equationsRect.minX)
    const minY = Math.min(elementsRect.minY, equationsRect.minY)
    const maxX = Math.max(
      elementsRect.minX + elementsRect.width,
      equationsRect.minX + equationsRect.width,
    )
    const maxY = Math.max(
      elementsRect.minY + elementsRect.height,
      equationsRect.minY + equationsRect.height,
    )
    return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
  }
  return elementsRect ?? equationsRect ?? { minX: 0, minY: 0, width: 1, height: 1 }
}

/**
 * Image elements whose bytes are not available.
 *
 * Lessons do not persist `BinaryFiles`, so a restored board can reference an
 * image with nothing behind it. Counting them lets the export say so instead of
 * leaving a silent blank rectangle.
 */
export function countMissingImages(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
): number {
  let missing = 0
  for (const element of elements) {
    if (element.type !== 'image') continue
    const fileId = (element as { fileId?: string | null }).fileId
    if (!fileId || !files[fileId]) missing += 1
  }
  return missing
}

function formatExportDate(date: Date): string {
  const iso = date.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'lesson'
}

export function exportFileName(
  roomCode: string,
  date: Date,
  scope: ExportScope = 'board',
  pageRange: PageRange | null = null,
): string {
  // The scope is part of the name so exporting the whole board and then the
  // current view (or a page range) does not silently replace the first file.
  const suffix = pageRange ? `pages-${pageRange.from}-${pageRange.to}` : scope
  return `lesson-${safeFilePart(roomCode)}-${date.toISOString().slice(0, 10)}-${suffix}.pdf`
}

function truncate(value: string, max: number): string {
  const trimmed = value.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

async function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/jpeg', quality)
  })
  if (!blob) throw new LessonExportError('PDF_FAILED', 'Could not encode a page.')
  return new Uint8Array(await blob.arrayBuffer())
}

function pageTexts(
  layout: ExportLayout,
  meta: {
    title: string
    roomCode: string
    exportedAt: Date
    position: number
    exportCount: number
    boardPage: number
  },
): PdfTextLine[] {
  const text = pageTextLayout(layout.pageHeightPx)
  const toPt = (px: number) => px / PX_PER_PT
  const baseline = (fromTop: number) => toPt(layout.pageHeightPx - fromTop)

  return [
    {
      text: truncate(meta.title, 64),
      x: toPt(text.title.x),
      y: baseline(text.title.baselineFromTop),
      size: toPt(text.title.size),
      bold: true,
    },
    {
      text: `Room ${meta.roomCode} · exported ${formatExportDate(meta.exportedAt)}`,
      x: toPt(text.meta.x),
      y: baseline(text.meta.baselineFromTop),
      size: toPt(text.meta.size),
      grey: 0.35,
    },
    {
      text:
        meta.exportCount === layout.pageCount
          ? `Page ${meta.position + 1} of ${layout.pageCount}`
          : `Page ${meta.position + 1} of ${meta.exportCount} · board page ${meta.boardPage} of ${layout.pageCount}`,
      x: toPt(text.footer.x),
      y: baseline(text.footer.baselineFromTop),
      size: toPt(text.footer.size),
      grey: 0.35,
    },
  ]
}

/**
 * Render the board and assemble the PDF.
 *
 * Throws `LessonExportError` with a code the UI can turn into a specific
 * message; nothing is claimed as exported unless every page encoded.
 */
export interface ExportTarget {
  target: SceneRect
  layout: ExportLayout
}

/**
 * Which rectangle of the board is being exported, and how it paginates.
 *
 * Shared by the export itself and by the page-count preview the UI needs before
 * the teacher picks a page range, so the two can never disagree.
 */
export function resolveExportTarget(
  input: Pick<LessonExportInput, 'elements' | 'equations' | 'scope' | 'viewport'>,
): ExportTarget {
  const content = sceneBounds(
    { elements: input.elements.filter((element) => !element.isDeleted), equations: input.equations },
    measureEquationCards(input.equations),
  )
  const padded: SceneRect = {
    minX: content.minX - EXPORT_PADDING,
    minY: content.minY - EXPORT_PADDING,
    width: content.width + EXPORT_PADDING * 2,
    height: content.height + EXPORT_PADDING * 2,
  }

  let target: SceneRect = padded
  if (input.scope === 'view') {
    if (!input.viewport) {
      throw new LessonExportError('NOTHING_IN_VIEW', 'There is no visible area to export.')
    }
    const visible = unionRect(padded, {
      minX: input.viewport.x,
      minY: input.viewport.y,
      width: input.viewport.width,
      height: input.viewport.height,
    })
    if (!visible) {
      throw new LessonExportError(
        'NOTHING_IN_VIEW',
        'The board is not visible in the current view, so there is nothing to export.',
      )
    }
    target = visible
  }

  const layout = computeExportLayout({
    boardWidth: target.width,
    boardHeight: target.height,
  })
  return { target, layout }
}

/** How many pages the board would need, for the page-range control. */
export function estimateBoardPageCount(
  input: Pick<LessonExportInput, 'elements' | 'equations' | 'scope' | 'viewport'>,
): number {
  try {
    return resolveExportTarget(input).layout.pageCount
  } catch {
    return 0
  }
}

export async function exportLessonToPdf(
  input: LessonExportInput,
): Promise<LessonExportResult> {
  const elements = input.elements.filter((element) => !element.isDeleted)
  if (elements.length === 0 && input.equations.length === 0) {
    throw new LessonExportError(
      'EMPTY_BOARD',
      'This board is empty, so there is nothing to export yet.',
    )
  }

  const { target, layout } = resolveExportTarget({ ...input, elements })

  const pageIndices = selectPageIndices(
    layout,
    input.scope === 'pages' ? input.pageRange : null,
  )
  if (pageIndices.length === 0) {
    throw new LessonExportError(
      'EMPTY_SELECTION',
      `Choose a page range between 1 and ${layout.pageCount}.`,
    )
  }
  const pageRange: PageRange | null =
    pageIndices.length === layout.pageCount
      ? null
      : { from: pageIndices[0] + 1, to: pageIndices[pageIndices.length - 1] + 1 }

  let sceneCanvas: HTMLCanvasElement
  try {
    sceneCanvas = await exportToCanvas({
      elements,
      appState: {
        ...input.appState,
        // The board's own background, as the class saw it.
        exportBackground: true,
        exportWithDarkMode: false,
      },
      files: input.files,
      exportPadding: EXPORT_PADDING,
      // `scale` is not optional in practice: without it the canvas is resized
      // but the scene is still drawn at 1×, leaving the board in a corner of a
      // large blank image.
      getDimensions: (width: number, height: number) => ({
        width: Math.max(1, Math.round(width * layout.scale)),
        height: Math.max(1, Math.round(height * layout.scale)),
        scale: layout.scale,
      }),
    })
  } catch {
    throw new LessonExportError(
      'RENDER_FAILED',
      'The board could not be rendered for export. Try again.',
    )
  }

  if (!sceneCanvas || sceneCanvas.width < 1 || sceneCanvas.height < 1) {
    throw new LessonExportError('RENDER_FAILED', 'The board rendered as an empty image.')
  }

  // `target` already includes the padding on each side, so the canvas maps
  // 1:1 onto it: `target.minX` is the left edge of the raster, not the left
  // edge of the content. Derive the real scale from what was produced rather
  // than trusting the request.
  const rasterScale = sceneCanvas.width / target.width
  const toRaster = (sceneX: number, sceneY: number) => ({
    x: (sceneX - target.minX) * rasterScale,
    y: (sceneY - target.minY) * rasterScale,
  })

  const equationsIncluded = input.equations.length
  const equationsOk = await compositeEquations(
    sceneCanvas,
    input.equations,
    toRaster,
    rasterScale,
  )

  const pageCanvas = document.createElement('canvas')
  pageCanvas.width = layout.pageWidthPx
  pageCanvas.height = layout.pageHeightPx
  const context = pageCanvas.getContext('2d')
  if (!context) {
    throw new LessonExportError('PDF_FAILED', 'This browser cannot prepare the export pages.')
  }

  const pages: PdfPage[] = []
  try {
    for (const [position, index] of pageIndices.entries()) {
      const { source, destination } = pagePlacement(layout, index)
      context.save()
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height)
      context.drawImage(
        sceneCanvas,
        source.x,
        source.y,
        source.width,
        source.height,
        destination.x,
        destination.y,
        destination.width,
        destination.height,
      )
      context.restore()

      const jpeg = await canvasToJpeg(pageCanvas, 0.92)
      pages.push({
        jpeg,
        widthPt: layout.pageWidthPx / PX_PER_PT,
        heightPt: layout.pageHeightPx / PX_PER_PT,
        // The page canvas *is* the page: the board has already been drawn into
        // it at its final position, so the image covers the page 1:1. Declaring
        // only the board's rectangle here would mismatch the JPEG's real pixel
        // size and garble every scanline.
        image: {
          x: 0,
          y: 0,
          width: layout.pageWidthPx / PX_PER_PT,
          height: layout.pageHeightPx / PX_PER_PT,
          pixelWidth: pageCanvas.width,
          pixelHeight: pageCanvas.height,
        },
        texts: pageTexts(layout, {
          title: input.title,
          roomCode: input.roomCode,
          exportedAt: input.exportedAt,
          // Numbered within the file, and labelled with the board pages it came
          // from so a subset is never mistaken for the whole board.
          position,
          exportCount: pageIndices.length,
          boardPage: index + 1,
        }),
      })
    }
  } catch (error) {
    if (error instanceof LessonExportError) throw error
    throw new LessonExportError('PDF_FAILED', 'A page could not be encoded for the PDF.')
  }

  let bytes: Uint8Array
  try {
    bytes = buildPdf(pages)
  } catch {
    throw new LessonExportError('PDF_FAILED', 'The PDF could not be assembled.')
  }

  return {
    bytes,
    fileName: exportFileName(input.roomCode, input.exportedAt, input.scope, pageRange),
    pageCount: pageIndices.length,
    boardPageCount: layout.pageCount,
    pageRange,
    equationsIncluded: equationsOk ? equationsIncluded : 0,
    equationsSkipped: equationsOk ? 0 : equationsIncluded,
    missingImages: countMissingImages(elements, input.files),
    layout,
  }
}

/** Hand the finished PDF to the browser's download flow. */
export function downloadPdf(bytes: Uint8Array, fileName: string): void {
  // Copied into a plain ArrayBuffer: `Uint8Array` may be backed by a
  // SharedArrayBuffer, which `Blob` does not accept.
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  const blob = new Blob([copy.buffer], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoking immediately can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
