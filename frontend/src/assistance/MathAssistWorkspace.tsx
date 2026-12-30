import {type QuestionLineage,type QuestionSourceKind,currentQuestionLineage,questionReadingChanged,sourceUnitsForForm} from './questionLineage.ts'
import { privateSharingGuidance } from './privateSharingGuidance.ts'
import { ambiguousMathSpan,notationMessage } from '../graph/notation.ts'
import { lazy,Suspense,useCallback,useEffect,useRef,useState } from 'react'
import { algebraicRootDisplay } from './algebraicRootDisplay.ts'
import { createPortal } from 'react-dom'
import { InspectorFrame } from '../components/Inspector/InspectorFrame.tsx'
import { Icon } from '../components/ui/Icon.tsx'
import { BoardWorkspaceDialog } from '../components/Whiteboard/BoardWorkspaceDialog.tsx'
import { EquationRenderer } from '../components/Equation/EquationRenderer.tsx'
import { isSessionCurrent,subscribeSession } from '../services/session.ts'
import { createPrivateTabScope,type DraftSnapshot,type InterpretRequest,type ExactChecked,type ProposedReading,type NumericalEstimate,type RecheckRequest,type RevisionReview } from './contracts.ts'
import type { PrivateCapabilities } from './client.ts'
import type { MathAssistEntryProps } from './MathAssistEntry.tsx'
import { sourceDigest,sourceStillCurrent,reviewedSourceDraft,type CapturedSelection } from './workspaceSource.ts'
import { draftRef,PrivateWorkspaceJobs,workspaceTransport } from './workspaceJob.ts'
import { availableOperations,buildIntent,calculusGraphAction,checkedCalculusPreview,domainLabel,initialForm,operationLabels,workspaceNotationIssues,type WorkspaceForm,type WorkspaceOperation } from './workspaceIntent.ts'
import { ReviewReading } from './ReadingReview.tsx'
import { ReadingDifference,RevisionNotice } from './RevisionReview.tsx'
import { PublicPlacement } from './PublicPlacement.tsx'
import { ApiError } from '../services/api.ts'
import { currentTidyRows,freezeTidyRows,sameTidyRows } from './inkTidySource.ts'
import {sameVisualInk} from './visualSource.ts'
import type {ReviewedInkIdentity} from './PrivateVisualEditor.tsx'
import { createGraphRevealIntent,type GraphRevealIntent } from './graphRevealIntent.ts'
import { deferPrivateFormulaFocus } from './privateFormulaFocus.ts'
import AISettingsPanel from './AISettingsPanel.tsx'
import { initialProviderPreferences,effectiveReader,type ProviderPreferences } from './providerPreferences.ts'
import type { LocalSettingsState } from './LocalCompanionSettings.tsx'
import {interpretHostedReview,type HostedReader,type HostedRecognitionRoute} from './hostedVisual.ts'
import SemanticProblemPanel,{type SemanticRoute} from './SemanticProblemPanel.tsx'
import type { SameHostState } from './SameHostSettings.tsx'
import './workspace.css'

