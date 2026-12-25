import { lazy,Suspense,useEffect,useRef,useState } from 'react'
import { createPortal } from 'react-dom'
import { InspectorFrame } from '../components/Inspector/InspectorFrame.tsx'
import { BoardWorkspaceDialog } from '../components/Whiteboard/BoardWorkspaceDialog.tsx'
import { EquationRenderer } from '../components/Equation/EquationRenderer.tsx'
import { isSessionCurrent,subscribeSession } from '../services/session.ts'
import { createPrivateTabScope,type DraftSnapshot,type InterpretRequest,type ExactChecked,type ProposedReading,type NumericalEstimate } from './contracts.ts'
import type { PrivateCapabilities } from './client.ts'
import type { MathAssistEntryProps } from './MathAssistEntry.tsx'
import { sourceDigest,sourceStillCurrent,type CapturedSelection } from './workspaceSource.ts'
import { draftRef,PrivateWorkspaceJobs,workspaceTransport } from './workspaceJob.ts'
import { availableOperations,buildIntent,initialForm,operationLabels,type WorkspaceForm,type WorkspaceOperation } from './workspaceIntent.ts'
import { ReviewReading } from './ReadingReview.tsx'
import { ApiError } from '../services/api.ts'
import './workspace.css'

const Plot=lazy(async()=>({default:(await import('./PrivateGraphPreview.tsx')).PrivateGraphPreview}))
const TABS=[{id:'workspace',label:'Private workspace'}]
const noop=()=>{}
const requestFailure=(error:unknown,fallback:string)=>error instanceof ApiError&&error.status===429
  ?'Private workspace is busy or the recent draft limit was reached. Close another private workspace or try again after earlier receipts expire.'
  :fallback
