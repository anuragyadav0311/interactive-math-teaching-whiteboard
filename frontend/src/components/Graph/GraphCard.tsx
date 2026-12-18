import type { BoardProjection, BoardStroke } from '../../graph/boardStrokes.ts'
import type { StrokeGraphPlacement } from '../../types/board.ts'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { InspectorFrame } from '../Inspector/InspectorFrame.tsx'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { clampCardSize, useCardDrag } from '../../graph/cardPlacement.ts'
import { visibleRuns } from '../../graph/clip.ts'
import { fitViewToContent } from '../../graph/fit.ts'
import { plotBoxFor } from '../../graph/scene.ts'
import { ExpandedView } from '../ExpandedView.tsx'
import { GRAPH_LIMITS } from '../../graph/limits.ts'
import { summariseGraph, viewRangeMode } from '../../graph/spec.ts'
import { sampleGraph } from '../../graph/sampler.ts'
import type {
  AnnotationDraft,
  GraphAnnotation,
  GraphConstruction,
  GraphSpec,
  GraphView,
} from '../../types/graph.ts'
import type { HighlightStroke } from '../../types/board.ts'
import { GraphAnnotationLayer } from './GraphAnnotationLayer.tsx'
import { GraphParameterControls } from './GraphParameterControls.tsx'
import { GraphCanvas } from './GraphCanvas.tsx'
import { Icon } from '../ui/Icon.tsx'
import {
  GraphBoundsHandles,
  GraphConstructionReadouts,
  GraphMathTools,
} from './GraphMathTools.tsx'
import {
  graph2DInteraction,
  type Attachment2D,
  type PrimaryTool,
} from '../../tools/drawingTools.ts'

interface GraphCardProps {
  spec: GraphSpec
  selected: boolean
  canWrite: boolean
  /** Board zoom, so screen deltas map back to scene units. */
  zoom: number
  /** The one tool chosen in the primary toolbar (M8.U4). */
  tool?: PrimaryTool
  /** Whether a gesture that starts here belongs to the graph or the board. */
  attachment2D?: Attachment2D
  /** Colour and width for new marks, chosen once in the primary toolbar. */
  annotationColor?: string
  annotationWidth?: number
  /** Durable marks on this graph. */
  annotations: readonly GraphAnnotation[]
  /** This participant's own ephemeral strokes, anchored to this graph. */
  myStrokes: readonly HighlightStroke[]
  /** Other participants' ephemeral strokes, anchored to this graph. */
  peerStrokes: readonly { userId: string; userName: string; stroke: HighlightStroke }[]
  /** True while the board is in highlighter mode. */
  isHighlightActive?: boolean
  canHighlight: boolean
  canEraseOthers?: boolean
  onErasePeerStroke?: (ownerId: string, strokeId: string) => void
  currentUserId?: string
  boardStrokes?: readonly BoardStroke[]
  graphPlacements?: StrokeGraphPlacement[]
  boardProjection?: BoardProjection
  boardDrawing?: boolean
  onAddAnnotation: (draft: AnnotationDraft) => void
  onEraseAnnotation: (annotationId: string) => void
  annotationEditing?: AnnotationEditing
  onUpdateMyStrokes: (strokes: HighlightStroke[]) => void
  onAddMyStroke?: (stroke: HighlightStroke) => void
  onSelect: (id: string) => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
  onResetView: (id: string) => void
  onPreviewPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onCommitPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onPreviewView: (id: string, view: GraphView) => void
  onCommitView: (id: string, view: GraphView) => void
  /** True when this viewer has its own window while a shared one exists. */
  detachedFromSharedView?: boolean
  canShareView?: boolean
  onShareView?: (id: string) => void
  onFollowView?: (id: string) => void
  onPreviewParameter: (id: string, name: string, value: number) => void
  onCommitParameter: (id: string, name: string, value: number) => void
  /** Math tools: preview locally, commit through the graph write path. */
  onPreviewConstructions: (id: string, constructions: GraphConstruction[]) => void
  onCommitConstructions: (id: string, constructions: GraphConstruction[]) => void
  /** Records this graph as the last drawing target, for the one Undo button. */
  onNoteTarget?: () => void
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  onUndo: () => void
  onRedo: () => void
  /** Set when the server refused this graph's last local write as stale. */
  conflict: string | null
  onResolveConflict: () => void
  onDismissConflict: () => void
}

