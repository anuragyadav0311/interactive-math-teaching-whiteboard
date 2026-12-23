/** Three-way reconstruction of Cartesian graph content; metadata belongs to the room. */
import { validateGraphSpec } from '../graph/spec.ts'
import { GRAPH_LIMITS } from '../graph/limits.ts'
import { CALCULUS_LIMITS } from '../graph/calculus.ts'
import { isGraphSpec, type AnyGraphSpec, type GraphSpec } from '../types/graph.ts'
import { canonicalData } from './lessonIdentity.ts'

type EditableKey = keyof GraphSpec['definition']
  | Exclude<keyof GraphSpec, 'definition' | 'id' | 'schemaVersion' | 'kind' | 'meta' | 'presentationView' | 'presentationRevision'>

// A new editable property must be classified here, or this table fails typechecking.
const scope = {
  curves: 'definition', parameters: 'definition', constructions: 'definition',
  domain: 'definition', yRange: 'definition', independentVariable: 'definition',
  view: 'card', placement: 'card',
} as const satisfies Record<EditableKey, 'definition' | 'card'>
export type GraphField = keyof typeof scope
export const GRAPH_FIELDS = Object.keys(scope) as GraphField[]
const equal = (a: unknown, b: unknown) => canonicalData(a) === canonicalData(b)

function value(graph: GraphSpec, field: GraphField): unknown {
  if (field === 'placement' || field === 'view') return graph[field]
  if (field === 'constructions') return graph.definition.constructions ?? []
  return graph.definition[field]
}

export function changedGraphFields(a?: GraphSpec | null, b?: GraphSpec | null): GraphField[] {
  return a && b ? GRAPH_FIELDS.filter(field => !equal(value(a, field), value(b, field))) : []
}

/** Projection for fields which only one author changed. Never replace an overlapping list. */
export function rebaseOnto(theirs: GraphSpec, mine: GraphSpec, fields: readonly GraphField[]): GraphSpec {
  const result: GraphSpec = {
    ...theirs,
    definition: { ...theirs.definition },
    meta: {
      ...theirs.meta,
      createdBy: theirs.meta?.createdBy || mine.meta?.createdBy || '',
      createdAt: theirs.meta?.createdAt || mine.meta?.createdAt || '',
      revision: theirs.meta?.revision ?? 0,
    },
  }
  for (const field of fields) {
    if (field === 'placement') result.placement = mine.placement
    else if (field === 'view') result.view = mine.view
    else Object.assign(result.definition, { [field]: mine.definition[field] })
  }
  return result
}

const conflict = Symbol('incompatible changes')
function choose<T>(base: T, ours: T, theirs: T, preferLocal: boolean): T | typeof conflict {
  if (equal(ours, base)) return theirs
  if (equal(theirs, base) || equal(ours, theirs) || preferLocal) return ours
  return conflict
}

/** Resolve item content by ID. A delete versus an edit is a conflict, not an empty slot.
 * Resolve ordering separately: preserve the chosen pairwise precedence relations. A cycle
 * means there is no order satisfying both edits. Concurrent new siblings with no common
 * ordering constraint get a deterministic ID order, independent of which peer reconciles. */
function mergeOrdered<T>(
  base: T[], mine: T[], room: T[], key: (item: T) => string, preferLocal: boolean,
): T[] | typeof conflict {
  const maps = [base, mine, room].map(items => new Map(items.map((item, i) => [key(item), { item, i }])))
  const ids = [...new Set(maps.flatMap(map => [...map.keys()]))].sort()
  const entries = new Map<string, T>()
  for (const id of ids) {
    const item = choose(maps[0].get(id)?.item, maps[1].get(id)?.item, maps[2].get(id)?.item, preferLocal)
    if (item === conflict) return conflict
    if (item !== undefined) entries.set(id, item)
  }
  const kept = [...entries.keys()]
  const edges = new Map(kept.map(id => [id, new Set<string>()]))
  const indegree = new Map(kept.map(id => [id, 0]))
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) {
      const a = kept[i], b = kept[j]
      const [old, local, remote] = maps.map(map => {
        const left = map.get(a)?.i, right = map.get(b)?.i
        return left === undefined || right === undefined ? undefined : left < right
      })
      const relation = local === undefined ? remote : remote === undefined ? local : choose(old, local, remote, preferLocal)
      if (relation === conflict) return conflict
      if (relation === undefined) continue
      const [from, to] = relation ? [a, b] : [b, a]
      edges.get(from)!.add(to)
      indegree.set(to, indegree.get(to)! + 1)
    }
  }
  const result: T[] = []
  while (result.length < kept.length) {
    const next = kept.find(id => indegree.get(id) === 0)
    if (!next) return conflict
    result.push(entries.get(next)!)
    indegree.delete(next)
    for (const to of edges.get(next)!) indegree.set(to, indegree.get(to)! - 1)
  }
  return result
}

