import { exportGraphInk } from './exportInk.ts'
import { strokeAboveGraph, type BoardStroke } from '../graph/boardStrokes.ts'
import { scene3dPaletteFor } from '../graph3d/plotPalette.ts'
/**
 * Rasterising 3D scenes for the PDF export.
 *
 * The 2D path re-derives an SVG from the spec, which is why its lines stay sharp at
 * print resolution. A surface has no SVG form, so the honest equivalent is a **real
 * render at the export scale**: an offscreen canvas, the same `ThreeSceneRenderer` the
 * card uses, and `capture()` at whatever resolution the page needs. An upscaled
 * screenshot of the card would be soft at 150 DPI and would bake in the card's own
 * chrome.
 *
 * Three rules, each of which the brief calls out:
 *
 * 1. **Nothing is mutated.** The exporter reads specs and draws onto a canvas. It
 *    never writes to the lesson and never touches a live card.
 * 2. **One bad scene does not remove the others.** Each scene is rendered in its own
 *    try/catch; a failure is reported by id and the rest of the page is unaffected.
 * 3. **Every context is disposed immediately.** A renderer is created per scene and
 *    released before the next one starts, so a ten-scene lesson does not hold ten
 *    WebGL contexts — the page is capped at about sixteen.
 *
 * The caption beneath each scene carries what a printed page needs to be
 * self-contained: the mathematical definition, the parameter values it was drawn
 * with, and the visible range.
 */

import { annotationSurfaces, sceneAnnotationPath } from '../graph3d/annotations3d.ts'
import { summariseScene } from '../graph3d/summary.ts'
import { sliceBounds, sliceToPlane, type SliceCurve } from '../graph3d/crossSection.ts'
import { paintAnnotation, escapeSvgText } from './annotationRaster.ts'
import { buildScene } from '../graph3d/buildScene.ts'
import type { SceneCamera, Scene3DSpec, SceneObject } from '../graph3d/spec.ts'
import { isScene3DSpec, type AnyGraphSpec, type SceneAnnotation } from '../types/graph.ts'

export interface Scene3DPlacement {
  spec: Scene3DSpec
  x: number
  y: number
  /** Raster pixels per board pixel. */
  scale: number
}

// Match the established 2D print furniture without modifying its original
// exporter. 3D math remains a little larger for readability, independent of
// the live canvas theme and source-object style.
const GRAPH_PRINT = {font:'Helvetica, Arial, sans-serif',cardRadius:10,plotRadius:3,inset:10,
  legendMarkerWidth:12,legendTextOffset:16,legendMarkerStroke:2.5,legendFont:10} as const
function graphPrintPalette(dark:boolean) {
  return dark ? {card:'#20232a',border:'#626a79',plot:'#17191e',plotRGB:0x17191e,
    plotBorder:'#41454f',label:'#d4d7de',title:'#d4d7de'} :
    {card:'#ffffff',border:'#cbd5e1',plot:'#ffffff',plotRGB:0xffffff,
    plotBorder:'#e1e5eb',label:'#334155',title:'#334155'}
}
const LIGHT_PRINT = graphPrintPalette(false)
/** The equation a printed page should show for one object. */
function definitionOf(object: SceneObject): string {
  switch (object.kind) {
    case 'implicit-surface':
      return `${object.expression} (approximate surface)`
    case 'surface':
      return `z = ${object.expression}`
    case 'plane':
      return `z = ${object.expression}`
    case 'curve':
      return `(${object.x}, ${object.y}, ${object.z})`
    case 'point':
      return `(${object.x}, ${object.y}, ${object.z})`
  }
}

function formatValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) < 1e-9) return '0'
  return String(Number(value.toFixed(3)))
}

/**
 * The lines printed under a scene: definitions, parameters, range.
 *
 * Built as data rather than drawn directly so a test can assert the caption without
 * a canvas, and so the same strings can be reused by an accessible description.
 */
