import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, SessionChangedError, apiRequest } from './api.ts'
import {
  clearStoredAuthToken,
  getSessionSnapshot,
  setStoredAuthToken,
  subscribeSession,
} from './session.ts'
import {
  AUTH_FRAME_TYPE,
  ClassroomWebSocketClient,
  buildClassroomWebSocketUrl,
  requestWebSocketTicket,
} from './websocket.ts'

/**
 * Minimal stand-in for the browser WebSocket. Records what the client sends so
 * the tests can assert the AUTH frame is the first thing on the wire.
 */
class FakeWebSocket {
  static readonly OPEN = 1
  static instances: FakeWebSocket[] = []

  url: string
  readyState = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code = 1000): void {
    this.readyState = 3
    this.onclose?.({ code })
  }

  /** Simulate the server accepting the connection. */
  open(): void {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }

  /** Simulate the server dropping the connection with a given close code. */
  drop(code: number): void {
    this.readyState = 3
    this.onclose?.({ code })
  }

  /** Simulate a server state frame after authentication. */
  receive(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

const JWT = 'header.payload.signature-that-must-never-leak'

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
  // The client uses window.setTimeout for reconnect backoff; alias window to the
  // global object so vi's fake timers apply.
  vi.stubGlobal('window', globalThis)
  fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ticket: 'ticket-1', expires_in: 60 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('buildClassroomWebSocketUrl', () => {
  it('never carries a credential', () => {
    const url = buildClassroomWebSocketUrl('MATH-401')
    expect(url).toContain('/ws/rooms/MATH-401')
    expect(url).not.toContain('token')
    expect(url).not.toContain(JWT)
    expect(url.startsWith('ws')).toBe(true)
  })

  it('encodes the room code', () => {
    expect(buildClassroomWebSocketUrl('MATH 401')).toContain('MATH%20401')
  })
})

describe('requestWebSocketTicket', () => {
  it('posts to the ticket endpoint with the bearer token', async () => {
    const ticket = await requestWebSocketTicket(JWT)

    expect(ticket).toBe('ticket-1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('/auth/ws-ticket')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe(`Bearer ${JWT}`)
  })

  it('surfaces a revoked session as a 401 ApiError', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'nope' }, 401))
    await expect(requestWebSocketTicket(JWT)).rejects.toMatchObject({ status: 401 })
  })

  it('rejects a malformed ticket response', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}))
    await expect(requestWebSocketTicket(JWT)).rejects.toThrow()
  })
})

describe('ClassroomWebSocketClient handshake', () => {
  it('sends AUTH as the first frame and keeps the JWT out of the URL', async () => {
    const onEvent = vi.fn()
    const client = new ClassroomWebSocketClient('MATH-401', JWT, { onEvent })

    client.connect()
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))

    const socket = FakeWebSocket.instances[0]
    expect(socket.url).not.toContain(JWT)
    expect(socket.url).not.toContain('token')

    socket.open()

    expect(socket.sent).toHaveLength(1)
    expect(JSON.parse(socket.sent[0])).toEqual({
      type: AUTH_FRAME_TYPE,
      ticket: 'ticket-1',
    })
  })

  it('requests a fresh ticket for each reconnect attempt', async () => {
    vi.useFakeTimers()
    const client = new ClassroomWebSocketClient('MATH-401', JWT, { onEvent: vi.fn() })

    client.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(FakeWebSocket.instances).toHaveLength(1)
    FakeWebSocket.instances[0].open()

    // Abnormal close (1006) triggers the backoff path.
    FakeWebSocket.instances[0].drop(1006)
    await vi.advanceTimersByTimeAsync(1500)

    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toContain('/auth/ws-ticket')
  })

  it('stops retrying when the session is no longer valid', async () => {
    vi.useFakeTimers()
    const onStatusChange = vi.fn()
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'revoked' }, 401))

    const client = new ClassroomWebSocketClient('MATH-401', JWT, {
      onEvent: vi.fn(),
      onStatusChange,
    })

    client.connect()
    await vi.advanceTimersByTimeAsync(0)

    expect(FakeWebSocket.instances).toHaveLength(0)
    expect(onStatusChange).toHaveBeenLastCalledWith('disconnected')
  })

  it('does not retry after an intentional disconnect', async () => {
    vi.useFakeTimers()
    const client = new ClassroomWebSocketClient('MATH-401', JWT, { onEvent: vi.fn() })

    client.connect()
    await vi.advanceTimersByTimeAsync(0)
    FakeWebSocket.instances[0].open()

    client.disconnect()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(FakeWebSocket.instances).toHaveLength(1)
  })
})

