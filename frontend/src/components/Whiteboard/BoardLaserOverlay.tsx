import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { findLaserSurface, laserSurface, projectLaserPoint, surfaceLocation, surfacePoint, type LaserGestureBatch, type LaserLocation, type RemoteLaserTrail } from './laserCoordinates.ts'
import {
  LASER_TRAIL_COLOR,
  LASER_TRAIL_LIFETIME_MS,
  laserGestureTarget,
  laserTrailPath,
  type LaserTrailPoint,
} from './laserTrail'

/* Room for a full second of a 120 Hz pointer: native keeps the same span. */
const MAX_TRAIL_POINTS = 240
/* Bounded, rate-limited outbound batches (owner issue 21 / C-05). */
const MAX_BATCH_POINTS = 32
const FLUSH_INTERVAL_MS = 50

export type { LaserGestureBatch, RemoteLaserTrail } from './laserCoordinates.ts'

export const LaserCollaborationContext = createContext<{
  remoteTrails?: readonly RemoteLaserTrail[]
  onGesturePoints?: (gesture: LaserGestureBatch) => void
}>({})

/**
 * The one laser trail in the classroom.
 *
 * It is painted above the board and every plot, in one layer, for the host, a
 * writer and a laser-only participant alike. Excalidraw's own trail is hidden
 * by CSS (App.css): it lives below the graph cards, never receives a pointer
 * over one, and painting both doubled the line. The native trail it replaces is
 * the visual reference — same red, same taper, same one-second fade.
 *
 * M8.S3: local gestures are relayed as small scene-coordinate batches with an
 * explicit gesture id, and remote participants' batches are painted here with
 * the receiver's own scene→viewport transform, so zoom, pan, graph position,
 * resize and expanded-view differences all line up.
 */
