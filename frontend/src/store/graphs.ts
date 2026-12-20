/**
 * Graph state transitions, kept pure so the rules can be tested without a socket.
 *
 * The revision rules are the subtle part. The server assigns `meta.revision` and
 * only echoes a mutation to *other* clients, so the sender must advance its own
 * copy optimistically — otherwise its next edit would carry a stale base
 * revision and be refused. A server spec with an equal or lower revision is
 * therefore ignored, and a higher one replaces what is held.
 */

import { isGraphSpec, isScene3DSpec, type AnyGraphSpec, type GraphSpec } from '../types/graph.ts'
import type { Scene3DSpec } from '../graph3d/spec.ts'
import { clampView } from '../graph/spec.ts'

export function canEditGraphs(input: { canWrite: boolean }): boolean {
  // There is no separate graph permission: graph editing is board-object editing.
  // A laser-only student has canWrite = false, so this is false for them too.
  return input.canWrite
}

/**
 * What a reconnecting client should do with the graphs in a room snapshot.
 *
 * The snapshot's graph collection is authoritative for the epoch that produced
 * it. A deletion that happened while this tab was disconnected therefore shows
 * up as an empty collection in the *same* epoch as before — and adopting it is
 * the correct response, because re-publishing here is exactly how a deleted
 * graph comes back to life.
 *
 * Only a changed epoch means the server lost its memory (a restart): the
 * collection it reports is then not evidence of any deletion, and re-publishing
 * the local graphs is recovery of the author's own work rather than an undo of
 * somebody else's. The one other case is a board that was *just* restored from a
 * saved lesson: its empty snapshot predates the restore and the restore has
 * already published its graphs.
 */
export function resolveSnapshotGraphs(input: {
  incoming: readonly AnyGraphSpec[]
  local: readonly AnyGraphSpec[]
  sameEpoch: boolean
  justRestored: boolean
}): { action: 'adopt' } | { action: 'publish'; graphs: AnyGraphSpec[] } {
  if (input.incoming.length > 0) return { action: 'adopt' }
  if (input.local.length === 0) return { action: 'adopt' }
  if (input.justRestored) return { action: 'adopt' }
  if (input.sameEpoch) return { action: 'adopt' }
  return { action: 'publish', graphs: [...input.local] }
}

export function findGraph(
  graphs: readonly AnyGraphSpec[],
  id: string,
): AnyGraphSpec | undefined {
  return graphs.find((graph) => graph.id === id)
}

/** Orders canonical graph notifications within a single room epoch. */
export class GraphCollectionOrder {
  private clearRevision = -1
  private readonly lifecycle = new Map<string, { revision: number; present: boolean }>()

  resetEpoch(): void {
    this.clearRevision = -1
    this.lifecycle.clear()
  }

  /** Return true only when this clear should be applied. */
  acceptClear(revision: number | undefined): boolean {
    if (revision === undefined) return true // legacy server without a graph revision
    if (revision <= this.clearRevision) return false
    this.clearRevision = revision
    for (const [id, seen] of this.lifecycle) {
      if (seen.revision <= revision) this.lifecycle.delete(id)
    }
    return true
  }

  /** Content edits share the creation revision until room membership changes. */
  allowsContentChange(id: string, revision: number, currentlyPresent: boolean): boolean {
    const entry = this.lifecycle.get(id)
    return currentlyPresent && revision > this.clearRevision &&
      (!entry || (entry.present && revision >= entry.revision))
  }

  acceptLifecycle(id: string, revision: number, present: boolean): boolean {
    if (revision <= this.clearRevision || revision <= (this.lifecycle.get(id)?.revision ?? -1)) return false
    this.lifecycle.delete(id)
    this.lifecycle.set(id, { revision, present })
    // Bound duplicate tracking; the room clear boundary does not expire.
    if (this.lifecycle.size > 256) {
      const oldest = this.lifecycle.keys().next().value
      if (oldest !== undefined) this.lifecycle.delete(oldest)
    }
    return true
  }
}

/** Replace by id, preserving order; append when the id is new. */
export function upsertGraph(
  graphs: readonly AnyGraphSpec[],
  spec: AnyGraphSpec,
): AnyGraphSpec[] {
  const index = graphs.findIndex((graph) => graph.id === spec.id)
  if (index === -1) return [...graphs, spec]
  const next = [...graphs]
  next[index] = spec
  return next
}

/**
 * Apply a spec that came from the server.
 *
 * Ignored when the local copy is already at the same or a newer revision, so a
 * snapshot that arrives after a local edit cannot roll it back. A refusal names
 * the copy the room holds, which overrules the local revision the refused write
 * had guessed: pass `force` for that case.
 */
export function applyServerGraph(
  graphs: readonly AnyGraphSpec[],
  incoming: AnyGraphSpec,
  { force = false }: { force?: boolean } = {},
): AnyGraphSpec[] {
  const existing = findGraph(graphs, incoming.id)
  if (!existing) return [...graphs, incoming]
  const localRevision = isGraphSpec(existing) ? (existing.meta?.revision ?? 0) : 0
  const incomingRevision = isGraphSpec(incoming) ? (incoming.meta?.revision ?? 0) : 0
  if (!force && incomingRevision < localRevision) return [...graphs]
  return upsertGraph(graphs, incoming)
}

