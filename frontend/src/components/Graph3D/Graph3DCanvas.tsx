import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { ReactNode, PointerEvent as ReactPointerEvent } from 'react'
import { buildScene } from '../../graph3d/buildScene.ts'
import { DEFAULT_CAMERA, classifyView } from '../../graph3d/camera.ts'
import type { NamedView, Projection } from '../../graph3d/camera.ts'
import type { SliceCurve } from '../../graph3d/crossSection.ts'
import type { Projector } from '../../graph3d/annotations3d.ts'
import type { PickHit, SceneStats } from '../../graph3d/renderTypes.ts'
import type { ConstructionReadout } from '../../graph3d/constructionGeometry.ts'
import type { SceneCamera, SceneDefinition } from '../../graph3d/spec.ts'
import type { ThreeSceneRenderer } from '../../graph3d/threeScene.ts'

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
  pick: (clientX: number, clientY: number) => PickHit | null
  width: number
  height: number
}

interface Graph3DCanvasProps {
  renderAnnotations?: (viewport: AnnotationViewport) => ReactNode
  definition: SceneDefinition
  /** Use a lower geometry resolution while a parameter slider is moving. */
  interactive?: boolean
  camera: SceneCamera
  onCameraChange: (camera: SceneCamera) => void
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
  ref?: React.Ref<Graph3DControls>
}

const PICK_TRAVEL_PX = 4

