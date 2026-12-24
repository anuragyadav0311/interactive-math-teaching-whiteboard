import type { ScenePointer } from '../../graph3d/annotations3d.ts'
import { graphPlacements, strokeAboveGraph, type BoardProjection, type BoardStroke, type PositionedGraph } from '../../graph/boardStrokes.ts'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import type { GraphConstruction } from '../../types/graph.ts'
import { sceneCoordsToViewportCoords, viewportCoordsToSceneCoords } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useEffect, useState } from 'react'
import {
  isGraphDataAnnotation,
  isGraphSpec,
  isScene3DSpec,
  type AnyAnnotationDraft,
  type AnyGraphSpec,
  type AnyGraphAnnotation,
  type GraphSpec,
  type GraphView,
} from '../../types/graph.ts'
import type { HighlightStroke } from '../../types/board.ts'
import type { Scene3DSpec, SceneCamera } from '../../graph3d/spec.ts'
import { GraphCard } from './GraphCard.tsx'
import { Graph3DCard } from '../Graph3D/Graph3DCard.tsx'
import type { SceneConstruction } from '../../graph3d/constructions.ts'
import {
  graph3DInteraction,
  sceneHasVisibleSurface,
  type Attachment2D,
  type Attachment3D,
  type DrawingTarget,
  type PrimaryTool,
} from '../../tools/drawingTools.ts'

interface GraphBoardLayerProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null
  graphs: readonly AnyGraphSpec[]
  selectedId: string | null
  canWrite: boolean
  isHighlightActive: boolean
  canHighlight: boolean
  showClassHighlights: boolean
  /** The single tool and contextual attachments chosen in the primary toolbar. */
  tool?: PrimaryTool
  attachment2D?: Attachment2D
  attachment3D?: Attachment3D
  annotationColor?: string
  annotationWidth?: number
  onNoteTarget?: (target: DrawingTarget) => void
  boardInk: readonly BoardStroke[]
  boardDrawing: boolean
  /** Durable marks, for every graph; each card filters its own. */
  scenePointers: readonly ScenePointer[]
  onScenePointer: (pointer: ScenePointer) => void
  graphAnnotations: readonly AnyGraphAnnotation[]
  /** Highlight layers, so a card can render the strokes anchored to it. */
  highlightMap: Record<string, { userId: string; userName: string; strokes: HighlightStroke[] }>
  currentUserId: string
  onAddAnnotation: (draft: AnyAnnotationDraft) => void
  onEraseAnnotation: (annotationId: string) => void
  annotationEditing: AnnotationEditing
  onUpdateMyStrokes: (strokes: HighlightStroke[]) => void
  onAddMyStroke?: (stroke: HighlightStroke) => void
  canEraseOthers?: boolean
  onErasePeerStroke?: (ownerId: string, strokeId: string) => void
  onSelect: (id: string | null) => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
  onResetView: (id: string) => void
  onPreviewPlacement: (id: string, placement: Partial<GraphSpec['placement']> | null) => void
  onCommitPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onPreviewScene3DPlacement: (id: string, placement: Partial<Scene3DSpec['placement']> | null) => void
  onCommitScene3DPlacement: (id: string, placement: Partial<Scene3DSpec['placement']>) => void
  onEditScene3D: (id: string) => void
  onRenameScene3D: (id: string, title: string | undefined, expected: string | undefined) => void
  remoteCameras: Record<string, { camera: SceneCamera; nonce: number; preview?: boolean }>
  canShareScene3DView: boolean
  onShareScene3DView: (id: string, camera: SceneCamera) => void
  onScene3DCameraChange: (id: string, camera: SceneCamera, userGesture: boolean) => void
  onPreviewScene3DParameter: (id: string, name: string, value: number) => void
  onCommitScene3DParameter: (id: string, name: string, value: number) => void
  onPreviewView: (id: string, view: GraphView) => void
  onCommitView: (id: string, view: GraphView) => void
  /** This client's own window per graph, empty when it follows the shared one. */
  localViews?: Record<string, GraphView>
  sharedViews?: Record<string, GraphView>
  canShareView?: boolean
  onShareView?: (id: string) => void
  onFollowView?: (id: string) => void
  onPreviewParameter: (id: string, name: string, value: number) => void
  onCommitParameter: (id: string, name: string, value: number) => void
  onPreviewConstructions: (id: string, constructions: GraphConstruction[]) => void
  onCommitConstructions: (id: string, constructions: GraphConstruction[]) => void
  onPreviewSceneConstructions: (id: string, constructions: SceneConstruction[]) => void
  onCommitSceneConstructions: (id: string, constructions: SceneConstruction[]) => void
  onPreviewScene3DSliceValue: (id: string, sliceId: string, value: number) => void
  onCommitScene3DSliceValue: (id: string, sliceId: string, value: number) => void
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  onUndo: () => void
  onRedo: () => void
  conflicts: Record<string, string>
  onDownloadDraft?: (id: string) => void
  onResolveConflict: (id: string) => void
  onDismissConflict: (id: string) => void
}

