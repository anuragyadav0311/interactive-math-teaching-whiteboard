import { isGraphSpec, isScene3DSpec, type AnyGraphSpec } from '../types/graph.ts'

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
