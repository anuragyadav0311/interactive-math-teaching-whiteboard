import { Excalidraw } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'

interface ExcalidrawWrapperProps {
  viewModeEnabled?: boolean
  roomCode?: string
}

export default function ExcalidrawWrapper({
  viewModeEnabled = false,
  roomCode,
}: ExcalidrawWrapperProps) {
  return (
    <div className="whiteboard">
      {viewModeEnabled ? (
        <div className="board-readonly-banner" role="status">
          View-only mode — ask the educator for write permission to draw on this board.
        </div>
      ) : null}
      <div className="whiteboard-canvas-host">
        <div className="whiteboard-canvas-inner">
          <Excalidraw key={roomCode ?? 'default'} viewModeEnabled={viewModeEnabled} />
        </div>
      </div>
    </div>
  )
}
