import type {
  EquationObject,
  Graph3DObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../types/board.ts'
import { API_BASE_URL } from './api.ts'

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
    audioStates?: Record<string, boolean>
    equations?: EquationObject[]
    graphs?: Graph3DObject[]
    version: number
    onlineUserIds: string[]
  }
}

export interface BoardUpdateEvent {
  type: 'BOARD_UPDATE'
  roomId: string
  senderId: string
  payload: {
    elements: unknown[]
    version?: number
  }
}

export interface UserPresenceEvent {
  type: 'USER_PRESENCE'
  roomId: string
  senderId: string
  payload: {
    onlineUserIds: string[]
    refreshMembers?: boolean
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

export interface HighlightClearAllEvent {
  type: 'HIGHLIGHT_CLEAR_ALL'
  roomId: string
  senderId: string
  payload: Record<string, never>
}

export interface MeetingEndedEvent {
  type: 'MEETING_ENDED'
  roomId: string
  senderId: string
  payload: {
    endedBy: string
  }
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

export interface AudioStateEvent {
  type: 'AUDIO_STATE'
  roomId: string
  senderId: string
  payload: {
    userId: string
    micEnabled: boolean
  }
}

export interface HostMutedEvent {
  type: 'HOST_MUTED'
  roomId: string
  senderId: string
  payload: {
    mutedBy: string
  }
}

export interface RtcOfferAnswerEvent {
  type: 'RTC_OFFER' | 'RTC_ANSWER'
  roomId: string
  senderId: string
  payload: {
    targetUserId: string
    sdp: RTCSessionDescriptionInit
  }
}

export interface RtcIceCandidateEvent {
  type: 'RTC_ICE_CANDIDATE'
  roomId: string
  senderId: string
  payload: {
    targetUserId: string
    candidate: RTCIceCandidateInit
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

export interface Graph3DCreatedEvent {
  type: 'GRAPH_3D_CREATED'
  roomId: string
  senderId: string
  payload: {
    graph: Graph3DObject
  }
}

export interface GraphTransformEvent {
  type: 'GRAPH_TRANSFORM'
  roomId: string
  senderId: string
  payload: { graphId: string } & Partial<Omit<Graph3DObject, 'id'>>
}

export interface Graph3DDeletedEvent {
  type: 'GRAPH_3D_DELETED'
  roomId: string
  senderId: string
  payload: {
    graphId: string
  }
}

export interface SocketErrorEvent {
  type: 'ERROR'
  roomId: string
  senderId: string
  payload: {
    code: string
    message: string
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
  | UserPresenceEvent
  | JoinLeaveRoomEvent
  | PermissionChangedEvent
  | HighlightUpdateEvent
  | HighlightClearAllEvent
  | MeetingEndedEvent
  | WaitingStatusEvent
  | AdmissionDecisionEvent
  | MemberRemovedEvent
  | AudioStateEvent
  | HostMutedEvent
  | RtcOfferAnswerEvent
  | RtcIceCandidateEvent
  | EquationCreatedEvent
  | ObjectMovedEvent
  | ObjectDeletedEvent
  | Graph3DCreatedEvent
  | GraphTransformEvent
  | Graph3DDeletedEvent
  | SocketErrorEvent
  | PongEvent

export interface ClassroomSocketHandlers {
  onStatusChange?: (status: SocketConnectionStatus) => void
  onEvent: (event: ClassroomSocketEvent) => void
}

export function buildClassroomWebSocketUrl(roomCode: string, token: string): string {
  const httpBase =
    API_BASE_URL ||
    (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8000')
  const base = httpBase.replace(/^http/i, 'ws')
  return `${base}/ws/rooms/${encodeURIComponent(roomCode)}?token=${encodeURIComponent(token)}`
}

export class ClassroomWebSocketClient {
  private readonly roomCode: string
  private readonly token: string
  private readonly handlers: ClassroomSocketHandlers
  private socket: WebSocket | null = null
  private intentionallyClosed = false
  private reconnectAttempt = 0
  private reconnectTimer: number | null = null

  constructor(roomCode: string, token: string, handlers: ClassroomSocketHandlers) {
    this.roomCode = roomCode
    this.token = token
    this.handlers = handlers
  }

  connect(): void {
    this.intentionallyClosed = false
    this.openSocket(false)
  }

  disconnect(): void {
    this.intentionallyClosed = true
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.socket) {
      this.socket.close(1000, 'Client left classroom')
      this.socket = null
    }
    this.handlers.onStatusChange?.('disconnected')
  }

  sendBoardUpdate(elements: unknown[]): void {
    this.send({
      type: 'BOARD_UPDATE',
      roomId: this.roomCode,
      payload: { elements },
    })
  }

  sendHighlightUpdate(strokes: HighlightStroke[]): void {
    this.send({
      type: 'HIGHLIGHT_UPDATE',
      roomId: this.roomCode,
      payload: { strokes },
    })
  }

  sendClearAllHighlights(): void {
    this.send({
      type: 'HIGHLIGHT_CLEAR_ALL',
      roomId: this.roomCode,
      payload: {},
    })
  }

  sendAudioState(micEnabled: boolean): void {
    this.send({
      type: 'AUDIO_STATE',
      roomId: this.roomCode,
      payload: { micEnabled },
    })
  }

  sendHostMuteUser(targetUserId: string): void {
    this.send({
      type: 'HOST_MUTE_USER',
      roomId: this.roomCode,
      payload: { targetUserId },
    })
  }

  sendHostMuteAll(): void {
    this.send({
      type: 'HOST_MUTE_ALL',
      roomId: this.roomCode,
      payload: {},
    })
  }

  sendRtcSignal(
    type: 'RTC_OFFER' | 'RTC_ANSWER' | 'RTC_ICE_CANDIDATE',
    payload: Record<string, unknown>,
  ): void {
    this.send({
      type,
      roomId: this.roomCode,
      payload,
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

  sendGraph3DCreated(graph: Graph3DObject): void {
    this.send({
      type: 'GRAPH_3D_CREATED',
      roomId: this.roomCode,
      payload: { graph },
    })
  }

  sendGraphTransform(
    payload: { graphId: string } & Partial<Omit<Graph3DObject, 'id'>>,
  ): void {
    this.send({
      type: 'GRAPH_TRANSFORM',
      roomId: this.roomCode,
      payload,
    })
  }

  sendGraph3DDeleted(graphId: string): void {
    this.send({
      type: 'GRAPH_3D_DELETED',
      roomId: this.roomCode,
      payload: { graphId },
    })
  }

  requestSnapshot(): void {
    this.send({
      type: 'BOARD_REQUEST',
      roomId: this.roomCode,
      payload: {},
    })
  }

  private send(data: Record<string, unknown>): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(data))
    }
  }

  private openSocket(isReconnect: boolean): void {
    if (this.intentionallyClosed) return
    this.handlers.onStatusChange?.(isReconnect ? 'reconnecting' : 'connecting')

    const url = buildClassroomWebSocketUrl(this.roomCode, this.token)
    const ws = new WebSocket(url)
    this.socket = ws

    ws.onopen = () => {
      this.reconnectAttempt = 0
      this.handlers.onStatusChange?.('connected')
    }

    ws.onmessage = (messageEvent) => {
      try {
        const parsed = JSON.parse(String(messageEvent.data)) as ClassroomSocketEvent
        if (parsed && typeof parsed.type === 'string') {
          this.handlers.onEvent(parsed)
        }
      } catch {
        // Ignore malformed non-JSON frames
      }
    }

    ws.onclose = (closeEvent) => {
      if (this.socket === ws) {
        this.socket = null
      }
      // Do not retry normal close (1000) or policy/auth rejections (1008)
      if (
        this.intentionallyClosed ||
        closeEvent.code === 1008 ||
        closeEvent.code === 1000
      ) {
        this.handlers.onStatusChange?.('disconnected')
        return
      }
      this.scheduleReconnect()
    }

    ws.onerror = () => {
      // onclose handles cleanup & reconnect scheduling
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionallyClosed) return
    const delayMs = Math.min(1000 * 2 ** this.reconnectAttempt, 8000)
    this.reconnectAttempt += 1
    this.handlers.onStatusChange?.('reconnecting')
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.openSocket(true)
    }, delayMs)
  }
}
