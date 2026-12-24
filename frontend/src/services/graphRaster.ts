import { exportGraphInk } from './exportInk.ts'
import { curveDisplayName, independentVariable } from '../graph/orientation.ts'
/**
 * Rasterising graphs for the PDF export.
 *
 * Graphs are not Excalidraw elements and not DOM cards that can be photographed:
 * they are a canonical spec plus a sampler. So the export **re-derives** the plot
 * from the spec at the export scale, which is why axis labels and curve strokes
 * stay sharp at 150 DPI instead of being upscaled from a 480 px card.
 *
 * Nothing here mutates the board or the lesson: it reads specs, builds a string,
 * and draws that string onto the page canvas.
 */

import { buildScene } from '../graph/scene.ts'
import { formatNumber } from '../graph/calculus.ts'
import { buildConstructionOverlay, constructionsOf, describeConstruction } from '../graph/constructions.ts'
import { annotationSvg } from './annotationRaster.ts'
import { toLocal } from '../graph/annotations.ts'
import { strokeAboveGraph, type BoardStroke } from '../graph/boardStrokes.ts'
import { plotStatus } from '../graph/plotStatus.ts'
import { sampleGraph } from '../graph/sampler.ts'
import { validateExpression } from '../graph/spec.ts'
import { isGraphSpec, isScene3DSpec, type AnyGraphSpec, type GraphAnnotation, type GraphSpec } from '../types/graph.ts'

export interface GraphPlacement {
  spec: GraphSpec
  annotations?: readonly GraphAnnotation[]
  /** Card top-left in raster pixels. */
  x: number
  y: number
  /** Raster scale. One scene unit becomes `scale` pixels. */
  scale: number
}

const CARD_BACKGROUND = '#ffffff'
const CARD_BORDER = '#cbd5e1'
const LEGEND_HEIGHT = 22
/** One printed row of `a = 1.5, b = -2` beneath the plot. */
const PARAM_HEIGHT = 18
const MUTED_TEXT = '#4b5563'

const MULTI_LEGEND_FONT=12
const MULTI_LEGEND_LINE=16
const LEGEND_INSET=10
const LEGEND_MARKER=16
const LEGEND_GAP=14
let legendMeasure:OffscreenCanvasRenderingContext2D|null|undefined
function legendTextWidth(value:string):number {
  if(legendMeasure===undefined){
    legendMeasure=null
    try{
      if(typeof OffscreenCanvas==='function'){
        legendMeasure=new OffscreenCanvas(1,1).getContext('2d')
        if(legendMeasure)legendMeasure.font=`${MULTI_LEGEND_FONT}px Helvetica, Arial, sans-serif`
      }
    }catch{/* Safe conservative font-width fallback. */}
  }
  if(legendMeasure){
    const m=legendMeasure.measureText(value)
    return Math.ceil(Math.max(m.width,m.actualBoundingBoxRight||0))+2
  }
  return Math.ceil(Array.from(value).length*MULTI_LEGEND_FONT*1.05)+2
}
function wrapLegend(value:string,width:number):string[]{
  const units=typeof Intl.Segmenter==='function'
    ? Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value),x=>x.segment)
    : Array.from(value)
  if(!units.length)return ['']
  const rows:string[]=[]
  for(let from=0;from<units.length;){
    let end=from+1
    while(end<units.length&&legendTextWidth(units.slice(from,end+1).join(''))<=width)end++
    let word=end
    if(end<units.length)while(word>from&&units[word-1]!==' ')word--
    if(word>from)end=word
    rows.push(units.slice(from,end).join(''))
    from=end
  }
  return rows
}
export interface MultiGraphLegend {
  entries:Array<{id:string;label:string;color:string;lines:string[];x:number;row:number}>
  height:number
  extraHeight:number
}
/** Keep the original one-equation layout/plot size, with its same 12px readable
 * font. Multiple visible equations receive complete wrapped
 * labels. Pack them horizontally if they fit, adding export-only rows as needed. */
