import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement, ExcalidrawFreeDrawElement } from '@excalidraw/excalidraw/element/types'
import type { RasterRect } from './privateRaster.ts'

export const MAX_INK_STROKES=32
export const MAX_INK_POINTS=16_384
type Stamp={id:string;version:number;nonce:number}
export type BoardVisualSelection=
  | {kind:'image';source:Stamp;fileId:string;crop:RasterRect|null;cropNatural:{width:number;height:number}|null;flipX:boolean;flipY:boolean}
  | {kind:'ink';sources:Stamp[]}
const id=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)
const stamp=(element:ExcalidrawElement):Stamp|null=>id(element.id)&&Number.isSafeInteger(element.version)&&element.version>=1&&Number.isSafeInteger(element.versionNonce)
  ?{id:element.id,version:element.version,nonce:element.versionNonce}:null
const validPoint=(p:readonly number[])=>p.length>=2&&p.length<=3&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=1_000_000)
function validInk(element:ExcalidrawElement):element is ExcalidrawFreeDrawElement{
  return element.type==='freedraw'&&!element.isDeleted&&Boolean(stamp(element))&&
    [element.x,element.y,element.width,element.height,element.angle,element.strokeWidth,element.opacity].every(v=>Number.isFinite(v)&&Math.abs(v)<=1_000_000)&&
    element.width>=0&&element.height>=0&&element.strokeWidth>0&&element.strokeWidth<=100&&element.opacity>0&&element.opacity<=100&&
    Array.isArray(element.points)&&Array.isArray(element.pressures)&&element.points.length>=1&&element.points.length<=MAX_INK_POINTS&&element.points.every(validPoint)&&
    (element.pressures.length===0||element.pressures.length===element.points.length)&&element.pressures.every(v=>Number.isFinite(v)&&v>=0&&v<=1)
}
function selectedRows(api:ExcalidrawImperativeAPI|null,ids:readonly string[]):ExcalidrawElement[]{
  const wanted=new Set(ids)
  const rows=(api?.getSceneElementsIncludingDeleted()??[]).filter(e=>wanted.has(e.id)&&!e.isDeleted)
  return rows.length===wanted.size?rows:[]
}
function imageRef(element:ExcalidrawElement):BoardVisualSelection|null{
  if(element.type!=='image'||!element.fileId||!id(element.fileId)||element.fileId.length>64||!stamp(element))return null
  let crop:RasterRect|null=null,cropNatural:{width:number;height:number}|null=null
  if(element.crop){
    const c=element.crop
    if(![c.x,c.y,c.width,c.height,c.naturalWidth,c.naturalHeight].every(Number.isFinite)||c.x<0||c.y<0||c.width<=0||c.height<=0||
      !Number.isSafeInteger(c.naturalWidth)||!Number.isSafeInteger(c.naturalHeight)||c.naturalWidth<=0||c.naturalHeight<=0||c.x+c.width>c.naturalWidth+1e-7||c.y+c.height>c.naturalHeight+1e-7)return null
    crop={x:c.x/c.naturalWidth,y:c.y/c.naturalHeight,width:c.width/c.naturalWidth,height:c.height/c.naturalHeight}
    cropNatural={width:c.naturalWidth,height:c.naturalHeight}
  }
  if(element.scale&&(!Array.isArray(element.scale)||element.scale.length!==2||!element.scale.every(v=>v===1||v===-1)))return null
  return {kind:'image',source:stamp(element)!,fileId:element.fileId,crop,cropNatural,flipX:element.scale?.[0]===-1,flipY:element.scale?.[1]===-1}
}
export function captureVisualSelection(api:ExcalidrawImperativeAPI|null,ids:readonly string[],flags:{image?:true;ink?:true}):BoardVisualSelection|null{
  if(!ids.length||ids.length>MAX_INK_STROKES)return null
  const rows=selectedRows(api,ids)
  if(rows.length===1&&flags.image){const ref=imageRef(rows[0]);if(ref)return ref}
  if(flags.ink&&rows.length===ids.length&&rows.every(validInk)&&rows.reduce((n,e)=>n+e.points.length,0)<=MAX_INK_POINTS){
    return {kind:'ink',sources:rows.map(e=>stamp(e)!)}
  }
  return null
}
function selectedIds(api:ExcalidrawImperativeAPI|null){return Object.entries(api?.getAppState().selectedElementIds??{}).filter(([,v])=>v).map(([k])=>k).sort()}
export function visualStillCurrent(selection:BoardVisualSelection,api:ExcalidrawImperativeAPI|null){
  const ids=selectedIds(api),expected=selection.kind==='image'?[selection.source.id]:selection.sources.map(v=>v.id).sort()
  if(ids.length!==expected.length||ids.some((v,i)=>v!==expected[i]))return false
  const current=captureVisualSelection(api,ids,selection.kind==='image'?{image:true}:{ink:true})
  return JSON.stringify(current)===JSON.stringify(selection)
}
/** Clone only explicit current ordinary freedraw geometry. No text, other
 * drawings, links, graph objects, file attachments, frame clipping, grouping
 * metadata, or entire app state. Do not change selected original elements. */
export function isolatedInk(selection:Extract<BoardVisualSelection,{kind:'ink'}>,api:ExcalidrawImperativeAPI):ExcalidrawFreeDrawElement[]{
  if(!visualStillCurrent(selection,api))throw new Error('The selected ink changed. Reselect ordinary pen strokes.')
  const rows=selectedRows(api,selection.sources.map(x=>x.id))
  if(!rows.every(validInk)||rows.length!==selection.sources.length)throw new Error('Choose only ordinary pen strokes.')
  return rows.map(e=>{
    const {type,id,x,y,width,height,angle,strokeColor,backgroundColor,fillStyle,strokeWidth,strokeStyle,roughness,opacity,seed,version,versionNonce,updated,index,points,pressures,simulatePressure,lastCommittedPoint,roundness}=e
    return {type,id,x,y,width,height,angle,strokeColor,backgroundColor,fillStyle,strokeWidth,strokeStyle,roughness,opacity,seed,version,versionNonce,updated,index,
      points:structuredClone(points),pressures:[...pressures],simulatePressure,lastCommittedPoint:lastCommittedPoint?structuredClone(lastCommittedPoint):null,roundness:roundness?{...roundness}:null,
      isDeleted:false,groupIds:[],frameId:null,boundElements:null,link:null,locked:false} as ExcalidrawFreeDrawElement
  })
}
/** The visible raw geometry is part of the review identity: element IDs and
 * ordinary version stamps alone can miss a same-stamp native geometry edit. */
export function visualInkIdentity(selection:Extract<BoardVisualSelection,{kind:'ink'}>,api:ExcalidrawImperativeAPI):string {
  return JSON.stringify(isolatedInk(selection,api))
}
export function sameVisualInk(selection:Extract<BoardVisualSelection,{kind:'ink'}>,api:ExcalidrawImperativeAPI,identity:string):boolean {
  try{return visualInkIdentity(selection,api)===identity}catch{return false}
}
