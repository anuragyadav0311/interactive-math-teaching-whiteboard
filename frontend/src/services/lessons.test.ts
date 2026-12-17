import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiRequest } from './api.ts'
import {
  LessonConflictError,
  fetchMyLessons,
  fetchRoomLesson,
  isLessonConflict,
  saveRoomLesson,
} from './lessons.ts'

interface CapturedRequest {
  url: string
  init: RequestInit | undefined
}

function mockFetch(status: number, body: unknown): CapturedRequest[] {
  const captured: CapturedRequest[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      captured.push({ url, init })
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
  return captured
}

const backendLesson = {
  id: 'lesson-1',
  room_id: 'room-1',
  room_code: 'ABC123',
  title: 'Quadratics',
  schema_version: 3,
  revision: 4,
  archived: false,
  elements: [{ id: 'rect-1', type: 'rectangle' }],
  equations: [
    { id: 'eq-1', type: 'equation', latex: 'x^2', x: 0, y: 0, scale: 1, rotation: 0 },
  ],
  graphs: [],
  graph_annotations: [],
  notes: '',
  created_at: '2026-12-01T09:00:00Z',
  updated_at: '2026-12-03T10:00:00Z',
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('fetchMyLessons', () => {
  it('maps the server shape to the client shape', async () => {
    mockFetch(200, [
      {
        id: 'lesson-1',
        room_id: 'room-1',
        room_code: 'ABC123',
        title: 'Quadratics',
        revision: 4,
        archived: false,
        element_count: 12,
        updated_at: '2026-12-03T10:00:00Z',
      },
    ])

    const lessons = await fetchMyLessons()
    expect(lessons).toHaveLength(1)
    expect(lessons[0]).toEqual({
      id: 'lesson-1',
      roomId: 'room-1',
      roomCode: 'ABC123',
      title: 'Quadratics',
      revision: 4,
      archived: false,
      elementCount: 12,
      updatedAt: '2026-12-03T10:00:00Z',
    })
  })

  it('asks for archived lessons only when requested', async () => {
    const captured = mockFetch(200, [])
    await fetchMyLessons(true)
    expect(captured[0].url).toContain('/lessons?include_archived=true')
  })
})

describe('fetchRoomLesson', () => {
  it('treats 404 as "nothing saved yet" rather than a failure', async () => {
    mockFetch(404, { detail: 'This classroom has no saved lesson yet.' })
    await expect(fetchRoomLesson('ABC123')).resolves.toBeNull()
  })

  it('returns the canonical stored scene', async () => {
    mockFetch(200, backendLesson)
    const lesson = await fetchRoomLesson('ABC123')
    expect(lesson?.revision).toBe(4)
    expect(lesson?.schemaVersion).toBe(3)
    expect(lesson?.elements).toEqual([{ id: 'rect-1', type: 'rectangle' }])
    expect(lesson?.equations[0].id).toBe('eq-1')
  })

  it('surfaces real errors instead of pretending there is no lesson', async () => {
    mockFetch(500, { detail: 'Database is down.' })
    await expect(fetchRoomLesson('ABC123')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('saveRoomLesson', () => {
  it('sends the whole scene with the base revision in the server field names', async () => {
    const captured = mockFetch(200, { ...backendLesson, revision: 5 })

    const saved = await saveRoomLesson('ABC123', {
      elements: [{ id: 'rect-1', type: 'rectangle' }],
      equations: [],
      graphs: [],
      graphAnnotations: [],
      notes: '',
      baseRevision: 4,
    })

    expect(captured[0].url).toContain('/rooms/ABC123/lesson')
    expect(captured[0].init?.method).toBe('PUT')
    const body = JSON.parse(String(captured[0].init?.body)) as Record<string, unknown>
    expect(body.base_revision).toBe(4)
    // Version 3 is what declares "this client sends graphs and their marks"; the
    // collection and the version must move together, or a save would replace the
    // stored collection with nothing.
    expect(body.schema_version).toBe(3)
    expect(body.graphs).toEqual([])
    expect(body.graph_annotations).toEqual([])
    expect(body.elements).toEqual([{ id: 'rect-1', type: 'rectangle' }])
    expect(body.equations).toEqual([])
    expect(body.notes).toBe('')
    // Nothing transient is ever serialised.
    expect(Object.keys(body).sort()).toEqual(
      [
        'base_revision',
        'elements',
        'equations',
        'graph_annotations',
        'graphs',
        'notes',
        'schema_version',
      ].sort(),
    )
    expect(saved.revision).toBe(5)
  })

  it('turns a stale revision into a conflict the UI can act on', async () => {
    mockFetch(409, {
      detail: {
        code: 'STALE_LESSON',
        message: 'This lesson was saved by someone else. Reload before saving.',
        current_revision: 7,
      },
    })

    const error = await saveRoomLesson('ABC123', {
      elements: [],
      equations: [],
      graphs: [],
      graphAnnotations: [],
      notes: '',
      baseRevision: 4,
    }).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(LessonConflictError)
    expect(isLessonConflict(error)).toBe(true)
    const conflict = error as LessonConflictError
    expect(conflict.currentRevision).toBe(7)
    expect(conflict.status).toBe(409)
    expect(conflict.message).toContain('saved by someone else')
  })

  it('does not treat an unrelated 409 as a lesson conflict', async () => {
    mockFetch(409, { detail: { code: 'OTHER', message: 'Nope.' } })
    const error = await saveRoomLesson('ABC123', {
      elements: [],
      equations: [],
      graphs: [],
      graphAnnotations: [],
      notes: '',
      baseRevision: 0,
    }).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(ApiError)
    expect(isLessonConflict(error)).toBe(false)
  })

  it('reports a rejected payload as a plain API error', async () => {
    mockFetch(422, { detail: 'Unsupported lesson schema_version 9.' })
    const error = await saveRoomLesson('ABC123', {
      elements: [],
      equations: [],
      graphs: [],
      graphAnnotations: [],
      notes: '',
      baseRevision: 0,
    }).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(422)
    expect((error as ApiError).message).toContain('schema_version')
  })

  // The two guards below are the reason the payload fields are required rather
  // than optional. A save at this version *replaces* both collections, so a
  // payload that forgot one would delete a teacher's work. TypeScript catches the
  // omission at the call site; these make the invariant hold at runtime too, and
  // prove the request is never sent.
  it('refuses to send a payload that forgot its graphs', async () => {
    const captured = mockFetch(200, backendLesson)
    const error = await saveRoomLesson('ABC123', {
      elements: [],
      equations: [],
      graphAnnotations: [],
      notes: '',
      baseRevision: 0,
    } as unknown as Parameters<typeof saveRoomLesson>[1]).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('graphs')
    expect(captured).toHaveLength(0)
  })

  it('refuses to send a payload that forgot its graph annotations', async () => {
    const captured = mockFetch(200, backendLesson)
    const error = await saveRoomLesson('ABC123', {
      elements: [],
      equations: [],
      graphs: [],
      notes: '',
      baseRevision: 0,
    } as unknown as Parameters<typeof saveRoomLesson>[1]).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('graph annotations')
    expect(captured).toHaveLength(0)
  })
})

describe('apiRequest response reliability (C-11)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reports a 200 HTML app-shell as a server configuration error, not data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    )
    await expect(apiRequest('/lessons')).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('web page instead of an API response'),
    })
  })

  it('rejects a malformed non-JSON success body instead of returning a partial value', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('<not json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    )
    await expect(apiRequest('/lessons')).rejects.toMatchObject({ status: 502 })
  })

  it('preserves 401, 403, 409, 429 and 5xx statuses on ApiError', async () => {
    for (const status of [401, 403, 409, 429, 500, 503]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(JSON.stringify({ detail: `status ${status}` }), {
            status,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      )
      const error = await apiRequest('/lessons').catch((cause: unknown) => cause)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).status).toBe(status)
      expect((error as ApiError).message).toBe(`status ${status}`)
    }
  })

  it('aborts a stalled request at its deadline', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        })
      }),
    )
    const pending = apiRequest('/lessons', { timeoutMs: 40 })
    const outcome = pending.catch((cause: unknown) => cause)
    await vi.advanceTimersByTimeAsync(50)
    const error = await outcome
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(408)
  })
})
