import {visualDraftLatex} from './visualReading.ts'
import {EquationRenderer} from '../components/Equation/EquationRenderer.tsx'
import { useEffect,useMemo,useRef,useState } from 'react'
import { exportToCanvas } from '@excalidraw/excalidraw'
import type { ExcalidrawFreeDrawElement,NonDeletedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { ApiError } from '../services/api.ts'
import { recolorNativeForDark,supportsNativeDarkFilter } from '../services/exportInk.ts'
import { isSessionCurrent } from '../services/session.ts'
import { useTheme } from '../store/useTheme.ts'
import { createPrivateTabScope } from './contracts.ts'
import { releaseCanvas } from './privateRaster.ts'
import type { PlacementIntent } from './PublicPlacement.tsx'
import { freezeTidyRows,reviewedInkCopyRows,projectedTidyRows,sameTidyRows,tidyEdits,tidyProposalDigest,tidyRefs,type InkTidySelection } from './inkTidySource.ts'
import { applyInkCopy,applyInkSmooth,discardInkCopy,previewInkCopy,previewInkSmooth,type InkCopyReview,type InkSmoothReview,type SmoothRequest } from './inkTidyClient.ts'

interface Common {
  roomId:string;scope:string;api:ExcalidrawImperativeAPI;selection:InkTidySelection;sessionGeneration:number
  isCurrent:()=>boolean;inkBoardSettled:()=>boolean;inkBoardRevision:()=>number;forgetInkIntent:(id:string)=>void;track:(intent:PlacementIntent)=>boolean;onClose:()=>void
}
type Props=Common&({mode:'smooth'}|{mode:'copy';reviewedText:string;reviewedRows:readonly ExcalidrawFreeDrawElement[]})
type Frozen={rows:ExcalidrawFreeDrawElement[];error:string}
function capture(p:Common):Frozen{
  try{return {rows:freezeTidyRows(p.api,p.selection),error:''}}catch{return {rows:[],error:'Select complete, unlocked ordinary pen strokes. Protected, mixed or changed ink cannot be tidied.'}}
}
const still=(p:Common,rows:ExcalidrawFreeDrawElement[])=>isSessionCurrent(p.sessionGeneration)&&p.isCurrent()&&sameTidyRows(p.api,p.selection,rows)
/** An observed change retires the private review even if a later native Undo
 * restores its old geometry. The source is never silently captured again. */
function useRetiredInk(p:Common,rows:ExcalidrawFreeDrawElement[],retire:()=>void){
  const [retired,setRetired]=useState(false),retiredRef=useRef(false),callback=useRef(retire)
  callback.current=retire
  useEffect(()=>{
    if(!rows.length)return
    const check=()=>{if(!retiredRef.current&&!still(p,rows)){retiredRef.current=true;setRetired(true);callback.current()}}
    const stop=p.api.onChange(check);check();return stop
  },[p.api,p.selection,p.sessionGeneration,p.isCurrent,rows])
  return {retired,retiredRef}
}
function safeError(error:unknown){
  if(error instanceof ApiError){
    const code=(error.detail as {code?:unknown}|null)?.code
    if(['ASSISTANCE_SOURCE_CHANGED','ASSISTANCE_INK_SOURCE_CHANGED','ASSISTANCE_BOARD_CHANGED','ASSISTANCE_BOARD_UNSETTLED'].includes(String(code)))return 'The source or classroom changed. Review the live selection again; nothing was changed by this rejected confirmation.'
    if(code==='ASSISTANCE_INK_UNSUPPORTED'||code==='ASSISTANCE_INK_UNCHANGED')return 'These marks cannot be safely improved. Keep the original.'
    if(code==='ASSISTANCE_BOARD_LIMIT'||code==='ASSISTANCE_NO_FREE_PLACEMENT')return 'There is no safe space or capacity for the complete change. Nothing was added.'
  }
  return 'The result could not be verified. Check the live board before attempting a new change.'
}
const knownRejected=(error:unknown)=>error instanceof ApiError&&['ASSISTANCE_SOURCE_CHANGED','ASSISTANCE_INK_SOURCE_CHANGED','ASSISTANCE_BOARD_CHANGED','ASSISTANCE_BOARD_UNSETTLED','ASSISTANCE_INK_UNSUPPORTED','ASSISTANCE_INK_UNCHANGED','ASSISTANCE_BOARD_LIMIT','ASSISTANCE_NO_FREE_PLACEMENT'].includes(String((error.detail as {code?:unknown}|null)?.code))

async function nativeInkCanvas(rows:readonly ExcalidrawFreeDrawElement[],dark:boolean,zoom:number){
  const nativeDark=dark&&supportsNativeDarkFilter()
  const selected=rows.map(e=>({...e,groupIds:[],boundElements:null,frameId:null,link:null,customData:undefined}))
  const elements=(dark&&!nativeDark?recolorNativeForDark(selected):selected) as readonly NonDeletedExcalidrawElement[]
  return exportToCanvas({elements,files:{},exportPadding:12,
    appState:{exportBackground:false,exportWithDarkMode:nativeDark,viewBackgroundColor:dark?'#121212':'#ffffff'},
    getDimensions:(w:number,h:number)=>{
      if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0||Math.max(w,h)>2_100_000)throw new Error('Selected ink is too spread out.')
      const scale=Math.min(zoom/100,1200/Math.max(w,h))
      if(scale<.02)throw new Error('Select a smaller region of ink.')
      return {width:Math.max(1,Math.round(w*scale)),height:Math.max(1,Math.round(h*scale)),scale}
    }})
}
function paint(target:HTMLCanvasElement,source:HTMLCanvasElement,dark:boolean){
  if(!source.width||!source.height||Math.max(source.width,source.height)>1200)throw new Error('Invalid preview canvas.')
  target.width=source.width;target.height=source.height
  const ctx=target.getContext('2d',{alpha:false});if(!ctx)throw new Error('Preview unavailable.')
  ctx.fillStyle=dark?'#121212':'#ffffff';ctx.fillRect(0,0,target.width,target.height);ctx.drawImage(source,0,0)
}
function InkComparison({rows,projected,dark,zoom,token,visible,onReady}:{rows:ExcalidrawFreeDrawElement[];projected:ExcalidrawFreeDrawElement[];dark:boolean;zoom:number;token:string;visible:boolean;onReady:(token:string)=>void}){
  const original=useRef<HTMLCanvasElement>(null),preview=useRef<HTMLCanvasElement>(null)
  const chain=useRef<Promise<void>>(Promise.resolve()),[error,setError]=useState('')
  useEffect(()=>{
    const a=original.current,b=preview.current
    return()=>{releaseCanvas(a);releaseCanvas(b)}
  },[])
  useEffect(()=>{
    let canceled=false
    const job=async()=>{
      if(canceled)return
      let a:HTMLCanvasElement|undefined,b:HTMLCanvasElement|undefined
      try{
        a=await nativeInkCanvas(rows,dark,zoom);if(canceled)return
        b=await nativeInkCanvas(projected,dark,zoom);if(canceled)return
        if(!original.current||!preview.current)return
        if(!a||!b)throw new Error("Native ink preview unavailable.")
        paint(original.current,a,dark);paint(preview.current,b,dark)
        setError('');onReady(token)
      }catch{
        if(!canceled){releaseCanvas(original.current);releaseCanvas(preview.current);setError('The exact preview is too large or could not be rendered. Select a smaller group.')}
      }finally{releaseCanvas(a);releaseCanvas(b)}
    }
    chain.current=chain.current.then(job).catch(()=>{})
    return()=>{canceled=true}
  },[rows,projected,dark,zoom,token,onReady])
  return <><div className="assist-ink-compare">
    <div><strong>Original</strong><canvas data-tidy-original aria-label="Original selected native strokes" style={{visibility:visible?'visible':'hidden'}} ref={original}/></div>
    <div><strong>Proposed</strong><canvas data-tidy-preview aria-label="Proposed smoothed native strokes" style={{visibility:visible?'visible':'hidden'}} ref={preview}/></div>
  </div>{error?<p role="alert" className="assist-note">{error}</p>:null}</>
}
function SmoothPanel(p:Common){
  const {theme}=useTheme(),dark=theme==='dark'
  const [{rows,error}]=useState(()=>capture(p)),[strength,setStrength]=useState(50),[zoom,setZoom]=useState(100)
  const [ready,setReady]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[done,setDone]=useState(false),[expired,setExpired]=useState(false),[review,setReview]=useState<InkSmoothReview|null>(null)
  const active=useRef(false),locked=useRef(false),attempt=useRef<InkSmoothReview|null>(null),confirmed=useRef(false)
  const {retired,retiredRef}=useRetiredInk(p,rows,()=>{const item=attempt.current;if(item&&!confirmed.current){attempt.current=null;void discardInkCopy(p.roomId,p.scope,item).catch(()=>{})}setReview(null);setMessage('The selected ink changed. Close and reselect the current original; this proposal was retired.')})
  useEffect(()=>{active.current=true;return()=>{active.current=false;const item=attempt.current;if(item&&!confirmed.current&&isSessionCurrent(p.sessionGeneration))void discardInkCopy(p.roomId,p.scope,item).catch(()=>{})}},[p.roomId,p.scope,p.sessionGeneration])
  const proposal=useMemo(()=>{try{const edits=tidyEdits(rows,strength);return {edits,projected:projectedTidyRows(rows,edits),supported:true}}catch{return {edits:[],projected:rows,supported:false}}},[rows,strength])
  const token=strength+':'+zoom+':'+theme,valid=!retired&&Boolean(rows.length)&&proposal.supported&&proposal.edits.length>0&&ready===token&&still(p,rows)
  useEffect(()=>{
    if(!review)return
    const check=()=>{if(Date.now()>=Date.parse(review.expires_at))setExpired(true)}
    const timer=setTimeout(check,Math.max(0,Date.parse(review.expires_at)-Date.now()));window.addEventListener('focus',check);document.addEventListener('visibilitychange',check)
    return()=>{clearTimeout(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)}
  },[review])
  const prepare=async()=>{
    if(!valid||locked.current||done||uncertain)return
    if(!p.inkBoardSettled()){setMessage('Wait for the ordinary board to finish syncing before preparing a copy.');return}
    locked.current=true;setBusy(true);setMessage('');setExpired(false)
    try{
      if(attempt.current&&!confirmed.current)await discardInkCopy(p.roomId,p.scope,attempt.current).catch(()=>{})
      attempt.current=null;setReview(null);confirmed.current=false
      const request={schema_version:1,kind:'smooth_preview',request_id:createPrivateTabScope().slice(0,32),tab_scope:p.scope,
        sources:await tidyRefs(rows),strength,proposal_digest:await tidyProposalDigest(proposal.edits),board_revision:p.inkBoardRevision(),confirmed:true} satisfies SmoothRequest
      if(!active.current||retiredRef.current||!still(p,rows)||!p.inkBoardSettled())return
      const response=await previewInkSmooth(p.roomId,request,proposal.projected)
      if(!active.current||retiredRef.current||!still(p,rows)){void discardInkCopy(p.roomId,p.scope,response).catch(()=>{});return}
      attempt.current=response;setReview(response)
    }catch(e){if(active.current)setMessage(safeError(e))}
    finally{locked.current=false;if(active.current)setBusy(false)}
  }
  const apply=async()=>{
    const item=attempt.current
    if(!valid||retiredRef.current||!still(p,rows)||!item||locked.current||done||expired||Date.now()>=Date.parse(item.expires_at))return
    if(!p.inkBoardSettled()){setMessage('Wait for the ordinary board to finish syncing before adding a copy.');return}
    locked.current=true;setBusy(true);setMessage('');confirmed.current=true
    if(!p.track({operationId:item.operation_id,objectIds:item.rows.map(e=>e.id),layer:'ink',expires:Date.parse(item.expires_at)})){locked.current=false;setBusy(false);confirmed.current=false;setMessage('Wait for earlier classroom operations to settle.');return}
    try{
      const receipt=await applyInkSmooth(p.roomId,p.scope,item)
      if(active.current){setDone(true);setUncertain(false);setMessage(receipt.status==='accepted_live'?'The complete smoothed copy was added. Your original ink remains untouched.':'The copy was accepted earlier, then changed or removed. Check the live classroom.')}
    }catch(e){if(active.current){setMessage(safeError(e));setUncertain(!knownRejected(e));if(knownRejected(e)){confirmed.current=false;setExpired(true);p.forgetInkIntent(item.operation_id)}}}
    finally{locked.current=false;if(active.current)setBusy(false)}
  }
  const discardPreview=()=>{const item=attempt.current;if(item&&!confirmed.current)void discardInkCopy(p.roomId,p.scope,item).catch(()=>{});attempt.current=null;setReview(null);setExpired(false)}
  return <section className="assist-visual-editor" aria-label="Smooth strokes preview">
    <h3>Smooth strokes</h3>
    <p className="workspace-inspector-note">Local, conservative proposal. Original strokes, endpoints, corners, pressure samples and small marks are preserved; no handwriting or symbol recognition. Add a separate smoothed copy beside the source (or below an obstruction). In-place replacement is unavailable to protect later collaborator edits.</p>
    {error?<p role="alert">{error}</p>:<>
      <label>Strength <output>{strength}%</output><input type="range" aria-label="Smoothing strength" min={0} max={100} step={5} value={strength} disabled={busy||uncertain||done||Boolean(review)} onChange={e=>setStrength(Number(e.target.value))}/></label>
      <label>Preview zoom<select aria-label="Ink preview zoom" value={zoom} onChange={e=>setZoom(Number(e.target.value))}><option value={50}>50%</option><option value={100}>100%</option><option value={200}>200%</option></select></label>
      <InkComparison rows={rows} projected={proposal.projected} dark={dark} zoom={zoom} token={token} visible={ready===token} onReady={setReady}/>
      <p role="status">{proposal.supported?proposal.edits.length+' of '+rows.length+' strokes have eligible interior adjustments. All selected strokes will be copied.':'This selection exceeds the safe smoothing limits.'} {ready!==token?'Preparing exact preview…':''}</p>
      {!done&&!uncertain&&(!review||expired)?<button className="workspace-inspector-action" disabled={!valid||busy} onClick={()=>void prepare()}>Preview smoothed copy position</button>:null}
      {review&&!done?<div className="assist-source"><strong>Exact public smoothed copy</strong><p>{review.rows.length} ordinary strokes; group displacement ({review.translation[0]}, {review.translation[1]}) board units. Original ink stays in place.</p>
        <button className="workspace-inspector-action is-primary" disabled={!valid||busy||expired} onClick={()=>void apply()}>{busy?'Adding…':uncertain?'Retry same confirmation':'Add smoothed copy'}</button>
        {!uncertain?<button className="workspace-inspector-action" disabled={busy} onClick={discardPreview}>Discard copy position</button>:null}
      </div>:null}
    </>}
    {message?<p role="status" className="assist-note">{message}</p>:null}
    <button className="workspace-inspector-action" onClick={p.onClose}>{done?'Return to workspace':'Cancel smoothing'}</button>
  </section>
}
function CopyPanel(p:Common&{reviewedText:string;reviewedRows:readonly ExcalidrawFreeDrawElement[]}){
  const [{rows,error}]=useState<Frozen>(()=>{try{return {rows:reviewedInkCopyRows(p.api,p.selection,p.reviewedRows),error:''}}catch{return {rows:[],error:'The reviewed ink changed. Reselect the original and review it again. No copy was made.'}}}),[review,setReview]=useState<InkCopyReview|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[expired,setExpired]=useState(false),[uncertain,setUncertain]=useState(false),[done,setDone]=useState(false)
  const active=useRef(false),locked=useRef(false),attempt=useRef<InkCopyReview|null>(null),confirmed=useRef(false)
  const {retired,retiredRef}=useRetiredInk(p,rows,()=>{const item=attempt.current;if(item&&!confirmed.current){attempt.current=null;void discardInkCopy(p.roomId,p.scope,item).catch(()=>{})}setReview(null);setMessage('The reviewed ink changed. Close and reselect the current original; this copy proposal was retired.')})
  const valid=()=>active.current&&!retiredRef.current&&Boolean(rows.length)&&still(p,rows)
  useEffect(()=>{active.current=true;return()=>{active.current=false;const item=attempt.current;if(item&&!confirmed.current&&isSessionCurrent(p.sessionGeneration))void discardInkCopy(p.roomId,p.scope,item).catch(()=>{})}},[p.roomId,p.scope,p.sessionGeneration])
  useEffect(()=>{
    if(!review)return
    const check=()=>{if(Date.now()>=Date.parse(review.expires_at))setExpired(true)}
    const timer=setTimeout(check,Math.max(0,Date.parse(review.expires_at)-Date.now()))
    window.addEventListener('focus',check);document.addEventListener('visibilitychange',check)
    return()=>{clearTimeout(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check)}
  },[review])
  const prepare=async()=>{
    if(!valid()||locked.current||done||uncertain)return
    if(!p.inkBoardSettled()){setMessage('Wait for the ordinary board to finish syncing before preparing a copy.');return}
    locked.current=true;setBusy(true);setMessage('');setExpired(false)
    try{
      if(attempt.current&&!confirmed.current)await discardInkCopy(p.roomId,p.scope,attempt.current).catch(()=>{})
      attempt.current=null;setReview(null);confirmed.current=false
      const sources=await tidyRefs(rows);if(!valid()||!p.inkBoardSettled())return
      const response=await previewInkCopy(p.roomId,{schema_version:1,kind:'convert_preview',request_id:createPrivateTabScope().slice(0,32),tab_scope:p.scope,sources,reviewed_text:p.reviewedText,confirmed:true})
      if(!valid()){void discardInkCopy(p.roomId,p.scope,response).catch(()=>{});return}
      attempt.current=response;setReview(response)
    }catch(e){if(valid())setMessage(safeError(e))}
    finally{locked.current=false;if(active.current)setBusy(false)}
  }
  const confirm=async()=>{
    const item=attempt.current
    if(!valid()||locked.current||!item||expired||done||Date.now()>=Date.parse(item.expires_at))return
    if(!p.inkBoardSettled()){setMessage('Wait for the ordinary board to finish syncing before copying.');return}
    locked.current=true;setBusy(true);setMessage('');confirmed.current=true
    if(!p.track({operationId:item.operation_id,objectIds:[item.item.object_id],layer:'text',expires:Date.parse(item.expires_at)})){locked.current=false;setBusy(false);confirmed.current=false;setMessage('Wait for earlier classroom operations to settle before copying.');return}
    try{
      const receipt=await applyInkCopy(p.roomId,p.scope,item)
      if(active.current){setDone(true);setUncertain(false);setMessage(receipt.status==='accepted_live'?'Editable text was added to the live classroom. Your original ink remains.':'The copy was accepted earlier, then changed or removed. Check the live classroom.')}
    }catch(e){if(active.current){setMessage(safeError(e));setUncertain(!knownRejected(e));if(knownRejected(e)){confirmed.current=false;setExpired(true);p.forgetInkIntent(item.operation_id)}}}
    finally{locked.current=false;if(active.current)setBusy(false)}
  }
  const typeset=visualDraftLatex(p.reviewedText)
  return <section className="assist-visual-editor" aria-label="Convert reviewed ink to editable text">
    <h3>Typeset copy</h3><p className="workspace-inspector-note">Your confirmed S9 reading, not a checked answer. Add a separate editable native text object beside the selected ink (or below an obstruction). Original strokes remain; Replace is not offered.</p>
    <div className="assist-visual-typeset" aria-label="Private typeset preview">{typeset?<EquationRenderer latex={typeset}/>:<pre className="assist-public-text">{p.reviewedText}</pre>}</div>
    <p className="workspace-inspector-note">The separate classroom copy is editable text. Use the exact math tools for a checked native equation or graph.</p>
    {error?<p role="alert">{error}</p>:<>
      {!done&&!uncertain&&(!review||expired)?<button type="button" className="workspace-inspector-action" disabled={busy||retired} onClick={()=>void prepare()}>Preview editable text position</button>:null}
      {review&&!done?<div className="assist-source"><strong>Exact public copy</strong>
        <pre className="assist-public-text">{review.text.text}</pre><p>Board position: ({Math.round(review.text.x)}, {Math.round(review.text.y)})</p>
        <button type="button" className="workspace-inspector-action is-primary" disabled={busy||expired||retired} onClick={()=>void confirm()}>{busy?'Confirming…':uncertain?'Retry same confirmation':'Add editable text copy'}</button>
      </div>:null}
    </>}
    {message?<p role="status">{message}</p>:null}
    <button className="workspace-inspector-action" onClick={p.onClose}>{done?'Return to workspace':'Cancel conversion'}</button>
  </section>
}
export default function InkTidyPanel(p:Props){
  return p.mode==='smooth'?<SmoothPanel {...p}/>:<CopyPanel {...p}/>
}
