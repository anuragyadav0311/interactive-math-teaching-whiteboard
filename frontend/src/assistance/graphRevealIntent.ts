/** One explicit private graph reveal. Never grants a renderer lease or changes the board. */
export interface GraphRevealIntent {
  bind:(jobId:string)=>void
  reveal:(jobId:string,target:HTMLElement)=>boolean
  cancel:()=>void
}
export function graphRevealDelta(target:{top:number;bottom:number},clip:{top:number;bottom:number},header=0){
  const top=clip.top+Math.max(0,header),bottom=clip.bottom
  if(bottom<=top)return 0
  // If the sheet is shorter than the graph, expose its beginning below the
  // sticky heading. Otherwise reveal only the obscured edge, not the page.
  if(target.bottom-target.top>bottom-top)return target.top-top
  if(target.top<top)return target.top-top
  if(target.bottom>bottom)return target.bottom-bottom
  return 0
}
export function createGraphRevealIntent(host:HTMLElement,origin:HTMLElement,stillCurrent:()=>boolean):GraphRevealIntent{
  const document=host.ownerDocument,initialFocus=document.activeElement,view=document.defaultView
  let pending=true,expectedJob:string|null=null
  const inputEvents=['pointerdown','keydown','wheel','touchstart'] as const
  const cleanup=()=>{for(const name of inputEvents)document.removeEventListener(name,cancelOnInput,true);document.removeEventListener('visibilitychange',cancelWhenHidden);view?.removeEventListener('resize',cancel)}
  const cancel=()=>{if(pending){pending=false;cleanup()}}
  const cancelOnInput=(event:Event)=>{if(event.isTrusted)cancel()}
  const cancelWhenHidden=()=>{if(document.visibilityState==='hidden')cancel()}
  for(const name of inputEvents)document.addEventListener(name,cancelOnInput,{capture:true,passive:true})
  document.addEventListener('visibilitychange',cancelWhenHidden)
  view?.addEventListener('resize',cancel)
  return {
    bind(jobId){if(pending&&!expectedJob&&stillCurrent())expectedJob=jobId;else if(!stillCurrent())cancel()},
    reveal(jobId,target){
      if(!pending||!expectedJob||jobId!==expectedJob)return false
      cancel() // consume before any focus/scroll effects, including StrictMode remounts
      if(!stillCurrent()||!host.isConnected||!target.isConnected||!host.contains(target)||document.visibilityState==='hidden')return false
      const focus=document.activeElement
      if(focus&&focus!==document.body&&focus!==initialFocus&&focus!==origin)return false
      const inspector=target.closest<HTMLElement>('.workspace-inspector')
      if(!inspector||!inspector.contains(host))return false
      // The bounded AI frame scrolls its existing content panel; its
      // title/tabs sit outside that clip. Keep the legacy outer-aside path
      // for an inspector without such a containing panel.
      const panel=target.closest<HTMLElement>('.workspace-inspector-panel')
      const scroller=panel&&inspector.contains(panel)&&panel.contains(target)?panel:inspector
      const rect=scroller.getBoundingClientRect(),top=rect.top+scroller.clientTop,bottom=top+scroller.clientHeight
      const header=scroller===inspector?inspector.querySelector<HTMLElement>('.workspace-inspector-head')?.getBoundingClientRect():undefined
      const sticky=header?Math.max(0,Math.min(bottom,header.bottom)-top):0
      const delta=graphRevealDelta(target.getBoundingClientRect(),{top,bottom},sticky)
      if(delta)scroller.scrollTop+=delta
      // If the teacher was using the graph action, transfer focus into its
      // native preview. An unrelated focus target is never replaced.
      if(initialFocus===origin)target.focus({preventScroll:true})
      return true
    },
    cancel,
  }
}