export function multiGraphLegend(spec:GraphSpec,width=spec.placement.width):MultiGraphLegend|null {
  const visible=spec.view.showLegend?spec.definition.curves.filter(c=>c.visible):[]
  if(visible.length<2)return null
  const right=width-LEGEND_INSET
  const textWidth=Math.max(1,right-LEGEND_INSET-LEGEND_MARKER)
  let x=LEGEND_INSET,row=0
  const entries:MultiGraphLegend['entries']=[]
  for(const curve of visible){
    const label=curveDisplayName(curve),lines=wrapLegend(label,textWidth)
    const used=LEGEND_MARKER+Math.max(...lines.map(legendTextWidth))
    if(x>LEGEND_INSET&&(lines.length>1||x+used>right)){x=LEGEND_INSET;row++}
    entries.push({id:curve.id,label,color:curve.style.color,lines,x,row})
    if(lines.length>1){row+=lines.length-1;x=right+LEGEND_GAP}
    else x+=used+LEGEND_GAP
  }
  const height=LEGEND_HEIGHT+row*MULTI_LEGEND_LINE
  return {entries,height,extraHeight:height-LEGEND_HEIGHT}
}
export interface GraphLegendPlacement {
  x:number;y:number;width:number;height:number;detached:boolean;tag?:string
}
const DETACHED_LEGEND_HEADER=24
export function detachedGraphLegendHeight(spec:GraphSpec,width:number):number {
  return (multiGraphLegend(spec,width)?.height??LEGEND_HEIGHT)+DETACHED_LEGEND_HEADER
}
function multiLegendSvg(layout:MultiGraphLegend,y:number,labelColor:string):string{
  return layout.entries.map(entry=>{
    const baseline=y+14+entry.row*MULTI_LEGEND_LINE
    return `<g data-curve-legend="${escapeText(entry.id)}" aria-label="${escapeText(entry.label)}">`+
      `<line x1="${entry.x}" y1="${baseline-3}" x2="${entry.x+12}" y2="${baseline-3}" stroke="${escapeText(entry.color)}" stroke-width="2.5"/>`+
      entry.lines.map((line,i)=>`<text x="${entry.x+LEGEND_MARKER}" y="${baseline+i*MULTI_LEGEND_LINE}" font-size="${MULTI_LEGEND_FONT}" fill="${labelColor}" font-family="Helvetica, Arial, sans-serif" xml:space="preserve">${escapeText(line)}</text>`).join('')+'</g>'
  }).join('')
}
function buildDetachedGraphLegend(spec:GraphSpec,placement:GraphLegendPlacement,dark:boolean):string{
  const layout=multiGraphLegend(spec,placement.width)
  if(!layout)return ''
  const labelColor=dark?"#a0a5b2":MUTED_TEXT
  return `<rect width="${placement.width}" height="${placement.height}" rx="10" ry="10" fill="${dark?"#20232a":CARD_BACKGROUND}" stroke="${dark?"#626a79":CARD_BORDER}" stroke-width="1"/>`+
    `<text x="10" y="17" font-size="13" font-weight="bold" fill="${labelColor}" font-family="Helvetica, Arial, sans-serif">Graph ${escapeText(placement.tag??'G1')} · Equations</text>`+
    multiLegendSvg(layout,DETACHED_LEGEND_HEADER,labelColor)
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Same rounding rule the axis uses, so `1.5000000000000002` prints as `1.5`. */
function formatParameter(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) < 1e-4) return formatNumber(value)
  return String(Number(value.toFixed(4)))
}

/**
 * One graph as an SVG group, in scene units.
 *
 * Pure: no DOM, no canvas. `scale` is applied by the caller's transform, so the
 * geometry is identical at every export resolution — only the rasteriser changes.
 */
