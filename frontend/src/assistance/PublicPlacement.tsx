/** Explicit preview of the server-minted ordinary object(s), then one
 * separately confirmed same-layer mutation. No board write or save here. */
import { lazy,Suspense,useEffect,useRef,useState } from 'react'
import { GraphCanvas } from '../components/Graph/GraphCanvas.tsx'
import { EquationRenderer } from '../components/Equation/EquationRenderer.tsx'
import { validateGraphSpec } from '../graph/spec.ts'
import { validateScene,type Scene3DSpec } from '../graph3d/spec.ts'
import { isGraphSpec,isScene3DSpec,type AnyGraphSpec,type GraphSpec } from '../types/graph.ts'
import type { EquationObject } from '../types/board.ts'
import type { LessonRecord } from '../types/lesson.ts'
import { fetchRoomLesson } from '../services/lessons.ts'
import { ApiError } from '../services/api.ts'
import { isSessionCurrent } from '../services/session.ts'
import type { PlacementPreviewRequest,PlacementReview,PlacementReceipt,PlacementSourceRef,PlacementPosition,DraftSnapshot,PlacementItem } from './contracts.ts'
import { createPrivateTabScope } from './contracts.ts'
import { privatePlacementCommit,privatePlacementPreview } from './client.ts'
import { sourceDigest } from './workspaceSource.ts'
import { draftRef } from './workspaceJob.ts'
import { isNativeOrderKey } from './nativeOrder.ts'

