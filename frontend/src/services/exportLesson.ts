import logoUrl from '../assets/inkplot-mark.svg?no-inline'
import { recolorNativeForDark, supportsNativeDarkFilter } from './exportInk.ts'
import { exportToCanvas } from '@excalidraw/excalidraw'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { EquationObject } from '../types/board.ts'
import type { SceneCamera } from '../graph3d/spec.ts'
import { isGraphDataAnnotation, isScene3DSpec, type AnyGraphAnnotation, type AnyGraphSpec } from '../types/graph.ts'
import { compositeEquations } from './equationRaster.ts'
import { compositeGraphs, unsupportedGraphs } from './graphRaster.ts'
import { boardStrokeFromElement } from '../graph/boardStrokes.ts'
import { intersect, nativeBounds, planExportContent, type SceneRect } from './exportContent.ts'
import { compositeScenes3D, sceneSupplement, type SupplementPlacement } from './scene3dRaster.ts'
import {
  computeExportLayout,
  DEFAULT_MAX_RASTER_AREA,
  DEFAULT_MAX_RASTER_EDGE,
  DEFAULT_MAX_PAGES,
  pagePlacement,
  pageTextLayout,
  PX_PER_PT,
  PAGE_MARGIN_X_PX,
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
  /**
   * Canonical graph specifications. Drawn from the spec at export scale, never
   * photographed from the card.
   */
  graphs: readonly AnyGraphSpec[]
  graphAnnotations?: readonly AnyGraphAnnotation[]
  sceneViewportAspects?: Readonly<Record<string, number>>
  liveBoard?: boolean
  /**
   * The camera each 3D scene should be exported from.
   *
   * A camera is per-client view state, so the page passes what this user is looking
   * at rather than what the scene was saved with; a scene with no entry falls back to
   * its stored camera.
   */
  sceneCameras?: Readonly<Record<string, SceneCamera>>
  title: string
  roomCode: string
  exportedAt: Date
  scope: ExportScope
  appearance?: "light" | "dark"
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
  /** Graphs drawn into the pages. */
  graphsIncluded: number
  /** Graphs that could not be drawn; the caller must surface this. */
  graphsSkipped: number
  /** Graphs of a kind this build cannot render (a future 3D graph, say). */
  graphsUnsupported: number
  /** Pasted images referenced by the board whose bytes are not available. */
  missingImages: number
  layout: ExportLayout
  annotationsUnavailable?: number
  nativeRasterReduced?: boolean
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
    liveBoard?: boolean
    figureLinks?: string[]
  },
): PdfTextLine[] {
  const text = pageTextLayout(layout.pageHeightPx)
  const toPt = (px: number) => px / PX_PER_PT
  const baseline = (fromTop: number) => toPt(layout.pageHeightPx - fromTop)

  const base: PdfTextLine[] = [
    {
      text: 'InkPlot  ·  ' + truncate(meta.title, 54),
      x: toPt(text.title.x),
      y: baseline(text.title.baselineFromTop),
      size: toPt(text.title.size),
      bold: true,
    },
    {
      text: `Room ${meta.roomCode} · exported ${formatExportDate(meta.exportedAt)}${meta.liveBoard ? ' · Live board snapshot (may include unsaved changes)' : ''}`,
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
  if (meta.figureLinks?.length) {
    // The board tile never loses pixels to an overlay. The page navigation and
    // extractable figure references use the already reserved footer margin.
    // Keep the page number separate on the right, and wrap whole entries.
    const pageNumber = base[2]
    pageNumber.x = toPt(layout.pageWidthPx - PAGE_MARGIN_X_PX - 215)
    pageNumber.size = toPt(13)
    const limit = Math.floor((layout.pageWidthPx - 2 * PAGE_MARGIN_X_PX - 230) / 7)
    const rows: string[] = []
    let line = '3D: '
    for (const link of meta.figureLinks) {
      const addition = (line.endsWith(': ') || !line ? '' : '  |  ') + link
      if (line.length + addition.length > limit) { rows.push(line);line = link }
      else line += addition
    }
    if (line) rows.push(line)
    const visible = rows.length > 3 ? [...rows.slice(0,2),'More: see numbered plot and detail labels.'] : rows
    visible.forEach((row,i) => base.push({text:row,x:toPt(PAGE_MARGIN_X_PX),
      y:baseline(layout.pageHeightPx - 34 + i * 11),size:toPt(11),grey:.3}))
  }
  return base
}

/**
 * Render the board and assemble the PDF.
 *
 * Throws `LessonExportError` with a code the UI can turn into a specific
 * message; nothing is claimed as exported unless every page encoded.
 */
type ExportGeometry = Pick<LessonExportInput, 'elements' | 'equations' | 'graphs' | 'scope' | 'viewport' | 'sceneCameras' | 'sceneViewportAspects'>

export interface ExportTarget {
  target: SceneRect
  layout: ExportLayout
  content: ReturnType<typeof planExportContent>
}

/** The page estimator and the renderer use exactly the same occupied rectangles. */
export function resolveExportTarget(input: ExportGeometry): ExportTarget {
  const content = planExportContent({ ...input, elements: input.elements.filter((element) => !element.isDeleted) })
  const bounds = content.bounds
  let target: SceneRect = { minX: bounds.minX - EXPORT_PADDING, minY: bounds.minY - EXPORT_PADDING,
    width: bounds.width + EXPORT_PADDING * 2, height: bounds.height + EXPORT_PADDING * 2 }

  if (input.scope === 'view') {
    if (!input.viewport) throw new LessonExportError('NOTHING_IN_VIEW', 'There is no visible area to export.')
    const visible = intersect(target, { minX: input.viewport.x, minY: input.viewport.y,
      width: input.viewport.width, height: input.viewport.height })
    if (!visible) {
      throw new LessonExportError('NOTHING_IN_VIEW', 'The board is not visible in the current view.')
    }
    target = visible
  }
  const layout = computeExportLayout({ boardWidth: target.width, boardHeight: target.height })
  // If a wide board has to tile, a crop can separate even adjacent plot/detail
  // rectangles. Preserve the existing native tile geometry and add explicit
  // board-page links to both figure labels and the affected PDF page footers.
  if (layout.pageCount > 1) {
    if (input.scope !== 'view') keepGeneratedDetailsInsideTiles(input, content, target, layout)
    for (const { graph, bounds: plot } of content.graphs) {
      const details = content.supplements.get(graph.id)
      if (!details) continue
      const p = figureBoardPages(layout, target, scenePlotWithHeader(plot,details))
      const d = figureBoardPages(layout, target, {minX:details.x,minY:details.y,width:details.width,height:details.height})
      if (p.length && d.length && (p.length > 1 || d.length > 1 || p[0] !== d[0])) {
        details.plotPages = compactPageRanges(p)
        details.detailsPages = compactPageRanges(d)
      }
    }
  }
  return { target, layout, content }
}

function scenePlotWithHeader(plot:SceneRect, detail?:SupplementPlacement):SceneRect {
  const y=detail?.integrated?Math.min(plot.minY,detail.headerY??plot.minY-(detail.headerHeight??0)):plot.minY
  return { ...plot,minY:y,height:plot.minY+plot.height-y }
}

/** Move only export-generated details, never source objects, into a clear
 * complete tile wherever possible. Native target/scale/page-range stay exact.
 * If a plot itself crosses tiles, the details can still sit next to its edge
 * while aligning to one of the physical pages. Truly enclosed continuations
 * remain detached and keep their matching thumbnail. */
function keepGeneratedDetailsInsideTiles(input: ExportGeometry, content: ExportTarget['content'],
  target: SceneRect, layout: ExportLayout): void {
  const native = input.elements.filter(element=>!element.isDeleted).flatMap(element=>{
    const rect=nativeBounds([element]);return rect?[rect]:[]
  })
  const originals=[...native,...content.equations.map(e=>e.bounds),...content.graphs.map(g=>g.bounds),
    ...[...content.graphLegends.values()].map(s=>({minX:s.x,minY:s.y,width:s.width,height:s.height}))]
  const gap=12,originalBottom=Math.max(...originals.map(r=>r.minY+r.height))
  const asRect=(s:{x:number;y:number;width:number;height:number}):SceneRect=>({minX:s.x,minY:s.y,width:s.width,height:s.height})
  const clamp=(n:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,n))
  for(const {graph,bounds:plot} of content.graphs){
    const detail=content.supplements.get(graph.id)
    if(!detail||!isScene3DSpec(graph))continue
    const header=detail.integrated&&detail.headerHeight?{...plot,minY:detail.headerY??plot.minY-detail.headerHeight,height:detail.headerHeight}:undefined
    const detailPages=figureBoardPages(layout,target,asRect(detail))
    const headerPages=header?figureBoardPages(layout,target,header):[]
    if(detailPages.length<=1 && (!header||(headerPages.length===1&&headerPages[0]===detailPages[0])))continue
    const blocked=[...originals,...[...content.supplements].filter(([id])=>id!==graph.id).map(([,s])=>asRect(s)),
      ...content.graphs.filter(item=>item.graph.id!==graph.id).flatMap(item=>{
        const s=content.supplements.get(item.graph.id)
        return s?.integrated&&s.headerHeight?[{...item.bounds,minY:s.headerY??item.bounds.minY-s.headerHeight,height:s.headerHeight}]:[]
      })]
    const clear = (r:SceneRect) => blocked.every(b=>!intersect(r,{minX:b.minX-gap,minY:b.minY-gap,width:b.width+2*gap,height:b.height+2*gap}))
    const candidates:{rect:SceneRect;score:number}[]=[]
    for(let i=0;i<layout.pageCount;i++){
      const {source}=pagePlacement(layout,i),left=target.minX+source.x/layout.scale+1,top=target.minY+source.y/layout.scale+1
      const right=left+source.width/layout.scale-2,bottom=top+source.height/layout.scale-2
      for(const width of new Set([detail.width,Math.min(detail.width,right-left),Math.min(detail.width,Math.max(220,detail.width*.75)),220])){
        if(width<220||width>right-left)continue
        // A split footer can no longer be one complete attached card on
        // this sheet. Any relocation is a complete labelled continuation,
        // never disconnected mathematical text. Its matching thumbnail is
        // included in the height and collision checks.
        const height=sceneSupplement(graph,width,input.sceneCameras?.[graph.id],true).height
        if(height>bottom-top)continue
        const x=clamp(plot.minX,left,right-width),y=clamp(plot.minY,top,bottom-height)
        const positions=[
          {minX:x,minY:plot.minY+plot.height+gap},{minX:x,minY:plot.minY-gap-height},
          {minX:plot.minX+plot.width+gap,minY:y},{minX:plot.minX-gap-width,minY:y},
        ]
        for(const position of positions){
          const rect={...position,width,height}
          if(rect.minX<left||rect.minY<top||rect.minX+width>right||rect.minY+height>bottom||!clear(rect))continue
          const dx=Math.max(plot.minX-rect.minX-width,rect.minX-plot.minX-plot.width,0)
          const dy=Math.max(plot.minY-rect.minY-height,rect.minY-plot.minY-plot.height,0)
          // Adjacent means that the details and figure share an edge direction
          // with real overlap, not merely two diagonally close corners.
          if(Math.hypot(dx,dy)>gap+.01 || (dx>0&&dy>0))continue
          candidates.push({rect,score:Math.hypot(rect.minX-detail.x,rect.minY-detail.y)+(detail.width-width)*2})
        }
      }
    }
    const best=candidates.sort((a,b)=>a.score-b.score)[0]?.rect
    if(best){Object.assign(detail,{x:best.minX,y:best.minY,width:best.width,height:best.height,detached:true});delete detail.integrated;delete detail.headerHeight;delete detail.headerY;continue}
    // No clear complete adjacent tile. Reserve a separately labelled, full
    // matching-scene continuation after the actual board, first reusing
    // available whitespace in its existing tiles. Only the generated caption
    // can move; no original object or native pixel scale is changed.
    const findContinuation=():SceneRect|undefined=>{
      for(let i=0;i<layout.pageCount;i++){
        const {source}=pagePlacement(layout,i),left=target.minX+source.x/layout.scale+gap,top=target.minY+source.y/layout.scale+gap
        const right=left+source.width/layout.scale-2*gap,bottom=top+source.height/layout.scale-2*gap
        const firstY=Math.max(top,originalBottom+40)
        if(firstY>=bottom)continue
        const generated=blocked.filter(r=>r.minY+r.height>firstY-gap&&r.minY<bottom+gap)
        for(const width of new Set([Math.min(detail.width,right-left),Math.min(900,right-left),right-left])){
          if(width<220)continue
          const height=sceneSupplement(graph,width,input.sceneCameras?.[graph.id],true).height
          if(firstY+height>bottom)continue
          const xs=[left,right-width,clamp(detail.x,left,right-width),...generated.flatMap(r=>[r.minX+r.width+gap,r.minX-width-gap])]
          const ys=[firstY,...generated.map(r=>r.minY+r.height+gap).filter(y=>y>=firstY)].sort((a,b)=>a-b)
          for(const minY of ys)for(const minX of xs){
            const rect={minX,minY,width,height}
            if(minX>=left&&minX+width<=right&&minY+height<=bottom&&clear(rect))return rect
          }
        }
      }
    }
    let continuation=findContinuation()
    if(!continuation){
      // An additional export-only row is allowed only within the same existing
      // page/raster budget and at the exact original tiling scale. Never shrink
      // the student's actual board or silently cut the mathematical details.
      const rasterHeight=(layout.rows+1)*layout.boardAreaHeightPx
      if((layout.rows+1)*layout.cols<=DEFAULT_MAX_PAGES && rasterHeight<=DEFAULT_MAX_RASTER_EDGE &&
         rasterHeight*layout.rasterWidthPx<=DEFAULT_MAX_RASTER_AREA){
        layout.rows+=1;layout.pageCount=layout.rows*layout.cols;layout.rasterHeightPx=rasterHeight
        target.height=rasterHeight/layout.scale
        continuation=findContinuation()
      }
    }
    if(!continuation)throw new LessonExportError('RENDER_FAILED',
      'A complete 3D details panel cannot fit within the PDF page limit. Export the current view or arrange the board with more space between figures.')
    Object.assign(detail,{x:continuation.minX,y:continuation.minY,width:continuation.width,height:continuation.height,detached:true});delete detail.integrated;delete detail.headerHeight;delete detail.headerY
  }
}

/** Exact 1-based physical board tiles intersecting a scene rectangle. */
export function figureBoardPages(layout: ExportLayout, target: SceneRect, rect: SceneRect): number[] {
  return Array.from({length:layout.pageCount},(_,index)=>index).filter(index=>{
    const {source}=pagePlacement(layout,index)
    return intersect(rect,{minX:target.minX+source.x/layout.scale,minY:target.minY+source.y/layout.scale,
      width:source.width/layout.scale,height:source.height/layout.scale})
  }).map(index=>index+1)
}
function compactPageRanges(pages: readonly number[]): string {
  const runs: string[] = []
  for (let i=0;i<pages.length;) {
    const begin=pages[i],start=i
    while(i+1<pages.length && pages[i+1]===pages[i]+1)i++
    runs.push(i===start?String(begin):`${begin}–${pages[i]}`);i++
  }
  return runs.join(',')
}

export function pageFigureLinks(content: ExportTarget['content'], target: SceneRect, layout: ExportLayout, boardPage: number): string[] {
  return content.graphs.flatMap(({graph,bounds})=>{
    const detail=content.supplements.get(graph.id)
    if(!detail?.plotPages||!detail.detailsPages)return []
    const onPlot=figureBoardPages(layout,target,scenePlotWithHeader(bounds,detail)).includes(boardPage)
    const onDetails=figureBoardPages(layout,target,{minX:detail.x,minY:detail.y,width:detail.width,height:detail.height}).includes(boardPage)
    return onPlot||onDetails?[`F${detail.figure} plot ${detail.plotPages}; details ${detail.detailsPages}`]:[]
  })
}

/** How many pages the board would need, for the page-range control. */
export function estimateBoardPageCount(
  input: ExportGeometry,
): number {
  try {
    return resolveExportTarget(input).layout.pageCount
  } catch {
    return 0
  }
}

/** Capture the synchronous live read before the first image or font awaits. */
export function snapshotLessonExport(input: LessonExportInput): LessonExportInput {
  const { appState, ...durable } = input
  return { ...structuredClone(durable), appState: {
    viewBackgroundColor: appState.viewBackgroundColor,
    theme: appState.theme,
    frameRendering: appState.frameRendering ? { ...appState.frameRendering } : undefined,
  } }
}

export async function exportLessonToPdf(
  source: LessonExportInput,
): Promise<LessonExportResult> {
  const input = snapshotLessonExport(source)
  const elements = input.elements.filter((element) => !element.isDeleted)
  if (elements.length === 0 && input.equations.length === 0 && input.graphs.length === 0) {
    throw new LessonExportError(
      'EMPTY_BOARD',
      'This board is empty, so there is nothing to export yet.',
    )
  }

  const { target, layout, content } = resolveExportTarget({ ...input, elements })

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

  const rasterScale = layout.scale
  const selectedRects = pageIndices.map((index) => {
    const { source } = pagePlacement(layout, index)
    return { minX: target.minX + source.x / rasterScale, minY: target.minY + source.y / rasterScale,
      width: source.width / rasterScale, height: source.height / rasterScale }
  })
  const selected = (bounds: SceneRect) => selectedRects.some((page) => intersect(bounds, page))
  const toRaster = (x: number, y: number) => ({ x: (x - target.minX) * rasterScale, y: (y - target.minY) * rasterScale })

  const sceneCanvas = document.createElement('canvas')
  sceneCanvas.width = layout.rasterWidthPx
  sceneCanvas.height = layout.rasterHeightPx
  const sceneContext = sceneCanvas.getContext('2d')
  if (!sceneContext) throw new LessonExportError('RENDER_FAILED', 'This browser cannot render the board.')
  const dark = (input.appearance ?? input.appState.theme) === 'dark'
  const pageColor = dark ? '#17191e' : '#ffffff'
  sceneContext.fillStyle = dark ? pageColor : (input.appState.viewBackgroundColor ?? '#fff')
  sceneContext.fillRect(0, 0, sceneCanvas.width, sceneCanvas.height)
  let nativeRasterReduced = false

  // Excalidraw's render origin is its own element bounds. This origin is
  // independent of whether the requested viewport is bigger or smaller.
  const visibleElements = elements.filter((element) => {
    const bounds = nativeBounds([element])
    return bounds && selected(bounds)
  })
  const nativeElements = input.scope === 'view' ? visibleElements : elements
  const elementBounds = nativeBounds(nativeElements)
  if (elementBounds) {
    let native: HTMLCanvasElement | undefined
    let sourceScale = rasterScale
    try {
      const nativeDark = dark && supportsNativeDarkFilter()
      native = await exportToCanvas({
        elements: dark && !nativeDark ? recolorNativeForDark(nativeElements) : nativeElements, files: input.files, exportPadding: EXPORT_PADDING,
        appState: { ...input.appState, exportBackground: false, exportWithDarkMode: nativeDark },
        getDimensions: (width: number, height: number) => {
          sourceScale = Math.min(rasterScale, DEFAULT_MAX_RASTER_EDGE / Math.max(width, height),
            Math.sqrt(DEFAULT_MAX_RASTER_AREA / (width * height)))
          return { width: Math.max(1, Math.round(width * sourceScale)),
            height: Math.max(1, Math.round(height * sourceScale)), scale: sourceScale }
        },
      })
      if (!native?.width || !native.height) throw new Error('Missing board canvas.')
      const origin = toRaster(elementBounds.minX - EXPORT_PADDING, elementBounds.minY - EXPORT_PADDING)
      sceneContext.drawImage(native, origin.x, origin.y,
        native.width * rasterScale / sourceScale, native.height * rasterScale / sourceScale)
      nativeRasterReduced = sourceScale < rasterScale
    } catch {
      sceneCanvas.width = sceneCanvas.height = 1
      throw new LessonExportError('RENDER_FAILED', 'The whiteboard drawing could not be rendered for export.')
    } finally {
      if (native) native.width = native.height = 1
    }
  }

  const equationIds = new Set<string>()
  const equationsDrawn = new Set<string>()

  // Match the board stacking contexts: native elements, equations (6), graphs (7).
  for (const item of content.equations) {
    if (!selected(item.bounds)) continue
    equationIds.add(item.equation.id)
    if (await compositeEquations(sceneCanvas, [item.equation], toRaster, rasterScale, dark)) {
      equationsDrawn.add(item.equation.id)
    }
  }

  const annotations = input.graphAnnotations ?? []
  const flat = annotations.filter(isGraphDataAnnotation)
  const boardStrokes = nativeElements.map(boardStrokeFromElement).filter((stroke) => stroke !== null)
  const spatial = annotations.filter((mark) => !isGraphDataAnnotation(mark))
  let graphsIncluded = 0
  let graphsSkipped = 0
  let annotationsUnavailable = 0
  for (const { graph, bounds } of content.graphs) {
    const supplement = content.supplements.get(graph.id)
    const cardSelected = selected(scenePlotWithHeader(bounds,supplement))
    const detailsSelected = supplement && selected({
      minX: supplement.x, minY: supplement.y, width: supplement.width, height: supplement.height,
    })
    const legend=content.graphLegends.get(graph.id)
    const legendSelected=legend&&selected({minX:legend.x,minY:legend.y,width:legend.width,height:legend.height})
    if (!cardSelected && !detailsSelected && !legendSelected) continue
    if (isScene3DSpec(graph)) {
      const result = await compositeScenes3D(sceneCanvas, [graph], toRaster, rasterScale, input.sceneCameras,
        spatial, content.supplements, input.sceneViewportAspects, dark, boardStrokes)
      graphsIncluded += cardSelected ? result.drawn.length : 0
      graphsSkipped += result.failed.length
      annotationsUnavailable += result.unavailableMarks
    } else {
      const result = await compositeGraphs(sceneCanvas, [graph], toRaster, rasterScale, flat, boardStrokes, dark,content.graphLegends)
      graphsIncluded += cardSelected?result.drawn.length:0
      graphsSkipped += result.failed.length
    }
  }

  const pageCanvas = document.createElement('canvas')
  pageCanvas.width = layout.pageWidthPx
  pageCanvas.height = layout.pageHeightPx
  const context = pageCanvas.getContext('2d')
  if (!context) {
    throw new LessonExportError('PDF_FAILED', 'This browser cannot prepare the export pages.')
  }

  const pages: PdfPage[] = []
  const brand = new Image()
  brand.src = logoUrl
  await brand.decode()
  try {
    for (const [position, index] of pageIndices.entries()) {
      const { source, destination } = pagePlacement(layout, index)
      context.save()
      context.fillStyle = pageColor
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
      context.drawImage(brand, PAGE_MARGIN_X_PX, 15, 50, 50)
      context.strokeStyle = dark ? '#505560' : '#d9dde5'
      context.lineWidth = 1
      context.beginPath()
      context.moveTo(PAGE_MARGIN_X_PX, 77)
      context.lineTo(layout.pageWidthPx-PAGE_MARGIN_X_PX,77)
      context.stroke()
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
          liveBoard: input.liveBoard,
          figureLinks: pageFigureLinks(content,target,layout,index+1),
        }).map(line => dark ? {...line, grey: 1-(line.grey ?? 0)*0.6} : line),
      })
    }
  } catch (error) {
    if (error instanceof LessonExportError) throw error
    throw new LessonExportError('PDF_FAILED', 'A page could not be encoded for the PDF.')
  } finally {
    pageCanvas.width = pageCanvas.height = sceneCanvas.width = sceneCanvas.height = 1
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
    equationsIncluded: equationsDrawn.size,
    equationsSkipped: equationIds.size - equationsDrawn.size,
    graphsIncluded,
    graphsSkipped,
    annotationsUnavailable,
    nativeRasterReduced,
    graphsUnsupported: unsupportedGraphs(input.graphs).length,
    missingImages: countMissingImages(visibleElements, input.files),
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