export function buildGraphGroup(spec: GraphSpec, clipId: string, annotations: readonly GraphAnnotation[] = [], boardStrokes: readonly BoardStroke[] = [], dark = false, legendPlacement?:GraphLegendPlacement): string {
  const labelColor = dark ? "#a0a5b2" : MUTED_TEXT
  const palette = dark ? {axis:"#a0a5b2",grid:"#353842",label:labelColor} : undefined
  const legend = spec.view.showLegend
    ? spec.definition.curves.filter((curve) => curve.visible)
    : []
  const legendHeight = legend.length > 0 ? LEGEND_HEIGHT : 0
  const multi=multiGraphLegend(spec)
  const extra=multi&&!legendPlacement?.detached?multi.extraHeight:0
  // Parameter values are printed, not re-created as sliders: a page has to say
  // *which* `a` the curve was drawn with, or the printed graph is ambiguous the
  // moment the teacher changes the slider again.
  const parameters = spec.definition.parameters
  const paramsHeight = parameters.length > 0 ? PARAM_HEIGHT : 0
  // M8.U5.1: the printed page states each construction and its numeric result,
  // under the plot, so a shaded region is never left without its bounds.
  const overlay = buildConstructionOverlay(spec)
  const constructionReadouts = overlay.readouts
  const constructionLines = constructionsOf(spec)
    .filter((construction) => construction.visible)
    .map((construction) => {
      const readout = constructionReadouts.find((item) => item.id === construction.id)
      if (readout?.result && ['integral','area-between','intersections'].includes(construction.kind)) {
        // Put the outcome and bounds before a possibly long curve name. A
        // narrow printed legend must not truncate the answer itself first.
        const values = readout.result.values ?? []
        const outcome = values.map(v =>
          `${v.label === 'Signed integral' ? 'signed' : v.label === 'Geometric area' ? 'area' : v.label} ${v.approximate ? '≈ ' : ''}${v.value}`).join(' · ')
        const context = readout.result.compactContext?.split(' · ')[0]
        const orientation = construction.kind === 'integral' && context?.startsWith('y:') ? 'with respect to y' : null
        return [outcome || readout.result.status || readout.text, context, orientation,
          describeConstruction(construction,spec)].filter(Boolean).join(' · ')
      }
      const text = readout ? `${describeConstruction(construction, spec)} — ${readout.text}` : null
      return text
    })
    .filter((line): line is string => line !== null)
    .slice(0, 4)
  const constructionsHeight = constructionLines.length > 0 ? constructionLines.length * 13 + 4 : 0
  const width = spec.placement.width
  const height = spec.placement.height
  const availableHeight = height - legendHeight - paramsHeight - constructionsHeight
  const sampled = sampleGraph(spec, width, Math.max(80, availableHeight))
  const initialScene = buildScene(spec, sampled, { width, height: Math.max(80, availableHeight) }, palette, overlay, 'plot')
  const status = plotStatus(sampled, initialScene.hasContent)
  const plotHeight = Math.max(80, availableHeight - (status ? 17 : 0))
  const scene = status ? buildScene(spec, sampled, { width, height: plotHeight }, palette, overlay, 'plot') : initialScene

  const parts: string[] = []
  parts.push(
    `<rect x="0" y="0" width="${width}" height="${height+extra}" rx="10" ry="10" ` +
      `fill="${dark ? "#20232a" : CARD_BACKGROUND}" stroke="${dark ? "#626a79" : CARD_BORDER}" stroke-width="1"/>`,
  )

  parts.push(`<defs><clipPath id="${clipId}">` +
    `<rect x="${scene.plot.x}" y="${scene.plot.y}" width="${scene.plot.width}" ` +
    `height="${scene.plot.height}"/></clipPath></defs>`)

  parts.push(`<rect x="${scene.plot.x}" y="${scene.plot.y}" width="${scene.plot.width}" height="${scene.plot.height}" rx="3" fill="${dark?'#17191e':'#fff'}" stroke="${dark?'#41454f':'#e1e5eb'}" stroke-width="1"/>`)
  for (const line of scene.grid) {
    parts.push(
      `<line x1="${line.x1.toFixed(2)}" y1="${line.y1.toFixed(2)}" ` +
        `x2="${line.x2.toFixed(2)}" y2="${line.y2.toFixed(2)}" ` +
        `stroke="${line.stroke}" stroke-width="${line.width}"/>`,
    )
  }
  for (const line of scene.axes) {
    parts.push(
      `<line x1="${line.x1.toFixed(2)}" y1="${line.y1.toFixed(2)}" ` +
        `x2="${line.x2.toFixed(2)}" y2="${line.y2.toFixed(2)}" ` +
        `stroke="${line.stroke}" stroke-width="${line.width}"/>`,
    )
  }
  for (const tick of scene.ticks) {
    parts.push(
      `<text x="${tick.x.toFixed(2)}" y="${tick.y.toFixed(2)}" ` +
        `text-anchor="${tick.anchor}" font-size="${tick.size}" fill="${tick.fill}" ` +
        `font-family="Helvetica, Arial, sans-serif">${escapeText(tick.text)}</text>`,
    )
  }

  parts.push(`<g clip-path="url(#${clipId})">`)
  for (const region of scene.regions) {
    const fill = region.fill === 'none' ? 'none' : region.fill
    const stroke = region.stroke ?? 'none'
    const dash = region.dash ? ` stroke-dasharray="${region.dash}"` : ''
    parts.push(
      `<path d="${region.d}" fill="${fill}" fill-opacity="${region.opacity}" ` +
        `stroke="${stroke}" stroke-width="${region.width ?? 0}" stroke-linejoin="round"${dash}/>`,
    )
  }
  for (const path of scene.paths) {
    const dash = path.dash ? ` stroke-dasharray="${path.dash}"` : ''
    parts.push(
      `<path d="${path.d}" fill="none" stroke="${path.stroke}" ` +
        `stroke-width="${path.width}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`,
    )
  }
  for (const dot of scene.dots) {
    parts.push(
      `<circle cx="${dot.cx.toFixed(2)}" cy="${dot.cy.toFixed(2)}" r="${dot.r}" ` +
        `fill="${dot.fill}" stroke="${dark ? "#17191e" : "#ffffff"}" stroke-width="1.5"/>`,
    )
  }
  for (const label of scene.labels) {
    parts.push(
      `<text x="${label.x.toFixed(2)}" y="${label.y.toFixed(2)}" text-anchor="${label.anchor}" ` +
        `font-size="${label.size}" fill="${label.fill}" ` +
        `font-family="Helvetica, Arial, sans-serif">${escapeText(label.text)}</text>`,
    )
  }
  for (const stroke of boardStrokes) {
    if (!strokeAboveGraph(stroke, spec)) continue
    const d = stroke.points.map((point, index) => `${index ? 'L' : 'M'} ${point.x - spec.placement.x} ${point.y - spec.placement.y}`).join(' ')
    parts.push(`<path d="${d}" fill="none" stroke="${escapeText(exportGraphInk(stroke.color,dark))}" stroke-width="${stroke.width}" stroke-opacity="${stroke.opacity}" stroke-linecap="round" stroke-linejoin="round"/>`)
  }
  for (const mark of annotations) {
    if (mark.graphId !== spec.id) continue
    parts.push(annotationSvg({...mark,color:exportGraphInk(mark.color,dark,mark.kind==='highlight')}, mark.points.map(([x, y]) => {
      const local = toLocal({ x, y }, spec.view, scene.plot)
      return { x: scene.plot.x + local.x, y: scene.plot.y + local.y }
    })))
  }
  parts.push('</g>')

  // Legend: the same text the card shows, so a printed page identifies its curves.
  if(multi&&legendPlacement?.detached){
    parts.push(`<text x="10" y="${(plotHeight+14).toFixed(2)}" font-size="10" fill="${labelColor}" font-family="Helvetica, Arial, sans-serif">${escapeText(legendPlacement.tag??"G1")} · legend</text>`)
  }else if(multi)parts.push(multiLegendSvg(multi,plotHeight,labelColor))
  else legend.forEach((curve, index) => {
    // One row: entries share the legend strip, so they cannot overlap a curve.
    const y = plotHeight + 14
    const x = 10 + index * (width / Math.max(1, legend.length))
    const fullLabel = curveDisplayName(curve)
    const limit = Math.max(1, Math.floor((width / legend.length - 30) / 6.5))
    // Keep the original single-legend placement and ellipsis policy; the
    // larger text must still fit the real available width, even for long
    // Unicode labels. Do not shrink the font or change the plot/canvas.
    const units=typeof Intl.Segmenter==='function'
      ? Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(fullLabel),v=>v.segment)
      : Array.from(fullLabel)
    let visible=units.length>limit?units.slice(0,Math.max(1,limit-1)):units.slice()
    let label=visible.join('')+(visible.length<units.length?'…':'')
    const available=Math.max(1,width-x-16-10)
    while(visible.length&&legendTextWidth(label)>available){
      visible.pop();label=visible.join('')+'…'
    }
    parts.push(
      `<line x1="${x}" y1="${(y - 3).toFixed(2)}" x2="${(x + 12).toFixed(2)}" ` +
        `y2="${(y - 3).toFixed(2)}" stroke="${curve.style.color}" stroke-width="2.5"/>`,
    )
    parts.push(
      `<text x="${(x + 16).toFixed(2)}" y="${y.toFixed(2)}" font-size="${MULTI_LEGEND_FONT}" ` +
        `fill="${labelColor}" font-family="Helvetica, Arial, sans-serif">${escapeText(label)}</text>`,
    )
  })

  // Parameter values, on their own strip below the legend. Printed as text so
  // the page states the values the curve was drawn with; the slider itself is
  // chrome and is deliberately not reproduced.
  if (parameters.length > 0) {
    const y = plotHeight + legendHeight + extra + 12
    const line = parameters
      .map((parameter) => `${parameter.name} = ${formatParameter(parameter.value)}`)
      .join('   ')
    parts.push(
      `<text x="10" y="${y.toFixed(2)}" font-size="10" fill="${labelColor}" ` +
        `font-family="Helvetica, Arial, sans-serif">${escapeText(line)}</text>`,
    )
  }

  if (constructionLines.length > 0) {
    const base = plotHeight + legendHeight + extra + paramsHeight + 10
    constructionLines.forEach((line, index) => {
      const limit = Math.max(12, Math.floor((width - 20) / 5.2))
      const text = line.length <= limit ? line : line.slice(0, limit - 1) + '…'
      parts.push(
        `<text x="10" y="${(base + index * 13).toFixed(2)}" font-size="10" ` +
          `fill="${labelColor}" font-family="Helvetica, Arial, sans-serif">${escapeText(text)}</text>`,
      )
    })
  }

  if (status) {
    parts.push(
      `<text x="10" y="${height + extra - 5}" font-size="10" fill="${labelColor}" ` +
        `font-family="Helvetica, Arial, sans-serif">${escapeText(status)}</text>`,
    )
  }

  return parts.join('')
}

