import { sceneCoordsToViewportCoords } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useState } from 'react'
import { cursorColorFor, type CursorMap } from '../../store/cursors.ts'

interface CursorLayerProps {
  cursors: CursorMap
  excalidrawAPI: ExcalidrawImperativeAPI | null
  currentUserId: string
}

/**
 * Named cursors for other admitted participants.
 *
 * Rendered inside the board canvas host — the same box the highlight layer uses
 * — so a cursor can never appear over the header, toolbar, roster, or dialogs.
 * The layer is `pointer-events: none`; it observes the board, it never takes
 * input from it.
 */
export function CursorLayer({ cursors, excalidrawAPI, currentUserId }: CursorLayerProps) {
  const [, setCameraTick] = useState(0)

  useEffect(() => {
    if (!excalidrawAPI) return
    const unsubscribe = excalidrawAPI.onScrollChange(() => {
      setCameraTick((tick) => tick + 1)
    })
    return () => unsubscribe()
  }, [excalidrawAPI])

  if (!excalidrawAPI) return null

  const appState = excalidrawAPI.getAppState()
  const others = Object.values(cursors).filter((cursor) => cursor.userId !== currentUserId && !cursor.graphId)

  return (
    <div className="cursor-layer" aria-hidden="true">
      {others.map((cursor) => {
        const color = cursorColorFor(cursor.userId)
        const viewport = sceneCoordsToViewportCoords(
          { sceneX: cursor.x, sceneY: cursor.y },
          {
            zoom: appState.zoom,
            offsetLeft: appState.offsetLeft,
            offsetTop: appState.offsetTop,
            scrollX: appState.scrollX,
            scrollY: appState.scrollY,
          },
        )
        const trail = cursor.eraseTrail?.map(point => {
          const pixel = sceneCoordsToViewportCoords({ sceneX: point.x, sceneY: point.y }, appState)
          return { x: pixel.x - appState.offsetLeft, y: pixel.y - appState.offsetTop }
        }) ?? []
        return (<div key={cursor.userId}>
          {trail.length > 1 && <svg className="remote-eraser-overlay" aria-hidden="true">
            <polyline data-remote-eraser points={trail.map(p => p.x + ',' + p.y).join(' ')} />
          </svg>}
          <div
            className="remote-cursor"
            style={{
              transform: `translate(${viewport.x - appState.offsetLeft}px, ${
                viewport.y - appState.offsetTop
              }px)`,
              color,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M2 1.5 L13 8 L7.6 9.2 L5.2 14 Z"
                fill="currentColor"
                stroke="#ffffff"
                strokeWidth="1"
                strokeLinejoin="round"
              />
            </svg>
            <span className="remote-cursor-name" style={{ backgroundColor: color }}>
              {cursor.userName}
            </span>
          </div>
        </div>)
      })}
    </div>
  )
}
