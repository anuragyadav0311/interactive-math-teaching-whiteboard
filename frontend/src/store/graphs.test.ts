import { createDefaultScene3D } from '../graph3d/spec.ts'
import { describe, expect, it } from 'vitest'
import {
  applyCreatedGraph,
  applyLocalPatch,
  applyPlacement,
  applyServerGraph,
  canEditGraphs,
  drawableGraphs,
  graphSignature,
  GraphCollectionOrder,
  nextZIndex,
  removeGraph,
  resolveSnapshotGraphs,
  upsertGraph,
} from './graphs.ts'
import { createCurve, createGraphSpec, DEFAULT_VIEW } from '../graph/spec.ts'
import type { AnyGraphSpec, GraphSpec } from '../types/graph.ts'

function withMeta(spec: GraphSpec, revision: number): GraphSpec {
  return {
    ...spec,
    meta: {
      createdBy: 'usr_teacher',
      createdAt: '2026-12-04T10:00:00Z',
      revision,
    },
  }
}

describe('revisions', () => {
  it('a local edit advances the revision the next write will base on', () => {
    const spec = withMeta(createGraphSpec(), 3)
    const next = applyLocalPatch([spec], spec.id, { view: { ...DEFAULT_VIEW, xMax: 5 } })
    const updated = next[0] as GraphSpec
    expect(updated.meta?.revision).toBe(4)
    expect(updated.view.xMax).toBe(5)
  })

  it('a local edit preserves authorship', () => {
    const spec = withMeta(createGraphSpec(), 2)
    const [updated] = applyLocalPatch([spec], spec.id, {
      view: DEFAULT_VIEW,
    }) as GraphSpec[]
    expect(updated.meta?.createdBy).toBe('usr_teacher')
    expect(updated.meta?.createdAt).toBe('2026-12-04T10:00:00Z')
  })

  it('a created graph is stamped revision 1', () => {
    const spec = createGraphSpec()
    const [stored] = applyCreatedGraph([], spec, 'usr_teacher') as GraphSpec[]
    expect(stored.meta?.revision).toBe(1)
    expect(stored.meta?.createdBy).toBe('usr_teacher')
  })

  it('a server spec at a lower revision cannot roll back a local edit', () => {
    const local = withMeta(createGraphSpec(), 5)
    const stale = withMeta({ ...createGraphSpec(), id: local.id }, 4)
    const [kept] = applyServerGraph([local], stale) as GraphSpec[]
    expect(kept.meta?.revision).toBe(5)
  })

  it('a server spec at a higher revision replaces the local one', () => {
    const local = withMeta(createGraphSpec(), 2)
    const newer = withMeta(
      { ...createGraphSpec(), id: local.id, view: { ...DEFAULT_VIEW, yMax: 42 } },
      3,
    )
    const [applied] = applyServerGraph([local], newer) as GraphSpec[]
    expect(applied.meta?.revision).toBe(3)
    expect(applied.view.yMax).toBe(42)
  })

  it('an unknown graph from the server is appended, not merged', () => {
    const local = withMeta(createGraphSpec(), 1)
    const opaque: AnyGraphSpec = { id: 'grf_other', schemaVersion: 2, kind: 'surface-3d' }
    const next = applyServerGraph([local], opaque)
    expect(next).toHaveLength(2)
    expect(drawableGraphs(next)).toHaveLength(1)
  })
})

describe('collections', () => {
  it('replaces by id and keeps order', () => {
    const a = createGraphSpec()
    const b = createGraphSpec()
    const next = upsertGraph([a, b], { ...a, placement: { ...a.placement, x: 999 } })
    expect(next).toHaveLength(2)
    expect((next[0] as GraphSpec).placement.x).toBe(999)
  })

  it('removes by id', () => {
    const a = createGraphSpec()
    const b = createGraphSpec()
    expect(removeGraph([a, b], a.id)).toHaveLength(1)
    expect(removeGraph([a, b], 'missing')).toHaveLength(2)
  })

  it('stacks a new graph above the others', () => {
    const a = withMeta(createGraphSpec(), 1)
    expect(nextZIndex([a])).toBe(a.placement.zIndex + 1)
  })

  it('applies a placement patch without touching the maths', () => {
    const spec = withMeta(createGraphSpec(), 1)
    const [moved] = applyPlacement([spec], spec.id, { x: 10, y: 20 }) as GraphSpec[]
    expect(moved.placement).toMatchObject({ x: 10, y: 20 })
    expect(moved.definition).toEqual(spec.definition)
  })
})