function captionData(spec: Scene3DSpec) {
  const visible=spec.definition.objects.filter(object=>object.visible)
  const equations=visible.map(object=>({text:object.label?`${object.label}: ${definitionOf(object)}`:definitionOf(object),
    color:object.style.color as string|undefined}))
  if(!equations.length)equations.push({text:'No visible objects',color:undefined})
  const parameters=spec.definition.parameters.map(p=>`${p.name} = ${formatValue(p.value)}`).join(', ')
  const {x,y,z}=spec.definition.range
  const range=`x ∈ [${formatValue(x.min)}, ${formatValue(x.max)}], y ∈ [${formatValue(y.min)}, ${formatValue(y.max)}], z ∈ [${formatValue(z.min)}, ${formatValue(z.max)}]`
  const details=(spec.definition.slices??[]).filter(slice=>slice.visible).map(slice=>`slice ${slice.axis} = ${formatValue(slice.value)}`)
  for (const object of visible) {
    if (object.kind !== 'implicit-surface') continue
    const intervals = (['x', 'y', 'z'] as const).map(axis => {
      const { min, max } = object.domain[axis]
      return `${axis} ∈ [${formatValue(min)}, ${formatValue(max)}]`
    })
    details.push(`${object.label || 'Implicit surface'} sampling bounds: ${intervals.join(', ')}`)
  }
  details.push(...constructionLines(spec))
  return {equations,parameters,range,details}
}

/** Accessible math description; independent of camera/print cosmetics. */
export function sceneCaptionLines(spec: Scene3DSpec): string[] {
  const data=captionData(spec)
  return [...data.equations.map(eq=>eq.text),...(data.parameters?[data.parameters]:[]),data.range,...data.details]
}

const constructionLineCache = new WeakMap<Scene3DSpec['definition'], string[]>()

function constructionLines(spec: Scene3DSpec): string[] {
  const constructions = (spec.definition.constructions ?? []).filter((item) => item.visible)
  if (constructions.length === 0) return []
  const cached = constructionLineCache.get(spec.definition)
  if (cached) return cached
  const built = buildScene(spec.definition)
  const lines = built.constructionReadouts.map((readout) =>
    readout.tone === 'ok' ? readout.text : `${readout.text}`,
  )
  constructionLineCache.set(spec.definition, lines)
  return lines
}

const CAPTION_LINE = 17
const CAPTION_INSET = GRAPH_PRINT.inset
const FOOTER_PADDING_Y = 3
const TITLE_LINE = 17
const TITLE_PADDING_Y = 3
const LINK_LINE = 15
const CAPTION_FONT = 13
const TITLE_FONT = 14
const SWATCH_RESERVE = GRAPH_PRINT.legendTextOffset
const SECTION_HEIGHT = 126

function wrapLine(line: string, limit: number): string[] {
  const result: string[] = []
  // Scene names can contain mathematics and Unicode. Never cut a surrogate
  // pair or (on browsers with Segmenter) a complete grapheme across lines.
  const segments=(value:string)=>typeof Intl.Segmenter==='function'
    ? Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value),item=>item.segment)
    : Array.from(value)
  let remainder=segments(line)
  while (remainder.length > limit) {
    const end=remainder.slice(0,limit+1).lastIndexOf(' ')
    const split=end>0?end:limit
    result.push(remainder.slice(0,split).join(''))
    remainder=segments(remainder.slice(split).join('').trimStart())
  }
  result.push(remainder.join(''))
  return result
}

const CONTINUATION_PREVIEW_HEIGHT = 156

export interface SceneTitleHeader {
  lines:string[]
  height:number
}
export function sceneTitleHeader(spec:Scene3DSpec,width:number):SceneTitleHeader {
  const limit=Math.max(10,Math.floor((width-CAPTION_INSET*2)/8))
  const lines=wrapLine(summariseScene(spec),limit)
  return {lines,height:lines.length*TITLE_LINE+TITLE_PADDING_Y*2}
}
export interface SceneCaptionRow {text:string;swatch?:string;indent?:true}
export interface SceneSupplement {
  rows: string[]
  body: SceneCaptionRow[]
  titleLines: string[]
  titleRows: number
  columns: number
  height: number
  headerHeight: number
}

/** A normal 3D card has exactly the same reading order as the 2D card:
 * title above its untouched plot, then two compact labelled mathematical
 * rows. Additional visible objects or long/parameterized mathematics receive
 * only the extra rows they actually need. A blocked/tiled continuation includes
 * its own title and matching thumbnail inside the same card. Camera choice
 * controls the plot itself; it is not filler text in the mathematical footer. */
