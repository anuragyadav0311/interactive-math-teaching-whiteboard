import {axisGuidance,type QuestionSourceKind,createQuestionLineage,type QuestionLineage} from './questionLineage.ts'
import {useEffect,useRef,useState} from 'react'
import type {PrivateCapabilities} from './client.ts'
import type {WorkspaceForm} from './workspaceIntent.ts'
import {initialForm,operationLabels} from './workspaceIntent.ts'
import {decodeSemanticProposal,type SemanticProposal,proposalToForm,reasonText,validSemanticText} from './semanticProblem.ts'
import {isExplicitMath,verifySourceMeaning,type MeaningSpan} from './semanticMeaning.ts'
import {ambiguousMathSpan,notationMessage} from '../graph/notation.ts'
import {providerReadingExpired} from './hostedVisual.ts'

export interface SemanticRoute{
  label:string;destination:'device'|'hosted'|'server';key:string
  interpret:(text:string,signal:AbortSignal)=>Promise<SemanticProposal>
}
interface Props{initialText:string;sourceKind:QuestionSourceKind;route:SemanticRoute|null;capabilities:PrivateCapabilities;isCurrent:()=>boolean;onAccept:(form:WorkspaceForm,lineage?:QuestionLineage)=>void;onClose:()=>void;onSettings:()=>void}
export default function SemanticProblemPanel({initialText,...props}:Props){
  const [text,setText]=useState(initialText)
  // A changed destination retires the entire attempt (abort on unmount),
  // but retains the teacher's original local question for fresh consent.
  return <SemanticAttempt key={props.route?.key??'disconnected'} {...props} text={text} setText={setText}/>
}
function SemanticAttempt({text,setText,route,capabilities,isCurrent,onAccept,onClose,onSettings,sourceKind}:Omit<Props,'initialText'>&{text:string;setText:(value:string)=>void}){
  const [consent,setConsent]=useState(false),[busy,setBusy]=useState(false)
  const [review,setReview]=useState<SemanticProposal|null>(null),[notice,setNotice]=useState(''),[confirmed,setConfirmed]=useState(false)
  const active=useRef<AbortController|null>(null),current=useRef(isCurrent),alive=useRef(true),reviewRegion=useRef<HTMLElement>(null)
  useEffect(()=>{current.current=isCurrent},[isCurrent])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort()}},[])
  useEffect(()=>{if(!review)return;reviewRegion.current?.focus();const timer=setTimeout(()=>{setReview(null);setConfirmed(false);setNotice('Private interpretation expired. Request a new review if needed.')},5*60_000);return()=>clearTimeout(timer)},[review])
  const reset=()=>{active.current?.abort();active.current=null;setBusy(false);setConsent(false);setReview(null);setConfirmed(false);setNotice('')}
  const explicit=isExplicitMath(text),axis=axisGuidance(text)
  const begin=async()=>{
    if(explicit||axis||active.current||busy||!route||!consent||!validSemanticText(text)||!current.current())return
    const controller=new AbortController();active.current=controller;setBusy(true);setReview(null);setConfirmed(false);setConsent(false);setNotice('')
    const source=text
    try{
      const proposal=decodeSemanticProposal(source,await route.interpret(source,controller.signal))
      if(alive.current&&active.current===controller&&!controller.signal.aborted&&current.current())setReview(proposal)
    }catch(error){
      if(alive.current&&active.current===controller&&!controller.signal.aborted)setNotice(providerReadingExpired(error)?'Reader selection expired. Reopen AI settings and select the approved reader again; nothing was calculated.':'The approved reader could not extract this problem. Review or enter the formula manually; no calculation was made.')
    }finally{if(active.current===controller){active.current=null;if(alive.current)setBusy(false)}}
  }
  let form:WorkspaceForm|null=null,meaning:ReturnType<typeof verifySourceMeaning>|null=null
  if(review?.disposition==='proposed'){try{meaning=verifySourceMeaning(text,review);form=proposalToForm(review,capabilities)}catch{/* Unsupported capability; manual route remains. */}}
  const domain=form?.domain==='interval'?(form.lowerClosed?'[':'(')+form.lower+', '+form.upper+(form.upperClosed?']':')'):form?.domain==='halfline'?(form.side==='lower'?(form.closed?'≥ ':'> '):(form.closed?'≤ ':'< '))+form.bound:form?.domain==='reals'?'Real numbers':'Not specified — choose before checking'
  return <section className="assist-form assist-reading assist-word-problem" aria-label="Word problem interpretation">
    <header><h3>Interpret a word problem</h3><p className="workspace-inspector-note">Extract a formula and goal, then review and check them. No AI answer or automatic graph.</p></header>
    <label>Question text<textarea aria-label="Question text" rows={4} wrap="soft" maxLength={2000} value={text} spellCheck={false} autoComplete="off" onChange={e=>{reset();setText(e.target.value)}} placeholder="e.g. Find the real solutions of x^2 + 3*x - 4 = 0."/></label>
    {(()=>{const span=ambiguousMathSpan(text);return span?<p className="workspace-inspector-note" role="alert">{notationMessage} Review <mark>{text.slice(span.start,span.end)}</mark>. Nothing will be sent.</p>:null})()}
    {axis?<div className="assist-note" role="status"><p>{axis==='x_of_y'?'This graph is x as a function of y. In Create graph, enter the original equation and choose y as the independent variable.':'This is a 3D surface z as a function of x and y. In Create graph, enter the original equation, choose x, y, and specify both interval bounds in a rectangular domain.'} The word-problem reader does not change the axes or infer missing bounds. Nothing will be sent.</p><button type="button" className="workspace-inspector-action is-primary" onClick={()=>{if(current.current())onAccept({...initialForm(capabilities,text),variables:''})}}>{explicit?'Use exact maths tools':'Enter formula manually'}</button></div>:explicit?<div className="assist-note"><p>This is already an explicit mathematical expression. Use the built-in exact tools, choose its operation and domain, then review it. Nothing will be sent to a reader.</p><button type="button" className="workspace-inspector-action is-primary" onClick={()=>{if(current.current()&&explicit)onAccept({...initialForm(capabilities,text),variables:''})}}>Use exact maths tools</button></div>:route?<><p className="workspace-inspector-note"><strong>{route.label}</strong> · {route.destination==='device'?'this device only':route.destination==='hosted'?'approved hosted API':'InkPlot server-local runtime'}. Only this question text is sent for extraction; remove names or unrelated details.</p>
      <label className="assist-check"><input type="checkbox" checked={consent} disabled={!validSemanticText(text)||busy} onChange={e=>setConsent(e.target.checked)}/>I approve sending this reviewed question for interpretation, not for solving.</label>
      <button type="button" disabled={busy||!consent||!validSemanticText(text)} className="workspace-inspector-action is-primary" onClick={()=>void begin()}>{busy?'Preparing interpretation…':'Interpret question'}</button>
    </>:<div className="assist-note"><p>No approved semantic model selected, or word-problem permission is off. Built-in exact tools still work.</p><button type="button" className="workspace-inspector-action" onClick={onSettings}>Open AI settings</button></div>}
    {busy?<button type="button" className="workspace-inspector-action" onClick={reset}>Cancel interpretation</button>:null}
    {notice?<p className="assist-note" role="status">{notice}</p>:null}
    {review?<section className="assist-reading" ref={reviewRegion} tabIndex={-1} aria-label="Unconfirmed word-problem reading">
      <span className="assist-badge">Unconfirmed proposal</span>
      <p role="status">{reasonText[review.reason]}</p>
      {form&&meaning?<><p><strong>Original question</strong></p><p className="assist-note">{text}</p><p><strong>Proposed formula</strong></p><code>{review.formula}</code><dl><dt>Goal</dt><dd>{operationLabels[form.operation]}</dd><dt>Variable</dt><dd>{form.variables||'None'}</dd><dt>Domain</dt><dd>{domain}</dd>{form.point?<><dt>Evaluation point</dt><dd>{form.point}</dd></>:null}<dt>Assumptions</dt><dd>{form.domain==='unspecified'?'Domain not stated; choose it explicitly.':'Only the stated domain and constraints; no extra assumptions.'}</dd><dt>Units</dt><dd>No unit conversion inferred or certified.</dd><dt>Source comparison</dt><dd>{meaning.formula===review.formula?'Exact ordered expression and constraints match.':'Equivalent token grouping/spacing only; no changed operators, values or variables.'}</dd></dl><p className="workspace-inspector-note">Source formula or controlled relation: <code>{meaning.formula}</code></p>
        <details className="assist-reader-details" open><summary>Verified source roles</summary><dl>{(['quantity','variable','relation','expression','domain','assumption'] as MeaningSpan['role'][]).map(role=>{const values=meaning.spans.filter(span=>span.role===role);return values.length?<div key={role}><dt>{role}</dt><dd>{values.map(span=>span.text.trim()).filter(Boolean).join(' · ')}</dd></div>:null})}</dl></details><details className="assist-reader-details"><summary>Reader evidence</summary><ul>{review.evidence.map(q=><li key={q}>{q}</li>)}</ul></details>
        <p className="workspace-inspector-note">Compare signs, quantities and constraints with your question. Units and real-world assumptions are not certified by the algebra checker. Correct missing details manually. Graphs are only built by the native verifier.</p>
        <label className="assist-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed the proposed formula and constraints against my question.</label>
        <button type="button" disabled={!confirmed} className="workspace-inspector-action is-primary" onClick={()=>{if(confirmed&&form&&route&&current.current())onAccept(form,createQuestionLineage(sourceKind,text,route,form))}}>Edit in exact maths tools</button>
      </>:review.disposition==='proposed'?<p>The proposed operation is not currently enabled. Use the exact tools manually.</p>:<><p>Clarify the stated relationship, quantities, units or domain, or enter a corrected explicit formula yourself. Nothing was calculated or shared.</p><button type="button" className="workspace-inspector-action" onClick={()=>{if(current.current())onAccept({...initialForm(capabilities),variables:''})}}>Enter formula manually</button></>}
    </section>:null}
    <button type="button" className="workspace-inspector-action" onClick={onClose}>Back to explicit maths tools</button>
  </section>
}