const VisualEditor=lazy(()=>import('./PrivateVisualEditor.tsx'))
const TidyPanel=lazy(()=>import('./InkTidyPanel.tsx'))
const Plot=lazy(async()=>({default:(await import('./PrivateGraphPreview.tsx')).PrivateGraphPreview}))
const TABS=[{id:'workspace',label:'Tools'},{id:'settings',label:'AI settings'}]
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
  practiceAvailable:boolean
  onPractice:(capture:CapturedSelection)=>boolean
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
    {outcome.status==='no_suitable_graph'?<p>{outcome.reason==='precision_loss'?(outcome.reading.operation==='create_graph'?'The graph loses precision. No graph was shared.':'The graph loses precision. You can still share the checked answer.'):'The graph could not be established safely. Any earlier checked answer remains available.'}</p>:null}
  </div>
}
function CheckedAnswer({outcome}:{outcome:ExactChecked|NumericalEstimate}){
  return <section className="assist-answer" aria-label="Final answer">
    <span className="assist-badge" data-status={outcome.status}>{statusLabel[outcome.status]}</span>
    <h3>Final answer</h3>
    {outcome.claims.map(claim=><div className="assist-claim" key={claim.claim_id}>
      {claim.kind==='exact_set'?<><div className="assist-final">
        {claim.set_kind==='empty'?(outcome.reading.operation==='critical_points'?'No stationary points':'No real solutions'):claim.set_kind==='all_allowed_reals'?(outcome.reading.operation==='critical_points'?'Every allowed real value is stationary':'All allowed real values'):(outcome.reading.operation==='critical_points'?'Stationary points: ':'')+claim.roots.map(root=>(algebraicRootDisplay(root.value)?.approximate??root.value)+(root.multiplicity>1?' (multiplicity '+root.multiplicity+')':'')).join(', ')}
      </div>{claim.roots.map(root=>{const view=algebraicRootDisplay(root.value);return view?<p key={root.value}>Exact: {view.exact} (multiplicity {root.multiplicity}).</p>:null})}</>:claim.kind==='exact_relation'?<div className="assist-final">{claim.relation}</div>:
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
type HistoricalResult={expiresAt:number;lines:string[]}
function historicalResult(...snapshots:(DraftSnapshot|null)[]):HistoricalResult|null{
  const lines:string[]=[];let expiresAt=Infinity
  for(const snapshot of snapshots){
    if(!snapshot)continue
    const o=snapshot.outcome
    if(o.status==='exact_checked'||o.status==='numerical_estimate'){
      expiresAt=Math.min(expiresAt,Date.parse(snapshot.expires_at))
      lines.push('Previous answer · '+o.reading.expressions.join('; '))
      for(const c of o.claims){
        const value=c.kind==='exact_relation'?c.relation:c.kind==='exact_value'?c.value:c.kind==='exact_set'?(c.set_kind==='empty'?'Empty set':c.set_kind==='all_allowed_reals'?'All allowed real values':c.roots.map(r=>r.value).join(', ')):c.kind==='critical_point'?'('+c.x+', '+c.y+') · '+c.classification:'≈ '+c.estimate.value
        lines.push(value+(c.exclusions.length?' · Excluded: '+c.exclusions.join('; '):'')+(c.conditions?.length?' · Conditions: '+c.conditions.join('; '):''))
      }
    }else if(o.status==='plot_only'){
      expiresAt=Math.min(expiresAt,Date.parse(snapshot.expires_at))
      lines.push('Previous graph · '+o.plot.orientation+' · '+(o.plot.kind==='2d'?o.plot.expressions.join('; '):o.plot.expression))
      if(o.plot.exclusions?.length)lines.push('Graph exclusions: '+o.plot.exclusions.join('; '))
    }
  }
  return lines.length?{expiresAt,lines}:null
}
function DomainInputs({form,patch,complexCorrection=false}:{form:WorkspaceForm;patch:(patch:Partial<WorkspaceForm>)=>void;complexCorrection?:boolean}){
  const pair=(second=false)=><div className="assist-domain-pair">
    <label>{second?'Second lower bound':'Lower bound'}<input value={second?form.secondLower:form.lower} aria-invalid={Boolean(ambiguousMathSpan(second?form.secondLower:form.lower))} maxLength={512} onChange={e=>patch(second?{secondLower:e.target.value}:{lower:e.target.value})}/></label>
    <label>{second?'Second upper bound':'Upper bound'}<input value={second?form.secondUpper:form.upper} aria-invalid={Boolean(ambiguousMathSpan(second?form.secondUpper:form.upper))} maxLength={512} onChange={e=>patch(second?{secondUpper:e.target.value}:{upper:e.target.value})}/></label>
    <label className="assist-check"><input type="checkbox" checked={second?form.secondLowerClosed:form.lowerClosed} onChange={e=>patch(second?{secondLowerClosed:e.target.checked}:{lowerClosed:e.target.checked})}/>Include lower</label>
    <label className="assist-check"><input type="checkbox" checked={second?form.secondUpperClosed:form.upperClosed} onChange={e=>patch(second?{secondUpperClosed:e.target.checked}:{upperClosed:e.target.checked})}/>Include upper</label>
  </div>
  return <>
    <label>Real domain<select aria-label="Real domain" value={form.domain} onChange={e=>patch({domain:e.target.value as WorkspaceForm['domain']})}>
      <option value="unspecified">Choose domain</option><option value="reals">All real numbers</option><option value="interval">Interval</option>
      <option value="halfline">Half-line</option><option value="rectangle">Rectangle (two variables)</option>{complexCorrection||form.domain==='complex'?<option value="complex">Complex numbers (not supported)</option>:null}
    </select></label>
    {form.domain==='interval'||form.domain==='rectangle'?pair():null}
    {form.domain==='rectangle'?pair(true):null}
    {form.domain==='halfline'?<div className="assist-domain-pair">
      <label>Bound<input value={form.bound} aria-invalid={Boolean(ambiguousMathSpan(form.bound))} maxLength={512} onChange={e=>patch({bound:e.target.value})}/></label>
      <label>Direction<select aria-label="Direction" value={form.side} onChange={e=>patch({side:e.target.value as 'lower'|'upper'})}><option value="lower">Above</option><option value="upper">Below</option></select></label>
      <label className="assist-check"><input type="checkbox" checked={form.closed} onChange={e=>patch({closed:e.target.checked})}/>Include bound</label>
    </div>:null}
  </>
}
export default function MathAssistWorkspace(props:Props){
  const {selection,capabilities,api,roomId,sessionGeneration}=props
  const [scope]=useState(createPrivateTabScope)
  const [activeTab,setActiveTab]=useState<'workspace'|'settings'>('workspace')
  const [semanticText,setSemanticText]=useState<string|null>(null)
  const [semanticSourceKind,setSemanticSourceKind]=useState<QuestionSourceKind>('typed')
  const [questionLineage,setQuestionLineage]=useState<QuestionLineage|null>(null)
  const [providerPreferences,setProviderPreferences]=useState(initialProviderPreferences)
  const [localState,setLocalState]=useState<LocalSettingsState|null>(null)
  const [hostedProfile,setHostedProfile]=useState<HostedReader|null>(null)
  const [sameHostState,setSameHostState]=useState<SameHostState|null>(null)
  const localRef=useRef<LocalSettingsState|null>(null)
  const [localEpoch,setLocalEpoch]=useState(0)
  const changeLocal=(next:LocalSettingsState|null)=>{const previous=localRef.current;localRef.current=next;setLocalState(next);if(previous?.session!==next?.session)setLocalEpoch(i=>i+1);if(previous&&previous.session!==next?.session)void previous.session.disconnect()}
  const changeProvider=(next:ProviderPreferences)=>{if(next.mode!=='local')changeLocal(null);if(next.mode!=='hosted')setHostedProfile(null);if(next.mode!=='same_host')setSameHostState(null);setProviderPreferences(next)}
  const [jobs]=useState(()=>new PrivateWorkspaceJobs(scope,()=>isSessionCurrent(sessionGeneration),workspaceTransport(roomId)))
  const [form,setForm]=useState(()=>initialForm(capabilities,selection.items.length===1?selection.items[0].formula??'':''))
  const [ordered,setOrdered]=useState(()=>selection.items.map((_,i)=>i))
  const [included,setIncluded]=useState<number[]>(()=>selection.items.length===1?[0]:[])
  const [detached,setDetached]=useState(false)
  const [selectionApplied,setSelectionApplied]=useState(selection.items.length===1)
  const [digests,setDigests]=useState<string[]|null>(null)
  const [reviewOpen,setReviewOpen]=useState(false)
  const [visualMode,setVisualMode]=useState<'selected'|'local'|null>(null)
  const [handwritingMode,setHandwritingMode]=useState(false)
  const [visualReviewed,setVisualReviewed]=useState(false)
  const [tidyMode,setTidyMode]=useState<'smooth'|'copy'|null>(null)
  const [conversionPending,setConversionPending]=useState(false)
  const [inkReading,setInkReading]=useState<{text:string;rows:ReturnType<typeof freezeTidyRows>}|null>(null)
  const reviewedInkIdentity=useRef<ReviewedInkIdentity|null>(null)
  const [handwritingEligible]=useState(()=>{
    if(!capabilities.ink||selection.visual?.kind!=='ink')return false
    try{currentTidyRows(api,selection.visual);return true}catch{return false}
  })
  const tidyEligible=capabilities.tidy&&handwritingEligible
  const [phase,setPhase]=useState<'idle'|'interpret'|'verify'|'preview'|'recheck_calculation'|'recheck_graph'>('idle')
  const [prepared,setPrepared]=useState<{request:InterpretRequest;snapshot:DraftSnapshot}|null>(null)
  const [answer,setAnswer]=useState<DraftSnapshot|null>(null)
  const [plot,setPlot]=useState<DraftSnapshot|null>(null)
  const [correction,setCorrection]=useState<{target:DraftSnapshot;original:WorkspaceForm;request:InterpretRequest}|null>(null)
  const [teacherComment,setTeacherComment]=useState('')
  const [recheckInterrupted,setRecheckInterrupted]=useState(false)
  const reviewSubmitting=useRef(false)
  const [historical,setHistorical]=useState<HistoricalResult|null>(null)
  const [history,setHistory]=useState<{job:string;revision:number;review:RevisionReview;original?:string;edited?:string}[]>([])
  const [choice,setChoice]=useState<'residual'|'two_curves'>('residual')
  const [message,setMessage]=useState('')
  const [stale,setStale]=useState(false)
  const [expired,setExpired]=useState(false)
  const textarea=useRef<HTMLTextAreaElement>(null)
  const visualSection=useRef<HTMLElement>(null)
  const hubFocus=useRef<HTMLButtonElement>(null)
  const typedAlternative=useRef<HTMLButtonElement>(null)
  const [hubNotice,setHubNotice]=useState('')
  const [pendingTool,setPendingTool]=useState<{label:string;action:()=>void;generation:number}|null>(null),switchOrigin=useRef<HTMLElement|null>(null),switchCancel=useRef<HTMLButtonElement|null>(null)
  useEffect(()=>{if(pendingTool)switchCancel.current?.focus()},[pendingTool])
  const revision=useRef(0),generation=useRef(0),staleRef=useRef(false),detachedRef=useRef(false),closed=useRef(false)
  const graphReveal=useRef<GraphRevealIntent|null>(null)
  const formulaFocusLease=useRef<(()=>void)|null>(null)
  const cancelFormulaFocus=()=>{formulaFocusLease.current?.();formulaFocusLease.current=null}
  const cancelGraphReveal=()=>{graphReveal.current?.cancel();graphReveal.current=null}
  const currentProps=useRef(props)
  useEffect(()=>{currentProps.current=props},[props])
  const retire=(preserveQuestionLineage=false)=>{
    if(!preserveQuestionLineage)setQuestionLineage(null)
    setPendingTool(null);cancelFormulaFocus();cancelGraphReveal();++generation.current;jobs.retire();reviewSubmitting.current=false;setRecheckInterrupted(false);setPhase('idle');setPrepared(null);setAnswer(null);setPlot(null);setMessage('');setExpired(false);setCorrection(null);setHistory([]);setHistorical(null);setTeacherComment('')
  }
  const isSourceCurrent=useCallback(()=>detachedRef.current||sourceStillCurrent(selection,api,currentProps.current.readEquations())&&(!reviewedInkIdentity.current||selection.visual?.kind==='ink'&&sameVisualInk(selection.visual,api,reviewedInkIdentity.current.identity)&&(!reviewedInkIdentity.current.rows||sameTidyRows(api,selection.visual,reviewedInkIdentity.current.rows))),[api,selection])
  const localCurrent=()=>!closed.current&&!staleRef.current&&isSessionCurrent(sessionGeneration)&&isSourceCurrent()
  const markStale=()=>{
    if(staleRef.current)return
    staleRef.current=true;reviewedInkIdentity.current=null;changeLocal(null);setHostedProfile(null);setSameHostState(null);retire();setVisualMode(null);setVisualReviewed(false);setTidyMode(null);setConversionPending(false);setInkReading(null);setStale(true);setSemanticText(null);setForm(f=>({...f,text:''}));setDigests(null)
  }
  const staleHandler=useRef(markStale)
  useEffect(()=>{staleHandler.current=markStale})
  useEffect(()=>{
    closed.current=false
    hubFocus.current?.focus()
    const unsubscribe=subscribeSession(()=>{if(!isSessionCurrent(sessionGeneration)){cancelGraphReveal();jobs.retire();currentProps.current.onClose()}})
    const onChange=()=>{if(!detachedRef.current&&!staleRef.current&&!isSourceCurrent())staleHandler.current()}
    const unboard=api.onChange(onChange)
    onChange()
    const closeWorkspace=()=>{closed.current=true;const previous=localRef.current;localRef.current=null;if(previous)void previous.session.disconnect();cancelFormulaFocus();cancelGraphReveal();++generation.current;jobs.retire()}
    return ()=>{closeWorkspace();unsubscribe();unboard()}
  },[api,selection,jobs,sessionGeneration,isSourceCurrent])
  useEffect(()=>{
    if(!localState)return
    const expire=()=>{if(!localState.session.available&&localRef.current?.session===localState.session){localRef.current=null;void localState.session.disconnect();setLocalState(null)}}
    const timer=setTimeout(expire,Math.max(0,localState.session.expiresAt-Date.now()));window.addEventListener('focus',expire);document.addEventListener('visibilitychange',expire)
    return()=>{clearTimeout(timer);window.removeEventListener('focus',expire);document.removeEventListener('visibilitychange',expire)}
  },[localState])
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
  const expiry=Math.min(historical?.expiresAt??Infinity,...[prepared?.snapshot,answer,plot,correction?.target].filter((s):s is DraftSnapshot=>Boolean(s)).map(s=>Date.parse(s.expires_at)))
  useEffect(()=>{
    if(!Number.isFinite(expiry))return
    const check=()=>{
      if(Date.now()>=expiry){cancelGraphReveal();++generation.current;jobs.retire();reviewSubmitting.current=false;setRecheckInterrupted(false);setPrepared(null);setAnswer(null);setPlot(null);setPhase('idle');setExpired(true);setQuestionLineage(null);setCorrection(null);setHistory([]);setHistorical(null);setTeacherComment('')}
    }
    const timer=setTimeout(check,Math.max(0,expiry-Date.now()))
    document.addEventListener('visibilitychange',check);window.addEventListener('focus',check)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check)}
  },[expiry,jobs])
  const current=(g:number)=>!closed.current&&generation.current===g&&!staleRef.current&&isSessionCurrent(sessionGeneration)&&isSourceCurrent()
  const focusFormula=()=>{cancelFormulaFocus();const g=generation.current;formulaFocusLease.current=deferPrivateFormulaFocus(props.host,()=>textarea.current,()=>current(g))}
  const reader=effectiveReader(capabilities,providerPreferences,localState,hostedProfile,sameHostState),{localReady,selectedHosted,selectedServer}=reader
  const visualFeature=visualMode==='selected'&&selection.visual?.kind==='ink'?'ink_reading':'image_reading'
  const selectedServerReader=selectedHosted??selectedServer
  const hostedRoute:HostedRecognitionRoute|undefined=selectedServerReader&&reader.offered(visualFeature)?{profile:selectedServerReader,roomId,mode:selectedServer?'same_host':'hosted'}:undefined
  const localRoute=localReady&&reader.offered(visualFeature)&&localState?.model?.vision?{session:localState.session,model:localState.model}:undefined
  const semanticEnabled=reader.offered('word_problem')
  const semanticRoute:SemanticRoute|null=semanticEnabled&&localReady&&localState?.model?.semantic===true?{
    key:'device:'+localEpoch+':'+localState.model.digest,label:localState.model.name,destination:'device',interpret:(text,signal)=>localState.session.interpretReview(localState.model!,text,signal)
  }:semanticEnabled&&selectedServerReader?.sources.includes('word_problem')?{
    key:(selectedServer?'server:':'hosted:')+selectedServerReader.revision,label:selectedServerReader.label,destination:selectedServer?'server':'hosted',
    interpret:(text,signal)=>interpretHostedReview({profile:selectedServerReader,roomId,mode:selectedServer?'same_host':'hosted'},text,signal)
  }:null
  const visibleQuestionLineage=currentQuestionLineage(questionLineage,semanticRoute?.key??null)
  useEffect(()=>{
    if(!questionLineage)return
    const expire=()=>{if(!currentQuestionLineage(questionLineage,semanticRoute?.key??null))setQuestionLineage(old=>old===questionLineage?null:old)}
    expire();const timer=setTimeout(expire,Math.max(0,questionLineage.expiresAt-Date.now()));window.addEventListener('focus',expire);document.addEventListener('visibilitychange',expire)
    return ()=>{clearTimeout(timer);window.removeEventListener('focus',expire);document.removeEventListener('visibilitychange',expire)}
  },[questionLineage,semanticRoute?.key])
  const valid=()=>{if(!isSourceCurrent()){markStale();return false}return !staleRef.current&&isSessionCurrent(sessionGeneration)}
  const latestSnapshot=()=>[answer,plot,prepared?.snapshot].filter((s):s is DraftSnapshot=>Boolean(s)).sort((a,b)=>b.input_revision-a.input_revision)[0]
  const rememberRevision=(snapshot:DraftSnapshot,original?:string,edited?:string)=>{
    if(!snapshot.revision)return
    const entry={job:snapshot.job_id,revision:snapshot.input_revision,review:snapshot.revision,original,edited}
    setHistory(rows=>[...rows.filter(r=>r.job!==entry.job),entry].slice(-8))
  }
  const startCorrection=()=>{
    const target=latestSnapshot()
    if(!capabilities.recheck||!prepared||!target||phase!=='idle'||reviewSubmitting.current||recheckInterrupted||!valid())return false
    // The previous result immediately disappears from this workspace. Keep its
    // exact private authority only until the next admitted revision atomically
    // retires it server-side; no shared object is ever edited here.
    setHistorical(historicalResult(answer,plot)??historical);cancelGraphReveal();++generation.current;jobs.advance();setCorrection({target,original:{...form},request:prepared.request});setPrepared(null);setAnswer(null);setPlot(null);setMessage('');setExpired(false)
    focusFormula();return true
  }
  const patch=(next:Partial<WorkspaceForm>)=>{
    if(!valid()||correction&&phase!=='idle')return
    setPendingTool(null)
    if(next.text!==undefined&&next.text!==inkReading?.text)setInkReading(null)
    if(correction){setMessage('');setForm(f=>({...f,...next}));return}
    if(capabilities.recheck&&prepared&&phase==='idle'&&startCorrection()){setForm(f=>({...f,...next}));return}
    retire(true);setForm(f=>({...f,...next}))
  }
  const prepare=async()=>{
    if(phase!=='idle'||reviewSubmitting.current||!valid()||visualMode||!detached&&selection.visual&&!visualReviewed)return
    if(!detached&&selection.items.length>0&&(!digests||!included.length||!selectionApplied)){setMessage('Review the selected sources and explicitly include at least one, or choose typed input.');return}
    const earlier=correction
    if(earlier){++generation.current;jobs.advance();setMessage('');setExpired(false)}else retire(true)
    const g=generation.current
    let request:InterpretRequest
    try{
      const params=buildIntent(form,Boolean(earlier),sourceUnitsForForm(visibleQuestionLineage,form)),v=++revision.current
      request={schema_version:1,kind:'interpret',request_id:createPrivateTabScope().slice(0,32),tab_scope:scope,input_revision:v,
        source:{kind:'typed',origin:'teacher_authored',source_version:v,text:form.text},...params}
    }catch(error){setMessage(error instanceof Error?error.message:'Correct the private input.');return}
    reviewSubmitting.current=true;setPhase('interpret')
    try{
      const work:InterpretRequest|RecheckRequest=earlier?{...request,kind:'recheck',target:draftRef(earlier.target),reason:'reading',teacher_comment:teacherComment.trim()||null,complex_requested:form.domain==='complex'}:request
      const snapshot=await jobs.run(work,()=>current(g))
      if(snapshot&&current(g)){
        setPrepared({request,snapshot})
        if(earlier){rememberRevision(snapshot,earlier.original.text,form.text);setCorrection(null);setTeacherComment('')}
      }
      else if(!isSourceCurrent()&&!closed.current)markStale()
    }catch(error){if(current(g))setMessage(requestFailure(error,'Could not prepare the private reading. Check the input, then retry.'))}
    finally{if(current(g)){reviewSubmitting.current=false;setPhase('idle')}}
  }
  const beginGraphReveal=(origin:HTMLElement,g:number)=>{
    cancelGraphReveal()
    const ticket=createGraphRevealIntent(props.host,origin,()=>current(g))
    graphReveal.current=ticket
    return ticket
  }
  const doPlot=async(base:InterpretRequest,parent:DraftSnapshot,reading:ProposedReading,g:number,ticket:GraphRevealIntent)=>{
    if(!capabilities.plot||!current(g)){ticket.cancel();return}
    if(calculusGraphAction(base.operation)&&!checkedCalculusPreview(base,parent,reading)){ticket.cancel();return}
    setMessage('');setPhase('preview');setPlot(null)
    try{
      const snapshot=await jobs.run({...base,kind:'preview',request_id:createPrivateTabScope().slice(0,32),target:draftRef(parent),confirmed_reading:reading,choice:base.operation==='solve_and_graph'?choice:'residual'},()=>current(g))
      if(snapshot&&current(g)){
        if(snapshot.outcome.status==='plot_only'&&snapshot.outcome.plot.kind==='3d')ticket.bind(snapshot.job_id)
        else ticket.cancel()
        setPlot(snapshot)
      }else{ticket.cancel();if(!isSourceCurrent()&&!closed.current)markStale()}
    }catch(error){ticket.cancel();if(current(g))setMessage(requestFailure(error,'Graph preview unavailable. You may retry; any checked answer is unchanged.'))}
    finally{if(current(g))setPhase('idle')}
  }
  const confirm=async(origin:HTMLElement)=>{
    if(phase!=='idle'||recheckInterrupted||!prepared||prepared.snapshot.outcome.status!=='reading_ready'||prepared.snapshot.outcome.reading.uncertain_spans.length||!valid())return
    const {request:base,snapshot:parent}=prepared,reading=prepared.snapshot.outcome.reading,g=generation.current
    setMessage('');setAnswer(null);setPlot(null)
    const ticket=base.operation==='create_graph'||base.operation==='solve_and_graph'?beginGraphReveal(origin,g):null
    if(base.operation==='create_graph'&&ticket){await doPlot(base,parent,reading,g,ticket);return}
    setPhase('verify')
    try{
      const snapshot=await jobs.run({...base,kind:'verify',request_id:createPrivateTabScope().slice(0,32),target:draftRef(parent),confirmed_reading:reading},()=>current(g))
      if(snapshot&&current(g)){
        setAnswer(snapshot)
        if(base.operation==='solve_and_graph'&&snapshot.outcome.status==='exact_checked'&&ticket)await doPlot(base,snapshot,reading,g,ticket)
        else ticket?.cancel()
      }else{ticket?.cancel();if(!isSourceCurrent()&&!closed.current)markStale()}
    }catch(error){ticket?.cancel();if(current(g))setMessage(requestFailure(error,'Could not complete the checked calculation. Retry or edit the formula.'))}
    finally{if(current(g))setPhase('idle')}
  }
  const recheck=async(reason:'calculation'|'graph')=>{
    const target=reason==='calculation'?answer:plot
    if(!capabilities.recheck||!prepared||!target||phase!=='idle'||reviewSubmitting.current||recheckInterrupted||!valid())return
    setHistorical(historicalResult(answer,plot)??historical);cancelGraphReveal();reviewSubmitting.current=true
    const base=prepared.request,v=++revision.current,g=++generation.current
    jobs.advance();setMessage('');setExpired(false)
    if(reason==='calculation'){setAnswer(null);setPlot(null)}else setPlot(null)
    setPhase(reason==='calculation'?'recheck_calculation':'recheck_graph')
    try{
      const work:RecheckRequest={...base,kind:'recheck',input_revision:v,request_id:createPrivateTabScope().slice(0,32),target:draftRef(target),reason,teacher_comment:teacherComment.trim()||null}
      const snapshot=await jobs.run(work,()=>current(g))
      if(snapshot&&current(g)){
        if(snapshot.outcome.status==='cancelled'||snapshot.outcome.status==='stale'){
          // A server-side retirement can retain an earlier pending revision
          // disposition. Neither that receipt nor its old parent is current.
          setRecheckInterrupted(true);setAnswer(null);setPlot(null)
          setMessage('The private recheck was retired. Start a new private review; the prior result is not current.')
          return
        }
        rememberRevision(snapshot);setTeacherComment('')
        if(reason==='calculation'){
          setAnswer(snapshot);setPrepared(p=>p&&({...p,request:{...p.request,input_revision:v}}))
        }else{setPlot(snapshot);if(snapshot.revision?.disposition!=='unchanged'||snapshot.outcome.status!=='plot_only')setAnswer(null)}
      }else if(!isSourceCurrent()&&!closed.current)markStale()
    }catch(error){if(current(g)){setRecheckInterrupted(true);setAnswer(null);setPlot(null);setMessage(requestFailure(error,'The private recheck did not finish. Start a new private review; the prior result is no longer shown as current.'))}}
    finally{if(current(g)){reviewSubmitting.current=false;setPhase('idle')}}
  }
  const replaceWithTyped=()=>{
    reviewedInkIdentity.current=null;setSemanticText(null);retire();setVisualMode(null);setVisualReviewed(false);setTidyMode(null);setConversionPending(false);setInkReading(null);detachedRef.current=true;staleRef.current=false;setDetached(true);setStale(false);setDigests(null);setForm(initialForm(capabilities));setChoice('residual');setReviewOpen(false)
    focusFormula()
  }
  const openVisual=(mode:'selected'|'local',convert=false,handwriting=false)=>{
    setSemanticText(null)
    if(mode==='selected'&&(!selection.visual||!valid()))return
    if(mode==='local'){detachedRef.current=true;staleRef.current=false;setDetached(true);setStale(false);setDigests(null)}
    reviewedInkIdentity.current=null;retire();setVisualReviewed(false);setInkReading(null);setTidyMode(null);setConversionPending(convert);setHandwritingMode(handwriting);setForm(initialForm(capabilities));setChoice('residual');setVisualMode(mode);setReviewOpen(false)
  }
  const acceptVisual=(text:string,ink?:ReviewedInkIdentity)=>{
    if(!valid())return false
    let reviewedInk:{text:string;rows:ReturnType<typeof freezeTidyRows>}|null=null
    if(!detachedRef.current&&visualMode==='selected'&&selection.visual?.kind==='ink'){
      if(!ink||!sameVisualInk(selection.visual,api,ink.identity)||ink.rows&&!sameTidyRows(api,selection.visual,ink.rows)){markStale();return false}
      reviewedInkIdentity.current=ink
      if(tidyEligible&&ink.rows)reviewedInk={text,rows:ink.rows}
    }
    const convert=Boolean(reviewedInk)&&conversionPending
    retire();setVisualMode(null);setVisualReviewed(true);setConversionPending(false);setInkReading(reviewedInk);setForm(f=>({...f,text}))
    if(convert)setTidyMode('copy')
    else focusFormula()
    return true
  }
  const initialText=!detached&&selection.items.length===1?selection.items[0].formula??'':''
  const reviewedWork=Boolean(prepared||answer||plot||correction||historical||history.length||questionLineage||teacherComment||inkReading)
  // A discarded private crop leaves an empty detached draft, not work to lose.
  // Still protect actual formula edits, controls and live selected-source order.
  const editedDraft=JSON.stringify(form)!==JSON.stringify(initialForm(capabilities,initialText))||choice!=='residual'||!detached&&(ordered.some((n,i)=>n!==i)||included.join(',')!==(selection.items.length===1?'0':''))
  const requestTool=(label:string,action:()=>void,confirm=reviewedWork||editedDraft)=>{
    if(!confirm){action();return}
    switchOrigin.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setPendingTool({label,action,generation:generation.current})
  }
  const cancelSwitch=()=>{const origin=switchOrigin.current;switchOrigin.current=null;setPendingTool(null);requestAnimationFrame(()=>{if(origin?.isConnected)origin.focus()})}
  const useTyped=()=>requestTool('typed input',replaceWithTyped,!stale&&(reviewedWork||editedDraft))
  const startVisual=(mode:'selected'|'local',convert=false,handwriting=false)=>requestTool(mode==='local'?'local image review':convert?'typeset copy':'selected source review',()=>openVisual(mode,convert,handwriting))
  const startConvert=()=>{
    if(!tidyEligible||!valid()||selection.visual?.kind!=='ink'||detachedRef.current)return
    if(inkReading){if(!sameTidyRows(api,selection.visual,inkReading.rows)){markStale();return}setTidyMode('copy')}
    else startVisual('selected',true,true)
  }
  const applySelection=()=>{
    if(!valid())return
    retire()
    // Multiple sources are context for the teacher's manual composition, not
    // an inferred system of equations. Preserve their inclusion/order locally.
    const selected=ordered.filter(i=>included.includes(i))
    setForm(f=>({...f,text:selected.length===1?reviewedSourceDraft(selection.items[selected[0]]):''}))
    setSelectionApplied(true);setReviewOpen(false);focusFormula()
  }
  const changeInclusion=(next:number[])=>{retire();setIncluded(next);setSelectionApplied(false);setForm(f=>({...f,text:''}))}
  const move=(index:number,delta:number)=>{
    const next=ordered.slice();const pos=next.indexOf(index);const insert=pos+delta
    if(insert<0||insert>=next.length)return
    retire();[next[pos],next[insert]]=[next[insert],next[pos]];setOrdered(next);setSelectionApplied(false);setForm(f=>({...f,text:''}))
  }
  const ready=prepared?.snapshot.outcome.status==='reading_ready'
  const notationIssues=workspaceNotationIssues(form)
  const reviewFocus=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(ready)reviewFocus.current?.focus()},[ready])
  const goodAnswer=answer?.outcome.status==='exact_checked'||answer?.outcome.status==='numerical_estimate'
  const calculusPlotLabel=capabilities.plot&&prepared?.snapshot.outcome.status==='reading_ready'&&answer&&checkedCalculusPreview(prepared.request,answer,prepared.snapshot.outcome.reading)?calculusGraphAction(prepared.request.operation):null
  const busy=phase!=='idle'
  const currentReview=latestSnapshot()?.revision
  const calculationRecheckAllowed=answer&&['exact_checked','numerical_estimate','unsupported','unresolved','conflicting_checks'].includes(answer.outcome.status)&&!(answer.revision?.reason==='calculation'&&answer.revision.disposition!=='unchanged')
  const graphRecheckFailed=plot?.revision?.reason==='graph'&&plot.revision.disposition!=='unchanged'
  const editedDomain=()=>{
    if(form.domain==='complex')return 'Complex numbers (unsupported)'
    try{return domainLabel(buildIntent(form,true).domain)}catch{return 'Not fully specified'}
  }
  const goTo=(element:HTMLElement|null)=>{
    element?.focus({preventScroll:true})
    element?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  const openPractice=()=>{
    if(!valid())return
    const empty:CapturedSelection={items:[],nativeSelection:[],equationId:null,omitted:0}
    // Do not transfer a detached private math draft or a selected image.
    const capture=detachedRef.current||selection.visual?.kind==='image'?empty:selection
    if(!props.onPractice(capture))setHubNotice('Practice is not ready or the selected source changed. Close and reselect, then try again.')
  }
  const beginPractice=()=>requestTool('practice questions',openPractice)
  const beginSemantic=()=>{if(!valid())return;requestTool('word problem interpretation',()=>{if(!valid())return;const text=detached||visualReviewed||!selection.items.length&&!selection.visual?form.text:'';retire();setSemanticSourceKind('typed');setSemanticText(text)},reviewedWork)}
  const selectedVisual=Boolean(!detached&&selection.visual&&!visualReviewed)
  const anglesRelevant=Boolean(form.angles)||/\b(?:sin|cos|tan|sec|csc|cot|asin|acos|atan|arcsin|arccos|arctan)\b/i.test(form.text)
  const angleSelect=<label>Angle units (if applicable)<select aria-label="Angle units" value={form.angles} onChange={e=>patch({angles:e.target.value as WorkspaceForm['angles']})}><option value="">Not specified</option><option value="radians">Radians</option><option value="degrees">Degrees (requires conversion)</option></select></label>
  const visualSource=(capabilities.image||capabilities.ink)&&!busy?<section ref={visualSection} tabIndex={-1} className="assist-source assist-visual-source" aria-label="Private image or ink sources">
          {visualReviewed?<p className="workspace-inspector-note">Visual reading reviewed. Private image bytes have been released; only your copied formula remains.</p>:<h3>Image or ink</h3>}
          {!detached&&selection.visual?<button type="button" className="workspace-inspector-action" onClick={()=>startVisual('selected')}>{visualReviewed?'Review selected source again':selection.visual.kind==='image'?'Review selected image':'Review selected ink'}</button>:null}
          {capabilities.image?<button type="button" className="workspace-inspector-action" onClick={()=>startVisual('local')}>Use a private local image</button>:null}
          {handwritingEligible&&!detached?<div className="assist-actions">{tidyEligible?<button type="button" className="workspace-inspector-action" onClick={()=>{if(valid())setTidyMode('smooth')}}><Icon name="inkSmoothing"/><span>Smooth strokes</span></button>:null}
            <button type="button" className="workspace-inspector-action" onClick={()=>startVisual('selected',false,true)}>Read handwriting</button>
            {tidyEligible?<button type="button" className="workspace-inspector-action" onClick={startConvert}>Typeset copy</button>:null}</div>:null}
          {capabilities.image?<button type="button" className="workspace-inspector-action" onClick={()=>startVisual('local',false,true)}>Read handwriting photo</button>:null}
          {!detached&&selection.visual&&!visualReviewed?<button ref={typedAlternative} type="button" className="workspace-inspector-action" onClick={useTyped}>Use typed input instead</button>:null}
          {!selection.visual&&!visualReviewed?<p className="workspace-inspector-note">{capabilities.image&&capabilities.ink?'Select one classroom image or ordinary pen strokes':capabilities.image?'Select one classroom image':'Select ordinary pen strokes'} before opening AI tools. No full board capture.</p>:null}
          {capabilities.tidy&&(detached||!tidyEligible)&&!visualReviewed?<p className="workspace-inspector-note">For smoothing, draw with the pen, select complete unlocked ordinary strokes (no mixed, locked or incomplete groups), then reopen AI tools. Preview a separate copy; letters are not recognized or rewritten.</p>:null}
        </section>:null
  return createPortal(<InspectorFrame kind="Math assist" title="AI tools" tabs={TABS} active={activeTab} onTab={id=>{
    if(id==='settings'){cancelGraphReveal();setActiveTab('settings')}
    else if(id==='workspace')setActiveTab('workspace')
  }} onClose={props.onClose}>
    <div className="assist-tab-surface" hidden={activeTab!=='workspace'}>
    <div className="assist-workspace" role="dialog" aria-modal="false" aria-label="Private math assistance" onKeyDown={e=>{
      e.stopPropagation()
      if(e.key==='Escape'&&!reviewOpen){e.preventDefault();if(pendingTool)cancelSwitch();else props.onClose()}
    }}>
      <p className="assist-privacy"><Icon name="eyeOff" size={16}/><span><strong>Teacher draft.</strong> {privateSharingGuidance}</span></p>
      {pendingTool?<section className="assist-note" aria-label="Confirm tool switch" data-private-tool-switch="true"><strong>Start {pendingTool.label}?</strong><p>This replaces your current private draft or checked result. Nothing is shared. Cancel to keep your work.</p><div className="assist-actions"><button ref={switchCancel} className="workspace-inspector-action" onClick={cancelSwitch}>Keep current draft</button><button className="workspace-inspector-action is-primary" onClick={()=>{const pending=pendingTool;setPendingTool(null);switchOrigin.current=null;if(valid()&&pending.generation===generation.current)pending.action()}}>Switch and start new draft</button></div></section>:null}
      {!visualMode&&!tidyMode&&!reviewOpen&&!stale&&semanticText===null?<section className="assist-hub" aria-label="AI tools navigation">
        {!busy?<div className="assist-hub-actions">

          <button ref={hubFocus} type="button" className="assist-hub-tool" onClick={()=>goTo(textarea.current??reviewFocus.current??typedAlternative.current??visualSection.current)}>
            <Icon name="graph" size={19}/><span>{capabilities.checked&&capabilities.plot?'Solve & graph tools':capabilities.checked?'Solve & check tools':'Graph tools'}</span><Icon name="chevronDown" className="assist-hub-chevron"/>
          </button>
          {capabilities.word_problem?<button type="button" className="assist-hub-tool" onClick={beginSemantic}><Icon name="info" size={16}/><span>Interpret word problem</span><Icon name="chevronDown" className="assist-hub-chevron"/></button>:null}
          {props.practiceAvailable?<button type="button" className="assist-hub-tool" onClick={beginPractice}>
            <Icon name="practiceStudy" size={16}/><span>Practice questions</span><Icon name="chevronDown" className="assist-hub-chevron"/>
          </button>:null}
          {capabilities.image||capabilities.ink?<button type="button" className="assist-hub-tool" onClick={()=>goTo(visualSection.current)}>
            <Icon name="pen" size={19}/><span>{capabilities.image&&capabilities.ink?'Image & ink':capabilities.image?'Image review':'Ink tools'}</span><Icon name="chevronDown" className="assist-hub-chevron"/>
          </button>:null}
        </div>:null}
        <div className="assist-availability" role="status">
          <p className="assist-hub-status"><Icon name="info" size={16}/><strong>{reader.label}.</strong></p>
          <p className="assist-hub-status">{!reader.kind?'Manual entry is available.':!reader.anySupported?'No enabled reading matches this reader.':reader.anyOffered?'Enabled readings require approval.':'Automatic reading off by preference.'}</p>
        </div>
        {hubNotice?<p role="status" className="workspace-inspector-note">{hubNotice}</p>:null}
      </section>:null}
      {stale?<div role="alert" className="assist-note"><strong>Source changed</strong><p>The selection was changed, edited or removed. Reselect it on the board and open AI tools again, or start with new typed input.</p><button className="workspace-inspector-action" onClick={useTyped}>Start with typed input</button><button className="workspace-inspector-action" onClick={props.onClose}>Close and reselect</button></div>:<>
        {semanticText!==null?<SemanticProblemPanel initialText={semanticText} sourceKind={semanticSourceKind} route={semanticRoute} capabilities={capabilities} isCurrent={localCurrent}
          onAccept={(next,lineage)=>{if(valid()){retire();setQuestionLineage(lineage??null);setSemanticText(null);detachedRef.current=true;setDetached(true);setDigests(null);setForm(next);focusFormula()}}}
          onClose={()=>setSemanticText(null)} onSettings={()=>setActiveTab('settings')}/>:tidyMode&&selection.visual?.kind==='ink'?<Suspense fallback={<p role="status">Opening private ink review…</p>}>
          {tidyMode==='smooth'?<TidyPanel mode="smooth" roomId={roomId} scope={scope} api={api} selection={selection.visual} sessionGeneration={sessionGeneration}
            isCurrent={()=>!closed.current&&!staleRef.current&&isSourceCurrent()} inkBoardSettled={props.inkBoardSettled} inkBoardRevision={props.inkBoardRevision} forgetInkIntent={props.forgetInkIntent} track={props.trackPlacement} onClose={()=>setTidyMode(null)}/>
          :inkReading?<TidyPanel mode="copy" reviewedText={inkReading.text} reviewedRows={inkReading.rows} roomId={roomId} scope={scope} api={api} selection={selection.visual} sessionGeneration={sessionGeneration}
            isCurrent={()=>!closed.current&&!staleRef.current&&isSourceCurrent()} inkBoardSettled={props.inkBoardSettled} inkBoardRevision={props.inkBoardRevision} forgetInkIntent={props.forgetInkIntent} track={props.trackPlacement} onClose={()=>setTidyMode(null)}/>:null}
        </Suspense>:visualMode?<Suspense fallback={<p role="status">Opening private visual source…</p>}>
          {conversionPending?<p className="workspace-inspector-note">Review the selected ink first. You will then explicitly confirm a separate editable copy; your original strokes remain.</p>:null}
          <VisualEditor key={visualMode+':'+handwritingMode} handwriting={handwritingMode} allowLiteralCopy={conversionPending} roomId={roomId} scope={scope} api={api}
          source={visualMode==='selected'?selection.visual??null:null} isCurrent={()=>!closed.current&&isSessionCurrent(sessionGeneration)&&isSourceCurrent()}
          localRoute={localRoute} hostedRoute={hostedRoute} onAccept={acceptVisual} onAcceptQuestion={capabilities.word_problem&&!conversionPending?(text,ink)=>{if(acceptVisual(text,ink)){setSemanticSourceKind(visualMode==='selected'&&selection.visual?.kind==='ink'?'ink':'image');setSemanticText(text)}}:undefined} onClose={()=>{setVisualMode(null);setConversionPending(false)}}/></Suspense>:<>

        {selectedVisual?visualSource:null}
        {!detached&&selection.visual&&!visualReviewed?<p className="workspace-inspector-note">Review the selected crop or enter a separate typed formula before checking.</p>:null}
        {!detached&&(selection.items.length>0||selection.omitted>0)?<section className="assist-source" aria-label="Captured board sources">
          <h3>Selected source{selection.items.length===1?'':'s'}</h3>
          {selection.omitted>0?<p>Only up to eight supported text/equation items are captured. {selection.omitted} item(s) omitted.</p>:null}
          {ordered.filter(i=>included.includes(i)).map(i=><div className="assist-captured" key={selection.items[i].id}><small>{selection.items[i].kind==='equation'?'Equation · local content revision':'Native text · version '+selection.items[i].version}</small>
            {selection.items[i].kind==='equation'?<EquationRenderer latex={selection.items[i].original}/>:<code>{selection.items[i].original}</code>}
            {selection.items[i].formula===null?<p>Manual correction needed. This presentation notation is not translated automatically.</p>:null}
            {(()=>{const raw=selection.items[i].original,span=ambiguousMathSpan(raw);return span?<p role="alert" className="workspace-inspector-note">{notationMessage} Review <mark>{raw.slice(span.start,span.end)}</mark> in the original source.</p>:null})()}
            {digests?<small>Source digest {digests[i].slice(0,12)}… · local only</small>:null}</div>)}
          <div className="assist-actions"><button className="workspace-inspector-action" onClick={()=>setReviewOpen(true)}>Review selected sources</button><button className="workspace-inspector-action" onClick={useTyped}>Use typed input instead</button></div>
          <p className="workspace-inspector-note">Only your reviewed typed copy is submitted. The original and its lineage remain in this tab.</p>
        </section>:null}
        {visibleQuestionLineage?<details className="assist-reader-details" aria-label="Private question interpretation provenance"><summary>Private question interpretation details</summary><dl><dt>Source</dt><dd>{visibleQuestionLineage.sourceKind==='typed'?'Typed question':visibleQuestionLineage.sourceKind==='image'?'Teacher-reviewed image text':'Teacher-reviewed ink text'}</dd><dt>Reader</dt><dd>{visibleQuestionLineage.readerLabel}</dd><dt>Reader version binding</dt><dd>{visibleQuestionLineage.readerKey.split(':').at(-1)?.slice(0,16)}…</dd><dt>Original question</dt><dd>{visibleQuestionLineage.original}</dd><dt>Reviewed extraction</dt><dd><code>{visibleQuestionLineage.reviewedForm.text}</code></dd>{visibleQuestionLineage.localProof?<><dt>Checked source relation</dt><dd>{visibleQuestionLineage.localProof.relation.replaceAll('_',' ')}</dd><dt>Source units</dt><dd>{sourceUnitsForForm(visibleQuestionLineage,form).map(u=>u.variable+': '+u.unit).join(', ')||'None retained for current input'}</dd></>:null}<dt>Current input</dt><dd>{questionReadingChanged(visibleQuestionLineage,form)?'Teacher edited the extraction or its constraints; review this revision independently.':'Matches the teacher-reviewed extraction.'}</dd><dt>Checked math version</dt><dd>{answer?.outcome.status==='exact_checked'?answer.provenance?.engine_version??'Independently checked; version unavailable':plot?.outcome.status==='plot_only'?plot.provenance?.engine_version??'Native graph checked; version unavailable':'Not independently checked yet'}</dd></dl><p className="workspace-inspector-note">Private, short-lived in this tab only. A checked calculation or graph certifies the reviewed mathematical input, not the original real-world context.</p></details>:null}
        {!ready&&(detached||!selection.visual||visualReviewed)?<section className="assist-form" aria-label="Mathematical input">
          {correction?<h3>Correct the mathematical reading</h3>:null}
          {correction?<>
            <ReadingDifference original={correction.original.text} edited={form.text}/>
            <p className="workspace-inspector-note">Original domain: {correction.original.domain==='complex'?'Complex numbers (unsupported)':domainLabel(correction.request.domain)} · Edited domain: {editedDomain()}</p>
            {correction.original.operation!==form.operation||correction.original.variables!==form.variables?<p className="workspace-inspector-note">Original: {operationLabels[correction.original.operation]} · {correction.original.variables||'No variables'}; edited: {operationLabels[form.operation]} · {form.variables||'No variables'}</p>:null}
          </>:null}
          <label>Private formula<textarea ref={textarea} value={form.text} onChange={e=>patch({text:e.target.value})} aria-invalid={Boolean(ambiguousMathSpan(form.text))} maxLength={2000} rows={3} placeholder="e.g. x^2 - 5*x + 6 = 0" spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"/></label>
          {notationIssues.filter(v=>v.label==='Private formula').map(({label,raw,span})=><p className="workspace-inspector-note" role="alert" key={label}>{notationMessage} Review <mark>{raw.slice(span.start,span.end)}</mark> in the original formula.</p>)}
          <div className="assist-input-grid"><label>Operation<select aria-label="Operation" value={form.operation} onChange={e=>patch({operation:e.target.value as WorkspaceOperation})}>
            {availableOperations(capabilities).map(o=><option key={o} value={o}>{operationLabels[o]}</option>)}
          </select></label>
          <label>Variables<input value={form.variables} onChange={e=>patch({variables:e.target.value})} placeholder="x or x,y" maxLength={60} spellCheck={false}/></label></div>
          <DomainInputs form={form} patch={patch} complexCorrection={Boolean(correction)}/>
          {form.operation==='evaluate'?<label>Evaluation point (if one variable)<input value={form.point} aria-invalid={Boolean(ambiguousMathSpan(form.point))} maxLength={512} onChange={e=>patch({point:e.target.value})}/></label>:null}
          {notationIssues.filter(v=>v.label!=='Private formula').map(({label,raw,span})=><p className="workspace-inspector-note" role="alert" key={label}>{label}: {notationMessage} Review <mark>{raw.slice(span.start,span.end)}</mark>.</p>)}
          {anglesRelevant?angleSelect:null}
          {form.operation==='create_graph'?<p className="workspace-inspector-note">Give the orientation explicitly: y=f(x), x=f(y) or z=f(x,y), with matching variables.</p>:null}
          {form.operation==='solve_and_graph'?<label>Graph representation<select aria-label="Graph representation" value={choice} onChange={e=>{retire(true);setChoice(e.target.value as 'residual'|'two_curves')}}><option value="residual">Residual: left − right</option><option value="two_curves">Both sides as separate curves</option></select></label>:null}
          {correction?<label>Teacher comment (optional)<textarea className="assist-teacher-comment" value={teacherComment} disabled={busy} onChange={e=>setTeacherComment(e.target.value)} maxLength={160} rows={2}/></label>:null}
          {!ready?<button className="workspace-inspector-action is-primary" disabled={busy||notationIssues.length>0} onClick={()=>void prepare()}>{correction?'Review corrected reading':prepared?'Retry interpretation':'Review interpretation'}</button>:null}
          {correction?<button className="workspace-inspector-action" disabled={busy} onClick={()=>{retire();setForm(initialForm(capabilities));focusFormula()}}>Discard correction and start again</button>:null}
          {!anglesRelevant?<details className="assist-reader-details assist-angle-optional"><summary>Optional angle units</summary>{angleSelect}</details>:null}
          <p className="workspace-inspector-note">Use explicit equations and real domains. {capabilities.word_problem?'For a written question, choose Interpret word problem.':'Enter or correct the formula yourself.'}</p>
        </section>:null}
        {expired?<p className="assist-note" role="status">Private draft expired. Review the input again to continue.</p>:null}
        {message?<p className="assist-note" role="status">{message}</p>:null}
        {busy?<div className="assist-busy" role="status">{phase==='interpret'?'Preparing reading…':phase==='verify'?'Checking calculation…':phase==='recheck_calculation'?'Independently rechecking calculation…':phase==='recheck_graph'?'Reconstructing and rechecking graph…':'Building native graph…'} <button className="workspace-inspector-action" onClick={()=>retire()}>Cancel</button></div>:null}
        {prepared?ready&&prepared.snapshot.outcome.status==='reading_ready'?<>
          <div tabIndex={-1} ref={reviewFocus}><ReviewReading reading={prepared.snapshot.outcome.reading} originalText={prepared.request.source.kind==='typed'?prepared.request.source.text:''} confirmed={Boolean(answer||plot)||phase==='verify'||phase==='preview'}/></div>
          <div className="assist-actions">
            {!answer&&!plot&&!busy&&!recheckInterrupted?<button className="workspace-inspector-action is-primary" disabled={prepared.snapshot.outcome.reading.uncertain_spans.length>0} onClick={e=>void confirm(e.currentTarget)}>{operationLabels[form.operation]}</button>:null}
            <button className="workspace-inspector-action" disabled={busy&&Boolean(capabilities.recheck)||recheckInterrupted} onClick={()=>{if(!startCorrection()){retire(true);focusFormula()}}}>Edit / back</button>
          </div>
        </>:<OutcomeNotice snapshot={prepared.snapshot}/>:null}
        {answer&&phase!=='recheck_graph'?goodAnswer&&(answer.outcome.status==='exact_checked'||answer.outcome.status==='numerical_estimate')?<CheckedAnswer outcome={answer.outcome}/>:<>
          <OutcomeNotice snapshot={answer}/>{!capabilities.recheck?<button className="workspace-inspector-action" disabled={busy} onClick={e=>void confirm(e.currentTarget)}>Retry calculation</button>:null}
        </>:null}
        {plot?plot.outcome.status==='plot_only'?<Suspense fallback={<p role="status">Loading native preview…</p>}><Plot snapshot={plot} navigate onRevealNativeScene={target=>graphReveal.current?.reveal(plot.job_id,target)}/></Suspense>:<OutcomeNotice snapshot={plot}/>:null}
        {capabilities.plot&&prepared?.snapshot.outcome.status==='reading_ready'&&!busy&&!correction&&!graphRecheckFailed&&!recheckInterrupted&&(plot?.outcome.status!=='plot_only')&&
          (calculusPlotLabel||form.operation==='create_graph'&&(plot||message)||form.operation==='solve_and_graph'&&answer?.outcome.status==='exact_checked')?
          <button className="workspace-inspector-action" onClick={e=>{if(!valid()||prepared.snapshot.outcome.status!=='reading_ready')return;const g=generation.current;void doPlot(prepared.request,prepared.request.operation==='create_graph'?prepared.snapshot:answer!,prepared.snapshot.outcome.reading,g,beginGraphReveal(e.currentTarget,g))}}>{calculusPlotLabel&&!(plot||message)?calculusPlotLabel:'Retry graph preview'}</button>:null}
        {capabilities.place&&!busy&&!correction&&!recheckInterrupted&&!graphRecheckFailed&&prepared&&(!selection.items.length||detached||digests)&&
          (answer?.outcome.status==='exact_checked'||plot?.outcome.status==='plot_only')?<PublicPlacement
            key={[answer?.job_id,plot?.job_id,scope].join(':')} roomId={roomId} scope={scope} sessionGeneration={sessionGeneration}
            answer={answer} plot={plot} sourceRefs={detached?[]:ordered.filter(i=>included.includes(i)).map(i=>({kind:selection.items[i].kind,object_id:selection.items[i].id,object_version:selection.items[i].version,source_digest:digests![i]}))}
            position={props.placementLocation} track={props.trackPlacement} isCurrent={(()=>{const g=generation.current;return()=>current(g)})()}/>:null}
        {capabilities.recheck&&currentReview&&!recheckInterrupted?<RevisionNotice review={currentReview}/>:null}
        {(recheckInterrupted||!busy&&!correction&&currentReview&&['ambiguous','disagreement'].includes(currentReview.disposition))?<button className="workspace-inspector-action is-primary" onClick={()=>{retire();focusFormula()}}>Start new private review</button>:null}
        {capabilities.recheck&&!busy&&!correction&&!recheckInterrupted&&latestSnapshot()?<section className="assist-reading" aria-label="Private recheck options">
          <h3>Review or recheck</h3><p className="workspace-inspector-note">Choose a separate private source, calculation or graph check. A disagreement or unsupported check is unconfirmed; no classroom object changes or publication.</p>
          <label>Teacher comment (optional)<textarea className="assist-teacher-comment" value={teacherComment} onChange={e=>setTeacherComment(e.target.value)} maxLength={160} rows={2}/></label>
          <p className="workspace-inspector-note">Your comment is a private note, never an instruction that can override mathematical evidence.</p><div className="assist-actions">
            <button className="workspace-inspector-action" onClick={startCorrection}>Check my reading</button>
            {calculationRecheckAllowed?<button className="workspace-inspector-action" onClick={()=>void recheck('calculation')}>Check calculation</button>:null}
            {plot?.outcome.status==='plot_only'?<button className="workspace-inspector-action" onClick={()=>void recheck('graph')}>Check graph</button>:null}
          </div>
        </section>:null}
        {capabilities.recheck&&historical?<details className="assist-reading" aria-label="Previous private result, historical only"><summary>Previous result (historical only)</summary><p className="workspace-inspector-note">Superseded private evidence for comparison. This is not the current answer or graph and cannot be shared.</p><ul>{historical.lines.map((line,i)=><li key={i}>{line}</li>)}</ul></details>:null}
        {capabilities.recheck&&history.length?<details className="assist-reading assist-revision-history"><summary>Private revision history ({history.length})</summary><ol>
          {history.map(item=><li key={item.job}><small>Revision {item.revision} · {item.review.reason}</small><RevisionNotice review={item.review}/>{item.original!==undefined&&item.edited!==undefined?<details><summary>Reading changes</summary><ReadingDifference original={item.original} edited={item.edited}/></details>:null}</li>)}
        </ol></details>:null}
        {!selectedVisual?visualSource:null}
        </>}
      </>}
    </div></div>
    {activeTab==='settings'?<div className="assist-workspace" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();props.onClose()}}}>
      <AISettingsPanel capabilities={capabilities} preferences={providerPreferences} onChange={changeProvider} localState={localState} onLocalChange={changeLocal} isCurrent={localCurrent} hostedProfile={selectedHosted??null} onHostedChange={setHostedProfile} sameHostState={sameHostState} onSameHostChange={setSameHostState} roomId={roomId}/>
    </div>:null}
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
