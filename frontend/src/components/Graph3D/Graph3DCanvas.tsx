import { blendCamera, motionAllowed } from '../../store/presentationMotion.ts'
import type { InspectionPoint } from '../../store/classInspection.ts'
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, PointerEvent as ReactPointerEvent } from 'react'
import { buildScene } from '../../graph3d/buildScene.ts'
import {
  DEFAULT_CAMERA,
  classifyView,
  clampCameraToRange,
  namedView,
  visibleWindow,
  wheelZoomFactor,
} from '../../graph3d/camera.ts'
import { orbitRadiansPerPixel } from '../../graph/wheel.ts'
import type { NamedView, Projection, ViewWindow } from '../../graph3d/camera.ts'
import type { BuiltScene } from '../../graph3d/buildScene.ts'
import type { SliceCurve } from '../../graph3d/crossSection.ts'
import { annotationViewKey, type Projector } from '../../graph3d/annotations3d.ts'
import type { PickHit, SceneStats } from '../../graph3d/renderTypes.ts'
import type { ConstructionReadout } from '../../graph3d/constructionGeometry.ts'
import type { SceneCamera, SceneDefinition } from '../../graph3d/spec.ts'
import { sceneContextSlots } from '../../graph3d/contextSlots.ts'
import type { ThreeSceneRenderer } from '../../graph3d/threeScene.ts'
import { scene3dPaletteFor } from '../../graph3d/plotPalette.ts'
import { useTheme } from '../../store/useTheme.ts'

const sameAnnotationCamera = (a: SceneCamera, b: SceneCamera) =>
  annotationViewKey(a, 1) === annotationViewKey(b, 1)

/**
 * The 3D viewport.
 *
 * Three.js is imported **dynamically**, so a lesson with no 3D card never downloads
 * it. That is the lazy-loading ADR-008 asked for, and it is the difference between a
 * 134 KB dependency on the classroom entry chunk and 134 KB on the first 3D card.
 *
 * Pointer policy, and the reason it is written out here rather than inferred:
 *
 * - **drag** orbits, **shift-drag** (or middle/right) pans, **wheel** zooms. The
 *   camera is per-client, so this works for a participant who cannot write.
 * - a **click** (under 4 px of travel) picks. Anything more is a camera move, so a
 *   small wobble while orbiting does not drop a marker.
 * - every handler calls `stopPropagation`, because the layer below is Excalidraw and
 *   a camera drag must never become a board selection or a drawn stroke.
 */

export interface Graph3DControls {
  setNamedView: (view: NamedView) => void
  setProjection: (projection: Projection) => void
  resetCamera: () => void
  /** Zoom by a multiplicative factor: below 1 moves closer. */
  zoomBy: (factor: number) => void
  /** Frame the scene's own range. */
  fitToScene: () => void
  capture: (scale: number) => { dataUrl: string; width: number; height: number } | null
  camera: () => SceneCamera
}

export interface AnnotationViewport extends Projector {
  camera?:SceneCamera
  pick: (clientX: number, clientY: number) => PickHit | null
  width: number
  height: number
}

interface Graph3DCanvasProps {
  /** Reserve rendering capacity for the equation editor and expanded cards. */
  priority?: boolean
  renderAnnotations?: (viewport: AnnotationViewport) => ReactNode
  definition: SceneDefinition
  /** Use a lower geometry resolution while a parameter slider is moving. */
  interactive?: boolean
  camera: SceneCamera
  allowAutoFit?: boolean
  canNavigate?: boolean
  classHover?: InspectionPoint|null
  onClassHover?: (point:InspectionPoint|null,pinned?:boolean)=>void
  classPinned?:boolean
  onCameraChange: (camera: SceneCamera, source?: 'auto-fit') => void
  onPresetPreview?:(camera:SceneCamera)=>void
  onPick: (hit: PickHit | null) => void
  /** `null` while Three.js is still loading, so the card can show a placeholder. */
  onStatus?: (status: 'loading' | 'ready' | 'error') => void
  /** What the last build produced, so the card can report an empty scene. */
  onBuilt?: (stats: SceneStats) => void
  onConstructionReadouts?: (readouts: readonly ConstructionReadout[]) => void
  /** The slice selected in the panel: drawn solid, the rest dimmed. */
  emphasisSliceId?: string | null
  /** The slice curves, for the 2D panel beside the viewport. */
  onSlices?: (slices: SliceCurve[]) => void
  /** Board zoom, so a CSS-scaled card keeps a crisp drawing buffer. */
  boardZoom?: number
  ref?: React.Ref<Graph3DControls>
}

const PICK_TRAVEL_PX = 4

interface PointReadout {
  text: string
  announcement?: string
}

function surfacePoint({ x, y, z }: { x: number; y: number; z: number }): PointReadout {
  const [a, b, c] = [x, y, z].map(formatCoordinate)
  return {
    text: `Point ≈ (${a}, ${b}, ${c})`,
    announcement: `Surface point, approximately x ${a}, y ${b}, z ${c}`,
  }
}