describe('authenticated connection readiness (B-13)', () => {
  it('does not report connected on onopen before the authenticated state frame', async () => {
    const statuses: string[] = []
    const onEvent = vi.fn()
    const client = new ClassroomWebSocketClient('MATH-401', JWT, {
      onEvent,
      onStatusChange: (status) => statuses.push(status),
    })

    client.connect()
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const socket = FakeWebSocket.instances[0]
    socket.open()

    expect(statuses.at(-1)).toBe('connecting')
    expect(client.sendAnnotationCommand({} as never)).toBe(false)
    socket.receive({
      type: 'BOARD_SNAPSHOT',
      roomId: 'MATH-401',
      senderId: 'server',
      payload: {},
    })
    expect(statuses.at(-1)).toBe('connected')
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'BOARD_SNAPSHOT' }))
    expect(client.sendAnnotationCommand({} as never)).toBe(true)
  })

  it('treats WAITING_STATUS as authenticated readiness for a waiting participant', async () => {
    const statuses: string[] = []
    const client = new ClassroomWebSocketClient('MATH-401', JWT, {
      onEvent: vi.fn(),
      onStatusChange: (status) => statuses.push(status),
    })
    client.connect()
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))
    const socket = FakeWebSocket.instances[0]
    socket.open()
    expect(statuses.at(-1)).toBe('connecting')
    socket.receive({
      type: 'WAITING_STATUS',
      roomId: 'MATH-401',
      senderId: 'server',
      payload: { status: 'WAITING' },
    })
    expect(statuses.at(-1)).toBe('connected')
  })

  it('ignores a delayed ticket and stale close events after disconnect or reconnect', async () => {
    vi.useFakeTimers()
    let resolveFirst: ((value: unknown) => void) | null = null
    fetchMock
      .mockImplementationOnce(
        () => new Promise((resolve) => { resolveFirst = resolve }),
      )
      .mockResolvedValue(jsonResponse({ ticket: 'ticket-2', expires_in: 60 }))
      .mockResolvedValue(jsonResponse({ ticket: 'ticket-3', expires_in: 60 }))
    const statuses: string[] = []
    const client = new ClassroomWebSocketClient('MATH-401', JWT, {
      onEvent: vi.fn(),
      onStatusChange: (status) => statuses.push(status),
    })

    client.connect()
    client.disconnect()
    resolveFirst?.(jsonResponse({ ticket: 'stale-ticket', expires_in: 60 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(FakeWebSocket.instances).toHaveLength(0)
    expect(statuses.at(-1)).toBe('disconnected')

    client.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(FakeWebSocket.instances).toHaveLength(1)
    const first = FakeWebSocket.instances[0]
    first.open()
    first.receive({
      type: 'BOARD_SNAPSHOT',
      roomId: 'MATH-401',
      senderId: 'server',
      payload: {},
    })
    first.drop(1006)
    await vi.advanceTimersByTimeAsync(1500)
    expect(FakeWebSocket.instances).toHaveLength(2)
    const second = FakeWebSocket.instances[1]
    second.open()

    // Late callbacks from the first socket must not overwrite the new attempt.
    first.onclose?.({ code: 1006 })
    first.onmessage?.({ data: JSON.stringify({ type: 'PONG', roomId: 'MATH-401', senderId: 'server', payload: {} }) })
    second.receive({
      type: 'BOARD_SNAPSHOT',
      roomId: 'MATH-401',
      senderId: 'server',
      payload: {},
    })
    expect(statuses.at(-1)).toBe('connected')
    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('stops after an authentication rejection and does not retry a 1008 close', async () => {
    vi.useFakeTimers()
    const statuses: string[] = []
    const client = new ClassroomWebSocketClient('MATH-401', JWT, {
      onEvent: vi.fn(),
      onStatusChange: (status) => statuses.push(status),
    })
    client.connect()
    await vi.advanceTimersByTimeAsync(0)
    const socket = FakeWebSocket.instances[0]
    socket.open()
    socket.drop(1008)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(statuses.at(-1)).toBe('disconnected')
    expect(FakeWebSocket.instances).toHaveLength(1)
  })
})

class FakeStorageWindow {
  readonly store = new Map<string, string>()
  readonly listeners = new Map<string, Set<(event: { key: string | null }) => void>>()
  readonly localStorage = {
    getItem: (key: string) => this.store.get(key) ?? null,
    setItem: (key: string, value: string) => { this.store.set(key, value) },
    removeItem: (key: string) => { this.store.delete(key) },
  }

  addEventListener(type: string, listener: (event: { key: string | null }) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)?.add(listener)
  }

  removeEventListener(type: string, listener: (event: { key: string | null }) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  emitStorage(key: string | null): void {
    for (const listener of this.listeners.get('storage') ?? []) listener({ key })
  }
}

describe('shared session identity', () => {
  const fakeWindow = new FakeStorageWindow()
  beforeEach(() => {
    vi.stubGlobal('window', fakeWindow)
    vi.stubGlobal('BroadcastChannel', undefined)
  })

  it('replaces identity across tabs and rejects an in-flight response from the old account', async () => {
    let resolveFetch: ((value: unknown) => void) | null = null
    fetchMock.mockImplementationOnce(
      () => new Promise((resolve) => { resolveFetch = resolve }),
    )
    setStoredAuthToken('token-a')
    const before = getSessionSnapshot()
    const seen: number[] = []
    const unsubscribe = subscribeSession((snapshot) => seen.push(snapshot.generation))
    const pending = apiRequest('/auth/me')
    await Promise.resolve()

    setStoredAuthToken('token-b')
    const after = getSessionSnapshot()
    expect(after.token).toBe('token-b')
    expect(after.generation).toBeGreaterThan(before.generation)
    expect(seen).toContain(after.generation)
    resolveFetch?.(jsonResponse({ id: 'old-account' }))
    await expect(pending).rejects.toBeInstanceOf(SessionChangedError)

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'new-account' }))
    await apiRequest('/auth/me')
    const headers = fetchMock.mock.calls.at(-1)?.[1]?.headers as Headers
    expect(headers.get('Authorization')).toBe('Bearer token-b')
    unsubscribe()
  })

  it('adopts a storage event from another tab and aborts the old session signal', async () => {
    setStoredAuthToken('token-a')
    const oldSignal = getSessionSnapshot()
    const abortSignal = (await import('./session.ts')).getSessionAbortSignal(oldSignal.generation)
    fakeWindow.localStorage.setItem('math-classroom-auth-token-v1', 'token-remote')
    fakeWindow.emitStorage('math-classroom-auth-token-v1')

    const next = getSessionSnapshot()
    expect(next.token).toBe('token-remote')
    expect(next.generation).toBeGreaterThan(oldSignal.generation)
    expect(abortSignal.aborted).toBe(true)
  })

  it('clears the session on an authenticated 401 but not on a 403', async () => {
    setStoredAuthToken('token-401')
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'expired' }, 401))
    await expect(apiRequest('/rooms')).rejects.toBeInstanceOf(ApiError)
    expect(getSessionSnapshot().token).toBeNull()

    setStoredAuthToken('token-403')
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'forbidden' }, 403))
    await expect(apiRequest('/rooms/join')).rejects.toMatchObject({ status: 403 })
    expect(getSessionSnapshot().token).toBe('token-403')
    clearStoredAuthToken()
  })

  it('does not erase a newer authentication when an older request fails after replacement', async () => {
    let resolveFetch: ((value: unknown) => void) | null = null
    fetchMock.mockImplementationOnce(
      () => new Promise((resolve) => { resolveFetch = resolve }),
    )
    setStoredAuthToken('token-old')
    const pending = apiRequest('/auth/me')
    await Promise.resolve()
    setStoredAuthToken('token-new')
    resolveFetch?.(jsonResponse({ detail: 'expired' }, 401))
    await expect(pending).rejects.toBeInstanceOf(SessionChangedError)
    expect(getSessionSnapshot().token).toBe('token-new')
    clearStoredAuthToken()
  })
})

