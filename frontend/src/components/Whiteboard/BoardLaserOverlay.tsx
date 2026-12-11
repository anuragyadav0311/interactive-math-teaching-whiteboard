import { useEffect, useRef } from 'react'
import {
  LASER_TRAIL_COLOR,
  LASER_TRAIL_LIFETIME_MS,
  laserTrailPath,
  type LaserTrailPoint,
} from './laserTrail'

/* Room for a full second of a 120 Hz pointer: native keeps the same span. */
const MAX_TRAIL_POINTS = 240

export function BoardLaserOverlay({
  enabled,
  pointerOnly,
}: {
  enabled: boolean
  pointerOnly: boolean
}) {
  const trail = useRef<SVGPathElement>(null)

  useEffect(() => {
    const line = trail.current
    const host = line?.ownerSVGElement?.parentElement
    if (!enabled || !line || !host) return
    // Only the participant whose canvas is not interactive needs this overlay:
    // an editor's native laser already paints itself on the Excalidraw canvas,
    // and painting here as well drew a second trail one width off the first.
    const isLaserActive = () => pointerOnly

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
      if (event.button !== 0 || !(event.target instanceof HTMLCanvasElement) ||
        !event.target.matches('.excalidraw__canvas.interactive') || !isLaserActive()) return
      clear()
      pointerId = event.pointerId
      paint(event)
    }
    const move = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return
      if (!isLaserActive()) return clear()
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
    return () => {
      host.removeEventListener('pointerdown', start, true)
      host.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      clear()
    }
  }, [enabled, pointerOnly])

  return (
    <svg className="board-laser-overlay" aria-hidden="true">
      <path ref={trail} data-laser-trail="true" fill={LASER_TRAIL_COLOR} />
    </svg>
  )
}