describe('permissions', () => {
  it('graph editing follows board write permission', () => {
    expect(canEditGraphs({ canWrite: true })).toBe(true)
  })

  it('a laser-only student cannot edit graphs', () => {
    // There is no separate graph permission: no write means no graph edits.
    expect(canEditGraphs({ canWrite: false })).toBe(false)
  })
})

describe('lesson signature', () => {
  const base = withMeta(createGraphSpec(), 1)

  it('changes when an expression changes', () => {
    const changed = {
      ...base,
      definition: { ...base.definition, curves: [createCurve(0, 'x^3')] },
    }
    expect(graphSignature([changed])).not.toBe(graphSignature([base]))
  })

  it('changes when the domain changes', () => {
    const changed = { ...base, definition: { ...base.definition, domain: { min: -5, max: 5 } } }
    expect(graphSignature([changed])).not.toBe(graphSignature([base]))
  })

  it('changes when the view or the placement changes', () => {
    const viewChanged = { ...base, view: { ...base.view, xMax: 3 } }
    const moved = { ...base, placement: { ...base.placement, x: 5 } }
    expect(graphSignature([viewChanged])).not.toBe(graphSignature([base]))
    expect(graphSignature([moved])).not.toBe(graphSignature([base]))
  })

  it('changes when a curve is hidden', () => {
    const curve = base.definition.curves[0]
    const hidden = {
      ...base,
      definition: {
        ...base.definition,
        curves: [{ ...curve, visible: false }],
      },
    }
    expect(graphSignature([hidden])).not.toBe(graphSignature([base]))
  })

  it('registers 3D expression, slice and placement edits for autosave', () => {
    const scene = createDefaultScene3D()
    const revised = structuredClone(scene)
    const surface = revised.definition.objects[0]
    if (surface.kind !== 'surface') throw new Error('Expected a default surface')
    surface.expression = 'sqrt(4-x^2-y^2)'
    expect(graphSignature([revised])).not.toBe(graphSignature([scene]))
    const withSlice = structuredClone(scene)
    withSlice.definition.slices = [{ id: 'slice1', axis: 'x', value: -1, color: '#dc2626', visible: true }]
    expect(graphSignature([withSlice])).not.toBe(graphSignature([scene]))
    expect(graphSignature([{ ...scene, placement: { ...scene.placement, x: 20 } }]))
      .not.toBe(graphSignature([scene]))
  })

  it('is stable for an unchanged graph', () => {
    expect(graphSignature([base])).toBe(graphSignature([{ ...base }]))
  })

  it('registers a mathematical construction so the lesson autosaves it', () => {
    const curveId = base.definition.curves[0].id
    const withIntegral = (to: number, visible = true): GraphSpec => ({
      ...base,
      definition: {
        ...base.definition,
        constructions: [{ id: 'con1', kind: 'integral', curveId, from: 0, to, showValue: true, visible }],
      },
    })
    expect(graphSignature([withIntegral(2)])).not.toBe(graphSignature([base]))
    expect(graphSignature([withIntegral(3)])).not.toBe(graphSignature([withIntegral(2)]))
    expect(graphSignature([withIntegral(2, false)])).not.toBe(graphSignature([withIntegral(2)]))
  })
})

describe('snapshot graph reconciliation', () => {
  const mine = [withMeta(createGraphSpec(), 2)]

  it('adopts an empty collection from the same epoch: it is a deletion', () => {
    // The resurrection race: a tab reconnects inside the autosave window still
    // holding a graph the room deleted. Publishing here would bring it back.
    expect(
      resolveSnapshotGraphs({ incoming: [], local: mine, sameEpoch: true, justRestored: false }),
    ).toEqual({ action: 'adopt' })
  })

  it('re-publishes local graphs when the epoch changed: that is a restart', () => {
    expect(
      resolveSnapshotGraphs({ incoming: [], local: mine, sameEpoch: false, justRestored: false }),
    ).toEqual({ action: 'publish', graphs: mine })
  })

  it('adopts the room list when it has content, even in the same epoch', () => {
    const roomGraph = withMeta(createGraphSpec(), 7)
    expect(
      resolveSnapshotGraphs({
        incoming: [roomGraph],
        local: mine,
        sameEpoch: true,
        justRestored: false,
      }),
    ).toEqual({ action: 'adopt' })
  })

  it('keeps what it has right after a restore: the empty echo predates it', () => {
    expect(
      resolveSnapshotGraphs({ incoming: [], local: mine, sameEpoch: false, justRestored: true }),
    ).toEqual({ action: 'adopt' })
  })

  it('adopts an empty list when it holds nothing anyway', () => {
    expect(
      resolveSnapshotGraphs({ incoming: [], local: [], sameEpoch: true, justRestored: false }),
    ).toEqual({ action: 'adopt' })
  })
})