/**
 * The board scales a card with a CSS transform, which does not change its
 * layout size. Scale the drawing buffer with it so the 3D picture stays sharp;
 * the cap keeps a 200% card on a retina screen within a sensible buffer.
 */
function pixelRatioFor(boardZoom: number): number {
  return Math.min(3, (window.devicePixelRatio || 1) * (boardZoom > 0 ? boardZoom : 1))
}

/**
 * A stable identity for a definition, for the explore-mode resample cache.
 *
 * The spec is small plain JSON (the editor keeps it that way), and the key only has
 * to distinguish definitions within one canvas, so stringifying it is enough and
 * needs no per-object bookkeeping.
 */
function definitionVersion(definition: SceneDefinition): string {
  return JSON.stringify(definition)
}

export function Graph3DCanvas(props: Graph3DCanvasProps) {
  const slotRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [leased, setLeased] = useState(false)
  const priority = Boolean(props.priority)
  useEffect(() => {
    const node = slotRef.current
    if (!node) return
    if (priority || typeof IntersectionObserver === 'undefined') { setVisible(true); return }
    let hiding: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(([entry]) => {
      clearTimeout(hiding)
      if (entry.isIntersecting) setVisible(true)
      else hiding = setTimeout(() => setVisible(false), 400)
    })
    observer.observe(node)
    return () => { clearTimeout(hiding); observer.disconnect() }
  }, [priority])
  useEffect(() => {
    if (!visible) { setLeased(false); return }
    return sceneContextSlots.request(priority, () => setLeased(true))
  }, [priority, visible])
  return <div ref={slotRef} className="graph3d-render-slot">
    {visible && leased
      ? <Graph3DViewport {...props} />
      : <div className="graph3d-viewport" data-graph3d-status={visible ? 'queued' : 'offscreen'}>
          {visible ? <div className="graph3d-placeholder">3D view paused while other graphs are visible. Pan the board or expand this graph to render it.</div> : null}
        </div>}
  </div>
}

