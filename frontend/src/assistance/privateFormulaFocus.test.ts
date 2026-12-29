import {describe,expect,it,vi} from 'vitest'
import {deferPrivateFormulaFocus} from './privateFormulaFocus.ts'
function fixture(){
  const origin={},body={},other={},listeners=new Map<string,Set<(e:Event)=>void>>()
  let callback:FrameRequestCallback|undefined,current=true
  const view={requestAnimationFrame:(cb:FrameRequestCallback)=>{callback=cb;return 1},cancelAnimationFrame:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn()}
  const doc={activeElement:origin as unknown,body,visibilityState:'visible',defaultView:view,addEventListener:(name:string,fn:(e:Event)=>void)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name)!.add(fn)},removeEventListener:(name:string,fn:(e:Event)=>void)=>listeners.get(name)?.delete(fn)}
  const target={isConnected:true,focus:vi.fn()}
  const host={ownerDocument:doc,isConnected:true,contains:vi.fn((n)=>n===target)}
  const cancel=deferPrivateFormulaFocus(host as unknown as HTMLElement,()=>target as unknown as HTMLElement,()=>current)
  return {doc,host,target,view,origin,body,other,listeners,cancel,run:()=>callback?.(1),emit:(name:string,eventTarget:unknown=other,trusted=true)=>{for(const listener of [...listeners.get(name)??[]])listener({isTrusted:trusted,target:eventTarget} as Event)},invalidate:()=>{current=false}}
}
describe('private one-frame formula focus handoff',()=>{
  it('still focuses the newly mounted formula if the originating action was removed and no user action intervenes',()=>{const f=fixture();f.doc.activeElement=f.body;f.run();expect(f.target.focus).toHaveBeenCalledOnce()})
  it('never steals focus from a deliberately selected bound/variable control before the next frame',()=>{const f=fixture();f.doc.activeElement=f.other;f.emit('focusin');f.run();expect(f.target.focus).not.toHaveBeenCalled()})
  it.each(['pointerdown','keydown','touchstart'])('retires even an already queued focus callback on later trusted %s',name=>{const f=fixture();f.emit(name);f.doc.activeElement=f.body;f.run();expect(f.target.focus).not.toHaveBeenCalled();expect([...f.listeners.values()].every(s=>s.size===0)).toBe(true)})
  it('checks generation/current session, connected target, visibility and explicit retirement',()=>{
    const a=fixture();a.invalidate();a.run();const b=fixture();b.target.isConnected=false;b.run();const c=fixture();c.doc.visibilityState='hidden';c.emit('visibilitychange');c.run();const d=fixture();d.cancel();d.run();
    for(const f of [a,b,c,d])expect(f.target.focus).not.toHaveBeenCalled()
  })
  it('does not mistake the originating click or an unrelated untrusted pointer for a new user action',()=>{const f=fixture();f.emit('pointerdown',f.origin,false);f.run();expect(f.target.focus).toHaveBeenCalledOnce();expect([...f.listeners.values()].every(s=>s.size===0)).toBe(true)})
})
