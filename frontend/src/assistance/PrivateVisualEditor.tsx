import { useCallback,useLayoutEffect,useRef,useState,useEffect,type PointerEvent } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { acquireBoardVisual } from './visualAcquisition.ts'
import { abortIfNeeded,decodePrivateRaster,encodePrivateCrop,FULL_CROP,MAX_REDACTIONS,releaseCanvas,renderPrivateCrop,rotateRect,validRect,type RasterRect,type CropRotation } from './privateRaster.ts'
import type { BoardVisualSelection } from './visualSource.ts'
import { VisualReadingReview } from './VisualReadingReview.tsx'
import type { LocalRecognitionRoute } from './localCompanion.ts'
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
interface Props {roomId:string;scope:string;api:ExcalidrawImperativeAPI;source:BoardVisualSelection|null;localRoute?:LocalRecognitionRoute;isCurrent:()=>boolean;onAccept:(text:string)=>void;onClose:()=>void}
export default function PrivateVisualEditor({roomId,scope,api,source,localRoute,isCurrent,onAccept,onClose}:Props){
  const sourceName=source?.kind==='ink'?'Selected ink':source?.kind==='image'?'Selected classroom image':'Private local image'
  const base=useRef<HTMLCanvasElement|null>(null),preview=useRef<HTMLCanvasElement>(null),request=useRef<AbortController|null>(null),alive=useRef(false),expiresAt=useRef(0)
  const [loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [stage,setStage]=useState<'crop'|'reading'>('crop'),[crop,setCrop]=useState<RasterRect>(FULL_CROP)
  const [rotation,setRotation]=useState<CropRotation>(0),[masks,setMasks]=useState<RasterRect[]>([]),[mask,setMask]=useState<RasterRect>(START_MASK)
  const [destination,setDestination]=useState(false),[redactMode,setRedactMode]=useState(false),[drag,setDrag]=useState<RasterRect|null>(null)
  const [consentedRoute,setConsentedRoute]=useState<LocalRecognitionRoute|null>(null),[localAttempted,setLocalAttempted]=useState(false)
  const localConsent=!!consentedRoute&&consentedRoute.session===localRoute?.session&&consentedRoute.model.name===localRoute.model.name&&consentedRoute.model.digest===localRoute.model.digest
  const setLocalConsent=(approved:boolean)=>setConsentedRoute(approved?localRoute??null:null)
  const [proposal,setProposal]=useState<VisualReadingProposal|null>(null)
  const routeRef=useRef(localRoute)
  useLayoutEffect(()=>{const previous=routeRef.current;routeRef.current=localRoute;if(previous?.session!==localRoute?.session||previous?.model.name!==localRoute?.model.name||previous?.model.digest!==localRoute?.model.digest)request.current?.abort()},[localRoute])
  const [dimensions,setDimensions]=useState<{width:number;height:number}|null>(null)
  const dragStart=useRef<{x:number;y:number;pointer:number}|null>(null)
  const release=useCallback(()=>{
    expiresAt.current=0;request.current?.abort();request.current=null;releaseCanvas(base.current);base.current=null;releaseCanvas(preview.current);dragStart.current=null
  },[])
  useEffect(()=>{
    if(!loaded||!expiresAt.current)return
    const deadline=expiresAt.current
    const expire=()=>{
      if(!alive.current||expiresAt.current!==deadline||Date.now()<deadline)return
      release();setBusy(false);setLoaded(false);setStage('crop');setCrop(FULL_CROP);setRotation(0);setMasks([]);setDestination(false);setConsentedRoute(null);setLocalAttempted(false);setProposal(null);setDrag(null);setRedactMode(false);setDimensions(null)
      setError('Private crop expired. Load the source again or return to typed input.')
    }
    const timer=setTimeout(expire,Math.max(0,deadline-Date.now()))
    document.addEventListener('visibilitychange',expire);window.addEventListener('focus',expire)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire);window.removeEventListener('focus',expire)}
  },[loaded,release])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current?.abort();request.current=null;releaseCanvas(base.current);base.current=null;dragStart.current=null}},[])
  useLayoutEffect(()=>{const c=preview.current;return()=>releaseCanvas(c)},[loaded])
  useLayoutEffect(()=>{
    if(!loaded||stage!=='crop'||!base.current||!preview.current)return
    try{const c=renderPrivateCrop(base.current,crop,rotation,masks,preview.current);setDimensions({width:c.width,height:c.height});setError('')}
    catch(e){releaseCanvas(preview.current);setDimensions(null);setError(e instanceof Error?e.message:'Could not prepare the crop.')}
  },[loaded,crop,rotation,masks,stage])
  const acquire=async(file?:File)=>{
    if(busy||loaded||!isCurrent())return
    const controller=new AbortController();request.current?.abort();request.current=controller
    setBusy(true);setError('')
    let candidate:HTMLCanvasElement|undefined
    try{
      candidate=source?await acquireBoardVisual(roomId,scope,source,api,controller.signal):file?await decodePrivateRaster(file,controller.signal):undefined
      abortIfNeeded(controller.signal)
      if(!candidate||!alive.current||request.current!==controller||!isCurrent()){releaseCanvas(candidate);return}
      base.current=candidate;candidate=undefined;expiresAt.current=Date.now()+PRIVATE_VISUAL_TTL_MS;setLoaded(true)
    }catch(e){if(alive.current&&!controller.signal.aborted&&request.current===controller)setError(e instanceof Error?e.message:'Could not load the private source.')}
    finally{releaseCanvas(candidate);if(alive.current&&request.current===controller){request.current=null;setBusy(false)}}
  }
  const update=()=>{setDestination(false);setLocalConsent(false);dragStart.current=null;setDrag(null)}
  const rotate=()=>{update();setRotation(v=>((v+90)%360) as CropRotation);setCrop(rotateRect(crop));setMasks(v=>v.map(rotateRect))}
  const addMask=(r:RasterRect)=>{
    if(!validRect(r)||masks.length>=MAX_REDACTIONS)return
    update()
    setMasks(v=>[...v,{x:crop.x+r.x*crop.width,y:crop.y+r.y*crop.height,width:r.width*crop.width,height:r.height*crop.height}])
  }
  const point=(e:PointerEvent<HTMLCanvasElement>)=>{const rect=e.currentTarget.getBoundingClientRect();return{x:clamp((e.clientX-rect.left)/rect.width),y:clamp((e.clientY-rect.top)/rect.height)}}
  const rectFrom=(a:{x:number;y:number},b:{x:number;y:number})=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)})
  const finishCrop=async(method:'manual'|'local')=>{
    const route=routeRef.current
    if(busy||!dimensions||!preview.current||!isCurrent()||method==='manual'&&!destination||method==='local'&&(!localConsent||!route?.session.available||Math.max(dimensions.width,dimensions.height)>1024))return
    const c=preview.current,controller=new AbortController();request.current=controller;setBusy(true);setError('')
    try{
      // Send only the metadata-stripped composited crop, and only after its
      // explicit consent. Keep the original preview for mandatory comparison.
      const blob=await encodePrivateCrop(c,controller.signal)
      if(!alive.current||controller.signal.aborted||request.current!==controller||!isCurrent())return
      let reading:VisualReadingProposal|null=null
      if(method==='local'&&route){
        if(blob.size>1024*1024)throw new Error('Local reading is limited to a 1 MiB, 1024 × 1024 crop. Crop a smaller area.')
        setLocalAttempted(true)
        reading=await route.session.recognize(route.model,source?.kind==='ink'?'ink':'image',blob,controller.signal)
        if(routeRef.current?.session!==route.session||routeRef.current.model.digest!==route.model.digest||!route.session.available)return
      }
      if(!alive.current||controller.signal.aborted||request.current!==controller||!isCurrent())return
      setProposal(reading);releaseCanvas(base.current);base.current=null;setStage('reading');setRedactMode(false);setDrag(null)
    }catch(e){if(alive.current&&request.current===controller&&!controller.signal.aborted)setError(e instanceof Error?e.message:'Could not finalize the crop.')}
    finally{if(alive.current&&request.current===controller){request.current=null;setBusy(false)}}
  }
  return <section className="assist-reading assist-visual-editor" aria-label="Private visual source editor">
    <h3>{sourceName}</h3>
    {!loaded?<><p className="workspace-inspector-note">{source?.kind==='image'?'Load only the selected room-approved image. If the original board image is cropped, hidden source edges are excluded.':source?.kind==='ink'?'Rasterize only the selected ordinary pen strokes. Other drawings, text, graph content and underlying objects are excluded.':'Choose one still PNG, JPEG or WebP from this device (up to 5 MiB, 8 megapixels). It is not uploaded to the classroom server or added to the board.'}</p>
      {source?<button type="button" className="workspace-inspector-action is-primary" disabled={busy} onClick={()=>void acquire()}>Load selected source</button>:
      <label>Choose private image<input aria-label="Choose private image" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void acquire(file)}}/></label>}</>:null}
    {busy?<p role="status" className="assist-note">{loaded?localConsent?'Reading the local crop…':'Preparing the private crop…':'Decoding private source…'}</p>:null}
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
      {stage==='reading'?<VisualReadingReview proposal={proposal} localAttempted={localAttempted} onAccept={text=>{if(isCurrent()){release();onAccept(text)}}}/>:null}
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
      <label className="assist-check"><input type="checkbox" checked={destination} disabled={busy} onChange={e=>{setDestination(e.target.checked);if(e.target.checked)setLocalConsent(false)}}/>{localAttempted?'Continue with manual reading. Do not send another image; only my reviewed text will go to the checker.':'Keep this crop in this private tab only. No image goes to the checker or a model; only my reviewed text will be sent.'}</label>
      <button type="button" className="workspace-inspector-action is-primary" disabled={busy||!destination||!dimensions} onClick={()=>void finishCrop('manual')}>Confirm crop and review reading</button>
      {localRoute?.session.available?<div className="assist-settings-card"><strong>Read with local model</strong><p className="workspace-inspector-note">{localRoute.model.engine==='macos_text'?'macOS literal text extraction (not math OCR)':localRoute.model.name} · this device only. The prepared crop, not your board or account details, is sent to the companion. Verify its transcription before using it.</p>
      {dimensions&&Math.max(dimensions.width,dimensions.height)>1024?<p className="workspace-inspector-note">Crop to at most 1024 × 1024 px for local reading.</p>:null}
      <label className="assist-check"><input type="checkbox" checked={localConsent} disabled={busy} onChange={e=>{setLocalConsent(e.target.checked);if(e.target.checked)setDestination(false)}}/>I approve sending only these cropped and redacted pixels to the selected local model on this device.</label>
      <button type="button" className="workspace-inspector-action is-primary" disabled={busy||!localConsent||!dimensions||Math.max(dimensions.width,dimensions.height)>1024} onClick={()=>void finishCrop('local')}>Read reviewed crop locally</button></div>:null}
    </>:null}</>:null}
    <button type="button" className="workspace-inspector-action" onClick={()=>{release();onClose()}}>Discard private image and return</button>
  </section>
}
