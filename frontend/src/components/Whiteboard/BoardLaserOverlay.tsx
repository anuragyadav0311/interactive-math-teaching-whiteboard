import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useRef } from 'react'
import {
  LASER_TRAIL_COLOR,
  LASER_TRAIL_LIFETIME_MS,
  laserTrailPath,
  type LaserTrailPoint,
} from './laserTrail'

const MAX_TRAIL_POINTS = 100

export function BoardLaserOverlay({
  api,
  enabled,
  pointerOnly,
}: {
  api: ExcalidrawImperativeAPI | null
  enabled: boolean
  pointerOnly: boolean
}) {
  const trail = useRef<SVGPathElement>(null)

  useEffect(() => {
    const line = trail.current
    const host = line?.ownerSVGElement?.parentElement
    if (!enabled || !line || !host) return
    const isLaserActive = () => pointerOnly || api?.getAppState().activeTool.type === 'laser'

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
      points.push({ x: event.clientX - rect.left, y: event.clientY - rect.top, at: Date.now() })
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
  }, [api, enabled, pointerOnly])

  return (
    <svg className="board-laser-overlay" aria-hidden="true">
      <path ref={trail} data-laser-trail="true" fill={LASER_TRAIL_COLOR} />
    </svg>
  )
}