/**
 * The whole overlay: every graph at its board position, in raster pixels.
 *
 * Pure, so the structure can be asserted in a test without a browser. A group
 * that cannot be built is reported instead of taking the other graphs down with
 * it — one broken card must not blank the whole page.
 */
export interface GraphOverlay {
  svg: string
  /** Ids whose group could not be built; they are absent from `svg`. */
  failed: string[]
}

export function buildGraphOverlay(input: {
  width: number
  height: number
  placements: readonly GraphPlacement[]
}): GraphOverlay {
  const { width, height, placements } = input
  if (placements.length === 0) return { svg: '', failed: [] }

  const failed: string[] = []
  const groups: string[] = []
  placements.forEach((placement, index) => {
    try {
      const inner = buildGraphGroup(placement.spec, `graph-clip-${index}`, placement.annotations)
      groups.push(
        `<g transform="translate(${placement.x.toFixed(2)} ${placement.y.toFixed(2)}) ` +
          `scale(${Number(placement.scale.toFixed(4))})">${inner}</g>`,
      )
    } catch {
      failed.push(placement.spec.id)
    }
  })

  if (groups.length === 0) return { svg: '', failed }

  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
      `viewBox="0 0 ${width} ${height}">${groups.join('')}</svg>`,
    failed,
  }
}