const SceneCanvas=lazy(async()=>({default:(await import('../components/Graph3D/Graph3DCanvas.tsx')).Graph3DCanvas}))
const noop=()=>{}
const canonical=(v:unknown):string=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}':JSON.stringify(v)??'null'
type PublicObject={kind:'graph';value:GraphSpec|Scene3DSpec}|{kind:'equation';value:EquationObject}|{kind:'text';value:Record<string,unknown>&{id:string;text:string;originalText:string}}
const eqKeys=['id','type','latex','x','y','rotation','scale']
const textKeys=['id','type','x','y','width','height','angle','strokeColor','backgroundColor','fillStyle','strokeWidth','strokeStyle','roughness','opacity','groupIds','frameId','roundness','seed','version','versionNonce','index','isDeleted','boundElements','updated','link','locked','fontSize','fontFamily','text','originalText','textAlign','verticalAlign','containerId','autoResize','lineHeight']
function publicItem(item:PlacementItem):PublicObject{
  const v=JSON.parse(item.payload) as Record<string,unknown>
  if(!v||typeof v!=='object'||Array.isArray(v)||v.id!==item.object_id)throw new Error('Invalid ordinary object.')
  if(item.kind==='graph'){
    const graph=v as unknown as AnyGraphSpec
    if(isGraphSpec(graph)){
      if(validateGraphSpec(graph).length||graph.definition.constructions?.length)throw new Error('Invalid public graph.')
    }else if(isScene3DSpec(graph)){
      if(validateScene(graph).length||graph.definition.constructions?.length||graph.definition.objects.some(o=>o.kind!=='surface'))throw new Error('Invalid public scene.')
    }else throw new Error('Invalid public graph.')
    return {kind:'graph',value:graph}
  }
  if(item.kind==='equation'){
    if(v.type!=='equation'||Object.keys(v).length!==eqKeys.length||Object.keys(v).some(k=>!eqKeys.includes(k))||typeof v.latex!=='string'||!['x','y','scale','rotation'].every(k=>typeof v[k]==='number'&&Number.isFinite(v[k])))throw new Error('Invalid public equation.')
    return {kind:'equation',value:v as unknown as EquationObject}
  }
  if(v.type!=='text'||Object.keys(v).some(k=>!textKeys.includes(k))||!isNativeOrderKey(v.index)||typeof v.text!=='string'||v.text!==v.originalText||v.isDeleted!==false||v.link!==null||v.containerId!==null||v.frameId!==null||v.boundElements!==null||!Array.isArray(v.groupIds)||v.groupIds.length)throw new Error('Invalid public text.')
  return {kind:'text',value:v as Extract<PublicObject,{kind:'text'}>['value']}
}
function savedContent(lesson:LessonRecord,review:PlacementReview):boolean {
  return review.items.every(item=>{
    const obj=publicItem(item)
    if(obj.kind==='graph')return lesson.graphs.some(g=>g.id===item.object_id&&canonical(g)===canonical(obj.value))
    if(obj.kind==='equation')return lesson.equations.some(e=>e.id===item.object_id&&canonical(e)===canonical(obj.value))
    return lesson.elements.some(raw=>{
      const e=raw as Record<string,unknown>
      return e.id===item.object_id&&e.type==='text'&&!e.isDeleted&&canonical(e)===canonical(obj.value)
    })
  })
}
function PreviewObject({object}:{object:PublicObject}){
  if(object.kind==='equation')return <EquationRenderer latex={object.value.latex}/>
  if(object.kind==='text')return <pre className="assist-public-text">{object.value.text}</pre>
  const graph=object.value
  if(isGraphSpec(graph))return <div className="assist-public-chart"><GraphCanvas spec={graph} width={240} height={200} interactive={false} inspectable={false} boardZoom={1}/><ul>{graph.definition.curves.map(c=><li key={c.id}>{c.label}: {c.expression}</li>)}</ul></div>
  if(isScene3DSpec(graph))return <div className="assist-public-chart"><Suspense fallback={<p>Rendering public scene…</p>}><div className="graph3d-body" style={{width:240,height:200}}><SceneCanvas definition={graph.definition} camera={graph.definition.camera} allowAutoFit={false} canNavigate={false} onCameraChange={noop} onPick={noop}/></div></Suspense><strong>{graph.title??'3D graph'}</strong></div>
  return null
}
export type PlacementIntent={operationId:string;objectIds:string[];layer:PlacementItem['kind']|'ink';expires:number}
interface Props {
  roomId:string;scope:string;sessionGeneration:number;answer:DraftSnapshot|null;plot:DraftSnapshot|null;sourceRefs:PlacementSourceRef[]
  position:()=>PlacementPosition;isCurrent:()=>boolean;track:(intent:PlacementIntent)=>void
}
type Pending={request:PlacementPreviewRequest;review:PlacementReview;objects:PublicObject[]}
type Action=PlacementPreviewRequest['projection']['kind']
type Guided={stage:'graph'}|{stage:'answer';anchor:PlacementPosition}|{stage:'done'}
/** Guided sharing deliberately uses two ordinary tickets, never one cross-layer
 * mutation. Anchor the second preview to the confirmed graph's exact public
 * geometry, not an estimate or the teacher's potentially moved viewport. */
