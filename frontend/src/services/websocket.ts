import type { ClassInspection, ClassroomPresentation } from '../store/classInspection.ts'
import type { ScenePointer } from '../graph3d/annotations3d.ts'
import type { LaserGestureBatch } from '../components/Whiteboard/laserCoordinates.ts'
import type { Scene3DSpec, SceneCamera } from '../graph3d/spec.ts'
import type {
  EquationObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../types/board.ts'
import type {
  AnnotationDraft,
  AnyGraphSpec,
  AnyGraphAnnotation,
  AnnotationCommand,
  GraphSpec,
  GraphView,
} from '../types/graph.ts'
import { API_BASE_URL, ApiError } from './api.ts'
import {
  canRetryReconnect,
  isHeartbeatStale,
  nextReconnectDelay,
  PING_INTERVAL_MS,
} from './socketHealth.ts'

/** First frame sent on every connection; carries the single-use ticket. */
export const AUTH_FRAME_TYPE = 'AUTH'

export type SocketConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'

export interface BoardSnapshotEvent {
  type: 'BOARD_SNAPSHOT'
  roomId: string
  senderId: string
  payload: {
    elements: unknown[]
    highlights?: HighlightLayerMap
    equations?: EquationObject[]
    graphs?: AnyGraphSpec[]
    graphRevision?: number
    /**
     * Durable marks over graphs, in graph data coordinates.
     *
     * A separate collection from `graphs` on purpose: an annotation is written
     * far more often than a spec, and folding it into the spec would put every
     * stroke behind the same `baseRevision` as a drag, so annotating while
     * another tab dragged would lose one of them.
     */
    graphAnnotations?: AnyGraphAnnotation[]
    graphAnnotationRevision?: number
    recovery?: import('../store/lessonRecoveryPlan.ts').RecoveryEvidence
    joining?: boolean
    annotationLease?: string
    version: number
    onlineUserIds: string[]
    /**
     * The server's answer about *this* connection's own standing, sent with
     * every snapshot. It is what makes a reconnect self-healing: a client that
     * was offline when a permission changed starts from the truth here instead
     * of keeping whatever it last heard.
     */
    viewer?: {
      userId: string
      isHost: boolean
      canWrite: boolean
      canHighlight: boolean
    }
    /** Snapshot authority metadata (Batch 2.6). */
    operationId?: string
    authority?: 'server'
    epoch?: string
    stateLost?: boolean
  }
}

export interface BoardUpdateEvent {
  type: 'BOARD_UPDATE'
  roomId: string
  senderId: string
  payload: {
    elements: unknown[]
    version?: number
    boardRevision?: number
    operationId?: string | null
    mode?: 'merge' | 'replace'
    changedIds?: string[]
  }
}

export interface BoardAckEvent {
  type: 'BOARD_ACK'
  roomId: string
  senderId: string
  payload: {
    operationId?: string | null
    boardRevision?: number
    version?: number
    applied?: boolean
    duplicate?: boolean
    mode?: 'merge' | 'replace' | 'clear'
    changedIds?: string[]
    conflictIds?: string[]
    elements?: unknown[]
    graphRevision?: number
    annotationRevision?: number
    lessonRevision?: number | null
  }
}

export interface BoardClearedEvent {
  type: 'BOARD_CLEARED'
  roomId: string
  senderId: string
  payload: {
    operationId?: string | null
    elements?: unknown[]
    version?: number
    boardRevision?: number
    graphRevision?: number
    annotationRevision?: number
    lessonRevision?: number | null
  }
}

export interface UserPresenceEvent {
  type: 'USER_PRESENCE'
  roomId: string
  senderId: string
  payload: {
    onlineUserIds: string[]
    joinReady?: {lease: string; recovery: NonNullable<BoardSnapshotEvent['payload']['recovery']>}
    refreshMembers?: boolean
    presentation?: ClassroomPresentation
  }
}

export interface JoinLeaveRoomEvent {
  type: 'JOIN_ROOM' | 'LEAVE_ROOM'
  roomId: string
  senderId: string
  payload: {
    userId: string
    onlineUserIds: string[]
  }
}

export interface PermissionChangedEvent {
  type: 'PERMISSION_CHANGED'
  roomId: string
  senderId: string
  payload: {
    userId: string | null
    canWrite: boolean | null
    canHighlight: boolean | null
    revokeAll?: boolean
  }
}

export interface HighlightUpdateEvent {
  type: 'HIGHLIGHT_UPDATE'
  roomId: string
  senderId: string
  payload: {
    userId: string
    userName: string
    strokes: HighlightStroke[]
  }
}

export interface HighlightStrokeAddEvent {
  type: 'HIGHLIGHT_STROKE_ADD'
  roomId: string
  senderId: string
  payload: {
    userId: string
    userName: string
    stroke: HighlightStroke
  }
}

export interface HighlightRemoveEvent {
  type: 'HIGHLIGHT_REMOVE'
  roomId: string
  senderId: string
  payload: {
    userId: string
    userName: string
    strokeId: string
    strokes: HighlightStroke[]
  }
}

export interface HighlightClearAllEvent {
  type: 'HIGHLIGHT_CLEAR_ALL'
  roomId: string
  senderId: string
  payload: Record<string, never>
}

/** One student's pending request for help or board access. */
export interface HandRequest {
  userId: string
  userName: string
  requestedAt: string
}

export interface HandStateEvent {
  type: 'HAND_STATE'
  roomId: string
  senderId: string
  payload: {
    requests: HandRequest[]
  }
}

/** One participant's live pointer, in scene coordinates. Ephemeral. */
export interface CursorUpdateEvent {
  type: 'CURSOR_UPDATE'
  roomId: string
  senderId: string
  payload: {
    userId: string
    userName: string
    x: number
    y: number
    graphId?: string
    erasing?: boolean
  }
}

/**
 * Shared transient laser (owner issue 21). Points are board-scene coordinates;
 * the author is always the server-verified senderId, never payload fields.
 */
export interface LaserPointsEvent {
  type: 'LASER_POINTS'
  roomId: string
  senderId: string
  payload: LaserGestureBatch
}

export interface MeetingEndedEvent {
  type: 'MEETING_ENDED'
  roomId: string
  senderId: string
  payload: {
    endedBy: string
  }
}

/** The host began ending the session: freeze input until it confirms or cancels. */
export interface MeetingEndingEvent {
  type: 'MEETING_ENDING'
  roomId: string
  senderId: string
  payload: {
    endedBy: string
  }
}

export interface MeetingEndCancelledEvent {
  type: 'MEETING_END_CANCELLED'
  roomId: string
  senderId: string
  payload: Record<string, never>
}

export interface WaitingStatusEvent {
  type: 'WAITING_STATUS'
  roomId: string
  senderId: string
  payload: {
    status: 'WAITING'
  }
}

export interface AdmissionDecisionEvent {
  type: 'ADMISSION_DECISION'
  roomId: string
  senderId: string
  payload: {
    status: 'ADMITTED'
  }
}

export interface MemberRemovedEvent {
  type: 'MEMBER_REMOVED'
  roomId: string
  senderId: string
  payload: {
    userId: string
    removedBy: string
  }
}

export interface EquationCreatedEvent {
  type: 'EQUATION_CREATED'
  roomId: string
  senderId: string
  payload: {
    equation: EquationObject
  }
}

export interface ObjectMovedEvent {
  type: 'OBJECT_MOVED'
  roomId: string
  senderId: string
  payload: EquationObject
}

export interface ObjectDeletedEvent {
  type: 'OBJECT_DELETED'
  roomId: string
  senderId: string
  payload: {
    id: string
  }
}

export interface GraphCreatedEvent {
  type: 'GRAPH_CREATED'
  roomId: string
  senderId: string
  payload: {
    graph: GraphSpec | Scene3DSpec
    graphRevision: number
    /** A history restore carries the canonical graph and marks in one event. */
    restoredAnnotations?: AnyGraphAnnotation[]
    graphAnnotationRevision?: number
    restoredGraphObjectRevision?: number
    /** Present on the originating socket's confirmation and duplicates. */
    acknowledged?: boolean
    duplicate?: boolean
    operationId?: string
  }
}

export interface GraphUpdatedEvent {
  type: 'GRAPH_UPDATED'
  roomId: string
  senderId: string
  payload: {
    graph: GraphSpec
    graphRevision: number
  }
}

export interface GraphDeletedEvent {
  type: 'GRAPH_DELETED'
  roomId: string
  senderId: string
  payload: {
    graphId: string
    revision: number
    graphRevision: number
    /** Present only on the originating socket's confirmation. */
    acknowledged?: boolean
    duplicate?: boolean
    operationId?: string
    /** The server drops that graph's marks with it, so the collection moved too. */
    graphAnnotationRevision: number
  }
}

export type PlacementBox = Pick<GraphSpec['placement'], 'x' | 'y' | 'width' | 'height'>
export interface GraphPlacementPreview {
  type: 'GRAPH_PLACEMENT_PREVIEW'
  roomId: string
  senderId: string
  payload: { graphId: string; baseRevision: number; operationId: string; box: PlacementBox | null }
}

export interface GraphViewPreviewEvent {
  type: 'GRAPH_VIEW_PREVIEW'
  roomId: string
  senderId: string
  payload: { graphId: string; view: GraphView; graphRevision?: number; presentationBase?: number }
}

export interface GraphViewChangedEvent {
  type: 'GRAPH_VIEW_CHANGED'
  roomId: string
  senderId: string
  payload: {
    graphId: string
    view: GraphView
    revision: number
    graphRevision: number
    presentationRevision?: number
  }
}

/**
 * A host shared a 3D camera.
 *
 * Live samples are ephemeral; settled poses have a separate revision. A participant follows unless
 * they have taken manual control of their own camera.
 */
export interface GraphCameraChangedEvent {
  type: 'GRAPH_CAMERA_CHANGED'
  roomId: string
  senderId: string
  payload: { graphId: string; camera: SceneCamera; revision?: number; graphRevision?: number; presentationRevision?: number; presentationBase?: number }
}

export interface GraphAnnotationAddedEvent {
  type: 'GRAPH_ANNOTATION_ADDED'
  roomId: string
  senderId: string
  payload: {
    /** The server's canonical copy: authorship and `createdAt` are its own. */
    annotation: AnyGraphAnnotation
    graphAnnotationRevision: number
    sequence?: number
  }
}

export interface GraphAnnotationRemovedEvent {
  type: 'GRAPH_ANNOTATION_REMOVED'
  roomId: string
  senderId: string
  payload: {
    annotationId: string
    revision?: number
    graphAnnotationRevision: number
    sequence?: number
  }
}

export interface GraphAnnotationRejectedEvent {
  type: 'GRAPH_ANNOTATION_REJECTED'
  roomId: string
  senderId: string
  payload: { sequence: number; code: string; message: string }
}

export interface SocketErrorEvent {
  type: 'ERROR'
  roomId: string
  senderId: string
  payload: {
    code: string
    message: string
    /** Present on INVALID_GRAPH: one entry per problem, with a path. */
    errors?: Array<{ code: string; message: string; path?: string; position?: number }>
    /** Present on STALE_GRAPH. */
    graphId?: string
    currentRevision?: number
    graph?: GraphSpec
    equationId?: string
    /**
     * Present when an annotation write was refused.
     *
     * The sender is excluded from the broadcast of its own mark, so this id is
     * the only way it can tell which optimistic mark to take back.
     */
    annotationId?: string
    /** Present on board errors when the rejected frame carried an operation id. */
    operationId?: string | null
    boardRevision?: number
  }
}

export interface PongEvent {
  type: 'PONG'
  roomId: string
  senderId: string
  payload: Record<string, never>
}

export type ClassroomSocketEvent =
  | BoardSnapshotEvent
  | BoardUpdateEvent
  | BoardAckEvent
  | BoardClearedEvent
  | UserPresenceEvent
  | JoinLeaveRoomEvent
  | PermissionChangedEvent
  | { type: 'SCENE_POINTER'; roomId: string; senderId: string; payload: ScenePointer }
  | HighlightUpdateEvent
  | HighlightStrokeAddEvent
  | HighlightRemoveEvent
  | HighlightClearAllEvent
  | LaserPointsEvent
  | HandStateEvent
  | CursorUpdateEvent
  | { type: 'LESSON_FILE_READY'; roomId: string; senderId: string; payload: { fileId: string } }
  | MeetingEndedEvent
  | MeetingEndingEvent
  | MeetingEndCancelledEvent
  | WaitingStatusEvent
  | AdmissionDecisionEvent
  | MemberRemovedEvent
  | EquationCreatedEvent
  | ObjectMovedEvent
  | ObjectDeletedEvent
  | GraphCreatedEvent
  | GraphUpdatedEvent
  | GraphDeletedEvent
  | {
      type: 'GRAPH_UPDATE_ACK'
      roomId: string
      senderId: string
      payload: {
        operationId: string
        graphId: string
        revision: number
        applied: boolean
      }
    }
  | { type: 'GRAPH_INSPECTION'; roomId:string; senderId:string; payload:ClassInspection }
  | {type:'GRAPH_ANNOTATION_PREVIEW';roomId:string;senderId:string;payload:{graphId:string;preview:import('../types/graph.ts').AnyGraphAnnotation|null}}
  | { type: 'CLASS_PRESENTATION'; roomId:string; senderId:string; payload:ClassroomPresentation }
  | GraphPlacementPreview
  | GraphViewPreviewEvent
  | GraphViewChangedEvent
  | GraphCameraChangedEvent
  | GraphAnnotationAddedEvent
  | { type: 'SCENE_ANNOTATIONS_PRUNED'; roomId: string; senderId: string
      payload: { marks: { annotationId: string; revision: number }[] } }
  | GraphAnnotationRemovedEvent
  | GraphAnnotationRejectedEvent
  | SocketErrorEvent
  | PongEvent

export interface ClassroomSocketHandlers {
  onStatusChange?: (status: SocketConnectionStatus) => void
  /** Credential rejected (401/403/1008): retrying cannot fix it, sign in again. */
  onAuthRequired?: () => void
  onEvent: (event: ClassroomSocketEvent) => void
}

/**
 * The classroom socket URL carries no credential. Authentication happens in the
 * first frame, so a JWT never appears in the request line or in access logs.
 */
export function buildClassroomWebSocketUrl(roomCode: string): string {
  const origin = API_BASE_URL || window.location.origin
  const base = origin.replace(/^http/i, 'ws')
  return `${base}/ws/rooms/${encodeURIComponent(roomCode)}`
}

/**
 * Exchange the bearer token for a short-lived, single-use socket ticket.
 * Throws `ApiError` when the session is no longer valid.
 */
export async function requestWebSocketTicket(
  token: string,
  signal?: AbortSignal,
): Promise<string> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/auth/ws-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal,
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the classroom backend server.')
  }

  if (!response.ok) {
    throw new ApiError(response.status, 'Unable to obtain a WebSocket ticket.')
  }

  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }

  const ticket = (body as { ticket?: unknown } | null)?.ticket
  if (typeof ticket !== 'string' || !ticket) {
    throw new ApiError(response.status, 'Ticket response was malformed.')
  }
  return ticket
}

