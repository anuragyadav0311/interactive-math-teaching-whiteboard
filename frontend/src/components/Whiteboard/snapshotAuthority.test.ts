import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@excalidraw/excalidraw', () => ({
  CaptureUpdateAction: { NEVER: 'never', IMMEDIATELY: 'immediately' },
  getSceneVersion: (elements: Array<{ version?: number }>) =>
    elements.reduce((sum, element) => sum + (element.version ?? 0), 0),
  reconcileElements: (
    local: Array<{ id?: string; version?: number; versionNonce?: number }>,
    remote: Array<{ id?: string; version?: number; versionNonce?: number }>,
  ) => {
    const byId = new Map(remote.map((element) => [element.id, element]))
    for (const element of local) {
      const existing = byId.get(element.id)
      if (
        !existing ||
        (element.version ?? 0) > (existing.version ?? 0) ||
        ((element.version ?? 0) === (existing.version ?? 0) &&
          (element.versionNonce ?? 0) > (existing.versionNonce ?? 0))
      ) {
        byId.set(element.id, element)
      }
    }
    return [...byId.values()]
  },
}))
import {
  adoptAuthorityState,
  decideSnapshotAction,
  resolveSnapshotDecision,
} from './snapshotAuthority.ts'
import {
  WhiteboardSyncController,
  changedElementIdsSince,
  elementFingerprint,
  sceneFingerprint,
  type BoardMutationMeta,
  type SceneElements,
} from './whiteboardSync.ts'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

const base = {
  incomingCount: 0,
  localCount: 0,
  incomingServerVersion: 0,
  lastAppliedServerVersion: -1,
  incomingSceneVersion: 0,
  localSceneVersion: 0,
  stateLost: false,
  epochChanged: false,
}

describe('decideSnapshotAction', () => {
  it('applies a legitimately empty new board', () => {
    expect(decideSnapshotAction({ ...base })).toBe('apply-empty')
  })

  it('applies authoritative content', () => {
    expect(
      decideSnapshotAction({ ...base, incomingCount: 12, incomingServerVersion: 3 }),
    ).toBe('apply')
  })

  it('never silently overwrites local content with an empty snapshot', () => {
    expect(
      decideSnapshotAction({ ...base, localCount: 5, incomingCount: 0 }),
    ).toBe('conflict-local-content')
  })

  it('reports state loss when the server says it lost the board', () => {
    expect(
      decideSnapshotAction({
        ...base,
        localCount: 5,
        incomingCount: 0,
        stateLost: true,
      }),
    ).toBe('state-lost')
  })

  it('treats an epoch change with local content as state loss', () => {
    expect(
      decideSnapshotAction({
        ...base,
        localCount: 5,
        incomingCount: 0,
        epochChanged: true,
      }),
    ).toBe('state-lost')
  })

  it('ignores a snapshot older than one already applied', () => {
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 4,
        incomingServerVersion: 2,
        lastAppliedServerVersion: 9,
      }),
    ).toBe('stale')
  })

  it('applies a newer snapshot even when the client already has content', () => {
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 7,
        incomingServerVersion: 11,
        lastAppliedServerVersion: 9,
        localCount: 7,
      }),
    ).toBe('apply')
  })
})

describe('ordering uses the server counter, not the scene hash', () => {
  it('applies a snapshot whose scene hash went backwards but whose server version advanced', () => {
    // Deleting elements lowers Excalidraw's scene version. Ordering on it used
    // to mark this legitimate snapshot "stale" and freeze the client.
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 3,
        incomingServerVersion: 10,
        lastAppliedServerVersion: 9,
        incomingSceneVersion: 1,
        localSceneVersion: 500,
      }),
    ).toBe('apply')
  })

  it('rejects a snapshot whose scene hash is high but whose server version is behind', () => {
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 3,
        incomingServerVersion: 3,
        lastAppliedServerVersion: 9,
        incomingSceneVersion: 999,
      }),
    ).toBe('stale')
  })
})

