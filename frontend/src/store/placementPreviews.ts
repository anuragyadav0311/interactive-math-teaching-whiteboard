// Transient, socket-scoped card geometry. No graph object, operation history,
// autosave or draft is changed until the room acknowledges a real graph edit.
import type { GraphPlacementPreview, PlacementBox } from '../services/websocket.ts'

import { motionAllowed, PRESENTATION_BLEND_MS } from './presentationMotion.ts'

type Sample = GraphPlacementPreview['payload']
type Remote = Sample & { sender: string; expires: ReturnType<typeof setTimeout>; visual: PlacementBox; frame?: number }
type Send = (sample: Sample) => void
type Gesture = {
  id: string; rev: number; key: string; box: PlacementBox; send: Send
  last: number; heartbeat: ReturnType<typeof setInterval>
}
const FRAME_MS = 160
const HEARTBEAT_MS = 1200
const EXPIRY_MS = 3500

export class PlacementPreviews {
  private tail?: ReturnType<typeof setTimeout>
  private peers = new Map<string, Remote>()
  private active: Gesture | null = null
  private changed: () => void

  constructor(changed: () => void) { this.changed = changed }

  get(id: string, revision: number) {
    if (this.active?.id === id && this.active.rev === revision) return this.active.box
    const peer = this.peers.get(id)
    return peer?.baseRevision === revision ? peer.visual : null
  }

  private sendCurrent() {
    clearTimeout(this.tail)
    this.tail = undefined
    const gesture = this.active
    if (!gesture) return
    gesture.last = Date.now()
    gesture.send({
      graphId: gesture.id, baseRevision: gesture.rev,
      operationId: gesture.key, box: gesture.box,
    })
  }

  offer(id: string, rev: number, box: PlacementBox, send: Send) {
    if (this.active?.id !== id || this.active.rev !== rev) {
      this.end(true)
      this.active = {
        id, rev, box, send, key: crypto.randomUUID(), last: -Infinity,
        heartbeat: setInterval(() => this.sendCurrent(), HEARTBEAT_MS),
      }
    }
    this.active.box = box
    const remaining = FRAME_MS - (Date.now() - this.active.last)
    if (remaining <= 0) this.sendCurrent()
    else if (!this.tail) this.tail = setTimeout(() => this.sendCurrent(), remaining)
    this.changed()
  }

  end(notify: boolean) {
    const gesture = this.active
    if (!gesture) return
    this.active = null
    clearInterval(gesture.heartbeat)
    clearTimeout(this.tail)
    this.tail = undefined
    if (notify) gesture.send({
      graphId: gesture.id, baseRevision: gesture.rev, operationId: gesture.key, box: null,
    })
    this.changed()
  }

  receive(sender: string, sample: Sample) {
    const id = sample.graphId
    const previous = this.peers.get(id)
    if (!sample.box) {
      if (previous?.sender === sender && previous.operationId === sample.operationId) {
        this.dropPeer(id)
      }
      return
    }
    if (previous) {
      clearTimeout(previous.expires)
      if (previous.frame !== undefined) cancelAnimationFrame(previous.frame)
    }
    const same = previous?.sender===sender && previous.operationId===sample.operationId && previous.baseRevision===sample.baseRevision
    const target=sample.box
    const from = same ? previous.visual : target
    const next:Remote={...sample,sender,visual:from,expires:setTimeout(()=>this.dropPeer(id),EXPIRY_MS)}
    this.peers.set(id,next)
    if(same && motionAllowed() && Object.keys(target).some(key=>target[key as keyof PlacementBox]!==from[key as keyof PlacementBox])){
      const start=performance.now()
      let last=-Infinity
      const tick=(now:number)=>{
        if(this.peers.get(id)!==next)return
        const t=Math.min(1,(now-start)/PRESENTATION_BLEND_MS)
        if(now-last>=32||t===1){
          const lerp=(key:keyof PlacementBox)=>from[key]+(target[key]-from[key])*t
          next.visual=t===1?target:{x:lerp('x'),y:lerp('y'),width:lerp('width'),height:lerp('height')}
          this.changed();last=now
        }
        next.frame=t<1?requestAnimationFrame(tick):undefined
      }
      next.frame=requestAnimationFrame(tick)
    }else{next.visual=target;this.changed()}
  }

  private dropPeer(id: string) {
    const peer = this.peers.get(id)
    if (!peer) return
    clearTimeout(peer.expires)
    if(peer.frame!==undefined)cancelAnimationFrame(peer.frame)
    this.peers.delete(id)
    this.changed()
  }

  // Only an authoritative update/deletion invalidates every preview for this graph.
  drop(id: string) {
    if (this.active?.id === id) this.end(false)
    this.dropPeer(id)
  }

  retain(senders: readonly string[]) {
    const online = new Set(senders)
    for (const [id, peer] of this.peers) if (!online.has(peer.sender)) this.dropPeer(id)
  }

  clear(sender?: string) {
    if (sender === undefined) this.end(false)
    for (const [id, peer] of this.peers) {
      if (sender === undefined || sender === peer.sender) this.dropPeer(id)
    }
  }
}