const AUTH_READY_TIMEOUT_MS = 15_000

export class ClassroomWebSocketClient {
  private readonly roomCode: string
  private readonly token: string
  private readonly handlers: ClassroomSocketHandlers
  private socket: WebSocket | null = null
  private intentionallyClosed = false
  private reconnectAttempt = 0
  private reconnectTimer: number | null = null
  private heartbeatTimer: number | null = null
  private readyTimer: number | null = null
  private awaitingPongSince: number | null = null
  private ready = false
  private connectionGeneration = 0
  private ticketController: AbortController | null = null
  private authRequired = false
  private recoveryTimer: number | null = null
  private recoveryBound = false
  private readonly handleOnline = () => this.queueRecovery(0)
  private readonly handleVisibility = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      this.queueRecovery()
    }
  }
  private readonly handleFocus = () => this.queueRecovery()

  constructor(roomCode: string, token: string, handlers: ClassroomSocketHandlers) {
    this.roomCode = roomCode
    this.token = token
    this.handlers = handlers
  }

  connect(): void {
    this.intentionallyClosed = false
    this.authRequired = false
    this.bindRecoveryTriggers()
    this.openSocket(false)
  }

  /** True when the server rejected the credential and a fresh sign-in is required. */
  get requiresAuthentication(): boolean {
    return this.authRequired
  }

  /**
   * Explicit user recovery: discard the dead socket and establish a fresh
   * authorized connection with a new ticket. The client only reports
   * `connected` again once the server accepts the room state frame.
   */
  reconnectNow(): boolean {
    if (this.authRequired) return false
    this.intentionallyClosed = false
    this.reconnectAttempt = 0
    this.clearRecoveryTimer()
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.bindRecoveryTriggers()
    this.openSocket(true)
    return true
  }

  disconnect(): void {
    this.intentionallyClosed = true
    this.authRequired = false
    this.unbindRecoveryTriggers()
    this.connectionGeneration += 1
    this.ready = false
    this.ticketController?.abort()
    this.ticketController = null
    this.stopHeartbeat()
    this.clearReadyTimer()
    this.clearRecoveryTimer()
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.socket) {
      const oldSocket = this.socket
      this.socket = null
      oldSocket.close(1000, 'Client left classroom')
    }
    this.handlers.onStatusChange?.('disconnected')
  }

  sendBoardUpdate(
    elements: readonly unknown[],
    options?: {
      baseRevision?: number
      operationId?: string
      mode?: 'merge' | 'replace'
      kind?: 'edit' | 'reconnect' | 'restore'
      changedElementIds?: string[]
    },
  ): boolean {
    return this.send({
      type: 'BOARD_UPDATE',
      roomId: this.roomCode,
      payload: options ? { elements, ...options } : { elements },
    })
  }

  /** Host-only authoritative clear; the caller waits for BOARD_ACK. */
  sendBoardClear(operationId: string, baseRevision: number): void {
    this.send({
      type: 'BOARD_CLEAR',
      roomId: this.roomCode,
      payload: { operationId, baseRevision },
    })
  }

  sendHighlightUpdate(strokes: HighlightStroke[]): void {
    this.send({
      type: 'HIGHLIGHT_UPDATE',
      roomId: this.roomCode,
      payload: { strokes },
    })
  }

  /** Operation-based add/upsert of one stroke (M8.S3, race-safe). */
  sendHighlightStrokeAdd(stroke: HighlightStroke): void {
    this.send({
      type: 'HIGHLIGHT_STROKE_ADD',
      roomId: this.roomCode,
      payload: { stroke },
    })
  }

  /** Bounded transient laser batch in board-scene coordinates. */
  sendLaserPoints(gesture: LaserGestureBatch): void {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return
    this.send({
      type: 'LASER_POINTS',
      roomId: this.roomCode,
      payload: gesture,
    })
  }

  sendRemoveHighlight(userId: string, strokeId: string): void {
    this.send({
      type: 'HIGHLIGHT_REMOVE',
      roomId: this.roomCode,
      payload: { userId, strokeId },
    })
  }

  sendClearAllHighlights(): void {
    this.send({
      type: 'HIGHLIGHT_CLEAR_ALL',
      roomId: this.roomCode,
      payload: {},
    })
  }

  /** Ask the educator for help. Sends no permissions and grants nothing. */
  sendRaiseHand(): void {
    this.send({
      type: 'RAISE_HAND',
      roomId: this.roomCode,
      payload: {},
    })
  }

  sendLowerHand(): void {
    this.send({
      type: 'LOWER_HAND',
      roomId: this.roomCode,
      payload: {},
    })
  }

  /** Educator-only on the server; a student sending this is rejected. */
  sendResolveHand(userId: string): void {
    this.send({
      type: 'RESOLVE_HAND',
      roomId: this.roomCode,
      payload: { userId },
    })
  }

  sendEquationCreated(equation: EquationObject): void {
    this.send({
      type: 'EQUATION_CREATED',
      roomId: this.roomCode,
      payload: { equation },
    })
  }

  sendObjectMoved(
    payload: { id: string } & Partial<Omit<EquationObject, 'id' | 'type'>>,
  ): void {
    this.send({
      type: 'OBJECT_MOVED',
      roomId: this.roomCode,
      payload,
    })
  }

  sendObjectDeleted(id: string): void {
    this.send({
      type: 'OBJECT_DELETED',
      roomId: this.roomCode,
      payload: { id },
    })
  }

  sendGraphCreated(
    graph: GraphSpec | Scene3DSpec,
    restore = false,
    operationId?: string,
    restoreDeletionId?: string,
  ): void {
    this.send({
      type: 'GRAPH_CREATED',
      roomId: this.roomCode,
      // `restore` marks a local undo of a delete: the room deleted this id and
      // the author is deliberately bringing it back, so the server lifts its
      // tombstone. A stale tab publishing its copy never sets this.
      payload: {
        graph,
        ...(restore ? { restore: true, restoreDeletionId } : {}),
        ...(operationId ? { operationId } : {}),
      },
    })
  }

  sendGraphUpdated(
    graph: GraphSpec | Scene3DSpec,
    baseRevision: number,
    operationId?: string,
  ): void {
    this.send({
      type: 'GRAPH_UPDATED',
      roomId: this.roomCode,
      payload: operationId ? { graph, baseRevision, operationId } : { graph, baseRevision },
    })
  }

  sendGraphDeleted(
    graphId: string,
    baseRevision: number,
    operationId?: string,
    baseGraphAnnotationRevision?: number,
  ): void {
    this.send({
      type: 'GRAPH_DELETED',
      roomId: this.roomCode,
      payload: {
        graphId,
        baseRevision,
        ...(baseGraphAnnotationRevision !== undefined ? { baseGraphAnnotationRevision } : {}),
        ...(operationId ? { operationId } : {}),
      },
    })
  }

  /** Owner-only: share this graph's viewport with the classroom. */
  /**
   * Share a 3D camera with the room.
   *
   * Not a graph mutation: the server relays it and stores nothing, so it carries no
   * base revision and cannot conflict with an edit. Only the host may send it.
   */
  sendCameraPush(graphId: string, camera: SceneCamera, remember = false, preview = false): void {
    this.send({
      type: 'GRAPH_CAMERA_PUSH',
      roomId: this.roomCode,
      payload: { graphId, camera, ...(remember ? { remember: true } : preview ? { preview: true } : {}) },
    })
  }

  sendAnnotationPreview(graphId:string,preview:import('../types/graph.ts').AnyAnnotationDraft|null):void {
    this.send({type:'GRAPH_ANNOTATION_PREVIEW',roomId:this.roomCode,payload:{graphId,preview:preview?{schemaVersion:1,...preview}:null}})
  }
  sendClassPresentation(payload: {hideParticipantCursors:boolean} | {expandedGraphId:string|null}):void {
    this.send({type:'CLASS_PRESENTATION',roomId:this.roomCode,payload})
  }
  sendGraphInspection(payload:ClassInspection):void {
    this.send({type:'GRAPH_INSPECTION',roomId:this.roomCode,payload})
  }

  sendPlacementPreview(payload: GraphPlacementPreview['payload']): void {
    this.send({ type: 'GRAPH_PLACEMENT_PREVIEW', roomId: this.roomCode, payload })
  }

  sendGraphViewPush(graphId: string, view: GraphView, phase?: 'preview' | 'settled'): void {
    this.send({
      type: 'GRAPH_VIEW_PUSH',
      roomId: this.roomCode,
      payload: { graphId, view, ...(phase === 'preview' ? { preview: true } : phase === 'settled' ? { receipt: true } : {}) },
    })
  }

  /**
   * Publish one durable mark.
   *
   * Only a draft is sent: `authorId`, `authorName` and `createdAt` are the
   * server's to write, and it overwrites whatever a client claims. The server
   * requires `can_write` here — a mark that outlives the session is board
   * content, not the ephemeral pointing `can_highlight` grants.
   */
  sendGraphAnnotationAdded(annotation: AnnotationDraft): void {
    this.send({
      type: 'GRAPH_ANNOTATION_ADDED',
      roomId: this.roomCode,
      payload: { annotation },
    })
  }

  sendScenePointer(payload: ScenePointer): void {
    this.send({ type: 'SCENE_POINTER', roomId: this.roomCode, payload })
  }

  sendAnnotationCommand(payload: AnnotationCommand): boolean {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return false
    this.send({ type: 'GRAPH_ANNOTATION_COMMAND', roomId: this.roomCode, payload })
    return true
  }

  /** Erase one mark. The server allows its author or the host. */
  sendGraphAnnotationRemoved(annotationId: string): void {
    this.send({
      type: 'GRAPH_ANNOTATION_REMOVED',
      roomId: this.roomCode,
      payload: { annotationId },
    })
  }

  requestSnapshot(operationId?: string): boolean {
    return this.send({
      type: 'BOARD_REQUEST',
      roomId: this.roomCode,
      payload: operationId ? { operationId } : {},
    })
  }

  /**
   * Share this participant's pointer position. The server derives identity from
   * the authenticated socket, so nothing here is trusted as a claim.
   */
  sendCursorMove(x: number, y: number, graphId?: string, erasing = false): void {
    this.send({
      type: 'CURSOR_MOVE',
      roomId: this.roomCode,
      payload: { x, y, ...(graphId ? {graphId} : {}), ...(erasing ? {erasing: true} : {}) },
    })
  }

  private send(data: Record<string, unknown>): boolean {
    if (this.ready && this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(data))
      return true
    }
    return false
  }

  private isCurrent(generation: number, ws?: WebSocket): boolean {
    if (this.intentionallyClosed || generation !== this.connectionGeneration) return false
    return ws === undefined || this.socket === ws
  }

  private clearReadyTimer(): void {
    if (this.readyTimer !== null) {
      window.clearTimeout(this.readyTimer)
      this.readyTimer = null
    }
  }

  private openSocket(isReconnect: boolean): void {
    void this.openSocketWithTicket(isReconnect)
  }

  /**
   * Fetch a fresh ticket, then open the socket. Reconnects go through here too,
   * so every attempt uses a new single-use ticket rather than replaying one.
   */
  private async openSocketWithTicket(isReconnect: boolean): Promise<void> {
    if (this.intentionallyClosed) return
    const generation = ++this.connectionGeneration
    this.ready = false
    this.ticketController?.abort()
    const ticketController = new AbortController()
    this.ticketController = ticketController
    if (this.socket) {
      const oldSocket = this.socket
      this.socket = null
      try {
        oldSocket.close(1000, 'Replaced by a newer connection attempt')
      } catch {
        // Already closed.
      }
    }
    this.handlers.onStatusChange?.(isReconnect ? 'reconnecting' : 'connecting')

    let ticket: string
    try {
      ticket = await requestWebSocketTicket(this.token, ticketController.signal)
    } catch (error) {
      if (!this.isCurrent(generation)) return
      // A signed-out or forbidden session cannot be fixed by retrying.
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        this.authRequired = true
        this.intentionallyClosed = true
        this.handlers.onAuthRequired?.()
        this.handlers.onStatusChange?.('disconnected')
        return
      }
      this.scheduleReconnect()
      return
    }

    if (!this.isCurrent(generation)) return

    const ws = new WebSocket(buildClassroomWebSocketUrl(this.roomCode))
    this.socket = ws

    ws.onopen = () => {
      if (!this.isCurrent(generation, ws)) return
      // Must be the first frame on the wire: the server waits for it before
      // doing anything else with this socket. onopen is not readiness; only
      // CONNECTION_READY after server authentication reports connected.
      ws.send(JSON.stringify({ type: AUTH_FRAME_TYPE, ticket }))
      this.clearReadyTimer()
      this.readyTimer = window.setTimeout(() => {
        if (!this.isCurrent(generation, ws) || this.ready) return
        this.dropDeadSocket(ws)
      }, AUTH_READY_TIMEOUT_MS)
    }

    ws.onmessage = (messageEvent) => {
      if (!this.isCurrent(generation, ws)) return
      try {
        const parsed = JSON.parse(String(messageEvent.data)) as ClassroomSocketEvent
        if (!parsed || typeof parsed.type !== 'string') return
        // The server sends BOARD_SNAPSHOT only after authenticating an admitted
        // socket, and WAITING_STATUS only after authenticating a waiting one.
        // Those first state frames — never onopen — prove acceptance.
        if (
          parsed.type === 'BOARD_SNAPSHOT' ||
          parsed.type === 'WAITING_STATUS' ||
          parsed.type === 'ADMISSION_DECISION'
        ) {
          if (parsed.roomId !== this.roomCode) return
          this.ready = true
          this.authRequired = false
          this.clearReadyTimer()
          this.reconnectAttempt = 0
          this.handlers.onStatusChange?.('connected')
          this.startHeartbeat(ws, generation)
        }
        if (!this.ready) return
        if (parsed.type === 'PONG') this.awaitingPongSince = null
        this.handlers.onEvent(parsed)
      } catch {
        // Ignore malformed non-JSON frames
      }
    }

    ws.onclose = (closeEvent) => {
      if (generation !== this.connectionGeneration || this.socket !== ws) return
      this.stopHeartbeat()
      this.clearReadyTimer()
      this.ready = false
      this.socket = null
      if (this.reconnectTimer !== null) {
        window.clearTimeout(this.reconnectTimer)
        this.reconnectTimer = null
      }
      // Do not retry normal close (1000) or policy/auth rejections (1008)
      if (
        this.intentionallyClosed ||
        closeEvent.code === 1008 ||
        closeEvent.code === 1000
      ) {
        if (closeEvent.code === 1008) {
          this.authRequired = true
          this.handlers.onAuthRequired?.()
        }
        this.handlers.onStatusChange?.('disconnected')
        return
      }
      this.scheduleReconnect()
    }

    ws.onerror = () => {
      // onclose handles cleanup & reconnect scheduling
    }
  }

  /**
   * Ask the server for a PONG every interval, and give up on the socket if the
   * answer stops coming. Without this a half-open connection looks connected
   * forever while nothing is actually being delivered.
   */
  private startHeartbeat(ws: WebSocket, generation: number): void {
    this.stopHeartbeat()
    this.awaitingPongSince = null
    this.heartbeatTimer = window.setInterval(() => {
      if (
        !this.isCurrent(generation, ws) ||
        !this.ready ||
        ws.readyState !== WebSocket.OPEN
      ) {
        return
      }

      if (isHeartbeatStale({ now: Date.now(), awaitingPongSince: this.awaitingPongSince })) {
        this.dropDeadSocket(ws)
        return
      }

      if (this.awaitingPongSince === null) this.awaitingPongSince = Date.now()
      ws.send(JSON.stringify({ type: 'PING', roomId: this.roomCode, payload: {} }))
    }, PING_INTERVAL_MS)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    this.awaitingPongSince = null
  }

  /**
   * Abandon a socket that stopped answering. `close()` on a half-open socket may
   * never fire `onclose`, so the reconnect is scheduled here and
   * `scheduleReconnect` is idempotent to absorb a late close event.
   */
  private dropDeadSocket(ws: WebSocket): void {
    if (this.socket !== ws) return
    this.stopHeartbeat()
    this.clearReadyTimer()
    this.connectionGeneration += 1
    this.ready = false
    this.socket = null
    try {
      ws.close(4001, 'Heartbeat timeout')
    } catch {
      // Closing an already-broken socket is not an error worth surfacing.
    }
    this.scheduleReconnect()
  }

  private bindRecoveryTriggers(): void {
    if (this.recoveryBound || typeof window === 'undefined') return
    if (typeof window.addEventListener !== 'function') return
    this.recoveryBound = true
    window.addEventListener('online', this.handleOnline)
    window.addEventListener('focus', this.handleFocus)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility)
    }
  }

  private unbindRecoveryTriggers(): void {
    if (!this.recoveryBound || typeof window === 'undefined') return
    this.recoveryBound = false
    window.removeEventListener?.('online', this.handleOnline)
    window.removeEventListener?.('focus', this.handleFocus)
    if (typeof document !== 'undefined') {
      document.removeEventListener?.('visibilitychange', this.handleVisibility)
    }
  }

  private clearRecoveryTimer(): void {
    if (this.recoveryTimer !== null) {
      window.clearTimeout(this.recoveryTimer)
      this.recoveryTimer = null
    }
  }

  /**
   * Debounced recovery for wake/unlock/network-return. It never stacks timers
   * and does not reset the normal backoff loop while one is already pending.
   */
  private queueRecovery(delayMs = 1200): void {
    if (this.intentionallyClosed || this.authRequired) return
    if (this.recoveryTimer !== null) return
    if (this.ready) {
      if (
        this.awaitingPongSince !== null &&
        this.socket &&
        isHeartbeatStale({ now: Date.now(), awaitingPongSince: this.awaitingPongSince })
      ) {
        this.dropDeadSocket(this.socket)
      }
      return
    }
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') return
    this.recoveryTimer = window.setTimeout(() => {
      this.recoveryTimer = null
      if (this.intentionallyClosed || this.authRequired || this.ready) return
      if (this.reconnectTimer !== null) return
      this.reconnectAttempt = 0
      this.openSocket(true)
    }, Math.max(0, delayMs))
  }

  private scheduleReconnect(): void {
    if (this.intentionallyClosed || this.authRequired) return
    // One pending attempt at a time: a close event arriving after a heartbeat
    // drop must not queue a second timer.
    if (this.reconnectTimer !== null) return

    if (!canRetryReconnect(this.reconnectAttempt)) {
      // Bounded: stop and say so rather than retrying forever in the background.
      this.handlers.onStatusChange?.('disconnected')
      return
    }

    const delayMs = nextReconnectDelay(this.reconnectAttempt)
    this.reconnectAttempt += 1
    this.handlers.onStatusChange?.('reconnecting')
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.openSocket(true)
    }, delayMs)
  }
}