describe('epoch changes reset the version space', () => {
  it('does not call a post-restart snapshot stale just because its version is lower', () => {
    // Server restarted: its counter restarted at 2 while this client had applied 40.
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 3,
        incomingServerVersion: 2,
        lastAppliedServerVersion: 40,
        localCount: 0,
        epochChanged: true,
      }),
    ).toBe('apply')
  })

  it('surfaces a conflict when a restarted server holds different content', () => {
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 3,
        incomingServerVersion: 2,
        lastAppliedServerVersion: 40,
        localCount: 5,
        localSceneVersion: 40,
        incomingSceneVersion: 2,
        epochChanged: true,
      }),
    ).toBe('conflict-local-content')
  })

  it('applies silently when the post-restart content matches local content', () => {
    expect(
      decideSnapshotAction({
        ...base,
        incomingCount: 5,
        incomingServerVersion: 12,
        lastAppliedServerVersion: 40,
        localCount: 5,
        localSceneVersion: 12,
        incomingSceneVersion: 12,
        epochChanged: true,
      }),
    ).toBe('apply')
  })
})

describe('resolveSnapshotDecision epoch bookkeeping', () => {
  const initial = { lastAppliedServerVersion: -1, lastEpoch: null as string | null }

  it('does not flag an epoch change on the first snapshot', () => {
    const { decision, epochChanged } = resolveSnapshotDecision(initial, {
      localCount: 0,
      localSceneVersion: 0,
      incomingCount: 0,
      incomingSceneVersion: 0,
      serverVersion: 0,
      stateLost: false,
      epoch: 'epoch-a',
    })
    expect(epochChanged).toBe(false)
    expect(decision).toBe('apply-empty')
  })

  it('treats a lower version as newer after the epoch changes', () => {
    const state = { lastAppliedServerVersion: 40, lastEpoch: 'epoch-a' }
    const { decision, epochChanged } = resolveSnapshotDecision(state, {
      localCount: 0,
      localSceneVersion: 0,
      incomingCount: 3,
      incomingSceneVersion: 3,
      serverVersion: 2,
      stateLost: false,
      epoch: 'epoch-b',
    })
    expect(epochChanged).toBe(true)
    expect(decision).toBe('apply')
  })

  it('still rejects an out-of-order snapshot inside the same epoch', () => {
    const state = { lastAppliedServerVersion: 40, lastEpoch: 'epoch-a' }
    const { decision, epochChanged } = resolveSnapshotDecision(state, {
      localCount: 3,
      localSceneVersion: 3,
      incomingCount: 3,
      incomingSceneVersion: 3,
      serverVersion: 2,
      stateLost: false,
      epoch: 'epoch-a',
    })
    expect(epochChanged).toBe(false)
    expect(decision).toBe('stale')
  })

  it('asks the user when a new epoch holds a different board', () => {
    const state = { lastAppliedServerVersion: 40, lastEpoch: 'epoch-a' }
    const { decision } = resolveSnapshotDecision(state, {
      localCount: 5,
      localSceneVersion: 40,
      incomingCount: 3,
      incomingSceneVersion: 2,
      serverVersion: 2,
      stateLost: false,
      epoch: 'epoch-b',
    })
    expect(decision).toBe('conflict-local-content')
  })
})

describe('adoptAuthorityState', () => {
  const state = { lastAppliedServerVersion: 40, lastEpoch: 'epoch-a' }

  it('does not adopt a new epoch when a conflict is unresolved', () => {
    expect(adoptAuthorityState(state, 'conflict-local-content', 'epoch-b', 2)).toEqual(
      state,
    )
  })

  it('does not adopt state when the server reported a loss', () => {
    expect(adoptAuthorityState(state, 'state-lost', 'epoch-b', 0)).toEqual(state)
  })

  it('adopts the epoch and version when the snapshot was applied', () => {
    expect(adoptAuthorityState(state, 'apply', 'epoch-b', 7)).toEqual({
      lastAppliedServerVersion: 7,
      lastEpoch: 'epoch-b',
    })
  })

  it('keeps the previous epoch when the snapshot carried none', () => {
    expect(adoptAuthorityState(state, 'apply', undefined, 9)).toEqual({
      lastAppliedServerVersion: 9,
      lastEpoch: 'epoch-a',
    })
  })
})

