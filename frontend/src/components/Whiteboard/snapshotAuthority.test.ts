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
import { WhiteboardSyncController } from './whiteboardSync.ts'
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

  it('retransmits the same operation id after reconnect, then accepts on ack', () => {
    vi.useFakeTimers()
    const controller = new WhiteboardSyncController()
    const sent: Array<{ operationId: string; kind?: string; baseRevision: number }> = []
    const emit = (_elements: unknown, meta: { operationId: string; kind?: string; baseRevision: number }) => {
      sent.push(meta)
    }
    controller.scheduleLocalBroadcast([boardElement('a', 1, 20)], true, emit, 10)
    vi.advanceTimersByTime(20)
    expect(sent).toHaveLength(1)
    controller.retransmitPending()
    expect(sent).toHaveLength(2)
    expect(sent[1].operationId).toBe(sent[0].operationId)
    expect(sent[1].kind).toBe('reconnect')
    expect(sent[1].baseRevision).toBe(sent[0].baseRevision)

    const { api, scene } = fakeApi([boardElement('a', 1, 20)])
    const outcome = controller.handleBoardAck(api, {
      operationId: sent[0].operationId,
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
})
