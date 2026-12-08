/**
 * Deciding what a refused write actually was.
 *
 * The server refuses a `GRAPH_UPDATED` whose `baseRevision` is behind, and
 * hands back the spec it holds. That refusal has two very different meanings,
 * and the old code treated them as one:
 *
 * - Somebody changed a field I did not touch (they moved the card, shared a
 *   view, edited a different curve). My write is still valid; it only needs to
 *   be rebased onto the newer revision. Showing a conflict here is wrong, and
 *   it is what produced "this graph changed elsewhere" during ordinary use.
 * - Somebody changed a field I did touch. Now there are two real edits to the
 *   same content and a person has to choose. That is a conflict.
 *
 * The decision is made on *fields*, never on revisions, because a revision says
 * only that something changed, not what.
 */

import type { AnyGraphSpec, GraphSpec } from '../types/graph.ts'

/** The parts of a graph a person can meaningfully edit independently. */
export type GraphField = 'curves' | 'parameters' | 'domain' | 'view' | 'placement'

export const GRAPH_FIELDS: readonly GraphField[] = [
  'curves',
  'parameters',
  'domain',
  'view',
  'placement',
]

function canonical(value: unknown): string {
  return JSON.stringify(value ?? null)
}

/**
 * The fields whose content differs between two specs.
 *
 * `view` is compared as a whole because its numbers move together: a zoom is
 * one intent, not eight independent ones.
 */
export function changedGraphFields(
  before: GraphSpec | null | undefined,
  after: GraphSpec | null | undefined,
): GraphField[] {
  if (!before || !after) return []
  const changed: GraphField[] = []
  if (canonical(before.definition.curves) !== canonical(after.definition.curves)) {
    changed.push('curves')
  }
  if (canonical(before.definition.parameters) !== canonical(after.definition.parameters)) {
    changed.push('parameters')
  }
  if (canonical(before.definition.domain) !== canonical(after.definition.domain)) {
    changed.push('domain')
  }
  if (canonical(before.view) !== canonical(after.view)) changed.push('view')
  if (canonical(before.placement) !== canonical(after.placement)) changed.push('placement')
  return changed
}

export type StaleDecision =
  | { action: 'rebase'; fields: GraphField[]; overlapping: GraphField[] }
  | { action: 'conflict'; fields: GraphField[]; overlapping: GraphField[] }
  | { action: 'adopt'; fields: GraphField[]; overlapping: GraphField[] }

export interface StaleWriteInput {
  /** The spec the write was based on — what the client believed the server held. */
  base: GraphSpec | null
  /** The spec the client tried to write. */
  mine: GraphSpec | null
  /** The spec the server says it holds now. */
  theirs: GraphSpec | null
}

/**
 * What to do with a write the server refused as stale.
 *
 * `rebase` when the two edits touch disjoint fields: the client's content is
 * reapplied on the server's revision and nobody is interrupted.
 *
 * `conflict` when they touch the same field. The caller must keep `mine` as a
 * recoverable draft rather than overwrite either side.
 *
 * `adopt` when this client's write changed nothing the server lacks — a repeat
 * of a write that already landed, or an empty diff. There is nothing to resend
 * and nothing to ask about.
 */
export function decideStaleWrite({ base, mine, theirs }: StaleWriteInput): StaleDecision {
  if (!mine) return { action: 'adopt', fields: [], overlapping: [] }
  // Without a base there is nothing to diff against, and guessing "no overlap"
  // would silently overwrite someone. Ask instead.
  if (!base) return { action: 'conflict', fields: [], overlapping: [] }
  const fields = changedGraphFields(base, mine)
  if (fields.length === 0) {
    return { action: 'adopt', fields, overlapping: [] }
  }
  if (!theirs) {
    return { action: 'conflict', fields, overlapping: fields }
  }
  const theirsChanged = new Set(changedGraphFields(base, theirs))
  const overlapping = fields.filter((field) => theirsChanged.has(field))
  if (overlapping.length === 0) return { action: 'rebase', fields, overlapping }
  return { action: 'conflict', fields, overlapping }
}

/**
 * The merged spec a rebase should send: the server's copy, with only the fields
 * this client changed applied on top of it.
 *
 * It must start from `theirs`, not from `mine`. The wire write replaces the
 * whole spec, so sending `mine` would silently undo whatever the other person
 * changed in the fields this client did not touch — exactly the overwrite the
 * rebase exists to avoid.
 */
export function rebaseOnto(
  theirs: GraphSpec,
  mine: GraphSpec,
  fields: readonly GraphField[],
): GraphSpec {
  const merged: GraphSpec = {
    ...theirs,
    meta: {
      createdBy: theirs.meta?.createdBy || mine.meta?.createdBy || '',
      createdAt: theirs.meta?.createdAt || mine.meta?.createdAt || '',
      revision: theirs.meta?.revision ?? 0,
    },
  }
  if (
    fields.includes('curves') ||
    fields.includes('parameters') ||
    fields.includes('domain')
  ) {
    merged.definition = {
      ...theirs.definition,
      ...(fields.includes('curves') ? { curves: mine.definition.curves } : {}),
      ...(fields.includes('parameters') ? { parameters: mine.definition.parameters } : {}),
      ...(fields.includes('domain') ? { domain: mine.definition.domain } : {}),
    }
  }
  if (fields.includes('view')) merged.view = mine.view
  if (fields.includes('placement')) merged.placement = mine.placement
  return merged
}

/** Narrow a kind-agnostic spec to a 2D graph, or null. */
export function asGraphSpec(spec: AnyGraphSpec | null | undefined): GraphSpec | null {
  if (!spec) return null
  return (spec as GraphSpec).kind === 'cartesian-function-2d' ? (spec as GraphSpec) : null
}
