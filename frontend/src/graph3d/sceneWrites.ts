import { withNextRevision } from './editorModel.ts'
import type { Scene3DSpec } from './spec.ts'
import { sameGraphContent } from '../store/graphHistory.ts'
import { graphRevisionOf, isScene3DSpec, type AnyGraphSpec } from '../types/graph.ts'

/**
 * Compare against the current revision's committed scene, never against a
 * slider/bound preview which may already show the user's intentional edit.
 * Without a matching committed baseline, keep the normal guarded write:
 * guessing that a draft is a no-op could silently drop a real change.
 */
export function prepareScene3DCommit(
  visible: Scene3DSpec,
  candidate: Scene3DSpec,
  committed: AnyGraphSpec | null | undefined,
  userId: string,
  now?: string,
): { before: Scene3DSpec; next: Scene3DSpec; baseRevision: number } | null {
  const baseRevision = graphRevisionOf(visible)
  const baseline = committed && isScene3DSpec(committed) && committed.id === visible.id
    && graphRevisionOf(committed) === baseRevision ? committed : null
  if (baseline && sameGraphContent(baseline, candidate)) return null
  return {
    before: baseline ?? visible,
    next: withNextRevision(candidate, baseRevision, userId, now),
    baseRevision,
  }
}

interface SceneWrite {
  graphId: string
  spec: Scene3DSpec
  baseRevision: number
}

interface SceneReceipt {
  graphId: string
  revision: number
  applied: boolean
}

/**
 * Fallback when server canonicalization still yields a no-op. A retry of a
 * real write may also say applied=false, but then its ACK revision is already
 * at least base + 1. Only correct the exact latest speculative revision, never
 * a subsequent local edit, a newer room copy, or an unmatched/duplicate ACK.
 */
export function sceneNoopAckRevision(
  write: SceneWrite,
  receipt: SceneReceipt,
  latest: AnyGraphSpec | null | undefined,
  knownRoomCopy: AnyGraphSpec | null | undefined,
): number | null {
  if (receipt.applied || receipt.revision !== write.baseRevision ||
      receipt.graphId !== write.graphId || write.spec.id !== write.graphId ||
      !latest || !isScene3DSpec(latest) || latest.id !== write.graphId ||
      graphRevisionOf(latest) !== write.baseRevision + 1 ||
      !sameGraphContent(latest, write.spec) ||
      (knownRoomCopy && graphRevisionOf(knownRoomCopy) > receipt.revision)) return null
  return receipt.revision
}