export function Graph3DCanvas({
  definition,
  interactive = false,
  camera,
  onCameraChange,
  onPick,
  onStatus,
  onBuilt,
  onConstructionReadouts,
  emphasisSliceId,
  onSlices,
  renderAnnotations,
  ref,
}: Graph3DCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<ThreeSceneRenderer | null>(null)
  const [annotationViewport, setAnnotationViewport] = useState<AnnotationViewport>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [readout, setReadout] = useState<{ text: string; x: number; y: number; scene: ReturnType<typeof buildScene> } | null>(null)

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
        if (hasAnnotationOverlay) {
          renderer.onRender = () => {
            setAnnotationViewport({
              ...renderer.viewportSize(),
              pick: (x, y) => renderer.pick(x, y),
              project: (point) => renderer.projectViewport(point),
            })
          }
        }
        const rect = host.getBoundingClientRect()
        renderer.resize(rect.width || 480, rect.height || 360)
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
      rendererRef.current?.dispose()
      rendererRef.current = null
      canvas.remove()
    }
    // Mount once. Camera and scene changes are pushed by the effects below, which is
    // what keeps a drag from tearing down the WebGL context on every frame.
  }, [report, hasAnnotationOverlay])

  // --- scene: rebuild whenever the definition or a parameter changes ------
  const built = useMemo(
    () =>
      buildScene(definition, {
        resolutionScale: interactive ? 0.5 : 1,
        emphasisSliceId: emphasisSliceId ?? undefined,
      }),
    [definition, interactive, emphasisSliceId],
  )

  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    // `status` is in the dependency list so a scene that arrives before Three.js has
    // finished loading is still drawn: the renderer does not exist until it is ready.
    renderer.setScene(built.scene)
    renderer.setMarker(null)
    onBuilt?.(built.stats)
    onConstructionReadouts?.(built.constructionReadouts)
    onSlices?.(built.slices)
  }, [built, status, onBuilt, onSlices, onConstructionReadouts])

  // --- camera -------------------------------------------------------------
  useEffect(() => {
    rendererRef.current?.setCamera(camera)
  }, [camera, status])

  // --- resize -------------------------------------------------------------
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      const rect = host.getBoundingClientRect()
      rendererRef.current?.resize(rect.width, rect.height)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  // --- pointer interaction ------------------------------------------------
  const dragRef = useRef<{
    mode: 'orbit' | 'pan'
    startX: number
    startY: number
    travel: number
  } | null>(null)

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Never let a camera gesture reach Excalidraw.
    event.stopPropagation()
    const mode = event.shiftKey || event.button === 1 || event.button === 2 ? 'pan' : 'orbit'
    dragRef.current = { mode, startX: event.clientX, startY: event.clientY, travel: 0 }
    event.currentTarget.setPointerCapture(event.pointerId)
    setReadout(null)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    event.stopPropagation()
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    drag.travel += Math.abs(dx) + Math.abs(dy)
    drag.startX = event.clientX
    drag.startY = event.clientY

    const renderer = rendererRef.current
    if (!renderer) return
    if (drag.mode === 'pan') renderer.pan(dx, dy)
    else renderer.orbit(-dx * 0.01, -dy * 0.01)
    onCameraChange(renderer.getCamera())
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    event.stopPropagation()
    if (!drag || drag.travel > PICK_TRAVEL_PX) return

    const renderer = rendererRef.current
    if (!renderer) return
    const hit = renderer.pick(event.clientX, event.clientY)
    if (!hit) {
      // Empty background is not a point. The M8.1 contract is explicit about this.
      renderer.setMarker(null)
      setReadout(null)
      onPick(null)
      return
    }
    const { x, y } = hit.point
    const isField = hit.kind === 'surface' || hit.kind === 'plane'
    const height = isField ? built.heightAt(hit.objectId, x, y) : hit.point.z
    if (height === null) {
      renderer.setMarker(null)
      setReadout(null)
      onPick(null)
      return
    }
    const label = hit.kind === 'surface' ? 'Surface sample' : hit.kind === 'plane' ? 'Plane sample'
      : hit.kind === 'point' ? 'Point' : hit.objectId.startsWith('slice:') ? 'Cross-section' : 'Curve'
    renderer.setMarker(hit.point)
    const projected = renderer.project(hit.point)
    const rect = hostRef.current?.getBoundingClientRect()
    setReadout({
      text: `${label} ≈ (${formatCoordinate(x)}, ${formatCoordinate(y)}, ${formatCoordinate(height)})`,
      scene: built,
      x: projected.x - (rect?.left ?? 0),
      y: projected.y - (rect?.top ?? 0),
    })
    onPick(hit)
  }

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
      if (event.target instanceof Element && event.target.closest('.scene-annotation-layer.is-active')) return
      const renderer = rendererRef.current
      if (!renderer) return
      renderer.zoom(event.deltaY > 0 ? 1.12 : 1 / 1.12)
      onCameraChange(renderer.getCamera())
    }
    host.addEventListener('wheel', handle, { passive: false })
    return () => host.removeEventListener('wheel', handle)
  }, [onCameraChange])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const renderer = rendererRef.current
    if (!renderer) return
    const step = event.shiftKey ? 0.2 : 0.08
    switch (event.key) {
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
    onCameraChange(renderer.getCamera())
  }

  useImperativeHandle(
    ref,
    () => ({
      setNamedView: (view) => {
        const renderer = rendererRef.current
        if (!renderer) return
        renderer.setNamedView(view)
        onCameraChange(renderer.getCamera())
      },
      setProjection: (projection) => {
        const renderer = rendererRef.current
        if (!renderer) return
        renderer.setProjection(projection)
        onCameraChange(renderer.getCamera())
      },
      resetCamera: () => {
        const renderer = rendererRef.current
        if (!renderer) return
        renderer.resetCamera(DEFAULT_CAMERA)
        onCameraChange(renderer.getCamera())
      },
      zoomBy: (factor) => {
        const renderer = rendererRef.current
        if (!renderer) return
        renderer.zoom(factor)
        onCameraChange(renderer.getCamera())
      },
      fitToScene: () => {
        const renderer = rendererRef.current
        if (!renderer) return
        renderer.fitToScene()
        onCameraChange(renderer.getCamera())
      },
      capture: (scale) => rendererRef.current?.capture(scale) ?? null,
      camera: () => cameraRef.current,
    }),
    [onCameraChange],
  )

  const activeView = classifyView(camera)
  const projection = camera.projection

  return (
    <div
      className="graph3d-viewport"
      ref={hostRef}
      role="application"
      aria-label="3D graph. Arrow keys rotate, plus and minus zoom, 0 resets."
      tabIndex={0}
      data-graph3d-status={status}
      data-graph3d-view={activeView ?? 'free'}
      data-graph3d-projection={projection}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {status === 'ready' && annotationViewport && renderAnnotations?.(annotationViewport)}
      {status === 'loading' && <div className="graph3d-placeholder">Preparing 3D view…</div>}
      {status === 'error' && (
        <div className="graph3d-placeholder graph3d-error">
          3D view unavailable on this device.
        </div>
      )}
      {readout?.scene === built && (
        <div className="graph3d-readout" role="status" style={{ left: readout.x, top: readout.y }}>
          {readout.text}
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
