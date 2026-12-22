import type { LessonScene } from './useLessonSync.ts'

export const layerNames = ['elements', 'equations', 'graphs', 'graphAnnotations'] as const
export type LayerName = typeof layerNames[number]

export interface RecoveryEvidence {
  epoch: string | null
  observedRevision: number | null
  lastClearRevision: number | null
  uncertainLayers?: LayerName[]
  revisions: Record<LayerName, number>
  deleted: { equations: string[]; graphs: string[]; graphAnnotations: string[] }
}

export function emptyScene(): LessonScene {
  return { elements: [], equations: [], graphs: [], graphAnnotations: [] }
}
export function hasStoredContent(scene: LessonScene): boolean {
  return layerNames.some((key) => scene[key].length > 0)
}

interface RecoveryPlan { scene: LessonScene; restore: LayerName[]; conflict: boolean }
const idOf = (value: unknown) => value && typeof value === 'object' && 'id' in value ? String(value.id) : ''

/** A receipt orders mutations only within its own epoch. An authoritative
 * empty layer wins over an older saved copy. Two nonempty copies of unknown
 * order, an unproven empty, or a later durable write require a decision. */
export function planLessonRecovery(
  live: LessonScene, stored: LessonScene | null, revision: number,
  proof: RecoveryEvidence | undefined, equal: (a: LessonScene, b: LessonScene) => boolean,
): RecoveryPlan {
  const unchanged = { scene: live, restore: [], conflict: false }
  const conflict = { scene: live, restore: [], conflict: true }
  if (!stored || revision === 0 || equal(live, stored)) return unchanged
  if (!proof?.epoch || proof.observedRevision !== revision) return conflict

  const scene = { ...live }
  const restore: LayerName[] = []
  for (const key of layerNames) {
    const active = live[key], saved = stored[key]
    if (equal({ ...emptyScene(), [key]: active }, { ...emptyScene(), [key]: saved })) continue
    if (proof.uncertainLayers?.includes(key)) return conflict
    if (proof.revisions[key] > 0 || proof.lastClearRevision !== null) continue
    if (active.length) return conflict
    const tombstones = new Set(key === 'elements' ? [] : proof.deleted[key])
    const recovered = saved.filter((item) => !tombstones.has(idOf(item)))
    Object.assign(scene, { [key]: recovered })
    if (recovered.length) restore.push(key)
  }
  const graphs = new Set(scene.graphs.map((graph) => graph.id))
  scene.graphAnnotations = scene.graphAnnotations.filter((mark) => graphs.has(mark.graphId))
  return { scene, restore, conflict: false }
}
