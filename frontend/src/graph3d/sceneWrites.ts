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

/**
 * Applied receipts acknowledge the exact submitted scene at base + 1. A
 * stale reply can already have restored the old room copy on this tab before
 * that receipt arrives. Restore the accepted scene only over that unchanged
 * copy, never over a later committed edit, live preview, or newer room state.
 */
export function reconcileAppliedSceneAck(
  write: SceneWrite,
  receipt: SceneReceipt,
  visible: AnyGraphSpec | null | undefined,
  latest: AnyGraphSpec | null | undefined,
  known: AnyGraphSpec | null | undefined,
): { accepted: Scene3DSpec; restoreFrom: Scene3DSpec | null } | null {
  if (!receipt.applied || !write.spec.meta || receipt.revision !== write.baseRevision + 1 ||
      receipt.graphId !== write.graphId || write.spec.id !== write.graphId ||
      !visible || !isScene3DSpec(visible) || visible.id !== write.graphId) return null
  const knownRevision = known ? graphRevisionOf(known) : -1
  if (knownRevision > receipt.revision ||
      (known && knownRevision === receipt.revision && !sameGraphContent(known, write.spec))) return null
  const accepted = { ...write.spec, meta: { ...write.spec.meta, revision: receipt.revision } }
  const visibleRevision = graphRevisionOf(visible)
  const restoreFrom = visibleRevision < receipt.revision && latest && isScene3DSpec(latest) &&
    graphRevisionOf(latest) === visibleRevision && sameGraphContent(latest, visible)
    ? visible : null
  return { accepted, restoreFrom }
}