const NO_ANNOTATION_EDITING: AnnotationEditing = {
  canManage: () => false, isPending: () => false, edit: () => {}, canUndo: () => false, canRedo: () => false,
  undo: () => {}, redo: () => {},
}

const MIN_WIDTH = 240
const MIN_HEIGHT = 180

/**
 * One graph on the board.
 *
 * The card is chrome around `GraphCanvas`: a header that doubles as the move
 * handle, the plot, a legend, and — only for a writer — parameter sliders and a
 * resize corner. Nothing here knows how a curve is drawn; it hands the spec down
 * and takes edits back up.
 */
export function GraphCard({
  spec,
  selected,
  canWrite,
  zoom,
  tool = 'select',
  attachment2D = 'graph',
  annotationColor: sharedColor = '#2563eb',
  annotationWidth: sharedWidth = 2,
  annotations,
  myStrokes,
  peerStrokes,
  canHighlight,
  canEraseOthers = false,
  onErasePeerStroke,
  currentUserId,
  boardStrokes = [],
  graphPlacements = [],
  boardProjection,
  boardDrawing,
  onAddAnnotation,
  onEraseAnnotation,
  annotationEditing = NO_ANNOTATION_EDITING,
  onUpdateMyStrokes,
  onAddMyStroke,
  onSelect,
  onEdit,
  onDelete,
  onResetView,
  onPreviewPlacement,
  onCommitPlacement,
  onPreviewView,
  onCommitView,
  detachedFromSharedView = false,
  canShareView = false,
  onShareView,
  onFollowView,
  onPreviewParameter,
  onCommitParameter,
  onPreviewConstructions,
  onCommitConstructions,
  onNoteTarget,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  conflict,
  onResolveConflict,
  onDismissConflict,
}: GraphCardProps) {
  const summary = summariseGraph(spec)
  const parameters = spec.definition.parameters

  /**
   * Gesture routing (M8.U4).
   *
   * The tool is chosen once in the primary toolbar. A gesture that starts on
   * this card belongs to the graph when the contextual attachment is "On graph"
   * and the tool has a graph form; the overlay then takes the pointer so a drag
   * draws instead of panning. Choosing "On board" makes the card click-through
   * and the same Pen stroke lands on Excalidraw in board coordinates.
   */
  const [sceneSize, setSceneSize] = useState<{ width: number; height: number } | null>(null)
  const [expanded, setExpanded] = useState(false)
  // The plot the card is actually drawing into. `placement` is the outer card,
  // and fitting against it is what made a fitted line come out at the wrong
  // angle: the axis margins were counted as drawing area.
  const plot = plotBoxFor(
    sceneSize ?? { width: spec.placement.width, height: spec.placement.height },
  )
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null)
  /*
    The card no longer carries the maths panel: the workspace inspector owns it,
    docked beside the board, so a card shows mathematics instead of a popover
    over its own plot. Opening the card's maths control asks the inspector for
    the Math category; closing the inspector closes the maths state with it.
  */
  const inspector = useInspector()
  const [inspectorTab, setInspectorTab] = useState<'style' | 'math' | 'view'>('math')
  const graphKey = `graph:${spec.id}`
  const inspectorOpen = inspector.request?.key === graphKey
  const mathOpen = inspectorOpen && inspectorTab === 'math'
  const setMathOpen = (next: boolean | ((open: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(mathOpen) : next
    if (value) {
      setInspectorTab('math')
      inspector.open({ key: graphKey, kind: 'graph-2d', title: summary, focusOnOpen: false })
    } else if (inspectorOpen) {
      inspector.close()
    }
  }
  const [selectedConstructionId, setSelectedConstructionId] = useState<string | null>(null)
  const selectedMark = annotations.find((mark) => mark.id === selectedMarkId)
  const canManageSelected = selectedMark && annotationEditing.canManage(selectedMark)
  const markKey = selectedMark ? `mark:${selectedMark.id}` : null
  const markInspectorOpen = markKey !== null && inspector.request?.key === markKey

  const interaction = graph2DInteraction({ tool, attachment2D, canWrite, canHighlight })
  const annotationMode = interaction.owner === 'annotation'
  const highlighting = annotationMode && interaction.annotationTool === 'highlight'
  const durableDrawing = canWrite && annotationMode && interaction.annotationTool !== null
  // View navigation is local to this client (graph view previews are not board
  // writes), so admitted read-only participants keep pan, zoom and inspect.
  const navigationCanvas = interaction.owner === 'canvas' && !boardDrawing
    && interaction.annotationTool !== 'highlight' && interaction.annotationTool !== 'laser'
  const interactiveCanvas = navigationCanvas
  const layerTool = interaction.annotationTool ?? 'select'
  /*
    Selecting a mark opens its inspector once. It does not take focus — the
    teacher's finger is on the mark — and dismissing the panel clears the
    selection instead of leaving a hidden object selected.
  */
  useEffect(() => {
    if (!markKey || !selectedMark) return
    if (inspector.request?.key === markKey) return
    // Tool settings is a deliberate panel: while it is open the mark's panel
    // waits (its Mark history chips act on this very selection), and returns
    // when the dock frees.
    if (inspector.request?.kind === 'tool') return
    if (!(interaction.owner === 'canvas' && tool === 'select')) return
    inspector.open({
      key: markKey,
      kind: 'annotation',
      title: 'Selected annotation',
      focusOnOpen: false,
    })
  }, [markKey, selectedMark, interaction.owner, tool, inspector])
  const annotationColor = sharedColor
  const annotationWidth = sharedWidth

  const drag = useCardDrag({
    id: spec.id,
    placement: spec.placement,
    zoom,
    canWrite,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    onSelect,
    onPreview: onPreviewPlacement,
    onCommit: onCommitPlacement,
  })

  const nudge = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canWrite) return
    const step = event.shiftKey ? 24 : 8
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()
    const placement = {
      x: Math.round(spec.placement.x + dx),
      y: Math.round(spec.placement.y + dy),
    }
    onPreviewPlacement(spec.id, placement)
    onCommitPlacement(spec.id, placement)
  }

  /**
   * Keyboard resize, matching the handle's `aria-label`.
   *
   * Without this the handle advertised "arrow keys with Shift to resize" while
   * offering no key handler at all — a promise a keyboard user could not keep.
   */
  const resizeByKeys = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canWrite) return
    const step = event.shiftKey ? 24 : 8
    let dw = 0
    let dh = 0
    if (event.key === 'ArrowLeft') dw = -step
    else if (event.key === 'ArrowRight') dw = step
    else if (event.key === 'ArrowUp') dh = -step
    else if (event.key === 'ArrowDown') dh = step
    else return
    event.preventDefault()
    const placement = {
      width: clampCardSize(spec.placement.width + dw, MIN_WIDTH),
      height: clampCardSize(spec.placement.height + dh, MIN_HEIGHT),
    }
    onPreviewPlacement(spec.id, placement)
    onCommitPlacement(spec.id, placement)
  }

  /** Zoom the window around its centre. Buttons, so it works without a wheel. */
  const zoomBy = (factor: number) => {
    const { xMin, xMax, yMin, yMax } = spec.view
    const centerX = (xMin + xMax) / 2
    const centerY = (yMin + yMax) / 2
    const halfX = ((xMax - xMin) / 2) * factor
    const halfY = ((yMax - yMin) / 2) * factor
    const view: GraphView = {
      ...spec.view,
      xMin: centerX - halfX,
      xMax: centerX + halfX,
      yMin: centerY - halfY,
      yMax: centerY + halfY,
    }
    onPreviewView(spec.id, view)
    onCommitView(spec.id, view)
  }

  /**
   * Frame everything that is drawn: the whole domain across, and the range the
   * curves actually occupy vertically. This is the "I cannot see the curve" fix,
   * and it needs no sampling in the renderer — it reuses the sampler.
   */
  const fitToCurves = () => {
    // Sample over the declared domain, not the current window: the sampler
    // follows the window now, so fitting to the visible range would compound on
    // the previous fit and drift further out every click.
    const domain = spec.definition.domain
    const sampled = sampleGraph(
      { ...spec, view: { ...spec.view, xMin: domain.min, xMax: domain.max } },
      spec.placement.width,
    )
    const yLimit = GRAPH_LIMITS.maxAbsYView
    const fitView = { ...spec.view, yMin: -yLimit, yMax: yLimit }
    let minY = Infinity
    let maxY = -Infinity
    for (const series of sampled.curves) {
      for (const run of visibleRuns(series.runs, fitView)) {
        for (const point of run.points) {
          if (point.y < minY) minY = point.y
          if (point.y > maxY) maxY = point.y
        }
      }
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
      onResetView(spec.id)
      return
    }
    // Fit against the *plot* inside the card, not the card: the axis margins are
    // not drawing area, and leaving them out is part of why the fitted window
    // was the wrong shape.
    const view = fitViewToContent({
      view: spec.view,
      content: { xMin: domain.min, xMax: domain.max, yMin: minY, yMax: maxY },
      plot,
      // Equal units per pixel by default, so `y = x` looks like 45° instead of
      // being squashed by a card that is wider than it is tall.
      equalScale: spec.view.lockAspect,
    })
    onPreviewView(spec.id, view)
    onCommitView(spec.id, view)
  }

  const handleViewPreview = (view: GraphView) => onPreviewView(spec.id, view)
  const handleViewCommit = (view: GraphView) => onCommitView(spec.id, view)

  /**
   * Graph-scoped undo/redo shortcut.
   *
   * It only fires when focus is inside this card, and it swallows the native
   * event so Excalidraw's document-level Cmd+Z never sees it. That is the whole
   * point of keeping a separate stack: a board undo must not revert a graph, and
   * a graph undo must not revert a stroke.
   */
  const handleHistoryKeys = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canWrite) return
    if (!event.metaKey && !event.ctrlKey) return
    const key = event.key.toLowerCase()
    const isUndo = key === 'z' && !event.shiftKey
    const isRedo = (key === 'z' && event.shiftKey) || key === 'y'
    if (!isUndo && !isRedo) return
    if (isUndo && !canUndo) return
    if (isRedo && !canRedo) return
    event.preventDefault()
    event.stopPropagation()
    // React's synthetic stopPropagation does not stop a listener bound on
    // `document`, which is where Excalidraw's shortcut handler lives.
    event.nativeEvent.stopImmediatePropagation()
    if (isUndo) onUndo()
    else onRedo()
  }

  const card = (
    <article
      className={[
        'graph-card',
        selected ? 'is-selected' : '',
        canWrite ? 'is-editable' : 'is-readonly',
      ]
        .filter(Boolean)
        .join(' ')}
      data-plot-input={interaction.owner}
      style={{
        width: `${spec.placement.width}px`,
        height: `${spec.placement.height}px`,
        transform: `scale(${zoom})`,
        transformOrigin: 'top left',
        zIndex: spec.placement.zIndex,
      }}
      aria-label={`Graph: ${summary}`}
      data-graph-id={spec.id}
      // The window and the inner plot, so a reader (or a test) can check the
      // mathematical transform without re-deriving it from tick label spacing.
      // `data-graph-view` is xMin,xMax,yMin,yMax in data units.
      data-graph-view={[spec.view.xMin, spec.view.xMax, spec.view.yMin, spec.view.yMax]
        .map((value) => Number(value.toPrecision(12)))
        .join(',')}
      data-graph-plot={`${plot.width},${plot.height}`}
      onKeyDown={handleHistoryKeys}
      onPointerDown={(event) => {
        // Selecting is a card action, not a board action.
        event.stopPropagation()
        onSelect(spec.id)
      }}
    >
      <header className="graph-card-header">
        <button
          type="button"
          className="graph-drag-handle"
          aria-label={`Move graph ${summary}. Use arrow keys to nudge.`}
          title={canWrite ? 'Drag to move, or use arrow keys' : 'Move unavailable'}
          disabled={!canWrite}
          onPointerDown={(event) => drag.start(event, 'move')}
          onPointerMove={drag.move}
          onPointerUp={drag.finish}
          onPointerCancel={drag.cancel}
          onLostPointerCapture={drag.cancel}
          onKeyDown={nudge}
        >
          <Icon name="grip" size={13} />
          <span className="graph-card-summary" title={summary}>{summary}</span>
        </button>

        <div className="graph-card-actions">
            {/*
              One square target per action, in the order they are reached while
              reading a graph: frame it, share or rejoin the room's window, make
              it bigger, then the maths and the object's own lifecycle. Labels
              stay in the accessible name and in the tooltip, so nothing here is
              discoverable only by its picture.
            */}
            <button
              type="button"
              className="graph-mini-btn is-icon"
              title={
                viewRangeMode(spec.view) === 'fixed'
                  ? 'This card has a fixed range; edit the bounds in the graph editor to change it'
                  : 'Fit the window to the curves'
              }
              aria-label="Fit graph to its curves"
              disabled={viewRangeMode(spec.view) === 'fixed'}
              onClick={fitToCurves}
            >
              <Icon name="fit" size={15} />
            </button>
            {/*
              Panning and Fit are local, so the room only sees a window when the
              host says so. Sharing is the one action that turns a private view
              into the class's view, and it is deliberately explicit.
            */}
            {canShareView && onShareView ? (
              <button
                type="button"
                className="graph-mini-btn is-icon"
                title="Show this window to everyone in the room"
                aria-label="Share graph view with the room"
                onClick={() => onShareView(spec.id)}
              >
                <Icon name="share" size={15} />
              </button>
            ) : null}
            {detachedFromSharedView && onFollowView ? (
              <button
                type="button"
                className="graph-mini-btn is-icon"
                title="Return to the window the host shared"
                aria-label="Follow the shared graph view"
                onClick={() => onFollowView(spec.id)}
              >
                <Icon name="follow" size={15} />
              </button>
            ) : null}
            <button
              type="button"
              className="graph-mini-btn is-icon"
              title="Expand the graph to fill the screen"
              aria-label="Expand the 2D graph to fill the screen"
              aria-pressed={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              <Icon name={expanded ? 'collapse' : 'expand'} size={15} />
            </button>
            <button
              type="button"
              className="graph-mini-btn is-icon"
              title="Mathematical constructions: integrals, areas, tangents, Riemann sums"
              aria-label="Math tools"
              aria-expanded={mathOpen}
              onClick={() => setMathOpen((open) => !open)}
            >
              <Icon name="function" size={15} />
            </button>
            {canWrite ? (
              <>
                <button
                  type="button"
                  className="graph-mini-btn is-icon"
                  title="Edit graph"
                  aria-label="Edit graph"
                  onClick={() => onEdit(spec.id)}
                >
                  <Icon name="pencil" size={15} />
                </button>
                <button
                  type="button"
                  className="graph-mini-btn is-icon is-danger"
                  title="Delete graph"
                  aria-label="Delete graph"
                  onClick={() => onDelete(spec.id)}
                >
                  <Icon name="trash" size={15} />
                </button>
                {/*
                  Edits to the graph object itself (move, resize, definition) keep
                  their own history; the toolbar's Undo covers drawing marks.
                */}
                <button
                  type="button"
                  className="graph-mini-btn is-icon"
                  title={canUndo && undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'}
                  aria-label={canUndo && undoLabel ? `Undo ${undoLabel}` : 'Undo graph edit'}
                  disabled={!canUndo}
                  onClick={onUndo}
                >
                  <Icon name="undo" size={15} />
                </button>
                <button
                  type="button"
                  className="graph-mini-btn is-icon"
                  title={canRedo && redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'}
                  aria-label={canRedo && redoLabel ? `Redo ${redoLabel}` : 'Redo graph edit'}
                  disabled={!canRedo}
                  onClick={onRedo}
                >
                  <Icon name="redo" size={15} />
                </button>
              </>
            ) : null}
          </div>
      </header>

      {/*
        A refused write is not a saved write. The strip stays until the teacher
        chooses, so the silent revert to the server's copy can never be mistaken
        for a successful save.
      */}
      {conflict ? (
        <div className="graph-conflict" role="alert" data-graph-conflict={spec.id}>
          <p className="graph-conflict-message">{conflict}</p>
          <div className="graph-conflict-actions">
            <button
              type="button"
              className="graph-mini-btn is-primary"
              onClick={onResolveConflict}
            >
              Use my version
            </button>
            <button type="button" className="graph-mini-btn" onClick={onDismissConflict}>
              Keep theirs
            </button>
          </div>
        </div>
      ) : null}

      <div className="graph-card-body">
        <div className="graph-zoom" role="group" aria-label="Zoom graph">
          <button
            type="button"
            className="graph-zoom-btn"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => zoomBy(0.8)}
          >
            <Icon name="plus" size={14} />
          </button>
          <button
            type="button"
            className="graph-zoom-btn"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => zoomBy(1.25)}
          >
            <Icon name="minus" size={14} />
          </button>
        </div>

        {/*
          Maths, appearance and window controls live in the workspace inspector,
          not in a popover over the plot: the card's job is to show mathematics.
          The panel is portalled into the one docked host, so no second
          properties panel can open beside it.
        */}
        {inspectorOpen && inspector.host
          ? createPortal(
            <InspectorFrame
              kind="2D graph"
              title={summary}
              tabs={[
                { id: 'style', label: 'Style' },
                { id: 'math', label: 'Math' },
                { id: 'view', label: 'View' },
              ]}
              active={inspectorTab}
              onTab={(id) => setInspectorTab(id as 'style' | 'math' | 'view')}
              onClose={() => { setMathOpen(false); setSelectedMarkId(null) }}
            >
              {inspectorTab === 'style' ? (
                <>
                  <p className="workspace-inspector-note">
                    Curve colours, dashes and visibility travel with the graph definition, so they
                    are edited beside the expressions rather than in two places.
                  </p>
                  {spec.definition.curves.length > 0 ? (
                    <ul className="graph-legend" aria-label="Plotted functions">
                      {spec.definition.curves.map((curve) => (
                        <li key={curve.id} className="graph-legend-item">
                          <span
                            className="graph-legend-swatch"
                            style={{ backgroundColor: curve.style.color, opacity: curve.visible ? 1 : 0.35 }}
                            aria-hidden="true"
                          />
                          <span>{curve.label?.trim() || `y = ${curve.expression}`}</span>
                          <span className="workspace-inspector-value">
                            {curve.visible ? `${curve.style.width}px` : 'hidden'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <button
                    type="button"
                    className="workspace-inspector-action"
                    disabled={!canWrite}
                    title={canWrite ? undefined : 'Read-only access: ask the host for edit permission'}
                    onClick={() => onEdit(spec.id)}
                  >
                    <Icon name="pencil" size={14} />
                    {canWrite ? 'Edit curves and colours' : 'Curves are read-only'}
                  </button>
                </>
              ) : null}
              {inspectorTab === 'math' ? (
                <>
                  <GraphMathTools
                    spec={spec}
                    open={mathOpen}
                    docked
                    readOnly={!canWrite}
                    selectedId={selectedConstructionId}
                    onSelect={setSelectedConstructionId}
                    onPreview={(list) => onPreviewConstructions(spec.id, list)}
                    onCommit={(list) => onCommitConstructions(spec.id, list)}
                    onClose={() => setMathOpen(false)}
                  />
                  <GraphParameterControls
                    parameters={parameters}
                    readOnly={!canWrite}
                    onChange={(parameter, value) => onPreviewParameter(spec.id, parameter.name, value)}
                    onCommit={(parameter, value) => onCommitParameter(spec.id, parameter.name, value)}
                  />
                </>
              ) : null}
              {inspectorTab === 'view' ? (
                <div className="graph-inspector-view">
                  <p className="workspace-inspector-note">
                    {viewRangeMode(spec.view) === 'fixed'
                      ? 'This window is fixed by its bounds. Change them in the graph editor.'
                      : 'The window follows the curves unless the graph pins it. Panning and pinching change it.'}
                  </p>
                  <button
                    type="button"
                    className="workspace-inspector-action"
                    disabled={viewRangeMode(spec.view) === 'fixed'}
                    onClick={fitToCurves}
                  >
                    <Icon name="fit" size={14} />
                    Fit to curves
                  </button>
                </div>
              ) : null}
            </InspectorFrame>,
            inspector.host,
          )
          : null}

        {markInspectorOpen && selectedMark && inspector.host
          ? createPortal(
            <InspectorFrame
              kind="Annotation"
              title={selectedMark.text?.trim() || 'Selected annotation'}
              tabs={[{ id: 'annotation', label: 'Annotation' }]}
              active="annotation"
              onTab={() => undefined}
              onClose={() => { setSelectedMarkId(null); inspector.close() }}
            >
              <AnnotationSelectionEditor
                key={selectedMark.id}
                mark={selectedMark}
                pending={annotationEditing.isPending(selectedMark.id)}
                readOnly={!canManageSelected}
                onEdit={annotationEditing.edit}
                onDelete={() => onEraseAnnotation(selectedMark.id)}
              />
            </InspectorFrame>,
            inspector.host,
          )
          : null}

        <GraphCanvas
          spec={spec}
          width={spec.placement.width}
          height={spec.placement.height - 76}
          onSceneSize={setSceneSize}
          interactive={interactiveCanvas}
          // Inspection is read-only, so a viewer keeps it: their card is
          // click-through, which leaves the keyboard as their only way to ask
          // "what is the value here?". Drawing mode takes the keys away.
          inspectable={!annotationMode && !boardDrawing}
          boardZoom={zoom}
          onViewPreview={interactiveCanvas ? handleViewPreview : undefined}
          onViewCommit={interactiveCanvas ? handleViewCommit : undefined}
          overlay={({ width, height, scale }) => (
            <>
            <GraphAnnotationLayer
              graphId={spec.id}
              view={spec.view}
              width={width}
              height={height}
              scale={scale}
              annotations={annotations}
              myStrokes={myStrokes}
              peerStrokes={peerStrokes}
              canAnnotate={durableDrawing}
              canHighlight={canHighlight}
              canEraseOthers={canEraseOthers}
              onErasePeerStroke={onErasePeerStroke}
              currentUserId={currentUserId}
              isHighlightActive={highlighting}
              tool={layerTool}
              color={annotationColor}
              strokeWidth={annotationWidth}
              onAdd={(draft) => {
                onNoteTarget?.()
                onAddAnnotation(draft)
              }}
              onErase={(id) => {
                onNoteTarget?.()
                onEraseAnnotation(id)
              }}
              selectedMarkId={interaction.owner === 'canvas' && tool === 'select' ? selectedMarkId : null}
              // Selection is read-only, so a viewer gets it too; an edit they make
              // is refused by the same authority that always guarded marks.
              selecting={interaction.owner === 'canvas' && tool === 'select'}
              onSelectMark={(id) => {
                if (id) onNoteTarget?.()
                setSelectedMarkId(id)
              }}
              onEditMark={(before, draft) => {
                onNoteTarget?.()
                annotationEditing.edit(before, draft)
              }}
              canManage={annotationEditing.canManage}
              onUpdateMyStrokes={onUpdateMyStrokes}
              onAddMyStroke={onAddMyStroke}
              boardStrokes={expanded ? [] : boardStrokes}
              graphPlacements={graphPlacements}
              boardProjection={expanded ? undefined : boardProjection}
            />
            <GraphBoundsHandles
              spec={spec}
              constructionId={mathOpen ? selectedConstructionId : null}
              width={width}
              height={height}
              scale={scale}
              canWrite={canWrite}
              onPreview={(list) => onPreviewConstructions(spec.id, list)}
              onCommit={(list) => onCommitConstructions(spec.id, list)}
            />
            </>
          )}
        />
      </div>

      <GraphConstructionReadouts spec={spec} />

      {spec.view.showLegend && spec.definition.curves.length > 0 ? (
        <ul className="graph-legend" aria-label="Plotted functions">
          {spec.definition.curves
            .filter((curve) => curve.visible)
            .map((curve) => (
              <li key={curve.id} className="graph-legend-item">
                <span
                  className="graph-legend-swatch"
                  style={{
                    backgroundColor: curve.style.color,
                    opacity: curve.style.dash === 'solid' ? 1 : 0.65,
                  }}
                  aria-hidden="true"
                />
                {curve.label?.trim() || `y = ${curve.expression}`}
              </li>
            ))}
        </ul>
      ) : null}

      {canWrite ? (
        <button
          type="button"
          className="graph-resize-handle"
          aria-label="Resize graph. Use arrow keys with Shift to resize."
          title="Drag to resize"
          onKeyDown={resizeByKeys}
          onPointerDown={(event) => drag.start(event, 'resize')}
          onPointerMove={drag.move}
          onPointerUp={drag.finish}
          onPointerCancel={drag.cancel}
          onLostPointerCapture={drag.cancel}
        />
      ) : null}
    </article>
  )

  // Same lift-out as the 3D card: inside the dialog the card fills the body
  // instead of keeping its board placement.
  return expanded ? (
    <ExpandedView
      label="Expanded graph"
      onClose={() => setExpanded(false)}
      laser={{ active: tool === 'laser', enabled: canHighlight }}
      canWrite={canWrite}
    >
      {card}
    </ExpandedView>
  ) : card
}

function AnnotationSelectionEditor({
  mark, pending, readOnly = false, onEdit, onDelete,
}: {
  mark: GraphAnnotation
  pending: boolean
  readOnly?: boolean
  onEdit: AnnotationEditing['edit']
  onDelete: () => void
}) {
  const [draft, setDraft] = useState<{ base: GraphAnnotation; color: string; width: number; text: string } | null>(null)
  const current = draft ?? { base: mark, color: mark.color, width: mark.width, text: mark.text ?? '' }
  const { color, width, text } = current
  const stale = Boolean(draft && draft.base.revision !== mark.revision)
  return (
    <form className="graph-toolstrip graph-annotation-selection" aria-label="Edit selected annotation"
      onSubmit={(event) => {
        event.preventDefault()
        if (readOnly || !draft || stale || pending || (mark.kind === 'text' && !text.trim())) return
        onEdit(draft.base, { id: mark.id, graphId: mark.graphId, kind: mark.kind, points: draft.base.points,
          color, width, text: mark.kind === 'text' ? text.trim() : undefined })
        setDraft(null)
      }}>
      {readOnly ? (
        <p className="workspace-inspector-note">Read-only mark: you can inspect its style and text but not change it.</p>
      ) : null}
      <label>Colour <input type="color" aria-label="Annotation colour" disabled={pending || readOnly} value={color}
        onChange={(event) => setDraft({ ...current, color: event.target.value })} /></label>
      <label>Width <input type="number" aria-label="Annotation width" disabled={pending || readOnly} min={0.5} max={40} step={0.5}
        value={width} onChange={(event) => setDraft({ ...current, width: event.target.valueAsNumber || 0.5 })} /></label>
      {mark.kind === 'text' && <label>Text <input aria-label="Edit annotation text" disabled={pending || readOnly} required maxLength={200}
        value={text} onChange={(event) => setDraft({ ...current, text: event.target.value })} /></label>}
      {!readOnly ? (
        <>
          <button type="submit" className="graph-mini-btn" disabled={!draft || stale || pending}>Apply</button>
          <button type="button" className="graph-mini-btn is-danger" disabled={pending} onClick={onDelete}>Delete mark</button>
        </>
      ) : null}
      {stale && !readOnly && (
        <span role="status">This mark changed in the room.{' '}
          <button type="button" className="graph-mini-btn" onClick={() => setDraft(null)}>Use latest values</button>
        </span>
      )}
    </form>
  )
}