export function sceneSupplement(spec: Scene3DSpec, width: number,
    _camera=spec.presentationCamera??spec.definition.camera, detached = false): SceneSupplement {
  const data=captionData(spec),title=sceneTitleHeader(spec,width)
  const body:SceneCaptionRow[]=[]
  const add=(text:string,swatch?:string)=>{
    const reserve=swatch?SWATCH_RESERVE:0
    const limit=Math.max(10,Math.floor((width-CAPTION_INSET*2-reserve)/7.3))
    const lines=wrapLine(text,limit)
    lines.forEach((line,i)=>body.push({text:line,...(swatch?(i===0?{swatch}:{indent:true as const}):{})}))
  }
  data.equations.forEach((eq,i)=>add((i===0?(data.equations.length>1?'Equations: ':'Equation: '):'')+eq.text,eq.color))
  add('Range: '+data.range)
  if(data.parameters)add('Parameters: '+data.parameters)
  for(const detail of data.details)add(detail)
  const columns=Math.max(1,Math.floor((width-CAPTION_INSET*2)/172))
  const slices=(spec.definition.slices??[]).filter(slice=>slice.visible).length
  const surfaces=spec.definition.objects.filter(object=>object.kind==='surface'&&object.visible).length
  const footerHeight=body.length*CAPTION_LINE+FOOTER_PADDING_Y*2+Math.ceil(slices*surfaces/columns)*SECTION_HEIGHT
  return {rows:body.map(row=>row.text),body,titleLines:title.lines,titleRows:title.lines.length,columns,
    headerHeight:title.height,height:footerHeight+(detached?title.height+LINK_LINE+CONTINUATION_PREVIEW_HEIGHT:0)}
}

/** Standalone SVG caption consumers have the same title/label order and
 * source-object legend lines, including narrow legacy exports. */
export function buildSceneCaption(
  spec: Scene3DSpec,
  placement: { x: number; y: number; width: number; height: number },
  camera = spec.presentationCamera ?? spec.definition.camera,
): string {
  const {body,titleLines,headerHeight,height}=sceneSupplement(spec,placement.width,camera)
  const fontSize=placement.width<160?12:CAPTION_FONT
  const usable=Math.max(1,placement.width-CAPTION_INSET*2)
  const text=(line:string,y:number,maxWidth:number,bold=false,offset=0)=>
    `<text x="${CAPTION_INSET+offset}" y="${y}" font-family="${GRAPH_PRINT.font}" font-size="${bold?TITLE_FONT:fontSize}"`+
    (bold?' font-weight="700"':'')+` fill="${bold?LIGHT_PRINT.title:LIGHT_PRINT.label}"`+
    (line.length*(bold?TITLE_FONT:fontSize)*.58>maxWidth?` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"`:'')+
    `>${escapeSvgText(line)}</text>`
  return `<g data-scene-caption="${escapeSvgText(spec.id)}" transform="translate(${placement.x} ${placement.y})">`+
    `<rect width="${placement.width}" height="${height+headerHeight}" fill="${LIGHT_PRINT.card}" stroke="${LIGHT_PRINT.border}" rx="${GRAPH_PRINT.cardRadius}"/>`+
    titleLines.map((line,i)=>text(line,TITLE_PADDING_Y+TITLE_FONT+i*TITLE_LINE,usable,true)).join('')+
    body.map((row,i)=>{
      const y=headerHeight+FOOTER_PADDING_Y+fontSize+i*CAPTION_LINE
      const offset=row.swatch||row.indent?SWATCH_RESERVE:0
      return (row.swatch?`<line x1="${CAPTION_INSET}" y1="${y-3}" x2="${CAPTION_INSET+GRAPH_PRINT.legendMarkerWidth}" y2="${y-3}" stroke="${escapeSvgText(row.swatch)}" stroke-width="${GRAPH_PRINT.legendMarkerStroke}"/>`:'')+
        text(row.text,y,Math.max(1,usable-offset),false,offset)
    }).join('')+'</g>'
}

