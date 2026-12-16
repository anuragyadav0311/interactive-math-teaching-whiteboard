import type {
  LessonRecord,
  LessonSavePayload,
  LessonSummary,
} from '../types/lesson.ts'
import type { EquationObject } from '../types/board.ts'
import type { AnyGraphSpec, AnyGraphAnnotation } from '../types/graph.ts'
import { ApiError, apiRequest } from './api.ts'

/**
 * Client for the durable-lesson endpoints in `docs/lessons.md`.
 *
 * The server contract is the source of truth; nothing here re-implements its
 * validation, revision check, or access policy. In particular a 409 is never
 * retried automatically — the caller must decide between reloading and
 * overwriting, and the server would reject a blind retry anyway.
 */

interface BackendLessonSummary {
  id: string
  room_id: string
  room_code: string
  title: string
  revision: number
  archived: boolean
  element_count: number
  updated_at: string | null
}

interface BackendLesson {
  id: string
  room_id: string
  room_code: string
  title: string
  schema_version: number
  revision: number
  archived: boolean
  elements: unknown[]
  equations: EquationObject[]
  graphs: AnyGraphSpec[]
  graph_annotations: AnyGraphAnnotation[]
  notes: string
  missing_file_ids?: string[]
  created_at: string
  updated_at: string | null
}

/** A save rejected because the stored copy moved on (`STALE_LESSON`). */
export class LessonConflictError extends ApiError {
  currentRevision: number

  constructor(message: string, currentRevision: number) {
    super(409, message)
    this.name = 'LessonConflictError'
    this.currentRevision = currentRevision
  }
}

function mapSummary(lesson: BackendLessonSummary): LessonSummary {
  return {
    id: lesson.id,
    roomId: lesson.room_id,
    roomCode: lesson.room_code,
    title: lesson.title,
    revision: lesson.revision,
    archived: lesson.archived,
    elementCount: lesson.element_count,
    updatedAt: lesson.updated_at,
  }
}

function mapLesson(lesson: BackendLesson): LessonRecord {
  return {
    id: lesson.id,
    roomId: lesson.room_id,
    roomCode: lesson.room_code,
    title: lesson.title,
    schemaVersion: lesson.schema_version,
    revision: lesson.revision,
    archived: lesson.archived,
    elements: Array.isArray(lesson.elements) ? lesson.elements : [],
    equations: Array.isArray(lesson.equations) ? lesson.equations : [],
    graphs: Array.isArray(lesson.graphs) ? lesson.graphs : [],
    graphAnnotations: Array.isArray(lesson.graph_annotations)
      ? lesson.graph_annotations
      : [],
    notes: typeof lesson.notes === 'string' ? lesson.notes : '',
    missingFileIds: Array.isArray(lesson.missing_file_ids)
      ? lesson.missing_file_ids.filter((id): id is string => typeof id === 'string')
      : [],
    createdAt: lesson.created_at,
    updatedAt: lesson.updated_at,
  }
}

function conflictFrom(error: ApiError): LessonConflictError | null {
  if (error.status !== 409) return null
  const detail = error.detail as
    | { code?: unknown; message?: unknown; current_revision?: unknown }
    | null
  if (!detail || detail.code !== 'STALE_LESSON') return null
  const currentRevision =
    typeof detail.current_revision === 'number' ? detail.current_revision : -1
  const message =
    typeof detail.message === 'string' && detail.message
      ? detail.message
      : error.message
  return new LessonConflictError(message, currentRevision)
}

export function isLessonConflict(error: unknown): error is LessonConflictError {
  return error instanceof LessonConflictError
}

/** 404 means "nothing saved yet", which is a normal state, not a failure. */
export function isLessonMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

export async function fetchMyLessons(
  includeArchived = false,
): Promise<LessonSummary[]> {
  const query = includeArchived ? '?include_archived=true' : ''
  const data = await apiRequest<BackendLessonSummary[]>(`/lessons${query}`)
  return data.map(mapSummary)
}

/**
 * Copy a lesson into a new classroom owned by the caller.
 *
 * A lesson *is* a room here, so the server creates a new room and a new lesson
 * with its own revision; the original is untouched. The response carries the new
 * room code, which is how the teacher opens the copy.
 */
export async function duplicateRoomLesson(
  roomId: string,
): Promise<{ roomCode: string; lesson: LessonRecord }> {
  const data = await apiRequest<{ room_code: string; lesson: BackendLesson }>(
    `/rooms/${encodeURIComponent(roomId)}/lesson/duplicate`,
    { method: 'POST' },
  )
  return { roomCode: data.room_code, lesson: mapLesson(data.lesson) }
}

export async function fetchRoomLesson(roomId: string): Promise<LessonRecord | null> {
  try {
    const data = await apiRequest<BackendLesson>(
      `/rooms/${encodeURIComponent(roomId)}/lesson`,
    )
    return mapLesson(data)
  } catch (error) {
    if (isLessonMissing(error)) return null
    throw error
  }
}

export interface SaveLessonOptions {
  /**
   * Best-effort delivery during page unload. Only used for small payloads:
   * `keepalive` requests are capped (~64 KB) by browsers, and a large board
   * would throw instead of saving.
   */
  keepalive?: boolean
}

export async function saveRoomLesson(
  roomId: string,
  payload: LessonSavePayload,
  options: SaveLessonOptions = {},
): Promise<LessonRecord> {
  // A versioned save replaces the stored collection, so a payload that forgot one
  // would delete a teacher's work. TypeScript already requires the fields; this
  // makes the invariant hold at runtime too, and fails loudly instead of silently
  // sending an empty list.
  if (!Array.isArray(payload.graphs)) {
    throw new Error('Lesson payload is missing its graphs list; refusing to save.')
  }
  if (!Array.isArray(payload.graphAnnotations)) {
    throw new Error(
      'Lesson payload is missing its graph annotations list; refusing to save.',
    )
  }

  const body = {
    elements: payload.elements,
    equations: payload.equations,
    // Version 2 is what says "this client understands graphs" and version 3 adds
    // annotations. Each is sent only because its collection is sent with it: a
    // save at that version replaces the stored collection, so the two must always
    // travel together. See docs/graphs.md §7.
    graphs: payload.graphs,
    graph_annotations: payload.graphAnnotations,
    notes: payload.notes,
    schema_version: 3,
    base_revision: payload.baseRevision,
  }

  try {
    const data = await apiRequest<BackendLesson>(
      `/rooms/${encodeURIComponent(roomId)}/lesson`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
        keepalive: options.keepalive,
      },
    )
    return mapLesson(data)
  } catch (error) {
    if (error instanceof ApiError) {
      const conflict = conflictFrom(error)
      if (conflict) throw conflict
    }
    throw error
  }
}
