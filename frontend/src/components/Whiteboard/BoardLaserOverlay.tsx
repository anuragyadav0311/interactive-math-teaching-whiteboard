import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useRef } from 'react'

const TRAIL_LIFETIME_MS = 450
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
  const trail = useRef<SVGPolylineElement>(null)

  useEffect(() => {
    const line = trail.current
    const host = line?.ownerSVGElement?.parentElement
    if (!enabled || !line || !host) return
    const isLaserActive = () => pointerOnly || api?.getAppState().activeTool.type === 'laser'

    const points: { x: number; y: number; time: number }[] = []
    let pointerId: number | null = null
    let timer: number | undefined
    const clearPaint = () => {
      points.length = 0
      line.removeAttribute('points')
    }
    const clear = () => {
      window.clearTimeout(timer)
      pointerId = null
      clearPaint()
    }

    const paint = (event: PointerEvent) => {
      const time = performance.now()
      const rect = host.getBoundingClientRect()
      points.push({ x: event.clientX - rect.left, y: event.clientY - rect.top, time })
      while (points.length > MAX_TRAIL_POINTS || points[0].time < time - TRAIL_LIFETIME_MS) {
        points.shift()
      }
      line.setAttribute('points', points.map(({ x, y }) => `${x},${y}`).join(' '))
      window.clearTimeout(timer)
      timer = window.setTimeout(clearPaint, TRAIL_LIFETIME_MS)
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
      <polyline ref={trail} fill="none" stroke="#ef233c" strokeWidth={3.5}
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