export type SupplementPlacement = { x: number; y: number; width: number; height: number; figure?:number; integrated?:boolean; headerHeight?:number; headerY?:number; detached?: boolean; plotPages?: string; detailsPages?: string }

/** Exact same native plot geometry used by both planner and renderer.
 * The export-only title/footer may reuse unused vertical letterbox bands,
 * never any pixels of the real plot or a change of camera/scale. */
export function sceneViewportGeometry(spec:Scene3DSpec,liveAspect?:number) {
  const p=spec.placement
  const aspect=liveAspect!==undefined&&Number.isFinite(liveAspect)&&liveAspect>0?liveAspect:p.width/p.height
  const width=Math.min(p.width,p.height*aspect),height=width/aspect
  return {x:p.x+(p.width-width)/2,y:p.y+(p.height-height)/2,width,height}
}

function drawSection(ctx: CanvasRenderingContext2D, curve: SliceCurve, x: number, y: number, width: number, dark: boolean): void {
  const bounds = sliceBounds(curve)
  const { horizontal, vertical, runs } = sliceToPlane(curve)
  ctx.fillStyle = graphPrintPalette(dark).label
  ctx.fillText(`${curve.axis} = ${formatValue(curve.value)} · ${horizontal} / ${vertical}`, x, y + 11, width)
  ctx.font = '10px '+GRAPH_PRINT.font
  ctx.fillText(curve.kind === 'exact' ? 'Expression samples' : 'Approximate grid contour', x, y + 25, width)
  ctx.fillStyle = graphPrintPalette(dark).plot
  ctx.fillRect(x, y + 32, width, 86)
  ctx.strokeStyle = graphPrintPalette(dark).plotBorder
  ctx.strokeRect(x, y + 32, width, 86)
  if (!bounds) {
    ctx.fillStyle = graphPrintPalette(dark).label
    ctx.fillText('No resolved section', x + 6, y + 51, width - 12)
  } else {
    ctx.strokeStyle = curve.axis === 'z' ? '#dc2626' : '#0f766e'
    ctx.beginPath()
    for (const run of runs) {
      run.forEach(([u, v], index) => {
        const dx = x + 6 + ((u - bounds.horizontal.min) / Math.max(1e-9, bounds.horizontal.max - bounds.horizontal.min)) * (width - 12)
        const dy = y + 110 - ((v - bounds.vertical.min) / Math.max(1e-9, bounds.vertical.max - bounds.vertical.min)) * 70
        if (index === 0) ctx.moveTo(dx, dy)
        else ctx.lineTo(dx, dy)
      })
    }
    ctx.stroke()
  }
  ctx.font = CAPTION_FONT+'px '+GRAPH_PRINT.font
}

function paintSceneTitle(ctx:CanvasRenderingContext2D,spec:Scene3DSpec,width:number,dark:boolean,y=0) {
  const {lines,height}=sceneTitleHeader(spec,width)
  ctx.fillStyle=graphPrintPalette(dark).title
  ctx.font='bold '+TITLE_FONT+'px '+GRAPH_PRINT.font
  lines.forEach((line,i)=>ctx.fillText(line,CAPTION_INSET,y+TITLE_PADDING_Y+TITLE_FONT+i*TITLE_LINE,width-CAPTION_INSET*2))
  return height
}

function paintHeader(ctx:CanvasRenderingContext2D,spec:Scene3DSpec,
  placement:SupplementPlacement,scale:number,map:(x:number,y:number)=>{x:number;y:number},dark:boolean) {
  if(!placement.integrated||!placement.headerHeight)return
  const height=placement.headerHeight,origin=map(spec.placement.x,placement.headerY??spec.placement.y-height)
  ctx.save();ctx.setTransform(scale,0,0,scale,origin.x,origin.y)
  ctx.fillStyle=graphPrintPalette(dark).card;ctx.fillRect(0,0,placement.width,height)
  paintSceneTitle(ctx,spec,placement.width,dark);ctx.restore()
}