/**
 * The graph layer: a DOM overlay above Excalidraw's canvas, beside the equation
 * layer and the cursor layer.
 *
 * It reads the board's scroll and zoom through the public API and never touches
 * Excalidraw internals, so an upgrade cannot break it the way a fork would. The
 * layer itself is click-through; only the cards take pointer events, which is
 * what keeps graph controls from starting a drawing action on the board.
 */
/**
 * A stable empty map, so an omitted prop does not produce a fresh object on
 * every render and defeat memoisation.
 */
const EMPTY_VIEWS: Record<string, GraphView> = {}

export function GraphBoardLayer({
  excalidrawAPI,
  graphs,
  selectedId,
  canWrite,
  isHighlightActive,
  canHighlight,
  showClassHighlights = true,
  tool = 'select',
  attachment2D = 'graph',
  attachment3D = 'view',
  annotationColor = '#2563eb',
  annotationWidth = 2,
  onNoteTarget,
  boardInk = [],
  boardDrawing = false,
  scenePointers,
  onScenePointer,
  graphAnnotations,
  highlightMap,
  currentUserId,
  onAddAnnotation,
  onEraseAnnotation,
  annotationEditing,
  onUpdateMyStrokes,
  onAddMyStroke,
  canEraseOthers = false,
  onErasePeerStroke,
  onSelect,
  onEdit,
  onDelete,
  onResetView,
  onPreviewPlacement,
  onCommitPlacement,
  onPreviewScene3DPlacement,
  onCommitScene3DPlacement,
  onEditScene3D,
  onRenameScene3D,
  remoteCameras,
  canShareScene3DView,
  onShareScene3DView,
  onScene3DCameraChange,
  onPreviewScene3DParameter,
  onCommitScene3DParameter,
  onPreviewView,
  onCommitView,
  localViews = EMPTY_VIEWS,
  sharedViews = EMPTY_VIEWS,
  canShareView = false,
  onShareView,
  onFollowView,
  onPreviewParameter,
  onCommitParameter,
  onPreviewConstructions,
  onCommitConstructions,
  onPreviewSceneConstructions,
  onCommitSceneConstructions,
  onPreviewScene3DSliceValue,
  onCommitScene3DSliceValue,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  conflicts,
  onDownloadDraft,
  onResolveConflict,
  onDismissConflict,
}: GraphBoardLayerProps) {
  const [, setViewportTick] = useState(0)
  // Pointer ownership is decided per card from the shared interaction
  // contract. The layer itself is always click-through; controls keep their
  // own pointer events in every drawing mode.

  useEffect(() => {
    if (!excalidrawAPI) return
    const unsubscribe = excalidrawAPI.onScrollChange(() => {
      setViewportTick((tick) => tick + 1)
    })
    const handleResize = () => setViewportTick((tick) => tick + 1)
    window.addEventListener('resize', handleResize)
    return () => {
      unsubscribe()
      window.removeEventListener('resize', handleResize)
    }
  }, [excalidrawAPI])

  if (graphs.length === 0) {
    return (
      <div
        className="graph-board-layer"
        role="region"
        aria-label="Board graphs layer"
      />
    )
  }

  const appState = excalidrawAPI ? excalidrawAPI.getAppState() : null
  const zoom = appState?.zoom?.value ?? 1
  const readableHighlights = Object.values(highlightMap).filter((layer) => layer.userId === currentUserId || showClassHighlights)
  const allBoardStrokes: BoardStroke[] = [
    ...boardInk,
    ...readableHighlights.flatMap((layer) => layer.strokes.filter((stroke) => !stroke.graphId)
      .map((stroke): BoardStroke => ({ ...stroke, opacity: 0.48, source: 'highlighter' }))),
  ]

  const placements = graphPlacements(graphs, 'highlight')
  const strokesAbove = (graph: PositionedGraph): BoardStroke[] =>
    allBoardStrokes.filter((stroke) => strokeAboveGraph(stroke, graph))

  const boardProjection: BoardProjection | undefined = appState ? {
    zoom, toScene: (clientX, clientY) => viewportCoordsToSceneCoords({ clientX, clientY }, appState),
  } : undefined

  /**
   * Replace only *this* graph's strokes, keeping the rest.
   *
   * `updateMyHighlights` replaces the caller's whole list, and a card is handed
   * only its own strokes for rendering. Forwarding that list verbatim would erase
   * the participant's scene-space highlighting and their marks on every other
   * graph the moment they drew on this one.
   */
  const updateStrokesFor = (graphId: string, next: HighlightStroke[]) => {
    const mine = highlightMap[currentUserId]?.strokes ?? []
    const kept = mine.filter((stroke) => stroke.graphId !== graphId)
    onUpdateMyStrokes([...kept, ...next.filter((stroke) => stroke.graphId === graphId || !stroke.graphId)])
  }

  const toLocalPixel = (sceneX: number, sceneY: number) => {
    if (!appState) return { x: sceneX, y: sceneY }
    const viewport = sceneCoordsToViewportCoords({ sceneX, sceneY }, appState)
    return {
      x: viewport.x - (appState.offsetLeft || 0),
      y: viewport.y - (appState.offsetTop || 0),
    }
  }

  return (
    <div
      className="graph-board-layer"
      role="region"
      aria-label="Board graphs layer"
      // A click on empty layer space clears the selection; the click still
      // reaches Excalidraw because the layer itself is pointer-events: none and
      // only cards are hit-testable.
      onPointerDown={() => onSelect(null)}
    >
      {graphs.map((graph) => {
        const position = toLocalPixel(
          (graph as { placement?: { x?: number } }).placement?.x ?? 0,
          (graph as { placement?: { y?: number } }).placement?.y ?? 0,
        )

        if (isScene3DSpec(graph)) {
          return (
            <div
              key={graph.id}
              className="graph-card-anchor"
              style={{
                transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
                zIndex: graph.placement.zIndex,
              }}
            >
              <Graph3DCard
                annotations={graphAnnotations.filter((mark) => !isGraphDataAnnotation(mark)).filter((mark) => mark.graphId === graph.id)}
                scenePointers={scenePointers.filter((pointer) => pointer.sceneId === graph.id && (pointer.kind === 'laser' || showClassHighlights))}
                highlights={readableHighlights.flatMap((layer) => layer.strokes.filter((stroke) => stroke.graphId === graph.id && stroke.viewKey).map((stroke) => ({ ownerId: layer.userId, stroke })))}
                currentUserId={currentUserId}
                boardStrokes={strokesAbove(graph).filter((stroke) => stroke.source === 'highlighter')}
                graphPlacements={placements}
                boardProjection={boardProjection}
                canEraseOthers={canEraseOthers}
                onAddHighlight={onAddMyStroke}
                onEraseHighlight={onErasePeerStroke}
                annotationEditing={annotationEditing}
                tool={graph3DInteraction({
                  tool: tool ?? 'select',
                  attachment3D: attachment3D ?? 'view',
                  canWrite,
                  canHighlight,
                  hasVisibleSurface: sceneHasVisibleSurface(graph),
                }).annotationTool}
                attachment3D={graph3DInteraction({
                  tool: tool ?? 'select',
                  attachment3D: attachment3D ?? 'view',
                  canWrite,
                  canHighlight,
                  hasVisibleSurface: sceneHasVisibleSurface(graph),
                }).effectiveAttachment}
                plotInputOwner={graph3DInteraction({
                  tool: tool ?? 'select',
                  attachment3D: attachment3D ?? 'view',
                  canWrite,
                  canHighlight,
                  hasVisibleSurface: sceneHasVisibleSurface(graph),
                }).owner}
                annotationColor={annotationColor}
                annotationWidth={annotationWidth}
                onNoteTarget={() => onNoteTarget?.({ kind: 'graph3d', id: graph.id })}
                onAddAnnotation={onAddAnnotation}
                onEraseAnnotation={onEraseAnnotation}
                onScenePointer={onScenePointer}
                canHighlight={canHighlight}
                spec={graph}
                selected={selectedId === graph.id}
                canWrite={canWrite}
                zoom={zoom}
                onSelect={onSelect}
                onEdit={onEditScene3D}
                onRename={onRenameScene3D}
                remoteCamera={remoteCameras[graph.id] ?? null}
                canShareView={canShareScene3DView}
                onShareView={onShareScene3DView}
                onCameraChange={onScene3DCameraChange}
                onDelete={onDelete}
                onPreviewParameter={onPreviewScene3DParameter}
                onCommitParameter={onCommitScene3DParameter}
                onPreviewPlacement={onPreviewScene3DPlacement}
                onCommitPlacement={onCommitScene3DPlacement}
                onPreviewConstructions={onPreviewSceneConstructions}
                onCommitConstructions={onCommitSceneConstructions}
                onPreviewSliceValue={onPreviewScene3DSliceValue}
                onCommitSliceValue={onCommitScene3DSliceValue}
              />
            </div>
          )
        }

        if (!isGraphSpec(graph)) {
          // The spec is opaque (a newer kind), so its placement is read
          // defensively: it is enough to know where to put the notice.
          const placement = (graph as { placement?: Partial<GraphSpec['placement']> }).placement
          const width = placement?.width ?? 320
          const height = placement?.height ?? 200
          const zIndex = placement?.zIndex ?? 10
          return (
            <div
              key={graph.id}
              className="graph-card is-opaque"
              style={{
                width: `${width}px`,
                height: `${height}px`,
                transform: `translate3d(${position.x}px, ${position.y}px, 0) scale(${zoom})`,
                transformOrigin: 'top left',
                zIndex,
              }}
            >
              <p>
                This graph was created by a newer version of the app and cannot be shown here.
              </p>
            </div>
          )
        }

        const teacherView = sharedViews[graph.id] ?? graph.presentationView ?? graph.view
        const privateView = !canShareView && Boolean(localViews[graph.id])
        return (
          <div
            key={graph.id}
            className="graph-card-anchor"
            style={{
              transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
              zIndex: graph.placement.zIndex,
            }}
          >
            <GraphCard
              spec={{ ...graph, view: localViews[graph.id] ?? teacherView }}
              detachedFromSharedView={privateView}
              animateSharedView={!canShareView && !privateView && Boolean(sharedViews[graph.id] && sharedViews[graph.id] !== graph.presentationView)}
              onExploreView={!canShareView && onFollowView ? ()=>onPreviewView(graph.id,teacherView) : undefined}
              canShareView={canShareView}
              onShareView={onShareView}
              onFollowView={onFollowView}
              selected={selectedId === graph.id}
              canWrite={canWrite}
              zoom={zoom}
              tool={tool}
              attachment2D={attachment2D}
              annotationColor={annotationColor}
              annotationWidth={annotationWidth}
              onNoteTarget={() => onNoteTarget?.({ kind: 'graph2d', id: graph.id })}
              annotations={graphAnnotations.filter(isGraphDataAnnotation).filter((item) => item.graphId === graph.id)}
              myStrokes={(highlightMap[currentUserId]?.strokes ?? []).filter(
                (stroke) => stroke.graphId === graph.id,
              )}
              peerStrokes={readableHighlights
                .filter((layer) => layer.userId !== currentUserId)
                .flatMap((layer) =>
                  layer.strokes
                    .filter((stroke) => stroke.graphId === graph.id)
                    .map((stroke) => ({ userId: layer.userId, userName: layer.userName, stroke })),
                )}
              isHighlightActive={isHighlightActive}
              canHighlight={canHighlight}
              canEraseOthers={canEraseOthers}
              onErasePeerStroke={onErasePeerStroke}
              currentUserId={currentUserId}
              boardStrokes={privateView ? [] : strokesAbove(graph)}
              graphPlacements={placements}
              boardProjection={boardProjection}
              boardDrawing={boardDrawing}
              onAddAnnotation={onAddAnnotation}
              onEraseAnnotation={onEraseAnnotation}
              annotationEditing={annotationEditing}
              onUpdateMyStrokes={(strokes) => updateStrokesFor(graph.id, strokes)}
              onAddMyStroke={onAddMyStroke}
              onSelect={onSelect}
              onEdit={onEdit}
              onDelete={onDelete}
              onResetView={onResetView}
              onPreviewPlacement={onPreviewPlacement}
              onCommitPlacement={onCommitPlacement}
              onPreviewView={onPreviewView}
              onCommitView={onCommitView}
              onPreviewParameter={onPreviewParameter}
              onCommitParameter={onCommitParameter}
              onPreviewConstructions={onPreviewConstructions}
              onCommitConstructions={onCommitConstructions}
              canUndo={canUndo}
              canRedo={canRedo}
              undoLabel={undoLabel}
              redoLabel={redoLabel}
              onUndo={onUndo}
              onRedo={onRedo}
              conflict={conflicts[graph.id] ?? null}
              onDownloadDraft={onDownloadDraft ? () => onDownloadDraft(graph.id) : undefined}
              onResolveConflict={() => onResolveConflict(graph.id)}
              onDismissConflict={() => onDismissConflict(graph.id)}
            />
          </div>
        )
      })}
    </div>
  )
}
