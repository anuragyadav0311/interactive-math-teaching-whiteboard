import type { ScenePointer } from '../../graph3d/annotations3d.ts'
import type { BoardStroke } from '../../graph/boardStrokes.ts'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import type { Scene3DSpec, SceneCamera } from '../../graph3d/spec.ts'
import type { SceneConstruction } from '../../graph3d/constructions.ts'
import { Excalidraw, getSceneVersion } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useState } from 'react'
import type {
  EquationObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../../types/board.ts'
import { EquationBoardLayer } from '../Equation/EquationBoardLayer.tsx'
import { GraphBoardLayer } from '../Graph/GraphBoardLayer.tsx'
import type { Notice } from '../../store/notifications.ts'
import { boardToolFor } from '../../tools/drawingTools.ts'
import type { Attachment2D, Attachment3D, DrawingTarget, PrimaryTool } from '../../tools/drawingTools.ts'
import type {
  AnyAnnotationDraft,
  AnyGraphSpec,
  AnyGraphAnnotation,
  GraphConstruction,
  GraphSpec,
  GraphView,
} from '../../types/graph.ts'
import { CursorLayer } from './CursorLayer.tsx'
import type { CursorMap } from '../../store/cursors.ts'
import { BoardLaserOverlay } from './BoardLaserOverlay.tsx'
import { HighlightOverlay } from './HighlightOverlay.tsx'
import type { SceneElements } from './whiteboardSync.ts'

interface ExcalidrawWrapperProps {
  viewModeEnabled?: boolean
  /**
   * Whether a read-only participant may point with the laser.
   *
   * The laser is the one Excalidraw tool that draws a transient trail instead of
   * an element, so it is the only interaction a non-writer gets. The teacher can
   * take it away per student; `can_highlight` is the permission that carries it.
   */
  canUseLaser?: boolean
  /**
   * Whether this participant may change the board.
   *
   * A non-writer with the laser still needs a live tool, and Excalidraw's view
   * mode swallows every drag for panning, so the board runs in "pointer mode":
   * no view mode, no editing UI, laser forced.
   */
  canEdit?: boolean
  roomCode?: string
  isCollaborating?: boolean
  notices?: readonly Notice[]
  onDismissNotice?: (id: string) => void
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
  graphs: readonly AnyGraphSpec[]
  scenePointers: readonly ScenePointer[]
  onScenePointer: (pointer: ScenePointer) => void
  graphAnnotations: readonly AnyGraphAnnotation[]
  onAddGraphAnnotation: (draft: AnyAnnotationDraft) => void
  onEraseGraphAnnotation: (annotationId: string) => void
  annotationEditing: AnnotationEditing
  canEditGraphs: boolean
  selectedGraphId: string | null
  onSelectGraph: (id: string | null) => void
  onEditGraph: (id: string) => void
  onDeleteGraph: (id: string) => void
  onResetGraphView: (id: string) => void
  onPreviewGraphPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onCommitScene3DPlacement: (id: string, placement: Partial<Scene3DSpec['placement']>) => void
  onPreviewScene3DPlacement: (id: string, placement: Partial<Scene3DSpec['placement']>) => void
  onEditScene3D: (id: string) => void
  remoteCameras: Record<string, { camera: SceneCamera; nonce: number }>
  canShareScene3DView: boolean
  onShareScene3DView: (id: string, camera: SceneCamera) => void
  onScene3DCameraChange: (id: string, camera: SceneCamera) => void
  onPreviewScene3DParameter: (id: string, name: string, value: number) => void
  onCommitScene3DParameter: (id: string, name: string, value: number) => void
  onCommitGraphPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onPreviewGraphView: (id: string, view: GraphView) => void
  onCommitGraphView: (id: string, view: GraphView) => void
  /** This client's own window per graph; empty means "use the shared one". */
  localGraphViews: Record<string, GraphView>
  /** The last window the host shared, so a card can offer "Follow". */
  sharedGraphViews: Record<string, GraphView>
  canShareGraphView: boolean
  onShareGraphView: (id: string) => void
  onFollowGraphView: (id: string) => void
  onPreviewGraphParameter: (id: string, name: string, value: number) => void
  onCommitGraphParameter: (id: string, name: string, value: number) => void
  onPreviewGraphConstructions: (id: string, constructions: GraphConstruction[]) => void
  onCommitGraphConstructions: (id: string, constructions: GraphConstruction[]) => void
  onPreviewSceneConstructions: (id: string, constructions: SceneConstruction[]) => void
  onCommitSceneConstructions: (id: string, constructions: SceneConstruction[]) => void
  onPreviewScene3DSliceValue: (id: string, sliceId: string, value: number) => void
  onCommitScene3DSliceValue: (id: string, sliceId: string, value: number) => void
  /** Graph-scoped undo, kept apart from Excalidraw's own history. */
  canUndoGraph: boolean
  canRedoGraph: boolean
  undoGraphLabel: string | null
  redoGraphLabel: string | null
  onUndoGraph: () => void
  onRedoGraph: () => void
  /** Graph id → message for a write the server refused as stale. */
  graphConflicts: Record<string, string>
  onResolveGraphConflict: (id: string) => void
  onDismissGraphConflict: (id: string) => void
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
  /** Other participants' cursors, already filtered and idle-pruned. */
  cursors: CursorMap
  /** Scene-coordinate pointer position, for sharing this participant's cursor. */
  onPointerUpdate?: (pointer: { x: number; y: number }) => void
  /** Board colour scheme; follows the app theme so the board is not a bright island. */
  theme?: 'light' | 'dark'
  /** The one tool chosen in the primary toolbar, shared with the graph layers (M8.U4). */
  tool: PrimaryTool
  attachment2D: Attachment2D
  attachment3D: Attachment3D
  annotationColor: string
  annotationWidth: number
  /** The surface a gesture last touched, so the toolbar's Undo targets it. */
  onNoteTarget: (target: DrawingTarget) => void
}

export default function ExcalidrawWrapper({
  viewModeEnabled = false,
  canUseLaser = true,
  canEdit = true,
  roomCode,
  isCollaborating = false,
  notices = [],
  onDismissNotice,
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
  graphs,
  scenePointers,
  onScenePointer,
  graphAnnotations,
  onAddGraphAnnotation,
  onEraseGraphAnnotation,
  annotationEditing,
  canEditGraphs,
  selectedGraphId,
  onSelectGraph,
  onEditGraph,
  onDeleteGraph,
  onResetGraphView,
  onPreviewGraphPlacement,
  onCommitScene3DPlacement,
  onPreviewScene3DPlacement,
  onEditScene3D,
  remoteCameras,
  canShareScene3DView,
  onShareScene3DView,
  onScene3DCameraChange,
  onPreviewScene3DParameter,
  onCommitScene3DParameter,
  onCommitGraphPlacement,
  onPreviewGraphView,
  onCommitGraphView,
  localGraphViews,
  sharedGraphViews,
  canShareGraphView,
  onShareGraphView,
  onFollowGraphView,
  onPreviewGraphParameter,
  onCommitGraphParameter,
  onPreviewGraphConstructions,
  onCommitGraphConstructions,
  onPreviewSceneConstructions,
  onCommitSceneConstructions,
  onPreviewScene3DSliceValue,
  onCommitScene3DSliceValue,
  canUndoGraph,
  canRedoGraph,
  undoGraphLabel,
  redoGraphLabel,
  onUndoGraph,
  onRedoGraph,
  graphConflicts,
  onResolveGraphConflict,
  onDismissGraphConflict,
  onUpdateMyHighlights,
  onPreviewEquationMove,
  onCommitEquationUpdate,
  onEditEquation,
  onDeleteEquation,
  onExcalidrawAPI,
  onSceneChange,
  cursors,
  onPointerUpdate,
  theme = 'light',
  tool,
  attachment2D,
  attachment3D,
  annotationColor,
  annotationWidth,
  onNoteTarget,
}: ExcalidrawWrapperProps) {
  // Discarding local work is destructive and sits next to two safe buttons, so
  // it takes a second, explicitly labelled click. Arming is keyed to the exact
  // conflict being shown, so a new banner can never inherit a stale "confirm".
  const [armedFor, setArmedFor] = useState<typeof desync>(null)
  const confirmReload = desync !== null && armedFor === desync
  // Drives the first-run hint; it disappears for good once anything is on the board.
  const [hasContent, setHasContent] = useState(false)

  /**
   * Read-only participants get the laser *if the teacher left it on*.
   *
   * Excalidraw allows the laser while `viewModeEnabled` (it is the one tool that
   * draws a transient trail instead of an element), so a student can point at
   * the part they have a doubt about without being able to change the board.
   * The rest of the toolbar is hidden in view mode, so they cannot switch away.
   *
   * With the permission off the tool is reset to the hand: panning only, no
   * trail. Re-running on `canUseLaser` also takes the tool away the moment a
   * teacher revokes it, without waiting for a reload.
   */
  useEffect(() => {
    if (!excalidrawAPI) return
    // View mode has no tool to arm (every drag pans), and a writer keeps their
    // own tool.
    if (viewModeEnabled || canEdit) return
    const tool = canUseLaser ? 'laser' : 'hand'
    excalidrawAPI.setActiveTool({ type: tool })
    // Excalidraw finishes mounting after the API callback fires, so the tool can
    // be reset to selection on the first frame; re-assert it once the board is up.
    const timer = window.setTimeout(() => {
      if (excalidrawAPI.getAppState().activeTool.type !== tool) excalidrawAPI.setActiveTool({ type: tool })
    }, 400)
    return () => window.clearTimeout(timer)
  }, [excalidrawAPI, viewModeEnabled, canEdit, canUseLaser])

  /**
   * One tool, everywhere (M8.U4). The primary toolbar owns the selection; the
   * board mirrors it so an ordinary pen/shape gesture works on board content.
   * The highlighter and laser are this app's own overlays, so for those the
   * board stays on the hand and lets the overlay take the gesture.
   */
  useEffect(() => {
    if (!excalidrawAPI || viewModeEnabled || !canEdit) return
    const type = boardToolFor(tool)
    if (excalidrawAPI.getAppState().activeTool.type === type) return
    excalidrawAPI.setActiveTool({ type })
  }, [excalidrawAPI, tool, viewModeEnabled, canEdit])

  const showEmptyHint = !hasContent && equations.length === 0 && graphs.length === 0 && !desync

  const [inkFrame, setInkFrame] = useState<{ version: number; drawing: boolean; strokes: BoardStroke[] }>({
    version: -1, drawing: false, strokes: [],
  })
  const pointerMode = !canEdit && !viewModeEnabled

  return (
    <div className={pointerMode ? 'whiteboard is-pointer-mode' : 'whiteboard'}
      onPointerDown={() => onNoteTarget({ kind: 'board' })}>
      {!canEdit && !isHighlightActive ? (
        <div className="board-readonly-banner" role="status">
          View only — ask the host for write access, or use the highlighter.
        </div>
      ) : null}
      {desync ? (
        <div className="board-desync-banner" role="alert">
          <strong>
            {desync.kind === 'lost'
              ? 'The server lost this board'
              : 'This board is out of sync'}
          </strong>
          <p>
            {desync.kind === 'lost'
              ? 'The server restarted and no longer holds the live board. Your local copy is still here — nothing has been erased. Upload it, or reload from the saved lesson.'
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
      {notices.length > 0 ? (
        <div className="board-notices" aria-label="Notifications">
          {notices.map((notice) => (
            <div
              key={notice.id}
              className={`board-sync-notice notice-${notice.kind}`}
              // A conflict or a possible data loss interrupts; a status line
              // does not. Announcing "Saved." assertively would talk over the
              // teacher's screen reader.
              role={notice.kind === 'conflict' || notice.kind === 'data-loss' ? 'alert' : 'status'}
              aria-live={notice.kind === 'conflict' || notice.kind === 'data-loss' ? 'assertive' : 'polite'}
              data-notice-kind={notice.kind}
            >
              <span className="board-notice-text">{notice.message}</span>
              {notice.dismissible && onDismissNotice ? (
                <button
                  type="button"
                  className="board-notice-dismiss"
                  aria-label="Dismiss notification"
                  onClick={() => onDismissNotice(notice.id)}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="whiteboard-canvas-host">
        <div className="whiteboard-canvas-inner">
          <Excalidraw
            key={roomCode ?? 'default'}
            theme={theme}
            viewModeEnabled={viewModeEnabled}
            isCollaborating={isCollaborating}
            excalidrawAPI={onExcalidrawAPI}
            onChange={(elements, state) => {
              const version = getSceneVersion(elements)
              const tool = state.activeTool.type
              const drawing = !viewModeEnabled && (tool === 'freedraw' || (canEdit && canUseLaser && tool === 'laser'))
              setInkFrame((previous) => previous.version === version && previous.drawing === drawing ? previous : {
                version,
                drawing,
                strokes: elements.flatMap((element): BoardStroke[] => {
                  if (element.type !== 'freedraw' || element.isDeleted || element.points.length === 0) return []
                  const centreX = element.x + element.width / 2
                  const centreY = element.y + element.height / 2
                  const cos = Math.cos(element.angle)
                  const sin = Math.sin(element.angle)
                  return [{
                    id: element.id,
                    source: 'ink',
                    points: element.points.map(([px, py]) => {
                      const dx = element.x + px - centreX
                      const dy = element.y + py - centreY
                      return { x: centreX + dx * cos - dy * sin, y: centreY + dx * sin + dy * cos }
                    }),
                    color: element.strokeColor, width: element.strokeWidth, opacity: element.opacity / 100,
                  }]
                }),
              })
              if (elements.length > 0) setHasContent(true)
              onSceneChange?.(elements)
            }}
            onPointerUpdate={(payload) => {
              onPointerUpdate?.(payload.pointer)
            }}
          />
        </div>

        <BoardLaserOverlay api={excalidrawAPI} enabled={canUseLaser && !viewModeEnabled && !isHighlightActive}
          pointerOnly={pointerMode} />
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

        {showEmptyHint ? (
          <div className="board-empty-hint" aria-hidden="true">
            <span>Draw something, or add an equation</span>
          </div>
        ) : null}

        <CursorLayer
          cursors={cursors}
          excalidrawAPI={excalidrawAPI}
          currentUserId={currentUserId}
        />

        <GraphBoardLayer
          excalidrawAPI={excalidrawAPI}
          graphs={graphs}
          selectedId={selectedGraphId}
          canWrite={canEditGraphs}
          isHighlightActive={isHighlightActive}
          canHighlight={canHighlight}
          tool={tool}
          attachment2D={attachment2D}
          attachment3D={attachment3D}
          annotationColor={annotationColor}
          annotationWidth={annotationWidth}
          onNoteTarget={onNoteTarget}
          scenePointers={scenePointers}
          onScenePointer={onScenePointer}
          graphAnnotations={graphAnnotations}
          showClassHighlights={showClassHighlights}
          boardInk={inkFrame.strokes}
          boardDrawing={inkFrame.drawing}
          highlightMap={highlightMap}
          currentUserId={currentUserId}
          onAddAnnotation={onAddGraphAnnotation}
          onEraseAnnotation={onEraseGraphAnnotation}
          annotationEditing={annotationEditing}
          onUpdateMyStrokes={onUpdateMyHighlights}
          onSelect={onSelectGraph}
          onEdit={onEditGraph}
          onDelete={onDeleteGraph}
          onResetView={onResetGraphView}
          onPreviewPlacement={onPreviewGraphPlacement}
          onCommitPlacement={onCommitGraphPlacement}
          onPreviewScene3DPlacement={onPreviewScene3DPlacement}
          onCommitScene3DPlacement={onCommitScene3DPlacement}
          onEditScene3D={onEditScene3D}
          remoteCameras={remoteCameras}
          canShareScene3DView={canShareScene3DView}
          onShareScene3DView={onShareScene3DView}
          onScene3DCameraChange={onScene3DCameraChange}
          onPreviewScene3DParameter={onPreviewScene3DParameter}
          onCommitScene3DParameter={onCommitScene3DParameter}
          onPreviewView={onPreviewGraphView}
          onCommitView={onCommitGraphView}
          localViews={localGraphViews}
          sharedViews={sharedGraphViews}
          canShareView={canShareGraphView}
          onShareView={onShareGraphView}
          onFollowView={onFollowGraphView}
          onPreviewParameter={onPreviewGraphParameter}
          onCommitParameter={onCommitGraphParameter}
          onPreviewConstructions={onPreviewGraphConstructions}
          onCommitConstructions={onCommitGraphConstructions}
          onPreviewSceneConstructions={onPreviewSceneConstructions}
          onCommitSceneConstructions={onCommitSceneConstructions}
          onPreviewScene3DSliceValue={onPreviewScene3DSliceValue}
          onCommitScene3DSliceValue={onCommitScene3DSliceValue}
          canUndo={canUndoGraph}
          canRedo={canRedoGraph}
          undoLabel={undoGraphLabel}
          redoLabel={redoGraphLabel}
          onUndo={onUndoGraph}
          onRedo={onRedoGraph}
          conflicts={graphConflicts}
          onResolveConflict={onResolveGraphConflict}
          onDismissConflict={onDismissGraphConflict}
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
