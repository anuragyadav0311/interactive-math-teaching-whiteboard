import {useEffect,useRef,useState} from 'react'
import type {PrivateCapabilities} from './client.ts'
import type {WorkspaceForm} from './workspaceIntent.ts'
import {operationLabels} from './workspaceIntent.ts'
import {type SemanticProposal,proposalToForm,reasonText,validSemanticText} from './semanticProblem.ts'

export interface SemanticRoute{
  label:string;destination:'device'|'hosted'|'server';key:string
  interpret:(text:string,signal:AbortSignal)=>Promise<SemanticProposal>
}
interface Props{initialText:string;route:SemanticRoute|null;capabilities:PrivateCapabilities;isCurrent:()=>boolean;onAccept:(form:WorkspaceForm)=>void;onClose:()=>void;onSettings:()=>void}
export default function SemanticProblemPanel({initialText,...props}:Props){
  const [text,setText]=useState(initialText)
  // A changed destination retires the entire attempt (abort on unmount),
  // but retains the teacher's original local question for fresh consent.
  return <SemanticAttempt key={props.route?.key??'disconnected'} {...props} text={text} setText={setText}/>
}
function SemanticAttempt({text,setText,route,capabilities,isCurrent,onAccept,onClose,onSettings}:Omit<Props,'initialText'>&{text:string;setText:(value:string)=>void}){
  const [consent,setConsent]=useState(false),[busy,setBusy]=useState(false)
  const [review,setReview]=useState<SemanticProposal|null>(null),[notice,setNotice]=useState(''),[confirmed,setConfirmed]=useState(false)
  const active=useRef<AbortController|null>(null),current=useRef(isCurrent),alive=useRef(true),reviewRegion=useRef<HTMLElement>(null)
  useEffect(()=>{current.current=isCurrent},[isCurrent])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort()}},[])
  useEffect(()=>{if(!review)return;reviewRegion.current?.focus();const timer=setTimeout(()=>{setReview(null);setConfirmed(false);setNotice('Private interpretation expired. Request a new review if needed.')},5*60_000);return()=>clearTimeout(timer)},[review])
  const reset=()=>{active.current?.abort();active.current=null;setBusy(false);setConsent(false);setReview(null);setConfirmed(false);setNotice('')}
  const begin=async()=>{
    if(active.current||busy||!route||!consent||!validSemanticText(text)||!current.current())return
    const controller=new AbortController();active.current=controller;setBusy(true);setReview(null);setConfirmed(false);setConsent(false);setNotice('')
    const source=text
    try{
      const proposal=await route.interpret(source,controller.signal)
      if(alive.current&&active.current===controller&&!controller.signal.aborted&&current.current())setReview(proposal)
    }catch{
      if(alive.current&&active.current===controller&&!controller.signal.aborted)setNotice('The approved reader could not extract this problem. Review or enter the formula manually; no calculation was made.')
    }finally{if(active.current===controller){active.current=null;if(alive.current)setBusy(false)}}
  }
  let form:WorkspaceForm|null=null
  if(review?.disposition==='proposed'){try{form=proposalToForm(review,capabilities)}catch{/* Unsupported capability; manual route remains. */}}
  const domain=form?.domain==='interval'?(form.lowerClosed?'[':'(')+form.lower+', '+form.upper+(form.upperClosed?']':')'):form?.domain==='halfline'?(form.side==='lower'?(form.closed?'≥ ':'> '):(form.closed?'≤ ':'< '))+form.bound:form?.domain==='reals'?'Real numbers':'Not specified — choose before checking'
  return <section className="assist-form assist-reading assist-word-problem" aria-label="Word problem interpretation">
    <header><h3>Interpret a word problem</h3><p className="workspace-inspector-note">Extract a formula and goal, then review and check them. No AI answer or automatic graph.</p></header>
    <label>Question text<textarea aria-label="Question text" rows={4} wrap="soft" maxLength={2000} value={text} spellCheck={false} autoComplete="off" onChange={e=>{reset();setText(e.target.value)}} placeholder="e.g. Find the real solutions of x^2 + 3*x - 4 = 0."/></label>
    {route?<><p className="workspace-inspector-note"><strong>{route.label}</strong> · {route.destination==='device'?'this device only':route.destination==='hosted'?'approved hosted API':'InkPlot server-local runtime'}. Only this question text is sent for extraction; remove names or unrelated details.</p>
      <label className="assist-check"><input type="checkbox" checked={consent} disabled={!validSemanticText(text)||busy} onChange={e=>setConsent(e.target.checked)}/>I approve sending this reviewed question for interpretation, not for solving.</label>
      <button type="button" disabled={busy||!consent||!validSemanticText(text)} className="workspace-inspector-action is-primary" onClick={()=>void begin()}>{busy?'Preparing interpretation…':'Interpret question'}</button>
    </>:<div className="assist-note"><p>No approved semantic model selected, or word-problem permission is off. Built-in exact tools still work.</p><button type="button" className="workspace-inspector-action" onClick={onSettings}>Open AI settings</button></div>}
    {busy?<button type="button" className="workspace-inspector-action" onClick={reset}>Cancel interpretation</button>:null}
    {notice?<p className="assist-note" role="status">{notice}</p>:null}
    {review?<section className="assist-reading" ref={reviewRegion} tabIndex={-1} aria-label="Unconfirmed word-problem reading">
      <span className="assist-badge">Unconfirmed proposal</span>
      <p role="status">{reasonText[review.reason]}</p>
      {form?<><code>{review.formula}</code><dl><dt>Goal</dt><dd>{operationLabels[form.operation]}</dd><dt>Variable</dt><dd>{form.variables||'None'}</dd><dt>Domain</dt><dd>{domain}</dd>{form.point?<><dt>Evaluation point</dt><dd>{form.point}</dd></>:null}</dl>
        <details className="assist-reader-details"><summary>Source evidence</summary><ul>{review.evidence.map(q=><li key={q}>{q}</li>)}</ul></details>
        <p className="workspace-inspector-note">Compare signs, quantities and constraints with your question. Units and real-world assumptions are not certified by the algebra checker. Correct missing details manually. Graphs are only built by the native verifier.</p>
        <label className="assist-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed the proposed formula and constraints against my question.</label>
        <button type="button" disabled={!confirmed} className="workspace-inspector-action is-primary" onClick={()=>{if(confirmed&&form&&current.current())onAccept(form)}}>Edit in exact maths tools</button>
      </>:review.disposition==='proposed'?<p>The proposed operation is not currently enabled. Use the exact tools manually.</p>:null}
    </section>:null}
    <button type="button" className="workspace-inspector-action" onClick={onClose}>Back to explicit maths tools</button>
  </section>
}
