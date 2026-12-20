import { describe, expect, it } from 'vitest'
import { createDefaultScene3D } from '../graph3d/spec.ts'
import { roomHasRecoveryMath, type RecoveryMath } from './recoveryMath.ts'

function fixture(): RecoveryMath {
  return {
    equations: [{ id: 'eq-1', type: 'equation', latex: 'x^2', x: 1, y: 2, scale: 1, rotation: 0 }],
    graphs: [createDefaultScene3D()],
    graphAnnotations: [{
      id: 'mark-1', graphId: 'graph-1', schemaVersion: 2, coordinateSpace: 'scene-screen',
      kind: 'pen', authorId: 'writer', authorName: 'Writer', color: '#2255ee', width: 2,
      points: [[0.1, 0.2], [0.3, 0.4]], createdAt: 'then',
    }],
  }
}

describe('recovery math receipt', () => {
  it('requires every saved layer and actual content, not merely the same ids', () => {
    const local = fixture()
    expect(roomHasRecoveryMath(local, local)).toBe(true)
    expect(roomHasRecoveryMath(local, { ...local, graphAnnotations: [] })).toBe(false)
    expect(roomHasRecoveryMath(local, { ...local, equations: [{ ...local.equations[0], latex: 'x^3' }] })).toBe(false)
    const scene = createDefaultScene3D({ x: 1234 })
    expect(roomHasRecoveryMath(local, { ...local, graphs: [{ ...scene, id: local.graphs[0].id }] })).toBe(false)
  })

  it('ignores server timestamps and revisions, but preserves the author of a mark', () => {
    const local = fixture()
    const mark = local.graphAnnotations[0]
    expect(roomHasRecoveryMath(local, { ...local, graphAnnotations: [{ ...mark, revision: 99, createdAt: 'now' }] })).toBe(true)
    expect(roomHasRecoveryMath(local, { ...local, graphAnnotations: [{ ...mark, authorId: 'host' }] })).toBe(false)
  })
})
