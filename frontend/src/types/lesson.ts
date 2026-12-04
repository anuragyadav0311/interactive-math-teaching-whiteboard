import type { EquationObject } from './board.ts'
import type { AnyGraphSpec } from './graph.ts'

/**
 * Durable lesson types.
 *
 * A lesson is the saved copy of one classroom's board (`docs/lessons.md`). It
 * holds board elements, equations and free-form notes — never cursors, hand
 * raises or presence, which die with the socket session.
 */
export interface LessonSummary {
  id: string
  roomId: string
  roomCode: string
  title: string
  revision: number
  archived: boolean
  elementCount: number
  updatedAt: string | null
}

export interface LessonRecord {
  id: string
  roomId: string
  roomCode: string
  title: string
  schemaVersion: number
  revision: number
  archived: boolean
  elements: unknown[]
  equations: EquationObject[]
  graphs: AnyGraphSpec[]
  notes: string
  createdAt: string
  updatedAt: string | null
}

/** Exactly what a save sends. Nothing transient is ever added to this shape. */
export interface LessonSavePayload {
  elements: readonly unknown[]
  equations: readonly EquationObject[]
  /** Canonical graph specifications — never rendered pixels. */
  graphs: readonly AnyGraphSpec[]
  notes: string
  baseRevision: number
}
