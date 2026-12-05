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

import { buildScene } from '../graph3d/buildScene.ts'
import type { SceneCamera, Scene3DSpec, SceneObject } from '../graph3d/spec.ts'
import { isScene3DSpec, type AnyGraphSpec } from '../types/graph.ts'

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
const CAPTION_MUTED = '#64748b'

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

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

  return lines
}

/** A caption block as an SVG group, drawn by the same rasteriser as the 2D path. */
export function buildSceneCaption(
  spec: Scene3DSpec,
  placement: { x: number; y: number; width: number; height: number },
): string {
  const lines = sceneCaptionLines(spec)
  const lineHeight = 15
  const padding = 6
  const height = lines.length * lineHeight + padding * 2

  const rows = lines
    .map(
      (line, index) =>
        `<text x="${placement.x + padding}" y="${
          placement.y + padding + lineHeight * (index + 0.8)
        }" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" fill="${CAPTION_TEXT}">${escapeText(
          line,
        )}</text>`,
    )
    .join('')

  return (
    `<g data-scene-caption="${escapeText(spec.id)}">` +
    `<rect x="${placement.x}" y="${placement.y}" width="${placement.width}" height="${height}" ` +
    `fill="${CAPTION_BACKGROUND}" stroke="${CAPTION_BORDER}" stroke-width="0.75" rx="3"/>` +
    rows +
    `<text x="${placement.x + placement.width - padding}" y="${placement.y + padding + 11}" ` +
    `text-anchor="end" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" ` +
    `fill="${CAPTION_MUTED}">${escapeText(
      spec.definition.camera.projection === 'orthographic' ? 'orthographic' : 'perspective',
    )}</text>` +
    `</g>`
  )
}

export interface Scene3DCompositeResult {
  drawn: string[]
  failed: string[]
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
): Promise<Scene3DCompositeResult> {
  const scenes = graphs.filter(isScene3DSpec)
  if (scenes.length === 0) return { drawn: [], failed: [] }

  const drawn: string[] = []
  const failed: string[] = []
  const context = target.getContext('2d')
  if (!context) return { drawn: [], failed: scenes.map((scene) => scene.id) }

  // Imported lazily so a lesson with no 3D scene does not pull Three.js into the
  // export path either — the same rule the card follows.
  let ThreeSceneRenderer: typeof import('../graph3d/threeScene.ts').ThreeSceneRenderer
  try {
    ;({ ThreeSceneRenderer } = await import('../graph3d/threeScene.ts'))
  } catch {
    return { drawn: [], failed: scenes.map((scene) => scene.id) }
  }

  for (const spec of scenes) {
    let renderer: InstanceType<typeof ThreeSceneRenderer> | null = null
    let canvas: HTMLCanvasElement | null = null
    try {
      const width = Math.max(1, Math.round(spec.placement.width * rasterScale))
      const height = Math.max(1, Math.round(spec.placement.height * rasterScale))
      canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height

      renderer = new ThreeSceneRenderer(canvas)
      const built = buildScene(spec.definition)
      // A scene with no geometry at all is a failure worth reporting: printing an
      // empty frame would look like a scene that happens to be blank.
      if (built.scene.objects.length === 0) {
        failed.push(spec.id)
        continue
      }
      renderer.setScene(built.scene)
      renderer.resize(width, height)
      renderer.setCamera(cameras[spec.id] ?? spec.definition.camera)
      renderer.renderNow()

      const origin = toRaster(spec.placement.x, spec.placement.y)
      context.save()
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.drawImage(canvas, origin.x, origin.y, width, height)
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
      canvas = null
    }
  }

  return { drawn, failed }
}
