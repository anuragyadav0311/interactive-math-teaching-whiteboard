import type { EquationObject, Graph3DObject } from '../types/board.ts'
import { apiRequest } from './api.ts'

export interface SaveLessonRequest {
  room_id: string
  title: string
  board_state: unknown[]
  equations: EquationObject[]
  graphs: Graph3DObject[]
  notes: string
}

export interface LessonRecord {
  id: string
  room_id: string
  room_code: string
  title: string
  created_by: string
  board_state: unknown[]
  equations: EquationObject[]
  graphs: Graph3DObject[]
  notes: string
  created_at: string
}

export interface LessonSummary {
  id: string
  room_id: string
  title: string
  created_by: string
  equation_count: number
  graph_count: number
  element_count: number
  notes: string
  created_at: string
}

export async function saveLesson(payload: SaveLessonRequest): Promise<LessonRecord> {
  return apiRequest<LessonRecord>('/lessons', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function listRoomLessons(roomCode: string): Promise<LessonSummary[]> {
  return apiRequest<LessonSummary[]>(
    `/rooms/${encodeURIComponent(roomCode)}/lessons`,
  )
}

export async function getLesson(lessonId: string): Promise<LessonRecord> {
  return apiRequest<LessonRecord>(`/lessons/${encodeURIComponent(lessonId)}`)
}

export async function loadLessonIntoRoom(lessonId: string): Promise<LessonRecord> {
  return apiRequest<LessonRecord>(
    `/lessons/${encodeURIComponent(lessonId)}/load`,
    { method: 'POST' },
  )
}
