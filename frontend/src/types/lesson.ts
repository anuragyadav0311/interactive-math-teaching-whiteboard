import type { EquationObject } from './board.ts'
import type { AnyGraphSpec, AnyGraphAnnotation } from './graph.ts'

/**
 * Durable lesson types.
 *
 * A lesson is the saved copy of one classroom's board (`docs/lessons.md`). It
 * holds board elements, equations, graphs, graph annotations and free-form notes
 * — never cursors, hand raises or presence, which die with the socket session.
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
  /** Durable marks over graphs. Stored beside the specs, not inside them. */
  graphAnnotations: AnyGraphAnnotation[]
  notes: string
  /** Referenced image ids whose bytes the server does not hold yet (B-07). */
  missingFileIds: string[]
  createdAt: string
  updatedAt: string | null
}

/** Exactly what a save sends. Nothing transient is ever added to this shape. */
export interface LessonSavePayload {
  elements: readonly unknown[]
  equations: readonly EquationObject[]
  /** Canonical graph specifications — never rendered pixels. */
  graphs: readonly AnyGraphSpec[]
  /** Canonical marks, in graph data coordinates — never a screenshot. */
  graphAnnotations: readonly AnyGraphAnnotation[]
  notes?: string
  baseRevision: number
}
