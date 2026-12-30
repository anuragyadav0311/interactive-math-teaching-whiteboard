import { normalizeSceneTitle } from '../graph3d/spec.ts'
import { InspectionPublisher, InspectionContext, PresentationContext, DEFAULT_PRESENTATION, type ClassroomPresentation, type ClassInspection } from '../store/classInspection.ts'
import {createJoinRecoveryGate} from '../store/joinRecoveryGate.ts'
import { equationContent } from '../store/equationContent.ts'
import { lessonWireBody } from '../store/lessonWire.ts'
import {PrivateDraftReview} from '../components/Classroom/PrivateDraftReview.tsx'
import {exportPrivateLesson} from '../store/privateLessonExport.ts'
import {layerNames,type RecoveryEvidence,type LayerName} from '../store/lessonRecoveryPlan.ts'
import type {LessonRecord} from '../types/lesson.ts'
import { createLessonIdentity } from '../store/lessonIdentity.ts'
import { LASER_TTL_MS, type ScenePointer } from '../graph3d/annotations3d.ts'
import { AnnotationHistory, type AnnotationOperation } from '../graph/annotationHistory.ts'
import { useDrawingTools } from '../tools/useDrawingTools.ts'
import {
  sceneHasVisibleSurface,
  toolDefinition,
  type PrimaryTool,
} from '../tools/drawingTools.ts'
import type { GraphAnnotation } from '../types/graph.ts'
import { viewportCoordsToSceneCoords } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ClassroomHeader } from '../components/Classroom/ClassroomHeader.tsx'
import {
  initialSidebarOpen,
  isWideViewport,
  parseStoredSidebarOpen,
  SIDEBAR_OPEN_STORAGE_KEY,
  SIDEBAR_DOCKED_MIN_WIDTH,
} from '../components/Classroom/classroomChrome.ts'
import { EndSessionDialog } from '../components/Classroom/EndSessionDialog.tsx'
import { LeaveBoardDialog } from '../components/Classroom/LeaveBoardDialog.tsx'
import { ExportBoardDialog } from '../components/Classroom/ExportBoardDialog.tsx'
import { ClearBoardDialog } from '../components/Classroom/ClearBoardDialog.tsx'
import { LessonSaveBanner } from '../components/Classroom/LessonSaveBanner.tsx'
import { PermissionPanel } from '../components/Classroom/PermissionPanel.tsx'
import { RoomPolicyDialog } from '../components/Classroom/RoomPolicyDialog.tsx'
import { ShareRoomDialog } from '../components/Classroom/ShareRoomDialog.tsx'
import { SiteHeader } from '../components/Classroom/SiteHeader.tsx'
import { EquationEditor } from '../components/Equation/EquationEditor.tsx'
import { GraphEditor } from '../components/Graph/GraphEditor.tsx'
import { AddGraphDialog } from '../components/Graph/AddGraphDialog.tsx'
import { BoardMathToolbar } from '../components/Whiteboard/BoardMathToolbar.tsx'
import { ToolInspector } from '../components/Classroom/ToolInspector.tsx'
import { InspectorDock, InspectorProvider } from '../components/Inspector/inspectorContext.tsx'
import ExcalidrawWrapper from '../components/Whiteboard/ExcalidrawWrapper.tsx'
import {
  WhiteboardSyncController,
  sceneFingerprint,
  type SceneElements,
} from '../components/Whiteboard/whiteboardSync.ts'
import type { PlacementIntent } from '../assistance/PublicPlacement.tsx'
import { RouterLink } from '../router/Link.tsx'
import { ROUTE_PATHS, navigateTo } from '../router/routes.ts'
import { ApiError, SessionChangedError, clearStoredAuthToken, getStoredAuthToken } from '../services/api.ts'
import { getSessionSnapshot, isSessionCurrent } from '../services/session.ts'
import {
  ClassroomWebSocketClient,
  type BoardSnapshotEvent,
  type HandRequest,
  type SocketConnectionStatus,
} from '../services/websocket.ts'
import {
  fetchLessonFile,
  hasBoundedLessonImageData,
  LESSON_IMAGE_ADMISSION_MESSAGE,
  imageFileIds,
  uploadLessonFile,
} from '../services/lessonFiles.ts'
import { LessonImageHydrator } from '../services/lessonImageHydration.ts'
import {
  cancelEndBackendRoom,
  confirmEndBackendRoom,
  prepareEndBackendRoom,
} from '../services/rooms.ts'
import { estimateBoardPageCount } from '../services/exportLesson.ts'
import type { PageRange } from '../services/exportLayout.ts'
import {
  downloadPdf,
  exportLessonToPdf,
  LessonExportError,
  type ExportScope,
} from '../services/exportLesson.ts'
import { normalizeRoomIdentifier } from '../store/classroomStore.ts'
import {
  clampSidebarWidth,
  parseStoredSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_STORAGE_KEY,
  widthFromDrag,
  widthFromKey,
} from '../store/classroomLayout.ts'
import { findOwnRequest, parseHandRequests } from '../store/handRequests.ts'
import {
  buildLessonPayload,
  canPersistLesson,
  lessonMatchesSavedCopy,
} from '../store/lessonPersistence.ts'
import { useLessonSync, type LessonScene } from '../store/useLessonSync.ts'
import { roomHasRecoveryMath, type RecoveryMath } from '../store/recoveryMath.ts'
import {
  applyCreatedGraph,
  applyLocalPatch,
  applyPlacement,
  applyServerGraph,
  canEditGraphs,
  findGraph,
  GraphCollectionOrder,
  removeGraph,
  resolveSnapshotGraphs,
} from '../store/graphs.ts'
import { Graph3DEditor } from '../components/Graph3D/Graph3DEditor.tsx'
import { prepareScene3DCommit, reconcileAppliedSceneAck, sceneNoopAckRevision } from '../graph3d/sceneWrites.ts'
import type { SceneCamera } from '../graph3d/spec.ts'
import type { Scene3DSpec } from '../graph3d/spec.ts'
import type { SceneConstruction } from '../graph3d/constructions.ts'
import {
  canRedo as canRedoGraph,
  canUndo as canUndoGraph,
  clearHistory,
  confirmHistoryReplay,
  dropGraphHistory,
  EMPTY_HISTORY,
  recordEntry,
  redo as redoGraph,
  redoLabel,
  undo as undoGraph,
  undoLabel,
  sameGraphContent,
  type GraphHistory,
  type GraphHistoryAction,
} from '../store/graphHistory.ts'
import { DEFAULT_VIEW } from '../graph/spec.ts'
import { withoutCurve } from '../graph/constructions.ts'
import {
  removeAnnotation,
  removeAnnotationsForGraph,
  upsertAnnotation,
} from '../graph/annotations.ts'
import {
  graphRevisionOf,
  isGraphSpec,
  isScene3DSpec,
  type AnyAnnotationDraft,
  type AnyGraphSpec,
  type AnyGraphAnnotation,
  type GraphConstruction,
  type GraphPlacement,
  type SceneAnnotation,
  type GraphSpec,
  type GraphView,
} from '../types/graph.ts'
import type { ScenePlacement } from '../graph3d/spec.ts'
import {
  decideStaleWrite, outstandingIntent, type CartesianIntent,
} from '../store/graphMerge.ts'
import {
  EMPTY_NOTICES,
  addNotice,
  clearNotices,
  dismissNotice,
  expireNotices,
  orderedNotices,
  type NoticeKind,
  type NoticeState,
} from '../store/notifications.ts'
import {
  pruneCursors,
  clearEraserTrails,
  type CursorPointer,
  retainOnlineCursors,
  CURSOR_SEND_INTERVAL_MS,
  upsertCursor,
  type CursorMap,
} from '../store/cursors.ts'
import { PlacementPreviews } from '../store/placementPreviews.ts'
import { keepTeachingPose, canRetractSameRevisionGraphPreview, retractSameRevisionScenePreview, TeachingViews, type PresentedSceneCamera } from '../store/teachingViews.ts'
import { useClassroom } from '../store/useClassroom.ts'
import { useTheme } from '../store/useTheme.ts'
import type {
  EquationObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../types/board.ts'

interface ClassroomPageProps {
  roomId: string
}

const HIGHLIGHT_COLORS = [
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Green', hex: '#22c55e' },
]

/** Most graph writes that can wait for the room's ack at once. */
function snapshotMath(payload: BoardSnapshotEvent['payload']): RecoveryMath {
  return {
    equations: payload.equations ?? [],
    graphs: payload.graphs ?? [],
    graphAnnotations: payload.graphAnnotations ?? [],
  }
}

const MAX_PENDING_GRAPH_ACKS = 24
/** A write with no ack by then is retransmitted once, then marked unconfirmed. */
const GRAPH_ACK_TIMEOUT_MS = 12_000

type CartesianWrite = CartesianIntent & { operationId: string; queued?: CartesianIntent }

type PendingGraphAck = {
  timer: number
  graphId: string
  operationId: string
  sentAt: number
  /** The exact frame that was sent, kept so a lost ack can be retransmitted. */
  spec: GraphSpec | Scene3DSpec
  baseRevision: number
  /** The revision the frame claimed; the optimistic copy sits at this + 1. */
  claim: number
  /** Which lifecycle frame this is: retransmit the same frame with the same id. */
  kind: 'update' | 'create' | 'delete'
  sceneHistoryLabel?: string
  restore?: boolean
  restoreDeletionId?: string
  baseGraphAnnotationRevision?: number
  commitHistory?: (operationId: string, annotationRevision?: number, graphObjectRevision?: number) => void
  /** One retransmission only: a second timeout is a real failure, not jitter. */
  retransmitted: boolean
}

type GraphAckDeps = {
  pending: { current: Map<string, PendingGraphAck> }
  send: (entry: PendingGraphAck) => void
  /** Give up an unconfirmed optimistic revision claim for one graph. */
  onUnconfirmed: (entry: PendingGraphAck) => void
}

/**
 * Handle one graph write that the room never acknowledged.
 *
 * The retransmission is the same frame — same operation id, same base revision
 * — so the room answers it as the duplicate it is instead of judging it a stale
 * write. If that answer never comes either, the copy stays exactly as the
 * author left it and only the assumed revision is given up.
 */
function expireGraphAck(operationId: string, deps: GraphAckDeps) {
  const entry = deps.pending.current.get(operationId)
  if (!entry) return
  if (!entry.retransmitted) {
    entry.retransmitted = true
    entry.sentAt = Date.now()
    entry.timer = window.setTimeout(
      () => expireGraphAck(operationId, deps),
      GRAPH_ACK_TIMEOUT_MS,
    )
    deps.send(entry)
    return
  }
  deps.pending.current.delete(operationId)
  deps.onUnconfirmed(entry)
}

/**
 * Remember one in-flight graph write until the room acknowledges it.
 *
 * Bounded by count and by time. A write whose ack never arrives makes exactly
 * one retransmission attempt; after that it is reported as unconfirmed rather
 * than silently forgotten.
 */
function trackGraphAck(
  operationId: string,
  entry: {
    graphId: string
    spec: GraphSpec | Scene3DSpec
    baseRevision: number
    claim: number
    kind?: 'update' | 'create' | 'delete'
    sceneHistoryLabel?: string
    restore?: boolean
    restoreDeletionId?: string
    baseGraphAnnotationRevision?: number
    commitHistory?: PendingGraphAck['commitHistory']
  },
  deps: GraphAckDeps,
) {
  const pending = deps.pending.current
  if (pending.size >= MAX_PENDING_GRAPH_ACKS) {
    let oldestKey: string | null = null
    let oldestAt = Number.POSITIVE_INFINITY
    for (const [key, item] of pending) {
      if (item.sentAt < oldestAt) {
        oldestAt = item.sentAt
        oldestKey = key
      }
    }
    if (oldestKey !== null) {
      const dropped = pending.get(oldestKey)
      if (dropped) window.clearTimeout(dropped.timer)
      pending.delete(oldestKey)
      if (dropped && isGraphSpec(dropped.spec) && dropped.kind === 'update') deps.onUnconfirmed(dropped)
    }
  }
  const timer = window.setTimeout(
    () => expireGraphAck(operationId, deps),
    GRAPH_ACK_TIMEOUT_MS,
  )
  pending.set(operationId, {
    timer,
    graphId: entry.graphId,
    operationId,
    sentAt: Date.now(),
    spec: entry.spec,
    baseRevision: entry.baseRevision,
    claim: entry.claim,
    kind: entry.kind ?? 'update',
    sceneHistoryLabel: entry.sceneHistoryLabel,
    restore: entry.restore,
    restoreDeletionId: entry.restoreDeletionId,
    baseGraphAnnotationRevision: entry.baseGraphAnnotationRevision,
    commitHistory: entry.commitHistory,
    retransmitted: false,
  })
}

/** Render-time projection of the graph undo stack. */
function historyView(history: GraphHistory) {
  return {
    canUndo: canUndoGraph(history),
    canRedo: canRedoGraph(history),
    undoLabel: undoLabel(history),
    redoLabel: redoLabel(history),
  }
}

// HTTP access refusals map to distinct room states; any other failure stays a
// retryable load error and keeps an already loaded room on screen.
const ROOM_ACCESS_STATUS_STATES: Readonly<
  Record<number, 'not_found' | 'forbidden'>
> = {
  404: 'not_found',
  403: 'forbidden',
}

const readSceneViewportAspects = () => Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('[data-graph3d-card]')].flatMap((card) => {
      const canvas = card.querySelector('.graph3d-viewport')
      const bounds = canvas?.getBoundingClientRect()
      return card.dataset.graph3dCard && bounds && bounds.height > 0
        ? [[card.dataset.graph3dCard, bounds.width / bounds.height]] : []
    }),
  )

