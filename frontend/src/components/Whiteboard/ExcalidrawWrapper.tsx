import { Excalidraw } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useState } from 'react'
import type {
  EquationObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../../types/board.ts'
import { EquationBoardLayer } from '../Equation/EquationBoardLayer.tsx'
import { HighlightOverlay } from './HighlightOverlay.tsx'
import type { SceneElements } from './whiteboardSync.ts'

interface ExcalidrawWrapperProps {
  viewModeEnabled?: boolean
  roomCode?: string
  isCollaborating?: boolean
  syncNotice?: string
  desync?: {
    kind: 'lost' | 'conflict'
    serverElements: unknown[]
    serverVersion?: number
  } | null
  canRecoverDesync?: boolean
  onReloadFromServer?: () => void
  onUploadLocalBoard?: () => void
  onRetrySync?: () => void
  excalidrawAPI: ExcalidrawImperativeAPI | null
  currentUserId: string
  isHighlightActive: boolean
  canHighlight: boolean
  showClassHighlights: boolean
  activeHighlightColor: string
  highlightMap: HighlightLayerMap
  equations: EquationObject[]
  onUpdateMyHighlights: (nextStrokes: HighlightStroke[]) => void
  onPreviewEquationMove: (id: string, x: number, y: number) => void
  onCommitEquationUpdate: (
    id: string,
    patch: Partial<Omit<EquationObject, 'id' | 'type'>>,
  ) => void
  onEditEquation: (equation: EquationObject) => void
  onDeleteEquation: (id: string) => void
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI) => void
  onSceneChange?: (elements: SceneElements) => void
}

export default function ExcalidrawWrapper({
  viewModeEnabled = false,
  roomCode,
  isCollaborating = false,
  syncNotice = '',
  desync = null,
  canRecoverDesync = false,
  onReloadFromServer,
  onUploadLocalBoard,
  onRetrySync,
  excalidrawAPI,
  currentUserId,
  isHighlightActive,
  canHighlight,
  showClassHighlights,
  activeHighlightColor,
  highlightMap,
  equations,
  onUpdateMyHighlights,
  onPreviewEquationMove,
  onCommitEquationUpdate,
  onEditEquation,
  onDeleteEquation,
  onExcalidrawAPI,
  onSceneChange,
}: ExcalidrawWrapperProps) {
  // Discarding local work is destructive and sits next to two safe buttons, so
  // it takes a second, explicitly labelled click. Arming is keyed to the exact
  // conflict being shown, so a new banner can never inherit a stale "confirm".
  const [armedFor, setArmedFor] = useState<typeof desync>(null)
  const confirmReload = desync !== null && armedFor === desync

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
      {desync ? (
        <div className="board-desync-banner" role="alert">
          <strong>
            {desync.kind === 'lost'
              ? 'The classroom server lost this board'
              : 'This board is out of sync'}
          </strong>
          <p>
            {desync.kind === 'lost'
              ? 'The server restarted and no longer holds the board. Lesson saving is not implemented yet, so the content was not recovered. Your local copy is still here — nothing has been erased.'
              : 'The server has an empty board while your copy has content. Choose which one to keep.'}
          </p>
          <div className="board-desync-actions">
            {canRecoverDesync ? (
              <button type="button" className="btn btn-primary btn-xs" onClick={onUploadLocalBoard}>
                Upload my board
              </button>
            ) : null}
            <button
              type="button"
              className={confirmReload ? 'btn btn-danger btn-xs' : 'btn btn-secondary btn-xs'}
              onClick={() => {
                if (!confirmReload) {
                  setArmedFor(desync)
                  return
                }
                setArmedFor(null)
                onReloadFromServer?.()
              }}
            >
              {confirmReload ? 'Confirm: discard my board' : 'Reload from server'}
            </button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={onRetrySync}>
              Retry sync
            </button>
          </div>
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

        <EquationBoardLayer
          excalidrawAPI={excalidrawAPI}
          equations={equations}
          canWrite={!viewModeEnabled}
          isHighlightActive={isHighlightActive}
          onPreviewMove={onPreviewEquationMove}
          onCommitUpdate={onCommitEquationUpdate}
          onEditEquation={onEditEquation}
          onDeleteEquation={onDeleteEquation}
        />
      </div>
    </div>
  )
}
