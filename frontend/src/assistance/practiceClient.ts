/** S11 private API adapter; no storage, sockets, provider, or public board writer. */
import { apiRequest,ApiError } from '../services/api.ts'
import { getSessionGeneration,isSessionCurrent,subscribeSession } from '../services/session.ts'
import { createPrivateTabScope,decodeExactChecked,type ExactChecked } from './contracts.ts'
export const families=['linear','quadratic','derivative'] as const
export const tiers=['Easy','Standard','Challenge'] as const
export type Family=typeof families[number]
export type Tier=typeof tiers[number]
export type Example={operation:'solve'|'differentiate';expression:string}
export type Problem={operation:Example['operation'];expressions:string[];mode:'ordinary'|'discriminant'|'parameter';parameter_base:number[];parameter_values:number[];wording:string}
export type PracticeItem={item_id:string;index:number;family:Family;revision:number;locked:boolean;status:'pending'|'verified'|'unverified'|'cancelled';reason:string|null;problem:Problem|null;keys:{checked:ExactChecked;discriminant:string|null}[]}
export type PracticeSnapshot={schema_version:1;job_id:string;start_id:string;seed:number;tier:Tier;requested_count:5|10;verified_count:number;status:'pending'|'ready'|'partial'|'cancelled';reason:string|null;expires_in_ms:number;items:PracticeItem[]}
export type PracticeStart={count:5|10;tier:Tier;families:Family[];seed:number|null;examples:Example[];confirmed:true}
export type ItemEdit={expression:string}|{parameter_base:number[];parameter_values:number[]}
export type ItemAction={kind:'lock';locked:boolean}|{kind:'regenerate'}|({kind:'edit'}&ItemEdit)
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,64}$/.test(v)
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
const string=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&Array.from(v).length<=max
const nullable=(v:unknown,max:number)=>v===null||string(v,max)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const fail=()=>{throw new Error('Private practice response is unavailable or invalid.')}
export function decodePractice(value:unknown):PracticeSnapshot{
  if(!obj(value)||!exact(value,['schema_version','job_id','start_id','seed','tier','requested_count','verified_count','status','reason','expires_in_ms','items'])||value.schema_version!==1||!id(value.job_id)||!id(value.start_id)||!integer(value.seed,0,2**32-1)||!tiers.includes(value.tier as Tier)||value.requested_count!==5&&value.requested_count!==10||!integer(value.verified_count,0,value.requested_count)||!['pending','ready','partial','cancelled'].includes(String(value.status))||!nullable(value.reason,160)||!integer(value.expires_in_ms,0,900_000)||!Array.isArray(value.items)||value.items.length!==value.requested_count||new TextEncoder().encode(JSON.stringify(value)).length>192*1024)return fail()
  const ids=new Set<string>();let count=0
  for(let index=0;index<value.items.length;index++){
    const item:unknown=value.items[index]
    if(!obj(item)||!exact(item,['item_id','index','family','revision','locked','status','reason','problem','keys'])||!id(item.item_id)||ids.has(item.item_id)||item.index!==index||!families.includes(item.family as Family)||!integer(item.revision,1,101)||typeof item.locked!=='boolean'||!['pending','verified','unverified','cancelled'].includes(String(item.status))||!nullable(item.reason,160)||!Array.isArray(item.keys)||item.keys.length>3)return fail()
    ids.add(item.item_id)
    if(item.problem!==null){
      const p=item.problem
      if(!obj(p)||!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording'])||p.operation!==(item.family==='derivative'?'differentiate':'solve')||!['ordinary','discriminant','parameter'].includes(String(p.mode))||!Array.isArray(p.expressions)||p.expressions.length!==(p.mode==='parameter'?3:1)||!p.expressions.every(x=>string(x,512))||!Array.isArray(p.parameter_base)||!Array.isArray(p.parameter_values)||p.parameter_base.length!==(p.mode==='parameter'?2:0)||p.parameter_values.length!==(p.mode==='parameter'?3:0)||![...p.parameter_base,...p.parameter_values].every(x=>integer(x,-512,512))||!string(p.wording,3000))return fail()
      if(item.status==='verified'){
        if(item.keys.length!==p.expressions.length)return fail()
        for(let k=0;k<item.keys.length;k++){
          const key:unknown=item.keys[k]
          if(!obj(key)||!exact(key,['checked','discriminant'])||!nullable(key.discriminant,128))return fail()
          const checked=decodeExactChecked(key.checked)
          if(checked.reading.operation!==p.operation||checked.reading.expressions.length!==1||checked.reading.expressions[0]!==p.expressions[k]||checked.reading.domain.kind!=='reals'||checked.reading.variables.length!==1||checked.reading.variables[0]!=='x'||checked.plot||checked.reading.units.length||checked.reading.assumptions.length)return fail()
          if((item.family==='quadratic')!==(key.discriminant!==null))return fail()
        }
        count++
      }
    }
    if(item.status==='verified'&&!item.problem||item.status!=='verified'&&item.keys.length||item.locked&&item.status!=='verified'&&item.status!=='cancelled')return fail()
  }
  if(count!==value.verified_count||value.status==='ready'&&count!==value.requested_count||value.status==='cancelled'&&value.items.some(i=>i.status!=='cancelled'||i.problem!==null))return fail()
  return value as unknown as PracticeSnapshot
}
const path=(room:string)=>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(room))throw new Error('Invalid private practice room.')
  return `/rooms/${encodeURIComponent(room)}/assistance/v1/practice`
}
let accountProbe:Promise<boolean>|null=null,scope='',generation=-1
const handles=new Map<string,{startId:string;jobId:string|null;body:PracticeStart|null;deadline:number}>()
function reset(){handles.clear();scope='';accountProbe=null;generation=-1}
function tab(){const current=getSessionGeneration();if(generation!==current){reset();scope=createPrivateTabScope();generation=current}return {scope,generation}}
subscribeSession(()=>reset())
const key=(room:string)=>room.toUpperCase()
function capability(value:unknown){return obj(value)&&exact(value,['schema_version','practice'])&&value.schema_version===1&&value.practice===true}
export async function practiceCapability(room?:string):Promise<boolean>{
  const t=tab()
  if(room)return capability(await apiRequest<unknown>(path(room),{cache:'no-store'}))&&isSessionCurrent(t.generation)
  if(!accountProbe)accountProbe=apiRequest<unknown>('/assistance/v1/practice-capability',{cache:'no-store'}).then(v=>capability(v)&&isSessionCurrent(t.generation),()=>false)
  return accountProbe
}
export function practiceScope(){return tab().scope}
export function hasPractice(room:string){tab();const h=handles.get(key(room));if(h&&h.deadline>Date.now())return true;if(h)handles.delete(key(room));return false}
async function send(room:string,body:Record<string,unknown>,t=tab()):Promise<PracticeSnapshot>{
  const started=Date.now()
  const value=decodePractice(await apiRequest<unknown>(path(room),{method:'POST',cache:'no-store',body:JSON.stringify({schema_version:1,request_id:createPrivateTabScope().slice(0,32),tab_scope:t.scope,...body})}))
  if(!isSessionCurrent(t.generation)||scope!==t.scope)throw new Error('Private access changed.')
  return {...value,expires_in_ms:Math.max(0,value.expires_in_ms-(Date.now()-started))}
}
export async function startPractice(room:string,body:PracticeStart):Promise<PracticeSnapshot>{
  const t=tab(),k=key(room);let h=handles.get(k)
  if(h&&h.deadline<=Date.now()){handles.delete(k);h=undefined}
  if(h&&h.jobId)throw new Error('Discard the current private practice set before starting another.')
  if(h&&JSON.stringify(h.body)!==JSON.stringify(body))throw new Error('Retry the same request first, or discard the unconfirmed request.')
  if(!h){if(handles.size>=4)throw new Error('Too many private sets. Discard an existing one.');h={startId:createPrivateTabScope().slice(0,32),jobId:null,body,deadline:Date.now()+900_000};handles.set(k,h)}
  try{
    const value=await send(room,{kind:'start',request_id:h.startId,...body},t)
    if(handles.get(k)!==h||value.start_id!==h.startId)throw new Error('Private request changed.')
    h.jobId=value.job_id;h.body=null;h.deadline=Date.now()+value.expires_in_ms;return value
  }catch(e){
    // A definitive 4xx refusal means no request was admitted; network loss is
    // uncertain and retains the exact start ID for idempotent retry.
    if(e instanceof ApiError&&e.status>=400&&e.status<500&&e.status!==409&&handles.get(k)===h)handles.delete(k)
    throw e
  }
}
export async function resumePractice(room:string):Promise<PracticeSnapshot|null>{
  if(!hasPractice(room))return null
  const h=handles.get(key(room))!
  if(!h.jobId&&h.body)return startPractice(room,h.body)
  let value:PracticeSnapshot
  try{value=await send(room,{kind:'status',job_id:h.jobId})}catch(e){if(e instanceof ApiError&&[401,403,404,503].includes(e.status)&&handles.get(key(room))===h)handles.delete(key(room));throw e}
  if(value.job_id!==h.jobId||value.start_id!==h.startId||handles.get(key(room))!==h)throw new Error('Private job changed.')
  h.deadline=Date.now()+value.expires_in_ms;return value
}
export async function amendPractice(room:string,job:PracticeSnapshot,item:PracticeItem,action:ItemAction,requestId:string):Promise<PracticeSnapshot>{
  const h=handles.get(key(room));if(!h||h.jobId!==job.job_id)throw new Error('Private job changed.')
  const value=await send(room,{...action,request_id:requestId,job_id:job.job_id,item_id:item.item_id,revision:item.revision})
  if(value.job_id!==job.job_id||value.start_id!==job.start_id||handles.get(key(room))!==h)throw new Error('Private job changed.')
  h.deadline=Date.now()+value.expires_in_ms;return value
}
export async function discardPractice(room:string):Promise<void>{
  const k=key(room),h=handles.get(k)
  if(!h)return
  if(!h.jobId&&h.body)await resumePractice(room)
  if(!h.jobId)throw new Error('Private request is not confirmed.')
  const value=await send(room,{kind:'cancel',job_id:h.jobId})
  if(value.status!=='cancelled'||value.job_id!==h.jobId||handles.get(k)!==h)throw new Error('Private discard was not confirmed.')
  handles.delete(k)
}