export function ClassroomPage({ roomId }: ClassroomPageProps) {
  const {
    currentUser,
    isAuthenticated,
    authReady,
    authState,
    retryAuth,
    getRoomByCode,
    refreshRoom,
    setParticipantWritePermission,
    setParticipantHighlightPermission,
    grantParticipantAccess,
    revokeAllParticipantWrite,
    addDemoParticipant,
    removeRoomMember,
    admitMember,
    admitAllWaiting,
    evictLocalMember,
    markRoomEnded,
    applyRoomPresence,
    applyPermissionEvent,
    applyViewerSnapshot,
  } = useClassroom()

  const { theme } = useTheme()
  const normalizedRoomId = normalizeRoomIdentifier(roomId)
  const room = getRoomByCode(normalizedRoomId)

  // Canvas-first: People starts closed on every width unless the user chose to
  // keep it open on a wide screen. Below 900px it is an overlay, so a stored
  // preference does not apply there.
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    try {
      return initialSidebarOpen(
        isWideViewport(),
        parseStoredSidebarOpen(window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY)),
      )
    } catch {
      return false
    }
  })
  // Crossing the docked breakpoint keeps that promise: a window shrunk below it
  // must not leave the overlay parked over the board. Growing back does not force
  // the roster open — that is the teacher's choice, and springing it open would
  // shift the board under a stroke someone is already drawing.
  useEffect(() => {
    const query = window.matchMedia(`(min-width: ${SIDEBAR_DOCKED_MIN_WIDTH}px)`)
    const apply = (event: MediaQueryListEvent) => {
      if (!event.matches) setIsSidebarOpen(false)
    }
    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [])
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      return parseStoredSidebarWidth(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY))
    } catch {
      return SIDEBAR_DEFAULT_WIDTH
    }
  })
  // Distraction-free board: the header is hidden and the toolbar floats.
  const [isFocusMode, setIsFocusMode] = useState(false)
  // Native board selection yields the properties panel to Excalidraw's own.
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [isClearBoardOpen, setIsClearBoardOpen] = useState(false)
  const [isPolicyOpen, setIsPolicyOpen] = useState(false)
  const [isEndDialogOpen, setIsEndDialogOpen] = useState(false)
  const [endedByName, setEndedByName] = useState('')
  // Non-empty while the host is finalizing the end: the board freezes at once
  // so no participant keeps editing a room the server will refuse to persist.
  const [endingByName, setEndingByName] = useState('')
  const [removedByName, setRemovedByName] = useState('')
  const [roomLoadState, setRoomLoadState] = useState<
    'idle' | 'loading' | 'ready' | 'not_found' | 'forbidden' | 'error'
  >(() => (authState === 'loading' ? 'loading' : 'idle'))
  const [roomLoadMessage, setRoomLoadMessage] = useState('')
  const [roomRetryTick, setRoomRetryTick] = useState(0)

  /**
   * This client's own window on each 2D graph.
   *
   * Panning, zooming, Fit and inspection are ways of *looking*, not edits to
   * shared mathematics, so they live here and never reach the socket. Before
   * this, a hundred wheel ticks produced a hundred full graph writes, each with
   * a new revision — which is what made an unrelated edit on another device
   * look like a conflict.
   */
  const [localViews, setLocalViews] = useState<Record<string, GraphView>>({})
  /** The last window the host shared, per graph, so "Follow" has something to return to. */
  const [sharedViews, setSharedViews] = useState<Record<string, GraphView>>({})
  // Scoped to this authenticated graph lifecycle, independent of durable windows.
  const graphPreviewBases = useRef(new Map<string,number>())

  /**
   * Writes the server refused as stale and that could not be rebased, kept so
   * the author can recover them. `lastCommittedGraphRef` cannot hold these: it
   * tracks the last state that *reached* the server, and adopting the server's
   * copy overwrites it. That is why "Use my version" used to do nothing.
   */
  const [rejectedDrafts, setRejectedDrafts] = useState<Record<string, CartesianIntent>>({})

  const [notices, setNotices] = useState<NoticeState>(EMPTY_NOTICES)

  const notify = useCallback(
    (message: string, kind: NoticeKind = 'status', dedupeKey?: string) => {
      setNotices((prev) => addNotice(prev, { kind, message, dedupeKey }, Date.now()))
    },
    [],
  )

  const dismissNoticeById = useCallback((id: string) => {
    setNotices((prev) => dismissNotice(prev, id))
  }, [])

  // Retire notices whose lifetime has run out. A data-loss warning has no
  // lifetime, so this can never hide an unresolved problem.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNotices((prev) => expireNotices(prev, Date.now()))
    }, 1_000)
    return () => window.clearInterval(timer)
  }, [])
  // Pending hand raises for this room. Server-owned; this is a mirror only.
  const [handRequests, setHandRequests] = useState<HandRequest[]>([])
  // Other participants' cursors. Ephemeral and local: never persisted.
  const [cursors, setCursors] = useState<CursorMap>({})
  const [presentation,setPresentation] = useState<ClassroomPresentation>(DEFAULT_PRESENTATION)
  const presentationRef=useRef(DEFAULT_PRESENTATION)
  const [markPreviews,setMarkPreviews]=useState<Record<string,{mark:AnyGraphAnnotation;receivedAt:number}>>({})
  const previewLastSent=useRef(0)
  const previewGraphSent=useRef<string|null>(null)
  const clearMarkPreview=(id:string,graphId?:string)=>{
    setMarkPreviews(previous=>{
      if(!previous[id] || (graphId && previous[id].mark.graphId!==graphId))return previous
      const next={...previous};delete next[id];return next
    })
  }
  const adoptClassPresentation=(value:ClassroomPresentation, ownerId:string)=>{
    if(!value || typeof value.hideParticipantCursors!=='boolean' || !Number.isSafeInteger(value.revision) ||
       !(value.expandedGraphId===null || typeof value.expandedGraphId==='string') ||
       value.revision<presentationRef.current.revision)return
    presentationRef.current=value;setPresentation(value)
    if(value.hideParticipantCursors)setCursors(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>id===ownerId)))
  }
  const clearClassPresentation=()=>{
    presentationRef.current=DEFAULT_PRESENTATION;previewGraphSent.current=null;setPresentation(DEFAULT_PRESENTATION);setCursors({});setMarkPreviews({})
  }
  const [connectionStatus, setConnectionStatus] =
    useState<SocketConnectionStatus>('disconnected')
  const [socketAuthRequired, setSocketAuthRequired] = useState(false)
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false)
  const [leaveBusy, setLeaveBusy] = useState(false)
  const [draftUnavailable,setDraftUnavailable]=useState(false)
  const [leaveError, setLeaveError] = useState('')


  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null)
  // One tool for the board, 2D graphs and 3D scenes (M8.U4).
  const {
    tool,
    setTool,
    attachment2D,
    setAttachment2D,
    attachment3D,
    setAttachment3D,
    color: annotationColor,
    setColor: setAnnotationColor,
    width: annotationWidth,
    setWidth: setAnnotationWidth,
    lastTarget,
    noteTarget,
    selectedGraph,
    setSelectedGraph,
  } = useDrawingTools()
  // The stored 3D attachment is preserved across transient or incompatible
  // tools; the effective attachment falls back to view without rewriting it.
  // The highlighter is now one of the shared tools; the overlay reads it as before.

  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0].hex)
  const [highlightWidth, setHighlightWidth] = useState(14)
  const [showClassHighlights, setShowClassHighlights] = useState(true)
  const [highlightMap, setHighlightMap] = useState<HighlightLayerMap>({})
  // Remote laser trails in board-scene coordinates (owner issue 21). Kept
  // separate from highlight visibility: hiding others' highlights (C-16) never
  // hides the shared pointer, which is a transient live signal.
  const [remoteLaserTrails, setRemoteLaserTrails] = useState<import('../components/Whiteboard/laserCoordinates.ts').RemoteLaserTrail[]>([])
  const hasRemoteLaser = remoteLaserTrails.length > 0
  useEffect(() => {
    if (!hasRemoteLaser) return
    const timer = window.setInterval(() => {
      setRemoteLaserTrails((current) => {
        const live = current.filter((trail) => trail.points.some((point) => Date.now() - point.at < 1000))
        return live.length === current.length ? current : live
      })
    }, 250)
    return () => window.clearInterval(timer)
  }, [hasRemoteLaser])
  const [equations, setEquations] = useState<EquationObject[]>([])
  const [isEquationEditorOpen, setIsEquationEditorOpen] = useState(false)
  const [editingEquation, setEditingEquation] = useState<EquationObject | null>(null)
  const [graphs, setGraphs] = useState<AnyGraphSpec[]>([])
  /**
   * Durable marks over graphs, for the whole room. Each card filters its own.
   *
   * Separate from `graphs` because a mark is append/remove-only and must not
   * compete with a spec's `baseRevision` — see `backend/app/graphs/annotations.py`.
   */
  const [inspectionEpoch,setInspectionEpoch]=useState(0)
  const [inspection,setInspection]=useState<ClassInspection|null>(null)
  const [inspectionPublisher]=useState(()=>new InspectionPublisher())
  const inspectionExpiry=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  useEffect(()=>{
    const retire=()=>inspectionPublisher.clear(true)
    const visibility=()=>{if(document.visibilityState==='hidden')retire()}
    window.addEventListener('blur',retire)
    document.addEventListener('visibilitychange',visibility)
    return()=>{window.removeEventListener('blur',retire);document.removeEventListener('visibilitychange',visibility);inspectionPublisher.clear(false)}
  },[inspectionPublisher])
  const [scenePointers, setScenePointers] = useState<Record<string, ScenePointer & { expires: number }>>({})
  const [graphAnnotations, setGraphAnnotations] = useState<AnyGraphAnnotation[]>([])
  const annotationHistory = useRef(new AnnotationHistory())
  const [, refreshAnnotationHistory] = useState(0)
  const annotationSocket = useRef({ lease: '', sequence: 0 })
  const annotationVersions = useRef(new Map<string, number>())
  const deletedAnnotationTargets = useRef(new Set<string>())
  const pendingAnnotationActions = useRef(new Map<number, AnnotationOperation>())

  const [isGraphEditorOpen, setIsGraphEditorOpen] = useState(false)
  const [isAddGraphOpen, setIsAddGraphOpen] = useState(false)
  const [editingGraphId, setEditingGraphId] = useState<string | null>(null)
  const [isScene3DEditorOpen, setIsScene3DEditorOpen] = useState(false)
  /**
   * Cameras the host has shared, keyed by graph.
   *
   * A nonce rather than the camera alone, so sharing the *same* pose twice still
   * re-applies it — a participant who drifted away and is told "look here" again
   * should move.
   */
  /**
   * The camera each 3D card is currently looking through.
   *
   * A ref rather than state: it changes on every orbit frame and nothing renders from
   * it. Its only consumer is the PDF export, which wants to print what this user is
   * looking at rather than the camera the scene was saved with.
   */
  const liveSceneCameras = useRef<Record<string, SceneCamera>>({})
  const [remoteCameras, setRemoteCameras] = useState<
    Record<string, PresentedSceneCamera>
  >({})
  const [editingScene3DId, setEditingScene3DId] = useState<string | null>(null)
  const [selectedGraphId, setSelectedGraphId] = useState<string | null>(null)

  /**
   * Graph undo/redo lives entirely outside Excalidraw's history, so a board
   * undo never reverts a graph and a graph undo never reverts a stroke. The ref
   * holds the stack; the counter is only what makes the buttons re-render.
   */
  const graphHistoryRef = useRef<GraphHistory>(EMPTY_HISTORY)
  /**
   * The stack lives in the ref so the socket callbacks always see the current
   * one instead of a captured copy. This state is the render-time projection of
   * it — reading the ref during render is what React forbids.
   */
  const [graphHistoryView, setGraphHistoryView] = useState(() => historyView(EMPTY_HISTORY))
  const syncGraphHistoryView = useCallback(() => {
    setGraphHistoryView(historyView(graphHistoryRef.current))
  }, [])

  /**
   * Last committed content per graph, so undo restores the state *before* a
   * gesture rather than the preview frame the gesture ended on. A drag mutates
   * `graphs` without a revision bump; without this map, undoing a move would
   * restore the moved position.
   */
  const lastCommittedGraphRef = useRef<Map<string, AnyGraphSpec>>(new Map())

  /**
   * The write this client believes is the room's current copy, per graph.
   *
   * For Cartesian writes only confirmed room copies and exact acknowledgements
   * advance this baseline. The separate scene path retains its own convergence
   * and optimistic revision rules.
   */
  const lastServerGraphRef = useRef<Map<string, AnyGraphSpec>>(new Map())

  // One outstanding Cartesian full-spec write per card; an unconfirmed
  // revision could instead belong to somebody else's simultaneous edit.
  const pendingWritesRef = useRef(new Map<string, CartesianWrite>())
  // A request follows only this exact local gesture. Dropping its write on
  // stale/conflict, timeout, room change, deletion or Clear also cancels Undo.
  // Never serialize history or introduce a cycle into a recoverable draft.
  const undoOnCartesianAck = useRef(new WeakMap<CartesianIntent, GraphHistory>())

  /**
   * GRAPH_UPDATED writes awaiting the room's acknowledgement, oldest first and
   * bounded. The server does not echo a sender's own broadcast, so this map is
   * the only record that a write is still in flight; an ack, a refusal or the
   * timeout removes the entry. The cap is what keeps a dead socket from
   * accumulating writes forever: the oldest pending write is dropped (its spec
   * stays in the graph list untouched) to make room for the newest.
   */
  const pendingGraphAcksRef = useRef<Map<string, PendingGraphAck>>(new Map())
  const graphCollectionOrder = useRef(new GraphCollectionOrder())
  /**
   * Graphs whose last local write the server refused as stale. Kept until the
   * teacher chooses what to do, because a refused write is not a saved one.
   */
  const [graphConflicts, setGraphConflicts] = useState<Record<string, string>>({})

  const forgetPendingGraphUpdates = useCallback((id: string) => {
    for (const [operationId, entry] of pendingGraphAcksRef.current) {
      if (entry.graphId !== id || entry.kind !== 'update') continue
      window.clearTimeout(entry.timer)
      pendingGraphAcksRef.current.delete(operationId)
    }
    pendingWritesRef.current.delete(id)
    setRejectedDrafts(prev => { const rest = { ...prev }; delete rest[id]; return rest })
    setGraphConflicts(prev => { const rest = { ...prev }; delete rest[id]; return rest })
    setNotices((prev) => clearNotices(prev, (notice) => notice.dedupeKey === `scene-ack:${id}` || notice.dedupeKey === `conflict:${id}`))
  }, [setNotices, setRejectedDrafts, setGraphConflicts])

  /**
   * Seed the committed snapshot for a graph the first time it appears.
   *
   * A graph can enter the board from a lesson restore, a room snapshot or a
   * create; only the first two bypass `recordGraphEdit`. Seeding on first
   * appearance captures the state *before* any drag, and a drag preview keeps
   * the same id, so it never overwrites the seed mid-gesture.
   */
  useEffect(() => {
    for (const graph of graphs) {
      if (!lastCommittedGraphRef.current.has(graph.id)) {
        lastCommittedGraphRef.current.set(graph.id, graph)
      }
      if (!lastServerGraphRef.current.has(graph.id)) {
        lastServerGraphRef.current.set(graph.id, graph)
      }
    }
  }, [graphs])

  /** Adopt a spec the server sent, and stop offering an undo that no longer applies. */
  const adoptServerGraph = useCallback((update: AnyGraphSpec, force = false) => {
    const incoming = keepTeachingPose(lastServerGraphRef.current.get(update.id), update)
    setGraphs((prev) => applyServerGraph(prev, incoming, { force }))
    // Somebody else changed this graph, so "undo my last edit to it" no longer
    // describes a state the teacher can meaningfully restore.
    graphHistoryRef.current = dropGraphHistory(graphHistoryRef.current, incoming.id)
    lastCommittedGraphRef.current.set(incoming.id, incoming)
    lastServerGraphRef.current.set(incoming.id, incoming)
    syncGraphHistoryView()
  }, [syncGraphHistoryView])

  const sidebarId = useId()


  const sidebarToggleRef = useRef<HTMLButtonElement | null>(null)
  const lastCursorSentRef = useRef(0)
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [teachingViews] = useState(() => new TeachingViews())
  const [, renderPlacement] = useState(0)
  const [placements] = useState(() => new PlacementPreviews(() => renderPlacement(i => i+1)))
  const resizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null)

  // Remember the roster width between visits.
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth))
    } catch {
      // Private mode: the width still applies for this session.
    }
  }, [sidebarWidth])

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    resizeStartRef.current = { startX: event.clientX, startWidth: sidebarWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current
    if (!start) return
    setSidebarWidth(widthFromDrag(start.startWidth, start.startX, event.clientX))
  }

  const handleResizePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    resizeStartRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Capture may already be gone if the pointer left the window.
    }
  }

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = widthFromKey(sidebarWidth, event.key)
    if (next === null) return
    event.preventDefault()
    setSidebarWidth(clampSidebarWidth(next))
  }

  // Deliberately in-page only: requesting browser fullscreen moved the whole
  // document into a separate macOS Space/window, which is disruptive in a
  // classroom. Hiding the chrome here gives the same focus without that.
  const enterFocusMode = useCallback(() => {
    setIsFocusMode(true)
    // Start with nothing but the board; the options menu reveals the roster.
    setIsSidebarOpen(false)
  }, [setIsFocusMode, setIsSidebarOpen])

  const exitFocusMode = useCallback(() => {
    setIsFocusMode(false)
  }, [setIsFocusMode])

  useEffect(() => {
    if (!isFocusMode) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (document.querySelector('dialog[open]')) return
      exitFocusMode()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isFocusMode, exitFocusMode])

  /**
   * Share this participant's pointer. Throttled here rather than in the client
   * so the interval is visible next to the board code that drives it.
   */
  const handlePointerUpdate = (pointer: CursorPointer) => {
    const client = wsClientRef.current
    if (!isAuthenticated || !client || myAdmissionStatus !== 'ADMITTED' || connectionStatus !== 'connected') return
    if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y) || (presentationRef.current.hideParticipantCursors && !isHostView)) return
    clearTimeout(cursorTimer.current)
    const send = () => {
      if (wsClientRef.current !== client) return
      lastCursorSentRef.current = Date.now()
      if(!presentationRef.current.hideParticipantCursors || isHostView) client.sendCursorMove(pointer.x, pointer.y, pointer.graphId, pointer.erasing)
    }
    const wait = CURSOR_SEND_INTERVAL_MS - (Date.now() - lastCursorSentRef.current)
    if (wait <= 0) send()
    else cursorTimer.current = setTimeout(send, wait)
  }

  // Cursors go stale silently when someone closes their laptop, so idle entries
  // are swept on a timer rather than waiting for a "leave" frame.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now=Date.now()
      setCursors((prev) => pruneCursors(prev, now))
      setMarkPreviews(prev=>{
        const entries=Object.entries(prev).filter(([,entry])=>now-entry.receivedAt<1600)
        return entries.length===Object.keys(prev).length?prev:Object.fromEntries(entries)
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const toggleSidebar = useCallback(() => {
    setIsSidebarOpen((open) => {
      const next = !open
      try {
        window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, String(next))
      } catch {
        // Storage is optional; the in-memory state is still correct.
      }
      return next
    })
  }, [])

  const closeSidebar = useCallback(() => {
    setIsSidebarOpen(false)
    try {
      window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, 'false')
    } catch {
      // Storage is optional; the in-memory state is still correct.
    }
    // Return focus to the control that opened it, so dismissing the panel never
    // strands a keyboard user.
    sidebarToggleRef.current?.focus()
  }, [setIsSidebarOpen])

  // Escape dismisses the roster only when it is an overlay. On wide screens the
  // panel is docked, and Escape belongs to Excalidraw (cancel the current draw).
  useEffect(() => {
    if (!isSidebarOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (document.querySelector('dialog[open]')) return
      if (window.matchMedia(`(min-width: ${SIDEBAR_DOCKED_MIN_WIDTH}px)`).matches) return
      event.preventDefault()
      closeSidebar()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isSidebarOpen, closeSidebar])

  const excalidrawApiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const [syncController] = useState(() => new WhiteboardSyncController())
  const wsClientRef = useRef<ClassroomWebSocketClient | null>(null)
  const recoveryEvidenceRef=useRef<RecoveryEvidence|undefined>(undefined)
  const nativeJoinGenerationRef = useRef(0)
  const nativeJoinReadyRef = useRef(false)
  const nativeSnapshotAppliedRef = useRef(false)
  const nativeWriterAllowedRef = useRef(false)
  const resumeNativeJoinRef = useRef<() => void>(() => {})
  const pendingSnapshotRef = useRef<unknown[] | null>(null)
  const pendingSnapshotMetaRef = useRef<{
    stateLost: boolean
    epoch?: string
    serverVersion?: number
  } | null>(null)
  const [desync, setDesync] = useState<{
    kind: 'lost' | 'conflict'
    serverElements: unknown[]
    serverVersion: number
    math?: RecoveryMath
  } | null>(null)

  const currentMember = room?.members.find((member) => member.userId === currentUser.id)
  const activeRoomCode = room?.roomCode ?? null
  useEffect(() => { setRemoteLaserTrails([]) }, [activeRoomCode])
  useEffect(() => {
    if (connectionStatus !== 'connected') setRemoteLaserTrails([])
  }, [connectionStatus])
  const isRoomActive = room?.active ?? false
  const myAdmissionStatus = currentMember?.admissionStatus ?? null

  const isHostView = currentMember?.isHost ?? false
  const canViewerWrite = isHostView || Boolean(currentMember?.permissions.canWrite)
  const canViewerHighlight =
    isHostView || Boolean(currentMember?.permissions.canHighlight)
  useEffect(() => {
    if ((tool === 'laser' || tool === 'highlighter') && !canViewerHighlight ||
        tool === 'eraser' && !canViewerHighlight && !canViewerWrite ||
        !['select', 'hand', 'laser', 'highlighter', 'eraser'].includes(tool) && !canViewerWrite) setTool('select')
  }, [tool, canViewerWrite, canViewerHighlight, setTool])

  // Durable lessons are host-only (`docs/lessons.md`). A participant never
  // enters this path: the gate is the same fact the server checks, so no control
  // is offered that could only be refused.
  const canPersist = canPersistLesson({
    isAuthenticated,
    isOwner: Boolean(room && room.ownerId === currentUser.id),
  })

  /**
   * Wait for the live board before deciding whether to restore the saved copy.
   *
   * The server sends a snapshot first, then changes observed during initial
   * delivery, then confirms their revisions. A timeout does not prove emptiness.
   */
  const [settledScope, setSettledScope] = useState<string | null>(null)
  const [assistanceClearEpoch, setAssistanceClearEpoch] = useState(0)
  // Origin-only, bounded ordinary operation identities. No private job/source
  // is attached to board data, other tabs, or the normal save channel.
  const assistanceIntents=useRef(new Map<string,PlacementIntent&{room:string;owner:string}>())

  const liveStateSettled = settledScope === JSON.stringify([currentUser.id, activeRoomCode])

  // Equations are React state but autosave runs from timers, so the latest value
  // has to be readable outside the render that produced it.
  const equationsRef = useRef<EquationObject[]>(equations)
  // Same reasoning for graphs: `getScene` is called from a timer, not a render.
  const graphsRef = useRef<AnyGraphSpec[]>(graphs)
  // And for annotations, which the socket and the autosave both read.
  const graphAnnotationsRef = useRef<AnyGraphAnnotation[]>(graphAnnotations)
  // Ids already published to the live room in this epoch. Publishing twice is a
  // GRAPH_EXISTS error, and the restore path can legitimately run twice (React
  // invokes mount effects twice in development), so it is made idempotent here
  // rather than relying on the caller running once.
  const publishedGraphIdsRef = useRef<Set<string>>(new Set())

  /**
   * Graph ids the room deleted in this epoch. Nothing republishes them: a
   * reconnect, a lesson restore and a cold-restart recovery all publish our own
   * work, and undoing somebody else's delete is not part of that.
   */
  const deletedGraphIdsRef = useRef<Set<string>>(new Set())
  /**
   * Annotation ids already published to the live room in this epoch.
   *
   * The same restart logic as graphs: a new epoch means the server forgot the
   * room, so the marks have to be pushed again. The server is idempotent on the
   * id, but re-sending 2 000 marks on every snapshot would not be.
   */
  const publishedAnnotationIdsRef = useRef<Set<string>>(new Set())
  const roomEpochRef = useRef<string | null>(null)
  /**
   * Files the server already holds. Hydrated files are recorded so a restore
   * does not immediately re-upload what it just downloaded.
   */
  const storedLessonFilesRef = useRef<Set<string>>(new Set())
  const pendingLessonRestoreRef = useRef<{scene:LessonScene;layers:readonly LayerName[]}|null>(null)
  const pendingClearRef = useRef<{
    operationId: string
    resolve: () => void
    reject: (error: Error) => void
    timer: number
  } | null>(null)
  const pendingBoardUploadRef = useRef<{
    operationId: string
    resolve: () => void
    reject: (error: Error) => void
    timer: number
  } | null>(null)
  const pendingRecoverySnapshotRef = useRef<{
    operationId: string
    resolve: (snapshot: BoardSnapshotEvent['payload']) => void
    reject: (error: Error) => void
    timer: number
  } | null>(null)
  const recoveryUploadRunningRef = useRef(false)
  const uploadPromisesRef = useRef<Map<string, Promise<boolean>>>(new Map())
  const uploadFailuresRef = useRef(new Map<string, { attempts: number; retryAt: number; permanent: boolean }>())
  const uploadRetryTimersRef = useRef(new Map<string, number>())
  const cancelImageUploadRetries = useCallback(() => {
    for (const timer of uploadRetryTimersRef.current.values()) window.clearTimeout(timer)
    uploadRetryTimersRef.current.clear()
  }, [])
  const roomIdentity = `${currentUser.id}:${activeRoomCode ?? ''}`
  const roomIdentityRef = useRef(roomIdentity)
  roomIdentityRef.current = roomIdentity
  const previousRoomIdentityRef = useRef(roomIdentity)
  const roomFileLedgerIdentityRef = useRef(roomIdentity)
  const ensureRoomFileLedger = useCallback((identity: string) => {
    if (roomFileLedgerIdentityRef.current === identity) return
    // The vendor API callback/snapshot can precede this page's room-change
    // effect. Rotate the remote availability ledger before the new room's
    // first file operation rather than discarding valid new work afterward.
    roomFileLedgerIdentityRef.current = identity
    storedLessonFilesRef.current = new Set()
    uploadPromisesRef.current = new Map()
    uploadFailuresRef.current = new Map()
    cancelImageUploadRetries()
    setNotices(prev => clearNotices(prev, n => n.dedupeKey.startsWith('lesson-image-admission:')))
  }, [cancelImageUploadRetries, setNotices])

  // Admitted participants can read the room's lesson images (B-08): delivery is
  // room-scoped, not owner-only, so a viewer's restored board renders instead of
  // showing empty frames. Removed/waiting members fail the server check.
  const canFetchLessonImages =
    isAuthenticated && isRoomActive &&
    Boolean(activeRoomCode) &&
    (isHostView || myAdmissionStatus === 'ADMITTED')
  // Writes (staging image bytes) follow room write permission; the durable
  // lesson manifest itself stays host-only (`canPersist`).
  const canUploadLessonImages =
    isAuthenticated &&
    Boolean(activeRoomCode) &&
    (isHostView || (myAdmissionStatus === 'ADMITTED' && canViewerWrite))

  const [lessonImageHydrator] = useState(() => new LessonImageHydrator())
  const imageSessionGeneration = getSessionSnapshot().generation
  const imageUploadAuthority = useMemo(() => ({ roomIdentity, allowed: canUploadLessonImages, generation: imageSessionGeneration }),
    [roomIdentity, canUploadLessonImages, imageSessionGeneration])
  const imageUploadAuthorityRef = useRef(imageUploadAuthority)
  // Commit authority before paint and retire its old retries synchronously.
  // Child callbacks during a transition fail the identity check until the
  // new authority is committed; the existing upload effect then retries.
  useLayoutEffect(() => {
    imageUploadAuthorityRef.current = imageUploadAuthority
    return cancelImageUploadRetries
  }, [imageUploadAuthority, cancelImageUploadRetries])
  // An identity object, not just room-code equality, prevents a completion
  // from an earlier A -> B -> A room/account/permission cycle being reused.
  const imageAuthority = useMemo(() => ({
    roomIdentity, allowed: canFetchLessonImages, generation: imageSessionGeneration,
  }), [roomIdentity, canFetchLessonImages, imageSessionGeneration])
  const imageAuthorityRef = useRef(imageAuthority)
  imageAuthorityRef.current = imageAuthority
  useEffect(() => () => lessonImageHydrator.retire(imageAuthority), [lessonImageHydrator, imageAuthority])

  const hydrateLessonFiles = useCallback(
    async (
      api: ExcalidrawImperativeAPI,
      elements: readonly { type?: string; fileId?: unknown; isDeleted?: boolean }[],
      readyFileId?: string,
      freshSnapshot = false,
    ) => {
      if (!activeRoomCode || !imageAuthority.allowed || imageAuthorityRef.current !== imageAuthority ||
          roomIdentityRef.current !== imageAuthority.roomIdentity || excalidrawApiRef.current !== api ||
          !isSessionCurrent(imageAuthority.generation)) return
      const code = activeRoomCode
      ensureRoomFileLedger(imageAuthority.roomIdentity)
      const stored = storedLessonFilesRef.current
      const current = () => imageAuthorityRef.current === imageAuthority &&
        roomIdentityRef.current === imageAuthority.roomIdentity &&
        isSessionCurrent(imageAuthority.generation) && excalidrawApiRef.current === api &&
        storedLessonFilesRef.current === stored
      await lessonImageHydrator.hydrate({
        scope: imageAuthority, api, elements, isCurrent: current, readyFileId, freshSnapshot,
        load: (fileId, signal, onFailure) => fetchLessonFile(code, fileId, signal, onFailure),
        rememberStored: (fileId) => stored.add(fileId),
      })
    },
    [activeRoomCode, imageAuthority, lessonImageHydrator, ensureRoomFileLedger],
  )

  useEffect(() => {
    // Room switch or account change: in-flight uploads/downloads from the old
    // room must never mark files stored or hydrate into the new board.
    const previous = previousRoomIdentityRef.current
    previousRoomIdentityRef.current = roomIdentity
    if (previous === roomIdentity) return
    ensureRoomFileLedger(roomIdentity)
    setDesync(null)
  }, [roomIdentity, ensureRoomFileLedger])

  useEffect(() => () => {
    const error = new Error('The room changed.')
    const pending = pendingBoardUploadRef.current
    const verification = pendingRecoverySnapshotRef.current
    if (pending) {
      pendingBoardUploadRef.current = null
      window.clearTimeout(pending.timer)
      pending.reject(error)
    }
    if (verification) {
      pendingRecoverySnapshotRef.current = null
      window.clearTimeout(verification.timer)
      verification.reject(error)
    }
  }, [roomIdentity])

  const hasReadyNativeImage = useCallback((element: SceneElements[number]) => {
    if (element.type !== 'image' || typeof element.fileId !== 'string') return false
    const file = excalidrawApiRef.current?.getFiles()?.[element.fileId]
    return Boolean(file?.dataURL && hasBoundedLessonImageData(file.dataURL))
  }, [])

  // Staged image bytes (B-07/B-10): bytes are uploaded before/independently of
  // the manifest save, keyed by the immutable Excalidraw file id. In-flight
  // uploads are shared so a retry never duplicates a request, and a failed
  // upload stays out of `storedLessonFilesRef` so it can be retried without
  // another drawing edit.
  const uploadLessonImage = useCallback(
    function uploadImage(fileId: string, dataURL?: string, explicitRetry = false): Promise<boolean> {
      if (!activeRoomCode || !imageUploadAuthority.allowed || imageUploadAuthorityRef.current !== imageUploadAuthority || roomIdentityRef.current !== roomIdentity) return Promise.resolve(false)
      ensureRoomFileLedger(roomIdentity)
      if (storedLessonFilesRef.current.has(fileId)) return Promise.resolve(true)
      const existing = uploadPromisesRef.current.get(fileId)
      if (existing) return existing
      const failures = uploadFailuresRef.current
      const previous = failures.get(fileId)
      if (!explicitRetry && previous &&
          (previous.permanent || previous.attempts >= 3 || Date.now() < previous.retryAt)) return Promise.resolve(false)
      const url =
        dataURL ?? excalidrawApiRef.current?.getFiles()?.[fileId]?.dataURL
      if (!url) return Promise.resolve(false)
      if (!hasBoundedLessonImageData(url)) {
        // The pinned native renderer can produce an image beyond our 2 MiB
        // server limit. Do not advertise it or upload doomed bytes; keep the
        // actual local image visible so the owner can remove/replace it.
        if (!previous || explicitRetry) {
          setNotices(prev => addNotice(prev, {
            message: LESSON_IMAGE_ADMISSION_MESSAGE + ' Remove it or choose a smaller supported image.',
            kind: 'data-loss', dedupeKey: 'lesson-image-admission:' + fileId, dismissible: false,
          }, Date.now()))
        }
        failures.set(fileId, { attempts: 1, retryAt: 0, permanent: true })
        return Promise.resolve(false)
      }
      const identity = roomIdentityRef.current
      const stored = storedLessonFilesRef.current
      const uploads = uploadPromisesRef.current
      const generation = getSessionSnapshot().generation
      const current = () => imageUploadAuthorityRef.current === imageUploadAuthority && roomIdentityRef.current === identity &&
        storedLessonFilesRef.current === stored && uploadPromisesRef.current === uploads &&
        uploadFailuresRef.current === failures && isSessionCurrent(generation)
      const oldRetry = uploadRetryTimersRef.current.get(fileId)
      if (oldRetry !== undefined) window.clearTimeout(oldRetry)
      uploadRetryTimersRef.current.delete(fileId)
      const task = uploadLessonFile(activeRoomCode, fileId, url)
        .then(() => {
          if (!current()) return false
          stored.add(fileId)
          failures.delete(fileId)
          return true
        })
        .catch((error: unknown) => {
          if (!current() || !imageFileIds((excalidrawApiRef.current?.getSceneElementsIncludingDeleted() ?? [])
              .filter(element => !element.isDeleted)).includes(fileId)) return false
          const status = error instanceof ApiError ? error.status : 0
          const permanent = [400, 401, 403, 404, 409, 413, 422].includes(status)
          const attempt = { attempts: (previous?.attempts ?? 0) + 1, retryAt: Date.now() + 1500, permanent }
          failures.set(fileId, attempt)
          if (!permanent && attempt.attempts < 3) {
            const timer = window.setTimeout(() => {
              if (uploadRetryTimersRef.current.get(fileId) !== timer) return
              uploadRetryTimersRef.current.delete(fileId)
              const api = excalidrawApiRef.current
              if (!current() || failures.get(fileId) !== attempt || !api || !imageFileIds(api.getSceneElementsIncludingDeleted()
                .filter(element => !element.isDeleted)).includes(fileId)) return
              void uploadImage(fileId)
            }, 1550)
            uploadRetryTimersRef.current.set(fileId, timer)
          }
          if (!previous || explicitRetry) {
            const message = status === 400 || status === 413 || status === 422
              ? 'An image could not be stored. Use a supported image up to 2 MB and keep the lesson within its image storage limit.'
              : status === 401 || status === 403
                ? 'An image was not uploaded because room access changed.'
                : 'An image has not uploaded yet. Keep this board open and retry saving; other participants may see a placeholder.'
            notify(message, 'rejected', 'lesson-image-upload:' + fileId)
          }
          return false
        })
        .finally(() => {
          if (uploads.get(fileId) === task) uploads.delete(fileId)
        })
      uploads.set(fileId, task)
      return task
    },
    [activeRoomCode, imageUploadAuthority, roomIdentity, ensureRoomFileLedger, notify, setNotices],
  )

  const uploadSceneImages = useCallback((): Promise<boolean> => {
    if (!canUploadLessonImages || roomIdentityRef.current !== roomIdentity) return Promise.resolve(false)
    ensureRoomFileLedger(roomIdentity)
    const api = excalidrawApiRef.current
    const files = api?.getFiles() ?? {}
    const candidates = Object.values(files).filter((file) =>
      Boolean(file.dataURL) && !storedLessonFilesRef.current.has(file.id))
    if (candidates.length === 0) return Promise.resolve(true)
    // Excalidraw can retain binary cache entries after deletion or Clear.
    // Only live referenced bytes may be staged, never an orphan from an old
    // scene. Do not scan every board element on ordinary onChange frames when
    // every cached image is already stored.
    const referenced = new Set(imageFileIds((api?.getSceneElementsIncludingDeleted() ?? [])
      .filter(element => !element.isDeleted)))
    const tasks = candidates.filter(file => referenced.has(file.id))
      .map((file) => uploadLessonImage(file.id, file.dataURL))
    if (tasks.length === 0) return Promise.resolve(true)
    return Promise.all(tasks).then((results) => results.every(Boolean))
  }, [canUploadLessonImages, uploadLessonImage, roomIdentity, ensureRoomFileLedger])

  const handleMissingLessonFiles = useCallback(
    async (fileIds: string[]) => {
      // The server's explicit missing-file receipt overrides earlier remote
      // availability. Only still-referenced local bytes may be retried.
      if (roomIdentityRef.current !== roomIdentity || !canUploadLessonImages) return false
      ensureRoomFileLedger(roomIdentity)
      const referenced = new Set(imageFileIds((excalidrawApiRef.current?.getSceneElementsIncludingDeleted() ?? [])
        .filter(element => !element.isDeleted)))
      const results = await Promise.all(fileIds.map(fileId => {
        if (!referenced.has(fileId)) return Promise.resolve(false)
        storedLessonFilesRef.current.delete(fileId)
        return uploadLessonImage(fileId, undefined, true)
      }))
      return results.every(Boolean)
    },
    [uploadLessonImage, roomIdentity, canUploadLessonImages, ensureRoomFileLedger],
  )

  /**
   * Publish graphs to the live room, once per id per epoch.
   *
   * A new epoch means the server forgot the room (a restart), so the ids are
   * cleared and the graphs are published again. Ids the room deleted in this
   * epoch are never sent: a re-publish after a reconnect is recovery of our own
   * work, not permission to undo somebody else's deletion.
   */
  const publishGraphs = useCallback((items: readonly AnyGraphSpec[]) => {
    for (const graph of items) {
      if (!isGraphSpec(graph)) continue
      if (deletedGraphIdsRef.current.has(graph.id)) continue
      if (publishedGraphIdsRef.current.has(graph.id)) continue
      publishedGraphIdsRef.current.add(graph.id)
      const operationId = crypto.randomUUID()
      const revision = Math.max(1, graphRevisionOf(graph))
      trackGraphAck(
        operationId,
        {
          graphId: graph.id,
          spec: graph,
          baseRevision: revision - 1,
          claim: revision,
          kind: 'create',
        },
        graphAckDepsRef.current,
      )
      wsClientRef.current?.sendGraphCreated(graph, false, operationId)
    }
  }, [])

  /** Publish marks to the live room, once per id per epoch. */
  const publishAnnotations = useCallback((items: readonly AnyGraphAnnotation[]) => {
    for (const annotation of items) {
      if (annotation.schemaVersion !== 1) continue
      if (publishedAnnotationIdsRef.current.has(annotation.id)) continue
      publishedAnnotationIdsRef.current.add(annotation.id)
      // The server overwrites authorship, so the stored copy is only reused for
      // its id, geometry and style — never as a claim about who drew it.
      wsClientRef.current?.sendGraphAnnotationAdded(annotation)
    }
  }, [])

  /**
   * Replace the annotation collection, keeping the mirror in step.
   *
   * The mirror has to move with the state, not one render later: `getScene` reads
   * it from the autosave timer, and a save that ran between the two would write
   * the pre-edit collection.
   */
  const adoptAnnotations = useCallback((next: AnyGraphAnnotation[]) => {
    graphAnnotationsRef.current = next
    setGraphAnnotations(next)
  }, [setGraphAnnotations])

  const finishAnnotationCommand = useCallback((
    sequence: number | undefined,
    result?: { mark: AnyGraphAnnotation | null; revision: number },
  ) => {
    if (sequence === undefined) return
    const operation = pendingAnnotationActions.current.get(sequence)
    if (!operation) return
    pendingAnnotationActions.current.delete(sequence)
    if (result) annotationHistory.current.accept(operation, result.mark, result.revision)
    else annotationHistory.current.reject(operation)
    refreshAnnotationHistory((value) => value + 1)
  }, [refreshAnnotationHistory])

  const applyRestoredSceneToBoard = useCallback(
    (api: ExcalidrawImperativeAPI, scene: LessonScene, layers:readonly LayerName[]=layerNames) => {
      // Every mirror is updated *before* the scene. `forceApply` fires
      // Excalidraw's onChange synchronously, and a signature computed from a
      // pre-restore mirror would schedule a save that drops the restored part
      // from the lesson. Equations, graphs and annotations all share that rule.
      equationsRef.current = [...scene.equations]
      graphsRef.current = [...scene.graphs]
      // `adoptAnnotations` sets the mirror and the state together, which is what
      // keeps them from disagreeing during the synchronous onChange below.
      adoptAnnotations([...scene.graphAnnotations])
      // `forceApply` adopts the scene version too, so the restore is not echoed
      // back as a local broadcast and is not re-saved as a change.
      syncController.forceApply(api, scene.elements)
      setEquations([...scene.equations])
      // Image bytes live in their own store; fetch any the board references so
      // the restored board renders instead of showing empty frames.
      void hydrateLessonFiles(api, scene.elements as readonly { type?: string; fileId?: unknown }[])
      // Push the recovered board to the live room: students see it, and the
      // server stops reporting an empty board, which would otherwise look like
      // state loss on the next snapshot.
      if (wsClientRef.current && layers.includes('elements')) {
        syncController.requestReplacement(
          [...scene.elements] as unknown as SceneElements,
          syncController.getSnapshotRevision(),
          (elementsToSend, meta) => {
            wsClientRef.current?.sendBoardUpdate([...elementsToSend], meta)
          },
          'restore',
        )
      }
      // Equations live in their own server-side list, so elements alone leave
      // the live room equation-less. A client that later "keeps the live board"
      // would then save a copy with no equations and destroy the saved ones.
      if (layers.includes('equations')) for (const equation of scene.equations) {
        wsClientRef.current?.sendEquationCreated(equation)
      }
      // Graphs are process-local on the room for the same reason: the live
      // collection must be re-published or a later "keep the live board" save
      // would write a copy with no graphs.
      setGraphs([...scene.graphs])
      if(layers.includes('graphs'))publishGraphs(scene.graphs)
      // And their marks, which are process-local for the same reason again.
      if(layers.includes('graphAnnotations'))publishAnnotations(scene.graphAnnotations)
    },
    [
      syncController,
      setEquations,
      setGraphs,
      adoptAnnotations,
      hydrateLessonFiles,
      publishGraphs,
      publishAnnotations,
    ],
  )

  const handleRestoredLesson = useCallback(
    (scene: LessonScene, _lesson:LessonRecord,layers:readonly LayerName[]=layerNames) => {
      const api = excalidrawApiRef.current
      if (!api) {
        // Excalidraw has not mounted yet; `handleExcalidrawAPI` applies it.
        pendingLessonRestoreRef.current = {scene,layers}
        return
      }
      applyRestoredSceneToBoard(api, scene,layers)
    },
    [applyRestoredSceneToBoard],
  )

  const readBoardScene = (): LessonScene => ({
    elements: pendingSnapshotRef.current ?? excalidrawApiRef.current?.getSceneElementsIncludingDeleted() ?? [],
    equations: equationsRef.current,
    graphs: graphsRef.current,
    graphAnnotations: graphAnnotationsRef.current,
  })
  // A peer movement accepted by the room and an unconfirmed local construction
  // are two different things. The REST writer must not publish a speculative
  // full graph before the WebSocket revision check. The private draft may.
  const readSharedScene = (): LessonScene => {
    const raw = readBoardScene()
    const scene = excalidrawApiRef.current && !pendingSnapshotRef.current
      ? { ...raw, elements: syncController.projectShareableElements(raw.elements as SceneElements, hasReadyNativeImage) }
      : raw
    if (!pendingWritesRef.current.size) return scene
    return { ...scene, graphs: scene.graphs.map(graph => {
      const write = pendingWritesRef.current.get(graph.id)
      return write ? lastServerGraphRef.current.get(graph.id) ?? write.base : graph
    }) }
  }
  const readUnconfirmedScene = (): LessonScene | null => {
    if (!pendingWritesRef.current.size && !Object.keys(rejectedDrafts).length) return null
    const scene = readBoardScene()
    return { ...scene, graphs: scene.graphs.map(graph => {
      const write = pendingWritesRef.current.get(graph.id)
      return write?.queued?.mine ?? write?.mine ?? rejectedDrafts[graph.id]?.mine ?? graph
    }) }
  }
  const [signatureOfLesson] = useState(createLessonIdentity)
  const lessonSync = useLessonSync({
    roomCode: activeRoomCode,
    draftOwnerId: currentUser.id || null,
    canKeepPrivateDraft: canPersist,
    // Wait for the board to exist as well as the live snapshot: restoring into a
    // page whose Excalidraw has not mounted yet leaves the restore queued, and a
    // save taken before it lands would write an empty board over the lesson.
    enabled: canPersist && liveStateSettled && excalidrawAPI !== null,
    getScene: readSharedScene,
    getUnconfirmedScene: readUnconfirmedScene,
    signatureOf: signatureOfLesson,
    onRestore: handleRestoredLesson,
    recoveryEvidence:()=>recoveryEvidenceRef.current,
    hasLiveContent: () => {
      const live =
        excalidrawApiRef.current?.getSceneElementsIncludingDeleted().length ?? 0
      // A snapshot that arrived before Excalidraw mounted has not been applied
      // yet, but it is still real live content and must not be replaced.
      const pending = pendingSnapshotRef.current?.length ?? 0
      return live + pending > 0
    },
    onNotice: (message) => notify(message),
    onMissingFiles: handleMissingLessonFiles,
  })

  // The socket effect must not re-run when save state changes, so it reads the
  // controller through a ref that is synced after render.
  //
  // Images are staged as soon as they are on the board, for every member with
  // room write permission — the bytes no longer wait for the host's lesson save
  // (B-07), and a host's save then commits already-staged bytes atomically.
  const lessonSaveStatus = lessonSync.state.status
  useEffect(() => {
    if (!canUploadLessonImages) return
    uploadSceneImages()
  }, [canUploadLessonImages, uploadSceneImages, lessonSaveStatus, excalidrawAPI, activeRoomCode])

  const lessonSyncRef = useRef(lessonSync)
  useEffect(() => {
    lessonSyncRef.current = lessonSync
  }, [lessonSync])
  const { notifyChange: notifyLessonChange, flush: flushLesson } = lessonSync

  /**
   * Local half of a server-confirmed board clear (C-04). The server has
   * already cleared every layer and advanced the revision; this resets every
   * mirror before the scene write and adopts the committed lesson revision,
   * dropping in-flight local saves and stale recovery drafts.
   */
  const applyClearedCollaborationState = useCallback(
    (revision: number, lessonRevision?: number | null, graphRevision?: number) => {
      if (!graphCollectionOrder.current.acceptClear(graphRevision)) return
      if (import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1') {
        assistanceIntents.current.clear()
        setAssistanceClearEpoch(value => value + 1)
      }
      if(presentationRef.current.expandedGraphId!==null){
        const state={...presentationRef.current,expandedGraphId:null}
        presentationRef.current=state;setPresentation(state)
      }
      previewGraphSent.current=null;setMarkPreviews({})
      lessonImageHydrator.retire()
      storedLessonFilesRef.current = new Set()
      uploadPromisesRef.current = new Map()
      uploadFailuresRef.current = new Map()
      cancelImageUploadRetries()
      pendingSnapshotRef.current = null
      pendingSnapshotMetaRef.current = null
      pendingLessonRestoreRef.current = null
      if(recoveryEvidenceRef.current && typeof lessonRevision==='number')recoveryEvidenceRef.current={...recoveryEvidenceRef.current,lastClearRevision:lessonRevision,observedRevision:lessonRevision}
      const api = excalidrawApiRef.current
      equationsRef.current = []
      graphsRef.current = []
      adoptAnnotations([])
      publishedAnnotationIdsRef.current = new Set()
      annotationHistory.current = new AnnotationHistory()
      refreshAnnotationHistory((value) => value + 1)
      pendingAnnotationActions.current.clear()
      for (const pending of pendingGraphAcksRef.current.values()) {
        window.clearTimeout(pending.timer)
      }
      pendingGraphAcksRef.current.clear()
      pendingWritesRef.current.clear()
      lastServerGraphRef.current.clear()
      setRejectedDrafts({})
      setGraphConflicts({})
      setNotices((prev) => clearNotices(prev, (notice) => notice.dedupeKey.startsWith('scene-ack:') || notice.dedupeKey.startsWith('lesson-image-admission:')))
      graphHistoryRef.current = clearHistory()
      lastCommittedGraphRef.current.clear()
      syncGraphHistoryView()
      syncController.applyAuthoritativeReset(api, [], revision)
      api?.history.clear()
      setEquations([])
      setGraphs([])
      setHighlightMap({})
      setSelectedGraphId(null)
      setIsEquationEditorOpen(false)
      setEditingEquation(null)
      setIsGraphEditorOpen(false)
      setEditingGraphId(null)
      setIsScene3DEditorOpen(false)
      setEditingScene3DId(null)
      setLocalViews({})
      setSharedViews({})
      graphPreviewBases.current.clear()
      setRemoteCameras({})
      liveSceneCameras.current = {}
      teachingViews.clear()
      placements.clear()
      inspectionPublisher.clear(false);clearTimeout(inspectionExpiry.current);setInspection(null)
      if (typeof lessonRevision === 'number') lessonSyncRef.current.acceptDurableClear(lessonRevision)
      else notifyLessonChange()
    },
    [
      adoptAnnotations,
      lessonImageHydrator,
      cancelImageUploadRetries,
      placements,
      inspectionPublisher,
      teachingViews,
      setSharedViews,
      setRemoteCameras,
      notifyLessonChange,
      refreshAnnotationHistory,
      setNotices,
      setRejectedDrafts,
      setGraphConflicts,
      setAssistanceClearEpoch,
      syncController,
      syncGraphHistoryView,
    ],
  )

  // End-session contract (B-06): a resolved promise from flush is not proof
  // that the lesson is durable. The room is frozen first (prepare), then the
  // settled save state is inspected and only `saved`/`loaded`/`idle` can be
  // confirmed. Failed, conflicted and image-incomplete outcomes reject so the
  // dialog can offer retry, keeping the session open, or an explicit discard.
  const endSessionFailure = (message: string, unsaved: boolean) => {
    const error = new Error(message) as Error & {
      endSessionKind?: 'unsaved' | 'other'
    }
    error.endSessionKind = unsaved ? 'unsaved' : 'other'
    return error
  }

  const currentLessonPayload = (baseRevision: number) =>
    buildLessonPayload({
      elements: excalidrawApiRef.current?.getSceneElementsIncludingDeleted() ?? [],
      equations: equationsRef.current,
      graphs: graphsRef.current,
      graphAnnotations: graphAnnotationsRef.current,
      baseRevision,
    })

  const hasUnpublishedNativeImages = useCallback(() => {
    const elements = excalidrawApiRef.current?.getSceneElementsIncludingDeleted() ?? []
    const sharedIds = new Set(syncController.projectShareableElements(elements, hasReadyNativeImage).map(e => e.id))
    return elements.some(e => e.type === 'image' && !e.isDeleted && !sharedIds.has(e.id))
  }, [syncController, hasReadyNativeImage])

  const handleConfirmEndSession = useCallback(async () => {
    if (!room) return
    if (hasUnpublishedNativeImages()) {
      throw endSessionFailure('An image is not ready to share or save. Wait for it to load, or remove it and try again.', false)
    }
    if (lessonSyncRef.current.hasUnconfirmedChanges()) {
      throw endSessionFailure('A graph edit still needs confirmation. Keep the room open and resolve it before ending.', false)
    }
    if (lessonSyncRef.current.loadStatus !== 'ready') {
      throw endSessionFailure('The saved board has not finished loading. Keep the room open and retry.', false)
    }
    try {
      await prepareEndBackendRoom(room.id)
    } catch (error) {
      throw endSessionFailure(
        error instanceof Error
          ? error.message
          : 'Could not start ending the session.',
        false,
      )
    }
    // This is an explicit Save and end / Retry action. Ordinary change
    // notifications must not repeatedly retry a failed payload, but retrying
    // here must issue an actual write and use the newly confirmed revision.
    const sync = lessonSyncRef.current
    if (sync.state.status === 'failed' || sync.state.status === 'incomplete') {
      await sync.saveNow()
    }
    const outcome = await flushLesson()
    if (
      outcome.status === 'saved' ||
      outcome.status === 'loaded' ||
      outcome.status === 'idle'
    ) {
      if (lessonSyncRef.current.hasUnconfirmedChanges()) {
        throw endSessionFailure('A graph edit is still unconfirmed. Keep the room open and retry.', false)
      }
      if (hasUnpublishedNativeImages()) {
        throw endSessionFailure('An image is still not ready to share or save. Keep the room open and retry.', false)
      }
      const payload = currentLessonPayload(outcome.revision)
      try {
        await confirmEndBackendRoom(room.id, {
          finalLesson: lessonWireBody(payload),
        })
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0
        throw endSessionFailure(
          status === 409
            ? 'The board changed while the session was ending. Retry to save the latest state, or discard unsaved changes.'
            : error instanceof Error
              ? error.message
              : 'Could not confirm the end of the session.',
          status === 409 || status === 413,
        )
      }
      markRoomEnded(room.roomCode)
      setIsEndDialogOpen(false)
      navigateTo(ROUTE_PATHS.dashboard)
      return
    }
    const reason =
      outcome.status === 'conflict'
        ? 'The saved lesson changed on another client. Retry after reloading, or discard unsaved changes to end.'
        : outcome.status === 'incomplete'
          ? outcome.message || 'Some images on the board are not stored yet.'
          : outcome.message || 'The final save did not complete.'
    throw endSessionFailure(reason, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, flushLesson, markRoomEnded, navigateTo, hasUnpublishedNativeImages])

  const handleKeepSessionOpen = useCallback(async () => {
    if (!room) return
    try {
      await cancelEndBackendRoom(room.id)
    } catch {
      // Already ended or never prepared: nothing to reopen.
    }
    setEndingByName('')
    void refreshRoom(room.roomCode)
  }, [room, refreshRoom])

  const handleDiscardAndEnd = useCallback(async () => {
    if (!room) return
    try {
      await confirmEndBackendRoom(room.id, { discardUnsaved: true })
    } catch (error) {
      throw endSessionFailure(
        error instanceof Error ? error.message : 'Could not end the session.',
        false,
      )
    }
    markRoomEnded(room.roomCode)
    setIsEndDialogOpen(false)
    navigateTo(ROUTE_PATHS.dashboard)
  }, [room, markRoomEnded, navigateTo])

  // Graph edits are board edits: they belong in the saved lesson too.
  useEffect(() => {
    graphsRef.current = graphs
    for (const graph of graphs) deletedAnnotationTargets.current.delete(graph.id)
    // Notify unconditionally. An earlier version skipped the empty list to avoid
    // a spurious save on mount, which meant **deleting the last graph never
    // marked the lesson dirty** — the deletion reached the room over the socket
    // but was never written to the lesson, so it came back after a restart.
    // `notifyLessonChange` already compares signatures, so an unchanged scene is
    // a no-op on its own.
    notifyLessonChange()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphs])

  // Equation edits are board edits: they belong in the saved lesson too.
  useEffect(() => {
    equationsRef.current = equations
    notifyLessonChange()
  }, [equations, notifyLessonChange])

  // Marks over graphs are board edits as well. Unconditional for the same reason
  // as graphs: erasing the last mark must still mark the lesson dirty, or the
  // erasure would come back after a reload.
  useEffect(() => {
    graphAnnotationsRef.current = graphAnnotations
    notifyLessonChange()
  }, [graphAnnotations, notifyLessonChange])


  useEffect(() => {
    if (authState === 'loading') {
      setRoomLoadState('loading')
      return
    }
    if (!isAuthenticated) {
      setRoomLoadState('idle')
      return
    }
    let active = true
    setRoomLoadState('loading')
    setRoomLoadMessage('')
    void refreshRoom(normalizedRoomId)
      .then((loaded) => {
        if (!active) return
        if (!loaded) {
          setRoomLoadState('not_found')
          return
        }
        setRoomLoadState('ready')
      })
      .catch((error: unknown) => {
        if (!active || error instanceof SessionChangedError) return
        const accessState =
          error instanceof ApiError ? ROOM_ACCESS_STATUS_STATES[error.status] : undefined
        if (accessState) {
          setRoomLoadState(accessState)
          return
        }
        // Keep an already loaded room visible through a temporary failure.
        setRoomLoadMessage(
          error instanceof Error ? error.message : 'Could not load this room.',
        )
        setRoomLoadState('error')
      })
    return () => {
      active = false
    }
  }, [authState, isAuthenticated, normalizedRoomId, refreshRoom, roomRetryTick])

  // Keep the existing socket across React renders while its asynchronous
  // handlers read this card's latest accepted revision and pending draft.
  const getCurrentViewerWrite = useEffectEvent(() => canViewerWrite)
  const onCartesianAck = useEffectEvent(acceptCartesianReceipt)
  const onCartesianStale = useEffectEvent((intent: CartesianIntent, room: GraphSpec) =>
    reconcileCartesian(intent, room))

  useEffect(() => {
    const token = getStoredAuthToken()
    if (
      !authReady ||
      !isAuthenticated ||
      !activeRoomCode ||
      !isRoomActive ||
      !myAdmissionStatus ||
      !token
    ) {
      return
    }

    const roomCode = activeRoomCode
    const localAssistanceIntents=import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1'?assistanceIntents.current:null
    const scope = JSON.stringify([currentUser.id, roomCode])
    const joinGate = createJoinRecoveryGate()
    const retireNativeJoin = () => {
      joinGate.reset()
      nativeJoinGenerationRef.current++
      nativeJoinReadyRef.current = false
      nativeSnapshotAppliedRef.current = false
      nativeWriterAllowedRef.current = false
      syncController.pauseTransport()
      pendingSnapshotRef.current = null
      pendingSnapshotMetaRef.current = null
    }
    const resumeNativeJoin = () => {
      if (wsClientRef.current !== client || !nativeJoinReadyRef.current || !nativeSnapshotAppliedRef.current) return
      // This is the matching generation's applied snapshot + receipt, not
      // merely the first frame (which also marks the TCP socket connected).
      setSettledScope(scope)
      syncController.resumeTransport((pendingElements, meta) => {
        client.sendBoardUpdate([...pendingElements], meta)
      }, nativeWriterAllowedRef.current)
    }
    const applyEvidence = (result: {settled: boolean; proof?: RecoveryEvidence} | undefined) => {
      if (!result) return
      recoveryEvidenceRef.current = result.proof
      nativeJoinReadyRef.current = result.settled
      if (result.settled && nativeSnapshotAppliedRef.current) resumeNativeJoin()
      else setSettledScope(null)
    }

    // A checkpoint modifies only its own presentation fields. Preserve concurrent
    // editor drafts, the accepted content baseline, and undoable geometry.
    const adoptPresentation = (id: string, transform: (graph: AnyGraphSpec) => AnyGraphSpec) => {
      const update = (list: AnyGraphSpec[]) => list.map(graph => graph.id === id ? transform(graph) : graph)
      for (const ref of [lastServerGraphRef, lastCommittedGraphRef]) {
        const prior = ref.current.get(id)
        if (prior) ref.current.set(id, transform(prior))
      }
      graphsRef.current = update(graphsRef.current)
      setGraphs(update)
    }

    const client = new ClassroomWebSocketClient(roomCode, token, {
      onStatusChange: (nextStatus) => {
        if (wsClientRef.current !== client) return
        if (nextStatus !== 'connected') {
          // Native network sends wait for the new join, but an independently
          // authorized HTTP save may still complete while only the WS is lost.
          // The next joining snapshot (not the connection status) invalidates
          // the prior durable-lesson comparison, as before.
          retireNativeJoin()
          clearClassPresentation()
          setInspectionEpoch(epoch=>epoch+1)
          teachingViews.clear()
          placements.clear()
          inspectionPublisher.clear(false);clearTimeout(inspectionExpiry.current);setInspection(null)
          clearTimeout(cursorTimer.current)
          setLocalViews({})
          liveSceneCameras.current = {}
          setSharedViews({})
          graphPreviewBases.current.clear()
          setRemoteCameras({})
        }
        setConnectionStatus(nextStatus)
        if (nextStatus === 'connected') setSocketAuthRequired(false)
      },
      onAuthRequired: () => setSocketAuthRequired(true),
      onEvent: (event) => {
        if (wsClientRef.current !== client) return
        if (event.type === 'WAITING_STATUS') {
          return
        }

        if (event.type === 'ADMISSION_DECISION') {
          if (event.payload.status === 'ADMITTED') {
            notify('The host admitted you into the room.')
            void refreshRoom(roomCode)
          }
          return
        }

        if (event.type === 'MEMBER_REMOVED') {
          setRemovedByName(event.payload.removedBy || 'the host')
          setHandRequests([])
          evictLocalMember(roomCode, currentUser.id)
          client.disconnect()
          return
        }

        if (event.type === 'BOARD_SNAPSHOT') {
          placements.clear()
          inspectionPublisher.clear(false);clearTimeout(inspectionExpiry.current);setInspection(null)
          const verification = pendingRecoverySnapshotRef.current
          if (event.payload.operationId && verification?.operationId === event.payload.operationId) {
            pendingRecoverySnapshotRef.current = null
            window.clearTimeout(verification.timer)
            verification.resolve(event.payload)
            return
          }
          const lease = event.payload.annotationLease
          if (lease && lease !== annotationSocket.current.lease) {
            if (pendingAnnotationActions.current.size > 0) {
              notify('The connection changed before the last annotation action was confirmed.', 'connection')
            }
            annotationSocket.current = { lease, sequence: 0 }
            pendingAnnotationActions.current.clear()
            annotationVersions.current.clear()
            deletedAnnotationTargets.current.clear()
            annotationHistory.current = new AnnotationHistory()
            refreshAnnotationHistory((value) => value + 1)
          }
          placements.retain(event.payload.onlineUserIds)
          applyRoomPresence(roomCode, event.payload.onlineUserIds)
          // The server states this connection's own standing in every snapshot.
          // Adopting it here is what makes a reconnect recover a permission
          // change that arrived while this client had no socket.
          if (event.payload.viewer) {
            applyViewerSnapshot(roomCode, event.payload.viewer)
            nativeWriterAllowedRef.current = event.payload.viewer.isHost || event.payload.viewer.canWrite
            if (!nativeWriterAllowedRef.current) syncController.discardLocalChanges()
          } else nativeWriterAllowedRef.current = getCurrentViewerWrite()
          // The live board is now known, so the saved-copy decision is safe.
          // Adopt evidence only after the complete snapshot has passed validation.
          if (event.payload.highlights) {
            setHighlightMap(event.payload.highlights)
          }
          // A saved lesson was just restored onto this board and the live room
          // has not caught up yet. Applying its empty snapshot here would erase
          // the work that was just recovered, so it is ignored while the
          // restore is still unacknowledged. Bounded by a timer in the hook.
          if (
            event.payload.elements.length === 0 && !event.payload.recovery &&
            lessonSyncRef.current.shouldIgnoreEmptySnapshot()
          ) {
            return
          }
          lessonSyncRef.current.noteSnapshotContent(event.payload.elements.length)
          const epoch = event.payload.epoch ?? null
          const knownEarlierEpoch = roomEpochRef.current
          const sameEpoch = epoch !== null && epoch === knownEarlierEpoch
          // Native state can be empty by design. A restart can still lose
          // local-only equations, graphs or marks, so compare those separately.
          const math = snapshotMath(event.payload)
          const lossOfMath = knownEarlierEpoch !== null && epoch !== null && !sameEpoch &&
            !roomHasRecoveryMath({
              equations: equationsRef.current,
              graphs: graphsRef.current,
              graphAnnotations: graphAnnotationsRef.current,
            }, math)
          const snapshotOptions = {
            isSnapshot: true,
            stateLost: Boolean(event.payload.stateLost),
            epoch: event.payload.epoch,
            serverVersion: event.payload.version,
          }
          const api = excalidrawApiRef.current
          const decision = lossOfMath ? 'state-lost' : api
            ? syncController.applyRemoteElements(api, event.payload.elements, snapshotOptions)
            : null
          if (decision === 'state-lost' || decision === 'conflict-local-content') {
            // Don't adopt an empty math layer before the user chooses which
            // copy to keep. Remember the room's whole competing snapshot.
            nativeSnapshotAppliedRef.current = false
            setDesync({
              kind: decision === 'state-lost' ? 'lost' : 'conflict',
              serverElements: event.payload.elements, serverVersion: event.payload.version,
              math,
            })
            // Record the handshake for the explicit recovery choice, but
            // neither autosave nor automatic replay may use an unresolved scene.
            const unresolvedJoin = joinGate.snapshot(event.payload)
            applyEvidence(unresolvedJoin)
            return
          }
          if (decision === 'stale') return
          if (event.payload.equations) {equationsRef.current=event.payload.equations;setEquations(event.payload.equations)}
          if (epoch !== roomEpochRef.current) {
            // The server started a new room epoch: it no longer remembers what we
            // published, so allow every graph and every mark to be published
            // again. Its deletions went with the rest of its memory, so no graph
            // id is tombstoned any more, and no write from the old epoch can
            // still be acknowledged.
            roomEpochRef.current = epoch
            graphCollectionOrder.current.resetEpoch()
            if (knownEarlierEpoch !== null) {
              graphHistoryRef.current = clearHistory()
              syncGraphHistoryView()
            }
            publishedGraphIdsRef.current = new Set()
            publishedAnnotationIdsRef.current = new Set()
            deletedGraphIdsRef.current = new Set()
            for (const entry of pendingGraphAcksRef.current.values()) {
              window.clearTimeout(entry.timer)
            }
            pendingGraphAcksRef.current.clear()
            pendingWritesRef.current.clear()
            lastServerGraphRef.current.clear()
            setRejectedDrafts({})
            setGraphConflicts({})
          }
          if (event.payload.graphs) {
            const incoming = event.payload.graphs
            const local = graphsRef.current
            // The same guard the board uses: right after a restore, an empty
            // snapshot is a stale echo of the pre-restore room, not news. The
            // restore already re-published the graphs, so publishing again here
            // would only earn a GRAPH_EXISTS error.
            const justRestored = lessonSyncRef.current.shouldIgnoreEmptySnapshot()
            const decision = resolveSnapshotGraphs({
              incoming,
              local,
              // A same-epoch empty collection is the room's answer to a
              // deletion this tab missed while disconnected, not state loss.
              sameEpoch: sameEpoch || !!(event.payload.recovery && (event.payload.recovery.revisions.graphs > 0 || event.payload.recovery.lastClearRevision !== null)),
              justRestored:event.payload.recovery?false:justRestored,
            })
            if (decision.action === 'publish') {
              // The epoch changed: the server forgot the room (a restart), so
              // this is recovery of the author's own work, not an undo of
              // somebody else's deletion.
              publishGraphs(decision.graphs)
            } else {
              for (const g of incoming) {
                if (isGraphSpec(g)) {
                  const known = lastServerGraphRef.current.get(g.id)
                  if (!known || graphRevisionOf(g) >= graphRevisionOf(known)) lastServerGraphRef.current.set(g.id, g)
                }
              }
              graphsRef.current = incoming
              setGraphs(incoming)
            }
          }
          if (event.payload.graphAnnotations) {
            const incoming = event.payload.graphAnnotations
            adoptAnnotations([...incoming])
            for (const mark of incoming) {
              publishedAnnotationIdsRef.current.add(mark.id)
              annotationVersions.current.set(mark.id, mark.revision ?? 0)
            }
          }
          if (api) {
            if (decision === 'apply' || decision === 'apply-empty') {
              setDesync(null)
              void hydrateLessonFiles(
                api, event.payload.elements as readonly { type?: string; fileId?: unknown }[], undefined, true,
              )
              nativeSnapshotAppliedRef.current = true
            }
          } else {
            nativeSnapshotAppliedRef.current = false
            pendingSnapshotRef.current = event.payload.elements
            pendingSnapshotMetaRef.current = {
              stateLost: Boolean(event.payload.stateLost),
              epoch: event.payload.epoch,
              serverVersion: event.payload.version,
            }
          }
          applyEvidence(joinGate.snapshot(event.payload))
          return
        }

        if (event.type === 'BOARD_CLEARED') {
          const revision =
            typeof event.payload?.boardRevision === 'number'
              ? event.payload.boardRevision
              : typeof event.payload?.version === 'number'
                ? event.payload.version
                : -1
          applyClearedCollaborationState(revision, event.payload.lessonRevision, event.payload.graphRevision)
          notify('The host cleared the board.', 'recovered')
          return
        }

        if (event.type === 'LESSON_FILE_READY') {
          const fileId = event.payload?.fileId
          const api = excalidrawApiRef.current
          if (event.senderId === 'server' && api && typeof fileId === 'string' &&
              /^[A-Za-z0-9_-]{1,64}$/.test(fileId)) {
            void hydrateLessonFiles(api, api.getSceneElementsIncludingDeleted(), fileId)
          }
          return
        }

        if (event.type === 'BOARD_UPDATE') {
          // The server excludes the sending socket, so a frame carrying this
          // user's id is another tab/window of the same account and must be
          // applied too (C-03).
          let captured: string[]|undefined
          let acceptedInkNotice=false
          if(import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1'&&event.payload.operationId){
            const intent=assistanceIntents.current.get(event.payload.operationId)
            if(intent){
              assistanceIntents.current.delete(event.payload.operationId)
              const revision=event.payload.boardRevision??event.payload.version
              if((intent.layer==='text'||intent.layer==='ink')&&intent.owner===event.senderId&&intent.room===roomCode&&intent.expires>Date.now()){
                if(typeof revision==='number'&&revision<syncController.getAcceptedRevision())return
                if(intent.layer==='text')captured=intent.objectIds
                else if(Array.isArray(event.payload.changedIds)&&
                  JSON.stringify([...event.payload.changedIds].sort())===JSON.stringify([...intent.objectIds].sort())){
                  captured=intent.objectIds
                  acceptedInkNotice=true
                }
              }
            }
          }
          syncController.applyRemoteElements(
            excalidrawApiRef.current,
            event.payload.elements,
            {
              live: true,
              serverVersion: event.payload.boardRevision ?? event.payload.version,
              ...(captured?{captureAcceptedIds:captured}:{}),
            },
          )
          if(import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1'&&acceptedInkNotice)notify('The reviewed smoothed ink copy was accepted by the classroom.')
          const liveApi = excalidrawApiRef.current
          if (liveApi) {
            void hydrateLessonFiles(
              liveApi,
              event.payload.elements as readonly { type?: string; fileId?: unknown }[],
            )
          }
          return
        }

        if (event.type === 'BOARD_ACK') {
          if (event.payload?.mode === 'clear') {
            const pending = pendingClearRef.current
            if (pending && pending.operationId === event.payload.operationId) {
              window.clearTimeout(pending.timer)
              pendingClearRef.current = null
              const revision =
                typeof event.payload.boardRevision === 'number'
                  ? event.payload.boardRevision
                  : typeof event.payload.version === 'number'
                    ? event.payload.version
                    : -1
              if (event.payload.applied === false) {
                pending.reject(
                  new Error('The room rejected the clear. Nothing was removed.'),
                )
              } else {
                applyClearedCollaborationState(revision, event.payload.lessonRevision, event.payload.graphRevision)
                pending.resolve()
              }
            }
            return
          }
          const upload = pendingBoardUploadRef.current
          const isRecoveryUpload = upload !== null && upload.operationId === event.payload.operationId
          if (isRecoveryUpload) {
            window.clearTimeout(upload.timer)
            pendingBoardUploadRef.current = null
            if (event.payload.applied === false) {
              upload.reject(new Error('The room rejected the board upload. Nothing was discarded.'))
            } else {
              upload.resolve()
            }
          }
          const outcome = syncController.handleBoardAck(
            excalidrawApiRef.current,
            event.payload,
            (pendingElements, meta) => {
              wsClientRef.current?.sendBoardUpdate([...pendingElements], meta)
            },
          )
          if (outcome.conflict) {
            setDesync({
              kind: 'conflict',
              serverElements: [...outcome.conflict.serverElements],
              serverVersion: outcome.conflict.serverRevision,
            })
            notify(
              outcome.conflict.kind === 'conflict'
                ? 'Another participant edited the same drawing. Choose which copy to keep.'
                : outcome.conflict.message ?? 'The board change was not accepted.',
              'rejected',
            )
            if (excalidrawApiRef.current && outcome.conflict.serverElements.length > 0) {
              void hydrateLessonFiles(
                excalidrawApiRef.current,
                outcome.conflict.serverElements as readonly { type?: string; fileId?: unknown }[],
              )
            }
          } else if (outcome.matched && outcome.applied) {
            if (!isRecoveryUpload) setDesync((current) => (current?.kind === 'conflict' ? null : current))
            const ackElements = event.payload.elements
            if (excalidrawApiRef.current && Array.isArray(ackElements)) {
              void hydrateLessonFiles(
                excalidrawApiRef.current,
                ackElements as readonly { type?: string; fileId?: unknown }[],
              )
            }
          }
          return
        }

        if (event.type === 'GRAPH_INSPECTION') {
          const sample=event.payload
          if(!sample||typeof sample.graphId!=='string'||!Number.isInteger(sample.revision))return
          if(sample.point===null){
            setInspection(previous=>previous?.graphId===sample.graphId?null:previous)
            return
          }
          const graph=findGraph(graphsRef.current,sample.graphId)
          if(!graph||graphRevisionOf(graph)!==sample.revision)return
          clearTimeout(inspectionExpiry.current)
          setInspection(sample)
          inspectionExpiry.current=setTimeout(()=>setInspection(previous=>previous===sample?null:previous),2000)
          return
        }

        if (event.type === 'SCENE_POINTER') {
          const key = `${event.senderId}:${event.payload.sceneId}:${event.payload.kind}`
          const ttl = event.payload.kind === 'laser' ? LASER_TTL_MS : 3000
          const pointer = { ...event.payload, expires: Date.now() + ttl }
          setScenePointers((current) => ({ ...current, [key]: pointer }))
          window.setTimeout(() => setScenePointers((current) => {
            if (current[key] !== pointer) return current
            const next = { ...current }
            delete next[key]
            return next
          }), ttl)
          return
        }

        if (event.type === 'HIGHLIGHT_UPDATE') {
          const { userId, userName, strokes } = event.payload
          setHighlightMap((prev) => {
            if (strokes.length === 0) {
              const next = { ...prev }
              delete next[userId]
              return next
            }
            return {
              ...prev,
              [userId]: { userId, userName, strokes },
            }
          })
          return
        }

        if (event.type === 'HIGHLIGHT_REMOVE') {
          const { userId, userName, strokes } = event.payload
          setHighlightMap((prev) => {
            if (strokes.length === 0) {
              const next = { ...prev }
              delete next[userId]
              return next
            }
            const existing = prev[userId]
            return {
              ...prev,
              [userId]: {
                userId,
                userName: userName || existing?.userName || '',
                strokes,
              },
            }
          })
          return
        }

        if (event.type === 'HIGHLIGHT_STROKE_ADD') {
          const { userId, userName, stroke } = event.payload
          setHighlightMap((prev) => {
            const existing = prev[userId]?.strokes ?? []
            const strokes = existing.some((item) => item.id === stroke.id)
              ? existing.map((item) => (item.id === stroke.id ? stroke : item))
              : [...existing, stroke]
            return {
              ...prev,
              [userId]: {
                userId,
                userName: prev[userId]?.userName || userName,
                strokes,
              },
            }
          })
          return
        }

        if (event.type === 'LASER_POINTS') {
          // Transient, never persisted, never gated by showClassHighlights.
          const { gestureId, points } = event.payload
          const location = event.payload.space === 'board'
            ? { space: 'board' as const }
            : { space: event.payload.space, graphId: event.payload.graphId }
          const key = `${event.senderId}:${gestureId}`
          const now = Date.now()
          setRemoteLaserTrails((prev) => {
            const existing = prev.find((trail) => trail.key === key && trail.space === location.space &&
              (trail.space === 'board' || (location.space !== 'board' && trail.graphId === location.graphId)))
            const fresh = points.map(([x, y]) => ({ x, y, at: now }))
            const merged = [...(existing?.points ?? []), ...fresh].slice(-240)
            const next = prev.filter((trail) => trail.key !== key && trail.points.some((point) => now - point.at < 1000))
            next.push({ ...location, key, points: merged })
            return next.slice(-64)
          })
          return
        }

        if (event.type === 'HIGHLIGHT_CLEAR_ALL') {
          setHighlightMap({})
          setScenePointers({})
          notify('The host cleared all highlight overlays.')
          return
        }

        if (event.type === 'EQUATION_CREATED') {
          const incoming = event.payload.equation
          setEquations((prev) =>
            prev.some((eq) => eq.id === incoming.id) ? prev : [...prev, incoming],
          )
          return
        }

        if (event.type === 'OBJECT_MOVED') {
          const updated = equationContent(event.payload)
          setEquations((prev) =>
            prev.map((eq) => (eq.id === updated.id ? updated : eq)),
          )
          return
        }

        if (event.type === 'OBJECT_DELETED') {
          const deletedId = event.payload.id
          setEquations((prev) => prev.filter((eq) => eq.id !== deletedId))
          return
        }

        if (event.type === 'GRAPH_CREATED') {
          const { graph, operationId, graphRevision, acknowledged, restoredAnnotations } = event.payload
          const pending = takeGraphAck(acknowledged ? operationId : undefined)
          if (!graphCollectionOrder.current.acceptLifecycle(graph.id, graphRevision, true)) return
          // Keep the socket's membership mirror current even if Create and its
          // first edit arrive before React commits the queued state changes.
          graphsRef.current = applyServerGraph(graphsRef.current, graph)
          // Normal create acknowledgements are our own writes, not competing
          // edits. Never discard the local delete/redo entry on our own receipt.
          if (!pending) {
            adoptServerGraph(graph)
            if(import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1'&&operationId&&acknowledged){
              const intent=assistanceIntents.current.get(operationId)
              if(intent){
                assistanceIntents.current.delete(operationId)
                if(intent.layer==='graph'&&intent.owner===event.senderId&&intent.room===roomCode&&intent.expires>Date.now()&&intent.objectIds.length===1&&intent.objectIds[0]===graph.id){
                  graphHistoryRef.current=recordEntry(graphHistoryRef.current,{graphId:graph.id,before:null,after:graph,label:'add graph'})
                  syncGraphHistoryView()
                }
              }
            }
          } else {
            setGraphs((prev) => applyServerGraph(prev, graph))
            lastCommittedGraphRef.current.set(graph.id, graph)
            lastServerGraphRef.current.set(graph.id, graph)
          }
          if (restoredAnnotations) {
            deletedGraphIdsRef.current.delete(graph.id)
            deletedAnnotationTargets.current.delete(graph.id)
            publishedGraphIdsRef.current.add(graph.id)
            let marks = graphAnnotationsRef.current
            for (const mark of restoredAnnotations) {
              const revision = mark.revision ?? 0
              if ((annotationVersions.current.get(mark.id) ?? -1) > revision) continue
              annotationVersions.current.set(mark.id, revision)
              publishedAnnotationIdsRef.current.add(mark.id)
              marks = upsertAnnotation(marks, mark)
            }
            adoptAnnotations(marks)
          }
          if (operationId) pending?.commitHistory?.(
            operationId, event.payload.graphAnnotationRevision, event.payload.restoredGraphObjectRevision,
          )
          return
        }

        if (event.type === 'GRAPH_PLACEMENT_PREVIEW') {
          const g = findGraph(graphsRef.current, event.payload.graphId)
          if (g && graphRevisionOf(g) === event.payload.baseRevision)
            placements.receive(event.senderId, event.payload)
          return
        }
        if (event.type === 'GRAPH_UPDATED') {
          placements.drop(event.payload.graph.id)
          const { graph, graphRevision } = event.payload
          // Content writes do not change membership. They can use the live
          // Create generation, but must never upsert a missing/deleted graph.
          if (!graphCollectionOrder.current.allowsContentChange(
            graph.id, graphRevision, Boolean(findGraph(graphsRef.current, graph.id)),
          )) return
          if (isGraphSpec(graph)) {
            const known = lastServerGraphRef.current.get(graph.id)
            if (known && graphRevisionOf(known) > graphRevisionOf(graph)) return
            if (pendingWritesRef.current.has(graph.id)) {
              // Keep the local draft on screen while remembering the peer's
              // authoritative copy to reconcile with the exact pending receipt.
              lastServerGraphRef.current.set(graph.id, keepTeachingPose(known, graph))
              lessonSyncRef.current.notifyChange()
              graphHistoryRef.current = dropGraphHistory(graphHistoryRef.current, graph.id)
              syncGraphHistoryView()
              return
            }
          }
          adoptServerGraph(graph)
          return
        }

        if (event.type === 'GRAPH_DELETED') {
          placements.drop(event.payload.graphId)
          const { graphId, acknowledged, operationId, graphRevision } = event.payload
          const pending = takeGraphAck(acknowledged ? operationId : undefined)
          if (!graphCollectionOrder.current.acceptLifecycle(graphId, graphRevision, false)) return
          if(presentationRef.current.expandedGraphId===graphId)adoptClassPresentation({...presentationRef.current,expandedGraphId:null},room?.ownerId??'')
          setMarkPreviews(previous=>Object.fromEntries(Object.entries(previous).filter(([,entry])=>entry.mark.graphId!==graphId)))
          setHighlightMap((current) => Object.fromEntries(Object.entries(current).flatMap(([ownerId, layer]) => {
            const strokes = layer.strokes.filter((stroke) => stroke.graphId !== graphId).map((stroke) =>
              stroke.aboveGraphs ? { ...stroke, aboveGraphs: stroke.aboveGraphs.filter((entry) => entry.graphId !== graphId) } : stroke)
            return strokes.length ? [[ownerId, { ...layer, strokes }]] : []
          })))
          setRemoteLaserTrails((current) => current.filter((trail) => trail.space === 'board' || trail.graphId !== graphId))
          // Nothing about a deleted graph may be sent again or re-applied
          // by an acknowledgement after that id is restored.
          forgetPendingGraphUpdates(graphId)
          deletedGraphIdsRef.current.add(graphId)
          teachingViews.cancel(graphId)
          const without = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== graphId))
          setLocalViews(without); setSharedViews(without); setRemoteCameras(without)
          graphPreviewBases.current.delete(graphId)
          delete liveSceneCameras.current[graphId]
          lastServerGraphRef.current.delete(graphId)
          // Causal commit: persist the graph and marks as a single accepted
          // board change. No optimistic empty graph layer before confirmation.
          graphsRef.current = removeGraph(graphsRef.current, graphId)
          setGraphs((prev) => removeGraph(prev, graphId))
          adoptAnnotations(removeAnnotationsForGraph(graphAnnotationsRef.current, graphId))
          publishedGraphIdsRef.current.delete(graphId)
          lastCommittedGraphRef.current.delete(graphId)
          setSelectedGraphId((current) => (current === graphId ? null : current))
          if (!pending) {
            graphHistoryRef.current = dropGraphHistory(graphHistoryRef.current, graphId)
            syncGraphHistoryView()
          } else if (operationId) {
            pending.commitHistory?.(operationId, undefined)
          }
          deletedAnnotationTargets.current.add(graphId)
          annotationHistory.current.removeGraph(graphId)
          for (const [sequence, pending] of pendingAnnotationActions.current) {
            if (pending.graphId === graphId) finishAnnotationCommand(sequence)
          }
          refreshAnnotationHistory((value) => value + 1)
          return
        }

        if(event.type==='GRAPH_ANNOTATION_PREVIEW'){
          const {graphId,preview}=event.payload
          if(!preview){clearMarkPreview(event.senderId,graphId);return}
          if(preview.authorId!==event.senderId || preview.graphId!==graphId ||
              !findGraph(graphsRef.current,graphId) || !Array.isArray(preview.points) || preview.points.length>64 ||
              graphAnnotationsRef.current.some(mark=>mark.id===preview.id))return
          setMarkPreviews(previous=>({...previous,[event.senderId]:{mark:preview,receivedAt:Date.now()}}))
          return
        }
        if (event.type === 'GRAPH_ANNOTATION_ADDED') {
          const { annotation, sequence } = event.payload
          clearMarkPreview(annotation.authorId,annotation.graphId)
          const revision = annotation.revision ?? 0
          if ((annotationVersions.current.get(annotation.id) ?? -1) <= revision &&
              !deletedAnnotationTargets.current.has(annotation.graphId)) {
            annotationVersions.current.set(annotation.id, revision)
            adoptAnnotations(upsertAnnotation(graphAnnotationsRef.current, annotation))
            publishedAnnotationIdsRef.current.add(annotation.id)
          }
          finishAnnotationCommand(sequence, { mark: annotation, revision })
          return
        }

        if (event.type === 'SCENE_ANNOTATIONS_PRUNED') {
          const ids = new Set<string>()
          for (const { annotationId, revision } of event.payload.marks) {
            if ((annotationVersions.current.get(annotationId) ?? -1) <= revision) {
              annotationVersions.current.set(annotationId, revision)
              ids.add(annotationId)
            }
          }
          adoptAnnotations(graphAnnotationsRef.current.filter((mark) => !ids.has(mark.id)))
          annotationHistory.current.removeMarks(ids)
          for (const [sequence, pending] of pendingAnnotationActions.current) {
            if (ids.has(pending.id)) finishAnnotationCommand(sequence)
          }
          refreshAnnotationHistory((value) => value + 1)
          return
        }

        if (event.type === 'GRAPH_ANNOTATION_REMOVED') {
          const { annotationId, sequence } = event.payload
          const revision = event.payload.revision ?? 0
          if ((annotationVersions.current.get(annotationId) ?? -1) <= revision) {
            annotationVersions.current.set(annotationId, revision)
            adoptAnnotations(removeAnnotation(graphAnnotationsRef.current, annotationId))
          }
          finishAnnotationCommand(sequence, { mark: null, revision })
          return
        }

        if (event.type === 'GRAPH_ANNOTATION_REJECTED') {
          finishAnnotationCommand(event.payload.sequence)
          notify(event.payload.message, 'rejected')
          return
        }

        if (event.type === 'GRAPH_CAMERA_CHANGED') {
          const { graphId, camera, revision, graphRevision, presentationRevision } = event.payload
          const graph = findGraph(graphsRef.current, graphId)
          if (!graph || !isScene3DSpec(graph)) return
          if (graphRevision !== undefined && !graphCollectionOrder.current.allowsContentChange(graphId, graphRevision, true)) return
          if (event.payload.presentationBase !== undefined && event.payload.presentationBase < (graph.presentationRevision ?? 0)) return
          if (revision !== undefined && graphRevision !== undefined) {
            if (presentationRevision === undefined || presentationRevision < (graph.presentationRevision ?? 0)) return
            if (presentationRevision === (graph.presentationRevision ?? 0)) {
              // The host can interrupt a preview back to the exact saved pose.
              // The server confirms it without incrementing presentationRevision.
              // Clear only this matching temporary preview, never an older or
              // different authoritative pose and never a content/history write.
              setRemoteCameras(prev => {
                const next = retractSameRevisionScenePreview(graph,prev[graphId],camera,presentationRevision)
                return !next || next === prev[graphId] ? prev : {...prev,[graphId]:next}
              })
              return
            }
            adoptPresentation(graphId, g => isScene3DSpec(g)
              ? {...g, presentationCamera: camera, presentationRevision} : g)
          }
          setRemoteCameras(prev => {
            const prior=prev[graphId], base=event.payload.presentationBase
            if (revision === undefined && prior?.preview && base !== undefined &&
              prior.presentationBase !== undefined && base < prior.presentationBase) return prev
            return {...prev,[graphId]:{camera,nonce:(prior?.nonce??0)+1,preview:revision===undefined,
              ...(revision===undefined&&base!==undefined?{presentationBase:base}:{})}}
          })
          return
        }

        if (event.type === 'GRAPH_VIEW_PREVIEW') {
          const { graphId, view } = event.payload
          const graph = findGraph(graphsRef.current, graphId)
          if (graph && isGraphSpec(graph) &&
              (event.payload.graphRevision === undefined || graphCollectionOrder.current.allowsContentChange(graphId, event.payload.graphRevision, true)) &&
              (event.payload.presentationBase ?? 0) >= (graph.presentationRevision ?? 0)) {
            const base=event.payload.presentationBase, previous=graphPreviewBases.current.get(graphId)
            if(base!==undefined&&previous!==undefined&&base<previous)return
            if(base!==undefined)graphPreviewBases.current.set(graphId,base)
            else graphPreviewBases.current.delete(graphId)
            setSharedViews(prev => ({ ...prev, [graphId]: view }))
          }
          return
        }

        if (event.type === 'GRAPH_VIEW_CHANGED') {
          const { graphId, graphRevision, view, revision, presentationRevision } = event.payload
          if (!graphCollectionOrder.current.allowsContentChange(
            graphId, graphRevision, Boolean(findGraph(graphsRef.current, graphId)),
          )) return
          const graph = findGraph(graphsRef.current, graphId)
          if (!graph || !isGraphSpec(graph)) return
          if (presentationRevision !== undefined) {
            if (presentationRevision < (graph.presentationRevision ?? 0)) return
            if (presentationRevision === (graph.presentationRevision??0)) {
              if(canRetractSameRevisionGraphPreview(graph,graphPreviewBases.current.get(graphId),view,presentationRevision)) {
                graphPreviewBases.current.delete(graphId)
                // Use the exact saved window object to end the temporary
                // interpolation, without adopting any content/mutation.
                setSharedViews(prev=>({...prev,[graphId]:graph.presentationView!}))
              }
              return
            }
            graphPreviewBases.current.delete(graphId)
            adoptPresentation(graphId, g => isGraphSpec(g) ? {...g, presentationView: view, presentationRevision} : g)
            setSharedViews(prev => ({...prev, [graphId]:view}))
            return
          }
          if (revision < graphRevisionOf(graph)) return
          graphPreviewBases.current.delete(graphId)
          setSharedViews((prev) => ({ ...prev, [graphId]: view }))
          adoptPresentation(graphId, (g) => isGraphSpec(g) && graphRevisionOf(g) <= revision
            ? { ...g, view, meta: { ...(g.meta ?? { createdBy: '', createdAt: '' }), revision } } : g)
          return
        }

        if (event.type === 'MEETING_ENDING') {
          const hostName = event.payload.endedBy || 'the host'
          setEndingByName(hostName)
          notify(
            `${hostName} is ending the session. The board is frozen while the final save completes.`,
          )
          return
        }

        if (event.type === 'MEETING_END_CANCELLED') {
          setEndingByName('')
          notify('Session ending was cancelled. The board is editable again.')
          return
        }

        if (event.type === 'MEETING_ENDED') {
          setEndingByName('')
          setEndedByName(event.payload.endedBy || 'the host')
          markRoomEnded(roomCode)
          client.disconnect()
          return
        }

        if (event.type === 'CLASS_PRESENTATION') {
          adoptClassPresentation(event.payload,room?.ownerId??'')
          return
        }

        if (event.type === 'USER_PRESENCE') {
          if(event.payload.presentation) adoptClassPresentation(event.payload.presentation,room?.ownerId??'')
          if (event.payload.joinReady) applyEvidence(joinGate.receipt(event.payload.joinReady))
          placements.retain(event.payload.onlineUserIds)
          applyRoomPresence(roomCode, event.payload.onlineUserIds)
          // Someone who left should not leave a cursor frozen on the board.
          setCursors((prev) => retainOnlineCursors(prev, event.payload.onlineUserIds))
          setMarkPreviews(prev=>Object.fromEntries(Object.entries(prev).filter(([id])=>event.payload.onlineUserIds.includes(id))))
          if (event.payload.refreshMembers) {
            void refreshRoom(roomCode)
          }
          return
        }

        if (event.type === 'CURSOR_UPDATE') {
          const { userId, userName, x, y, graphId, erasing } = event.payload
          if(presentationRef.current.hideParticipantCursors && userId!==room?.ownerId)return
          if(graphId!==undefined && (typeof graphId!=='string' || !findGraph(graphsRef.current,graphId) ||
             x<0 || x>1 || y<0 || y>1))return
          // The server derives identity, but this payload still crossed the
          // network, so it is validated before it becomes render state.
          if (
            typeof userId !== 'string' ||
            userId.length === 0 ||
            typeof x !== 'number' ||
            typeof y !== 'number' ||
            !Number.isFinite(x) ||
            !Number.isFinite(y)
          ) {
            return
          }
          setCursors((prev) =>
            upsertCursor(prev, {
              userId,
              userName: typeof userName === 'string' && userName ? userName : 'Participant',
              x,
              y,
              updatedAt: Date.now(),
              ...(graphId ? {graphId}:{}),
              ...(erasing === true ? { erasing: true } : {}),
            }),
          )
          return
        }

        if (event.type === 'HAND_STATE') {
          // Full-list snapshot from the server, so reconnect and duplicate
          // frames all converge on the same queue.
          setHandRequests(parseHandRequests(event.payload?.requests))
          return
        }

        if (event.type === 'PERMISSION_CHANGED') {
          if (event.payload.revokeAll) setCursors(previous => clearEraserTrails(previous, id => id !== room?.ownerId))
          else if (event.payload.userId && (event.payload.canWrite === false || event.payload.canHighlight === false)) {
            setCursors(previous => clearEraserTrails(previous, id => id === event.payload.userId))
          }
          if(event.payload.revokeAll) {setMarkPreviews(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>id===room?.ownerId)))}
          else if((event.payload.canWrite===false || event.payload.canHighlight===false) && event.payload.userId)clearMarkPreview(event.payload.userId)
          if(event.payload.revokeAll) placements.clear()
          else if(event.payload.canWrite === false && event.payload.userId){
            placements.clear(event.payload.userId)
            if(event.payload.userId===currentUser.id) placements.end(false)
          }
          if (event.payload.userId && event.payload.canHighlight === false) {
            const prefix = event.payload.userId + ':'
            setScenePointers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(prefix))))
            setRemoteLaserTrails((current) => current.filter((trail) => !trail.key.startsWith(prefix)))
          }
          if ((event.payload.revokeAll && !isHostView) ||
              (event.payload.userId === currentUser.id && event.payload.canWrite === false)) {
            nativeWriterAllowedRef.current = false
            syncController.discardLocalChanges()
          } else if (event.payload.userId === currentUser.id && event.payload.canWrite === true) {
            nativeWriterAllowedRef.current = true
            if (nativeJoinReadyRef.current && nativeSnapshotAppliedRef.current) {
              syncController.resumeTransport(undefined, false)
            }
          }
          applyPermissionEvent(roomCode, event.payload)
          if (event.payload.revokeAll && !isHostView) {
            notify('The host turned off board editing for everyone else.')
          } else if (event.payload.userId === currentUser.id) {
            notify(
              event.payload.canWrite
                ? 'The host granted you board write permission.'
                : 'Your board write permission is disabled (view-only).',
            )
          }
          return
        }

        if (event.type === 'GRAPH_UPDATE_ACK') {
          const receipt = event.payload
          const expected = pendingGraphAcksRef.current.get(receipt.operationId)
          if (expected && isGraphSpec(expected.spec) && expected.graphId !== receipt.graphId) return
          const pending = takeGraphAck(receipt.operationId)
          if (pending?.kind === 'update' && isScene3DSpec(pending.spec)) {
            const latest = lastCommittedGraphRef.current.get(receipt.graphId)
            const write = { ...pending, spec: pending.spec }
            const known = lastServerGraphRef.current.get(receipt.graphId)
            const visible = findGraph(graphsRef.current, receipt.graphId)
            if (deletedGraphIdsRef.current.has(receipt.graphId)) return
            const confirmed = reconcileAppliedSceneAck(write, receipt, visible, latest, known)
            if (confirmed) {
              const { restoreFrom } = confirmed
              const accepted = keepTeachingPose(known, confirmed.accepted)
              lastServerGraphRef.current.set(receipt.graphId, accepted)
              if (restoreFrom) {
                // Apply only over the exact copy our stale rollback exposed.
                // Never create a missing card from a content receipt.
                const install = (graph: AnyGraphSpec): AnyGraphSpec =>
                  graph.id === receipt.graphId && graphRevisionOf(graph) === graphRevisionOf(restoreFrom) &&
                    sameGraphContent(graph, restoreFrom) ? accepted : graph
                lastCommittedGraphRef.current.set(receipt.graphId, accepted)
                graphsRef.current = graphsRef.current.map(install)
                setGraphs((prev) => prev.map(install))
                if (pending.sceneHistoryLabel && graphRevisionOf(restoreFrom) === pending.baseRevision) {
                  graphHistoryRef.current = recordEntry(graphHistoryRef.current, {
                    graphId: accepted.id, before: restoreFrom, after: accepted, label: pending.sceneHistoryLabel,
                  })
                  syncGraphHistoryView()
                }
              }
              if ((restoreFrom || (visible && sameGraphContent(visible, accepted))) &&
                  ![...pendingGraphAcksRef.current.values()].some((entry) => entry.graphId === receipt.graphId)) {
                setNotices((prev) => clearNotices(prev, (notice) => notice.dedupeKey === `scene-ack:${receipt.graphId}`))
              }
              return
            }
            const revision = sceneNoopAckRevision(write, receipt, latest, known)
            if (revision !== null && latest) {
              // Retag metadata only. Do not replace a newer revision or erase
              // a live preview which has not been submitted yet.
              const retag = (graph: AnyGraphSpec): AnyGraphSpec =>
                graph.id === receipt.graphId && isScene3DSpec(graph) &&
                graph.meta?.revision === pending.baseRevision + 1
                  ? { ...graph, meta: { ...graph.meta, revision } }
                  : graph
              lastCommittedGraphRef.current.set(receipt.graphId, retag(latest))
              graphsRef.current = graphsRef.current.map(retag)
              setGraphs((prev) => prev.map(retag))
            }
          } else if (pending?.kind === 'update' && isGraphSpec(pending.spec)) {
            onCartesianAck(receipt)
          }
          return
        }

        if (event.type === 'ERROR') {
          if (typeof event.payload.operationId === 'string') {
            const pending = pendingGraphAcksRef.current.get(
              event.payload.operationId,
            )
            if (pending && isGraphSpec(pending.spec) && event.payload.code === 'STALE_GRAPH' &&
                event.payload.graph?.id !== pending.graphId) return
            if (pending) {
              window.clearTimeout(pending.timer)
              pendingGraphAcksRef.current.delete(event.payload.operationId)
            }
          }
          if (event.payload.annotationId) {
            publishedAnnotationIdsRef.current.delete(event.payload.annotationId)
            client.requestSnapshot()
          }
          if (
            pendingClearRef.current &&
            typeof event.payload?.operationId === 'string' &&
            pendingClearRef.current.operationId === event.payload.operationId
          ) {
            const pending = pendingClearRef.current
            pendingClearRef.current = null
            window.clearTimeout(pending.timer)
            pending.reject(
              new Error(
                event.payload.message || 'The room rejected the clear. Nothing was removed.',
              ),
            )
            return
          }
          const boardOperationId =
            typeof event.payload.operationId === 'string' &&
            typeof event.payload.boardRevision === 'number'
              ? event.payload.operationId
              : null
          const pendingBoardMutation = syncController.getPendingMutation()
          if (
            boardOperationId !== null ||
            (pendingBoardMutation !== null && event.payload.code === 'FORBIDDEN_WRITE')
          ) {
            const boardConflict = syncController.handleBoardReject(
              event.payload.code,
              event.payload.message,
              boardOperationId,
              typeof event.payload.boardRevision === 'number'
                ? event.payload.boardRevision
                : undefined,
            )
            if (boardConflict) {
              setDesync({
                kind: 'conflict',
                serverElements: [...boardConflict.serverElements],
                serverVersion: boardConflict.serverRevision,
              })
              notify(
                event.payload.message || 'The board change was not accepted.',
                'rejected',
              )
              return
            }
          }
          // A duplicate publish is expected: a second tab, or a reconnect after a
          // restart, re-sends a graph the room already has. The graph is present
          // either way, so this is not a state the teacher needs to act on.
          if (event.payload.code === 'GRAPH_EXISTS') {
            console.warn('graph already published in this room; ignoring the duplicate')
          } else if (
            event.payload.code === 'GRAPH_WAS_DELETED' &&
            typeof event.payload.graphId === 'string'
          ) {
            // The room deleted this graph in this epoch and this client tried to
            // bring its copy back (a reconnect, or a restore from a lesson saved
            // before the deletion). The delete wins: drop the copy here too, so
            // the next autosave cannot write it back into the durable lesson.
            const deletedId = event.payload.graphId
            forgetPendingGraphUpdates(deletedId)
            deletedGraphIdsRef.current.add(deletedId)
            publishedGraphIdsRef.current.delete(deletedId)
            lastServerGraphRef.current.delete(deletedId)
            graphHistoryRef.current = dropGraphHistory(graphHistoryRef.current, deletedId)
            syncGraphHistoryView()
            setGraphs((prev) => prev.filter((graph) => graph.id !== deletedId))
            setSelectedGraphId((current) => (current === deletedId ? null : current))
            adoptAnnotations(removeAnnotationsForGraph(graphAnnotationsRef.current, deletedId))
          } else if (
            event.payload.code === 'EQUATION_WAS_DELETED' &&
            typeof event.payload.equationId === 'string'
          ) {
            const deletedEquation = event.payload.equationId
            setEquations((prev) => prev.filter((eq) => eq.id !== deletedEquation))
          } else if (!(event.payload.code === 'STALE_GRAPH' && event.payload.graph)) {
            notify(event.payload.message, 'rejected')
          }
          // A refused graph write leaves the client holding a revision the
          // server does not have. What to do about it depends on *which fields*
          // moved, not on the revision number: a revision only says that
          // something changed.
          if (event.payload.code === 'STALE_GRAPH' && event.payload.graph) {
            const current = event.payload.graph
            if (isScene3DSpec(current)) {
              const known = lastServerGraphRef.current.get(current.id)
              if (!findGraph(graphsRef.current, current.id) || deletedGraphIdsRef.current.has(current.id) ||
                  (known && graphRevisionOf(known) > graphRevisionOf(current))) return
              // Some stale replies are followed by a positive receipt for the
              // exact same mutation. Keep the socket-visible rollback in step
              // with React even when a receipt arrives before the next render.
              graphsRef.current = applyServerGraph(graphsRef.current, current, { force: true })
              // A stale reply alone never authorizes writing over the room copy.
              notify(
                'A 3D graph edit was not saved. The board is showing the room’s copy until the edit is confirmed.',
                'conflict', `scene-ack:${current.id}`,
              )
              adoptServerGraph(current, true)
              return
            }

            if (!isGraphSpec(current) || !cartesianIsLive(current.id)) return
            const write = pendingWritesRef.current.get(current.id)
            // A response without our exact ID can belong to an earlier card
            // lifetime or an untracked delete. Never replay it as a new edit.
            if (!write || event.payload.operationId !== write.operationId) return
            takeGraphAck(write.operationId)
            pendingWritesRef.current.delete(current.id)
            const known = lastServerGraphRef.current.get(current.id)
            const authoritative = known && isGraphSpec(known) && graphRevisionOf(known) > graphRevisionOf(current) ? known : current
            lastServerGraphRef.current.set(current.id, authoritative)
            graphHistoryRef.current = dropGraphHistory(graphHistoryRef.current, current.id)
            syncGraphHistoryView()
            // Equal to our earlier submission? Only the subsequent gesture
            // remains. Both paths use the same validated three-way decision.
            onCartesianStale(outstandingIntent(write, authoritative), authoritative)
          }
        }
      },
    })

    const pendingGraphAcks = pendingGraphAcksRef.current
    wsClientRef.current = client
    resumeNativeJoinRef.current = resumeNativeJoin
    syncController.pauseTransport()
    client.connect()

    return () => {
      teachingViews.clear()
      placements.clear()
      inspectionPublisher.clear(false);clearTimeout(inspectionExpiry.current);setInspection(null)
      clearTimeout(cursorTimer.current)
      client.disconnect()
      wsClientRef.current = null
      resumeNativeJoinRef.current = () => {}
      retireNativeJoin()
      syncController.dispose()
      // The socket is gone, so no ack can arrive for anything still waiting.
      for (const entry of pendingGraphAcks.values()) {
        window.clearTimeout(entry.timer)
      }
      pendingGraphAcks.clear()
      localAssistanceIntents?.clear()
    }
  }, [
    placements,
    inspectionPublisher,
    teachingViews,
    authReady,
    isAuthenticated,
    activeRoomCode,
    isRoomActive,
    myAdmissionStatus,
    currentUser.id,
    isHostView,
    room?.ownerId,
    syncController,
    hydrateLessonFiles,
    evictLocalMember,
    markRoomEnded,
    applyRoomPresence,
    applyPermissionEvent,
    applyViewerSnapshot,
    refreshRoom,
    publishGraphs,
    publishAnnotations,
    adoptAnnotations,
    adoptServerGraph,
    forgetPendingGraphUpdates,
    finishAnnotationCommand,
    applyClearedCollaborationState,
    syncGraphHistoryView,
    notify,
    setTool,
  ])

  const handleExcalidrawAPI = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      excalidrawApiRef.current = api
      setExcalidrawAPI(api)
      if (pendingSnapshotRef.current) {
        const meta = pendingSnapshotMetaRef.current
        const decision = syncController.applyRemoteElements(
          api,
          pendingSnapshotRef.current,
          {
            isSnapshot: true,
            stateLost: meta?.stateLost ?? false,
            epoch: meta?.epoch,
            serverVersion: meta?.serverVersion,
          },
        )
        if (decision === 'state-lost' || decision === 'conflict-local-content') {
          setDesync({
            kind: decision === 'state-lost' ? 'lost' : 'conflict',
            serverElements: pendingSnapshotRef.current,
            serverVersion: meta?.serverVersion ?? -1,
          })
        }
        pendingSnapshotRef.current = null
        pendingSnapshotMetaRef.current = null
        // When the authoritative snapshot predates the vendor API callback,
        // applying its image elements is also a restore. Do not depend on a
        // later unrelated BOARD_ACK or an unequal durable lesson to fetch bytes.
        if (decision === 'apply' || decision === 'apply-empty') {
          void hydrateLessonFiles(api, api.getSceneElementsIncludingDeleted(), undefined, true)
          nativeSnapshotAppliedRef.current = true
          resumeNativeJoinRef.current()
        }
      }
      // The saved copy is applied after any live snapshot, because it was
      // chosen precisely because the live board was empty.
      if (pendingLessonRestoreRef.current) {
        const scene = pendingLessonRestoreRef.current
        pendingLessonRestoreRef.current = null
        applyRestoredSceneToBoard(api, scene.scene,scene.layers)
      }
    },
    [applyRestoredSceneToBoard, hydrateLessonFiles, syncController, setExcalidrawAPI, setDesync],
  )

  const handleSceneChange = useCallback(
    (elements: SceneElements) => {
      // A non-writer has no editing surface, but a stray shortcut or a paste can
      // still mutate the local scene. Put the authoritative scene back instead
      // of leaving edits on screen that will never be shared or saved.
      if ((!canViewerWrite || endingByName) && !syncController.isApplyingRemoteNow) {
        if (sceneFingerprint(elements) !== syncController.getAcceptedFingerprint()) {
          const accepted = syncController.getAcceptedElements()
          syncController.forceApply(excalidrawApiRef.current, accepted)
          return
        }
      }

      // Native deletion retires an in-flight binary read for that removed file.
      // Late bytes cannot be inserted after a delete/clear/room transition.
      const api = excalidrawApiRef.current
      if (api) lessonImageHydrator.prune(imageAuthority, api, elements)
      if (uploadFailuresRef.current.size) {
        const liveFiles = new Set(imageFileIds(elements.filter(element => !element.isDeleted)))
        for (const id of uploadFailuresRef.current.keys()) if (!liveFiles.has(id)) {
          uploadFailuresRef.current.delete(id)
          setNotices(prev => clearNotices(prev, n => n.dedupeKey === 'lesson-image-admission:' + id))
          const timer = uploadRetryTimersRef.current.get(id)
          if (timer !== undefined) window.clearTimeout(timer)
          uploadRetryTimersRef.current.delete(id)
        }
      }
      // Saving does not depend on the socket: a dropped connection must not stop
      // the durable copy from being written.
      notifyLessonChange()
      uploadSceneImages()
      if (!isAuthenticated || !wsClientRef.current) return
      syncController.scheduleLocalBroadcast(
        elements,
        canViewerWrite,
        (latestElements, meta) => {
          wsClientRef.current?.sendBoardUpdate([...latestElements], meta)
        },
        undefined,
        hasReadyNativeImage,
      )
    },
    [
      isAuthenticated,
      canViewerWrite,
      endingByName,
      lessonImageHydrator,
      imageAuthority,
      notifyLessonChange,
      uploadSceneImages,
      syncController,
      hasReadyNativeImage,
      setNotices,
    ],
  )


  const updateMyHighlights = (nextStrokes: HighlightStroke[]) => {
    // Whole-list replacement is kept for erase/clear/undo paths that already
    // resolved against the latest layer snapshot. New strokes use the
    // operation-based addMyHighlightStroke below so concurrent quick strokes
    // never overwrite each other (M8.S3 highlighter lifecycle).
    const resolved = nextStrokes
    setHighlightMap((prev) => {
      if (resolved.length === 0) {
        const next = { ...prev }
        delete next[currentUser.id]
        return next
      }
      return {
        ...prev,
        [currentUser.id]: {
          userId: currentUser.id,
          userName: currentUser.name,
          strokes: resolved,
        },
      }
    })
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendHighlightUpdate(resolved)
    }
  }

  /** Operation-based highlighter commit: upsert one stroke by id. */
  const addMyHighlightStroke = (stroke: HighlightStroke) => {
    setHighlightMap((prev) => {
      const layer = prev[currentUser.id]
      const existing = layer?.strokes ?? []
      const nextStrokes = existing.some((item) => item.id === stroke.id)
        ? existing.map((item) => (item.id === stroke.id ? stroke : item))
        : [...existing, stroke]
      return {
        ...prev,
        [currentUser.id]: {
          userId: currentUser.id,
          userName: currentUser.name,
          strokes: nextStrokes,
        },
      }
    })
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendHighlightStrokeAdd(stroke)
    }
  }

  const handleErasePeerStroke = (ownerId: string, strokeId: string) => {
    if (!isHostView && (ownerId !== currentUser.id || !canViewerHighlight)) return
    setHighlightMap((prev) => {
      const layer = prev[ownerId]
      if (!layer) return prev
      const strokes = layer.strokes.filter((stroke) => stroke.id !== strokeId)
      if (strokes.length === layer.strokes.length) return prev
      if (strokes.length === 0) {
        const next = { ...prev }
        delete next[ownerId]
        return next
      }
      return { ...prev, [ownerId]: { ...layer, strokes } }
    })
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendRemoveHighlight(ownerId, strokeId)
    }
  }

  const myStrokes = highlightMap[currentUser.id]?.strokes ?? []
  const totalHighlightCount = Object.values(highlightMap).reduce(
    (sum, layer) => sum + layer.strokes.length,
    0,
  )

  const handleSaveEquation = (normalizedLatex: string) => {
    if (!canViewerWrite) return

    if (editingEquation) {
      const targetId = editingEquation.id
      setEquations((prev) =>
        prev.map((eq) =>
          eq.id === targetId ? { ...eq, latex: normalizedLatex } : eq,
        ),
      )
      if (isAuthenticated && wsClientRef.current) {
        wsClientRef.current.sendObjectMoved({
          id: targetId,
          latex: normalizedLatex,
        })
      }
      setIsEquationEditorOpen(false)
      setEditingEquation(null)
      return
    }

    const appState = excalidrawApiRef.current?.getAppState()
    const baseCoords = appState
      ? viewportCoordsToSceneCoords(
          {
            clientX: (appState.offsetLeft || 0) + (appState.width || 600) * 0.35,
            clientY: (appState.offsetTop || 0) + (appState.height || 400) * 0.28,
          },
          appState,
        )
      : { x: 220, y: 180 }

    const offsetStep = (equations.length % 6) * 28
    const newEquation: EquationObject = {
      id: crypto.randomUUID(),
      type: 'equation',
      latex: normalizedLatex,
      x: Math.round(baseCoords.x + offsetStep),
      y: Math.round(baseCoords.y + offsetStep),
      scale: 1.1,
      rotation: 0,
    }

    setEquations((prev) => [...prev, newEquation])
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendEquationCreated(newEquation)
    }
    setIsEquationEditorOpen(false)
    setEditingEquation(null)
  }

  const handlePreviewEquationMove = (id: string, x: number, y: number) => {
    setEquations((prev) =>
      prev.map((eq) => (eq.id === id ? { ...eq, x, y } : eq)),
    )
  }

  const handleCommitEquationUpdate = (
    id: string,
    patch: Partial<Omit<EquationObject, 'id' | 'type'>>,
  ) => {
    if (!canViewerWrite) return
    setEquations((prev) =>
      prev.map((eq) => (eq.id === id ? { ...eq, ...patch } : eq)),
    )
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendObjectMoved({ id, ...patch })
    }
  }

  const handleDeleteEquation = (id: string) => {
    if (!canViewerWrite) return
    setEquations((prev) => prev.filter((eq) => eq.id !== id))
    if (isAuthenticated && wsClientRef.current) {
      wsClientRef.current.sendObjectDeleted(id)
    }
  }

  // --- graphs --------------------------------------------------------------
  //
  // Graph editing follows board write permission: there is no separate graph
  // role. A laser-only participant has canWrite = false, so every path below is
  // closed to them. The server re-checks anyway; this is only so the UI does not
  // offer an action that would be refused.

  const canEditGraphObjects = canEditGraphs({ canWrite: canViewerWrite })

  // Sharing a window is a teaching action, not a board edit: the server allows
  // it for the host only, even when a participant holds write permission. The
  // control is hidden rather than shown-then-refused.
  const canShareGraphView = isHostView && myAdmissionStatus === 'ADMITTED'
  const teach = (id: string, deliver: (client: ClassroomWebSocketClient, settled: boolean) => void, now = false) => {
    const client = wsClientRef.current
    const identity = roomIdentityRef.current
    if (!canShareGraphView || !client || connectionStatus !== 'connected') return
    const send = (settled: boolean) => {
      if (wsClientRef.current === client && roomIdentityRef.current === identity &&
          graphsRef.current.some(g => g.id === id)) deliver(client, settled)
    }
    if (now) { teachingViews.cancel(id); send(true) }
    else teachingViews.offer(id, send)
  }

  // --- graph annotations ----------------------------------------------------
  //
  // A durable mark is board content, so it needs `can_write` like the spec does.
  // The ephemeral pointing a `can_highlight` participant gets never reaches these
  // handlers: the card draws it itself and it travels on HIGHLIGHT_UPDATE with a
  // `graphId`, so that permission is left exactly as it was.

  const sendAnnotationOperation = (operation: AnnotationOperation) => {
    if (!canEditGraphObjects) return
    const socket = wsClientRef.current
    const authority = annotationSocket.current
    if (!socket || !authority.lease || connectionStatus !== 'connected') {
      notify('Reconnect to the room before changing annotations.', 'connection')
      return
    }
    if ([...pendingAnnotationActions.current.values()].some((item) => item.id === operation.id)) {
      notify('Wait for the current change to this mark.')
      return
    }
    const sequence = ++authority.sequence
    pendingAnnotationActions.current.set(sequence, operation)
    refreshAnnotationHistory((value) => value + 1)
    const sent = socket.sendAnnotationCommand({
      lease: authority.lease, sequence, baseRevision: operation.revision,
      action: operation.action, annotationId: operation.id,
      annotation: operation.draft && ('coordinateSpace' in operation.draft
        ? operation.draft : { ...operation.draft, schemaVersion: 2, coordinateSpace: 'graph-data' }),
    })
    if (!sent) {
      finishAnnotationCommand(sequence)
      notify('The annotation was not sent. Reconnect and try again.', 'rejected')
      return
    }
    window.setTimeout(() => {
      if (annotationSocket.current !== authority || pendingAnnotationActions.current.get(sequence) !== operation) return
      finishAnnotationCommand(sequence)
      notify('The annotation action was not confirmed. Refreshing the room marks.', 'rejected')
      socket.requestSnapshot()
    }, 6000)
  }

  const handleAddGraphAnnotation = (draft: AnyAnnotationDraft) => {
    if (!canEditGraphObjects) return
    sendAnnotationOperation({ action: 'create', id: draft.id, graphId: draft.graphId, revision: 0, before: null, draft })
  }

  const handleEraseGraphAnnotation = (annotationId: string) => {
    if (!canEditGraphObjects) return
    const target = graphAnnotationsRef.current.find((item) => item.id === annotationId)
    if (!target) return
    if (target.authorId !== currentUser.id && !isHostView) {
      notify('You can only erase annotations you drew.', 'rejected')
      return
    }
    sendAnnotationOperation({
      action: 'remove', id: target.id, graphId: target.graphId, revision: target.revision ?? 0, before: target,
    })
  }

  const handleEditGraphAnnotation = (before: GraphAnnotation | SceneAnnotation, draft: AnyAnnotationDraft) => {
    if (!canEditGraphObjects) return
    if (before.authorId !== currentUser.id && !isHostView) {
      notify('You can only edit annotations you drew.', 'rejected')
      return
    }
    // Editing a mark through a card's inspector is still work on that card, so
    // the shared Undo/Redo targets it rather than whichever surface was last
    // drawn on.
    const edited = graphById(before.graphId)
    noteTarget({ kind: edited && isScene3DSpec(edited) ? 'graph3d' : 'graph2d', id: before.graphId })
    sendAnnotationOperation({
      action: 'edit', id: before.id, graphId: before.graphId, revision: before.revision ?? 0, before, draft,
    })
  }

  const annotationEditing = {
    isPending: (id: string) => [...pendingAnnotationActions.current.values()].some((entry) => entry.id === id),
    canManage: (mark: Pick<GraphAnnotation, 'authorId'>) => canEditGraphObjects && (isHostView || mark.authorId === currentUser.id),
    edit: handleEditGraphAnnotation,
    canUndo: (graphId: string) => Boolean(annotationHistory.current.peek(graphId, 'undo')),
    canRedo: (graphId: string) => Boolean(annotationHistory.current.peek(graphId, 'redo')),
    undo: (graphId: string) => {
      const operation = annotationHistory.current.operation(graphId, 'undo')
      if (operation) sendAnnotationOperation(operation)
    },
    redo: (graphId: string) => {
      const operation = annotationHistory.current.operation(graphId, 'redo')
      if (operation) sendAnnotationOperation(operation)
    },
  }

  // The toolbar's attachment control only exists while a graph is selected, and
  // it has to know whether that graph is a 2D plot or a 3D scene (M8.U4).
  useEffect(() => {
    const spec = selectedGraphId ? graphs.find((graph) => graph.id === selectedGraphId) : undefined
    setSelectedGraph(spec ? { kind: isScene3DSpec(spec) ? '3d' : '2d', id: spec.id } : null)
  }, [graphs, selectedGraphId, setSelectedGraph])

  /**
   * One Undo for every surface (M8.U4): the last surface a gesture touched picks
   * the history. Graph marks go through the acknowledged annotation history,
   * board strokes through Excalidraw's own stack.
   */
  const annotationTargetId = lastTarget.kind === 'board' ? null : lastTarget.id
  const undoLabel = annotationTargetId
    ? (lastTarget.kind === 'graph3d' ? '3D mark' : 'Graph mark')
    : 'Board'
  const canUndoShared = annotationTargetId
    ? annotationEditing.canUndo(annotationTargetId)
    : Boolean(excalidrawAPI)
  const canRedoShared = annotationTargetId
    ? annotationEditing.canRedo(annotationTargetId)
    : Boolean(excalidrawAPI)
  /**
   * Board strokes keep Excalidraw's own undo stack, which its public imperative
   * API does not expose. Driving it with the same keyboard shortcut the board
   * already listens for keeps us off internal renderer state.
   */
  const runBoardHistory = (direction: 'undo' | 'redo') => {
    const target = document.querySelector('.excalidraw canvas') ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      metaKey: true,
      shiftKey: direction === 'redo',
      bubbles: true,
      cancelable: true,
    }))
  }
  const handleUndoShared = () => {
    if (annotationTargetId) {
      annotationEditing.undo(annotationTargetId)
      return
    }
    runBoardHistory('undo')
  }
  const handleRedoShared = () => {
    if (annotationTargetId) {
      annotationEditing.redo(annotationTargetId)
      return
    }
    runBoardHistory('redo')
  }

  const graphById = useCallback((id: string): GraphSpec | null => {
    const found = graphsRef.current.find((graph) => graph.id === id)
    return found && isGraphSpec(found) ? found : null
  }, [])

  /**
   * The same lookup without narrowing to 2D.
   *
   * Delete, placement and revision reads are kind-agnostic: a board object is
   * removed by id whatever it draws. Using `graphById` for those made a 3D card
   * silently undeletable, because it returns null for anything that is not a 2D
   * graph and the handler then returned early.
   */
  const anyGraphById = useCallback((id: string): AnyGraphSpec | null => {
    return graphsRef.current.find((graph) => graph.id === id) ?? null
  }, [])

  /**
   * The dependencies the ack tracker and its timer need, held in one stable
   * object: a render must not hand the socket effect or a live timer a new copy
   * of the send path, or a retransmission could go out on a dead client.
   */
  /**
   * The socket effect resends a rebased write through the tracker, and a timer
   * reports a write the room never confirmed. Both need the same tiny object
   * and neither may be re-created by a render, so it lives in a ref.
   */
  const graphAckDepsRef = useRef<GraphAckDeps>({
    pending: pendingGraphAcksRef,
    send: (entry) => {
      if (entry.kind === 'create') {
        wsClientRef.current?.sendGraphCreated(
          entry.spec,
          entry.restore ?? false,
          entry.operationId,
          entry.restoreDeletionId,
        )
        return
      }
      if (entry.kind === 'delete') {
        wsClientRef.current?.sendGraphDeleted(
          entry.graphId,
          entry.baseRevision,
          entry.operationId,
          entry.baseGraphAnnotationRevision,
        )
        return
      }
      wsClientRef.current?.sendGraphUpdated(
        entry.spec,
        entry.baseRevision,
        entry.operationId,
      )
    },
    onUnconfirmed: ({ graphId, baseRevision, claim, commitHistory, operationId }) => {
      const write = pendingWritesRef.current.get(graphId)
      if (write?.operationId === operationId) {
        pendingWritesRef.current.delete(graphId)
        const known = lastServerGraphRef.current.get(graphId)
        if (known && isGraphSpec(known) && cartesianIsLive(graphId)) keepCartesianDraft(write.queued ?? write, known)
        wsClientRef.current?.requestSnapshot()
        return
      }
      if (commitHistory) {
        notify('The room did not confirm the graph history change. Reconnect to check the board before trying again.', 'status', 'graph-unconfirmed')
        wsClientRef.current?.requestSnapshot()
        return
      }
      const known = lastServerGraphRef.current.get(graphId)
      if (known && isGraphSpec(known) && graphRevisionOf(known) === claim + 1) {
        // The optimistic claim was never confirmed. Put the known revision back
        // where the room left it: the next write then earns the refusal it
        // should have earned, and is rebased from the room's real copy instead
        // of silently overwriting it.
        lastServerGraphRef.current.set(graphId, {
          ...known,
          meta: { ...known.meta, revision: baseRevision },
        })
      }
      notify(
        'The room did not confirm your last change to a graph yet. It is kept on the board and is checked again the next time you edit that graph.',
        'status',
        'graph-unconfirmed',
      )
    },
  })

  function cartesianIsLive(id: string) {
    const graph = findGraph(graphsRef.current, id)
    return !!graph && isGraphSpec(graph) && !deletedGraphIdsRef.current.has(id)
  }

  function showCartesian(candidate: GraphSpec) {
    const g = keepTeachingPose(lastServerGraphRef.current.get(candidate.id), candidate)
    // A content receipt may replace an existing card, never create a card.
    const replace = (xs: readonly AnyGraphSpec[]) => xs.map(x => x.id === g.id && isGraphSpec(x) ? g : x)
    graphsRef.current = replace(graphsRef.current)
    setGraphs(replace)
  }

  function putCartesian(base: GraphSpec, mine: GraphSpec, label?: string) {
    const operationId = crypto.randomUUID(), claim = graphRevisionOf(base)
    pendingWritesRef.current.set(mine.id, { operationId, mine, base, label })
    trackGraphAck(operationId, { graphId: mine.id, spec: mine, baseRevision: claim, claim }, graphAckDepsRef.current)
    wsClientRef.current?.sendGraphUpdated(mine, claim, operationId)
  }

  function keepCartesianDraft(intent: CartesianIntent, room: GraphSpec) {
    setRejectedDrafts(prev => ({ ...prev, [room.id]: intent }))
    setGraphConflicts(prev => ({ ...prev, [room.id]: 'These edits cannot be combined safely. Your version is kept until you choose.' }))
    notify('Two versions of one graph. Choose which to keep.', 'conflict', `conflict:${room.id}`)
    lastCommittedGraphRef.current.set(room.id, room)
    showCartesian(room)
  }

  function reconcileCartesian(intent: CartesianIntent, room: GraphSpec, preferLocal = false) {
    const outcome = decideStaleWrite({ base: intent.base, mine: intent.mine, theirs: room }, preferLocal)
    if (outcome.action === 'conflict') { keepCartesianDraft(intent, room); return false }
    if (outcome.action === 'adopt') { lastCommittedGraphRef.current.set(room.id, room); showCartesian(room); return true }
    showCartesian(outcome.merged)
    putCartesian(room, outcome.merged, intent.label)
    return true
  }

  function acceptCartesianReceipt(receipt: { graphId: string; operationId: string; revision: number; applied: boolean }) {
    const id = receipt.graphId, write = pendingWritesRef.current.get(id)
    if (!write || receipt.operationId !== write.operationId || !cartesianIsLive(id)) return
    pendingWritesRef.current.delete(id)
    const confirmed = lastServerGraphRef.current.get(id), revision = graphRevisionOf(write.base)
    const target = write.queued ?? write
    const eligible = undoOnCartesianAck.current.get(target) === graphHistoryRef.current
    undoOnCartesianAck.current.delete(target)
    let undoAccepted = false
    let room = confirmed && isGraphSpec(confirmed) ? confirmed : write.base
    if (receipt.revision === revision + 1 && graphRevisionOf(room) < receipt.revision) {
      // The room accepted this exact mutation. Undo starts at this attempt's
      // real base, not at the older draft rejected before a disjoint rebase.
      room = keepTeachingPose(room, { ...write.mine, meta: { createdBy: '', createdAt: '', ...write.base.meta, revision: receipt.revision } })
      if (write.label) {
        const previous = graphHistoryRef.current
        graphHistoryRef.current = recordEntry(previous, { graphId: id, before: write.base, after: room, label: write.label })
        undoAccepted = eligible && target === write && previous !== graphHistoryRef.current
        syncGraphHistoryView()
      }
    } else if (receipt.revision > graphRevisionOf(room)) {
      // A duplicate can report today's revision, not the original commit's.
      // Request the actual snapshot rather than manufacture its content.
      keepCartesianDraft(write.queued ?? write, room)
      wsClientRef.current?.requestSnapshot()
      return
    }
    lastServerGraphRef.current.set(id, room)
    lastCommittedGraphRef.current.set(id, room)
    if (write.queued) {
      reconcileCartesian(write.queued, room)
      const next = pendingWritesRef.current.get(id)
      if (eligible && next?.label) {
        // A queued gesture is now an actual operation against the accepted
        // base. Never carry the request into a conflict or an unrelated edit.
        undoOnCartesianAck.current.set(next, graphHistoryRef.current)
      }
      return
    }
    const shown = findGraph(graphsRef.current, id)
    if (shown && (sameGraphContent(shown, write.mine) || sameGraphContent(shown, write.base))) {
      showCartesian(room)
      if (undoAccepted && pendingWritesRef.current.size === 0 && coalescedGraphWritesRef.current.size === 0) {
        replayGraphHistory('undo')
      }
    }
  }

  const sendGraphUpdate = (
    next: GraphSpec | Scene3DSpec,
    baseRevision: number,
    claimedRevision: number | null = null,
    sceneHistoryLabel?: string,
  ) => {
    if (!isAuthenticated) return
    if (isGraphSpec(next)) {
      const active = pendingWritesRef.current.get(next.id)
      if (active) {
        active.queued = { base: active.queued?.base ?? active.mine, mine: next, label: sceneHistoryLabel }
        return
      }
      const known = lastServerGraphRef.current.get(next.id) ?? lastCommittedGraphRef.current.get(next.id)
      if (!known || !isGraphSpec(known)) return
      if (claimedRevision !== null && claimedRevision !== graphRevisionOf(known)) return
      putCartesian(known, next, sceneHistoryLabel)
      return
    }
    const operationId = crypto.randomUUID()
    trackGraphAck(
      operationId,
      { graphId: next.id, spec: next, baseRevision, claim: baseRevision, sceneHistoryLabel },
      graphAckDepsRef.current,
    )
    wsClientRef.current?.sendGraphUpdated(next, baseRevision, operationId)
  }

  function takeGraphAck(operationId: string | undefined) {
    if (!operationId) return undefined
    const pending = pendingGraphAcksRef.current.get(operationId)
    if (pending) {
      window.clearTimeout(pending.timer)
      pendingGraphAcksRef.current.delete(operationId)
    }
    return pending
  }

  const hasPendingGraphHistory = () =>
    Array.from(pendingGraphAcksRef.current.values()).some((entry) => entry.commitHistory !== undefined)

  const sendTrackedGraphCreated = (
    spec: GraphSpec | Scene3DSpec,
    restoreDeletionId?: string,
    commitHistory?: PendingGraphAck['commitHistory'],
  ) => {
    const operationId = crypto.randomUUID()
    const revision = Math.max(1, graphRevisionOf(spec))
    const restore = restoreDeletionId !== undefined
    trackGraphAck(
      operationId,
      {
        graphId: spec.id,
        spec,
        baseRevision: revision - 1,
        claim: revision,
        kind: 'create',
        restore,
        restoreDeletionId,
        commitHistory,
      },
      graphAckDepsRef.current,
    )
    wsClientRef.current?.sendGraphCreated(spec, restore, operationId, restoreDeletionId)
  }

  const sendTrackedGraphDeleted = (
    spec: GraphSpec | Scene3DSpec,
    baseRevision: number,
    commitHistory: NonNullable<PendingGraphAck['commitHistory']>,
    baseGraphAnnotationRevision?: number,
  ) => {
    const operationId = crypto.randomUUID()
    trackGraphAck(
      operationId,
      {
        graphId: spec.id,
        spec,
        baseRevision,
        claim: baseRevision + 1,
        kind: 'delete',
        commitHistory,
        baseGraphAnnotationRevision,
      },
      graphAckDepsRef.current,
    )
    wsClientRef.current?.sendGraphDeleted(spec.id, baseRevision, operationId, baseGraphAnnotationRevision)
  }

  /**
   * Record one graph edit for undo.
   *
   * `before` comes from the last *committed* snapshot, not from `graphs`, so a
   * drag or slider preview (which mutates the board without a revision bump)
   * cannot become the state Undo restores.
   */
  const recordGraphEdit = (
    graphId: string,
    after: AnyGraphSpec | null,
    label: string,
    beforeOverride?: AnyGraphSpec | null,
  ) => {
    // Fall back to the board when this graph has never been committed here (a
    // lesson reopened mid-session), so the first undo still has a real `before`.
    // A refused write leaves the server's copy in this map, which can be older
    // than what the author is looking at; the undo entry must still start from
    // the author's own content, so an older pointer is not used.
    const committed = lastCommittedGraphRef.current.get(graphId) ?? null
    const before =
      beforeOverride !== undefined
        ? beforeOverride
        : committed && (!after || graphRevisionOf(committed) >= graphRevisionOf(after))
          ? committed
          : (committed && isScene3DSpec(committed) ? committed : anyGraphById(graphId) ?? committed)
    const next = recordEntry(graphHistoryRef.current, { graphId, before, after, label })
    if (next !== graphHistoryRef.current) {
      graphHistoryRef.current = next
      syncGraphHistoryView()
    }
    if (after) lastCommittedGraphRef.current.set(graphId, after)
    else lastCommittedGraphRef.current.delete(graphId)
  }

  /**
   * Coalesce rapid edits to one graph into a single write.
   *
   * A range input reports every step of a drag, so a teacher moving a slider
   * produced one graph write — one new revision for the whole room, one
   * autosave, one undo entry — per pointer move. Measured: 26 for one drag.
   * Only the newest state is sent, once the gesture has paused, and the
   * revision is bumped at that moment rather than per step.
   *
   * Declared after the functions it calls so it captures the current render's
   * closures rather than the first one, which would still have
   * `isAuthenticated` false and drop the write.
   */
  const coalescedGraphWritesRef = useRef<Map<string, number>>(new Map())

  /**
   * The board a slider gesture started from, per graph.
   *
   * The preview writes straight to the board, so by the time the coalesced
   * write flushes the board already holds the new value and cannot stand as the
   * state Undo restores. Captured on the first preview event of the gesture.
   */
  const previewBaseRef = useRef<Map<string, GraphSpec>>(new Map())

  const flushCoalescedGraphWrite = (graphId: string) => {
    const timer = coalescedGraphWritesRef.current.get(graphId)
    if (timer === undefined) return
    window.clearTimeout(timer)
    coalescedGraphWritesRef.current.delete(graphId)
    const current = graphById(graphId)
    if (!current) return
    const baseRevision = current.meta?.revision ?? 0
    const gestureBase = previewBaseRef.current.get(graphId)
    previewBaseRef.current.delete(graphId)
    setGraphs((prev) => applyLocalPatch(prev, graphId, current))
    sendGraphUpdate(current, baseRevision, null, 'change graph')
    if (!isAuthenticated) recordGraphEdit(graphId, current, 'change graph', gestureBase)
  }

  const scheduleCoalescedGraphWrite = (graphId: string, delayMs = 180) => {
    const existing = coalescedGraphWritesRef.current.get(graphId)
    if (existing !== undefined) window.clearTimeout(existing)
    coalescedGraphWritesRef.current.set(
      graphId,
      window.setTimeout(() => flushCoalescedGraphWrite(graphId), delayMs),
    )
  }

  /**
   * Send every waiting edit now.
   *
   * Undo steps the history, so an edit still inside the coalescing window must
   * land first — otherwise undo would step past a state the teacher can see.
   */
  const flushAllCoalescedGraphWrites = () => {
    for (const graphId of [...coalescedGraphWritesRef.current.keys()]) {
      flushCoalescedGraphWrite(graphId)
    }
  }

  // A write still waiting when the room unmounts must not be lost.
  useEffect(
    () => () => {
      for (const timer of coalescedGraphWritesRef.current.values()) {
        window.clearTimeout(timer)
      }
      coalescedGraphWritesRef.current.clear()
    },
    [],
  )

  const replayGraphHistory = (direction: 'undo' | 'redo') => {
    if (!canEditGraphObjects || hasPendingGraphHistory()) return
    flushAllCoalescedGraphWrites()
    const writes = [...pendingWritesRef.current.values()]
    if (writes.some(write => (write.queued ?? write).label)) {
      // The UI is showing the new gesture; the history stack is still showing
      // the one before it. An early Undo must not remove that older edit.
      if (direction === 'undo' && writes.length === 1) {
        const write = writes[0]
        undoOnCartesianAck.current.set(write.queued ?? write, graphHistoryRef.current)
      } else {
        notify('Wait for the current graph changes to save, then try again.', 'status', 'graph-history-pending')
      }
      return
    }
    const prior = graphHistoryRef.current
    const result = direction === 'undo' ? undoGraph(prior) : redoGraph(prior)
    if (!result) return
    const { action } = result
    if (isAuthenticated && action.type !== 'update') {
      const accept: NonNullable<PendingGraphAck['commitHistory']> = (operationId, annotationRevision, graphObjectRevision) => {
        graphHistoryRef.current = graphHistoryRef.current === prior
          ? confirmHistoryReplay(result, direction, action.type === 'delete'
            ? { deletionOperationId: operationId, restoredAnnotationRevision: undefined, restoredGraphObjectRevision: undefined }
            : { restoredAnnotationRevision: annotationRevision, restoredGraphObjectRevision: graphObjectRevision })
          : dropGraphHistory(graphHistoryRef.current, action.graphId)
        syncGraphHistoryView()
      }
      if (action.type === 'create') {
        if (!action.deletionOperationId ||
            (!isGraphSpec(action.spec) && !isScene3DSpec(action.spec))) {
          notify('This graph change is no longer available to undo. The board was not changed.', 'rejected')
          return
        }
        sendTrackedGraphCreated(action.spec, action.deletionOperationId, accept)
      } else {
        const current = anyGraphById(action.graphId)
        if (!current || (!isGraphSpec(current) && !isScene3DSpec(current))) return
        sendTrackedGraphDeleted(
          current, action.restoredGraphObjectRevision ?? graphRevisionOf(current),
          accept, action.restoredAnnotationRevision,
        )
      }
      return
    }
    graphHistoryRef.current = result.history
    syncGraphHistoryView()
    applyGraphHistoryAction(action)
  }

  const handleUndoGraph = () => replayGraphHistory('undo')
  const handleRedoGraph = () => replayGraphHistory('redo')

  /** Updates and local-demo history use their normal edit paths. */
  const applyGraphHistoryAction = (action: GraphHistoryAction) => {
    if (action.type === 'update') {
      // Bound to a const: the narrowing must survive into the state updater.
      const spec = action.spec
      const current = anyGraphById(action.graphId)
      if (!current || spec.kind !== current.kind) return
      if (isScene3DSpec(spec) && isScene3DSpec(current)) {
        // The caller already moved the undo/redo entry.
        commitScene3D(current, spec, null)
        return
      }
      if (!isGraphSpec(spec) || !isGraphSpec(current)) return
      const baseRevision = graphRevisionOf(current)
      const next = applyLocalPatch([current], action.graphId, spec)[0]
      if (!next || !isGraphSpec(next)) return
      setGraphs((prev) => prev.map((graph) => graph.id === next.id ? next : graph))
      // This is a new write against the currently accepted graph revision.
      sendGraphUpdate(next, baseRevision)
      lastCommittedGraphRef.current.set(action.graphId, next)
      return
    }

    if (action.type === 'create') {
      const spec = action.spec
      if (!isGraphSpec(spec) && !isScene3DSpec(spec)) return
      setGraphs((prev) => applyCreatedGraph(prev, spec, currentUser.id))
      lastCommittedGraphRef.current.set(spec.id, spec)
      return
    }

    const current = anyGraphById(action.graphId)
    if (!current) return
    setGraphs((prev) => removeGraph(prev, action.graphId))
    lastCommittedGraphRef.current.delete(action.graphId)
    setSelectedGraphId((selected) => (selected === action.graphId ? null : selected))
  }

  const dismissGraphConflict = (graphId: string) => {
    // "Keep theirs" is a decision, so the refused draft is released here and
    // only here — dismissing the banner must not leave a recoverable edit
    // hanging around to be applied by a later, unrelated conflict.
    setRejectedDrafts((prev) => {
      if (!(graphId in prev)) return prev
      const remaining = { ...prev }
      delete remaining[graphId]
      return remaining
    })
    setNotices((prev) => clearNotices(prev, (notice) => notice.dedupeKey === `conflict:${graphId}`))
    setGraphConflicts((prev) => {
      if (!(graphId in prev)) return prev
      const next = { ...prev }
      delete next[graphId]
      return next
    })
  }

  /**
   * Re-apply the author's refused edit on top of the server's newer revision.
   *
   * The content comes from `rejectedDrafts`, which is the spec the server
   * actually refused. It must not come from `lastCommittedGraphRef`: adopting
   * the server's copy overwrites that map, so the old code re-sent the server's
   * own content and the button appeared to do nothing.
   */
  const resolveGraphConflictWithLocal = (graphId: string) => {
    if (!canEditGraphObjects) return
    const intent = rejectedDrafts[graphId]
    const current = graphById(graphId)
    if (!intent || !current) {
      dismissGraphConflict(graphId)
      return
    }
    // The content is the author's; the revision must be the server's, or the
    // write is refused again for exactly the same reason.
    if (!cartesianIsLive(graphId) || !reconcileCartesian(intent, current, true)) return
    setRejectedDrafts((prev) => {
      if (!(graphId in prev)) return prev
      const remaining = { ...prev }
      delete remaining[graphId]
      return remaining
    })
    dismissGraphConflict(graphId)
    setNotices((prev) => clearNotices(prev, (notice) => notice.dedupeKey === `conflict:${graphId}`))
  }

  /**
   * One entry point for creating a graph, and where a new card should land.
   *
   * The board used to offer "+ Graph" and "+ 3D" as separate buttons, with
   * nothing saying what either produced. The type picker asks what is being
   * added and hands the answer to the editor that can build it, so the 3D editor
   * opens from a template instead of complaining that the scene is empty.
   *
   * A card is placed in board coordinates and 480×360 is wider than a phone, so a
   * new graph at the default 120,90 opened half off-screen there: its own "Fit"
   * button was clipped by the edge of the board. Reading the live viewport and
   * fitting the card into it keeps a new graph whole on every screen, and leaves
   * an existing graph's own placement untouched.
   *
   * Cards are laid out on a grid that the viewport can hold — two columns when the
   * board is wide enough, one otherwise — rather than the old 28 px diagonal. That
   * diagonal left the second card covering almost all of the first, so its tools
   * could not be clicked at all.
   */
  const visibleCardBox = (maxWidth: number, maxHeight: number, index: number) => {
    const appState = excalidrawAPI?.getAppState()
    const zoom = appState?.zoom?.value ?? 1
    const viewWidth = (appState?.width ?? 0) / zoom
    const viewHeight = (appState?.height ?? 0) / zoom
    if (!(viewWidth > 0) || !(viewHeight > 0)) return undefined
    // The desktop properties dock consumes the leading part of the visible
    // workspace. Place a new card in the remaining canvas, regardless of
    // whether properties happen to be collapsed at the instant of creation.
    // On phones the contextual properties sheet opens at the bottom instead.
    const dockWidth = appState!.width >= 760 ? Math.min(304, appState!.width * 0.42) / zoom : 0
    const availableWidth = viewWidth - dockWidth
    const width = Math.min(maxWidth, Math.max(240, availableWidth - 48 / zoom))
    const height = Math.min(maxHeight, Math.max(200, viewHeight - 140 / zoom))
    const columns = availableWidth >= width * 2 + 48 / zoom ? 2 : 1
    const topInset = appState!.width < 890 ? 122 : 88
    return {
      // Clear of Excalidraw's own floating islands, which sit over the top of the
      // canvas and would otherwise take the clicks meant for the card's tools.
      x: -appState!.scrollX + dockWidth + 24 / zoom + (index % columns) * (width + 24 / zoom),
      y: -appState!.scrollY + topInset / zoom + Math.floor(index / columns) * (height + 16 / zoom),
      width,
      height,
    }
  }

  const [newGraphPlacement, setNewGraphPlacement] = useState<Partial<GraphPlacement> | undefined>()
  const [newScenePlacement, setNewScenePlacement] = useState<Partial<ScenePlacement> | undefined>()

  const handleAddGraph = () => {
    if (!canEditGraphObjects) return
    setEditingGraphId(null)
    setNewGraphPlacement(visibleCardBox(480, 360, graphs.length))
    setIsGraphEditorOpen(true)
  }

  const handleEditGraph = (id: string) => {
    if (!canEditGraphObjects) return
    setSelectedGraphId(id)
    setEditingGraphId(id)
    setIsGraphEditorOpen(true)
  }

  const handleSelectGraph = (id: string | null) => setSelectedGraphId(id)

  const handleSaveGraph = (spec: GraphSpec) => {
    if (!canEditGraphObjects) return
    const existing = graphById(spec.id)
    // M8.U5.1: a construction that referenced a deleted curve is removed with
    // it. Leaving it behind would be a dangling reference the server refuses,
    // which would make the whole edit unsavable.
    if (existing) {
      const removedCurves = existing.definition.curves
        .filter((curve) => !spec.definition.curves.some((next) => next.id === curve.id))
        .map((curve) => curve.id)
      if (removedCurves.length > 0 && spec.definition.constructions?.length) {
        const kept = removedCurves.reduce(
          (list, curveId) => withoutCurve(list, curveId),
          spec.definition.constructions,
        )
        spec = { ...spec, definition: { ...spec.definition, constructions: kept } }
      }
    }
    if (existing) {
      // Saving without changing anything must not bump the local revision. The
      // server drops an identical update without echoing it, so a local bump
      // would leave this client one revision ahead and the *next* real save
      // would be refused as STALE_GRAPH (which also drops the undo history).
      if (sameGraphContent(existing, spec)) {
        setIsGraphEditorOpen(false)
        setEditingGraphId(null)
        setSelectedGraphId(spec.id)
        return
      }
      const baseRevision = existing.meta?.revision ?? 0
      setGraphs((prev) => applyLocalPatch(prev, spec.id, spec))
      sendGraphUpdate(spec, baseRevision, null, 'edit graph')
      if (!isAuthenticated) recordGraphEdit(spec.id, spec, 'edit graph')
    } else {
      setGraphs((prev) => applyCreatedGraph(prev, spec, currentUser.id))
      if (isAuthenticated) sendTrackedGraphCreated(spec)
      recordGraphEdit(spec.id, spec, 'add graph')
    }
    setIsGraphEditorOpen(false)
    setEditingGraphId(null)
    setSelectedGraphId(spec.id)
  }

  const handleDeleteGraph = (id: string) => {
    if (!canEditGraphObjects || hasPendingGraphHistory()) return
    const existing = anyGraphById(id)
    if (!existing || (!isGraphSpec(existing) && !isScene3DSpec(existing))) return
    if (isAuthenticated) {
      flushAllCoalescedGraphWrites()
      sendTrackedGraphDeleted(existing, graphRevisionOf(existing), (operationId) => {
        graphHistoryRef.current = recordEntry(graphHistoryRef.current, {
          graphId: id, before: existing, after: null, label: 'delete graph',
          deletionOperationId: operationId,
        })
        syncGraphHistoryView()
      })
    } else {
      recordGraphEdit(id, null, 'delete graph')
      setGraphs((prev) => removeGraph(prev, id))
      setSelectedGraphId(null)
    }
  }

  /**
   * Add or edit a 3D scene.
   *
   * Creation opens the editor rather than dropping a canned paraboloid on the board:
   * a teacher who pressed "+ 3D" wants to say what the surface *is*. The save path is
   * the same one a 2D graph uses — local upsert, socket create, undo record — so a
   * 3D card is a board object like any other.
   */
  const handleAddScene3D = () => {
    if (!canEditGraphObjects) return
    setEditingScene3DId(null)
    setNewScenePlacement(visibleCardBox(520, 420, graphs.length))
    setIsScene3DEditorOpen(true)
  }
  const handleEditScene3D = (id: string) => {
    if (!canEditGraphObjects) return
    setSelectedGraphId(id)
    setEditingScene3DId(id)
    setIsScene3DEditorOpen(true)
  }

  const commitScene3D = (visible: Scene3DSpec, candidate: Scene3DSpec, label: string | null) => {
    const commit = prepareScene3DCommit(
      visible, candidate, lastCommittedGraphRef.current.get(visible.id), currentUser.id,
    )
    if (!commit) {
      // Escape, or a slider back at its starting value, can restore a preview
      // without a write. Merely tabbing through a bound doesn't even repaint.
      if (!sameGraphContent(visible, candidate)) {
        const restored = { ...candidate, meta: visible.meta }
        setGraphs((prev) => prev.map(graph => graph.id === visible.id ? restored : graph))
      }
      return
    }
    const { next, before, baseRevision } = commit
    setGraphs((prev) => prev.map(graph => graph.id === visible.id ? next : graph))
    sendGraphUpdate(next, baseRevision, null, label ?? undefined)
    if (label) recordGraphEdit(next.id, next, label, before)
    else lastCommittedGraphRef.current.set(next.id, next)
  }

  const handleRenameScene3D = (id: string, title: string | undefined, expected: string | undefined) => {
    if (!canEditGraphObjects) return
    const current = anyGraphById(id)
    if (!current || !isScene3DSpec(current)) return
    if ((current.title??undefined) !== expected) {
      notify('The graph name changed elsewhere. Click its new name to edit it.')
      return
    }
    const normalized=normalizeSceneTitle(title)
    if (!normalized.valid) { notify('Use a single-line graph name of up to 80 characters.'); return }
    if ((current.title??undefined)===normalized.title) return
    const candidate={...current}
    if (normalized.title) candidate.title=normalized.title
    else delete candidate.title
    commitScene3D(current,candidate,'rename 3d graph')
  }

  const handleSaveScene3D = (incoming: Scene3DSpec) => {
    if (!canEditGraphObjects) return
    // A construction references its source by id. Deleting a source removes
    // that construction. Preserve absence of the optional list on a no-op.
    const present = new Set(incoming.definition.objects.map((object) => object.id))
    const kept = incoming.definition.constructions?.filter(
      (construction) =>
        present.has(construction.kind === 'revolution' ? construction.curveId : construction.surfaceId) &&
        (construction.kind !== 'volume-between' || present.has(construction.compareSurfaceId)),
    )
    const spec: Scene3DSpec = kept
      ? { ...incoming, definition: { ...incoming.definition, constructions: kept } }
      : incoming
    const existing = anyGraphById(spec.id)
    if (existing && isScene3DSpec(existing)) {
      // The geometry editor does not edit the scene name. Keep a newer title
      // from another admitted writer even if this dialog was opened earlier.
      const geometry={...spec}
      if(existing.title)geometry.title=existing.title
      else delete geometry.title
      commitScene3D(existing, geometry, 'edit 3d graph')
    } else if (!existing) {
      const placed: Scene3DSpec = {
        ...spec,
        placement: {
          ...spec.placement,
          // Keep the viewport-aware placement when persisting this new card.
          zIndex: 10 + graphs.length,
        },
      }
      setGraphs((prev) => applyCreatedGraph(prev, placed, currentUser.id))
      if (isAuthenticated) sendTrackedGraphCreated(placed)
      recordGraphEdit(placed.id, placed, 'add 3d graph')
    }
    setIsScene3DEditorOpen(false)
    setEditingScene3DId(null)
    setSelectedGraphId(spec.id)
  }

  /** Share this card's camera with the room. Host only, enforced by the server. */
  const handleShareScene3DView = (id: string, camera: SceneCamera) => {
    if (!isHostView) return
    teach(id, (client) => client.sendCameraPush(id, camera, true), true)
  }

  const handlePreviewScene3DParameter = (id: string, name: string, value: number) => {
    setGraphs((prev) =>
      prev.map((graph) =>
        graph.id === id && isScene3DSpec(graph)
          ? {
              ...graph,
              definition: {
                ...graph.definition,
                parameters: graph.definition.parameters.map((parameter) =>
                  parameter.name === name ? { ...parameter, value } : parameter,
                ),
              },
            }
          : graph,
      ),
    )
  }

  const handleCommitScene3DParameter = (id: string, name: string, value: number) => {
    if (!canEditGraphObjects) return
    const existing = anyGraphById(id)
    if (!existing || !isScene3DSpec(existing)) return
    commitScene3D(existing, {
      ...existing,
      definition: {
        ...existing.definition,
        parameters: existing.definition.parameters.map((parameter) =>
          parameter.name === name ? { ...parameter, value } : parameter,
        ),
      },
    }, 'change 3d parameter')
  }

  const handlePreviewPlacement = (id:string, next:Partial<GraphSpec['placement']> | null) => {
    if(!next){ placements.end(true); return }
    const graph=anyGraphById(id)
    if(!graph || (!isGraphSpec(graph) && !isScene3DSpec(graph)) || !canEditGraphObjects)return
    const {x,y,width,height}={...graph.placement,...next}
    const client=wsClientRef.current, identity=roomIdentityRef.current
    placements.offer(id,graphRevisionOf(graph),{x,y,width,height},sample=>{
      if(client && client===wsClientRef.current && identity===roomIdentityRef.current)client.sendPlacementPreview(sample)
    })
  }
  /**
   * Constructions (M8.U5.2): the same preview/commit pair as a parameter or a
   * placement. Preview skips history and the socket so typing in a bounds field
   * stays live; commit bumps the revision, syncs, persists and records undo.
   */
  const withScene3DConstructions = (
    id: string,
    constructions: SceneConstruction[],
  ): Scene3DSpec | null => {
    const existing = anyGraphById(id)
    if (!existing || !isScene3DSpec(existing)) return null
    return { ...existing, definition: { ...existing.definition, constructions } }
  }

  const handlePreviewScene3DConstructions = (id: string, constructions: SceneConstruction[]) => {
    const next = withScene3DConstructions(id, constructions)
    if (!next) return
    setGraphs((prev) => prev.map((graph) => (graph.id === id ? next : graph)))
  }

  const handleCommitScene3DConstructions = (id: string, constructions: SceneConstruction[]) => {
    if (!canEditGraphObjects) return
    const existing = anyGraphById(id)
    if (!existing || !isScene3DSpec(existing)) return
    commitScene3D(existing, {
      ...existing, definition: { ...existing.definition, constructions },
    }, 'edit 3d math construction')
  }

  /** Move one slice plane (M8.U5.2). Preview while a value field is being typed. */
  const withScene3DSlices = (id: string, sliceId: string, value: number): Scene3DSpec | null => {
    const existing = anyGraphById(id)
    if (!existing || !isScene3DSpec(existing)) return null
    const slices = (existing.definition.slices ?? []).map((slice) =>
      slice.id === sliceId ? { ...slice, value } : slice,
    )
    return { ...existing, definition: { ...existing.definition, slices } }
  }

  const handlePreviewScene3DSliceValue = (id: string, sliceId: string, value: number) => {
    const next = withScene3DSlices(id, sliceId, value)
    if (!next) return
    setGraphs((prev) => prev.map((graph) => (graph.id === id ? next : graph)))
  }

  const handleCommitScene3DSliceValue = (id: string, sliceId: string, value: number) => {
    if (!canEditGraphObjects) return
    const existing = anyGraphById(id)
    if (!existing || !isScene3DSpec(existing)) return
    const nextSpec = withScene3DSlices(id, sliceId, value)
    if (!nextSpec) return
    commitScene3D(existing, nextSpec, 'move 3d slice')
  }

  const handleCommitScene3DPlacement = (
    id: string,
    placement: Partial<Scene3DSpec['placement']>,
  ) => {
    placements.end(false)
    if (!canEditGraphObjects) return
    const existing = anyGraphById(id)
    if (!existing || !isScene3DSpec(existing)) return
    const candidate = { ...existing, placement: { ...existing.placement, ...placement } }
    const beforeGesture = lastCommittedGraphRef.current.get(id)
    const previousBox = beforeGesture && isScene3DSpec(beforeGesture) ? beforeGesture.placement : existing.placement
    const resized = candidate.placement.width !== previousBox.width || candidate.placement.height !== previousBox.height
    commitScene3D(existing, candidate, resized ? 'resize 3d graph' : 'move 3d graph')
  }

  /**
   * Reset is a viewing action too: it returns *this* card to a plain window
   * without touching what the room holds. A teacher resetting their own view
   * must not move everyone else's.
   */
  const handleResetGraphView = (id: string) => {
    const existing = graphById(id)
    if (!existing) return
    handlePreviewGraphView(id, { ...DEFAULT_VIEW })
  }

  const handleCommitGraphPlacement = (
    id: string,
    placement: Partial<GraphSpec['placement']>,
  ) => {
    placements.end(false)
    if (!canEditGraphObjects) return
    const existing = graphById(id)
    if (!existing) return
    const baseRevision = existing.meta?.revision ?? 0
    const next = { ...existing, placement: { ...existing.placement, ...placement } }
    setGraphs((prev) => applyPlacement(prev, id, placement))
    const label = placement.width !== undefined ? 'resize graph' : 'move graph'
    sendGraphUpdate(next, baseRevision, null, label)
    if (!isAuthenticated) recordGraphEdit(id, next, label)
  }

  // A host presents automatically; a participant navigating deliberately explores
  // a private window until Follow class. Neither action is a graph-definition edit.
  const handlePreviewGraphView = (id: string, view: GraphView) => {
    setLocalViews((prev) => ({ ...prev, [id]: view }))
    teach(id, (client, settled) => client.sendGraphViewPush(id, view, settled ? 'settled' : 'preview'))
  }
  const handleCommitGraphView = handlePreviewGraphView

  /** Show the graph's durable window again, dropping this client's own. */
  const handleFollowSharedGraphView = (id: string) => {
    setLocalViews((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  /**
   * Publish this client's window to the room.
   *
   * An explicit host sync settles immediately, in addition to automatic presentation.
   */
  const handleShareGraphView = (id: string) => {
    if (!canShareGraphView) return
    const view = localViews[id] ?? graphById(id)?.view
    if (!view) return
    teach(id, (client) => client.sendGraphViewPush(id, view, 'settled'), true)
    notify('Shared this graph window with the room.', 'status', `shared-view:${id}`)
  }

  const withParameter = (spec: GraphSpec, name: string, value: number): GraphSpec => ({
    ...spec,
    definition: {
      ...spec.definition,
      parameters: spec.definition.parameters.map((parameter) =>
        parameter.name === name ? { ...parameter, value } : parameter,
      ),
    },
  })

  const handlePreviewGraphParameter = (id: string, name: string, value: number) => {
    const existing = graphById(id)
    if (existing && !previewBaseRef.current.has(id)) previewBaseRef.current.set(id, existing)
    setGraphs((prev) =>
      prev.map((graph) =>
        graph.id === id && isGraphSpec(graph) ? withParameter(graph, name, value) : graph,
      ),
    )
  }

  const handleCommitGraphParameter = (id: string, name: string, value: number) => {
    if (!canEditGraphObjects) return
    const existing = graphById(id)
    if (!existing) return
    // Preview only: the write is coalesced, and the revision moves with it.
    setGraphs((prev) =>
      prev.map((graph) =>
        graph.id === id && isGraphSpec(graph) ? withParameter(graph, name, value) : graph,
      ),
    )
    scheduleCoalescedGraphWrite(id)
  }

  const withConstructions = (spec: GraphSpec, constructions: GraphConstruction[]): GraphSpec => ({
    ...spec,
    definition: { ...spec.definition, constructions },
  })

  const handlePreviewGraphConstructions = (id: string, constructions: GraphConstruction[]) => {
    setGraphs((prev) =>
      prev.map((graph) =>
        graph.id === id && isGraphSpec(graph) ? withConstructions(graph, constructions) : graph,
      ),
    )
  }

  const handleCommitGraphConstructions = (id: string, constructions: GraphConstruction[]) => {
    if (!canEditGraphObjects) return
    const existing = graphById(id)
    if (!existing) return
    const next = withConstructions(existing, constructions)
    const baseRevision = existing.meta?.revision ?? 0
    setGraphs((prev) => applyLocalPatch(prev, id, next))
    sendGraphUpdate(next, baseRevision, null, 'edit math construction')
    if (!isAuthenticated) recordGraphEdit(id, next, 'edit math construction')
  }

  const editingGraph = editingGraphId
    ? graphs.find((graph) => graph.id === editingGraphId)
    : undefined

  // Explicit recovery actions for a desynchronised board. Nothing is applied or
  // discarded without the user choosing it.
  const handleReloadFromServer = () => {
    if (!desync) return
    // Adopt the server's version too, otherwise the next snapshot is ordered
    // against a stale baseline and can be wrongly ignored as "older".
    syncController.discardLocalChanges()
    if (desync.math) {
      equationsRef.current = [...desync.math.equations]
      graphsRef.current = [...desync.math.graphs]
      setEquations(equationsRef.current)
      setGraphs(graphsRef.current)
      adoptAnnotations([...desync.math.graphAnnotations])
    }
    syncController.forceApply(
      excalidrawApiRef.current,
      desync.serverElements,
      desync.serverVersion >= 0 ? desync.serverVersion : undefined,
    )
    nativeSnapshotAppliedRef.current = true
    resumeNativeJoinRef.current()
    setDesync(null)
    notify('Reloaded the board from the server.', 'recovered')
  }

  const handleUploadLocalBoard = useCallback(async () => {
    const api = excalidrawApiRef.current
    const client = wsClientRef.current
    if (!api || !client || !isHostView || !desync || recoveryUploadRunningRef.current) return
    if (connectionStatus !== 'connected' || !nativeJoinReadyRef.current) {
      notify('Wait for the room to finish reconnecting before uploading this board.', 'rejected')
      return
    }

    if (hasUnpublishedNativeImages()) {
      notify('An image is not ready to share or save. Wait for it to load, or remove it and retry.', 'rejected')
      return
    }

    const identity = roomIdentityRef.current
    const generation = nativeJoinGenerationRef.current
    const current = () => roomIdentityRef.current === identity && wsClientRef.current === client &&
      nativeJoinGenerationRef.current === generation
    const captured = structuredClone({
      elements: api.getSceneElementsIncludingDeleted(),
      equations: equationsRef.current,
      graphs: graphsRef.current,
      graphAnnotations: graphAnnotationsRef.current,
    })
    recoveryUploadRunningRef.current = true
    let confirmed = false
    try {
      if (!await uploadSceneImages()) {
        if (current()) notify('Some board images could not be uploaded. Your local copy is unchanged.', 'rejected')
        return
      }
      if (!current() || !nativeJoinReadyRef.current) return

      // Explicit teacher-approved conflict replacement is allowed only after
      // the join receipt, without replaying the superseded automatic mutation.
      syncController.resumeTransport(undefined, false)
      let sent = false
      const mutation = syncController.requestReplacement(
        captured.elements,
        desync.serverVersion,
        (elements, meta) => { sent = client.sendBoardUpdate([...elements], meta) },
        'restore',
      )
      if (!sent) {
        notify('Reconnect to the room before uploading this board.', 'rejected')
        return
      }
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingBoardUploadRef.current = null
          reject(new Error('The room did not confirm these drawings in time.'))
        }, 10_000)
        pendingBoardUploadRef.current = { operationId: mutation.operationId, resolve, reject, timer }
      })
      if (!current()) return

      // Fill missing objects, never replace a different version that is
      // already live, and never relabel somebody else's mark as our own.
      const alreadyLive = desync.math
      for (const equation of captured.equations) {
        if (!alreadyLive?.equations.some((item) => item.id === equation.id)) client.sendEquationCreated(equation)
      }
      for (const graph of captured.graphs) {
        if ((isGraphSpec(graph) || isScene3DSpec(graph)) &&
            !alreadyLive?.graphs.some((item) => item.id === graph.id)) client.sendGraphCreated(graph)
      }
      const authority = annotationSocket.current
      for (const annotation of captured.graphAnnotations) {
        if (annotation.authorId !== currentUser.id ||
            alreadyLive?.graphAnnotations.some((item) => item.id === annotation.id)) continue
        if (annotation.schemaVersion === 1) client.sendGraphAnnotationAdded(annotation)
        else if (authority.lease && annotation.coordinateSpace) {
          client.sendAnnotationCommand({
            lease: authority.lease, sequence: ++authority.sequence,
            action: 'create', baseRevision: 0, annotationId: annotation.id, annotation,
          })
        }
      }
      const snapshot = await new Promise<BoardSnapshotEvent['payload']>((resolve, reject) => {
        const operationId = crypto.randomUUID()
        const timer = window.setTimeout(() => {
          pendingRecoverySnapshotRef.current = null
          reject(new Error('The room did not confirm the recovered mathematics. Your local copy is unchanged.'))
        }, 10_000)
        pendingRecoverySnapshotRef.current = { operationId, resolve, reject, timer }
        if (!client.requestSnapshot(operationId)) {
          pendingRecoverySnapshotRef.current = null
          window.clearTimeout(timer)
          reject(new Error('The connection closed before the upload could be confirmed.'))
        }
      })
      if (!current()) return
      const math = snapshotMath(snapshot)
      if (!roomHasRecoveryMath(captured, math) ||
          sceneFingerprint(captured.elements) !== sceneFingerprint(snapshot.elements)) {
        setDesync({ kind: 'conflict', serverElements: snapshot.elements, serverVersion: snapshot.version, math })
        notify('Only part of the board was confirmed. Your local copy is still here. Keep it open and save or export it before reloading.', 'rejected')
        return
      }
      roomEpochRef.current = snapshot.epoch ?? roomEpochRef.current
      syncController.adoptRecoveredSnapshot(snapshot.elements, snapshot.version, snapshot.epoch)
      confirmed = true
      nativeSnapshotAppliedRef.current = true
      resumeNativeJoinRef.current()
      setDesync(null)
      notify('Uploaded and confirmed this board in the room. Save to keep a durable copy.', 'recovered')
    } catch (cause) {
      if (current()) notify(cause instanceof Error ? cause.message : 'The room did not confirm the board upload.', 'rejected')
    } finally {
      recoveryUploadRunningRef.current = false
      if (!confirmed && current()) syncController.pauseTransport()
    }
  }, [connectionStatus, currentUser.id, desync, isHostView, notify, syncController, uploadSceneImages, hasUnpublishedNativeImages, setDesync])

  const handleReconnect = useCallback(() => {
    const client = wsClientRef.current
    if (!client) return
    if (!client.reconnectNow()) {
      setSocketAuthRequired(true)
      return
    }
    notify('Reconnecting to the room with a fresh session…', 'status')
  }, [notify])

  const handleRetrySync = () => {
    if (connectionStatus !== 'connected') {
      handleReconnect()
      return
    }
    if (wsClientRef.current?.requestSnapshot()) notify('Requested the latest board from the server.')
    else handleReconnect()
  }

  const handleSignInAgain = useCallback(() => {
    wsClientRef.current?.disconnect()
    clearStoredAuthToken()
  }, [])

  /**
   * Deliberate navigation: give the pending save a bounded chance to land
   * before the board is torn down. Waiting forever would trap the teacher on a
   * dead server, so the wait is capped.
   */
  const handleLeaveRoom = async () => {
    const settled = await Promise.race([
      flushLesson(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ])
    // A viewing participant cannot save the host's lesson. Do not make them
    // discard someone else's board just to leave a settled, read-only view.
    const pendingLocal = syncController.getPendingMutation() != null ||
      pendingGraphAcksRef.current.size > 0 || pendingAnnotationActions.current.size > 0 ||
      pendingWritesRef.current.size > 0 || uploadPromisesRef.current.size > 0
    const reviewingOnly = currentMember && !isHostView && !canViewerWrite &&
      connectionStatus === 'connected' && !pendingLocal && !desync
    const cleanEmpty = canPersist && liveStateSettled && lessonSyncRef.current.loadStatus === 'ready' &&
      settled?.status === 'idle' && !pendingLocal && !desync && excalidrawApiRef.current &&
      !(pendingSnapshotRef.current?.length || excalidrawApiRef.current.getSceneElementsIncludingDeleted().length ||
        equationsRef.current.length || graphsRef.current.length || graphAnnotationsRef.current.length)
    if (hasUnpublishedNativeImages() || lessonSyncRef.current.hasUnconfirmedChanges() || (!reviewingOnly && !cleanEmpty && (!settled || !lessonMatchesSavedCopy(settled)))) {
      setLeaveError(hasUnpublishedNativeImages() ? 'An image is still local only. Wait, remove it, or download a private copy before leaving.' : '');setDraftUnavailable(false)
      setLeaveDialogOpen(true)
      return
    }
    navigateTo(ROUTE_PATHS.dashboard)
  }

  const handleSaveAndLeave = useCallback(async () => {
    setLeaveBusy(true)
    setLeaveError('')
    try {
      if (hasUnpublishedNativeImages()) {
        setLeaveError('An image is still local only. Wait for it to load or remove/replace it before saving and leaving.')
        return
      }
      const confirmed = await Promise.race([
        lessonSync.saveNow(),
        new Promise<false>((resolve) => setTimeout(() => resolve(false), 8000)),
      ])
      if (!confirmed || hasUnpublishedNativeImages()) {
        setLeaveError(
          'The save did not complete. Your changes are still on this board; retry, stay, or leave without saving to keep a recovery draft.',
        )
        return
      }
      setLeaveDialogOpen(false)
      navigateTo(ROUTE_PATHS.dashboard)
    } catch {
      setLeaveError(
        'The save did not complete. Your changes are still on this board; retry, stay, or leave without saving.',
      )
    } finally {
      setLeaveBusy(false)
    }
  }, [lessonSync, hasUnpublishedNativeImages, setLeaveBusy, setLeaveError, setLeaveDialogOpen])

  const privateExportMounted = useRef(false)
  useEffect(() => {
    privateExportMounted.current = true
    return () => { privateExportMounted.current = false }
  }, [])
  const privateExport = async (scene: LessonScene) => {
    if (!activeRoomCode) throw new Error('No active room')
    const identity = roomIdentityRef.current
    const { generation } = getSessionSnapshot()
    return exportPrivateLesson(scene, activeRoomCode, excalidrawApiRef.current?.getFiles() ?? {},
      () => privateExportMounted.current && roomIdentityRef.current === identity && isSessionCurrent(generation))
  }
  const handleLeaveWithoutSaving = () => {
    if (hasUnpublishedNativeImages()) {
      setDraftUnavailable(true)
      setLeaveError('The unshared image cannot be kept in a recovery draft. Stay, download a private copy, or explicitly leave without a draft.')
      return
    }
    if(!lessonSync.persistDraftNow()){
      setDraftUnavailable(true)
      setLeaveError('This browser could not keep a recovery draft. Your board is still open. Retry, download a private copy, or explicitly leave without a draft.')
      return
    }
    setLeaveDialogOpen(false)
    navigateTo(ROUTE_PATHS.dashboard)
  }
  // Read at render time and carried into the export callback as a dependency:
  // reading `lessonSync.state` inside the callback without listing it would
  // capture the status of the first render (idle) for the life of the page.
  const displaySaveState = lessonSync.state.status !== 'conflict' && notices.items.some(n => n.dedupeKey.startsWith('lesson-image-admission:'))
    ? { ...lessonSync.state, status: 'incomplete' as const, message: 'An image is still local only and is not shared or saved.' }
    : lessonSync.hasUnconfirmedChanges() && ['idle','loaded','saved'].includes(lessonSync.state.status)
      ? { ...lessonSync.state, status: 'pending' as const } : lessonSync.state
  const boardMatchesSavedCopy = lessonMatchesSavedCopy(displaySaveState)

  /**
   * Export the board as a PDF.
   *
   * The scene is read from the live Excalidraw instance at click time — not from
   * React state and not from the last saved snapshot — so the file matches what
   * the teacher is looking at. Reading is all it does: the scene is not mutated,
   * so no autosave is triggered and the saved lesson is untouched.
   */
  const getBoardPageCount = useCallback(() => {
    const api = excalidrawApiRef.current
    if (!api) return 1
    const appState = api.getAppState()
    const zoom = appState.zoom?.value ?? 1
    return estimateBoardPageCount({
      elements: api
        .getSceneElementsIncludingDeleted()
        .filter((element) => !element.isDeleted),
      equations: equationsRef.current,
      graphs: graphsRef.current,
      sceneCameras: liveSceneCameras.current,
      sceneViewportAspects: readSceneViewportAspects(),
      scope: 'board',
      viewport: {
        x: -appState.scrollX,
        y: -appState.scrollY,
        width: appState.width / zoom,
        height: appState.height / zoom,
      },
    })
  }, [])

  const handleClearBoard = useCallback(async () => {
    if (!isHostView) {
      throw new Error('Only the host can clear this board.')
    }
    if (!canViewerWrite) {
      throw new Error('You do not have permission to clear this board.')
    }
    if (connectionStatus !== 'connected' || !wsClientRef.current) {
      throw new Error('Reconnect to the room before clearing the board so everyone stays in sync.')
    }
    const api = excalidrawApiRef.current
    if (!api) {
      throw new Error('The board is still loading. Try again in a moment.')
    }
    const operationId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `clear-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    const baseRevision = Math.max(syncController.getAcceptedRevision(), 0)
    // One authoritative host operation: the server clears every layer, broadcasts
    // it, and only then is the local state reset and success announced.
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (pendingClearRef.current?.operationId === operationId) {
          pendingClearRef.current = null
          reject(new Error('The room did not confirm the clear. Nothing was removed.'))
        }
      }, 12_000)
      pendingClearRef.current = { operationId, resolve, reject, timer }
      wsClientRef.current?.sendBoardClear(operationId, baseRevision)
    })
    setIsClearBoardOpen(false)
    notify('Cleared the board for everyone in the room.', 'recovered')
  }, [
    canViewerWrite,
    connectionStatus,
    isHostView,
    notify,
    syncController,
  ])

  const handleExportLesson = useCallback(
    async (scope: ExportScope, pageRange?: PageRange, printLight = false) => {
      const api = excalidrawApiRef.current
      if (!api) {
        throw new LessonExportError('RENDER_FAILED', 'The board is still loading.')
      }
      const appState = api.getAppState()
      const zoom = appState.zoom?.value ?? 1
      const detachedScenes = new Set([...document.querySelectorAll<HTMLElement>('[data-graph3d-private="true"]')]
        .map(card=>card.dataset.graph3dCard))
      const result = await exportLessonToPdf({
        elements: api.getSceneElementsIncludingDeleted().filter((el) => !el.isDeleted),
        appState: printLight ? { ...appState, viewBackgroundColor: "#ffffff" } : appState,
        appearance: printLight ? "light" : theme,
        files: api.getFiles(),
        equations: equationsRef.current,
        graphs: graphsRef.current.map(g => isGraphSpec(g) && (localViews[g.id] || sharedViews[g.id] || g.presentationView)
          ? {...g, view:localViews[g.id] ?? sharedViews[g.id] ?? g.presentationView ?? g.view} : g),
        sceneCameras: liveSceneCameras.current,
        graphAnnotations: graphAnnotationsRef.current.filter(mark =>
          mark.coordinateSpace !== 'scene-screen' || !detachedScenes.has(mark.graphId)),
        // The page only carries the unsaved-changes caveat when the board can
        // actually differ from the stored lesson. Printing it on a clean export
        // would tell the teacher the file is not what they saved.
        liveBoard: !boardMatchesSavedCopy,
        sceneViewportAspects: readSceneViewportAspects(),
        title: room?.name ?? 'Lesson',
        roomCode: room?.roomCode ?? '',
        exportedAt: new Date(),
        scope,
        pageRange,
        viewport: {
          x: -appState.scrollX,
          y: -appState.scrollY,
          width: appState.width / zoom,
          height: appState.height / zoom,
        },
      })
      downloadPdf(result.bytes, result.fileName)
      return result
    },
    [room?.name, room?.roomCode, boardMatchesSavedCopy, theme, localViews, sharedViews],
  )

  if (removedByName) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Removed from Room</h1>
              <p className="muted-copy">
                You were removed from this session by {removedByName}. Ask the host for a
                current invitation link to request access again.
              </p>
            </div>
            <div className="form-actions">
              <RouterLink to={ROUTE_PATHS.dashboard} className="btn btn-primary">
                Back to Classrooms
              </RouterLink>
              <RouterLink to="/" className="btn btn-secondary">
                Back to Home
              </RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (authState === 'loading' || (isAuthenticated && !room && roomLoadState === 'loading')) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card" role="status">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Loading classroom</h1>
              <p className="muted-copy">Restoring your account and checking room access…</p>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (authState === 'expired') {
    const nextPath = `/classroom/${encodeURIComponent(normalizedRoomId)}`
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Your session expired</h1>
              <p className="muted-copy">
                Sign in again to return to this room. Your membership has not changed.
              </p>
            </div>
            <div className="form-actions">
              <RouterLink
                to={`${ROUTE_PATHS.login}?next=${encodeURIComponent(nextPath)}`}
                className="btn btn-primary"
              >
                Sign in again
              </RouterLink>
              <RouterLink to="/" className="btn btn-secondary">Back to Home</RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (authState === 'error') {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Could not verify your account</h1>
              <p className="muted-copy">
                The classroom server did not answer. Your room list has been kept and nothing was removed.
              </p>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-primary" onClick={retryAuth}>
                Try again
              </button>
              <RouterLink to="/" className="btn btn-secondary">Back to Home</RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!isAuthenticated && !room) {
    const nextPath = `/classroom/${encodeURIComponent(normalizedRoomId)}`
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Sign in to open this room</h1>
              <p className="muted-copy">
                A room link is not an invitation. Sign in to open this classroom with the account that owns or was admitted to it, or open the host’s invitation link.
              </p>
            </div>
            <div className="form-actions">
              <RouterLink
                to={`${ROUTE_PATHS.login}?next=${encodeURIComponent(nextPath)}`}
                className="btn btn-primary"
              >
                Sign in
              </RouterLink>
              <RouterLink to="/" className="btn btn-secondary">Back to Home</RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!room && (roomLoadState === 'not_found' || roomLoadState === 'forbidden')) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>{roomLoadState === 'forbidden' ? 'Room access denied' : 'Room not found'}</h1>
              <p className="muted-copy">
                {roomLoadState === 'forbidden'
                  ? 'This account cannot open this classroom. Ask the host for an invitation or switch accounts.'
                  : 'This classroom does not exist under this account, or the account has no membership here. Ask the host for a current invitation link.'}
              </p>
            </div>
            <div className="form-actions">
              <RouterLink to={ROUTE_PATHS.dashboard} className="btn btn-primary">Back to Classrooms</RouterLink>
              <RouterLink to="/" className="btn btn-secondary">Back to Home</RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!room && roomLoadState === 'error') {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>Could not load this room</h1>
              <p role="alert" className="error-banner">
                {roomLoadMessage || 'The classroom server did not answer. Try again.'}
              </p>
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setRoomRetryTick((tick) => tick + 1)}
              >
                Try again
              </button>
              <RouterLink to={ROUTE_PATHS.dashboard} className="btn btn-secondary">Back to Classrooms</RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!room || !currentMember) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card" role="status">
            <div className="card-header">
              <p className="eyebrow">Room {normalizedRoomId}</p>
              <h1>{room ? 'Not a member of this room' : 'Loading classroom'}</h1>
              <p className="muted-copy">
                {room
                  ? 'This account is not a member of this classroom. Open the invitation link to request access.'
                  : 'Checking your membership…'}
              </p>
            </div>
            {room ? (
              <div className="form-actions">
                <RouterLink to={ROUTE_PATHS.dashboard} className="btn btn-primary">Back to Classrooms</RouterLink>
              </div>
            ) : null}
          </section>
        </main>
      </div>
    )
  }

  if (!room.active) {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Room {room.roomCode}</p>
              <h1>Session Ended</h1>
              <p className="muted-copy">
                {endedByName
                  ? `This classroom session (${room.name}) was ended by ${endedByName}.`
                  : `This classroom session (${room.name}) has ended and is no longer accepting live updates.`}
              </p>
            </div>
            <div className="form-actions">
              <RouterLink to={ROUTE_PATHS.dashboard} className="btn btn-primary">
                Back to Classrooms
              </RouterLink>
              <RouterLink to="/" className="btn btn-secondary">
                Go to Home
              </RouterLink>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (currentMember.admissionStatus !== 'ADMITTED') {
    return (
      <div className="page-shell">
        <SiteHeader currentPage="dashboard" />
        <main id="main-content" tabIndex={-1} className="page-main narrow-main">
          <section className="card surface-card">
            <div className="card-header">
              <p className="eyebrow">Waiting Room · {room.roomCode}</p>
              <h1>Waiting for the host to let you in</h1>
              <p className="muted-copy">
                You are in the waiting room for <strong>{room.name}</strong> (Host:{' '}
                {room.ownerName}). As soon as the host admits you, the board will
                open automatically.
              </p>
            </div>

            <div className="waiting-status-box" role="status">
              <span className="status-dot status-dot-waiting" aria-hidden="true" />
              <span>
                {isAuthenticated
                  ? connectionStatus === 'connected'
                    ? 'Connected to waiting room — awaiting host approval…'
                    : 'Connecting to waiting room…'
                  : 'Waiting Room'}
              </span>
            </div>

            <div className="form-actions">
              {!isAuthenticated ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    void admitMember(room.roomCode, currentUser.id)
                  }}
                >
                  Simulate Host Admit (Demo)
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  void removeRoomMember(room.roomCode, currentUser.id).finally(() => {
                    navigateTo(ROUTE_PATHS.dashboard)
                  })
                }}
              >
                Leave Waiting Room
              </button>
            </div>
          </section>
        </main>
      </div>
    )
  }

  const selectedGraphSpec = selectedGraph
    ? graphs.find((graph) => graph.id === selectedGraph.id)
    : undefined
  const selectedGraphHasSurface =
    selectedGraphSpec !== undefined &&
    isScene3DSpec(selectedGraphSpec) &&
    sceneHasVisibleSurface(selectedGraphSpec)
  const selectSharedTool = (next: PrimaryTool) => {
    if (next === 'laser' || next === 'highlighter') {
      if (!canViewerHighlight) return
    } else if (next === 'eraser' && !canViewerWrite && !canViewerHighlight) {
      return
    }
    if (!canViewerWrite && !['select', 'hand', 'laser', 'highlighter', 'eraser'].includes(next)) return
    setTool(next)
    if (next === 'select' || next === 'hand') noteTarget({ kind: 'board' })
  }
  const waitingToAdmit = room.members.filter((member) => member.admissionStatus === 'WAITING').length
  const admissionSummary =
    waitingToAdmit > 0 && handRequests.length > 0
      ? `${waitingToAdmit} waiting to join · ${handRequests.length} raised hand${
          handRequests.length === 1 ? '' : 's'
        }`
      : waitingToAdmit > 0
        ? `${waitingToAdmit} waiting to join`
        : `${handRequests.length} raised hand${handRequests.length === 1 ? '' : 's'}`

  const mathTools = (
    <BoardMathToolbar
      tool={tool}
      onSelectTool={selectSharedTool}
      canUseLaser={canViewerHighlight}
      canHighlight={canViewerHighlight}
      canWrite={canViewerWrite}
      canWriteGraphs={canEditGraphObjects && canViewerWrite}
      onAddEquation={() => {
        setEditingEquation(null)
        setIsEquationEditorOpen(true)
      }}
      onAddGraph={() => setIsAddGraphOpen(true)}
      {...(import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1' && isAuthenticated && canPersist && isHostView &&
        myAdmissionStatus === 'ADMITTED' && isRoomActive && liveStateSettled && connectionStatus === 'connected' &&
        excalidrawAPI && !isClearBoardOpen && !isEndDialogOpen && !endingByName ? {assistance:{
          roomId:room.id,roomCode:room.roomCode,ownerId:currentUser.id,clearEpoch:assistanceClearEpoch,api:excalidrawAPI,
          equations,readEquations:()=>equationsRef.current,
          placementLocation:()=>visibleCardBox(480,360,graphsRef.current.length)??{x:220,y:180,width:480,height:360},
          inkBoardSettled:()=>sceneFingerprint(excalidrawAPI.getSceneElementsIncludingDeleted())===sceneFingerprint(syncController.getAcceptedElements()),
          inkBoardRevision:()=>syncController.getAcceptedRevision(),
          forgetInkIntent:operationId=>{const entry=assistanceIntents.current.get(operationId);if((entry?.layer==='ink'||entry?.layer==='text')&&entry.room===room.roomCode&&entry.owner===currentUser.id)assistanceIntents.current.delete(operationId)},
          trackPlacement:intent=>{
            const map=assistanceIntents.current
            for(const [id,item] of map)if(item.expires<=Date.now()||item.room!==room.roomCode||item.owner!==currentUser.id)map.delete(id)
            if(!map.has(intent.operationId)&&(map.size>=48||intent.layer==='ink'&&[...map.values()].filter(e=>e.layer==='ink').length>=4))return false
            map.set(intent.operationId,{...intent,room:room.roomCode,owner:currentUser.id})
            return true
          },
        }} : {})}
    />
  )

  return (
    <div
      className={`classroom-app${isFocusMode ? ' is-focus-mode' : ''}${
        isFocusMode && isSidebarOpen ? ' has-roster' : ''
      }`}
    >
      {!isFocusMode ? (
      <ClassroomHeader
        room={room}
        isHostViewer={isHostView}
        canViewerWrite={canViewerWrite}
        canViewerHighlight={canViewerHighlight}
        isAuthenticated={isAuthenticated}
        connectionStatus={connectionStatus}
        isSidebarOpen={isSidebarOpen}
        sidebarId={sidebarId}
        sidebarToggleRef={sidebarToggleRef}
        onToggleSidebar={toggleSidebar}
        onInvite={() => setIsShareOpen(true)}
        onLeaveRoom={() => void handleLeaveRoom()}
        onReconnect={handleReconnect}
        authRequired={socketAuthRequired}
        onSignInAgain={handleSignInAgain}
        lessonSave={
          canPersist && lessonSync.loadStatus === 'ready'
            ? { state: displaySaveState, onSaveNow: () => void lessonSync.saveNow() }
            : null
        }
        canRaiseHand={isAuthenticated && !isHostView && myAdmissionStatus === 'ADMITTED'}
        myRequestPending={findOwnRequest(handRequests, currentUser.id) !== null}
        onRaiseHand={() => wsClientRef.current?.sendRaiseHand()}
        onLowerHand={() => wsClientRef.current?.sendLowerHand()}
        pendingRequestCount={handRequests.length}
        hideParticipantCursors={presentation.hideParticipantCursors}
        onToggleParticipantCursors={()=>wsClientRef.current?.sendClassPresentation({hideParticipantCursors:!presentationRef.current.hideParticipantCursors})}
      />
      ) : null}

      <div
        className="classroom-workspace"
        style={{ ['--sidebar-width' as string]: `${sidebarWidth}px` } as React.CSSProperties}
      >
        <main id="main-content" tabIndex={-1} className="classroom-board-column" data-active-tool={tool}>
          {isHostView &&
          !isSidebarOpen &&
          (waitingToAdmit > 0 || handRequests.length > 0) ? (
            <div className="admission-strip" role="status" aria-live="polite">
              <span className="admission-strip-text">{admissionSummary}</span>
              {waitingToAdmit > 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => void admitAllWaiting(room.roomCode)}
                >
                  Admit all
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => {
                  setIsSidebarOpen(true)
                  try {
                    window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, 'true')
                  } catch {
                    // Storage is optional.
                  }
                }}
              >
                Review
              </button>
            </div>
          ) : null}
          {/* One docked inspector for every app-owned object. The selected card
              portals its Style, Math and View categories into it, so graph
              controls never sit on top of the mathematics they edit. */}
          <InspectorProvider>
            <InspectorDock />
          {/* The native Excalidraw toolbar shows the selection visually; this
              announces it to screen readers. */}
          <p className="visually-hidden" aria-live="polite">
            {tool === 'select' ? 'Selection tool' : `${toolDefinition(tool).label} tool`}
          </p>

          {canPersist ? (
            <LessonSaveBanner
              state={lessonSync.state}
              loadError={
                lessonSync.loadStatus === 'error'
                  ? {
                      message: lessonSync.loadError,
                      onRetry: lessonSync.retryLoad,
                    }
                  : null
              }
              onRetrySave={() => void lessonSync.saveNow()}
              onReloadSaved={() => void lessonSync.reloadSaved()}
              onOverwriteSaved={() => void lessonSync.overwriteSaved()}
            />
          ) : null}

          <PresentationContext.Provider value={{
            state:presentation,connected:connectionStatus==='connected',
            expand:id=>{if(canShareGraphView && connectionStatus==='connected')wsClientRef.current?.sendClassPresentation({expandedGraphId:id})},
            moveCursor:handlePointerUpdate,cursors,
            previews:markPreviews,
            preview:(mark,id)=>{
              if(connectionStatus!=='connected')return
              const client=wsClientRef.current
              if(!mark){
                if(previewGraphSent.current===id){client?.sendAnnotationPreview(id,null);previewGraphSent.current=null}
                return
              }
              const now=Date.now()
              if(!(mark.kind==='highlight'?canViewerHighlight:canViewerWrite)||now-previewLastSent.current<125)return
              previewLastSent.current=now;previewGraphSent.current=id
              const points=mark.points.length<=64?mark.points:Array.from({length:64},(_,i)=>mark.points[Math.round(i*(mark.points.length-1)/63)])
              client?.sendAnnotationPreview(id,{...mark,points})
            },
          }}>
          <InspectionContext.Provider value={{
            host: canShareGraphView,epoch:inspectionEpoch,marker:inspection,
            offer: sample=>{
              if(!canShareGraphView||connectionStatus!=='connected')return
              const client=wsClientRef.current,identity=roomIdentityRef.current
              inspectionPublisher.offer(sample,value=>{
                if(!client||client!==wsClientRef.current||identity!==roomIdentityRef.current)return false
                const graph=findGraph(graphsRef.current,value.graphId)
                if(!graph||graphRevisionOf(graph)!==value.revision)return false
                client.sendGraphInspection(value);return true
              })
            },
          }}>
          <ExcalidrawWrapper
            // Excalidraw pans on every drag while `viewModeEnabled`, so the laser
            // tool can be selected but never drawn. A student who may point runs
            // in pointer mode instead: no view mode, no editing tools, laser on.
            viewModeEnabled={(!canViewerWrite && !canViewerHighlight) || Boolean(endingByName)}
            canEdit={canViewerWrite}
            // The laser rides on the laser/highlighting permission: a student who
            // lost it keeps pan and zoom but gets no pointer trail.
            canUseLaser={canViewerHighlight}
            roomCode={room.roomCode}
            isCollaborating={isAuthenticated && connectionStatus === 'connected'}
            notices={orderedNotices(notices)}
            onDismissNotice={dismissNoticeById}
            desync={desync}
            canRecoverDesync={isHostView}
            onReloadFromServer={handleReloadFromServer}
            onUploadLocalBoard={handleUploadLocalBoard}
            onRetrySync={handleRetrySync}
            excalidrawAPI={excalidrawAPI}
            currentUserId={currentUser.id}
            isHighlightActive={tool === 'highlighter' && canViewerHighlight}
            eraseActive={tool === 'eraser' && (canViewerWrite || canViewerHighlight)}
            canEraseOthers={isHostView}
            onErasePeerStroke={handleErasePeerStroke}
            canHighlight={canViewerHighlight}
            tool={tool}
            onSelectTool={selectSharedTool}
            mathTools={mathTools}
            attachment2D={attachment2D}
            attachment3D={attachment3D}
            annotationColor={annotationColor}
            annotationWidth={annotationWidth}
            onNativeStyle={(nextColor, nextWidth) => {
              setAnnotationColor(nextColor)
              setAnnotationWidth(nextWidth)
            }}
            onNoteTarget={noteTarget}
            showClassHighlights={showClassHighlights}
            activeHighlightColor={highlightColor}
            activeHighlightWidth={highlightWidth}
            highlightMap={highlightMap}
            equations={equations}
            onUpdateMyHighlights={updateMyHighlights}
            onAddMyHighlightStroke={addMyHighlightStroke}
            onLaserGesture={(gesture) => {
              if (!canViewerHighlight || tool !== 'laser') return
              wsClientRef.current?.sendLaserPoints(gesture)
            }}
            remoteLaserTrails={remoteLaserTrails}
            onPreviewEquationMove={handlePreviewEquationMove}
            onCommitEquationUpdate={handleCommitEquationUpdate}
            onEditEquation={(eq) => {
              setEditingEquation(eq)
              setIsEquationEditorOpen(true)
            }}
            onDeleteEquation={handleDeleteEquation}
            graphs={graphs.map(g => {
              const live = placements.get(g.id,graphRevisionOf(g))
              return live && (isGraphSpec(g) || isScene3DSpec(g)) ? {...g, placement:{...g.placement,...live}} : g
            })}
            graphAnnotations={graphAnnotations}
            scenePointers={Object.values(scenePointers)}
            onScenePointer={(pointer) => { if (canViewerHighlight) wsClientRef.current?.sendScenePointer(pointer) }}
            onAddGraphAnnotation={handleAddGraphAnnotation}
            onEraseGraphAnnotation={handleEraseGraphAnnotation}
            annotationEditing={annotationEditing}
            canEditGraphs={canEditGraphObjects}
            selectedGraphId={selectedGraphId}
            onSelectGraph={handleSelectGraph}
            onEditGraph={handleEditGraph}
            onDeleteGraph={handleDeleteGraph}
            onResetGraphView={handleResetGraphView}
            onPreviewGraphPlacement={handlePreviewPlacement}
            onPreviewScene3DPlacement={handlePreviewPlacement}
            onCommitScene3DPlacement={handleCommitScene3DPlacement}
            onEditScene3D={handleEditScene3D}
            onRenameScene3D={handleRenameScene3D}
            onScene3DCameraChange={(id, camera, userGesture) => {
              liveSceneCameras.current[id] = camera
              if (userGesture) teach(id, (client, settled) => client.sendCameraPush(id, camera, settled, !settled))
            }}
            remoteCameras={remoteCameras}
            canShareScene3DView={isHostView}
            onShareScene3DView={handleShareScene3DView}
            onPreviewScene3DParameter={handlePreviewScene3DParameter}
            onCommitScene3DParameter={handleCommitScene3DParameter}
            onCommitGraphPlacement={handleCommitGraphPlacement}
            onPreviewGraphView={handlePreviewGraphView}
            onCommitGraphView={handleCommitGraphView}
            localGraphViews={localViews}
            sharedGraphViews={sharedViews}
            canShareGraphView={canShareGraphView}
            onShareGraphView={handleShareGraphView}
            onFollowGraphView={handleFollowSharedGraphView}
            onPreviewGraphParameter={handlePreviewGraphParameter}
            onCommitGraphParameter={handleCommitGraphParameter}
            onPreviewGraphConstructions={handlePreviewGraphConstructions}
            onCommitGraphConstructions={handleCommitGraphConstructions}
            onPreviewSceneConstructions={handlePreviewScene3DConstructions}
            onCommitSceneConstructions={handleCommitScene3DConstructions}
            onPreviewScene3DSliceValue={handlePreviewScene3DSliceValue}
            onCommitScene3DSliceValue={handleCommitScene3DSliceValue}
            canUndoGraph={graphHistoryView.canUndo}
            canRedoGraph={graphHistoryView.canRedo}
            undoGraphLabel={graphHistoryView.undoLabel}
            redoGraphLabel={graphHistoryView.redoLabel}
            onUndoGraph={handleUndoGraph}
            onRedoGraph={handleRedoGraph}
            graphConflicts={graphConflicts}
            onDownloadGraphDraft={(id) => {
              const draft = rejectedDrafts[id]
              if (!draft) return
              const url = URL.createObjectURL(new Blob([JSON.stringify(draft.mine, null, 2)], { type: 'application/json' }))
              const a = document.createElement('a')
              a.href = url; a.download = 'inkplot-graph-' + id + '.json'; a.click()
              window.setTimeout(() => URL.revokeObjectURL(url), 1000)
            }}
            onResolveGraphConflict={resolveGraphConflictWithLocal}
            onDismissGraphConflict={dismissGraphConflict}
            onExcalidrawAPI={handleExcalidrawAPI}
            onSceneChange={handleSceneChange}
            cursors={cursors}
            onPointerUpdate={handlePointerUpdate}
            theme={theme}
            onOpenExport={() => setIsExportOpen(true)}
            canExportBoard={canPersist}
            onRequestClearBoard={() => {
              if (isHostView && connectionStatus === 'connected') setIsClearBoardOpen(true)
            }}
            canClearBoard={isHostView && connectionStatus === 'connected'}
            isFocusMode={isFocusMode}
            onToggleFocusMode={isFocusMode ? exitFocusMode : enterFocusMode}
            isSidebarOpen={isSidebarOpen}
            onToggleSidebar={toggleSidebar}
          />
          </InspectionContext.Provider>
          </PresentationContext.Provider>
          <ToolInspector
            annotationColor={annotationColor}
            annotationWidth={annotationWidth}
            onAnnotationStyle={(color, width) => {
              setAnnotationColor(color)
              setAnnotationWidth(width)
              excalidrawAPI?.updateScene({ appState: { currentItemStrokeColor: color, currentItemStrokeWidth: width } })
            }}
            tool={tool}
            canWrite={canViewerWrite}
            canHighlight={canViewerHighlight}
            canUseLaser={canViewerHighlight}
            highlightColor={highlightColor}
            highlightWidth={highlightWidth}
            onSelectHighlightWidth={setHighlightWidth}
            highlightColors={HIGHLIGHT_COLORS}
            myStrokeCount={myStrokes.length}
            totalHighlightCount={totalHighlightCount}
            showClassHighlights={showClassHighlights}
            isHostView={isHostView}
            selectedGraph={selectedGraph}
            hasVisibleSurface={selectedGraphHasSurface}
            attachment2D={attachment2D}
            attachment3D={attachment3D}
            canUndo={canViewerWrite && canUndoShared}
            canRedo={canViewerWrite && canRedoShared}
            undoLabel={undoLabel}
            redoLabel={graphHistoryView.redoLabel ?? undoLabel}
            onSelectHighlightColor={setHighlightColor}
            onUndoHighlight={() => updateMyHighlights(myStrokes.slice(0, -1))}
            onClearMyHighlights={() => updateMyHighlights([])}
            onToggleClassHighlights={() => setShowClassHighlights((prev) => !prev)}
            onClearAllHighlights={() => {
              setHighlightMap({})
              if (isAuthenticated && wsClientRef.current) {
                wsClientRef.current.sendClearAllHighlights()
              }
            }}
            onSelectAttachment2D={setAttachment2D}
            onSelectAttachment3D={setAttachment3D}
            onUndo={handleUndoShared}
            onRedo={handleRedoShared}
          />

          </InspectorProvider>

        </main>

        {isSidebarOpen ? (
          <>
            {/* Mouse dismissal for the narrow-screen overlay. Keyboard users get
                Escape and the panel's own close button, so this is decorative. */}
            <div
              className="sidebar-backdrop"
              aria-hidden="true"
              onClick={closeSidebar}
            />
            <div
              className="sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize participant panel"
              aria-valuenow={sidebarWidth}
              aria-valuemin={SIDEBAR_MIN_WIDTH}
              aria-valuemax={SIDEBAR_MAX_WIDTH}
              tabIndex={0}
              onPointerDown={handleResizePointerDown}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerUp}
              onPointerCancel={handleResizePointerUp}
              onKeyDown={handleResizeKeyDown}
            />
            <PermissionPanel
              id={sidebarId}
              room={room}
              currentUser={currentUser}
              currentMember={currentMember}
              isHostView={isHostView}
              isAuthenticated={isAuthenticated}
              onClose={closeSidebar}
              onAdmitMember={(userId) => {
                void admitMember(room.roomCode, userId)
              }}
              onAdmitAllWaiting={() => {
                void admitAllWaiting(room.roomCode)
              }}
              onToggleWrite={(userId, canWrite) => {
                void setParticipantWritePermission(room.roomCode, userId, canWrite)
              }}
              onToggleHighlight={(userId, canHighlight) => {
                void setParticipantHighlightPermission(room.roomCode, userId, canHighlight)
              }}
              onRevokeAllWrite={() => {
                void revokeAllParticipantWrite(room.roomCode)
              }}
              onAddDemoStudent={() => addDemoParticipant(room.roomCode)}
              onRemoveMember={(userId) => {
                void removeRoomMember(room.roomCode, userId)
              }}
              joinPolicyAction={
                isHostView && room.active ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm full-width-btn"
                    onClick={() => setIsPolicyOpen(true)}
                  >
                    Who can join
                  </button>
                ) : null
              }
              onEndSession={() => setIsEndDialogOpen(true)}
              handRequests={isHostView ? handRequests : []}
              onGrantWrite={(userId) => {
                void grantParticipantAccess(room.roomCode, userId, 'write')
              }}
              onGrantHighlight={(userId) => {
                void grantParticipantAccess(room.roomCode, userId, 'highlight')
              }}
              onDismissRequest={(userId) => {
                wsClientRef.current?.sendResolveHand(userId)
              }}
            />
          </>
        ) : null}
      </div>

      {lessonSync.recoveryChoices[0] && <PrivateDraftReview key={lessonSync.recoveryChoices[0].recordId} draft={lessonSync.recoveryChoices[0]}
        saved={lessonSync.comparisonScene()} onDismiss={discard=>lessonSync.dismissDraft(lessonSync.recoveryChoices[0],discard)}
        onExport={()=>privateExport(lessonSync.recoveryChoices[0].scene)}/>}
      <LeaveBoardDialog
        noDraft={draftUnavailable}
        onExport={()=>{setLeaveBusy(true);void privateExport(readUnconfirmedScene() ?? readBoardScene()).then(setLeaveError,()=>setLeaveError('Export failed. Stay here or retry.')).finally(()=>setLeaveBusy(false))}}
        onExplicitLeave={()=>{lessonSync.abandonWithoutDraft();navigateTo(ROUTE_PATHS.dashboard)}}
        open={leaveDialogOpen}
        busy={leaveBusy}
        error={leaveError}
        onStay={() => {
          setLeaveDialogOpen(false)
          setLeaveError('')
        }}
        onSaveAndLeave={() => void handleSaveAndLeave()}
        onLeaveWithoutSaving={handleLeaveWithoutSaving}
      />

      <ShareRoomDialog
        room={room}
        open={isShareOpen}
        onClose={() => setIsShareOpen(false)}
      />

      <ExportBoardDialog
        open={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        onExport={handleExportLesson}
        getBoardPageCount={getBoardPageCount}
      />

      <ClearBoardDialog
        open={isClearBoardOpen}
        counts={{
          nativeElements:
            excalidrawApiRef.current
              ?.getSceneElementsIncludingDeleted()
              .filter((element) => !element.isDeleted).length ?? 0,
          equations: equations.length,
          graphs: graphs.length,
          annotations: graphAnnotations.length,
        }}
        collaboratorCount={Math.max(1, room.members.length)}
        canConfirm={isHostView && canViewerWrite && connectionStatus === 'connected'}
        unavailableReason={
          connectionStatus !== 'connected'
            ? 'Reconnect to the room before clearing the board.'
            : !isHostView
              ? 'Only the host can clear the board for the room.'
              : !canViewerWrite
                ? 'You do not have permission to clear this board.'
                : null
        }
        onCancel={() => setIsClearBoardOpen(false)}
        onConfirm={handleClearBoard}
      />

      <RoomPolicyDialog
        room={room}
        open={isPolicyOpen}
        onClose={() => setIsPolicyOpen(false)}
        onSaved={() => { void refreshRoom(room.roomCode).catch(() => {}) }}
      />

      <EndSessionDialog
        room={room}
        open={isEndDialogOpen}
        onClose={() => setIsEndDialogOpen(false)}
        onConfirmEnd={handleConfirmEndSession}
        onKeepOpen={handleKeepSessionOpen}
        onDiscardAndEnd={handleDiscardAndEnd}
      />

      <EquationEditor
        open={isEquationEditorOpen && canViewerWrite}
        token={getStoredAuthToken()}
        initialEquation={editingEquation}
        onSubmitEquation={handleSaveEquation}
        onClose={() => {
          setIsEquationEditorOpen(false)
          setEditingEquation(null)
        }}
      />

      <AddGraphDialog
        open={isAddGraphOpen && canEditGraphObjects}
        onChoose={(kind) => {
          setIsAddGraphOpen(false)
          if (kind === '2d') handleAddGraph()
          else handleAddScene3D()
        }}
        onClose={() => setIsAddGraphOpen(false)}
      />

      <Graph3DEditor
        open={isScene3DEditorOpen}
        canWrite={canEditGraphObjects}
        initialSpec={
          editingScene3DId
            ? ((graphs.find((graph) => graph.id === editingScene3DId) as Scene3DSpec | undefined) ??
              null)
            : null
        }
        nextIndex={graphs.length}
        newPlacement={newScenePlacement}
        onSave={handleSaveScene3D}
        onClose={() => {
          setIsScene3DEditorOpen(false)
          setEditingScene3DId(null)
        }}
        onChangeType={() => {
          setIsScene3DEditorOpen(false)
          setEditingScene3DId(null)
          setIsAddGraphOpen(true)
        }}
      />

      <GraphEditor
        open={isGraphEditorOpen}
        canWrite={canEditGraphObjects}
        initialSpec={editingGraph && isGraphSpec(editingGraph) ? editingGraph : null}
        nextIndex={graphs.length}
        newPlacement={newGraphPlacement}
        onSave={handleSaveGraph}
        onClose={() => {
          setIsGraphEditorOpen(false)
          setEditingGraphId(null)
        }}
        onChangeType={() => {
          setIsGraphEditorOpen(false)
          setEditingGraphId(null)
          setIsAddGraphOpen(true)
        }}
      />
    </div>
  )
}