describe('media removal (Milestone 3)', () => {
  const REMOVED_EVENT_TYPES = [
    'AUDIO_STATE',
    'HOST_MUTE_USER',
    'HOST_MUTE_ALL',
    'HOST_MUTED',
    'RTC_OFFER',
    'RTC_ANSWER',
    'RTC_ICE_CANDIDATE',
  ]

  it('exposes no audio/WebRTC senders on the client', () => {
    const client = new ClassroomWebSocketClient('MATH-401', JWT, { onEvent: vi.fn() })
    const surface = client as unknown as Record<string, unknown>

    for (const name of [
      'sendAudioState',
      'sendHostMuteUser',
      'sendHostMuteAll',
      'sendRtcSignal',
    ]) {
      expect(surface[name]).toBeUndefined()
    }
  })

  it('still sends every whiteboard frame and no media frame', async () => {
    const client = new ClassroomWebSocketClient('MATH-401', JWT, { onEvent: vi.fn() })
    client.connect()
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1))

    const socket = FakeWebSocket.instances[0]
    socket.open()
    socket.receive({
      type: 'BOARD_SNAPSHOT',
      roomId: 'MATH-401',
      senderId: 'server',
      payload: {},
    })
    socket.sent = [] // drop the AUTH frame

    client.sendBoardUpdate([{ id: 'el-1' }])
    client.sendHighlightUpdate([
      { id: 'stroke-1', color: '#2563eb', width: 2, points: [{ x: 0, y: 0 }] },
    ])
    client.sendClearAllHighlights()
    client.requestSnapshot()
    client.sendEquationCreated({
      id: 'eq-1',
      type: 'equation',
      latex: 'x^2',
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
    })
    client.sendObjectMoved({ id: 'eq-1', x: 12 })
    client.sendObjectDeleted('eq-1')

    const types = socket.sent.map((frame) => JSON.parse(frame).type)

    expect(types).toEqual([
      'BOARD_UPDATE',
      'HIGHLIGHT_UPDATE',
      'HIGHLIGHT_CLEAR_ALL',
      'BOARD_REQUEST',
      'EQUATION_CREATED',
      'OBJECT_MOVED',
      'OBJECT_DELETED',
    ])
    for (const type of types) {
      expect(REMOVED_EVENT_TYPES).not.toContain(type)
    }
  })
})