function boundedLists(g: GraphSpec): boolean {
  const d = g.definition
  return !!d && [
    [d.curves, GRAPH_LIMITS.maxCurves], [d.parameters, GRAPH_LIMITS.maxParameters],
    [d.constructions ?? [], CALCULUS_LIMITS.maxConstructions],
  ].every(([items, limit]) => Array.isArray(items) && items.length <= Number(limit)
    && items.every(row => row !== null && typeof row === 'object'))
}

function validMerged(g: GraphSpec): boolean {
  if (!boundedLists(g) || g.definition.independentVariable !== 'x' || validateGraphSpec(g).length) return false
  if (g.definition.curves.some(c => typeof c.visible !== 'boolean'
    || !['solid', 'dashed', 'dotted'].includes(c.style.dash))) return false
  if (g.definition.parameters.some(p => [p.min, p.max, p.step].some(v => v != null && !Number.isFinite(v))
    || (p.step != null && p.step <= 0))) return false
  const v = g.view
  if ([v.showAxes, v.showGrid, v.showAxisLabels, v.showLegend, v.lockAspect].some(flag => typeof flag !== 'boolean')) return false
  const p = g.placement
  if (!p || ![p.x, p.y, p.width, p.height, p.zIndex].every(Number.isFinite)
    || Math.abs(p.x) > 1e6 || Math.abs(p.y) > 1e6 || p.width < 240 || p.width > 4000
    || p.height < 180 || p.height > 4000 || !Number.isInteger(p.zIndex) || p.zIndex < 0 || p.zIndex > 1000) return false

  // Mixed-axis intersections are supported; a shaded region between curves is not.
  const orientations = new Map(g.definition.curves.map(c => [c.id, c.independentVariable ?? 'x']))
  return !(g.definition.constructions ?? []).some(c =>
    (c.kind === 'area-between' || (c.kind === 'inequality' && c.relation === 'between'))
    && orientations.get(c.curveId) !== orientations.get(c.compareCurveId ?? ''))
}

type Details = { fields: GraphField[]; overlapping: GraphField[] }
export type StaleDecision =
  | (Details & { action: 'rebase'; merged: GraphSpec })
  | (Details & { action: 'adopt' })
  | (Details & { action: 'conflict' })
export interface StaleWriteInput { base: GraphSpec | null; mine: GraphSpec | null; theirs: GraphSpec | null }

export function decideStaleWrite({ base, mine, theirs }: StaleWriteInput, preferLocal = false): StaleDecision {
  if (!mine) return { action: 'adopt', fields: [], overlapping: [] }
  if (!base || !theirs || base.id !== mine.id || theirs.id !== mine.id
    || ![base, mine, theirs].every(g => isGraphSpec(g) && boundedLists(g))) {
    return { action: 'conflict', fields: [], overlapping: [] }
  }
  const fields = changedGraphFields(base, mine)
  if (!fields.length) return { action: 'adopt', fields, overlapping: [] }
  const other = new Set(changedGraphFields(base, theirs))
  let merged = rebaseOnto(theirs, mine, fields.filter(f => !other.has(f)))
  const overlapping: GraphField[] = []
  for (const field of fields.filter(f => other.has(f))) {
    if (equal(value(mine, field), value(theirs, field))) continue
    const b = base.definition, m = mine.definition, t = theirs.definition
    if (field === 'curves') {
      const rows = mergeOrdered(b.curves, m.curves, t.curves, curve => curve.id, preferLocal)
      if (rows !== conflict) { merged.definition.curves = rows; continue }
    } else if (field === 'parameters') {
      const rows = mergeOrdered(b.parameters, m.parameters, t.parameters, param => param.name, preferLocal)
      if (rows !== conflict) { merged.definition.parameters = rows; continue }
    } else if (field === 'constructions') {
      const rows = mergeOrdered(b.constructions ?? [], m.constructions ?? [], t.constructions ?? [], item => item.id, preferLocal)
      if (rows !== conflict) { merged.definition.constructions = rows; continue }
    } else if (preferLocal) {
      merged = rebaseOnto(merged, mine, [field])
      continue
    }
    overlapping.push(field)
  }
  if (overlapping.length || !validMerged(merged)) {
    return { action: 'conflict', fields, overlapping: overlapping.length ? overlapping : fields }
  }
  return changedGraphFields(merged, theirs).length
    ? { action: 'rebase', fields, overlapping: [], merged }
    : { action: 'adopt', fields, overlapping: [] }
}

export function asGraphSpec(spec: AnyGraphSpec | null | undefined): GraphSpec | null {
  return spec && isGraphSpec(spec) ? spec : null
}

export type CartesianIntent = { base: GraphSpec; mine: GraphSpec; label?: string }
/** If the room already confirms this earlier write, the queued gesture, not
 * the original edit, is what remains to be proved on top of the room copy.
 * Otherwise coalesce the unsent gestures against the refused write's base. */
export function outstandingIntent(
  write: CartesianIntent & { queued?: CartesianIntent }, room: GraphSpec,
): CartesianIntent {
  return write.queued && changedGraphFields(room, write.mine).length === 0
    ? write.queued
    : { base: write.base, mine: write.queued?.mine ?? write.mine, label: write.queued?.label ?? write.label }
}
