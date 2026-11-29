import { Excalidraw } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { SceneElements } from './whiteboardSync.ts'

interface ExcalidrawWrapperProps {
  viewModeEnabled?: boolean
  roomCode?: string
  isCollaborating?: boolean
  syncNotice?: string
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI) => void
  onSceneChange?: (elements: SceneElements) => void
}

export default function ExcalidrawWrapper({
  viewModeEnabled = false,
  roomCode,
  isCollaborating = false,
  syncNotice = '',
  onExcalidrawAPI,
  onSceneChange,
}: ExcalidrawWrapperProps) {
  return (
    <div className="whiteboard">
      {viewModeEnabled ? (
        <div className="board-readonly-banner" role="status">
          View-only mode — ask the educator for write permission to draw on this board.
        </div>
      ) : null}
      {syncNotice ? (
        <div className="board-sync-notice" role="status">
          {syncNotice}
        </div>
      ) : null}
      <div className="whiteboard-canvas-host">
        <div className="whiteboard-canvas-inner">
          <Excalidraw
            key={roomCode ?? 'default'}
            viewModeEnabled={viewModeEnabled}
            isCollaborating={isCollaborating}
            excalidrawAPI={onExcalidrawAPI}
            onChange={(elements) => {
              onSceneChange?.(elements)
            }}
          />
        </div>
      </div>
    </div>
  )
}