/** Convenience wrapper for callers that only need the markup. */
export function buildGraphOverlaySvg(input: {
  width: number
  height: number
  placements: readonly GraphPlacement[]
}): string {
  return buildGraphOverlay(input).svg
}

/**
 * Graphs whose placement is known but whose content this build cannot draw.
 *
 * They are counted rather than dropped, because a page that silently omits a 3D
 * graph looks complete and is not.
 */
export function unsupportedGraphs(graphs: readonly AnyGraphSpec[]): AnyGraphSpec[] {
  // A 3D scene is drawable — it is rasterised by `scene3dRaster.ts` — so it is not
  // "unsupported" here. Only a kind this build genuinely cannot draw belongs in
  // this list, which is what the "not included in this export" notice reports.
  return graphs.filter((graph) => !isGraphSpec(graph) && !isScene3DSpec(graph))
}

/**
 * A graph whose every visible curve failed to parse.
 *
 * The frame, axes and grid would still be drawn, so the page would look complete
 * while showing no mathematics at all. Counting it as a failure is what lets the
 * export say "this graph was not drawn" rather than shipping a blank plot and
 * calling the export complete.
 *
 * A graph with no visible curves is *not* a failure: the teacher hid them on
 * purpose, and an empty plot is then the honest picture.
 */
