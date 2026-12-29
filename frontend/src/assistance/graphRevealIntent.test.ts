import { describe,expect,it,vi } from 'vitest'
import { createGraphRevealIntent,graphRevealDelta } from './graphRevealIntent.ts'

function fixture(inner=false){
  const listeners=new Map<string,Set<(e:{isTrusted:boolean})=>void>>()
  const origin={},body={},other={}
  const view=new EventTarget()
  const doc={activeElement:origin as unknown,body,visibilityState:'visible',defaultView:view,addEventListener:(name:string,fn:(e:{isTrusted:boolean})=>void)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name)!.add(fn)},removeEventListener:(name:string,fn:(e:{isTrusted:boolean})=>void)=>listeners.get(name)?.delete(fn)}
  const host={ownerDocument:doc,isConnected:true,contains:vi.fn(()=>true)}
  const inspector={scrollTop:0,clientTop:0,clientHeight:300,contains:vi.fn(()=>true),getBoundingClientRect:()=>({top:100,bottom:400}),querySelector:()=>({getBoundingClientRect:()=>({bottom:140})})}
  const panel={scrollTop:0,clientTop:0,clientHeight:300,contains:vi.fn(()=>true),getBoundingClientRect:()=>({top:150,bottom:450})}
  const target={isConnected:true,closest:(selector:string)=>selector==='.workspace-inspector'?inspector:selector==='.workspace-inspector-panel'&&inner?panel:null,getBoundingClientRect:()=>({top:410,bottom:610}),focus:vi.fn()}
  let current=true
  const ticket=createGraphRevealIntent(host as unknown as HTMLElement,origin as HTMLElement,()=>current)
  return {ticket,target:target as unknown as HTMLElement,focus:target.focus,host,inspector,panel,doc,view,other,listeners,emit:(name:string,trusted=true)=>{for(const fn of listeners.get(name)??[])fn({isTrusted:trusted})},invalidate:()=>{current=false}}
}
describe('private 3D one-shot reveal',()=>{
  it('scrolls only the clipped edge and positions a taller mobile graph below the heading',()=>{
    expect(graphRevealDelta({top:920,bottom:1118},{top:120,bottom:910},40)).toBe(208)
    expect(graphRevealDelta({top:160,bottom:358},{top:120,bottom:910},40)).toBe(0)
    expect(graphRevealDelta({top:800,bottom:1000},{top:600,bottom:780},40)).toBe(160)
    expect(graphRevealDelta({top:100,bottom:200},{top:120,bottom:910},40)).toBe(-60)
  })
  it('binds an exact job, consumes only once and releases all listeners',()=>{
    const f=fixture();f.ticket.bind('plot1');expect(f.ticket.reveal('other',f.target)).toBe(false)
    expect(f.ticket.reveal('plot1',f.target)).toBe(true);expect(f.inspector.scrollTop).toBe(210)
    expect(f.focus).toHaveBeenCalledWith({preventScroll:true})
    expect(f.ticket.reveal('plot1',f.target)).toBe(false);expect(f.inspector.scrollTop).toBe(210);expect(f.focus).toHaveBeenCalledOnce()
    expect([...f.listeners.values()].every(x=>x.size===0)).toBe(true)
  })
  it('reveals inside the current bounded AI panel without scrolling the outer frame or subtracting the separate heading',()=>{
    const f=fixture(true);f.ticket.bind('plot-inner')
    expect(f.ticket.reveal('plot-inner',f.target)).toBe(true)
    expect(f.panel.scrollTop).toBe(160);expect(f.inspector.scrollTop).toBe(0)
    expect(f.focus).toHaveBeenCalledWith({preventScroll:true})
    expect(f.ticket.reveal('plot-inner',f.target)).toBe(false)
    expect(f.panel.scrollTop).toBe(160)
    const cancelled=fixture(true);cancelled.ticket.bind('cancelled');cancelled.emit('wheel')
    expect(cancelled.ticket.reveal('cancelled',cancelled.target)).toBe(false)
    expect(cancelled.panel.scrollTop).toBe(0);expect(cancelled.inspector.scrollTop).toBe(0)
  })
  it.each(['pointerdown','keydown','wheel','touchstart'])('cancels on later trusted %s',name=>{
    const f=fixture();f.ticket.bind('plot1');f.emit(name);expect(f.ticket.reveal('plot1',f.target)).toBe(false);expect(f.inspector.scrollTop).toBe(0);expect(f.focus).not.toHaveBeenCalled()
  })
  it('does not steal changed focus, stale or retired scope, or hidden tab',()=>{
    const moved=fixture();moved.ticket.bind('plot1');moved.doc.activeElement=moved.other;expect(moved.ticket.reveal('plot1',moved.target)).toBe(false)
    const stale=fixture();stale.ticket.bind('plot1');stale.invalidate();expect(stale.ticket.reveal('plot1',stale.target)).toBe(false)
    const retired=fixture();retired.ticket.bind('plot1');retired.ticket.cancel();expect(retired.ticket.reveal('plot1',retired.target)).toBe(false)
    const hidden=fixture();hidden.ticket.bind('plot1');hidden.doc.visibilityState='hidden';hidden.emit('visibilitychange');expect(hidden.ticket.reveal('plot1',hidden.target)).toBe(false)
    const resized=fixture();resized.ticket.bind('plot1');resized.view.dispatchEvent(new Event('resize'));expect(resized.ticket.reveal('plot1',resized.target)).toBe(false)
    for(const f of [moved,stale,retired,hidden,resized]){expect(f.inspector.scrollTop).toBe(0);expect(f.focus).not.toHaveBeenCalled();expect([...f.listeners.values()].every(x=>x.size===0)).toBe(true)}
  })
})