interface Props extends MathAssistEntryProps {
  selection:CapturedSelection
  sessionGeneration:number
  capabilities:PrivateCapabilities
  host:HTMLElement
  onClose:()=>void
}
const statusLabel:Record<string,string>={
  exact_checked:'Checked result',numerical_estimate:'Numerical estimate',plot_only:'Validated graph proposal',
  reading_ready:'Ready for your confirmation',clarification_needed:'Clarification needed',unsupported:'Unsupported for exact checking',
  timeout:'Timed out',provider_failure:'Interpretation unavailable',conflicting_checks:'Could not establish a checked result',
  error:'Private calculation failed',unresolved:'Unresolved',no_suitable_graph:'No suitable graph',cancelled:'Cancelled',stale:'Source changed',
  language_review:'Unconfirmed interpretation',pending:'Working…',
}
function OutcomeNotice({snapshot}:{snapshot:DraftSnapshot}){
  const outcome=snapshot.outcome
  return <div className="assist-note" role="status"><strong>{statusLabel[outcome.status]}</strong>
    {outcome.status==='clarification_needed'?<ul>{outcome.missing.map((m,i)=><li key={i}>{m}</li>)}</ul>:null}
    {'reason' in outcome&&outcome.reason?<p>{outcome.reason.replaceAll('_',' ')}</p>:null}
    {outcome.status==='unsupported'?<p>Try an explicit supported equation or revise its domain. No unverified answer has been supplied.</p>:null}
    {outcome.status==='no_suitable_graph'?<p>The graph could not be established safely. Any earlier checked answer remains available.</p>:null}
  </div>
}
function CheckedAnswer({outcome}:{outcome:ExactChecked|NumericalEstimate}){
  return <section className="assist-answer" aria-label="Final answer">
    <span className="assist-badge" data-status={outcome.status}>{statusLabel[outcome.status]}</span>
    <h3>Final answer</h3>
    {outcome.claims.map(claim=><div className="assist-claim" key={claim.claim_id}>
      {claim.kind==='exact_set'?<div className="assist-final">
        {claim.set_kind==='empty'?'No real solutions':claim.set_kind==='all_allowed_reals'?'All allowed real values':claim.roots.map(root=>root.value+(root.multiplicity>1?' (multiplicity '+root.multiplicity+')':'')).join(', ')}
      </div>:claim.kind==='exact_relation'?<div className="assist-final">{claim.relation}</div>:
      claim.kind==='exact_value'?<><div className="assist-final">{claim.value}</div>{claim.approximation?<p>Approx. {claim.approximation.value} (absolute error ≤ {claim.approximation.absolute_error})</p>:null}</>:
      claim.kind==='critical_point'?<><div className="assist-final">({claim.x}, {claim.y})</div><p>{claim.classification.replaceAll('_',' ')}{claim.endpoint_included===false?' · excluded endpoint':''}</p>{claim.bounded_extremum?<p>Bounded extremum: {claim.bounded_extremum}</p>:null}</>:
      <div className="assist-final">≈ {claim.estimate.value} <small>error ≤ {claim.estimate.absolute_error}</small></div>}
      {claim.exclusions.length>0?<p>Excluded: {claim.exclusions.join('; ')}</p>:null}
      {claim.conditions?.length?<p>Conditions: {claim.conditions.join('; ')}</p>:null}
      {claim.units.length>0?<p>Units: {claim.units.map(u=>u.variable+': '+u.unit).join(', ')}</p>:null}
    </div>)}
    <p className="workspace-inspector-note">Only the confirmed mathematical reading was checked. This does not certify the original notation or the intended question.</p>
    {outcome.status==='exact_checked'&&outcome.steps.length>0?<details className="assist-steps"><summary>Checked steps ({outcome.steps.length})</summary><ol>{outcome.steps.map((s,i)=><li key={i}><strong>{s.explanation}</strong><code>{s.before} → {s.after}</code></li>)}</ol></details>:null}
  </section>
}
function DomainInputs({form,patch}:{form:WorkspaceForm;patch:(patch:Partial<WorkspaceForm>)=>void}){
  const pair=(second=false)=><div className="assist-domain-pair">
    <label>{second?'Second lower bound':'Lower bound'}<input value={second?form.secondLower:form.lower} maxLength={512} onChange={e=>patch(second?{secondLower:e.target.value}:{lower:e.target.value})}/></label>
    <label>{second?'Second upper bound':'Upper bound'}<input value={second?form.secondUpper:form.upper} maxLength={512} onChange={e=>patch(second?{secondUpper:e.target.value}:{upper:e.target.value})}/></label>
    <label className="assist-check"><input type="checkbox" checked={second?form.secondLowerClosed:form.lowerClosed} onChange={e=>patch(second?{secondLowerClosed:e.target.checked}:{lowerClosed:e.target.checked})}/>Include lower</label>
    <label className="assist-check"><input type="checkbox" checked={second?form.secondUpperClosed:form.upperClosed} onChange={e=>patch(second?{secondUpperClosed:e.target.checked}:{upperClosed:e.target.checked})}/>Include upper</label>
  </div>
  return <>
    <label>Real domain<select aria-label="Real domain" value={form.domain} onChange={e=>patch({domain:e.target.value as WorkspaceForm['domain']})}>
      <option value="unspecified">Choose domain</option><option value="reals">All real numbers</option><option value="interval">Interval</option>
      <option value="halfline">Half-line</option><option value="rectangle">Rectangle (two variables)</option>
    </select></label>
    {form.domain==='interval'||form.domain==='rectangle'?pair():null}
    {form.domain==='rectangle'?pair(true):null}
    {form.domain==='halfline'?<div className="assist-domain-pair">
      <label>Bound<input value={form.bound} maxLength={512} onChange={e=>patch({bound:e.target.value})}/></label>
      <label>Direction<select aria-label="Direction" value={form.side} onChange={e=>patch({side:e.target.value as 'lower'|'upper'})}><option value="lower">Above</option><option value="upper">Below</option></select></label>
      <label className="assist-check"><input type="checkbox" checked={form.closed} onChange={e=>patch({closed:e.target.checked})}/>Include bound</label>
    </div>:null}
  </>
}
export default function MathAssistWorkspace(props:Props){
  const {selection,capabilities,api,roomId,sessionGeneration}=props
  const [scope]=useState(createPrivateTabScope)
  const [jobs]=useState(()=>new PrivateWorkspaceJobs(scope,()=>isSessionCurrent(sessionGeneration),workspaceTransport(roomId)))
  const [form,setForm]=useState(()=>initialForm(capabilities,selection.items.length===1?selection.items[0].formula??'':''))
  const [ordered,setOrdered]=useState(()=>selection.items.map((_,i)=>i))
  const [included,setIncluded]=useState<number[]>(()=>selection.items.length===1?[0]:[])
  const [detached,setDetached]=useState(false)
  const [selectionApplied,setSelectionApplied]=useState(selection.items.length===1)
  const [digests,setDigests]=useState<string[]|null>(null)
  const [reviewOpen,setReviewOpen]=useState(false)
  const [phase,setPhase]=useState<'idle'|'interpret'|'verify'|'preview'>('idle')
  const [prepared,setPrepared]=useState<{request:InterpretRequest;snapshot:DraftSnapshot}|null>(null)
  const [answer,setAnswer]=useState<DraftSnapshot|null>(null)
  const [plot,setPlot]=useState<DraftSnapshot|null>(null)
  const [choice,setChoice]=useState<'residual'|'two_curves'>('residual')
  const [message,setMessage]=useState('')
  const [stale,setStale]=useState(false)
  const [expired,setExpired]=useState(false)
  const textarea=useRef<HTMLTextAreaElement>(null)
  const revision=useRef(0),generation=useRef(0),staleRef=useRef(false),detachedRef=useRef(false),closed=useRef(false)
  const currentProps=useRef(props)
  useEffect(()=>{currentProps.current=props},[props])
  const retire=()=>{
    ++generation.current;jobs.retire();setPhase('idle');setPrepared(null);setAnswer(null);setPlot(null);setMessage('');setExpired(false)
  }
  const isSourceCurrent=()=>detachedRef.current||sourceStillCurrent(selection,api,currentProps.current.readEquations())
  const markStale=()=>{
    if(staleRef.current)return
    staleRef.current=true;retire();setStale(true);setForm(f=>({...f,text:''}));setDigests(null)
  }
  const staleHandler=useRef(markStale)
  useEffect(()=>{staleHandler.current=markStale})
  useEffect(()=>{
    closed.current=false
    textarea.current?.focus()
    const unsubscribe=subscribeSession(()=>{if(!isSessionCurrent(sessionGeneration)){jobs.retire();currentProps.current.onClose()}})
    const onChange=()=>{if(!detachedRef.current&&!staleRef.current&&!sourceStillCurrent(selection,api,currentProps.current.readEquations()))staleHandler.current()}
    const unboard=api.onChange(onChange)
    onChange()
    const closeWorkspace=()=>{closed.current=true;++generation.current;jobs.retire()}
    return ()=>{closeWorkspace();unsubscribe();unboard()}
  },[api,selection,jobs,sessionGeneration])
  const readEquations=props.readEquations,equations=props.equations
  useEffect(()=>{
    if(!detachedRef.current&&!staleRef.current&&!sourceStillCurrent(selection,api,readEquations()))staleHandler.current()
  },[equations,readEquations,api,selection])
  useEffect(()=>{
    let active=true
    void Promise.all(selection.items.map(s=>sourceDigest(s.original))).then(values=>{if(active&&!staleRef.current&&!detachedRef.current)setDigests(values)})
      .catch(()=>{if(active&&selection.items.length)staleHandler.current()})
    return ()=>{active=false}
  },[selection])
  const expiry=Math.min(...[prepared?.snapshot,answer,plot].filter((s):s is DraftSnapshot=>Boolean(s)).map(s=>Date.parse(s.expires_at)))
  useEffect(()=>{
    if(!Number.isFinite(expiry))return
    const check=()=>{
      if(Date.now()>=expiry){++generation.current;jobs.retire();setPrepared(null);setAnswer(null);setPlot(null);setPhase('idle');setExpired(true)}
    }
    const timer=setTimeout(check,Math.max(0,expiry-Date.now()))
    document.addEventListener('visibilitychange',check);window.addEventListener('focus',check)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check)}
  },[expiry,jobs])
  const current=(g:number)=>!closed.current&&generation.current===g&&!staleRef.current&&isSessionCurrent(sessionGeneration)&&isSourceCurrent()
  const valid=()=>{if(!isSourceCurrent()){markStale();return false}return !staleRef.current&&isSessionCurrent(sessionGeneration)}
  const patch=(next:Partial<WorkspaceForm>)=>{
    if(!valid())return
    retire();setForm(f=>({...f,...next}))
  }
  const prepare=async()=>{
    if(phase!=='idle'||!valid())return
    if(!detached&&selection.items.length>0&&(!digests||!included.length||!selectionApplied)){setMessage('Review the selected sources and explicitly include at least one, or choose typed input.');return}
    retire();const g=generation.current
    let request:InterpretRequest
    try{
      const params=buildIntent(form),v=++revision.current
      request={schema_version:1,kind:'interpret',request_id:createPrivateTabScope().slice(0,32),tab_scope:scope,input_revision:v,
        source:{kind:'typed',origin:'teacher_authored',source_version:v,text:form.text},...params}
    }catch(error){setMessage(error instanceof Error?error.message:'Correct the private input.');return}
    setPhase('interpret')
    try{
      const snapshot=await jobs.run(request,()=>current(g))
      if(snapshot&&current(g))setPrepared({request,snapshot})
      else if(!isSourceCurrent()&&!closed.current)markStale()
    }catch(error){if(current(g))setMessage(requestFailure(error,'Could not prepare the private reading. Check the input, then retry.'))}
    finally{if(current(g))setPhase('idle')}
  }
  const doPlot=async(base:InterpretRequest,parent:DraftSnapshot,reading:ProposedReading,g:number)=>{
    if(!current(g))return
    setPhase('preview');setPlot(null)
    try{
      const snapshot=await jobs.run({...base,kind:'preview',request_id:createPrivateTabScope().slice(0,32),target:draftRef(parent),confirmed_reading:reading,choice},()=>current(g))
      if(snapshot&&current(g))setPlot(snapshot)
      else if(!isSourceCurrent()&&!closed.current)markStale()
    }catch(error){if(current(g))setMessage(requestFailure(error,'Graph preview unavailable. You may retry; any checked answer is unchanged.'))}
    finally{if(current(g))setPhase('idle')}
  }
  const confirm=async()=>{
    if(phase!=='idle'||!prepared||prepared.snapshot.outcome.status!=='reading_ready'||prepared.snapshot.outcome.reading.uncertain_spans.length||!valid())return
    const {request:base,snapshot:parent}=prepared,reading=prepared.snapshot.outcome.reading,g=generation.current
    setMessage('');setAnswer(null);setPlot(null)
    if(base.operation==='create_graph'){await doPlot(base,parent,reading,g);return}
    setPhase('verify')
    try{
      const snapshot=await jobs.run({...base,kind:'verify',request_id:createPrivateTabScope().slice(0,32),target:draftRef(parent),confirmed_reading:reading},()=>current(g))
      if(snapshot&&current(g)){
        setAnswer(snapshot)
        if(base.operation==='solve_and_graph'&&snapshot.outcome.status==='exact_checked')await doPlot(base,snapshot,reading,g)
      }else if(!isSourceCurrent()&&!closed.current)markStale()
    }catch(error){if(current(g))setMessage(requestFailure(error,'Could not complete the checked calculation. Retry or edit the formula.'))}
    finally{if(current(g))setPhase('idle')}
  }
  const useTyped=()=>{
    retire();detachedRef.current=true;staleRef.current=false;setDetached(true);setStale(false);setDigests(null);setForm(initialForm(capabilities));setReviewOpen(false)
    requestAnimationFrame(()=>textarea.current?.focus())
  }
  const applySelection=()=>{
    if(!valid())return
    retire()
    // Multiple sources are context for the teacher's manual composition, not
    // an inferred system of equations. Preserve their inclusion/order locally.
    const selected=ordered.filter(i=>included.includes(i))
    setForm(f=>({...f,text:selected.length===1?selection.items[selected[0]].formula??'':''}))
    setSelectionApplied(true);setReviewOpen(false);requestAnimationFrame(()=>textarea.current?.focus())
  }
  const changeInclusion=(next:number[])=>{retire();setIncluded(next);setSelectionApplied(false);setForm(f=>({...f,text:''}))}
  const move=(index:number,delta:number)=>{
    const next=ordered.slice();const pos=next.indexOf(index);const insert=pos+delta
    if(insert<0||insert>=next.length)return
    retire();[next[pos],next[insert]]=[next[insert],next[pos]];setOrdered(next);setSelectionApplied(false);setForm(f=>({...f,text:''}))
  }
  const ready=prepared?.snapshot.outcome.status==='reading_ready'
  const reviewFocus=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(ready)reviewFocus.current?.focus()},[ready])
  const goodAnswer=answer?.outcome.status==='exact_checked'||answer?.outcome.status==='numerical_estimate'
  const busy=phase!=='idle'
  return createPortal(<InspectorFrame kind="Math assist" title="Private workspace" tabs={TABS} active="workspace" onTab={noop} onClose={props.onClose}>
    <div className="assist-workspace" role="dialog" aria-modal="false" aria-label="Private math assistance" onKeyDown={e=>{
      e.stopPropagation()
      if(e.key==='Escape'&&!reviewOpen){e.preventDefault();props.onClose()}
    }}>
      <p className="assist-privacy"><span className="assist-private-dot"/>Only you can see this workspace. Nothing is added to your classroom or saved with the board.</p>
      {stale?<div role="alert" className="assist-note"><strong>Source changed</strong><p>The selection was changed, edited or removed. Reselect it on the board and open Math assist again, or start with new typed input.</p><button className="workspace-inspector-action" onClick={useTyped}>Start with typed input</button><button className="workspace-inspector-action" onClick={props.onClose}>Close and reselect</button></div>:<>
        {!detached&&(selection.items.length>0||selection.omitted>0)?<section className="assist-source" aria-label="Captured board sources">
          <h3>Selected source{selection.items.length===1?'':'s'}</h3>
          {selection.omitted>0?<p>Only up to eight supported text/equation items are captured. {selection.omitted} item(s) omitted.</p>:null}
          {ordered.filter(i=>included.includes(i)).map(i=><div className="assist-captured" key={selection.items[i].id}><small>{selection.items[i].kind==='equation'?'Equation · local content revision':'Native text · version '+selection.items[i].version}</small>
            {selection.items[i].kind==='equation'?<EquationRenderer latex={selection.items[i].original}/>:<code>{selection.items[i].original}</code>}
            {selection.items[i].formula===null?<p>Manual correction needed. This presentation notation is not translated automatically.</p>:null}
            {digests?<small>Source digest {digests[i].slice(0,12)}… · local only</small>:null}</div>)}
          <div className="assist-actions"><button className="workspace-inspector-action" onClick={()=>setReviewOpen(true)}>Review selected sources</button><button className="workspace-inspector-action" onClick={useTyped}>Use typed input instead</button></div>
          <p className="workspace-inspector-note">Only your reviewed typed copy is submitted. The original and its lineage remain in this tab.</p>
        </section>:null}
        {!ready?<section className="assist-form" aria-label="Mathematical input">
          <h3>{ready?'Confirmed input to review':'Enter or correct your problem'}</h3>
          <label>Private formula<textarea ref={textarea} value={form.text} onChange={e=>patch({text:e.target.value})} maxLength={2000} rows={3} placeholder="e.g. x^2 - 5*x + 6 = 0" spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"/></label>
          <p className="workspace-inspector-note">Use explicit equations and real-domain notation. Natural-language interpretation is not available until a provider is configured; write or correct the formula yourself.</p>
          <label>Operation<select aria-label="Operation" value={form.operation} onChange={e=>patch({operation:e.target.value as WorkspaceOperation})}>
            {availableOperations(capabilities).map(o=><option key={o} value={o}>{operationLabels[o]}</option>)}
          </select></label>
          <label>Variables<input value={form.variables} onChange={e=>patch({variables:e.target.value})} placeholder="x or x,y" maxLength={60} spellCheck={false}/></label>
          <DomainInputs form={form} patch={patch}/>
          {form.operation==='evaluate'?<label>Evaluation point (if one variable)<input value={form.point} maxLength={512} onChange={e=>patch({point:e.target.value})}/></label>:null}
          <label>Angle units (if applicable)<select aria-label="Angle units" value={form.angles} onChange={e=>patch({angles:e.target.value as WorkspaceForm['angles']})}><option value="">Not specified</option><option value="radians">Radians</option><option value="degrees">Degrees (requires conversion)</option></select></label>
          {form.operation==='create_graph'?<p className="workspace-inspector-note">Give the orientation explicitly: y=f(x), x=f(y) or z=f(x,y), with matching variables.</p>:null}
          {form.operation==='solve_and_graph'?<label>Graph representation<select aria-label="Graph representation" value={choice} onChange={e=>{retire();setChoice(e.target.value as 'residual'|'two_curves')}}><option value="residual">Residual: left − right</option><option value="two_curves">Both sides as separate curves</option></select></label>:null}
          {!ready?<button className="workspace-inspector-action is-primary" disabled={busy} onClick={()=>void prepare()}>{prepared?'Retry interpretation':'Review interpretation'}</button>:null}
        </section>:null}
        {expired?<p className="assist-note" role="status">Private draft expired. Review the input again to continue.</p>:null}
        {message?<p className="assist-note" role="status">{message}</p>:null}
        {busy?<div className="assist-busy" role="status">{phase==='interpret'?'Preparing reading…':phase==='verify'?'Checking calculation…':'Building native graph…'} <button className="workspace-inspector-action" onClick={retire}>Cancel</button></div>:null}
        {prepared?ready&&prepared.snapshot.outcome.status==='reading_ready'?<>
          <div tabIndex={-1} ref={reviewFocus}><ReviewReading reading={prepared.snapshot.outcome.reading} originalText={prepared.request.source.kind==='typed'?prepared.request.source.text:''} confirmed={Boolean(answer||plot)||phase==='verify'||phase==='preview'}/></div>
          <div className="assist-actions">
            {!answer&&!plot&&!busy?<button className="workspace-inspector-action is-primary" disabled={prepared.snapshot.outcome.reading.uncertain_spans.length>0} onClick={()=>void confirm()}>{operationLabels[form.operation]}</button>:null}
            <button className="workspace-inspector-action" onClick={()=>{retire();requestAnimationFrame(()=>textarea.current?.focus())}}>Edit / back</button>
          </div>
        </>:<OutcomeNotice snapshot={prepared.snapshot}/>:null}
        {answer?goodAnswer&&(answer.outcome.status==='exact_checked'||answer.outcome.status==='numerical_estimate')?<CheckedAnswer outcome={answer.outcome}/>:<>
          <OutcomeNotice snapshot={answer}/><button className="workspace-inspector-action" disabled={busy} onClick={()=>void confirm()}>Retry calculation</button>
        </>:null}
        {plot?plot.outcome.status==='plot_only'?<Suspense fallback={<p role="status">Loading native preview…</p>}><Plot snapshot={plot} navigate/></Suspense>:<OutcomeNotice snapshot={plot}/>:null}
        {prepared?.snapshot.outcome.status==='reading_ready'&&!busy&&(plot?.outcome.status!=='plot_only')&&
          (form.operation==='create_graph'&&(plot||message)||form.operation==='solve_and_graph'&&answer?.outcome.status==='exact_checked')?
          <button className="workspace-inspector-action" onClick={()=>{if(prepared.snapshot.outcome.status==='reading_ready')void doPlot(prepared.request,form.operation==='create_graph'?prepared.snapshot:answer!,prepared.snapshot.outcome.reading,generation.current)}}>Retry graph preview</button>:null}
      </>}
    </div>
    {reviewOpen?<BoardWorkspaceDialog mode="assistance-source" onClose={()=>setReviewOpen(false)} api={api} equations={[]} graphs={[]} canEdit={false} canHighlight={false} gridEnabled={false} onGridChange={noop}
      privateSourceReview={<div className="assist-source-review"><p>Include sources explicitly and arrange their order. More than one source requires you to compose the formula yourself.</p>
        {ordered.map((i,pos)=><div key={selection.items[i].id} className="assist-source-row">
          <label className="assist-check"><input type="checkbox" checked={included.includes(i)} onChange={e=>changeInclusion(e.target.checked?[...included,i]:included.filter(v=>v!==i))}/>Include {selection.items[i].kind==='equation'?'equation':'text'} {pos+1}</label>
          <code>{selection.items[i].original}</code>
          <div className="assist-actions"><button className="workspace-inspector-action" disabled={pos===0} onClick={()=>move(i,-1)}>Move up</button><button className="workspace-inspector-action" disabled={pos===ordered.length-1} onClick={()=>move(i,1)}>Move down</button></div>
        </div>)}
        <button className="workspace-inspector-action is-primary" disabled={!included.length} onClick={applySelection}>Use included source{included.length===1?'':'s'}</button>
      </div>}/>:null}
  </InspectorFrame>,props.host)
}
