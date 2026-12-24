import { isGraphSpec, isScene3DSpec, type AnyGraphSpec, type GraphSpec, type GraphView } from '../types/graph.ts'
import type { Scene3DSpec, SceneCamera } from '../graph3d/spec.ts'
import { canonicalData } from './lessonIdentity.ts'

export interface PresentedSceneCamera {
  camera: SceneCamera
  nonce: number
  preview?: boolean
  /** The canonical presentation revision the temporary preview was based on. */
  presentationBase?: number
}

function exactCamera(a: SceneCamera, b: SceneCamera): boolean {
  return a.projection === b.projection && a.fov === b.fov &&
    [a.position,a.target,a.up].every((v,index) => v.every((n,axis) => n === [b.position,b.target,b.up][index][axis]))
}

/** A confirmed unchanged pose is not an editable graph mutation. It can still
 * retract a temporary same-base preview (e.g. drawing interrupts a preset at
 * the pose that was already saved). Only the exact stored pose and matching
 * preview base are authoritative; old, future, mismatching and duplicate
 * receipts must not revive or overwrite another preview. */
export function retractSameRevisionScenePreview(
  graph: Scene3DSpec,
  previous: PresentedSceneCamera | undefined,
  camera: SceneCamera,
  presentationRevision: number,
): PresentedSceneCamera | undefined {
  if (!previous?.preview || previous.presentationBase !== presentationRevision ||
      (graph.presentationRevision??0) !== presentationRevision || !graph.presentationCamera ||
      !exactCamera(graph.presentationCamera,camera)) return previous
  return {camera:graph.presentationCamera,nonce:previous.nonce+1,preview:false}
}

/** The same no-op settlement also exists for a 2D teaching window: the
 * explicit Fit action can return to the exact canonical view before the
 * throttled preview's settle, without incrementing its presentation revision. */
export function canRetractSameRevisionGraphPreview(
  graph: GraphSpec, previousBase: number | undefined, view: GraphView, revision: number,
): boolean {
  return previousBase===revision && (graph.presentationRevision??0)===revision &&
    graph.presentationView!==undefined && canonicalData(graph.presentationView)===canonicalData(view)
}

/** Keep the newest settled presentation without using it as a content revision.
 * Called only after the room and graph lifecycle have admitted the content. */
export function keepTeachingPose<T extends AnyGraphSpec>(known: AnyGraphSpec | undefined, incoming: T): T {
  if (!known || known.id !== incoming.id || known.kind !== incoming.kind) return incoming
  if (isGraphSpec(known) && isGraphSpec(incoming) &&
      (known.presentationRevision ?? 0) > (incoming.presentationRevision ?? 0)) {
    return {...incoming, presentationView: known.presentationView, presentationRevision: known.presentationRevision}
  }
  if (isScene3DSpec(known) && isScene3DSpec(incoming) &&
      (known.presentationRevision ?? 0) > (incoming.presentationRevision ?? 0)) {
    return {...incoming, presentationCamera: known.presentationCamera, presentationRevision: known.presentationRevision}
  }
  return incoming
}
// Camera/viewport samples never enter graph history. A burst has bounded live
// frames and one server-acknowledged resting pose, scoped to its socket/graph.
type Publisher = { last: number; timer: ReturnType<typeof setTimeout>; finish: () => void }
export class TeachingViews {
  private active = new Map<string, Publisher>()
  offer(key: string, send: (settled: boolean) => void) {
    const now = Date.now()
    const prior = this.active.get(key)
    if (prior) clearTimeout(prior.timer)
    const preview = !prior || now - prior.last >= 180
    const finish = () => { this.cancel(key); send(true) }
    this.active.set(key, {
      last: preview ? now : prior.last, timer: setTimeout(finish, 360), finish,
    })
    if (preview) send(false)
  }
  cancel(key: string) {
    const pending = this.active.get(key)
    if (pending) clearTimeout(pending.timer)
    this.active.delete(key)
  }
  clear() { for (const key of this.active.keys()) this.cancel(key) }
}
