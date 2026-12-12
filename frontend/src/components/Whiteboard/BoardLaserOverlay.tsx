import { useEffect, useRef } from 'react'
import {
  LASER_TRAIL_COLOR,
  LASER_TRAIL_LIFETIME_MS,
  laserGestureTarget,
  laserTrailPath,
  type LaserTrailPoint,
} from './laserTrail'

/* Room for a full second of a 120 Hz pointer: native keeps the same span. */
const MAX_TRAIL_POINTS = 240

/**
 * The one laser trail in the classroom.
 *
 * It is painted above the board and every plot, in one layer, for the host, a
 * writer and a laser-only participant alike. Excalidraw's own trail is hidden
 * by CSS (App.css): it lives below the graph cards, never receives a pointer
 * over one, and painting both doubled the line. The native trail it replaces is
 * the visual reference — same red, same taper, same one-second fade.
 */
export function BoardLaserOverlay({
  enabled,
  active,
  dialog = false,
}: {
  /** Laser permission and a canvas that can receive it. */
  enabled: boolean
  /** The laser tool is held (or this is a laser-only participant). */
  active: boolean
  /** The overlay covers an expanded graph rather than the board. */
  dialog?: boolean
}) {
  const trail = useRef<SVGPathElement>(null)

  useEffect(() => {
    const line = trail.current
    const host = line?.ownerSVGElement?.parentElement
    if (!enabled || !line || !host) return

    const points: LaserTrailPoint[] = []
    let pointerId: number | null = null
    let frame = 0
    const clearPaint = () => {
      points.length = 0
      line.removeAttribute('d')
    }
    // The trail is recomputed every frame so it fades and tapers while the
    // pointer rests, the way the native canvas drew it.
    const draw = () => {
      const now = Date.now()
      while (points.length > MAX_TRAIL_POINTS || (points[0] && points[0].at < now - LASER_TRAIL_LIFETIME_MS)) {
        points.shift()
      }
      line.setAttribute('d', points.length > 1 ? laserTrailPath(points, now) : '')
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
      }
      if (frame === 0) frame = window.requestAnimationFrame(draw)
    }
    const clear = () => {
      window.cancelAnimationFrame(frame)
      frame = 0
      pointerId = null
      clearPaint()
    }

    const start = (event: PointerEvent) => {
      if (event.button !== 0 || pointerId !== null) return
      if (!active) return
      if (!laserGestureTarget(event.target as Element | null, host, { dialog })) return
      clear()
      pointerId = event.pointerId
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
      if (pointerId === event.pointerId) pointerId = null
    }

    // Listen without capturing the pointer. Excalidraw still owns gestures and
    // its ordinary toolbar, cursor and permission-driven active tool.
    host.addEventListener('pointerdown', start, true)
    host.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', clear)
    return () => {
      host.removeEventListener('pointerdown', start, true)
      host.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', clear)
      clear()
    }
  }, [enabled, active, dialog])

  return (
    <svg className={`board-laser-overlay${dialog ? ' is-dialog' : ''}`} aria-hidden="true">
      <path ref={trail} data-laser-trail="true" fill={LASER_TRAIL_COLOR} />
    </svg>
  )
}