export function graphHasInvalidExpression(spec: GraphSpec): boolean {
  const visible = spec.definition.curves.filter((curve) => curve.visible)
  if (visible.length === 0) return false
  const parameters = spec.definition.parameters.map(({ name }) => name)
  return visible.every((curve) => !validateExpression(curve.expression, parameters, independentVariable(curve)).ok)
}

function loadSvgImage(svg: string, width: number, height: number): Promise<HTMLImageElement> {
  // A `data:` URL, not `blob:`: Chrome taints the canvas for an SVG drawn from a
  // blob URL, which makes the finished page impossible to encode. Same finding as
  // the equation overlay.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.width = width
    image.height = height
    const timer = window.setTimeout(() => {
      reject(new Error('Graph overlay timed out.'))
    }, 20_000)
    image.onload = () => {
      window.clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      window.clearTimeout(timer)
      reject(new Error('Graph overlay could not be rendered.'))
    }
    image.src = url
  })
}

/**
 * Draw every drawable graph onto `target` at its board position.
 *
 * Returns the ids that could not be drawn. The caller reports them; a partial
 * export never claims to be complete.
 */
export async function compositeGraphs(
  target: HTMLCanvasElement,
  graphs: readonly AnyGraphSpec[],
  toRaster: (sceneX: number, sceneY: number) => { x: number; y: number },
  rasterScale: number,
  annotations: readonly GraphAnnotation[] = [],
  boardStrokes: readonly BoardStroke[] = [],
  dark = false,
  legendPlacements:ReadonlyMap<string,GraphLegendPlacement>=new Map(),
): Promise<{ drawn: string[]; failed: string[] }> {
  const drawable = graphs.filter(isGraphSpec)
  if (drawable.length === 0) return { drawn: [], failed: [] }

  const failed: string[] = []
  const drawn: string[] = []
  const context = target.getContext('2d')
  for (const spec of drawable) {
    if (!context || graphHasInvalidExpression(spec)) {
      failed.push(spec.id)
      continue
    }
    const { width, height } = spec.placement
    const origin = toRaster(spec.placement.x, spec.placement.y)
    const legendPlacement=legendPlacements.get(spec.id)
    const totalHeight=height+(legendPlacement?.detached?0:multiGraphLegend(spec)?.extraHeight??0)
    try {
      async function renderGroup(markup:string,w:number,h:number,x:number,y:number){
        const scale=Math.min(rasterScale,4096/Math.max(w,h))
        const pixelsW=Math.max(1,Math.ceil(w*scale)),pixelsH=Math.max(1,Math.ceil(h*scale))
        const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${pixelsW}" height="${pixelsH}" viewBox="0 0 ${w} ${h}">`+markup+'</svg>'
        const image=await loadSvgImage(svg,pixelsW,pixelsH)
        context!.save()
        try{context!.setTransform(1,0,0,1,0,0);context!.drawImage(image,x,y,w*rasterScale,h*rasterScale)}
        finally{context!.restore()}
      }
      await renderGroup(buildGraphGroup(spec,'export-plot-clip',annotations,boardStrokes,dark,legendPlacement),width,totalHeight,origin.x,origin.y)
      if(legendPlacement?.detached){
        const position=toRaster(legendPlacement.x,legendPlacement.y)
        await renderGroup(buildDetachedGraphLegend(spec,legendPlacement,dark),legendPlacement.width,legendPlacement.height,position.x,position.y)
      }
      drawn.push(spec.id)
    } catch {
      failed.push(spec.id)
    }
  }
  return { drawn, failed }
}

/** Board-space rectangle a graph occupies, for the export bounds. */
export function graphBounds(graph: AnyGraphSpec): {
  minX: number
  minY: number
  width: number
  height: number
} | null {
  const placement = (graph as { placement?: Record<string, unknown> }).placement
  if (!placement) return null
  const x = Number(placement.x)
  const y = Number(placement.y)
  const width = Number(placement.width)
  const height = Number(placement.height)
  if (![x, y, width, height].every((value) => Number.isFinite(value))) return null
  if (width <= 0 || height <= 0) return null
  return { minX: x, minY: y, width, height }
}