describe('authoritative graph collection ordering', () => {
  it('keeps a cleared room empty when old creates, updates or deletes arrive, then accepts a fresh graph', () => {
    const order = new GraphCollectionOrder()
    const oldGraph = withMeta(createGraphSpec(), 1)
    const freshGraph = withMeta(createGraphSpec(), 1)
    let graphs: AnyGraphSpec[] = []
    const receiveCreate = (graph: GraphSpec, collectionRevision: number) => {
      if (order.acceptLifecycle(graph.id, collectionRevision, true)) graphs = applyServerGraph(graphs, graph)
    }
    const receiveUpdate = (graph: GraphSpec, collectionRevision: number) => {
      if (order.allowsContentChange(graph.id, collectionRevision, graphs.some(item => item.id === graph.id))) {
        graphs = applyServerGraph(graphs, graph)
      }
    }
    receiveCreate(oldGraph, 29)
    receiveUpdate(withMeta(oldGraph, 2), 29)
    expect(graphs[0].meta?.revision).toBe(2)

    expect(order.acceptClear(31)).toBe(true)
    graphs = []
    receiveUpdate(withMeta(oldGraph, 3), 30)
    receiveUpdate(withMeta(oldGraph, 4), 32)
    expect(order.acceptLifecycle(oldGraph.id, 30, false)).toBe(false)
    receiveCreate(oldGraph, 31)
    expect(graphs).toEqual([])

    receiveCreate(freshGraph, 32)
    expect(order.acceptClear(31)).toBe(false)
    expect(order.acceptClear(29)).toBe(false)
    receiveUpdate(withMeta(freshGraph, 2), 32)
    receiveUpdate(freshGraph, 32)  // an older object version cannot roll back the edit
    expect(graphs.map(graph => graph.id)).toEqual([freshGraph.id])
    expect(graphs[0].meta?.revision).toBe(2)
  })

  it('never carries the clear baseline into a new room epoch', () => {
    const order = new GraphCollectionOrder()
    expect(order.acceptClear(81)).toBe(true)
    expect(order.acceptLifecycle('restored', 1, true)).toBe(false)
    order.resetEpoch()
    // A snapshot may already contain a graph without a separate Create.
    expect(order.allowsContentChange('from-snapshot', 1, true)).toBe(true)
    expect(order.allowsContentChange('not-in-snapshot', 1, false)).toBe(false)
    expect(order.acceptLifecycle('restored', 1, true)).toBe(true)
    expect(order.allowsContentChange('restored', 1, true)).toBe(true)
    expect(order.acceptLifecycle('restored', 1, false)).toBe(false)
  })

  it('accepts edits to a restored graph but never lets an edit undo deletion', () => {
    const order = new GraphCollectionOrder()
    expect(order.acceptLifecycle('graph', 11, true)).toBe(true)
    expect(order.allowsContentChange('graph', 11, true)).toBe(true)
    expect(order.acceptLifecycle('graph', 12, false)).toBe(true)
    // A stale local render cannot let a content event undo the deletion.
    expect(order.allowsContentChange('graph', 11, true)).toBe(false)
    expect(order.allowsContentChange('graph', 12, true)).toBe(false)
    expect(order.allowsContentChange('graph', 13, true)).toBe(false)
    expect(order.acceptLifecycle('graph', 12, true)).toBe(false)
    expect(order.acceptLifecycle('graph', 13, true)).toBe(true)
    expect(order.allowsContentChange('graph', 11, true)).toBe(false)
    expect(order.allowsContentChange('graph', 13, true)).toBe(true)
    expect(order.allowsContentChange('graph', 14, true)).toBe(true)
    expect(order.allowsContentChange('graph', 14, false)).toBe(false)
  })
})
