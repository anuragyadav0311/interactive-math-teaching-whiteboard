import { inspectPrivateRaster, validatePrivatePngPixels, MAX_INFERENCE_EDGE, MAX_RASTER_BYTES } from './privateRasterHeader.ts'

export type RasterRect={x:number;y:number;width:number;height:number}
export type CropRotation=0|90|180|270
export const FULL_CROP:RasterRect={x:0,y:0,width:1,height:1}
export const MAX_REDACTIONS=12
const sourceDimensions=new WeakMap<HTMLCanvasElement,{width:number;height:number}>()
const fail=():never=>{throw new Error('The private image could not be decoded or prepared. Try another still image or type the formula.')}
export function abortIfNeeded(signal:AbortSignal){if(signal.aborted)throw new DOMException('Private image work cancelled.','AbortError')}
export function releaseCanvas(canvas:HTMLCanvasElement|null|undefined){
  if(canvas){sourceDimensions.delete(canvas);canvas.width=0;canvas.height=0}
}
function canvasFor(w:number,h:number){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||Math.max(w,h)>MAX_INFERENCE_EDGE)fail()
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;return canvas
}
function context(canvas:HTMLCanvasElement){const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)return fail();return ctx}
function white(ctx:CanvasRenderingContext2D,w:number,h:number){ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h)}
/** All eight EXIF transforms, source image is decoded after EXIF strip. */
const transforms:Record<number,(w:number,h:number)=>[number,number,number,number,number,number]>={
  1:()=>[1,0,0,1,0,0],2:w=>[-1,0,0,1,w,0],3:(w,h)=>[-1,0,0,-1,w,h],4:(_w,h)=>[1,0,0,-1,0,h],
  5:()=>[0,1,1,0,0,0],6:(_w,h)=>[0,1,-1,0,h,0],7:(w,h)=>[0,-1,-1,0,h,w],8:w=>[0,-1,1,0,0,w],
}
let decoding=false
/** At most one native decoder in flight per tab. Even when its caller closes,
 * release the eventual bitmap in finally before allowing another decode. */
export async function decodePrivateRaster(file:Blob,signal:AbortSignal):Promise<HTMLCanvasElement>{
  abortIfNeeded(signal)
  if(decoding)throw new Error('A previous private image is still being released. Try again shortly.')
  if(!file.size||file.size>MAX_RASTER_BYTES)throw new Error('Private images must be at most 5 MiB.')
  decoding=true
  let bitmap:ImageBitmap|undefined,canvas:HTMLCanvasElement|undefined,bytes:Uint8Array|undefined,decoder:Uint8Array|undefined
  try{
    bytes=new Uint8Array(await file.arrayBuffer());abortIfNeeded(signal)
    const header=inspectPrivateRaster(bytes,file.type||undefined);decoder=header.decoderBytes
    await validatePrivatePngPixels(header,signal);abortIfNeeded(signal)
    // Decoder receives the already-inspected still container with EXIF removed.
    const input=new Blob([decoder.slice().buffer],{type:header.mime})
    bitmap=await createImageBitmap(input);abortIfNeeded(signal)
    if(bitmap.width!==header.width||bitmap.height!==header.height)fail()
    const turns=header.orientation>=5
    const w=turns?header.height:header.width,h=turns?header.width:header.height
    const ratio=Math.min(1,MAX_INFERENCE_EDGE/Math.max(w,h))
    canvas=canvasFor(Math.max(1,Math.round(w*ratio)),Math.max(1,Math.round(h*ratio)))
    const ctx=context(canvas);white(ctx,canvas.width,canvas.height)
    ctx.scale(canvas.width/w,canvas.height/h)
    ctx.transform(...transforms[header.orientation](header.width,header.height))
    ctx.drawImage(bitmap,0,0);abortIfNeeded(signal)
    sourceDimensions.set(canvas,{width:w,height:h})
    return canvas
  }catch(error){releaseCanvas(canvas);throw error}
  finally{bitmap?.close();if(decoder&&decoder!==bytes)decoder.fill(0);bytes?.fill(0);decoding=false}
}
export function validRect(rect:RasterRect){
  return [rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)&&rect.x>=0&&rect.y>=0&&rect.width>0&&rect.height>0&&rect.x+rect.width<=1+1e-9&&rect.y+rect.height<=1+1e-9
}
export function rotateRect(rect:RasterRect):RasterRect{
  return {x:Math.max(0,1-rect.y-rect.height),y:rect.x,width:rect.height,height:rect.width}
}
function edges(rect:RasterRect,w:number,h:number,inside=false){
  if(!validRect(rect))fail()
  // Cropping uses inward rounding: never show a hidden original edge. Opaque
  // redactions use outward rounding: never leave a partly covered source pixel.
  const x=Math.max(0,inside?Math.ceil(rect.x*w-1e-7):Math.floor(rect.x*w)),y=Math.max(0,inside?Math.ceil(rect.y*h-1e-7):Math.floor(rect.y*h))
  const right=Math.min(w,inside?Math.floor((rect.x+rect.width)*w+1e-7):Math.ceil((rect.x+rect.width)*w))
  const bottom=Math.min(h,inside?Math.floor((rect.y+rect.height)*h+1e-7):Math.ceil((rect.y+rect.height)*h))
  if(right<=x||bottom<=y)throw new Error('Select a larger crop.')
  return {x,y,width:right-x,height:bottom-y}
}
/** One normalized still image only. No DOM capture, source URLs or board.
 * Rectangles live in current rotated-image coordinates, not the UI viewport.
 * Cropping clips the source; opaque redactions are painted into the final
 * pixels, never a removable annotation or CSS overlay. */
