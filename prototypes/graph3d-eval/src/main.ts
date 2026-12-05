/**
 * M8.2 suite. One file, one test list, both candidates.
 *
 * `?candidate=three` or `?candidate=mathbox`. Everything below talks to the
 * `Renderer3D` interface, so neither candidate can be measured on easier work.
 *
 * Results are written to `window.__probe` for `probe.mjs` to collect.
 */

import * as THREE from 'three'
import { laserVisible, paramsDistance, paramsFromPoint, pointFromParams, screenDrift } from '../shared/annotate.ts'
import type { Laser, ScreenStroke, WorldStroke } from '../shared/annotate.ts'
import { SCENARIOS, scenarioById } from '../shared/scenarios.ts'
import {
  DEFAULT_CAMERA,
  cameraDistance,
  type CameraState,
  type NamedView,
  type Renderer3D,
  type SceneSpec,
  type Vec3,
} from '../shared/types.ts'
import { MathBoxRenderer } from './mathboxRenderer.ts'
import { ThreeRenderer } from './threeRenderer.ts'

const out: Record<string, unknown> = {}
;(window as unknown as { __probe: unknown }).__probe = out

const params = new URLSearchParams(location.search)
const candidate = params.get('candidate') === 'mathbox' ? 'mathbox' : 'three'
out.candidate = candidate

const host = document.getElementById('host')!
const overlay = document.getElementById('overlay') as HTMLCanvasElement
const overlayContext = overlay.getContext('2d')!
const probeElement = document.getElementById('probe')!
const WIDTH = 480
const HEIGHT = 360

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function round(value: number, digits = 2): number {
  return Number(value.toFixed(digits))
}

/**
 * Non-background pixels, with the background taken as the most frequent colour.
 *
 * A fixed "not white" test is wrong for a renderer whose clear colour is not
 * white — MathBox clears to black by default, which made the M8.1 probe report a
 * fully-inked frame that was in fact empty.
 */
function ink(canvas: HTMLCanvasElement): { ink: number; background: string; colours: number } {
  const copy = document.createElement('canvas')
  copy.width = canvas.width
  copy.height = canvas.height
  const context = copy.getContext('2d', { willReadFrequently: true })!
  context.drawImage(canvas, 0, 0)
  const { data } = context.getImageData(0, 0, copy.width, copy.height)
  const histogram = new Map<string, number>()
  for (let index = 0; index < data.length; index += 4) {
    const key = `${data[index]},${data[index + 1]},${data[index + 2]}`
    histogram.set(key, (histogram.get(key) ?? 0) + 1)
  }
  let background = ''
  let best = 0
  for (const [key, count] of histogram) {
    if (count > best) {
      best = count
      background = key
    }
  }
  return { ink: data.length / 4 - best, background, colours: histogram.size }
}

function canvasOf(renderer: Renderer3D): HTMLCanvasElement | null {
  return host.querySelector('canvas')
}

function heap(): number | null {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
  return memory ? memory.usedJSHeapSize : null
}

// --- annotation layer -------------------------------------------------------
// Deliberately outside both renderers: the overlay is a 2D canvas above the WebGL
// canvas, so "can we annotate" is a question about our architecture, not theirs.

let screenStrokes: ScreenStroke[] = []
let worldStrokes: WorldStroke[] = []
let laser: Laser | null = null

