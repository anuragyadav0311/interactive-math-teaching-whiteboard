import { apiRequest } from '../services/api.ts'
import { privateAssistancePath } from './contracts.ts'
import { inkSignature,type TidyInkRef } from './inkTidySource.ts'
import type { ExcalidrawFreeDrawElement } from '@excalidraw/excalidraw/element/types'
import { sourceDigest } from './workspaceSource.ts'

type Base={schema_version:1;request_id:string;tab_scope:string}
export type SmoothRequest=Base&{kind:'smooth_preview';sources:TidyInkRef[];strength:number;board_revision:number;proposal_digest:string;confirmed:true}
export type ConversionRequest=Base&{kind:'convert_preview';sources:TidyInkRef[];reviewed_text:string;confirmed:true}
type ConfirmRequest=Base&{kind:'convert_apply'|'smooth_copy_apply';ticket_id:string;public_digest:string}
type DiscardRequest=Base&{kind:'discard';ticket_id:string}
type PublicText={id:string;text:string;originalText:string;x:number;y:number;width:number;height:number;type:'text'}
export type InkCopyReview={kind:'convert_preview';request_id:string;ticket_id:string;operation_id:string;public_digest:string;expires_at:string;item:{kind:'text';object_id:string;payload:string};text:PublicText}
export type InkTidyReceipt={kind:'applied';request_id:string;operation_id:string;mode:'smooth_copy'|'copy_text';status:'accepted_live'|'accepted_then_removed'|'accepted_then_changed';object_ids:string[];accepted_revision:number;duplicate:boolean}
const identifier=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,64}$/.test(v)
const objectId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v))
const exactKeys=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&Object.keys(v).every(k=>keys.includes(k))
const fail=():never=>{throw new Error('Private ink receipt not verified.')}
const send=(room:string,body:SmoothRequest|ConversionRequest|ConfirmRequest|DiscardRequest,signal?:AbortSignal)=>apiRequest<unknown>(privateAssistancePath(room,'ink_tidy'),{method:'POST',body:JSON.stringify(body),cache:'no-store',signal})
const textKeys=['id','type','x','y','width','height','angle','strokeColor','backgroundColor','fillStyle','strokeWidth','strokeStyle','roughness','opacity','groupIds','frameId','roundness','seed','version','versionNonce','isDeleted','boundElements','updated','link','locked','fontSize','fontFamily','text','originalText','textAlign','verticalAlign','containerId','autoResize','lineHeight']
export async function previewInkCopy(room:string,request:ConversionRequest,signal?:AbortSignal):Promise<InkCopyReview>{
  const v=await send(room,request,signal)
  if(!record(v)||!exactKeys(v,['kind','request_id','ticket_id','operation_id','public_digest','expires_at','item'])||v.kind!=='convert_preview'||v.request_id!==request.request_id||!identifier(v.ticket_id)||!identifier(v.operation_id)||
    typeof v.public_digest!=='string'||!/^[a-f0-9]{64}$/.test(v.public_digest)||typeof v.expires_at!=='string'||!Number.isFinite(Date.parse(v.expires_at))||Date.parse(v.expires_at)<=Date.now()||
    !record(v.item)||!exactKeys(v.item,['kind','object_id','payload'])||v.item.kind!=='text'||!objectId(v.item.object_id)||typeof v.item.payload!=='string')return fail()
  const item=v.item as InkCopyReview['item'],raw=JSON.parse(item.payload)
  if(!record(raw)||!exactKeys(raw,textKeys)||raw.id!==item.object_id||raw.type!=='text'||raw.text!==request.reviewed_text||raw.originalText!==request.reviewed_text||
    raw.link!==null||raw.frameId!==null||raw.boundElements!==null||raw.containerId!==null||raw.isDeleted!==false||raw.locked!==false||!Array.isArray(raw.groupIds)||raw.groupIds.length||
    !['x','y','width','height'].every(k=>typeof raw[k]==='number'&&Number.isFinite(raw[k])&&Math.abs(raw[k] as number)<=10_000_000)||
    typeof raw.width!=='number'||raw.width<=0||typeof raw.height!=='number'||raw.height<=0)return fail()
  const digest=await sourceDigest(JSON.stringify([{kind:item.kind,object_id:item.object_id,payload:item.payload}]))
  if(digest!==v.public_digest)return fail()
  return {...v,item,text:raw} as unknown as InkCopyReview
}
function decodeReceipt(v:unknown,requestId:string,operationId:string,mode:InkTidyReceipt['mode'],ids:readonly string[]):InkTidyReceipt{
  if(!record(v)||!exactKeys(v,['kind','request_id','operation_id','mode','status','object_ids','accepted_revision','duplicate'])||v.kind!=='applied'||v.request_id!==requestId||v.operation_id!==operationId||
    v.mode!==mode||!['accepted_live','accepted_then_removed','accepted_then_changed'].includes(String(v.status))||!Array.isArray(v.object_ids)||
    JSON.stringify(v.object_ids)!==JSON.stringify(ids)||!Number.isSafeInteger(v.accepted_revision)||Number(v.accepted_revision)<1||typeof v.duplicate!=='boolean')return fail()
  return v as unknown as InkTidyReceipt
}
export type InkSmoothReview={kind:'smooth_preview';request_id:string;ticket_id:string;operation_id:string;public_digest:string;expires_at:string;translation:[number,number];rows:ExcalidrawFreeDrawElement[]}
const copyKeys=['source_id','id','x','y','groups','nonce','updated','digest']
const fields=['type','width','height','angle','strokeColor','backgroundColor','fillStyle','strokeWidth','strokeStyle','roughness','opacity','seed','points','pressures','simulatePressure','lastCommittedPoint'] as const
export async function previewInkSmooth(room:string,request:SmoothRequest,projected:readonly ExcalidrawFreeDrawElement[],signal?:AbortSignal):Promise<InkSmoothReview>{
  const v=await send(room,request,signal)
  if(!record(v)||!exactKeys(v,['kind','request_id','ticket_id','operation_id','public_digest','expires_at','translation','copies'])||v.kind!=='smooth_preview'||v.request_id!==request.request_id||!identifier(v.ticket_id)||!identifier(v.operation_id)||
    typeof v.public_digest!=='string'||!/^[a-f0-9]{64}$/.test(v.public_digest)||typeof v.expires_at!=='string'||!Number.isFinite(Date.parse(v.expires_at))||Date.parse(v.expires_at)<=Date.now()||!Array.isArray(v.copies)||v.copies.length!==projected.length||
    !Array.isArray(v.translation)||v.translation.length!==2||!v.translation.every(n=>typeof n==='number'&&Number.isFinite(n)))return fail()
  const translation=v.translation as [number,number],seen=new Set(projected.map(e=>e.id)),groupMap=new Map<string,string>(),reverseGroups=new Set(projected.flatMap(e=>e.groupIds)),rows:ExcalidrawFreeDrawElement[]=[],hashes:string[][]=[]
  for(const [i,raw] of v.copies.entries()){
    const source=projected[i]
    if(!record(raw)||!exactKeys(raw,copyKeys)||raw.source_id!==source.id||!identifier(raw.id)||seen.has(raw.id)||
      raw.x!==source.x+translation[0]||raw.y!==source.y+translation[1]||!Number.isSafeInteger(raw.nonce)||!Number.isSafeInteger(raw.updated)||
      !Array.isArray(raw.groups)||raw.groups.length!==source.groupIds.length||typeof raw.digest!=='string'||!/^[a-f0-9]{64}$/.test(raw.digest))return fail()
    seen.add(raw.id)
    for(const [i,g] of raw.groups.entries()){
      const original=source.groupIds[i]
      if(!identifier(g)||groupMap.has(original)&&groupMap.get(original)!==g||!groupMap.has(original)&&reverseGroups.has(g))return fail()
      groupMap.set(original,g);reverseGroups.add(g)
    }
    const copied={...Object.fromEntries(fields.map(k=>[k,source[k]??null])),id:raw.id,x:raw.x,y:raw.y,groupIds:raw.groups,
      version:1,versionNonce:raw.nonce,updated:raw.updated,isDeleted:false,locked:false,frameId:null,boundElements:null,link:null,roundness:null} as unknown as ExcalidrawFreeDrawElement
    const actual=await sourceDigest(inkSignature(copied))
    if(actual!==raw.digest)return fail()
    rows.push(copied);hashes.push([copied.id,actual])
  }
  if(await sourceDigest(JSON.stringify(hashes))!==v.public_digest)return fail()
  const {copies:_copies,...review}=v
  return {...review,translation,rows} as unknown as InkSmoothReview
}
export async function applyInkSmooth(room:string,scope:string,review:InkSmoothReview,signal?:AbortSignal){
  const request:ConfirmRequest={schema_version:1,kind:'smooth_copy_apply',request_id:review.request_id,tab_scope:scope,ticket_id:review.ticket_id,public_digest:review.public_digest}
  return decodeReceipt(await send(room,request,signal),review.request_id,review.operation_id,'smooth_copy',review.rows.map(e=>e.id))
}
export async function applyInkCopy(room:string,scope:string,review:InkCopyReview,signal?:AbortSignal){
  const request:ConfirmRequest={schema_version:1,kind:'convert_apply',request_id:review.request_id,tab_scope:scope,ticket_id:review.ticket_id,public_digest:review.public_digest}
  return decodeReceipt(await send(room,request,signal),review.request_id,review.operation_id,'copy_text',[review.item.object_id])
}
export async function discardInkCopy(room:string,scope:string,review:InkCopyReview|InkSmoothReview){
  const result=await send(room,{schema_version:1,kind:'discard',request_id:review.request_id,tab_scope:scope,ticket_id:review.ticket_id})
  if(!record(result)||result.kind!=='discarded'||result.request_id!==review.request_id||result.ticket_id!==review.ticket_id)return fail()
}