function Graph3DViewport({
  definition,
  interactive = false,
  allowAutoFit = true,
  canNavigate = true,
  classHover,onClassHover,classPinned,onPresetPreview,
  camera,
  onCameraChange,
  onPick,
  onStatus,
  onBuilt,
  onConstructionReadouts,
  emphasisSliceId,
  onSlices,
  renderAnnotations,
  boardZoom = 1,
  ref,
}: Graph3DCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<ThreeSceneRenderer | null>(null)
  const { theme } = useTheme()
  const themeRef = useRef(theme)
  useEffect(() => { themeRef.current = theme }, [theme])
  const zoomRef = useRef(boardZoom)
  useEffect(() => { zoomRef.current = boardZoom }, [boardZoom])
  const [annotationViewport, setAnnotationViewport] = useState<AnnotationViewport>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [rendererEpoch, setRendererEpoch] = useState(0)
  const recoveryUsed = useRef(false)
  const [readout, setReadout] = useState<PointReadout & {
    x: number
    y: number
    scene: ReturnType<typeof buildScene>
    /** A pinned inspection is a live region; a hover readout must not be. */
    pinned: boolean
  } | null>(null)
  const [keyboardCursor, setKeyboardCursor] = useState<{ x: number; y: number } | null>(null)
  const hoverPoint = useRef<{ x: number; y: number } | null>(null)
  const hoverTimer = useRef<number | null>(null)
  const hoverSender=useRef(onClassHover)
  useEffect(()=>{if(!onClassHover)hoverSender.current?.(null);hoverSender.current=onClassHover},[onClassHover])
  const clearHover = ()=>{
    hoverPoint.current=null
    if(hoverTimer.current!==null)window.clearTimeout(hoverTimer.current)
    hoverTimer.current=null
    hoverSender.current?.(null)
    setReadout(current=>current?.pinned?current:null)
  }
  useEffect(()=>()=>{if(hoverTimer.current!==null)window.clearTimeout(hoverTimer.current);hoverSender.current?.(null)},[definition])

  // The camera is owned by the card. A ref mirrors it so the imperative handle can
  // answer `camera()` without re-creating itself on every orbit frame. Written in an
  // effect rather than during render: a ref mutated in render is not a value React
  // can see, and the lint rule that catches it is right.
  const cameraRef = useRef(camera)
  useEffect(() => {
    cameraRef.current = camera
  }, [camera])

  const report = useCallback(
    (next: 'loading' | 'ready' | 'error') => {
      setStatus(next)
      onStatus?.(next)
    },
    [onStatus],
  )

  const hasAnnotationOverlay = Boolean(renderAnnotations)
  // --- mount: create the renderer once, lazily ---------------------------
  useEffect(() => {
    let cancelled = false
    let restoreWatchdog: ReturnType<typeof setTimeout> | undefined
    const host = hostRef.current
    if (!host) return undefined

    const canvas = document.createElement('canvas')
    canvas.className = 'graph3d-canvas'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    canvas.style.touchAction = 'none'
    host.appendChild(canvas)

    report('loading')
    void (async () => {
      try {
        const module = await import('../../graph3d/threeScene.ts')
        if (cancelled) return
        const renderer = new module.ThreeSceneRenderer(canvas)
        rendererRef.current = renderer
        renderer.onContextState = state => {
          clearTimeout(restoreWatchdog)
          if (cancelled) return
          if (state === 'restored') {
            recoveryUsed.current = false
            report('ready')
            return
          }
          report('loading')
          restoreWatchdog = setTimeout(() => {
            if (cancelled) return
            if (recoveryUsed.current) report('error')
            else {
              recoveryUsed.current = true
              setRendererEpoch(value => value + 1)
            }
          }, 2500)
        }
        renderer.setPalette(scene3dPaletteFor(themeRef.current))
        if (hasAnnotationOverlay) {
          renderer.onRender = () => {
            setAnnotationViewport({
              ...renderer.viewportSize(),camera:renderer.getCamera(),
              pick: (x, y) => renderer.pick(x, y),
              project: (point) => renderer.projectViewport(point),
            })
          }
        }
        const rect = host.getBoundingClientRect()
        aspectRef.current = rect.width / Math.max(1, rect.height)
        renderer.resize(rect.width || 480, rect.height || 360, pixelRatioFor(zoomRef.current))
        // The camera effect below runs immediately after this one and applies the
        // real state, so nothing is lost by not reading it here.
        renderer.requestRender()
        report('ready')
      } catch {
        if (!cancelled) report('error')
      }
    })()

    return () => {
      cancelled = true
      clearTimeout(restoreWatchdog)
      rendererRef.current?.dispose()
      rendererRef.current = null
      canvas.remove()
    }
    // Mount once. Camera and scene changes are pushed by the effects below, which is
    // what keeps a drag from tearing down the WebGL context on every frame.
  }, [report, hasAnnotationOverlay, rendererEpoch])

  // Theme changes repaint the WebGL furniture (B-16) without rebuilding the context.
  useEffect(() => {
    rendererRef.current?.setPalette(scene3dPaletteFor(theme))
  }, [theme])

  // --- scene: rebuild whenever the definition or a parameter changes ------
  // In `explore` range mode the sampling window trails the camera: the camera moves
  // at interaction rate, the resample lands after a short debounce, and an interim
  // half-resolution build keeps the move from stalling. A small bounded cache makes
  // panning back over ground already seen free instead of a resample.
  const exploreActive = definition.rangeMode === 'explore'
  const aspectRef = useRef(1)
  const [exploreWindow, setExploreWindow] = useState<ViewWindow | undefined>(undefined)
  const [exploreSharp, setExploreSharp] = useState(false)
  const cacheRef = useRef<Map<string, BuiltScene>>(new Map())
  const autoFittedRef = useRef<string | null>(null)
  const windowSignature = (window: ViewWindow) =>
    `${window.x.min.toFixed(4)},${window.x.max.toFixed(4)},${window.y.min.toFixed(4)},${window.y.max.toFixed(4)}`
  const cacheKey = exploreActive && exploreWindow
    ? `${definitionVersion(definition)}|${windowSignature(exploreWindow)}|${interactive ? 'i' : 'r'}|${exploreSharp ? '1' : '0'}|${emphasisSliceId ?? ''}`
    : null
  const built = useMemo(() => {
    if (cacheKey) {
      const hit = cacheRef.current.get(cacheKey)
      if (hit) return hit
      const scene = buildScene(definition, {
        resolutionScale: (interactive ? 0.5 : 1) * (exploreSharp ? 1 : 0.5),
        emphasisSliceId: emphasisSliceId ?? undefined,
        window: exploreWindow,
      })
      cacheRef.current.set(cacheKey, scene)
      if (cacheRef.current.size > 8) {
        cacheRef.current.delete(cacheRef.current.keys().next().value as string)
      }
      return scene
    }
    return buildScene(definition, {
      resolutionScale: interactive ? 0.5 : 1,
      emphasisSliceId: emphasisSliceId ?? undefined,
    })
    // In explore mode `cacheKey` folds every input this branch reads. Outside it the
    // key is null, so the definition (a slice added in the editor, a parameter move)
    // must be a dependency in its own right or the scene never rebuilds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, definition, interactive, emphasisSliceId])

  // Explore mode: follow the camera with a debounce. The half-resolution build
  // lands 140 ms after the camera stops moving; the full-resolution pass another
  // 500 ms later. Clearing the timers on every camera change is what cancels stale
  // work — a drag never queues a resample per frame.
  const exploreWindowRef = useRef<ViewWindow | undefined>(undefined)
  const sharpTimer = useRef<number | null>(null)
  useEffect(() => {
    if (!exploreActive) {
      exploreWindowRef.current = undefined
      setExploreWindow(undefined)
      setExploreSharp(false)
      return undefined
    }
    const timer = window.setTimeout(() => {
      const next = visibleWindow(cameraRef.current, aspectRef.current)
      const previous = exploreWindowRef.current
      if (previous && windowSignature(previous) === windowSignature(next)) return
      exploreWindowRef.current = next
      setExploreSharp(false)
      setExploreWindow(next)
      if (sharpTimer.current !== null) window.clearTimeout(sharpTimer.current)
      sharpTimer.current = window.setTimeout(() => setExploreSharp(true), 500)
    }, 140)
    return () => window.clearTimeout(timer)
  }, [camera, exploreActive])
  useEffect(
    () => () => {
      if (sharpTimer.current !== null) window.clearTimeout(sharpTimer.current)
    },
    [],
  )

  /**
   * The single exit for a camera change.
   *
   * `fixed` mode holds the view inside the declared box. Every path — drag, wheel,
   * pinch, keys, buttons, reset — goes through here, so that guarantee cannot be
   * forgotten in one of them.
   */
  const commitCamera = useCallback((renderer: ThreeSceneRenderer) => {
    const current = renderer.getCamera()
    const next = definition.rangeMode === 'fixed'
      ? clampCameraToRange(current, built.scene.range, aspectRef.current)
      : current
    if (next !== current) renderer.setCamera(next)
    onCameraChange(next)
  }, [definition.rangeMode, built.scene.range, onCameraChange])

  // Callbacks are read through a ref so a parent that re-creates them on each render
  // cannot re-run the scene effect — that loop would reset the scene and the marker
  // on every render and stall the card under it.
  const sceneCallbacks = useRef({ onBuilt, onSlices, onConstructionReadouts, onCameraChange })
  useEffect(() => {
    sceneCallbacks.current = { onBuilt, onSlices, onConstructionReadouts, onCameraChange }
  })

  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    // `status` is in the dependency list so a scene that arrives before Three.js has
    // finished loading is still drawn: the renderer does not exist until it is ready.
    renderer.setScene(built.scene)
    renderer.setMarker(null)
    const callbacks = sceneCallbacks.current
    callbacks.onBuilt?.(built.stats)
    callbacks.onConstructionReadouts?.(built.constructionReadouts)
    callbacks.onSlices?.(built.slices)
    // `auto` opens fitted to what is defined, once per definition — a later rebuild
    // (a parameter moving, an explore resample) must not yank the camera back.
    if (allowAutoFit && definition.rangeMode === 'auto') {
      const version = definitionVersion(definition)
      if (autoFittedRef.current !== version) {
        autoFittedRef.current = version
        renderer.fitToScene()
        const fitted=renderer.getCamera()
        callbacks.onCameraChange(fitted, 'auto-fit')
      }
    }
  }, [built, status, definition, rendererEpoch, allowAutoFit])

  // Bounded local preset transition. The requested pose is distinct from
  // its animated presentation: a subsequent projection toggle changes the
  // projection of that pose, rather than losing the chosen axis mid-flight.
  const presetFrame = useRef<number | null>(null)
  const presetTarget = useRef<SceneCamera | null>(null)
  // The last animation tick commits before the renderer's next paint. Keep the
  // local preset interruptible until its final annotation frame has committed.
  const presetAwaitingPaint = useRef<SceneCamera | null>(null)
  const cancelPreset = useCallback(() => {
    if (presetFrame.current !== null) {
      cancelAnimationFrame(presetFrame.current)
      presetFrame.current = null
    }
    presetTarget.current = null
    presetAwaitingPaint.current = null
  }, [])
  const interruptPreset = (annotationGesture = false) => {
    const animating = presetFrame.current !== null
    const awaitingPaint = presetAwaitingPaint.current
    if (!animating && !awaitingPaint) return
    cancelPreset()
    const renderer = rendererRef.current
    if (!renderer) return
    if (annotationGesture && annotationViewport?.camera) {
      // A tick can set the Three camera ahead of the React annotation layer's
      // last painted view. Committing that unseen pose from capture phase
      // changes the child's view key after pointerdown, cancelling its valid
      // stroke. Freeze the frame the annotation gesture actually starts on.
      // This changes only local preset arbitration; a subsequent real camera,
      // tool, or permission change still cancels the stroke in the layer.
      renderer.setCamera(annotationViewport.camera)
      setAnnotationViewport({ ...annotationViewport })
    } else if (!animating) {
      // The final target was already committed; ordinary navigation can start
      // there even when the overlay has not painted yet.
      return
    }
    commitCamera(renderer)
  }
  useLayoutEffect(() => {
    if (presetAwaitingPaint.current && annotationViewport?.camera &&
      sameAnnotationCamera(presetAwaitingPaint.current, annotationViewport.camera)) {
      presetAwaitingPaint.current = null
    }
  }, [annotationViewport])
  useEffect(()=>()=>cancelPreset(),[cancelPreset])
  useEffect(() => {
    const pending = presetAwaitingPaint.current
    cancelPreset()
    // The prop echo of our own final pose isn't a new navigation command.
    // An unrelated camera/status change, however, retires the pending preset.
    if (status === 'ready' && pending && sameAnnotationCamera(pending, camera)) {
      presetAwaitingPaint.current = pending
    }
    rendererRef.current?.setCamera(camera)
  }, [camera, status, rendererEpoch,cancelPreset])

  // --- resize -------------------------------------------------------------
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      const rect = host.getBoundingClientRect()
      aspectRef.current = rect.width / Math.max(1, rect.height)
      rendererRef.current?.resize(rect.width, rect.height, pixelRatioFor(zoomRef.current))
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  // A transform-only zoom fires no ResizeObserver, so rebuild the buffer here.
  useEffect(() => {
    const host = hostRef.current
    const renderer = rendererRef.current
    if (!host || !renderer) return
    const rect = host.getBoundingClientRect()
    renderer.resize(rect.width, rect.height, pixelRatioFor(boardZoom))
    renderer.requestRender()
  }, [boardZoom])

  // --- pointer interaction ------------------------------------------------
  const dragRef = useRef<{
    mode: 'orbit' | 'pan'
    startX: number
    startY: number
    travel: number
    /** Card size at grab time: the orbit rate is a fraction of it. */
    width: number
    height: number
  } | null>(null)

  /**
   * Two-pointer pinch zoom (and two-finger pan).
   *
   * A one-finger drag orbits, so the gesture only becomes a pinch when a second
   * pointer joins. The pinch drives the same `zoom` method as the wheel and the
   * buttons, and the midpoint drift pans, which is how a trackpad-style two-finger
   * move reads on a touchscreen.
   */
  const pinchRef = useRef<{
    pointers: Map<number, { x: number; y: number }>
    startDistance: number
    startMidpoint: { x: number; y: number }
  } | null>(null)

  const pinchPointers = useRef(new Map<number, { x: number; y: number }>())

  useEffect(()=>{
    if(canNavigate)return
    pinchRef.current=null;pinchPointers.current.clear();dragRef.current=null
  },[canNavigate])
  const beginPinchIfTwo = () => {
    const pointers = pinchPointers.current
    if (pointers.size < 2) return
    const [first, second] = [...pointers.values()]
    pinchRef.current = {
      pointers,
      startDistance: Math.hypot(second.x - first.x, second.y - first.y) || 1,
      startMidpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    }
    // The one-finger orbit gesture must not also run underneath the pinch.
    dragRef.current = null
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    clearHover()
    // Never let a camera gesture reach Excalidraw.
    event.stopPropagation()
    if (canNavigate) pinchPointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if(canNavigate)beginPinchIfTwo()
    if (pinchRef.current) return
    const mode = event.shiftKey || event.button === 1 || event.button === 2 ? 'pan' : 'orbit'
    const rect = event.currentTarget.getBoundingClientRect()
    dragRef.current = {
      mode,
      startX: event.clientX,
      startY: event.clientY,
      travel: 0,
      width: rect.width,
      height: rect.height,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setReadout(null)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pinch = pinchRef.current
    if (pinch) {
      event.stopPropagation()
      if (pinch.pointers.has(event.pointerId)) {
        pinch.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      }
      const [first, second] = [...pinch.pointers.values()]
      if (!first || !second) return
      const renderer = rendererRef.current
      if (!renderer) return
      const distance = Math.hypot(second.x - first.x, second.y - first.y) || 1
      // ratio > 1 means the fingers spread: that zooms *in*, so the factor is
      // inverted the same way the wheel's deltaY is.
      renderer.zoom(pinch.startDistance / distance)
      const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
      renderer.pan(mid.x - pinch.startMidpoint.x, mid.y - pinch.startMidpoint.y)
      pinch.startDistance = distance
      pinch.startMidpoint = mid
      commitCamera(renderer)
      return
    }
    const drag = dragRef.current
    if (!drag) {
      // Resting pointer: inspect what is underneath, throttled. `stopPropagation`
      // is deliberately skipped here — a hover is not a camera gesture and must
      // not swallow the board's pointermove.
      hoverPoint.current = { x: event.clientX, y: event.clientY }
      if (hoverTimer.current === null) {
        hoverTimer.current = window.setTimeout(flushHover, 60)
      }
      return
    }
    event.stopPropagation()
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    drag.travel += Math.abs(dx) + Math.abs(dy)
    drag.startX = event.clientX
    drag.startY = event.clientY

    const renderer = rendererRef.current
    if (!renderer) return
    if (!canNavigate) return
    if (drag.mode === 'pan') renderer.pan(dx, dy)
    else {
      // A drag across the card turns the camera by the same angle whatever the
      // card's size or the board's zoom, so orbit feel is stable from a small
      // inset to an expanded view.
      const rateX = orbitRadiansPerPixel(drag.width)
      const rateY = orbitRadiansPerPixel(drag.height)
      renderer.orbit(-dx * rateX, -dy * rateY)
    }
    commitCamera(renderer)
  }

  /** The readout text for a hit, or null when the hit has no defined height. */
  const describeHit = (hit: PickHit): PointReadout & { point: { x: number; y: number; z: number } } | null => {
    const { x, y } = hit.point
    const isField = hit.kind === 'surface' || hit.kind === 'plane'
    const height = isField ? built.heightAt(hit.objectId, x, y) : hit.point.z
    if (height === null) return null
    const point = { x, y, z: height }
    if (hit.kind === 'surface' || hit.kind === 'implicit-surface') return { ...surfacePoint(point), point }
    const label = hit.kind === 'plane' ? 'Plane sample' : hit.kind === 'point' ? 'Point'
      : hit.objectId.startsWith('slice:') ? 'Cross-section' : 'Curve'
    return {
      text: `${label} ≈ (${formatCoordinate(x)}, ${formatCoordinate(y)}, ${formatCoordinate(height)})`,
      point,
    }
  }

  const showReadout = (
    renderer: ThreeSceneRenderer,
    copy: PointReadout,
    point: { x: number; y: number; z: number },
    pinned: boolean,
  ) => {
    const projected = renderer.project(point)
    const rect = hostRef.current?.getBoundingClientRect()
    setReadout(previous=>!pinned&&previous?.pinned?previous:{
      text: copy.text,
      announcement: copy.announcement,
      scene: built,
      pinned,
      x: projected.x - (rect?.left ?? 0),
      y: projected.y - (rect?.top ?? 0),
    })
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pinchPointers.current.delete(event.pointerId)
    if (pinchRef.current) {
      // End the pinch only when fewer than two fingers remain, so a wobble that
      // momentarily lifts one finger does not fire the tap-pick underneath.
      if (pinchPointers.current.size < 2) pinchRef.current = null
      event.stopPropagation()
      return
    }
    const drag = dragRef.current
    dragRef.current = null
    event.stopPropagation()
    if (!drag || drag.travel > PICK_TRAVEL_PX) return

    const renderer = rendererRef.current
    if (!renderer) return
    const hit = renderer.pick(event.clientX, event.clientY)
    const described = hit ? describeHit(hit) : null
    if (!hit || !described) {
      // Empty background is not a point. The M8.1 contract is explicit about this.
      renderer.setMarker(null)
      setReadout(null)
      hoverSender.current?.(null,true)
      onPick(null)
      return
    }
    renderer.setMarker(hit.point)
    hoverSender.current?.({kind:'scene',objectId:hit.objectId,...described.point},true)
    showReadout(renderer, described, described.point, true)
    onPick(hit)
  }

  /**
   * Hover inspection (M8.U2): a throttled pick under a resting pointer.
   *
   * Throttled rather than per-move because a raycast against a 120×120 sampled
   * surface is not a per-frame operation, and because an announcement per pointer
   * sample would flood a screen reader. Never during an orbit or a pinch: the
   * camera is moving, so the pointer is not asking a question.
   */
  const flushHover = useCallback(() => {
    hoverTimer.current = null
    if (dragRef.current || pinchRef.current) return
    const renderer = rendererRef.current
    const at = hoverPoint.current
    if (!renderer || !at) return
    const hit = renderer.pick(at.x, at.y)
    const described = hit ? describeHit(hit) : null
    if (!hit || !described) {
      hoverSender.current?.(null)
      setReadout((current) => (current?.pinned ? current : null))
      return
    }
    hoverSender.current?.({kind:'scene',objectId:hit.objectId,...described.point})
    showReadout(renderer, described, described.point, false)
    // describeHit/showReadout read the current scene; the pointer handler is
    // re-created when the scene changes, so this closure is never stale by more
    // than one debounce interval.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, definition])

  // The keyboard cursor's readout follows the scene: a parameter change or an
  // explore resample can move the height under it, and a stale number would be a
  // wrong number.
  useEffect(() => {
    if (!keyboardCursor) return
    const renderer = rendererRef.current
    if (!renderer) return
    const surface = definition.objects.find((object) => object.kind === 'surface')
    const height = surface ? built.heightAt(surface.id, keyboardCursor.x, keyboardCursor.y) : null
    const point = { x: keyboardCursor.x, y: keyboardCursor.y, z: height ?? 0 }
    const copy = height === null
      ? { text: `No defined height at (${formatCoordinate(point.x)}, ${formatCoordinate(point.y)})` }
      : surfacePoint(point)
    renderer.setMarker(height === null ? null : point)
    if(height!==null&&surface)hoverSender.current?.({kind:'scene',objectId:surface.id,...point},true)
    else hoverSender.current?.(null,true)
    showReadout(renderer, copy, point, true)
    // `showReadout` closes over `built`, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboardCursor, built, definition])

  /**
   * Zoom on wheel, attached natively with `passive: false`.
   *
   * React attaches wheel listeners passively at the root, so `preventDefault` from a
   * synthetic handler is ignored and the page scrolls while the camera zooms. A
   * native listener is the only way to own the gesture.
   */
  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const handle = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (!canNavigate || event.target instanceof Element && event.target.closest('.scene-annotation-layer.is-active')) return
      const renderer = rendererRef.current
      if (!renderer) return
      renderer.zoom(wheelZoomFactor(event.deltaY, event.deltaMode, window.innerHeight))
      commitCamera(renderer)
    }
    host.addEventListener('wheel', handle, { passive: false })
    return () => host.removeEventListener('wheel', handle)
  }, [commitCamera, canNavigate])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const renderer = rendererRef.current
    if (!renderer) return
    const step = event.shiftKey ? 0.2 : 0.08
    // Keyboard inspection (M8.U2). `i` puts a cursor at the camera target and the
    // arrow keys then move it instead of the camera, so a keyboard user reaches the
    // same coordinates a pointer hover does. Escape leaves it before it clears a pin.
    if (event.key === 'i' || event.key === 'I') {
      event.preventDefault()
      event.stopPropagation()
      const camera = cameraRef.current
      setKeyboardCursor((current) =>
        current ? null : { x: camera.target[0], y: camera.target[1] },
      )
      return
    }
    if (keyboardCursor) {
      const reach = Math.max(0.5, (definition.range.x.max - definition.range.x.min) / 20)
      const move = event.shiftKey ? reach * 5 : reach
      const deltas: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setKeyboardCursor(null)
        renderer.setMarker(null)
        setReadout(null)
        hoverSender.current?.(null,true)
        return
      }
      const delta = deltas[event.key]
      if (delta) {
        event.preventDefault()
        event.stopPropagation()
        setKeyboardCursor((current) =>
          current ? { x: current.x + delta[0] * move, y: current.y + delta[1] * move } : current,
        )
        return
      }
    }
    if (!canNavigate && event.key !== 'Escape') return
    switch (event.key) {
      case 'Escape':
        // A pinned inspection leaves with Escape before anything else does.
        renderer.setMarker(null)
        setReadout(null)
        hoverSender.current?.(null,true)
        onPick(null)
        return
      case 'ArrowLeft':
        renderer.orbit(-step, 0)
        break
      case 'ArrowRight':
        renderer.orbit(step, 0)
        break
      case 'ArrowUp':
        renderer.orbit(0, -step)
        break
      case 'ArrowDown':
        renderer.orbit(0, step)
        break
      case '+':
      case '=':
        renderer.zoom(1 / 1.15)
        break
      case '-':
        renderer.zoom(1.15)
        break
      case '0':
        renderer.resetCamera()
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
    commitCamera(renderer)
  }

  useImperativeHandle(
    ref,
    () => ({
      setNamedView: (view) => {
        const renderer = rendererRef.current
        if (!renderer) return
        if(!canNavigate)return
        cancelPreset()
        const from=renderer.getCamera()
        const candidate=namedView(view,from)
        const target=definition.rangeMode==='fixed'?clampCameraToRange(candidate,built.scene.range,aspectRef.current):candidate
        if (!motionAllowed()) {
          renderer.setCamera(target)
          commitCamera(renderer)
          presetAwaitingPaint.current = renderer.getCamera()
          return
        }
        presetTarget.current = target
        onPresetPreview?.(target)
        const start=performance.now()
        const tick=(now:number)=>{
          if(renderer!==rendererRef.current){cancelPreset();return}
          const t=motionAllowed()?Math.min(1,(now-start)/220):1
          const frame = t === 1 ? target : blendCamera(from, target, t*t*(3-2*t))
          // Every displayed frame in fixed-range mode must also be a valid
          // resting camera, since a gesture may interrupt at any frame.
          renderer.setCamera(definition.rangeMode === 'fixed'
            ? clampCameraToRange(frame, built.scene.range, aspectRef.current) : frame)
          if(t<1)presetFrame.current=requestAnimationFrame(tick)
          else {
            presetFrame.current = null
            presetTarget.current = null
            commitCamera(renderer)
            presetAwaitingPaint.current = renderer.getCamera()
          }
        }
        presetFrame.current=requestAnimationFrame(tick)
      },
      setProjection: (projection) => {
        const renderer = rendererRef.current
        if (!renderer) return
        if(!canNavigate)return
        const target = presetTarget.current
        cancelPreset()
        // Projection is a discrete setting, not a free-camera gesture.
        // Keep the last explicit named view even if not all its frames have
        // painted. Manual orbit, pan, wheel and keyboard still interrupt the
        // transition at the current pose through interruptPreset.
        if (target) renderer.setCamera({ ...target, projection })
        else renderer.setProjection(projection)
        commitCamera(renderer)
      },
      resetCamera: () => {
        const renderer = rendererRef.current
        if (!renderer) return
        if(!canNavigate)return
        cancelPreset()
        renderer.resetCamera(DEFAULT_CAMERA)
        commitCamera(renderer)
      },
      zoomBy: (factor) => {
        const renderer = rendererRef.current
        if (!renderer) return
        if(!canNavigate)return
        cancelPreset()
        renderer.zoom(factor)
        commitCamera(renderer)
      },
      fitToScene: () => {
        const renderer = rendererRef.current
        if (!renderer) return
        if(!canNavigate)return
        cancelPreset()
        renderer.fitToScene()
        commitCamera(renderer)
      },
      capture: (scale) => rendererRef.current?.capture(scale) ?? null,
      camera: () => cameraRef.current,
    }),
    [commitCamera, canNavigate,cancelPreset,definition.rangeMode,built.scene.range,onPresetPreview],
  )

  const activeView = classifyView(camera)
  const projection = camera.projection
  const classProjection=classHover?.kind==='scene'&&annotationViewport
    ? annotationViewport.project(classHover) : null
  return (
    <div
      className="graph3d-viewport"
      ref={hostRef}
      role="application"
      aria-label={canNavigate ? "3D graph. Arrow keys rotate, plus and minus zoom, 0 resets, i inspects coordinates." : "3D graph. Following class. Press i to inspect coordinates, or choose Explore privately to change view."}
      tabIndex={0}
      data-graph3d-status={status}
      data-graph3d-view={activeView ?? 'free'}
      data-graph3d-projection={projection}
      onPointerDownCapture={(event) => interruptPreset(event.button === 0 &&
        event.target instanceof Element && Boolean(event.target.closest('.scene-annotation-layer.is-active')))}
      onWheelCapture={() => interruptPreset()}
      onKeyDownCapture={(event) => interruptPreset(event.target instanceof Element &&
        Boolean(event.target.closest('.scene-annotation-layer.is-active')))}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={clearHover}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {status === 'ready' && annotationViewport && renderAnnotations?.(annotationViewport)}
      {status === 'ready' && built.implicitNotices.length > 0 && (
        <div className="graph3d-implicit-notice" role="status">{built.implicitNotices.join(' ')}</div>
      )}
      {status === 'loading' && <div className="graph3d-placeholder">Preparing 3D view…</div>}
      {status === 'error' && (
        <div className="graph3d-placeholder graph3d-error">
          <span>3D view unavailable on this device.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            recoveryUsed.current = false
            setRendererEpoch(value => value + 1)
          }}>Retry 3D view</button>
        </div>
      )}
      {classProjection?.visible && classHover?.kind==='scene' ? <>
        <span className={classPinned?"graph-class-point is-pinned":"graph-class-point"} style={{left:classProjection.x,top:classProjection.y}} aria-hidden="true" />
        <div data-class-inspection="scene" data-pinned={classPinned===true||undefined}
        className="graph3d-readout is-hover" aria-hidden="true"
        style={{left:classProjection.x,top:classProjection.y,pointerEvents:'none', ...(annotationViewport && classProjection.x>annotationViewport.width*.6?{transform:'translate(calc(-100% - 10px), -50%)'}:{})}}>
        Host · ({formatCoordinate(classHover.x)}, {formatCoordinate(classHover.y)}, {formatCoordinate(classHover.z)})
      </div></>:null}
      {readout?.scene === built && (
        <div
          className={`graph3d-readout${readout.pinned ? '' : ' is-hover'}`}
          role={readout.pinned ? 'status' : undefined}
          aria-hidden={readout.pinned ? undefined : true}
          style={{
            left: readout.x,
            top: readout.y,
            // Flip to the other side of the cursor near the right edge, so the
            // readout never runs under the card's frame or the inspector.
            ...(annotationViewport && readout.x > annotationViewport.width * 0.6
              ? { transform: 'translate(calc(-100% - 10px), -50%)' }
              : {}),
          }}
        >
          <span className="graph3d-readout-text" aria-hidden={readout.announcement ? true : undefined}>{readout.text}</span>
          {readout.pinned && readout.announcement && <span className="visually-hidden">{readout.announcement}</span>}
        </div>
      )}
    </div>
  )
}

/** Three decimals is a coordinate a teacher can read; more is noise. */
function formatCoordinate(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) >= 1e6 || (value !== 0 && Math.abs(value) < 0.001)) return value.toExponential(3)
  const rounded = Number(value.toFixed(3))
  return String(rounded)
}