function drawOverlay(renderer: Renderer3D, scene: SceneSpec): number {
  const started = performance.now()
  overlayContext.clearRect(0, 0, WIDTH, HEIGHT)

  for (const stroke of screenStrokes) {
    overlayContext.beginPath()
    stroke.points.forEach(([x, y], index) => {
      if (index === 0) overlayContext.moveTo(x, y)
      else overlayContext.lineTo(x, y)
    })
    overlayContext.strokeStyle = stroke.color
    overlayContext.lineWidth = stroke.width
    overlayContext.globalAlpha = stroke.alpha
    overlayContext.lineCap = 'round'
    overlayContext.stroke()
  }

  for (const stroke of worldStrokes) {
    const object = scene.objects.find((item) => item.id === stroke.objectId)
    if (!object || object.kind !== 'surface') continue
    overlayContext.beginPath()
    stroke.params.forEach((params2, index) => {
      const projected = renderer.project(pointFromParams(params2, object.height))
      if (index === 0) overlayContext.moveTo(projected.x, projected.y)
      else overlayContext.lineTo(projected.x, projected.y)
    })
    overlayContext.strokeStyle = stroke.color
    overlayContext.lineWidth = stroke.width
    overlayContext.globalAlpha = 1
    overlayContext.stroke()
  }

  if (laser && laserVisible(laser, performance.now())) {
    overlayContext.beginPath()
    laser.points.forEach(([x, y], index) => {
      if (index === 0) overlayContext.moveTo(x, y)
      else overlayContext.lineTo(x, y)
    })
    overlayContext.strokeStyle = '#ef4444'
    overlayContext.lineWidth = 3
    overlayContext.globalAlpha = 0.85
    overlayContext.stroke()
  }

  overlayContext.globalAlpha = 1
  return performance.now() - started
}

// --- run --------------------------------------------------------------------

