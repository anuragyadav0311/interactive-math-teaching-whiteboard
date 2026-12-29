/** One-frame focus handoff after explicitly re-opening the mathematical form.
 * The old unconditionally queued textarea.focus could run after the teacher
 * clicked Bound/Variables, sending their next key into the formula instead.
 * Never steal later deliberate focus or survive the current private workspace.
 */
export function deferPrivateFormulaFocus(host:HTMLElement,target:()=>HTMLElement|null,current:()=>boolean):()=>void{
  const doc=host.ownerDocument,view=doc.defaultView
  if(!view)return ()=>{}
  const origin=doc.activeElement
  let retired=false,frame:number|null=null
  const detach=()=>{
    for(const event of ['pointerdown','keydown','touchstart'])doc.removeEventListener(event,userAction,true)
    doc.removeEventListener('focusin',changedFocus,true)
    doc.removeEventListener('visibilitychange',visibility)
    view.removeEventListener('blur',cancel)
  }
  const cancel=()=>{if(retired)return;retired=true;detach();if(frame!==null)view.cancelAnimationFrame(frame)}
  const userAction=(event:Event)=>{if(event.isTrusted)cancel()}
  const changedFocus=(event:Event)=>{if(event.target!==origin&&event.target!==doc.body&&event.target!==target())cancel()}
  const visibility=()=>{if(doc.visibilityState!=='visible')cancel()}
  for(const event of ['pointerdown','keydown','touchstart'])doc.addEventListener(event,userAction,true)
  doc.addEventListener('focusin',changedFocus,true)
  doc.addEventListener('visibilitychange',visibility)
  view.addEventListener('blur',cancel)
  frame=view.requestAnimationFrame(()=>{
    // A callback can already be queued when later input cancels the lease.
    if(retired)return
    retired=true;detach()
    const next=target(),active=doc.activeElement
    if(!current()||!host.isConnected||!next?.isConnected||!host.contains(next)||doc.visibilityState!=='visible')return
    if(active&&active!==origin&&active!==doc.body&&active!==next)return
    if(active!==next)next.focus()
  })
  return cancel
}