function boardElement(id: string, version: number, x = 0) {
  return {
    id,
    type: 'rectangle',
    version,
    versionNonce: version * 10,
    x,
    y: 0,
    width: 10,
    height: 10,
    isDeleted: false,
    index: `a${version}`,
  }
}

function fakeApi(initial: readonly unknown[] = []) {
  let scene = [...initial]
  const api = {
    getSceneElementsIncludingDeleted: () => scene,
    updateScene: ({ elements }: { elements: readonly unknown[] }) => {
      scene = [...elements]
    },
  } as unknown as ExcalidrawImperativeAPI
  return { api, scene: () => scene }
}

describe('WhiteboardSyncController acknowledgement contract', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps a freshly pasted image private through unrelated operation ACK and remote edit, then sends its initialized identity', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    const image = {...boardElement('paste',1), type:'image', fileId:null, status:'pending'}
    const other = boardElement('other',1,30)
    const {api,scene} = fakeApi([image,other])
    controller.scheduleLocalBroadcast([image,other], true, emit)
    vi.advanceTimersByTime(60)
    expect(emit.mock.calls[0][0]).toEqual([other])
    controller.handleBoardAck(api,{operationId:emit.mock.calls[0][1].operationId,boardRevision:1,elements:[other]})
    expect(scene().find((x:any)=>x.id==='paste')).toBe(image)
    const remote = boardElement('peer',1,60)
    controller.applyRemoteElements(api,[other,remote],{live:true,serverVersion:2})
    expect(scene().find((x:any)=>x.id==='paste')).toBe(image)
    Object.assign(image,{fileId:'real-image-id',version:2,versionNonce:20,width:448,height:402})
    controller.scheduleLocalBroadcast(scene() as SceneElements,true,emit)
    vi.advanceTimersByTime(60)
    expect(emit.mock.calls[1][0]).toContainEqual(image)
    expect(emit.mock.calls[1][0]).toContainEqual(remote)
  })

  it('never advertises a new incomplete or rejected image, but keeps known unloaded image and acknowledged/in-flight deletions', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    const historical = {...boardElement('old',1),type:'image',fileId:'previous'}
    const fresh = {...boardElement('new',1),type:'image',fileId:'ready'}
    const invalid = {...boardElement('blocked',1),type:'image',fileId:'oversize'}
    const privateTombstone = {...boardElement('cancelled',1),type:'image',fileId:null,isDeleted:true}
    const noGeometry = {...fresh,id:'pending-place',width:0}
    const ready = (e:SceneElements[number]) => e.id==='new'
    controller.applyRemoteElements(null,[historical],{live:true,serverVersion:1})
    const {api} = fakeApi([historical])
    controller.forceApply(api,[historical],1)
    expect(controller.projectShareableElements([historical,fresh,invalid,privateTombstone,noGeometry],ready)).toEqual([historical,fresh])
    controller.scheduleLocalBroadcast([historical,fresh,invalid],true,emit,60,ready)
    vi.advanceTimersByTime(60)
    const deleted = {...fresh,isDeleted:true,version:2}
    expect(controller.projectShareableElements([historical,deleted,invalid],()=>false)).toEqual([historical,deleted])
    controller.scheduleLocalBroadcast([historical,deleted,invalid],true,emit,60,()=>false)
    api.updateScene({elements:[historical,deleted,invalid] as SceneElements})
    controller.handleBoardAck(api,{operationId:emit.mock.calls[0][1].operationId,boardRevision:2,elements:[historical,fresh]})
    vi.advanceTimersByTime(60)
    expect(emit.mock.calls[1][0]).toContainEqual(deleted)
    expect(emit.mock.calls[1][0]).not.toContainEqual(invalid)
  })

  it('never sends a private native object on an ordinary no-op or read-only frame', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    const base = boardElement('other',1)
    const image = {...boardElement('paste',1),type:'image',fileId:null}
    const {api,scene} = fakeApi([base,image])
    controller.forceApply(api,[base],1)
    api.updateScene({elements:[base,image] as SceneElements})
    controller.scheduleLocalBroadcast([base,image],true,emit)
    vi.advanceTimersByTime(60)
    expect(emit).not.toHaveBeenCalled()
    expect(scene().find((x:any)=>x.id==='paste')).toBe(image)
    controller.scheduleLocalBroadcast([base,{...image,isDeleted:true}],false,emit)
    vi.advanceTimersByTime(60)
    expect(emit).not.toHaveBeenCalled()
  })

  it('captures only the exact origin-only native accepted additions, never co-delivered edits', () => {
    const controller = new WhiteboardSyncController()
    const initial=boardElement('peer-old',1,20),added=boardElement('public-step',1,40)
    const {api}=fakeApi([initial]),write=vi.spyOn(api,'updateScene')
    controller.applyRemoteElements(api,[initial,added],{live:true,serverVersion:1,captureAcceptedIds:['public-step']})
    expect(write.mock.calls.at(-1)?.[0].captureUpdate).toBe('immediately')
    const second=boardElement('other-step',1,80),move=boardElement('peer-old',2,75)
    controller.applyRemoteElements(api,[move,added,second],{live:true,serverVersion:2,captureAcceptedIds:['other-step']})
    expect(write.mock.calls.at(-1)?.[0].captureUpdate).toBe('never')
    controller.applyRemoteElements(api,[move,added,second],{live:true,serverVersion:2,captureAcceptedIds:['other-step']})
    expect(write.mock.calls.at(-1)?.[0].captureUpdate).toBe('never')
  })

  it('does not mark a mutation accepted when its debounce timer fires', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emitted: string[] = []
    const elements = [boardElement('a', 1)]
    controller.scheduleLocalBroadcast(elements, true, (_elements, meta) => {
      emitted.push(meta.operationId)
    }, 10)
    vi.advanceTimersByTime(20)
    expect(emitted).toHaveLength(1)
    expect(controller.getAcceptedRevision()).toBe(-1)
    const pending = controller.getPendingMutation()
    expect(pending?.operationId).toBe(emitted[0])
    expect(pending?.baseRevision).toBe(0)
  })

  it('coalesces intermediate pen points even when the previous frame is acknowledged quickly', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    const stroke = (version: number) => ({
      ...boardElement('stroke', version),
      type: 'freedraw',
      points: Array.from({ length: version }, (_, point) => [point, point]),
    })

    controller.scheduleLocalBroadcast([stroke(1)], true, emit)
    vi.advanceTimersByTime(60)
    const [, firstOperation] = emit.mock.calls[0]
    controller.scheduleLocalBroadcast([stroke(2)], true, emit)
    controller.handleBoardAck(null, {
      operationId: firstOperation.operationId,
      boardRevision: 1,
      elements: [stroke(1)],
    })
    vi.advanceTimersByTime(20)
    controller.scheduleLocalBroadcast([stroke(3)], true, emit)
    vi.advanceTimersByTime(39)
    expect(emit).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls[1][0]).toEqual([stroke(3)])
  })

  it('retries a missing acknowledgement and then sends the queued erasure', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    const stroke = { ...boardElement('stroke', 1), type: 'freedraw', points: [[0, 0], [10, 10]] }
    const erased = { ...stroke, isDeleted: true, version: 2, versionNonce: 20 }

    controller.scheduleLocalBroadcast([stroke], true, emit)
    vi.advanceTimersByTime(60)
    const [, original] = emit.mock.calls[0]
    controller.scheduleLocalBroadcast([erased], true, emit)
    const { api } = fakeApi([erased])
    vi.advanceTimersByTime(2000)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls[1][0]).toEqual([stroke])
    expect(emit.mock.calls[1][1]).toEqual(original)
    controller.handleBoardAck(api, {
      operationId: original.operationId,
      boardRevision: 1,
      elements: [stroke],
    })
    vi.advanceTimersByTime(60)
    expect(emit).toHaveBeenCalledTimes(3)
    const [elements, deletion] = emit.mock.calls[2]
    expect(elements).toEqual([erased])
    expect(deletion.operationId).not.toBe(original.operationId)
    controller.handleBoardAck(api, {
      operationId: deletion.operationId,
      boardRevision: 2,
      elements: [erased],
    })
    vi.advanceTimersByTime(2000)
    expect(emit).toHaveBeenCalledTimes(3)
  })

  it('cancels both a retry and queued ink after an authoritative clear', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    controller.scheduleLocalBroadcast([boardElement('stroke', 1)], true, emit)
    vi.advanceTimersByTime(60)
    const operationId = emit.mock.calls[0][1].operationId
    controller.scheduleLocalBroadcast([boardElement('stroke', 2)], true, emit)
    const { api, scene } = fakeApi([boardElement('stroke', 2)])
    controller.applyAuthoritativeReset(api, [], 4)
    vi.advanceTimersByTime(6000)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(controller.hasPendingWork()).toBe(false)
    expect(controller.handleBoardAck(api, {
      operationId, boardRevision: 1, elements: [boardElement('stroke', 1)],
    }).matched).toBe(false)
    expect(scene()).toEqual([])
    expect(controller.getAcceptedRevision()).toBe(4)
  })

  it('retransmits the original envelope after reconnect, including the initial edit kind', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    controller.scheduleLocalBroadcast([boardElement('a', 1, 20)], true, emit, 10)
    vi.advanceTimersByTime(20)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit.mock.calls[0][1].kind).toBe('edit')
    controller.retransmitPending()
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls[1]).toEqual(emit.mock.calls[0])

    const { api, scene } = fakeApi([boardElement('a', 1, 20)])
    const outcome = controller.handleBoardAck(api, {
      operationId: emit.mock.calls[0][1].operationId,
      boardRevision: 1,
      applied: true,
      duplicate: false,
      mode: 'merge',
      changedIds: ['a'],
      conflictIds: [],
      elements: [boardElement('a', 1, 20)],
    })
    expect(outcome.matched).toBe(true)
    expect(outcome.applied).toBe(true)
    expect(controller.getAcceptedRevision()).toBe(1)
    expect(controller.getPendingMutation()).toBeNull()
    expect(scene()[0]).toMatchObject({ id: 'a', x: 20 })
  })

  it('fences old acknowledgement and debounce clocks until the matching new transport is ready', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    controller.scheduleLocalBroadcast([boardElement('stroke', 1, 20)], true, emit, 10)
    vi.advanceTimersByTime(20)
    expect(emit).toHaveBeenCalledTimes(1)
    const original = emit.mock.calls[0]
    controller.pauseTransport()
    controller.scheduleLocalBroadcast([boardElement('stroke', 2, 40)], true, emit, 10)
    vi.advanceTimersByTime(6000)
    expect(controller.retransmitPending()).toBe(false)
    expect(emit).toHaveBeenCalledTimes(1)
    controller.pauseTransport() // another connection ended before its joining snapshot/receipt settled
    vi.advanceTimersByTime(6000)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(controller.resumeTransport()).toBe(true)
    expect(emit.mock.calls[1]).toEqual(original)
    // The normal same-socket retry is still armed on the ready generation.
    vi.advanceTimersByTime(2000)
    expect(emit.mock.calls[2]).toEqual(original)
    const { api } = fakeApi([boardElement('stroke', 2, 40)])
    controller.handleBoardAck(api,{operationId:original[1].operationId, boardRevision:1,
      elements:[boardElement('stroke',1,20)], applied:true, duplicate:true})
    vi.advanceTimersByTime(60)
    expect(emit).toHaveBeenCalledTimes(4)
    expect(emit.mock.calls[3][1].operationId).not.toEqual(original[1].operationId)
  })

  it('never sends queued edits before an initial snapshot is ready, nor resurrects discarded or closed scope', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emit = vi.fn<(elements: SceneElements, meta: BoardMutationMeta) => void>()
    controller.pauseTransport()
    controller.scheduleLocalBroadcast([boardElement('stroke', 1)], true, emit, 10)
    vi.advanceTimersByTime(6000)
    expect(emit).not.toHaveBeenCalled()
    controller.discardLocalChanges()
    controller.resumeTransport(undefined,false)
    vi.advanceTimersByTime(6000)
    expect(emit).not.toHaveBeenCalled()
    controller.pauseTransport()
    controller.scheduleLocalBroadcast([boardElement('different',1)], true, emit, 10)
    controller.dispose()
    vi.advanceTimersByTime(6000)
    expect(emit).not.toHaveBeenCalled()
    expect(controller.retransmitPending()).toBe(false)
  })

  it('retains an explicit conflict when the server rejects a same-element edit', () => {
    const controller = new WhiteboardSyncController()
    const { api } = fakeApi()
    const sent: Array<{ operationId: string; baseRevision: number }> = []
    vi.useFakeTimers()
    controller.scheduleLocalBroadcast([boardElement('a', 1, 99)], true, (_els, meta) => {
      sent.push(meta)
    }, 0)
    vi.advanceTimersByTime(5)
    controller.retransmitPending()
    const operationId =
      controller.getPendingMutation()?.operationId ?? sent[0]?.operationId
    expect(operationId).toBeTruthy()
    const conflict = controller.handleBoardAck(api, {
      operationId: operationId!,
      boardRevision: 2,
      applied: false,
      duplicate: false,
      mode: 'merge',
      changedIds: [],
      conflictIds: ['a'],
      elements: [boardElement('a', 2, 5)],
    })
    expect(conflict.conflict?.kind).toBe('conflict')
    expect(conflict.conflict?.conflictIds).toContain('a')
    expect(controller.getConflict()?.conflictIds).toContain('a')
    expect(controller.getAcceptedRevision()).toBe(2)
  })

  it('ignores an ack for an operation that is no longer outstanding', () => {
    const controller = new WhiteboardSyncController()
    const { api } = fakeApi()
    const outcome = controller.handleBoardAck(api, {
      operationId: 'stale-op',
      boardRevision: 9,
      applied: true,
      duplicate: true,
      mode: 'merge',
      changedIds: [],
      conflictIds: [],
      elements: [],
    })
    expect(outcome.matched).toBe(false)
    expect(controller.getAcceptedRevision()).toBe(-1)
  })

  it('fingerprints geometry per element instead of summing element versions', () => {
    const before = boardElement('a', 1, 0)
    const moved = { ...boardElement('a', 1, 0), x: 75 }
    expect(elementFingerprint(before)).not.toBe(elementFingerprint(moved))
    expect(sceneFingerprint([before, boardElement('b', 1, 0)])).not.toBe(
      sceneFingerprint([moved, boardElement('b', 1, 0)]),
    )
    expect(changedElementIdsSince([moved, boardElement('b', 1, 0)], [before, boardElement('b', 1, 0)])).toEqual(['a'])
  })

  it('broadcasts a geometry move even when the aggregate scene version is unchanged', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emitted: Array<{ elements: any[]; meta: any }> = []
    const emit = (elements: any, meta: any) => emitted.push({ elements: [...elements], meta })
    controller.scheduleLocalBroadcast(
      [boardElement('a', 1, 0), boardElement('b', 1, 0)],
      true,
      emit,
      10,
    )
    vi.advanceTimersByTime(20)
    controller.handleBoardAck(null, {
      operationId: emitted[0].meta.operationId,
      boardRevision: 1,
      applied: true,
      duplicate: false,
      mode: 'merge',
      changedIds: ['a', 'b'],
      conflictIds: [],
      elements: [boardElement('a', 1, 0), boardElement('b', 1, 0)],
    })
    // Same version sum (1 + 1) as the accepted scene, different geometry.
    controller.scheduleLocalBroadcast(
      [boardElement('a', 1, 40), boardElement('b', 1, 0)],
      true,
      emit,
      10,
    )
    vi.advanceTimersByTime(20)
    expect(emitted).toHaveLength(2)
    expect(emitted[1].meta.changedElementIds).toEqual(['a'])
    expect(emitted[1].elements.find((element) => element.id === 'a').x).toBe(40)
  })

  it('broadcasts a move that mutates the live Excalidraw element objects in place', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emitted: Array<{ elements: any[]; meta: any }> = []
    const emit = (elements: any, meta: any) => emitted.push({ elements: [...elements], meta })
    const { api, scene } = fakeApi()
    controller.applyRemoteElements(api, [boardElement('a', 1, 0)], { live: true })
    vi.advanceTimersByTime(1)

    // Excalidraw's drag mutates the scene's element object in place
    // (`mutateElement`), bumping x/version without replacing the object.
    const live = scene()[0] as any
    live.x = 80
    live.version = 2
    controller.scheduleLocalBroadcast(scene() as never, true, emit, 10)
    vi.advanceTimersByTime(20)

    expect(emitted).toHaveLength(1)
    expect(emitted[0].meta.changedElementIds).toEqual(['a'])
    expect(emitted[0].elements.find((element) => element.id === 'a').x).toBe(80)
  })

  it('broadcasts a local finalize frame that lands during the remote-apply gate', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emitted: Array<{ elements: any[]; meta: any }> = []
    const emit = (elements: any, meta: any) => emitted.push({ elements: [...elements], meta })
    const { api, scene } = fakeApi()
    controller.applyRemoteElements(api, [boardElement('a', 1, 0)], { live: true })
    // The echo of the remote write inside the same tick stays silent.
    controller.scheduleLocalBroadcast(scene() as never, true, emit, 10)
    vi.advanceTimersByTime(20)
    expect(emitted).toHaveLength(0)

    controller.applyRemoteElements(api, [boardElement('a', 1, 0)], { live: true })
    // A pointerup finalize mutation arrives before the 0 ms gate timer fires.
    const live = scene()[0] as any
    live.x = 120
    live.version = 3
    controller.scheduleLocalBroadcast(scene() as never, true, emit, 10)
    vi.advanceTimersByTime(20)
    expect(emitted).toHaveLength(1)
    expect(emitted[0].meta.changedElementIds).toEqual(['a'])
    expect(emitted[0].elements.find((element) => element.id === 'a').x).toBe(120)
  })

  it('keeps an accepted newer element and merges an independent local creation (C-02)', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const emitted: Array<{ elements: any[]; meta: any }> = []
    const emit = (elements: any, meta: any) => emitted.push({ elements: [...elements], meta })
    controller.scheduleLocalBroadcast([boardElement('a', 1, 0)], true, emit, 10)
    vi.advanceTimersByTime(20)
    controller.handleBoardAck(null, {
      operationId: emitted[0].meta.operationId,
      boardRevision: 1,
      applied: true,
      duplicate: false,
      mode: 'merge',
      changedIds: ['a'],
      conflictIds: [],
      // Another writer moved A to v2 while this client still holds v1 locally.
      elements: [boardElement('a', 2, 80)],
    })
    controller.scheduleLocalBroadcast(
      [boardElement('a', 1, 0), boardElement('b', 1, 0)],
      true,
      emit,
      10,
    )
    vi.advanceTimersByTime(20)
    expect(emitted).toHaveLength(2)
    const sentA = emitted[1].elements.find((element) => element.id === 'a')
    const sentB = emitted[1].elements.find((element) => element.id === 'b')
    expect(sentA).toMatchObject({ version: 2, x: 80 })
    expect(sentB).toMatchObject({ id: 'b' })
    expect(emitted[1].meta.changedElementIds).toEqual(['b'])
  })

  it('still promotes a deliberate local undo of a touched element above the accepted version', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const { api } = fakeApi([boardElement('a', 1, 0)])
    const emitted: Array<{ elements: any[]; meta: any }> = []
    const emit = (elements: any, meta: any) => emitted.push({ elements: [...elements], meta })
    controller.scheduleLocalBroadcast([boardElement('a', 1, 0)], true, emit, 10)
    vi.advanceTimersByTime(20)
    controller.handleBoardAck(api, {
      operationId: emitted[0].meta.operationId,
      boardRevision: 1,
      applied: true,
      duplicate: false,
      mode: 'merge',
      changedIds: ['a'],
      conflictIds: [],
      elements: [boardElement('a', 2, 80)],
    })
    vi.advanceTimersByTime(1)
    // The user undoes back to the older local snapshot (version 1, x 0).
    controller.scheduleLocalBroadcast([boardElement('a', 1, 0)], true, emit, 10)
    vi.advanceTimersByTime(20)
    expect(emitted).toHaveLength(2)
    const promoted = emitted[1].elements.find((element) => element.id === 'a')
    expect(promoted.version).toBeGreaterThan(2)
    expect(promoted.x).toBe(0)
    expect(emitted[1].meta.changedElementIds).toEqual(['a'])
  })
})