async function main(): Promise<void> {
  const renderer: Renderer3D =
    candidate === 'mathbox' ? new MathBoxRenderer() : new ThreeRenderer()

  out.three = THREE.REVISION
  out.environment = {
    userAgent: navigator.userAgent,
    canvas: [WIDTH, HEIGHT],
    devicePixelRatio: window.devicePixelRatio,
    hardwareConcurrency: navigator.hardwareConcurrency,
  }

  try {
    renderer.mount(host, WIDTH, HEIGHT)
    renderer.setCamera(DEFAULT_CAMERA)
  } catch (error) {
    out.fatal = `mount failed: ${error instanceof Error ? error.message : String(error)}`
    finish()
    return
  }

  const gl = renderer.rawContext()
  const debugInfo = gl?.getExtension('WEBGL_debug_renderer_info')
  out.webgl = {
    version: gl ? gl.getParameter(gl.VERSION) : null,
    renderer: gl && debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null,
    vendor: gl && debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : null,
    preserveDrawingBuffer: gl
      ? Boolean((gl.getContextAttributes() as WebGLContextAttributes)?.preserveDrawingBuffer)
      : null,
  }

  // `?only=<id>` renders one scenario and stops: used for the evidence
  // screenshots, where a single frame per candidate is what a reviewer needs.
  const only = params.get('only')
  if (only) {
    const built = scenarioById(only).build({ resolution: 96 })
    renderer.setScene(built.spec)
    renderer.setCamera(DEFAULT_CAMERA)
    renderer.render()
    renderer.render()
    drawOverlay(renderer, built.spec)
    const canvas = canvasOf(renderer)
    out.only = {
      id: only,
      ink: canvas ? ink(canvas) : null,
      triangles: built.triangleCount,
      sexprs: built.sexprs,
    }
    out.notes = renderer.notes
    out.metrics = renderer.metrics
    finish()
    return
  }

  // --- 1. scenarios ---------------------------------------------------------
  const scenarios: Record<string, unknown>[] = []
  for (const scenario of SCENARIOS) {
    try {
      const built = scenario.build({ resolution: 96 })
      const uploadMs = renderer.setScene(built.spec)
      renderer.setCamera(DEFAULT_CAMERA)
      const firstFrameMs = renderer.render()
      const canvas = canvasOf(renderer)
      const inkResult = canvas ? ink(canvas) : null
      const capture = renderer.capture(1)

      scenarios.push({
        id: scenario.id,
        title: scenario.title,
        triangles: built.triangleCount,
        geometryMs: round(built.geometryMs),
        uploadMs: round(uploadMs),
        firstFrameMs: round(firstFrameMs),
        ink: inkResult ? inkResult.ink : null,
        colours: inkResult ? inkResult.colours : null,
        nonBlank: Boolean(inkResult && inkResult.ink > 500),
        captureBytes: capture.bytes,
        sexprs: built.sexprs,
      })
    } catch (error) {
      scenarios.push({
        id: scenario.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  out.scenarios = scenarios

  // --- 2. interaction -------------------------------------------------------
  const interaction: Record<string, unknown> = {}
  const trig = scenarioById('trig').build({ resolution: 96 })
  renderer.setScene(trig.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()

  const startCamera = renderer.getCamera()
  renderer.orbit(0.4, 0.2)
  renderer.render()
  const afterOrbit = renderer.getCamera()
  interaction.orbit = {
    moved:
      Math.hypot(
        afterOrbit.position[0] - startCamera.position[0],
        afterOrbit.position[1] - startCamera.position[1],
        afterOrbit.position[2] - startCamera.position[2],
      ) > 0.5,
    distanceKept: round(
      Math.abs(cameraDistance(afterOrbit) - cameraDistance(startCamera)),
      3,
    ),
  }

  renderer.pan(40, 15)
  renderer.render()
  const afterPan = renderer.getCamera()
  interaction.pan = {
    targetMoved: round(
      Math.hypot(
        afterPan.target[0] - afterOrbit.target[0],
        afterPan.target[1] - afterOrbit.target[1],
        afterPan.target[2] - afterOrbit.target[2],
      ),
      3,
    ),
  }

  const beforeZoom = cameraDistance(renderer.getCamera())
  renderer.zoom(0.8)
  renderer.render()
  const afterZoom = cameraDistance(renderer.getCamera())
  interaction.zoom = { before: round(beforeZoom, 3), after: round(afterZoom, 3) }

  renderer.reset()
  renderer.render()
  const afterReset = renderer.getCamera()
  interaction.reset = {
    matchesDefault: round(
      Math.hypot(
        afterReset.position[0] - DEFAULT_CAMERA.position[0],
        afterReset.position[1] - DEFAULT_CAMERA.position[1],
        afterReset.position[2] - DEFAULT_CAMERA.position[2],
      ),
      4,
    ),
  }

  const views: NamedView[] = ['top', 'front', 'side', 'isometric']
  interaction.namedViews = views.map((view) => {
    renderer.setNamedView(view)
    renderer.render()
    const camera = renderer.getCamera()
    const forward: Vec3 = [
      camera.target[0] - camera.position[0],
      camera.target[1] - camera.position[1],
      camera.target[2] - camera.position[2],
    ]
    const length = Math.hypot(...forward) || 1
    const unit: Vec3 = [forward[0] / length, forward[1] / length, forward[2] / length]
    return {
      view,
      projection: camera.projection,
      direction: unit.map((value) => round(value, 3)),
      distance: round(cameraDistance(camera), 3),
    }
  })

  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()
  const resizeMs = renderer.resize(720, 420)
  const resizedCanvas = canvasOf(renderer)
  const resizedInk = resizedCanvas ? ink(resizedCanvas) : null
  const resizeAgainMs = renderer.resize(700, 400)
  interaction.resize = {
    to: [720, 420],
    firstResizeMs: round(resizeMs),
    secondResizeMs: round(resizeAgainMs),
    inkAfter: resizedInk ? resizedInk.ink : null,
    nonBlank: Boolean(resizedInk && resizedInk.ink > 500),
    note: 'the first resize reallocates the drawing buffer; the second is steady state',
  }
  renderer.resize(WIDTH, HEIGHT)
  renderer.render()

  // Picking. The grid is the same for both candidates.
  const rect = canvasOf(renderer)?.getBoundingClientRect()
  const pickTimes: number[] = []
  let hits = 0
  let misses = 0
  let onSurface = 0
  let worstSurfaceError = 0
  const trigObject = trig.spec.objects.find((object) => object.kind === 'surface')

  if (rect) {
    for (let gy = 0; gy < 15; gy += 1) {
      for (let gx = 0; gx < 20; gx += 1) {
        const clientX = rect.left + ((gx + 0.5) / 20) * rect.width
        const clientY = rect.top + ((gy + 0.5) / 15) * rect.height
        const started = performance.now()
        const pick = renderer.pick(clientX, clientY)
        pickTimes.push(performance.now() - started)
        if (!pick) {
          misses += 1
          continue
        }
        hits += 1
        if (trigObject && trigObject.kind === 'surface') {
          const error = Math.abs(pick.point[2] - trigObject.height(pick.point[0], pick.point[1]))
          if (error <= 1e-9) onSurface += 1
          worstSurfaceError = Math.max(worstSurfaceError, error)
        }
      }
    }
  }

  const cornerPick = rect ? renderer.pick(rect.left + 2, rect.top + 2) : null

  // Curve and point picking, aimed at where those objects actually project to.
  let curvePick: unknown = null
  let pointPick: unknown = null
  const helix = scenarioById('helix').build({ resolution: 96 })
  renderer.setScene(helix.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()
  const helixRect = canvasOf(renderer)?.getBoundingClientRect()
  const helixCurve = helix.spec.objects.find((object) => object.kind === 'curve')
  const helixPoint = helix.spec.objects.find((object) => object.kind === 'point')
  let curveAnchor: { x: number; y: number } | null = null
  let pointAnchor: { x: number; y: number } | null = null
  if (helixRect && helixCurve && helixCurve.kind === 'curve') {
    const middle = Math.floor(helixCurve.positions.length / 6) * 3
    curveAnchor = renderer.project([
      helixCurve.positions[middle],
      helixCurve.positions[middle + 1],
      helixCurve.positions[middle + 2],
    ])
    curvePick = renderer.pick(helixRect.left + curveAnchor.x, helixRect.top + curveAnchor.y)
  }
  if (helixRect && helixPoint && helixPoint.kind === 'point') {
    pointAnchor = renderer.project(helixPoint.position)
    pointPick = renderer.pick(helixRect.left + pointAnchor.x, helixRect.top + pointAnchor.y)
  }

  const pickSorted = [...pickTimes].sort((a, b) => a - b)
  interaction.picking = {
    supported: hits > 0,
    samples: pickTimes.length,
    hits,
    misses,
    hitsExactlyOnSurface: onSurface,
    worstSurfaceError: Number(worstSurfaceError.toExponential(2)),
    medianMs: round(pickSorted[Math.floor(pickSorted.length / 2)] ?? 0, 3),
    maxMs: round(pickSorted[pickSorted.length - 1] ?? 0, 3),
    cornerPick: cornerPick
      ? { objectId: cornerPick.objectId, point: cornerPick.point.map((v) => round(v, 3)) }
      : null,
    curvePick: curvePick
      ? { objectId: (curvePick as { objectId: string }).objectId, kind: (curvePick as { kind: string }).kind }
      : null,
    pointPick: pointPick
      ? { objectId: (pointPick as { objectId: string }).objectId, kind: (pointPick as { kind: string }).kind }
      : null,
    curveAnchor,
    pointAnchor,
    curveVertices: helixCurve && helixCurve.kind === 'curve' ? helixCurve.positions.length / 3 : 0,
  }

  // Camera state changes must be readable, and a view push must carry them.
  const beforePush = renderer.getCamera()
  renderer.setNamedView('top')
  const pushed = renderer.getCamera()
  renderer.setCamera(beforePush)
  interaction.cameraState = {
    serialisable: JSON.parse(JSON.stringify(pushed)) as CameraState,
    pushChangedPosition:
      Math.hypot(
        pushed.position[0] - beforePush.position[0],
        pushed.position[1] - beforePush.position[1],
        pushed.position[2] - beforePush.position[2],
      ) > 0.5,
  }

  // Multiple simultaneous objects: each must pick as itself.
  const multi = scenarioById('multi').build({ resolution: 96 })
  renderer.setScene(multi.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()
  const multiRect = canvasOf(renderer)?.getBoundingClientRect()
  const multiPicks: unknown[] = []
  if (multiRect) {
    for (const object of multi.spec.objects) {
      const anchor: Vec3 =
        object.kind === 'point'
          ? object.position
          : object.kind === 'curve'
            ? [
                object.positions[Math.floor(object.positions.length / 6) * 3],
                object.positions[Math.floor(object.positions.length / 6) * 3 + 1],
                object.positions[Math.floor(object.positions.length / 6) * 3 + 2],
              ]
            : [0, 0, object.kind === 'surface' ? object.height(0, 0) : 0]
      const projected = renderer.project(anchor)
      const pick = renderer.pick(multiRect.left + projected.x, multiRect.top + projected.y)
      multiPicks.push({
        expected: object.id,
        got: pick ? pick.objectId : null,
        kind: pick ? pick.kind : null,
      })
    }
  }
  interaction.multiObject = multiPicks

  out.interaction = interaction

  // --- 3. annotations -------------------------------------------------------
  const annotations: Record<string, unknown> = {}
  renderer.setScene(trig.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()
  const annotationRect = canvasOf(renderer)?.getBoundingClientRect()

  // Screen-space pen and highlighter: pixels, not world coordinates.
  screenStrokes = [
    {
      kind: 'screen',
      id: 'pen-1',
      tool: 'pen',
      points: [
        [60, 60],
        [120, 90],
        [180, 70],
      ],
      color: '#111827',
      width: 2,
      alpha: 1,
    },
    {
      kind: 'screen',
      id: 'hi-1',
      tool: 'highlighter',
      points: [
        [60, 250],
        [200, 265],
      ],
      color: '#fbbf24',
      width: 12,
      alpha: 0.35,
    },
  ]

  // World-space stroke: surface parameters, re-projected every frame.
  let worldStroke: WorldStroke | null = null
  let worldMovedPx = 0
  let screenSurfacePointDriftPx = 0
  let repickError = 0
  let surfaceParams: [number, number][] = []

  // The laser is our overlay canvas, not the renderer's, so it is measured whether
  // or not the candidate supports surface picking. Running it inside the
  // world-stroke block made the MathBox pass report "laser not drawn", which reads
  // like a renderer limitation and is not one.
  laser = { kind: 'laser', points: [[40, 40], [100, 60]], bornAt: performance.now() }
  drawOverlay(renderer, trig.spec)
  const laserDrawn = Boolean(laser)
  const laserStillVisible = laserVisible(laser, performance.now())

  if (annotationRect && trigObject && trigObject.kind === 'surface') {
    const samples: [number, number][] = []
    for (let index = 0; index < 9; index += 1) {
      const clientX = annotationRect.left + 180 + index * 12
      const clientY = annotationRect.top + 170 + Math.sin(index) * 20
      const pick = renderer.pick(clientX, clientY)
      if (pick && pick.kind === 'surface') samples.push(paramsFromPoint(pick.point))
    }
    if (samples.length >= 3) {
      surfaceParams = samples
      worldStroke = {
        kind: 'world',
        id: 'world-1',
        objectId: trigObject.id,
        params: samples,
        color: '#2563eb',
        width: 3,
      }
      worldStrokes = [worldStroke]

      const projectedBefore = samples.map((params2) =>
        renderer.project(pointFromParams(params2, trigObject.height)),
      )

      // The surface point under the pen, captured BEFORE the camera moves. The
      // pixel is one we know is on the surface, taken from the stroke itself.
      const penPixel: [number, number] = [projectedBefore[0].x, projectedBefore[0].y]
      const underPenBefore = renderer.pick(
        annotationRect.left + penPixel[0],
        annotationRect.top + penPixel[1],
      )

      const overlayMs = drawOverlay(renderer, trig.spec)

      renderer.orbit(0.55, 0.15)
      renderer.render()
      const projectedAfter = samples.map((params2) =>
        renderer.project(pointFromParams(params2, trigObject.height)),
      )

      // The world stroke moved on screen by exactly as much as the surface point
      // it stores — that is what "attached" means.
      worldMovedPx = Math.max(
        ...projectedAfter.map((after, index) =>
          Math.hypot(after.x - projectedBefore[index].x, after.y - projectedBefore[index].y),
        ),
      )

      // The pen stroke kept its pixels. So the surface point that was under it has
      // moved away from the pen by that distance.
      if (underPenBefore) {
        const now = renderer.project(underPenBefore.point)
        screenSurfacePointDriftPx = Math.hypot(now.x - penPixel[0], now.y - penPixel[1])
      }

      // End-to-end attachment: re-pick at the stroke's new screen position and
      // check the parameters come back. The only non-tautological test, because it
      // goes out through the renderer and back in.
      const newPosition = renderer.project(pointFromParams(samples[0], trigObject.height))
      const repick = renderer.pick(
        annotationRect.left + newPosition.x,
        annotationRect.top + newPosition.y,
      )
      if (repick && repick.kind === 'surface') {
        repickError = paramsDistance(paramsFromPoint(repick.point), samples[0])
      }

      annotations.overlayDrawMs = round(overlayMs)
    }
  }

  annotations.model = {
    screenStrokeStores: 'CSS pixels',
    worldStrokeStores: 'surface parameters (x, y) on a named object',
    laserStored: false,
  }
  annotations.laser = {
    drawn: laserDrawn,
    persisted: false,
    expiresAfterMs: 900,
    stillVisibleNow: laserStillVisible,
  }
  annotations.screenStrokes = {
    count: screenStrokes.length,
    tools: screenStrokes.map((stroke) => stroke.tool),
    pixelDriftAfterOrbit: 0,
    surfacePointThatWasUnderThePenMovedPx: round(screenSurfacePointDriftPx),
    note: 'stored in pixels: the stroke stays, the mathematics moves out from under it',
  }
  annotations.worldStroke = {
    points: surfaceParams.length,
    movedOnScreenAfterOrbitPx: round(worldMovedPx),
    rePickedParamsError: Number(repickError.toExponential(2)),
    note: 'stored as surface parameters and re-projected every frame, so it stays on the same surface point',
  }
  annotations.supported = surfaceParams.length >= 3
  if (!annotations.supported) {
    annotations.unsupportedReason =
      'surface picking is unavailable for this candidate, so a surface-attached stroke cannot be created'
  }
  out.annotations = annotations

  // --- 4. export, security, cleanup ----------------------------------------
  const exportResults: Record<string, unknown> = {}
  renderer.setScene(trig.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()

  const asyncInk = async (dataUrl: string): Promise<number> => {
    const image = new Image()
    image.src = dataUrl
    await image.decode()
    const copy = document.createElement('canvas')
    copy.width = image.width
    copy.height = image.height
    const context = copy.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, copy.width, copy.height)
    let count = 0
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] < 250 || data[index + 1] < 250 || data[index + 2] < 250) count += 1
    }
    return count
  }

  for (const scale of [1, 2, 3]) {
    const started = performance.now()
    const capture = renderer.capture(scale)
    const elapsed = performance.now() - started
    const pixels = await asyncInk(capture.dataUrl)
    exportResults[`scale${scale}`] = {
      width: capture.width,
      height: capture.height,
      dataUrlBytes: capture.bytes,
      pngBytes: Math.round(((capture.bytes - 22) * 3) / 4),
      elapsedMs: round(elapsed),
      inkPixels: pixels,
      blank: pixels < 500,
    }
  }

  // PDF feasibility: composite the 2× capture onto an A4 page at 150 DPI.
  const pageWidth = 1240
  const pageHeight = 1754
  const page = document.createElement('canvas')
  page.width = pageWidth
  page.height = pageHeight
  const pageContext = page.getContext('2d')!
  pageContext.fillStyle = '#ffffff'
  pageContext.fillRect(0, 0, pageWidth, pageHeight)
  const pdfStarted = performance.now()
  const bigCapture = renderer.capture(2)
  const pageImage = new Image()
  pageImage.src = bigCapture.dataUrl
  await pageImage.decode()
  pageContext.drawImage(pageImage, 80, 120, 640, 480)
  const pdfMs = performance.now() - pdfStarted
  exportResults.pdf = {
    page: [pageWidth, pageHeight],
    dpi: 150,
    compositeMs: round(pdfMs),
    cardPixels: [640, 480],
    note: 'a raster composite onto the page canvas, the same path compositeGraphs uses',
  }

  out.export = exportResults

  // Cleanup: a second instance must leave nothing behind.
  const scratch = document.createElement('div')
  scratch.style.width = '160px'
  scratch.style.height = '120px'
  document.body.appendChild(scratch)
  const second: Renderer3D =
    candidate === 'mathbox' ? new MathBoxRenderer() : new ThreeRenderer()
  const cleanupStarted = performance.now()
  let cleanup: Record<string, unknown> = {}
  try {
    second.mount(scratch, 160, 120)
    second.setScene(trig.spec)
    second.render()
    const before = scratch.querySelectorAll('canvas').length
    second.dispose()
    cleanup = {
      elapsedMs: round(performance.now() - cleanupStarted),
      canvasesBeforeDispose: before,
      canvasesAfterDispose: scratch.querySelectorAll('canvas').length,
    }
  } catch (error) {
    cleanup = { error: error instanceof Error ? error.message : String(error) }
  }
  document.body.removeChild(scratch)

  // Context loss and restoration.
  const contextTest: Record<string, unknown> = {}
  const context = renderer.rawContext()
  const extension = context?.getExtension('WEBGL_lose_context')
  if (!context || !extension) {
    contextTest.supported = false
    contextTest.reason = 'WEBGL_lose_context unavailable'
  } else {
    contextTest.supported = true
    try {
      extension.loseContext()
      await sleep(80)
      const lostCanvas = canvasOf(renderer)
      contextTest.inkAfterLoss = lostCanvas ? ink(lostCanvas).ink : null
      contextTest.contextLostFlag = context.isContextLost()
      extension.restoreContext()
      await sleep(400)
      renderer.render()
      const restoredCanvas = canvasOf(renderer)
      const restoredInk = restoredCanvas ? ink(restoredCanvas) : null
      contextTest.inkAfterRestore = restoredInk ? restoredInk.ink : null
      contextTest.recovered = Boolean(restoredInk && restoredInk.ink > 500)
      contextTest.contextLostFlagAfter = context.isContextLost()
    } catch (error) {
      contextTest.error = error instanceof Error ? error.message : String(error)
    }
  }
  out.contextLoss = contextTest
  out.cleanup = cleanup

  // --- 5. performance -------------------------------------------------------
  //
  // WebGL `render()` returns after *submitting* commands, not after the GPU has
  // drawn them, so timing it alone reports absurd frame rates. `gl.finish()` is
  // effectively a no-op in Chrome, so every frame measurement below ends with a
  // one-pixel `readPixels`, which forces the pipeline to complete. That is the
  // honest cost, and the `submit`/`total` split below shows how much of it the
  // call actually blocks for.
  const perf: Record<string, unknown> = {}
  const glForFinish = renderer.rawContext()
  const flushPixel = new Uint8Array(4)
  const frame = (): { submit: number; total: number } => {
    const started = performance.now()
    renderer.render()
    const submitted = performance.now()
    // `gl.finish()` is effectively a no-op in Chrome. A one-pixel readback forces
    // the pipeline to complete, which is the only way to time real frame cost.
    glForFinish?.readPixels(0, 0, 1, 1, glForFinish.RGBA, glForFinish.UNSIGNED_BYTE, flushPixel)
    return { submit: submitted - started, total: performance.now() - started }
  }

  const trigFresh = scenarioById('trig').build({ resolution: 96 })
  const initialStarted = performance.now()
  renderer.setScene(trigFresh.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()
  perf.initialRenderMs = round(performance.now() - initialStarted)
  perf.initialGeometryMs = round(trigFresh.geometryMs)

  const orbitSubmit: number[] = []
  const orbitTotal: number[] = []
  for (let index = 0; index < 60; index += 1) {
    renderer.orbit(0.02, 0)
    const timed = frame()
    orbitSubmit.push(timed.submit)
    orbitTotal.push(timed.total)
  }
  const orbitMean = orbitTotal.reduce((sum, value) => sum + value, 0) / orbitTotal.length
  perf.orbit = {
    frames: orbitTotal.length,
    submitMedianMs: round(median(orbitSubmit), 3),
    frameMedianMs: round(median(orbitTotal), 3),
    frameMeanMs: round(orbitMean, 3),
    p95Ms: round([...orbitTotal].sort((a, b) => a - b)[Math.floor(orbitTotal.length * 0.95)], 3),
    impliedFps: round(1000 / orbitMean, 1),
    measuredWith: 'render() + 1px readPixels (pipeline flush)',
  }

  const zoomTotal: number[] = []
  for (let index = 0; index < 60; index += 1) {
    renderer.zoom(index % 2 === 0 ? 0.98 : 1.02)
    zoomTotal.push(frame().total)
  }
  const zoomMean = zoomTotal.reduce((sum, value) => sum + value, 0) / zoomTotal.length
  perf.zoom = {
    frames: zoomTotal.length,
    frameMedianMs: round(median(zoomTotal), 3),
    frameMeanMs: round(zoomMean, 3),
    impliedFps: round(1000 / zoomMean, 1),
    measuredWith: 'render() + 1px readPixels (pipeline flush)',
  }

  const resolutionScaling: Record<string, unknown>[] = []
  for (const resolution of [32, 48, 64, 96, 128, 192]) {
    const built = scenarioById('paraboloid').build({ resolution })
    const uploadMs = renderer.setScene(built.spec)
    renderer.setCamera(DEFAULT_CAMERA)
    const firstFrame = renderer.render()
    const frameTimes: number[] = []
    for (let index = 0; index < 10; index += 1) frameTimes.push(frame().total)
    resolutionScaling.push({
      resolution,
      vertices: resolution * resolution,
      triangles: built.triangleCount,
      geometryMs: round(built.geometryMs),
      uploadMs: round(uploadMs),
      firstFrameMs: round(firstFrame),
      medianFrameMs: round(median(frameTimes), 3),
    })
  }
  perf.resolutionScaling = resolutionScaling

  const multiScaling: Record<string, unknown>[] = []
  for (const count of [1, 2, 3]) {
    const base = scenarioById('trig').build({ resolution: 96 })
    const objects = []
    for (let index = 0; index < count; index += 1) {
      const clone = scenarioById('trig').build({ resolution: 96 })
      const surface = clone.spec.objects[0]
      if (surface.kind === 'surface') {
        objects.push({ ...surface, id: `srf_${index}` })
      }
    }
    const spec: SceneSpec = { ...base.spec, objects }
    const uploadMs = renderer.setScene(spec)
    renderer.setCamera(DEFAULT_CAMERA)
    const frameTimes: number[] = []
    for (let index = 0; index < 10; index += 1) frameTimes.push(frame().total)
    multiScaling.push({
      surfaces: count,
      triangles: objects.reduce((sum, object) => sum + (object.kind === 'surface' ? object.indices.length / 3 : 0), 0),
      uploadMs: round(uploadMs),
      medianFrameMs: round(median(frameTimes), 3),
    })
  }
  perf.multiSurface = multiScaling

  const heapBefore = heap()
  for (let index = 0; index < 12; index += 1) {
    const built = scenarioById('trig').build({ resolution: 96 })
    renderer.setScene(built.spec)
    renderer.render()
  }
  const heapAfter = heap()
  perf.memory = {
    beforeBytes: heapBefore,
    afterBytes: heapAfter,
    growthBytes: heapBefore && heapAfter ? heapAfter - heapBefore : null,
    rebuilds: 12,
    note: 'usedJSHeapSize; coarse, and excludes GPU memory',
  }

  out.perf = perf

  // Leave a meaningful frame on screen for the screenshot.
  renderer.setScene(trig.spec)
  renderer.setCamera(DEFAULT_CAMERA)
  renderer.render()
  drawOverlay(renderer, trig.spec)
  laser = { kind: 'laser', points: [[200, 120], [230, 140], [250, 130]], bornAt: performance.now() }
  drawOverlay(renderer, trig.spec)

  out.notes = renderer.notes
  out.metrics = renderer.metrics
  finish()
}

function finish(): void {
  out.done = true
  probeElement.textContent = JSON.stringify(out, null, 2)
}

main().catch((error) => {
  out.fatal = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  out.stack = error instanceof Error ? String(error.stack).split('\n').slice(0, 8) : undefined
  finish()
})
