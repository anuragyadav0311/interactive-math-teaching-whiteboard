import { Excalidraw } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { HighlightLayerMap, HighlightStroke } from '../../types/board.ts'
import { HighlightOverlay } from './HighlightOverlay.tsx'
import type { SceneElements } from './whiteboardSync.ts'

interface ExcalidrawWrapperProps {
  viewModeEnabled?: boolean
  roomCode?: string
  isCollaborating?: boolean
  syncNotice?: string
  excalidrawAPI: ExcalidrawImperativeAPI | null
  currentUserId: string
  isHighlightActive: boolean
  canHighlight: boolean
  showClassHighlights: boolean
  activeHighlightColor: string
  highlightMap: HighlightLayerMap
  onUpdateMyHighlights: (nextStrokes: HighlightStroke[]) => void
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI) => void
  onSceneChange?: (elements: SceneElements) => void
}

export default function ExcalidrawWrapper({
  viewModeEnabled = false,
  roomCode,
  isCollaborating = false,
  syncNotice = '',
  excalidrawAPI,
  currentUserId,
  isHighlightActive,
  canHighlight,
  showClassHighlights,
  activeHighlightColor,
  highlightMap,
  onUpdateMyHighlights,
  onExcalidrawAPI,
  onSceneChange,
}: ExcalidrawWrapperProps) {
  return (
    <div className="whiteboard">
      {viewModeEnabled && !isHighlightActive ? (
        <div className="board-readonly-banner" role="status">
          View-only mode — ask the educator for write permission, or use the Highlight
          Layer below.
        </div>
      ) : null}
      {isHighlightActive ? (
        <div className="board-highlight-banner" role="status">
          Personal highlight overlay active — strokes stay on Layer 2 without altering the
          main board.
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

        <HighlightOverlay
          excalidrawAPI={excalidrawAPI}
          currentUserId={currentUserId}
          isDrawActive={isHighlightActive}
          canHighlight={canHighlight}
          showClassHighlights={showClassHighlights}
          activeColor={activeHighlightColor}
          highlightMap={highlightMap}
          onUpdateMyStrokes={onUpdateMyHighlights}
        />
      </div>
    </div>
  )
}
