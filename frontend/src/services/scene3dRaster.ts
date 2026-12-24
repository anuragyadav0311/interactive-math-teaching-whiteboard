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
import { classifyView } from '../graph3d/camera.ts'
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

const CAPTION_BACKGROUND = '#f8fafc'
const CAPTION_BORDER = '#cbd5e1'
const CAPTION_TEXT = '#334155'
/** The equation a printed page should show for one object. */
function definitionOf(object: SceneObject): string {
  switch (object.kind) {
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
export function sceneCaptionLines(spec: Scene3DSpec): string[] {
  const lines: string[] = []
  const visible = spec.definition.objects.filter((object) => object.visible)
  for (const object of visible) {
    lines.push(object.label ? `${object.label}: ${definitionOf(object)}` : definitionOf(object))
  }
  if (visible.length === 0) lines.push('No visible objects')

  const parameters = spec.definition.parameters
  if (parameters.length > 0) {
    lines.push(
      parameters
        .map((parameter) => `${parameter.name} = ${formatValue(parameter.value)}`)
        .join(', '),
    )
  }

  const { x, y, z } = spec.definition.range
  lines.push(
    `x ∈ [${formatValue(x.min)}, ${formatValue(x.max)}], ` +
      `y ∈ [${formatValue(y.min)}, ${formatValue(y.max)}], ` +
      `z ∈ [${formatValue(z.min)}, ${formatValue(z.max)}]`,
  )

  for (const slice of spec.definition.slices ?? []) {
    if (slice.visible) lines.push(`slice ${slice.axis} = ${formatValue(slice.value)}`)
  }

  // Constructions print the number the reader is meant to check, with its
  // approximation semantics — a printed "≈ 1.047" without "refined / not settled"
  // would claim more than the screen does.
  for (const readout of constructionLines(spec)) lines.push(readout)

  return lines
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

const CAPTION_LINE = 19
const CAPTION_INSET = 10
const SECTION_HEIGHT = 126

function wrapLine(line: string, limit: number): string[] {
  const result: string[] = []
  let remainder = line
  while (remainder.length > limit) {
    const end = remainder.lastIndexOf(' ', limit)
    const split = end > 0 ? end : limit
    result.push(remainder.slice(0, split))
    remainder = remainder.slice(split).trimStart()
  }
  result.push(remainder)
  return result
}

const CONTINUATION_PREVIEW_HEIGHT = 156

export interface SceneSupplement {
  rows: string[]
  columns: number
  height: number
}

export function sceneSupplement(spec: Scene3DSpec, width: number, camera = spec.presentationCamera ?? spec.definition.camera, detached = false): SceneSupplement {
  const projection = camera.projection === 'orthographic' ? 'Orthographic' : 'Perspective'
  const view = classifyView(camera)
  const rows = [detached ? '3D details · continued' : '3D scene details', view ? `${projection} · ${view} view` : `${projection} · custom view`,
    ...sceneCaptionLines(spec)].flatMap((line) => wrapLine(line, Math.max(12, Math.floor((width - CAPTION_INSET * 2) / 8))))
  const columns = Math.max(1, Math.floor((width - CAPTION_INSET * 2) / 172))
  const slices = (spec.definition.slices ?? []).filter((slice) => slice.visible).length
  const surfaces = spec.definition.objects.filter((object) => object.kind === 'surface' && object.visible).length
  return { rows, columns, height: rows.length * CAPTION_LINE + CAPTION_INSET * 2 +
    Math.ceil(slices * surfaces / columns) * SECTION_HEIGHT + (detached ? CONTINUATION_PREVIEW_HEIGHT : 0) }
}

/** A caption as SVG for consumers that need markup before canvas composition. */
export function buildSceneCaption(
  spec: Scene3DSpec,
  placement: { x: number; y: number; width: number; height: number },
  camera = spec.presentationCamera ?? spec.definition.camera,
): string {
  const { rows } = sceneSupplement(spec, placement.width, camera)
  const height = rows.length * CAPTION_LINE + CAPTION_INSET * 2
  // Legacy standalone SVG consumers may request a 100px panel. Keep the full
  // projection word readable (normal PDF panels are >=220px and 14px type).
  const fontSize = placement.width < 160 ? 12 : 14
  const usable = Math.max(1, placement.width - CAPTION_INSET * 2)
  return `<g data-scene-caption="${escapeSvgText(spec.id)}" transform="translate(${placement.x} ${placement.y})">` +
    `<rect width="${placement.width}" height="${height}" fill="${CAPTION_BACKGROUND}" stroke="${CAPTION_BORDER}" rx="3"/>` +
    rows.map((line, index) => `<text x="${CAPTION_INSET}" y="${CAPTION_INSET + fontSize + CAPTION_LINE * index}" ` +
      `font-family="system-ui,sans-serif" font-size="${fontSize}" fill="${CAPTION_TEXT}"` +
      (line.length * fontSize * .58 > usable ? ` textLength="${usable}" lengthAdjust="spacingAndGlyphs"` : '') +
      `>${escapeSvgText(line)}</text>`).join('') + '</g>'
}

export type SupplementPlacement = { x: number; y: number; width: number; height: number; figure?:number; detached?: boolean; plotPages?: string; detailsPages?: string }

function drawSection(ctx: CanvasRenderingContext2D, curve: SliceCurve, x: number, y: number, width: number, dark: boolean): void {
  const bounds = sliceBounds(curve)
  const { horizontal, vertical, runs } = sliceToPlane(curve)
  ctx.fillStyle = dark ? "#d4d7de" : CAPTION_TEXT
  ctx.fillText(`${curve.axis} = ${formatValue(curve.value)} · ${horizontal} / ${vertical}`, x, y + 11, width)
  ctx.font = '10px system-ui, sans-serif'
  ctx.fillText(curve.kind === 'exact' ? 'Expression samples' : 'Approximate grid contour', x, y + 25, width)
  ctx.fillStyle = dark ? '#17191e' : '#fff'
  ctx.fillRect(x, y + 32, width, 86)
  ctx.strokeStyle = dark ? "#464b58" : CAPTION_BORDER
  ctx.strokeRect(x, y + 32, width, 86)
  if (!bounds) {
    ctx.fillStyle = dark ? "#d4d7de" : CAPTION_TEXT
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
  ctx.font = '11px system-ui, sans-serif'
}

function paintSupplement(ctx: CanvasRenderingContext2D, spec: Scene3DSpec, camera: SceneCamera,
  placement: SupplementPlacement, curves: readonly SliceCurve[], scale: number,
  map: (x: number, y: number) => { x: number; y: number }, dark: boolean, preview: HTMLCanvasElement): void {
  const { rows, columns } = sceneSupplement(spec, placement.width, camera, placement.detached)
  const origin = map(placement.x, placement.y)
  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, origin.x, origin.y)
  ctx.fillStyle = dark ? "#202229" : CAPTION_BACKGROUND
  ctx.fillRect(0, 0, placement.width, placement.height)
  ctx.strokeStyle = dark ? "#464b58" : CAPTION_BORDER
  ctx.strokeRect(0, 0, placement.width, placement.height)
  ctx.fillStyle = dark ? "#d4d7de" : CAPTION_TEXT
  ctx.font = '11px system-ui, sans-serif'
  const usable = placement.width - CAPTION_INSET * 2
  const previewOffset = placement.detached ? CONTINUATION_PREVIEW_HEIGHT : 0
  rows.forEach((line,index)=>{
    ctx.font=index===0?'bold 14px system-ui, sans-serif':'14px system-ui, sans-serif'
    ctx.fillText(index===0?'Figure '+(placement.figure??1)+' · '+(placement.plotPages ? 'plot p. '+placement.plotPages+' · 3D details' : line):line,CAPTION_INSET,CAPTION_INSET+14+index*CAPTION_LINE+(index ? previewOffset : 0),usable)
  })
  if (placement.detached) {
    const height = CONTINUATION_PREVIEW_HEIGHT - 10
    const w = Math.min(usable, height * preview.width / preview.height)
    const h = w * preview.height / preview.width
    const x = (placement.width - w) / 2, y = CAPTION_INSET + CAPTION_LINE + (height - h) / 2
    ctx.drawImage(preview, x, y, w, h)
    ctx.strokeRect(x, y, w, h)
  }
  const cellWidth = usable / columns
  const start = CAPTION_INSET + rows.length * CAPTION_LINE + previewOffset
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
      const liveAspect = viewportAspects[spec.id]
      const aspect = Number.isFinite(liveAspect) && liveAspect > 0 ? liveAspect : spec.placement.width / spec.placement.height
      const logicalWidth = Math.min(spec.placement.width, spec.placement.height * aspect)
      const logicalHeight = logicalWidth / aspect
      const quality = Math.min(rasterScale, 4096 / Math.max(logicalWidth, logicalHeight))
      const width = Math.max(1, Math.round(logicalWidth * quality))
      const height = Math.max(1, Math.round(logicalHeight * quality))
      canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height

      renderer = new ThreeSceneRenderer(canvas)
      renderer.setPalette(scene3dPaletteFor(dark ? "dark" : "light"))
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
        context.fillStyle = dark ? '#20232a' : '#fff'
        context.fillRect(origin.x, origin.y, spec.placement.width * rasterScale, spec.placement.height * rasterScale)
        const plotX = origin.x + (spec.placement.width - logicalWidth) * rasterScale / 2
        const plotY = origin.y + (spec.placement.height - logicalHeight) * rasterScale / 2
        context.drawImage(canvas, plotX, plotY, logicalWidth * rasterScale, logicalHeight * rasterScale)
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
      context.save()
      context.setTransform(1,0,0,1,0,0)
      context.strokeStyle=dark?'#626a79':'#cbd5e1'
      context.lineWidth=Math.max(1,rasterScale)
      const edge=context.lineWidth/2
      context.beginPath()
      context.roundRect(origin.x+edge,origin.y+edge,spec.placement.width*rasterScale-2*edge,
        spec.placement.height*rasterScale-2*edge,Math.min(10*rasterScale,6))
      context.stroke()
      const supplementInfo=supplements.get(spec.id)
      const label='3D · Figure '+(supplementInfo?.figure??(scenes.indexOf(spec)+1))+(supplementInfo?.detailsPages?' · details p. '+supplementInfo.detailsPages:'')
      context.font='bold '+(11*rasterScale)+'px system-ui,sans-serif'
      const labelWidth=Math.min(context.measureText(label).width+12*rasterScale,(spec.placement.width-12)*rasterScale)
      context.fillStyle=dark?'#202229':'#fff'
      context.fillRect(origin.x+6*rasterScale,origin.y+6*rasterScale,labelWidth,19*rasterScale)
      context.fillStyle=dark?'#d4d7de':'#334155'
      context.fillText(label,origin.x+12*rasterScale,origin.y+19*rasterScale,Math.max(1,labelWidth-12*rasterScale))
      context.restore()
      const supplement = supplements.get(spec.id)
      if (supplement) paintSupplement(context, spec, camera, supplement, built.slices, rasterScale, toRaster, dark, canvas)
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
