import type {
  EquationObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../types/board.ts'
import { API_BASE_URL, ApiError } from './api.ts'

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
    audioStates?: Record<string, boolean>
    equations?: EquationObject[]
    version: number
    onlineUserIds: string[]
    /** Snapshot authority metadata (Batch 2.6). */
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
  | SocketErrorEvent
  | PongEvent

export interface ClassroomSocketHandlers {
  onStatusChange?: (status: SocketConnectionStatus) => void
  onEvent: (event: ClassroomSocketEvent) => void
}

/**
 * The classroom socket URL carries no credential. Authentication happens in the
 * first frame, so a JWT never appears in the request line or in access logs.
 */
export function buildClassroomWebSocketUrl(roomCode: string): string {
  const base = API_BASE_URL.replace(/^http/i, 'ws')
  return `${base}/ws/rooms/${encodeURIComponent(roomCode)}`
}

/**
 * Exchange the bearer token for a short-lived, single-use socket ticket.
 * Throws `ApiError` when the session is no longer valid.
 */
export async function requestWebSocketTicket(token: string): Promise<string> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/auth/ws-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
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
    void this.openSocketWithTicket(isReconnect)
  }

  /**
   * Fetch a fresh ticket, then open the socket. Reconnects go through here too,
   * so every attempt uses a new single-use ticket rather than replaying one.
   */
  private async openSocketWithTicket(isReconnect: boolean): Promise<void> {
    if (this.intentionallyClosed) return
    this.handlers.onStatusChange?.(isReconnect ? 'reconnecting' : 'connecting')

    let ticket: string
    try {
      ticket = await requestWebSocketTicket(this.token)
    } catch (error) {
      if (this.intentionallyClosed) return
      // A signed-out or forbidden session cannot be fixed by retrying.
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        this.intentionallyClosed = true
        this.handlers.onStatusChange?.('disconnected')
        return
      }
      this.scheduleReconnect()
      return
    }

    if (this.intentionallyClosed) return

    const ws = new WebSocket(buildClassroomWebSocketUrl(this.roomCode))
    this.socket = ws

    ws.onopen = () => {
      this.reconnectAttempt = 0
      // Must be the first frame on the wire: the server waits for it before
      // doing anything else with this socket.
      ws.send(JSON.stringify({ type: AUTH_FRAME_TYPE, ticket }))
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
