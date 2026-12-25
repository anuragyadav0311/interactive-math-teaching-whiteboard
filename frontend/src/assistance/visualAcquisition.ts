import { exportToCanvas } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { NonDeletedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { API_BASE_URL,DEFAULT_REQUEST_TIMEOUT_MS } from '../services/api.ts'
import { getSessionAbortSignal,getSessionSnapshot,isSessionCurrent } from '../services/session.ts'
import { LESSON_FILE_MAX_BYTES } from '../services/lessonFiles.ts'
import { recolorNativeForDark,supportsNativeDarkFilter } from '../services/exportInk.ts'
import { privateAssistancePath } from './contracts.ts'
import { MAX_INFERENCE_EDGE,RASTER_MIMES } from './privateRasterHeader.ts'
import { abortIfNeeded,decodePrivateRaster,releaseCanvas,requireVisibleCropDimensions,restrictBoardRaster } from './privateRaster.ts'
import { isolatedInk,visualStillCurrent,type BoardVisualSelection } from './visualSource.ts'

/** Only existing authenticated API, exact canonical reference. No arbitrary
 * URL, private local bytes upload, attachment staging, or response caching. */
async function fetchApprovedImage(room:string,tabScope:string,source:Extract<BoardVisualSelection,{kind:'image'}>,signal:AbortSignal){
  const session=getSessionSnapshot(),sessionSignal=getSessionAbortSignal(session.generation),controller=new AbortController()
  const abort=()=>controller.abort()
  for(const s of [signal,sessionSignal]){if(s.aborted)abort();else s.addEventListener('abort',abort,{once:true})}
  const timer=setTimeout(abort,DEFAULT_REQUEST_TIMEOUT_MS)
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined
  const parts:Uint8Array[]=[]
  try{
    abortIfNeeded(controller.signal)
    const resp=await fetch(API_BASE_URL+privateAssistancePath(room,'image_source'),{
      method:'POST',cache:'no-store',redirect:'error',signal:controller.signal,
      headers:{'Authorization':'Bearer '+(session.token??''),'Content-Type':'application/json'},
      body:JSON.stringify({schema_version:1,tab_scope:tabScope,object_id:source.source.id,object_version:source.source.version,object_version_nonce:source.source.nonce,file_id:source.fileId}),
    })
    if(!resp.ok)throw new Error('This exact classroom image is unavailable or not approved. Reselect it or try a private file.')
    const mime=resp.headers.get('content-type')??'',size=resp.headers.get('content-length')
    if(!RASTER_MIMES.some(m=>m===mime)||size!==null&&(!/^\d{1,8}$/.test(size)||Number(size)>LESSON_FILE_MAX_BYTES)||!resp.body)throw new Error('The classroom image is not a supported bounded still image.')
    reader=resp.body.getReader();let total=0
    for(;;){
      const {done,value}=await reader.read();abortIfNeeded(controller.signal)
      if(done)break
      if(!value||total+value.length>LESSON_FILE_MAX_BYTES)throw new Error('The classroom image exceeds the existing 2 MiB file limit.')
      total+=value.length;parts.push(value)
    }
    if(!total||size!==null&&Number(size)!==total||!isSessionCurrent(session.generation))throw new Error('The selected image is unavailable.')
    return new Blob(parts.map(p=>p.slice().buffer),{type:mime})
  }finally{
    clearTimeout(timer);for(const s of [signal,sessionSignal])s.removeEventListener('abort',abort)
    if(reader)await reader.cancel().catch(()=>{})
    for(const p of parts)p.fill(0)
    controller.abort()
  }
}
let rasterizing=false
export async function acquireBoardVisual(room:string,tabScope:string,selection:BoardVisualSelection,api:ExcalidrawImperativeAPI,signal:AbortSignal){
  abortIfNeeded(signal)
  if(!visualStillCurrent(selection,api))throw new Error('The selected source changed. Close and reselect it.')
  if(selection.kind==='image'){
    const file=await fetchApprovedImage(room,tabScope,selection,signal);abortIfNeeded(signal)
    let canvas:HTMLCanvasElement|undefined
    try{
      canvas=await decodePrivateRaster(file,signal);abortIfNeeded(signal)
      if(!visualStillCurrent(selection,api))throw new Error('The selected classroom image changed.')
      requireVisibleCropDimensions(canvas,selection.cropNatural)
      return restrictBoardRaster(canvas,selection.crop,selection.flipX,selection.flipY)
    }catch(error){releaseCanvas(canvas);throw error}
  }
  if(rasterizing)throw new Error('Previous private ink rendering is still being released.')
  rasterizing=true
  let canvas:HTMLCanvasElement|undefined,transparent:HTMLCanvasElement|undefined
  try{
    const chosen=isolatedInk(selection,api)
    const dark=api.getAppState().theme==='dark',nativeDark=dark&&supportsNativeDarkFilter()
    const elements=(dark&&!nativeDark?recolorNativeForDark(chosen):chosen) as readonly NonDeletedExcalidrawElement[]
    // Only the copied ordinary freedraw elements enter native rendering.
    // Selected ink can be far apart; downscale before allocating any canvas.
    const rendered:HTMLCanvasElement=await exportToCanvas({elements,files:{},exportPadding:12,
      appState:{exportBackground:false,exportWithDarkMode:nativeDark,viewBackgroundColor:dark?'#121212':'#ffffff'},
      getDimensions:(width:number,height:number)=>{
        if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||Math.max(width,height)>2_100_000)throw new Error('Selected ink is too spread out.')
        const scale=Math.min(2,MAX_INFERENCE_EDGE/Math.max(width,height))
        if(scale<0.02)throw new Error('Select a smaller region of ink.')
        return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale)),scale}
      }})
    transparent=rendered;abortIfNeeded(signal)
    if(!visualStillCurrent(selection,api)||!rendered.width||!rendered.height||Math.max(rendered.width,rendered.height)>MAX_INFERENCE_EDGE)throw new Error('The selected ink changed or exceeds the private raster limits.')
    canvas=document.createElement('canvas');canvas.width=rendered.width;canvas.height=rendered.height
    const ctx=canvas.getContext('2d',{alpha:false})
    if(!ctx)throw new Error('Cannot prepare selected ink.')
    ctx.fillStyle=dark?'#121212':'#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(rendered,0,0)
    return canvas
  }catch(error){releaseCanvas(canvas);throw error}
  finally{releaseCanvas(transparent);rasterizing=false}
}