function answerBelow(objects:PublicObject[]):PlacementPosition|null{
  if(objects.length!==1||objects[0].kind!=='graph')return null
  const {x,y,width,height}=objects[0].value.placement
  return {x,y:y+height+32,width,height}
}
function previewError(error:unknown):string{
  if(error instanceof ApiError){
    const code=(error.detail as {code?:unknown}|null)?.code
    switch(code){
      case 'ASSISTANCE_BOARD_UNSETTLED':return 'Resolve the ordinary board recovery before adding content.'
      case 'ASSISTANCE_SOURCE_CHANGED':return 'A selected source changed. Review the current source again.'
      case 'ASSISTANCE_NO_FREE_PLACEMENT':return 'No safe free space is available. Pan to a clear part of the board and review again.'
      case 'ASSISTANCE_BOARD_LIMIT':
      case 'ASSISTANCE_GRAPH_LIMIT':return 'The classroom content limit would be exceeded. Nothing was added.'
      case 'ASSISTANCE_CONFLICT':return 'The reviewed draft is no longer current or that item was already accepted. Review the current board.'
    }
    if(error.status===413)return 'The complete selection cannot fit. Select fewer whole steps or save a private worksheet PDF. Nothing was truncated.'
    if(error.status===429)return 'The bounded private review limit was reached. Discard older reviews or try again after they expire.'
  }
  return 'A safe public preview could not be prepared. Nothing was added.'
}
const labels:Record<Action,string>={graph:'graph',answer:'answer',steps:'selected steps'}
export function PublicPlacement(props:Props){
  const [chosen,setChosen]=useState<number[]>([])
  const [pending,setPending]=useState<Pending|null>(null)
  const [receipt,setReceipt]=useState<PlacementReceipt|null>(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [saved,setSaved]=useState(false)
  const [expired,setExpired]=useState(false)
  const [uncertain,setUncertain]=useState(false)
  const [rejected,setRejected]=useState(false)
  const [completed,setCompleted]=useState<Action[]>([])
  const [sharedSteps,setSharedSteps]=useState<number[]>([])
  const [guide,setGuide]=useState<Guided|null>(null)
  const guideRef=useRef<Guided|null>(null)
  const updateGuide=(next:Guided|null)=>{guideRef.current=next;setGuide(next)}
  const active=useRef(true),locked=useRef(false),attempt=useRef<Pending|null>(null),confirmed=useRef(false),latest=useRef(props)
  useEffect(()=>{latest.current=props},[props])
  const current=()=>active.current&&isSessionCurrent(props.sessionGeneration)&&latest.current.isCurrent()
  const discardRemote=(p:Pending)=>{if(!isSessionCurrent(props.sessionGeneration))return;void privatePlacementCommit(props.roomId,{schema_version:1,kind:'placement_discard',tab_scope:props.scope,request_id:p.review.request_id,ticket_id:p.review.ticket_id,target:p.review.target},p.review).catch(()=>{})}
  const discardRef=useRef(discardRemote)
  useEffect(()=>{discardRef.current=discardRemote})
  useEffect(()=>{active.current=true;return()=>{active.current=false;if(attempt.current&&!confirmed.current)discardRef.current(attempt.current)}},[])
  // Ticket expiration is independent from the source draft's lifetime.
  useEffect(()=>{
    if(!pending)return
    const tick=()=>{if(Date.now()>=Date.parse(pending.review.expires_at))setExpired(true)}
    const timer=setTimeout(tick,Math.max(0,Date.parse(pending.review.expires_at)-Date.now()));document.addEventListener('visibilitychange',tick);window.addEventListener('focus',tick)
    return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',tick);window.removeEventListener('focus',tick)}
  },[pending])
  useEffect(()=>{
    if(!receipt||receipt.status!=='accepted_live'||!pending)return
    let stop=false,timer:ReturnType<typeof setTimeout>|undefined;const end=Date.now()+70_000
    const poll=async()=>{
      if(stop||!isSessionCurrent(props.sessionGeneration)||!latest.current.isCurrent())return
      try{const lesson=await fetchRoomLesson(props.roomId)
        if(!stop&&isSessionCurrent(props.sessionGeneration)&&latest.current.isCurrent()&&lesson&&savedContent(lesson,pending.review)){setSaved(true);return}
      }catch{/* Ordinary save is independent; never turn a read error into a false durable receipt. */}
      if(!stop&&Date.now()<end)timer=setTimeout(()=>void poll(),5000)
    }
    timer=setTimeout(()=>void poll(),1500)
    return()=>{stop=true;clearTimeout(timer)}
  },[receipt,pending,props.roomId,props.sessionGeneration])
  const exact=props.answer?.outcome.status==='exact_checked'?props.answer:null
  const graph=props.plot?.outcome.status==='plot_only'?props.plot:null
  const steps=exact?.outcome.status==='exact_checked'?exact.outcome.steps:[]
  const pairAvailable=Boolean(exact&&graph&&exact.source_version===graph.source_version&&exact.outcome.status==='exact_checked'&&graph.outcome.status==='plot_only'&&
    (exact.outcome.reading.operation==='solve_and_graph'||exact.input_revision===graph.input_revision&&['differentiate','critical_points'].includes(exact.outcome.reading.operation))&&canonical(exact.outcome.reading)===canonical(graph.outcome.reading))
  const prepareReview=async(action:Action,position?:PlacementPosition)=>{
    const target=action==='graph'?graph:exact
    if(!target||target.outcome.status!=='exact_checked'&&target.outcome.status!=='plot_only')return
    const reading=target.outcome.reading
    if(reading.expressions.length!==1)return
    if(action==='steps'&&!chosen.length)return
    setMessage('');setReceipt(null);setSaved(false);setExpired(false);setUncertain(false);setRejected(false)
    if(attempt.current&&!confirmed.current)discardRemote(attempt.current)
    attempt.current=null;confirmed.current=false;setPending(null)
    try{
      const projection:PlacementPreviewRequest['projection']=action==='steps'?{kind:'steps',step_indices:[...chosen].sort((a,b)=>a-b),claim_ids:[...new Set(chosen.flatMap(i=>steps[i].claim_ids))]}:{kind:action}
      const request:PlacementPreviewRequest={schema_version:1,kind:'placement_preview',request_id:createPrivateTabScope().slice(0,32),tab_scope:props.scope,target:draftRef(target),projection,
        source_version:target.source_version,source_digest:await sourceDigest(reading.expressions[0]),sources:props.sourceRefs,position:position??props.position()}
      if(!current())return
      const review=await privatePlacementPreview(props.roomId,request)
      const next={request,review,objects:[] as PublicObject[]}
      if(await sourceDigest(canonical(review.items))!==review.public_digest){discardRemote(next);throw new Error('Public preview digest differs.')}
      try{next.objects=review.items.map(publicItem)}catch(error){discardRemote(next);throw error}
      if(!current()){discardRemote(next);return}
      attempt.current=next;setPending(next)
    }catch(error){if(current())setMessage(previewError(error))}
  }
  const start=async(action:Action,position?:PlacementPosition,follow:Guided|null=null)=>{
    if(locked.current||!current())return
    locked.current=true;setBusy(true);updateGuide(follow)
    try{await prepareReview(action,position)}
    finally{locked.current=false;if(current())setBusy(false)}
  }
  const confirm=async()=>{
    const p=attempt.current
    if(!p||locked.current||receipt||rejected||!current()||Date.now()>=Date.parse(p.review.expires_at))return
    locked.current=true;setBusy(true);setMessage('')
    // The intent is only used by the normal accepted board event to capture
    // local undo. It contains no private tab/job/source or proof data.
    latest.current.track({operationId:p.review.operation_id,objectIds:p.review.items.map(i=>i.object_id),layer:p.review.items[0].kind,expires:Date.parse(p.review.expires_at)})
    confirmed.current=true
    try{
      const value=await privatePlacementCommit(props.roomId,{schema_version:1,kind:'place',tab_scope:props.scope,request_id:p.review.request_id,target:p.review.target,projection:p.request.projection,ticket_id:p.review.ticket_id,public_digest:p.review.public_digest},p.review)
      if(current()){
        setReceipt(value);setUncertain(false);setCompleted(c=>[...new Set([...c,p.review.projection])])
        if(p.request.projection.kind==='steps'){const selected=p.request.projection.step_indices??[];setSharedSteps(c=>[...new Set([...c,...selected])]);setChosen([])}
        // The teacher explicitly chose a graph-and-answer guided review. Only
        // after this ordinary graph is known live do we prepare a fresh answer
        // ticket. It uses the new board base and still requires its own click.
        // Changed/removed or uncertain graph receipts never advance the guide.
        if(guideRef.current?.stage==='graph'&&p.request.projection.kind==='graph'){
          const anchor=value.status==='accepted_live'&&pairAvailable?answerBelow(p.objects):null
          if(anchor&&current()){
            updateGuide({stage:'answer',anchor})
            await prepareReview('answer',anchor)
          }else{
            updateGuide(null)
            setMessage('The graph receipt is no longer a current live graph. Review the live board before adding the answer separately.')
          }
        }else if(guideRef.current?.stage==='answer'&&p.request.projection.kind==='answer'){
          updateGuide(value.status==='accepted_live'?{stage:'done'}:null)
        }
      }
    }catch(error){
      if(current()){
        const code=error instanceof ApiError?(error.detail as {code?:unknown}|null)?.code:undefined
        if(['ASSISTANCE_BOARD_CHANGED','ASSISTANCE_SOURCE_CHANGED','ASSISTANCE_BOARD_LIMIT','ASSISTANCE_GRAPH_LIMIT','ASSISTANCE_NO_FREE_PLACEMENT','ASSISTANCE_BOARD_UNSETTLED'].includes(String(code))){
          // These exact errors can only occur before a new mutation. A
          // duplicate accepted ticket returns its prior live receipt instead.
          confirmed.current=false;setRejected(true);setUncertain(false)
          setMessage('The confirmation was rejected before any insertion. No classroom object was added. Discard this preview and review the current board.')
        }else{
          setUncertain(true)
          setMessage(error instanceof ApiError&&[403,404,409,422].includes(error.status)?'The confirmation was not accepted or can no longer be verified. Check the live board; review a fresh public preview only if nothing was added.':'Receipt not yet verified. Retry the same confirmation; an accepted item will not be duplicated.')
        }
      }
    }finally{locked.current=false;if(current())setBusy(false)}
  }
  const dismiss=()=>{
    if(locked.current)return
    if(attempt.current&&!confirmed.current)discardRemote(attempt.current)
    const unsafeToRetry=uncertain||Boolean(receipt)
    if(guideRef.current?.stage!=='answer'||unsafeToRetry)updateGuide(null)
    attempt.current=null;confirmed.current=false;setPending(null);setReceipt(null);setMessage('');setSaved(false);setExpired(false);setUncertain(false);setRejected(false)
  }
  const privatePdf=async()=>{
    if(!exact||exact.outcome.status!=='exact_checked'||locked.current||!current())return
    const outcome=exact.outcome
    locked.current=true;setBusy(true);setMessage('')
    try{const {downloadPrivateWorksheet}=await import('./privateWorksheet.ts');await downloadPrivateWorksheet(outcome,current)}
    catch{if(current())setMessage('The private worksheet could not be saved. All checked content remains in this workspace; nothing was truncated or shared.')}
    finally{locked.current=false;if(current())setBusy(false)}
  }
  if(!graph&&!exact)return null
  return <section className="assist-reading assist-placement" aria-label="Share checked content">
    <h3>Share to classroom</h3>
    <p className="workspace-inspector-note">Only reviewed, confirmed ordinary board objects become public. No private draft, proof, teacher comment or hidden answer is included. Graph only includes the curves or surfaces and their domain restrictions; answer markers and constructions stay private.</p>
    {guide?<div role="status" className="assist-note" aria-label="Guided solution progress">
      {guide.stage==='graph'?<><strong>1 of 2 · Review graph</strong><p>Confirm the exact graph. A fresh answer preview will open automatically below it; you will confirm that separately.</p></>:guide.stage==='answer'?<><strong>2 of 2 · Graph acknowledged live; review answer</strong><p>The checked answer is not public yet. Confirm its exact location below the graph after reviewing it. Existing content may move the proposed answer farther down.</p></>:<><strong>Graph and answer both acknowledged live</strong><p>These were two confirmed ordinary insertions, not one atomic action. Each follows normal classroom autosave.</p></>}
    </div>:null}
    {!pending?<>
      {pairAvailable&&!completed.includes('graph')&&!completed.includes('answer')?<button disabled={busy} className="workspace-inspector-action is-primary" onClick={()=>void start('graph',undefined,{stage:'graph'})}>Review graph + checked answer</button>:null}
      {guide?.stage==='answer'&&!completed.includes('answer')?<div className="assist-actions">
        <button disabled={busy} className="workspace-inspector-action is-primary" onClick={()=>void start('answer',guide.anchor,guide)}>Review checked answer below graph</button>
        <button disabled={busy} className="workspace-inspector-action" onClick={()=>updateGuide(null)}>Stop guided review</button>
      </div>:null}
      <div className="assist-actions">
      {graph?<button disabled={busy||completed.includes('graph')} className="workspace-inspector-action" onClick={()=>void start('graph')}>Add graph</button>:null}
      {exact?<button disabled={busy||completed.includes('answer')} className="workspace-inspector-action" onClick={()=>void start('answer')}>Add answer</button>:null}
      {exact?<button disabled={busy} className="workspace-inspector-action" onClick={()=>void privatePdf()}>Save private worksheet PDF</button>:null}
    </div>
    {exact?<p className="workspace-inspector-note">A private worksheet PDF downloads the complete checked content to this device only; it is never shared with the room.</p>:null}
    {steps.length?<fieldset className="assist-step-selection"><legend>Choose steps to share (optional)</legend>{steps.map((s,i)=><label key={i} className="assist-check"><input type="checkbox" checked={sharedSteps.includes(i)||chosen.includes(i)} disabled={busy||sharedSteps.includes(i)} onChange={e=>setChosen(c=>e.target.checked?[...c,i]:c.filter(n=>n!==i))}/>Step {i+1}: {s.explanation}</label>)}
      <button disabled={busy||!chosen.length} className="workspace-inspector-action" onClick={()=>void start('steps')}>Add selected steps</button></fieldset>:null}</>:null}
    {pending?<div className="assist-public-review" role="region" aria-label="Exact public preview">
      <strong>{receipt?'Public selection':rejected?'Public preview is no longer current':expired?'Public preview expired':'Private preview — not yet shared'}</strong>
      <p>{pending.objects.some(o=>o.kind==='graph'?o.value.placement.y>pending.request.position.y:Number(o.value.y)>pending.request.position.y)?'Placement is adjusted below existing classroom content to avoid covering it. ':''}Only these {pending.objects.length===1?'contents':'objects'} will be added as editable ordinary classroom content. {guide?.stage==='graph'?'The answer is not shared by this confirmation.':guide?.stage==='answer'?'This confirmation adds only the checked answer.':''}</p>
      {!receipt&&!expired?pending.objects.map((o,i)=><div className="assist-public-object" key={pending.review.items[i].object_id}><PreviewObject object={o}/></div>):null}
      {!receipt&&!expired?<details><summary>Exact ordinary object data</summary><pre className="assist-public-text">{pending.review.items.map(i=>JSON.stringify(JSON.parse(i.payload),null,2)).join('\n\n')}</pre></details>:null}
      {receipt?<p role="status">{receipt.status==='accepted_live'?'Acknowledged live by the room.':receipt.status==='accepted_then_removed'?'Previously accepted; a later classroom edit removed the item.':'Previously accepted; a later classroom edit changed the item.'}{receipt.duplicate?' Existing receipt; no duplicate was added.':''} {saved?'Matching public content confirmed in the saved lesson.':'Durability follows normal classroom autosave; no separate save was performed.'}</p>:null}
      <div className="assist-actions">{!receipt&&!expired&&!rejected?<button disabled={busy} className="workspace-inspector-action is-primary" onClick={()=>void confirm()}>{uncertain?'Retry same confirmation':'Confirm Add '+labels[pending.review.projection]}</button>:null}
        <button disabled={busy} className="workspace-inspector-action" onClick={dismiss}>{receipt?'Done':uncertain?'Close review (check board)':'Discard private preview'}</button></div>
    </div>:null}
    {busy?<p role="status">Working on the explicit selection…</p>:null}
    {message?<p role="status" className="assist-note">{message}</p>:null}
  </section>
}
