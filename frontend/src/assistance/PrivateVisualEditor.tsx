import {freezeTidyRows,sameTidyRows} from './inkTidySource.ts'
import {normalizeHandwritingStrokes,strokePacketDigest} from './handwritingStrokes.ts'
import { useCallback,useLayoutEffect,useRef,useState,useEffect,type PointerEvent } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { acquireBoardVisual } from './visualAcquisition.ts'
import { abortIfNeeded,decodePrivateRaster,encodePrivateCrop,FULL_CROP,MAX_REDACTIONS,releaseCanvas,renderPrivateCrop,rotateRect,validRect,type RasterRect,type CropRotation } from './privateRaster.ts'
import {visualInkIdentity,sameVisualInk,type BoardVisualSelection} from './visualSource.ts'
import { VisualReadingReview } from './VisualReadingReview.tsx'
import type { LocalRecognitionRoute } from './localCompanion.ts'
import { readHostedCrop,type HostedRecognitionRoute } from './hostedVisual.ts'
import type { VisualReadingProposal } from './visualReading.ts'

const PRIVATE_VISUAL_TTL_MS=5*60_000
const START_MASK={x:.2,y:.2,width:.3,height:.2}
const percent=(v:number)=>Math.round(v*1000)/10
const clamp=(v:number,min=0,max=1)=>Math.max(min,Math.min(max,v))
function rectPatch(current:RasterRect,key:keyof RasterRect,value:number){
  const n=clamp(value/100)
  if(key==='x')return {...current,x:Math.min(n,1-current.width)}
  if(key==='y')return {...current,y:Math.min(n,1-current.height)}
  if(key==='width')return {...current,width:clamp(n,.01,1-current.x)}
  return {...current,height:clamp(n,.01,1-current.y)}
}
function RectInputs({rect,onChange,prefix}:{rect:RasterRect;onChange:(v:RasterRect)=>void;prefix:string}){
  return <div className="assist-visual-rect">{(['x','y','width','height'] as const).map((key,i)=><label key={key}>{['Left','Top','Width','Height'][i]} (%)
    <input type="number" min={key==='x'||key==='y'?0:1} max={100} step={1} value={percent(rect[key])} aria-label={prefix+' '+['left','top','width','height'][i]+' percent'}
      onChange={e=>onChange(rectPatch(rect,key,Number(e.target.value)))}/></label>)}</div>
}
export interface ReviewedInkIdentity {identity:string;rows:ReturnType<typeof freezeTidyRows>|null}
interface Props {handwriting?:boolean;allowLiteralCopy?:boolean;roomId:string;scope:string;api:ExcalidrawImperativeAPI;source:BoardVisualSelection|null;localRoute?:LocalRecognitionRoute;hostedRoute?:HostedRecognitionRoute;isCurrent:()=>boolean;onAccept:(text:string,ink?:ReviewedInkIdentity)=>void;onAcceptQuestion?:(text:string,ink?:ReviewedInkIdentity)=>void;onClose:()=>void}
export default function PrivateVisualEditor({handwriting=false,allowLiteralCopy=false,roomId,scope,api,source,localRoute,hostedRoute,isCurrent,onAccept,onAcceptQuestion,onClose}:Props){
  const sourceName=source?.kind==='ink'?'Selected ink':source?.kind==='image'?'Selected classroom image':'Private local image'
  const base=useRef<HTMLCanvasElement|null>(null),preview=useRef<HTMLCanvasElement>(null),request=useRef<AbortController|null>(null),alive=useRef(false),expiresAt=useRef(0)
  const [loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const frozenInk=useRef<ReturnType<typeof freezeTidyRows>|null>(null),approvedCropDigest=useRef<string|null>(null),selectedIdentity=useRef<string|null>(null)
  const [strokeSummary,setStrokeSummary]=useState<{strokes:number;points:number}|null>(null)
  const sourceCurrent=()=>isCurrent()&&(!expiresAt.current||Date.now()<expiresAt.current)&&(!selectedIdentity.current||source?.kind==='ink'&&sameVisualInk(source,api,selectedIdentity.current))&&(!frozenInk.current||source?.kind==='ink'&&sameTidyRows(api,source,frozenInk.current))
  const [stage,setStage]=useState<'crop'|'reading'>('crop'),[crop,setCrop]=useState<RasterRect>(FULL_CROP)
  const [rotation,setRotation]=useState<CropRotation>(0),[masks,setMasks]=useState<RasterRect[]>([]),[mask,setMask]=useState<RasterRect>(START_MASK)
  const [destination,setDestination]=useState(false),[redactMode,setRedactMode]=useState(false),[drag,setDrag]=useState<RasterRect|null>(null)
  const [consentedRoute,setConsentedRoute]=useState<LocalRecognitionRoute|null>(null),[readerAttempted,setReaderAttempted]=useState<'local'|'hosted'|'same_host'|null>(null)
  const [consentedHosted,setConsentedHosted]=useState<HostedRecognitionRoute|null>(null)
  const hostedConsent=!!consentedHosted&&consentedHosted.profile.id===hostedRoute?.profile.id&&consentedHosted.profile.revision===hostedRoute.profile.revision&&consentedHosted.roomId===hostedRoute.roomId&&consentedHosted.mode===hostedRoute.mode
  const setHostedConsent=(approved:boolean)=>setConsentedHosted(approved?hostedRoute??null:null)
  const localConsent=!!consentedRoute&&consentedRoute.session===localRoute?.session&&consentedRoute.model.name===localRoute.model.name&&consentedRoute.model.digest===localRoute.model.digest
  const setLocalConsent=(approved:boolean)=>setConsentedRoute(approved?localRoute??null:null)
  const [proposal,setProposal]=useState<VisualReadingProposal|null>(null)
  const routeRef=useRef(localRoute),hostedRef=useRef(hostedRoute),attempted=useRef<'local'|'hosted'|null>(null)
  const [dimensions,setDimensions]=useState<{width:number;height:number}|null>(null)
  const dragStart=useRef<{x:number;y:number;pointer:number}|null>(null)
  const release=useCallback(()=>{
    expiresAt.current=0;frozenInk.current=null;selectedIdentity.current=null;approvedCropDigest.current=null;attempted.current=null;request.current?.abort();request.current=null;releaseCanvas(base.current);base.current=null;releaseCanvas(preview.current);dragStart.current=null
  },[])
  const invalidate=useCallback((message:string)=>{
    release();setStrokeSummary(null);setBusy(false);setLoaded(false);setStage('crop');setCrop(FULL_CROP);setRotation(0);setMasks([]);setDestination(false);setConsentedRoute(null);setConsentedHosted(null);setReaderAttempted(null);setProposal(null);setDrag(null);setRedactMode(false);setDimensions(null);setError(message)
  },[release])
  useLayoutEffect(()=>{const previous=routeRef.current;routeRef.current=localRoute;if(previous?.session!==localRoute?.session||previous?.model.name!==localRoute?.model.name||previous?.model.digest!==localRoute?.model.digest){if(attempted.current==='local')invalidate('The approved local reading session changed. Load and review the source again.');else request.current?.abort()}},[localRoute,invalidate])
  useLayoutEffect(()=>{const previous=hostedRef.current;hostedRef.current=hostedRoute;if(previous?.profile.id!==hostedRoute?.profile.id||previous?.profile.revision!==hostedRoute?.profile.revision||previous?.roomId!==hostedRoute?.roomId||previous?.mode!==hostedRoute?.mode){if(attempted.current==='hosted')invalidate('The approved reading destination changed. Load and review the source again.');else request.current?.abort()}},[hostedRoute,invalidate])
  useEffect(()=>{
    const changed=()=>{if(alive.current&&selectedIdentity.current&&!sourceCurrent())invalidate('Selected ink changed. Close and reselect handwriting; the earlier crop was released.')}
    return api.onChange(changed)
  },[api,source,isCurrent,invalidate])
  useEffect(()=>{
    if(!loaded||!expiresAt.current)return
    const deadline=expiresAt.current
    const expire=()=>{
      if(!alive.current||expiresAt.current!==deadline||Date.now()<deadline)return
      invalidate('Private crop expired. Load the source again or return to typed input.')
    }
    const timer=setTimeout(expire,Math.max(0,deadline-Date.now()))
    document.addEventListener('visibilitychange',expire);window.addEventListener('focus',expire)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire);window.removeEventListener('focus',expire)}
  },[loaded,invalidate])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;release()}},[release])
  useLayoutEffect(()=>{const c=preview.current;return()=>releaseCanvas(c)},[loaded])
  useLayoutEffect(()=>{
    if(!loaded||stage!=='crop'||!base.current||!preview.current)return
    try{const c=renderPrivateCrop(base.current,crop,rotation,masks,preview.current);setDimensions({width:c.width,height:c.height});setError('')}
    catch(e){releaseCanvas(preview.current);setDimensions(null);setError(e instanceof Error?e.message:'Could not prepare the crop.')}
  },[loaded,crop,rotation,masks,stage])
  const acquire=async(file?:File)=>{
    if(busy||loaded||!sourceCurrent())return
    const controller=new AbortController();request.current?.abort();request.current=controller
    setBusy(true);setError('')
    let candidate:HTMLCanvasElement|undefined
    try{
      if(source?.kind==='ink'){
        selectedIdentity.current=visualInkIdentity(source,api)
        try{frozenInk.current=freezeTidyRows(api,source)}catch(e){if(handwriting)throw e}
      }
      if(handwriting&&source?.kind==='ink'){
        const frozen=frozenInk.current!,packet=normalizeHandwritingStrokes(frozen)
        await strokePacketDigest(packet);abortIfNeeded(controller.signal)
        if(!alive.current||!isCurrent()||!sameTidyRows(api,source,frozen))throw new Error('Selected strokes changed. Close and reselect handwriting.')
        // Only in-tab preview metadata. No normalized vector or digest is
        // transmitted; a qualified specialist stroke route is not connected.
        frozenInk.current=frozen;setStrokeSummary({strokes:packet.strokes.length,points:packet.strokes.reduce((n,r)=>n+r.length,0)})
      }
      candidate=source?await acquireBoardVisual(roomId,scope,source,api,controller.signal):file?await decodePrivateRaster(file,controller.signal):undefined
      abortIfNeeded(controller.signal)
      if(!candidate||!alive.current||request.current!==controller||!sourceCurrent()){releaseCanvas(candidate);return}
      base.current=candidate;candidate=undefined;expiresAt.current=Date.now()+PRIVATE_VISUAL_TTL_MS;setLoaded(true)
    }catch(e){if(alive.current&&!controller.signal.aborted&&request.current===controller){frozenInk.current=null;selectedIdentity.current=null;setStrokeSummary(null);setError(e instanceof Error?e.message:'Could not load the private source.')}}
    finally{releaseCanvas(candidate);if(alive.current&&request.current===controller){request.current=null;setBusy(false)}}
  }
  const update=()=>{approvedCropDigest.current=null;setDestination(false);setLocalConsent(false);setHostedConsent(false);dragStart.current=null;setDrag(null)}
  const rotate=()=>{update();setRotation(v=>((v+90)%360) as CropRotation);setCrop(rotateRect(crop));setMasks(v=>v.map(rotateRect))}
  const addMask=(r:RasterRect)=>{
    if(!validRect(r)||masks.length>=MAX_REDACTIONS)return
    update()
    setMasks(v=>[...v,{x:crop.x+r.x*crop.width,y:crop.y+r.y*crop.height,width:r.width*crop.width,height:r.height*crop.height}])
  }
  const point=(e:PointerEvent<HTMLCanvasElement>)=>{const rect=e.currentTarget.getBoundingClientRect();return{x:clamp((e.clientX-rect.left)/rect.width),y:clamp((e.clientY-rect.top)/rect.height)}}
  const rectFrom=(a:{x:number;y:number},b:{x:number;y:number})=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)})
  const finishCrop=async(method:'manual'|'local'|'hosted')=>{
    const route=routeRef.current,hosted=hostedRef.current
    if(busy||!dimensions||!preview.current||!sourceCurrent()||method==='manual'&&!destination||method==='local'&&(!localConsent||!route?.session.available||Math.max(dimensions.width,dimensions.height)>1024)||method==='hosted'&&(!hostedConsent||!hosted||Math.max(dimensions.width,dimensions.height)>1024))return
    const c=preview.current,controller=new AbortController();request.current=controller;setBusy(true);setError('')
    try{
      // Send only the metadata-stripped composited crop, and only after its
      // explicit consent. Keep the original preview for mandatory comparison.
      const blob=await encodePrivateCrop(c,controller.signal)
      const digest=handwriting?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join(''):null
      if(!alive.current||controller.signal.aborted||request.current!==controller||!sourceCurrent())return
      let reading:VisualReadingProposal|null=null
      if(method==='manual')attempted.current=null
      if(method==='local'&&route){
        if(blob.size>1024*1024)throw new Error('Local reading is limited to a 1 MiB, 1024 × 1024 crop. Crop a smaller area.')
        attempted.current='local';setReaderAttempted('local')
        reading=await route.session.recognize(route.model,source?.kind==='ink'?'ink':'image',blob,controller.signal)
        if(routeRef.current?.session!==route.session||routeRef.current.model.digest!==route.model.digest||!route.session.available)return
      }
      if(method==='hosted'&&hosted){
        if(blob.size>1024*1024)throw new Error('Hosted reading is limited to a 1 MiB, 1024 × 1024 crop. Crop a smaller area.')
        attempted.current='hosted';setReaderAttempted(hosted.mode==='same_host'?'same_host':'hosted')
        reading=await readHostedCrop(hosted,source?.kind==='ink'?'ink':'image',blob,controller.signal)
        if(hostedRef.current?.profile.id!==hosted.profile.id||hostedRef.current.profile.revision!==hosted.profile.revision||hostedRef.current.roomId!==hosted.roomId||hostedRef.current.mode!==hosted.mode)return
      }
      if(!alive.current||controller.signal.aborted||request.current!==controller||!sourceCurrent())return
      approvedCropDigest.current=digest;setProposal(reading);releaseCanvas(base.current);base.current=null;setStage('reading');setRedactMode(false);setDrag(null)
    }catch(e){if(alive.current&&request.current===controller&&!controller.signal.aborted)setError(e instanceof Error?e.message:'Could not finalize the crop.')}
    finally{if(alive.current&&request.current===controller){request.current=null;setBusy(false);if(method==='local')setConsentedRoute(null);if(method==='hosted')setConsentedHosted(null)}}
  }
  const acceptReading=(text:string,accept:(text:string,ink?:ReviewedInkIdentity)=>void)=>{
    if(!sourceCurrent()||!expiresAt.current||handwriting&&!approvedCropDigest.current||attempted.current==='local'&&!routeRef.current?.session.available){invalidate('The handwriting source, reading session or crop changed. Reopen and review the current selection.');return}
    const reviewed=selectedIdentity.current?{identity:selectedIdentity.current,rows:frozenInk.current}:undefined
    release();accept(text,reviewed)
  }
  const manualChoice=<><label className="assist-check"><input type="checkbox" checked={destination} disabled={busy} onChange={e=>{setDestination(e.target.checked);if(e.target.checked){setLocalConsent(false);setHostedConsent(false)}}}/>{readerAttempted?'Continue with manual reading. Do not send another image; only my reviewed text will go to the checker.':'Keep this crop in this private tab only. No image goes to the checker or a model; only my reviewed text will be sent.'}</label>
      <button type="button" className={localRoute||hostedRoute?"workspace-inspector-action":"workspace-inspector-action is-primary"} disabled={busy||!destination||!dimensions} onClick={()=>void finishCrop('manual')}>Confirm crop and review reading</button></>
  return <section className="assist-reading assist-visual-editor" aria-label="Private visual source editor">
    <h3>{handwriting?'Read handwriting · '+sourceName:sourceName}</h3>
    {handwriting?<p className="workspace-inspector-note">Specialist handwriting recognition is not connected. Review the original privately, optionally use a separately approved image reader, or type a corrected reading. Nothing is automatically replaced or calculated.</p>:null}
    {strokeSummary?<p role="status" className="workspace-inspector-note" aria-label="Selected handwriting scope">{strokeSummary.strokes} complete selected stroke{strokeSummary.strokes===1?'':'s'} · {strokeSummary.points} points in current scene order. No pressure, timestamps or vector data sent. Only an explicitly approved cropped image may use an existing reader.</p>:null}
    {!loaded?<><p className="workspace-inspector-note">{source?.kind==='image'?'Load only the selected room-approved image. If the original board image is cropped, hidden source edges are excluded.':source?.kind==='ink'?'Rasterize only the selected ordinary pen strokes. Other drawings, text, graph content and underlying objects are excluded.':'Choose one still PNG, JPEG or WebP from this device (up to 5 MiB, 8 megapixels). Loading it stays in this tab; only an explicitly approved hosted reading later transfers cropped pixels.'}</p>
      {source?<button type="button" className="workspace-inspector-action is-primary" disabled={busy} onClick={()=>void acquire()}>Load selected source</button>:
      <label>Choose private image<input aria-label="Choose private image" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void acquire(file)}}/></label>}</>:null}
    {busy?<p role="status" className="assist-note">{loaded?localConsent?'Reading the local crop…':hostedConsent?'Waiting for the approved hosted reader…':'Preparing the private crop…':'Decoding private source…'}</p>:null}
    {error?<p className="assist-note" role="alert">{error}</p>:null}
    {loaded?<><p className="workspace-inspector-note">This crop expires after 5 minutes or when the private workspace closes.</p><div className={'assist-visual-review-layout'+(stage==='reading'?' is-reading':'')}>
      <div className="assist-visual-preview">
        <header><strong>{stage==='reading'?'Original reviewed crop':'Crop preview'}</strong>{dimensions?<small>{dimensions.width} × {dimensions.height} px</small>:null}</header>
        <div className="assist-visual-canvas">
          <canvas ref={preview} aria-label="Private crop preview" data-private-crop-canvas="true" className={redactMode?'is-redacting':''}
            onPointerDown={e=>{if(!redactMode||stage!=='crop'||busy||masks.length>=MAX_REDACTIONS||!e.isPrimary)return;e.preventDefault();const p=point(e);dragStart.current={...p,pointer:e.pointerId};e.currentTarget.setPointerCapture(e.pointerId)}}
            onPointerMove={e=>{const a=dragStart.current;if(a?.pointer===e.pointerId)setDrag(rectFrom(a,point(e)))}}
            onPointerUp={e=>{const a=dragStart.current;if(a?.pointer===e.pointerId){dragStart.current=null;setDrag(null);const r=rectFrom(a,point(e));if(r.width>=.01&&r.height>=.01)addMask(r)}}}
            onPointerCancel={()=>{dragStart.current=null;setDrag(null)}}/>
          {drag?<span className="assist-visual-mask-gesture" style={{left:percent(drag.x)+'%',top:percent(drag.y)+'%',width:percent(drag.width)+'%',height:percent(drag.height)+'%'}}/>:null}
        </div>
      </div>
      {stage==='reading'?<VisualReadingReview proposal={proposal} readerAttempted={readerAttempted} handwriting={handwriting} allowLiteralCopy={allowLiteralCopy} onAccept={text=>acceptReading(text,onAccept)} onAcceptQuestion={onAcceptQuestion?text=>acceptReading(text,onAcceptQuestion):undefined}/>:null}
    </div>
    {stage==='crop'?<>
      <div className="assist-actions"><button type="button" className="workspace-inspector-action" disabled={busy} onClick={rotate}>Rotate 90°</button><button type="button" className="workspace-inspector-action" disabled={busy} onClick={()=>{update();setCrop(FULL_CROP)}}>Reset crop</button></div>
      <fieldset className="assist-visual-controls" disabled={busy}><legend>Adjust crop</legend><RectInputs prefix="Crop" rect={crop} onChange={v=>{update();setCrop(v)}}/></fieldset>
      <fieldset className="assist-visual-controls" disabled={busy}><legend>Redact personal or unrelated content</legend>
        <p className="workspace-inspector-note">Masks are permanent opaque pixels in the prepared crop. Draw on the preview or set a rectangle below.</p>
        <div className="assist-actions"><button type="button" className="workspace-inspector-action" aria-pressed={redactMode} disabled={masks.length>=MAX_REDACTIONS} onClick={()=>{setRedactMode(v=>!v);setDrag(null);dragStart.current=null}}>{redactMode?'Finish drawing masks':'Draw redaction'}</button>
          <button type="button" className="workspace-inspector-action" disabled={!masks.length} onClick={()=>{update();setMasks(v=>v.slice(0,-1))}}>Undo mask ({masks.length})</button></div>
        <RectInputs prefix="Redaction" rect={mask} onChange={setMask}/>
        <button type="button" className="workspace-inspector-action" disabled={masks.length>=MAX_REDACTIONS} onClick={()=>addMask(mask)}>Add opaque redaction</button>
      </fieldset>
      {localRoute?.session.available?<div className="assist-settings-card"><strong>Read with local model</strong><p className="workspace-inspector-note">{localRoute.model.engine==='macos_text'?'macOS literal text extraction (not math OCR)':localRoute.model.name} · this device only. Review the result before checking.</p>
      {dimensions&&Math.max(dimensions.width,dimensions.height)>1024?<p className="workspace-inspector-note">Crop to at most 1024 × 1024 px for local reading.</p>:null}
      <label className="assist-check"><input type="checkbox" checked={localConsent} disabled={busy} onChange={e=>{setLocalConsent(e.target.checked);if(e.target.checked){setDestination(false);setHostedConsent(false)}}}/>I approve sending only these cropped and redacted pixels to the selected local model on this device.</label>
      <button type="button" className="workspace-inspector-action is-primary" disabled={busy||!localConsent||!dimensions||Math.max(dimensions.width,dimensions.height)>1024} onClick={()=>void finishCrop('local')}>Read reviewed crop locally</button></div>:null}
      {hostedRoute?<div className="assist-settings-card"><strong>{hostedRoute.mode==='same_host'?'Read on InkPlot server':'Read with hosted API'}</strong><p className="workspace-inspector-note"><strong>{hostedRoute.profile.label}</strong> · {hostedRoute.mode==='same_host'?'sends the crop to the server’s local model, not a hosted provider.':'sends the displayed crop to the approved external reader.'}</p>
      <p className="workspace-inspector-note">Remove personal information first. The reader returns a draft, not an answer.</p>
      {dimensions&&Math.max(dimensions.width,dimensions.height)>1024?<p className="workspace-inspector-note">Crop to at most 1024 × 1024 px.</p>:null}
      <label className="assist-check"><input type="checkbox" checked={hostedConsent} disabled={busy} onChange={e=>{setHostedConsent(e.target.checked);if(e.target.checked){setDestination(false);setLocalConsent(false)}}}/>I approve sending only this cropped and redacted image {hostedRoute.mode==='same_host'?'to the InkPlot server’s local reader':'via the classroom server to'} {hostedRoute.profile.label}.</label>
      <button type="button" className="workspace-inspector-action is-primary" disabled={busy||!hostedConsent||!dimensions||Math.max(dimensions.width,dimensions.height)>1024} onClick={()=>void finishCrop('hosted')}>{hostedRoute.mode==='same_host'?'Read approved crop on server':'Read approved crop with hosted API'}</button></div>:null}
      {localRoute||hostedRoute?<details className="assist-reader-details"><summary>Type the formula manually instead</summary><div className="assist-reader-form">{manualChoice}</div></details>:manualChoice}
    </>:null}</>:null}
    <button type="button" className="workspace-inspector-action" onClick={()=>{release();onClose()}}>Discard private image and return</button>
  </section>
}