export function removeGraph(
  graphs: readonly AnyGraphSpec[],
  id: string,
): AnyGraphSpec[] {
  return graphs.filter((graph) => graph.id !== id)
}

/**
 * Apply a local edit and advance the revision the next write will base on.
 *
 * `revision` is what the server last acknowledged. Bumping locally is what makes
 * a slider drag a sequence of accepted updates rather than one accepted update
 * followed by a stream of `STALE_GRAPH` rejections.
 */
export function applyLocalPatch(
  graphs: readonly AnyGraphSpec[],
  id: string,
  patch: Partial<GraphSpec>,
): AnyGraphSpec[] {
  return graphs.map((graph) => {
    if (graph.id !== id || !isGraphSpec(graph)) return graph
    const next: GraphSpec = {
      ...graph,
      ...patch,
      definition: patch.definition ?? graph.definition,
      placement: patch.placement ?? graph.placement,
      view: patch.view ? clampView(patch.view) : graph.view,
      meta: {
        createdBy: graph.meta?.createdBy ?? '',
        createdAt: graph.meta?.createdAt ?? new Date().toISOString(),
        ...graph.meta,
        revision: (graph.meta?.revision ?? 0) + 1,
      },
    }
    return next
  })
}

/**
 * Add a graph the client just created.
 *
 * The local copy is stamped with revision 1 because that is exactly what the
 * server will assign to the first revision of a new graph, and the server does
 * not echo a create back to its sender. Without the stamp, the first edit would
 * send `baseRevision: 0` and be refused as stale.
 */
export function applyCreatedGraph(
  graphs: readonly AnyGraphSpec[],
  spec: GraphSpec | Scene3DSpec,
  createdBy: string,
): AnyGraphSpec[] {
  return upsertGraph(graphs, {
    ...spec,
    meta: {
      createdBy,
      createdAt: new Date().toISOString(),
      revision: 1,
    },
  })
}

/**
 * Placement-only patch for a 3D scene, the common case while dragging.
 *
 * Separate from `applyPlacement` rather than generalising it: the 2D version
 * narrows with `isGraphSpec`, and teaching it about a second kind would mean every
 * 2D drag runs a branch that cannot be true for it.
 */
export function applyScene3DPlacement(
  graphs: readonly AnyGraphSpec[],
  id: string,
  placement: Partial<Scene3DSpec['placement']>,
): AnyGraphSpec[] {
  return graphs.map((graph) =>
    graph.id === id && isScene3DSpec(graph)
      ? { ...graph, placement: { ...graph.placement, ...placement } }
      : graph,
  )
}

/** Placement-only patch, the common case while dragging. */
export function applyPlacement(
  graphs: readonly AnyGraphSpec[],
  id: string,
  placement: Partial<GraphSpec['placement']>,
): AnyGraphSpec[] {
  const graph = findGraph(graphs, id)
  if (!graph || !isGraphSpec(graph)) return [...graphs]
  return applyLocalPatch(graphs, id, {
    placement: { ...graph.placement, ...placement },
  })
}

export function nextZIndex(graphs: readonly AnyGraphSpec[]): number {
  return graphs.reduce((highest, graph) => {
    if (!isGraphSpec(graph)) return highest
    return Math.max(highest, graph.placement.zIndex)
  }, 0) + 1
}

/**
 * Content signature for the lesson autosave.
 *
 * Placement and view are included: moving a graph or resetting its window is a
 * change a teacher expects to be saved, even though it is not a change to the
 * mathematics.
 */
export function graphSignature(graphs: readonly AnyGraphSpec[]): string {
  return graphs
    .map((graph) => {
      if (isScene3DSpec(graph)) {
        return JSON.stringify([graph.id, graph.kind, graph.schemaVersion, graph.definition, graph.placement])
      }
      if (!isGraphSpec(graph)) return `${graph.id}:opaque`
      const curves = graph.definition.curves
        .map(
          (curve) =>
            `${curve.id}:${curve.expression}:${curve.visible ? 1 : 0}:${curve.style.color}:${curve.style.dash}`,
        )
        .join(',')
      const parameters = graph.definition.parameters
        .map((parameter) => `${parameter.name}=${parameter.value}`)
        .join(',')
      // Mathematical constructions are part of the saved lesson: without them in
      // the signature, adding, editing or hiding one left the lesson "Saved" and
      // the change never reached the database.
      const constructions = JSON.stringify(graph.definition.constructions ?? [])
      const { x, y, width, height } = graph.placement
      const { xMin, xMax, yMin, yMax, showAxes, showGrid } = graph.view
      return [
        graph.id,
        curves,
        parameters,
        constructions,
        `${graph.definition.domain.min}:${graph.definition.domain.max}`,
        `${xMin}:${xMax}:${yMin}:${yMax}:${showAxes ? 1 : 0}:${showGrid ? 1 : 0}`,
        `${x}:${y}:${width}:${height}`,
      ].join('|')
    })
    .join(';')
}

/** Graphs this build can draw; opaque ones are carried but not rendered. */
export function drawableGraphs(graphs: readonly AnyGraphSpec[]): GraphSpec[] {
  return graphs.filter(isGraphSpec)
}

/** The next free-ish id for a new curve, given the curves already present. */
export function nextCurveIndex(curves: readonly { id: string }[]): number {
  return curves.length
}