export function BoardLaserOverlay({
  enabled,
  active,
  dialog = false,
  toScene,
  toViewport,
  onGesturePoints,
  remoteTrails: suppliedTrails,
}: {
  /** Laser permission and a canvas that can receive it. */
  enabled: boolean
  /** The laser tool is held (or this is a laser-only participant). */
  active: boolean
  /** The overlay covers an expanded graph rather than the board. */
  dialog?: boolean
  /** Client viewport point → board-scene coordinates. */
  toScene?: (clientX: number, clientY: number) => { x: number; y: number } | null
  /** Board-scene coordinates → overlay-local viewport pixels. */
  toViewport?: (sceneX: number, sceneY: number) => { x: number; y: number } | null
  /** Sends one bounded scene-coordinate laser batch. */
  onGesturePoints?: (gesture: LaserGestureBatch) => void
  /** Remote laser trails, independent of the hide-others highlight preference. */
  remoteTrails?: readonly RemoteLaserTrail[]
}) {
  const trail = useRef<SVGPathElement>(null)
  const [now, setNow] = useState(() => Date.now())
  const clipPrefix = useId()
  const collaboration = useContext(LaserCollaborationContext)
  const remoteTrails = suppliedTrails ?? collaboration.remoteTrails ?? []

  // Callbacks change identity on every parent render; keep them in refs so the
  // pointer listeners are not torn down mid-gesture.
  const toSceneRef = useRef(toScene)
  toSceneRef.current = toScene
  const toViewportRef = useRef(toViewport)
  toViewportRef.current = toViewport
  const onGestureRef = useRef(onGesturePoints ?? collaboration.onGesturePoints)
  onGestureRef.current = onGesturePoints ?? collaboration.onGesturePoints

  useEffect(() => {
    const line = trail.current
    const host = line?.ownerSVGElement?.parentElement
    if (!enabled || !line || !host) return

    const points: LaserTrailPoint[] = []
    let pointerId: number | null = null
    let frame = 0
    let gestureId: string | null = null
    let location: LaserLocation = { space: 'board' }
    let surface: Element | null = null
    let pending: [number, number][] = []
    let flushTimer = 0

    const flush = (ended: boolean) => {
      if (flushTimer) {
        window.clearTimeout(flushTimer)
        flushTimer = 0
      }
      if (!gestureId) return
      if (pending.length === 0 && !ended) return
      const batch: LaserGestureBatch = {
        ...location,
        gestureId,
        points: pending,
        ended,
      }
      pending = []
      onGestureRef.current?.(batch)
    }

    const queue = (clientX: number, clientY: number) => {
      if (!gestureId) return
      const scene = surface ? surfacePoint(surface, clientX, clientY) : toSceneRef.current?.(clientX, clientY)
      if (!scene || !Number.isFinite(scene.x) || !Number.isFinite(scene.y)) return
      pending.push([scene.x, scene.y])
      if (pending.length >= MAX_BATCH_POINTS) {
        flush(false)
        return
      }
      if (!flushTimer) {
        flushTimer = window.setTimeout(() => flush(false), FLUSH_INTERVAL_MS)
      }
    }

    const clearPaint = () => {
      points.length = 0
      line.removeAttribute('d')
    }
    // The trail is recomputed every frame so it fades and tapers while the
    // pointer rests, the way the native canvas drew it.
    const draw = () => {
      const current = Date.now()
      while (points.length > MAX_TRAIL_POINTS || (points[0] && points[0].at < current - LASER_TRAIL_LIFETIME_MS)) {
        points.shift()
      }
      line.setAttribute('d', points.length > 1 ? laserTrailPath(points, current) : '')
      frame = points.length > 0 ? window.requestAnimationFrame(draw) : 0
    }
    const paint = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect()
      // A fast pointer delivers several samples between animation frames; the
      // native trail takes all of them, which is what keeps it smooth instead of
      // cutting corners, and it costs nothing when the browser provides none.
      const coalesced = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : []
      const samples = coalesced.length > 0 ? coalesced : [event]
      for (const sample of samples) {
        points.push({ x: sample.clientX - rect.left, y: sample.clientY - rect.top, at: Date.now() })
        queue(sample.clientX, sample.clientY)
      }
      if (frame === 0) frame = window.requestAnimationFrame(draw)
    }
    const clear = () => {
      window.cancelAnimationFrame(frame)
      frame = 0
      pointerId = null
      if (gestureId) {
        flush(true)
        gestureId = null
      }
      if (flushTimer) {
        window.clearTimeout(flushTimer)
        flushTimer = 0
      }
      pending = []
      clearPaint()
    }

    const start = (event: PointerEvent) => {
      if (event.button !== 0 || pointerId !== null) return
      if (!active) return
      if (!laserGestureTarget(event.target as Element | null, host, { dialog })) return
      clear()
      surface = laserSurface(event.target as Element | null)
      location = surface ? surfaceLocation(surface) ?? { space: 'board' } : { space: 'board' }
      if (dialog && location.space === 'board') return
      pointerId = event.pointerId
      gestureId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/[^A-Za-z0-9_-]/g, '')
          : `g${Date.now().toString(36)}`
      paint(event)
    }
    const move = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return
      // A revoked permission or a tool change re-renders and re-runs this
      // effect; dropping the trail here covers a revocation that lands between
      // two frames of an in-flight gesture.
      if (!enabled || !active) {
        clear()
        return
      }
      paint(event)
    }
    const finish = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return
      pointerId = null
      if (gestureId) {
        flush(true)
        gestureId = null
      }
    }

    // Listen without capturing the pointer. Excalidraw still owns gestures and
    // its ordinary toolbar, cursor and permission-driven active tool.
    host.addEventListener('pointerdown', start, true)
    host.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('lostpointercapture', finish, true)
    window.addEventListener('blur', clear)
    return () => {
      host.removeEventListener('pointerdown', start, true)
      host.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('lostpointercapture', finish, true)
      window.removeEventListener('blur', clear)
      clear()
    }
  }, [enabled, active, dialog])

  // Animation clock for remote trails only; runs while something is fading.
  useEffect(() => {
    if (remoteTrails.length === 0) return
    let frame = 0
    const tick = () => {
      const current = Date.now()
      setNow(current)
      const live = remoteTrails.some((item) =>
        item.points.some((point) => current - point.at < LASER_TRAIL_LIFETIME_MS),
      )
      if (live) frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [remoteTrails])

  const host = trail.current?.ownerSVGElement?.parentElement
  const remotePaths = remoteTrails
    .map((item) => {
      if (!host || (dialog && item.space === 'board')) return null
      const surface = findLaserSurface(host, item, dialog)
      if (item.space !== 'board' && !surface) return null
      const convert = toViewportRef.current
      const viewportPoints: LaserTrailPoint[] = []
      const source = item.points.slice(-MAX_TRAIL_POINTS)
      for (const point of source) {
        if (now - point.at >= LASER_TRAIL_LIFETIME_MS) continue
        const mapped = surface ? projectLaserPoint(surface, point.x, point.y, host) : convert?.(point.x, point.y)
        if (!mapped) continue
        viewportPoints.push({ x: mapped.x, y: mapped.y, at: point.at })
      }
      const d = laserTrailPath(viewportPoints, now)
      const rect = surface?.getBoundingClientRect()
      const origin = host.getBoundingClientRect()
      return d ? { key: item.key, d, clip: rect ? { x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height } : null } : null
    })
    .filter((item) => item !== null)

  return (
    <svg className={`board-laser-overlay${dialog ? ' is-dialog' : ''}`} aria-hidden="true">
      <path ref={trail} data-laser-trail="true" fill={LASER_TRAIL_COLOR} />
      {remotePaths.map((item, index) => (
        <g key={item.key}>
          {item.clip && <defs><clipPath id={`${clipPrefix}-${index}`}><rect {...item.clip} /></clipPath></defs>}
          <path data-remote-laser={item.key} d={item.d} fill={LASER_TRAIL_COLOR}
            clipPath={item.clip ? `url(#${clipPrefix}-${index})` : undefined} />
        </g>
      ))}
    </svg>
  )
}
