import { describe, expect, it } from 'vitest'
import { createDefaultScene3D, type Scene3DSpec } from './spec.ts'
import { prepareScene3DCommit, sceneNoopAckRevision } from './sceneWrites.ts'

const time = '2026-12-20T00:00:00Z'

function scene(revision = 7): Scene3DSpec {
  const base = createDefaultScene3D()
  return {
    ...base,
    meta: { createdBy: 'teacher', createdAt: time, revision },
    definition: {
      ...base.definition,
      constructions: [{
        id: 'con_fixture', kind: 'volume-under', surfaceId: base.definition.objects[0].id,
        x: { min: 0, max: 1 }, y: { min: 0, max: 1 }, reference: 0, visible: true,
      }],
    },
  }
}

function moveBound(source: Scene3DSpec, value: number): Scene3DSpec {
  return {
    ...source,
    definition: {
      ...source.definition,
      constructions: source.definition.constructions?.map(construction =>
        construction.kind === 'volume-under' ? { ...construction, x: { ...construction.x, max: value } } : construction,
      ),
    },
  }
}

describe('3D graph edit preparation', () => {
  it('spends no revision on an untouched bound, reordered properties, or metadata', () => {
    const before = scene()
    const candidate = {
      ...before,
      meta: { ...before.meta!, revision: 99, updatedBy: 'changed-metadata' },
      definition: Object.fromEntries(Object.entries(before.definition).reverse()) as unknown as Scene3DSpec['definition'],
      placement: Object.fromEntries(Object.entries(before.placement).reverse()) as unknown as Scene3DSpec['placement'],
    }
    expect(prepareScene3DCommit(before, candidate, before, 'teacher', time)).toBeNull()
    expect(before.meta?.revision).toBe(7)
  })

  it('commits a real edit even when the preview already shows its final value', () => {
    const before = scene()
    const preview = moveBound(before, 2)
    const result = prepareScene3DCommit(preview, preview, before, 'teacher', time)
    expect(result).toMatchObject({
      before,
      baseRevision: 7,
      next: { id: before.id, meta: { revision: 8, createdBy: 'teacher' } },
    })
    expect(result?.next.definition.constructions).toEqual(preview.definition.constructions)
    expect(prepareScene3DCommit(preview, before, before, 'teacher')).toBeNull()
    expect(preview.meta?.revision).toBe(7)
  })

  it('does not use another revision as a comparison or lift the guarded base revision', () => {
    const before = scene()
    const newer = { ...before, meta: { ...before.meta!, revision: 21 } }
    const edit = moveBound(before, 2)
    expect(prepareScene3DCommit(edit, edit, newer, 'teacher', time)?.baseRevision).toBe(7)
    expect(prepareScene3DCommit(edit, edit, undefined, 'teacher', time)?.next.meta?.revision).toBe(8)
  })

  it('keeps intentional array changes such as the saved camera settings', () => {
    const before = scene()
    const candidate = {
      ...before, definition: {
        ...before.definition,
        camera: { ...before.definition.camera, position: [9, -8, 6] },
      },
    }
    expect(prepareScene3DCommit(before, candidate, before, 'teacher', time)?.next.definition.camera.position)
      .toEqual([9, -8, 6])
  })
})

describe('3D acknowledgement revision fallback', () => {
  const before = scene()
  const submitted = moveBound({ ...before, meta: { ...before.meta!, revision: 8 } }, 2)
  const write = { graphId: before.id, baseRevision: 7, spec: submitted }
  const noOp = { graphId: before.id, revision: 7, applied: false }

  it('corrects only a matched server no-op at the submitted base revision', () => {
    expect(sceneNoopAckRevision(write, noOp, submitted, before)).toBe(7)
    expect(sceneNoopAckRevision(write, { ...noOp, applied: true, revision: 8 }, submitted, before)).toBeNull()
    expect(sceneNoopAckRevision(write, { ...noOp, graphId: 'a-different-graph' }, submitted, before)).toBeNull()
  })

  it('does not roll back an already applied edit on a lost-ACK retransmission', () => {
    expect(sceneNoopAckRevision(write, { ...noOp, revision: 8 }, submitted, before)).toBeNull()
    expect(sceneNoopAckRevision(write, { ...noOp, revision: 9 }, submitted, before)).toBeNull()
  })

  it('does not roll back a newer local commit or a newer authoritative copy', () => {
    const newer = moveBound({ ...submitted, meta: { ...submitted.meta!, revision: 9 } }, 3)
    expect(sceneNoopAckRevision(write, noOp, newer, before)).toBeNull()
    expect(sceneNoopAckRevision(write, noOp, submitted, newer)).toBeNull()
    expect(sceneNoopAckRevision(write, noOp, moveBound(submitted, 4), before)).toBeNull()
    expect(sceneNoopAckRevision(write, noOp, undefined, before)).toBeNull()
  })
})