export function renderPrivateCrop(source:HTMLCanvasElement,crop:RasterRect,rotation:CropRotation,redactions:readonly RasterRect[],target?:HTMLCanvasElement){
  if(!source.width||!source.height||source===target||Math.max(source.width,source.height)>MAX_INFERENCE_EDGE||redactions.length>MAX_REDACTIONS||!redactions.every(validRect)||![0,90,180,270].includes(rotation))fail()
  const side=rotation===90||rotation===270,w=side?source.height:source.width,h=side?source.width:source.height
  const e=edges(crop,w,h,true),canvas=target??canvasFor(e.width,e.height)
  canvas.width=e.width;canvas.height=e.height
  const ctx=context(canvas);white(ctx,e.width,e.height)
  ctx.save();ctx.translate(-e.x,-e.y);const o=rotation===0?1:rotation===90?6:rotation===180?3:8
  ctx.transform(...transforms[o](source.width,source.height));ctx.drawImage(source,0,0);ctx.restore()
  ctx.fillStyle='#000'
  for(const rect of redactions){
    const r=edges(rect,w,h);ctx.fillRect(r.x-e.x,r.y-e.y,r.width,r.height)
  }
  return canvas
}
/** Restrict an already cropped board image to its displayed source region
 * before the editor ever exposes the preview. The underlying source is then
 * released. Board placement angle is not inferred; the editor rotates pixels. */
export function requireVisibleCropDimensions(source:HTMLCanvasElement,natural:{width:number;height:number}|null){
  if(natural){
    const actual=sourceDimensions.get(source)
    if(!actual||actual.width!==natural.width||actual.height!==natural.height)throw new Error('The displayed board crop does not match the stored image dimensions. Reselect it or use a private local image.')
  }
}
export function restrictBoardRaster(source:HTMLCanvasElement,crop:RasterRect|null,flipX:boolean,flipY:boolean){
  if(!crop&&!flipX&&!flipY)return source
  let result:HTMLCanvasElement|undefined
  try{
    const e=edges(crop??FULL_CROP,source.width,source.height,true)
    result=canvasFor(e.width,e.height);const ctx=context(result);white(ctx,e.width,e.height)
    ctx.translate(flipX?e.width:0,flipY?e.height:0);ctx.scale(flipX?-1:1,flipY?-1:1)
    ctx.drawImage(source,e.x,e.y,e.width,e.height,0,0,e.width,e.height)
    return result
  }catch(error){releaseCanvas(result);throw error}
  finally{releaseCanvas(source)}
}
export async function encodePrivateCrop(canvas:HTMLCanvasElement,signal:AbortSignal):Promise<Blob>{
  abortIfNeeded(signal)
  if(!canvas.width||!canvas.height||Math.max(canvas.width,canvas.height)>MAX_INFERENCE_EDGE)fail()
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));abortIfNeeded(signal)
  if(!blob||blob.size>MAX_RASTER_BYTES)throw new Error('The prepared crop exceeds 5 MiB. Crop a smaller area.')
  const bytes=new Uint8Array(await blob.arrayBuffer())
  try{
    abortIfNeeded(signal)
    const header=inspectPrivateRaster(bytes,'image/png')
    if(header.width!==canvas.width||header.height!==canvas.height||header.orientation!==1)fail()
    // Retain only pixel-critical PNG chunks. The canvas color space is
    // sRGB; don't retain source or encoder EXIF/text/profile/time metadata.
    const parts=[bytes.slice(0,8).buffer]
    let p=8
    while(p+12<=bytes.length){
      const n=new DataView(bytes.buffer).getUint32(p),type=String.fromCharCode(...bytes.subarray(p+4,p+8))
      if(['IHDR','IDAT','IEND','PLTE','tRNS'].includes(type))parts.push(bytes.slice(p,p+12+n).buffer)
      p+=12+n
    }
    return new Blob(parts,{type:'image/png'})
  }finally{bytes.fill(0)}
}