function paintSupplement(ctx: CanvasRenderingContext2D, spec: Scene3DSpec, camera: SceneCamera,
  placement: SupplementPlacement, curves: readonly SliceCurve[], scale: number,
  map: (x: number, y: number) => { x: number; y: number }, dark: boolean, preview: HTMLCanvasElement): void {
  const { body, columns, headerHeight } = sceneSupplement(spec, placement.width, camera, placement.detached)
  const origin = map(placement.x, placement.y)
  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, origin.x, origin.y)
  const palette=graphPrintPalette(dark)
  ctx.fillStyle = palette.card
  ctx.strokeStyle = palette.border
  if(placement.integrated)ctx.fillRect(0,0,placement.width,placement.height)
  else {
    ctx.beginPath();ctx.roundRect(.5,.5,placement.width-1,placement.height-1,GRAPH_PRINT.cardRadius)
    ctx.fill();ctx.stroke()
  }
  const usable = placement.width - CAPTION_INSET * 2
  let footerY=0
  if (placement.detached) {
    paintSceneTitle(ctx,spec,placement.width,dark)
    const text=`Continuation · F${placement.figure??1}${placement.plotPages?' · plot p. '+placement.plotPages:''}`
    ctx.fillStyle=palette.label;ctx.font=CAPTION_FONT+'px '+GRAPH_PRINT.font
    ctx.fillText(text,CAPTION_INSET,headerHeight+10,usable)
    const height = CONTINUATION_PREVIEW_HEIGHT - 10
    const w = Math.min(usable, height * preview.width / preview.height)
    const h = w * preview.height / preview.width
    const x = (placement.width - w) / 2, y = headerHeight+LINK_LINE+(height-h)/2
    ctx.drawImage(preview, x, y, w, h)
    ctx.strokeRect(x, y, w, h)
    footerY=headerHeight+LINK_LINE+CONTINUATION_PREVIEW_HEIGHT
  }
  ctx.font=CAPTION_FONT+'px '+GRAPH_PRINT.font
  body.forEach((row,i)=>{
    const y=footerY+FOOTER_PADDING_Y+CAPTION_FONT+i*CAPTION_LINE
    const offset=row.swatch||row.indent?SWATCH_RESERVE:0
    if(row.swatch){
      // Match the 2D legend: the exact source object's own color in a short
      // horizontal line immediately LEFT of its equation, never a guessed
      // palette or detached right-edge marker.
      ctx.save();ctx.strokeStyle=row.swatch;ctx.lineWidth=GRAPH_PRINT.legendMarkerStroke
      ctx.beginPath();ctx.moveTo(CAPTION_INSET,y-3);ctx.lineTo(CAPTION_INSET+GRAPH_PRINT.legendMarkerWidth,y-3);ctx.stroke();ctx.restore()
    }
    ctx.fillStyle=palette.label
    ctx.fillText(row.text,CAPTION_INSET+offset,y,usable-offset)
  })
  const cellWidth = usable / columns
  const start = footerY+FOOTER_PADDING_Y+body.length*CAPTION_LINE
  curves.forEach((curve, index) => drawSection(ctx, curve, CAPTION_INSET + index % columns * cellWidth,
    start + Math.floor(index / columns) * SECTION_HEIGHT, cellWidth - 6, dark))
  ctx.restore()
}

export interface Scene3DCompositeResult {
  drawn: string[]
  failed: string[]
  unavailableMarks: number
}

/**
 * Render every scene onto `target` at its board position.
 *
 * `cameras` supplies the camera each scene should be drawn from. The card's camera is
 * per-client view state, so the caller passes what that user is currently looking at;
 * a scene with no entry falls back to the camera stored in the spec.
 */
export async function compositeScenes3D(
  target: HTMLCanvasElement,
  graphs: readonly AnyGraphSpec[],
  toRaster: (sceneX: number, sceneY: number) => { x: number; y: number },
  rasterScale: number,
  cameras: Readonly<Record<string, SceneCamera>> = {},
  annotations: readonly SceneAnnotation[] = [],
  supplements: ReadonlyMap<string, SupplementPlacement> = new Map(),
  viewportAspects: Readonly<Record<string, number>> = {},
  dark = false,
  boardStrokes: readonly BoardStroke[] = [],
): Promise<Scene3DCompositeResult> {
  const scenes = graphs.filter(isScene3DSpec)
  if (scenes.length === 0) return { drawn: [], failed: [], unavailableMarks: 0 }

  const drawn: string[] = []
  const failed: string[] = []
  let unavailableMarks = 0
  const context = target.getContext('2d')
  if (!context) return { drawn: [], failed: scenes.map((scene) => scene.id), unavailableMarks: 0 }

  // Imported lazily so a lesson with no 3D scene does not pull Three.js into the
  // export path either — the same rule the card follows.
  let ThreeSceneRenderer: typeof import('../graph3d/threeScene.ts').ThreeSceneRenderer
  try {
    ;({ ThreeSceneRenderer } = await import('../graph3d/threeScene.ts'))
  } catch {
    return { drawn: [], failed: scenes.map((scene) => scene.id), unavailableMarks: 0 }
  }

  for (const spec of scenes) {
    let renderer: InstanceType<typeof ThreeSceneRenderer> | null = null
    let canvas: HTMLCanvasElement | null = null
    try {
      const camera = cameras[spec.id] ?? spec.presentationCamera ?? spec.definition.camera
      const viewport=sceneViewportGeometry(spec,viewportAspects[spec.id])
      const logicalWidth=viewport.width,logicalHeight=viewport.height
      const quality = Math.min(rasterScale, 4096 / Math.max(logicalWidth, logicalHeight))
      const width = Math.max(1, Math.round(logicalWidth * quality))
      const height = Math.max(1, Math.round(logicalHeight * quality))
      canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height

      renderer = new ThreeSceneRenderer(canvas)
      const palette=graphPrintPalette(dark)
      // Printed plot furniture matches 2D without changing any live theme,
      // curve/surface colors, camera, viewport aspect or native geometry.
      renderer.setPalette({...scene3dPaletteFor(dark ? "dark" : "light"),background:palette.plotRGB})
      const built = buildScene(spec.definition)
      // A scene with no geometry at all is a failure worth reporting: printing an
      // empty frame would look like a scene that happens to be blank.
      if (built.scene.objects.length === 0) {
        failed.push(spec.id)
        continue
      }
      renderer.setScene(built.scene)
      renderer.resize(width, height, 1)
      renderer.setCamera(camera)
      renderer.renderNow()

      const origin = toRaster(spec.placement.x, spec.placement.y)
      context.save()
      try {
        context.setTransform(1, 0, 0, 1, 0, 0)
        context.fillStyle = palette.card
        context.fillRect(origin.x, origin.y, spec.placement.width * rasterScale, spec.placement.height * rasterScale)
        const {x:plotX,y:plotY}=toRaster(viewport.x,viewport.y)
        context.drawImage(canvas, plotX, plotY, logicalWidth * rasterScale, logicalHeight * rasterScale)
        // A narrow centered viewport can use the same subtle inner frame
        // as a 2D chart. When it reaches the card edges, an extra horizontal
        // line would read as a divider; leave the native plot untouched.
        if(spec.placement.width-logicalWidth>8){
          context.strokeStyle=palette.plotBorder;context.lineWidth=Math.max(1,rasterScale)
          const half=context.lineWidth/2
          context.beginPath();context.roundRect(plotX+half,plotY+half,Math.max(1,logicalWidth*rasterScale-2*half),Math.max(1,logicalHeight*rasterScale-2*half),GRAPH_PRINT.plotRadius*rasterScale);context.stroke()
        }
        context.setTransform(rasterScale, 0, 0, rasterScale, plotX, plotY)
        context.beginPath()
        context.rect(0, 0, logicalWidth, logicalHeight)
        context.clip()
        for (const stroke of boardStrokes) {
          if(!strokeAboveGraph(stroke,spec)||stroke.points.length<2)continue
          context.save()
          context.strokeStyle=exportGraphInk(stroke.color,dark)
          context.lineWidth=stroke.width;context.globalAlpha=stroke.opacity
          context.lineCap='round';context.lineJoin='round';context.beginPath()
          const dx=(plotX-origin.x)/rasterScale,dy=(plotY-origin.y)/rasterScale
          stroke.points.forEach((point,index)=>{
            const x=point.x-spec.placement.x-dx,y=point.y-spec.placement.y-dy
            if(index===0)context.moveTo(x,y);else context.lineTo(x,y)
          })
          context.stroke();context.restore()
        }
        const markSurfaces = annotationSurfaces(spec.definition)
        const projector = {
          width: logicalWidth, height: logicalHeight,
          project: (point: { x: number; y: number; z: number }) => {
            const plotted = renderer!.projectViewport(point)
            return { ...plotted, x: plotted.x * logicalWidth / width, y: plotted.y * logicalHeight / height }
          },
        }
        for (const annotation of annotations) {
          if (annotation.graphId !== spec.id) continue
          const points = sceneAnnotationPath(annotation, projector, markSurfaces)
          if (points) paintAnnotation(context, {...annotation,color:exportGraphInk(annotation.color,dark,annotation.kind==='highlight')}, points)
          else unavailableMarks += 1
        }
      } finally {
        context.restore()
      }
      const supplement = supplements.get(spec.id)
      if (supplement) {
        paintHeader(context,spec,supplement,rasterScale,toRaster,dark)
        paintSupplement(context,spec,camera,supplement,built.slices,rasterScale,toRaster,dark,canvas)
      }
      context.save()
      context.setTransform(1,0,0,1,0,0)
      context.strokeStyle=palette.border
      context.lineWidth=Math.max(1,rasterScale)
      const edge=context.lineWidth/2
      const joined=supplement?.integrated===true
      const headerY=joined?(supplement.headerY??spec.placement.y-(supplement.headerHeight??0)):spec.placement.y
      const top=Math.min(spec.placement.y,headerY)
      const nativeBottom=spec.placement.y+spec.placement.height
      const bottom=joined?Math.max(nativeBottom,supplement.y+supplement.height):nativeBottom
      const borderY=toRaster(spec.placement.x,top).y
      context.beginPath()
      context.roundRect(origin.x+edge,borderY+edge,spec.placement.width*rasterScale-2*edge,
        (bottom-top)*rasterScale-2*edge,GRAPH_PRINT.cardRadius*rasterScale)
      context.stroke()
      // No separate full-width title/legend dividers: one soft card border,
      // one subtle plot outline, and the same background as the 2D graph.
      // Ordinary joined cards already have the full name immediately above
      // their plot. Only continuations, page-spanning plots or plots exported
      // without a footer need a second compact name/link badge.
      if(!joined||supplement?.plotPages) {
        const title=summariseScene(spec)
        const link=supplement?.figure!==undefined?`F${supplement.figure}${supplement.detailsPages?' · details p. '+supplement.detailsPages:''}`:''
        const maxWidth=(spec.placement.width-24)*rasterScale
        context.font='bold '+(TITLE_FONT*rasterScale)+'px '+GRAPH_PRINT.font
        const truncate=(value:string)=> {
          const points=[...value]
          if(context.measureText(value).width<=maxWidth)return value
          while(points.length&&context.measureText(points.join('')+'…').width>maxWidth)points.pop()
          return points.join('')+'…'
        }
        const label=truncate(title)
        const labelWidth=Math.min(maxWidth,Math.max(context.measureText(label).width,link.length*7*rasterScale))+12*rasterScale
        context.fillStyle=palette.card
        context.fillRect(origin.x+6*rasterScale,origin.y+6*rasterScale,labelWidth,(link?33:19)*rasterScale)
        context.fillStyle=palette.title
        context.fillText(label,origin.x+12*rasterScale,origin.y+19*rasterScale,maxWidth)
        if(link){context.font=(GRAPH_PRINT.legendFont*rasterScale)+'px '+GRAPH_PRINT.font;context.fillText(link,origin.x+12*rasterScale,origin.y+33*rasterScale,maxWidth)}
      }
      context.restore()
      drawn.push(spec.id)
    } catch {
      // One scene failing must not take the page with it.
      failed.push(spec.id)
    } finally {
      // Released before the next scene starts, so a long lesson never holds more
      // than one context at a time.
      try {
        renderer?.dispose()
      } catch {
        // A dispose that throws is still a released context on every browser that
        // matters; swallowing it keeps the export going.
      }
      if (canvas) canvas.width = canvas.height = 1
    }
  }

  return { drawn, failed, unavailableMarks }
}
