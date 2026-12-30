/** Teacher selects only an operator-approved, opaque pinned profile.
 * No URL, vendor credential, account detail or raw provider reply in browser. */
import { apiRequest } from '../services/api.ts'
import { privateAssistancePath } from './contracts.ts'
import { decodeVisualReading,type VisualReadingProposal } from './visualReading.ts'
import {decodeSemanticProposal,decodeSemanticReviewV2,validSemanticText,type SemanticProposal,type SemanticReview} from './semanticProblem.ts'
import {isExplicitMath,localSourceProof} from './semanticMeaning.ts'

export type HostedSource='image'|'ink'
type ReaderSource=HostedSource|'word_problem'
export interface HostedReader{id:string;label:string;revision:string;sources:ReaderSource[];state:'configured'|'unqualified'|'unavailable';semantic_hint_version?:2}
export interface SameHostReader{id:string;label:string;revision:string;sources:ReaderSource[];state:'configured'|'ready'|'offline'|'not_installed'|'ineligible'|'unavailable';size_bytes:number;semantic_hint_version?:2}
export interface HostedRecognitionRoute{profile:HostedReader|SameHostReader;roomId:string;mode?:'hosted'|'same_host'}
const obj=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
const keys=(v:Record<string,unknown>,wanted:string[])=>Object.keys(v).length===wanted.length&&wanted.every(k=>Object.hasOwn(v,k))
const id=/^[a-z][a-z0-9_-]{0,31}$/,pin=/^[a-f0-9]{32}$/,label=/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,63}$/
const fail=()=>new Error('Approved hosted reader is unavailable. Review the crop manually.')
export function decodeHostedReaders(raw:unknown):HostedReader[]{
  if(!Array.isArray(raw)||raw.length<1||raw.length>4)throw fail()
  const seen=new Set<string>()
  return raw.map(v=>{
    if(!obj(v)||!keys(v,['id','label','revision','sources','state',...(Object.hasOwn(v,'semantic_hint_version')?['semantic_hint_version']:[])])||typeof v.id!=='string'||!id.test(v.id)||seen.has(v.id)||
       typeof v.label!=='string'||!label.test(v.label)||typeof v.revision!=='string'||!pin.test(v.revision)||
       !Array.isArray(v.sources)||v.sources.length<1||v.sources.length>3||v.sources.some(s=>s!=='image'&&s!=='ink'&&s!=='word_problem')||new Set(v.sources).size!==v.sources.length||!['configured','unqualified','unavailable'].includes(String(v.state))||Object.hasOwn(v,'semantic_hint_version')&&(v.semantic_hint_version!==2||!v.sources.includes('word_problem')))throw fail()
    seen.add(v.id)
    return {id:v.id,label:v.label,revision:v.revision,sources:v.sources as ReaderSource[],state:v.state as HostedReader['state'],...(v.semantic_hint_version===2?{semantic_hint_version:2 as const}:{})}
  })
}

export function decodeSameHostReaders(raw:unknown,discovery=false):SameHostReader[]{
  if(!Array.isArray(raw)||raw.length<1||raw.length>4)throw fail()
  const seen=new Set<string>()
  return raw.map(v=>{
    if(!obj(v)||!keys(v,['id','label','revision','sources','state','size_bytes',...(Object.hasOwn(v,'semantic_hint_version')?['semantic_hint_version']:[])])||typeof v.id!=='string'||!id.test(v.id)||seen.has(v.id)||
       typeof v.label!=='string'||!label.test(v.label)||typeof v.revision!=='string'||!pin.test(v.revision)||
       !Array.isArray(v.sources)||v.sources.length<1||v.sources.length>3||v.sources.some(s=>s!=='image'&&s!=='ink'&&s!=='word_problem')||new Set(v.sources).size!==v.sources.length||
       !(discovery?['ready','offline','not_installed','ineligible','unavailable']:['configured','unavailable']).includes(String(v.state))||
       typeof v.size_bytes!=='number'||!Number.isSafeInteger(v.size_bytes)||v.size_bytes<0||v.size_bytes>3e9||(v.state==='ready')!==(v.size_bytes>0)||Object.hasOwn(v,'semantic_hint_version')&&(v.semantic_hint_version!==2||!v.sources.includes('word_problem')))throw fail()
    seen.add(v.id)
    return {id:v.id,label:v.label,revision:v.revision,sources:v.sources as ReaderSource[],state:v.state as SameHostReader['state'],size_bytes:v.size_bytes,...(v.semantic_hint_version===2?{semantic_hint_version:2 as const}:{})}
  })
}
export async function discoverSameHost(roomId:string,signal:AbortSignal):Promise<SameHostReader[]>{
  const raw=await apiRequest<unknown>(privateAssistancePath(roomId,'same_host_readers'),{method:'GET',cache:'no-store',signal,timeoutMs:25_000})
  if(signal.aborted||!obj(raw)||!keys(raw,['schema_version','readers'])||raw.schema_version!==1)throw fail()
  return decodeSameHostReaders(raw.readers,true)
}
export async function readHostedCrop(route:HostedRecognitionRoute,source:HostedSource,blob:Blob,signal:AbortSignal):Promise<VisualReadingProposal>{
  const sameHost=route.mode==='same_host'
  const profile=sameHost?decodeSameHostReaders([route.profile],true)[0]:decodeHostedReaders([route.profile])[0]
  if(sameHost?profile.state!=='ready':profile.state!=='configured')throw fail()
  if(signal.aborted||!profile.sources.includes(source)||blob.type!=='image/png'||blob.size<45||blob.size>1024*1024)throw fail()
  const bytes=new Uint8Array(await blob.arrayBuffer());let encoded:string
  try{let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));encoded=btoa(binary)}
  finally{bytes.fill(0)}
  if(signal.aborted)throw new DOMException('Reading cancelled','AbortError')
  const requestId=crypto.randomUUID().replaceAll('-','')
  const raw=await apiRequest<unknown>(privateAssistancePath(route.roomId,sameHost?'same_host_visual':'hosted_visual'),{method:'POST',cache:'no-store',signal,timeoutMs:sameHost?65_000:25_000,
    body:JSON.stringify({schema_version:1,request_id:requestId,profile_id:profile.id,profile_revision:profile.revision,source,image_base64:encoded,consent:true})})
  if(signal.aborted||!obj(raw)||!keys(raw,['schema_version','request_id','profile_id','profile_revision','proposal'])||raw.schema_version!==1||
    raw.request_id!==requestId||raw.profile_id!==profile.id||raw.profile_revision!==profile.revision)throw fail()
  return decodeVisualReading(raw.proposal)
}

export async function interpretHostedProblem(route:HostedRecognitionRoute,text:string,signal:AbortSignal):Promise<SemanticProposal>{
  const sameHost=route.mode==='same_host',profile=sameHost?decodeSameHostReaders([route.profile],true)[0]:decodeHostedReaders([route.profile])[0]
  if(signal.aborted||(sameHost?profile.state!=='ready':profile.state!=='configured')||!profile.sources.includes('word_problem')||!validSemanticText(text)||isExplicitMath(text))throw fail()
  const requestId=crypto.randomUUID().replaceAll('-','')
  const raw=await apiRequest<unknown>(privateAssistancePath(route.roomId,sameHost?'same_host_word_problem':'hosted_word_problem'),{method:'POST',cache:'no-store',signal,timeoutMs:sameHost?65_000:25_000,
    body:JSON.stringify({schema_version:1,request_id:requestId,profile_id:profile.id,profile_revision:profile.revision,source:'word_problem',text,consent:true})})
  if(signal.aborted||!obj(raw)||!keys(raw,['schema_version','request_id','profile_id','profile_revision','proposal'])||raw.schema_version!==1||
    raw.request_id!==requestId||raw.profile_id!==profile.id||raw.profile_revision!==profile.revision)throw fail()
  return decodeSemanticProposal(text,raw.proposal)
}

/** Operator-selected V2 only; legacy exact profile uses frozen V1 request and
 * never retries with another decoder or makes another provider attempt. */
export async function interpretHostedReview(route:HostedRecognitionRoute,text:string,signal:AbortSignal):Promise<SemanticReview>{
  if(localSourceProof(text)||isExplicitMath(text))throw fail()
  const sameHost=route.mode==='same_host',profile=sameHost?decodeSameHostReaders([route.profile],true)[0]:decodeHostedReaders([route.profile])[0]
  if(profile.semantic_hint_version!==2)return interpretHostedProblem(route,text,signal)
  if(signal.aborted||(sameHost?profile.state!=='ready':profile.state!=='configured')||!profile.sources.includes('word_problem')||!validSemanticText(text))throw fail()
  const requestId=crypto.randomUUID().replaceAll('-','')
  const raw=await apiRequest<unknown>(privateAssistancePath(route.roomId,sameHost?'same_host_word_problem':'hosted_word_problem'),{method:'POST',cache:'no-store',signal,timeoutMs:sameHost?65_000:25_000,
    body:JSON.stringify({schema_version:2,request_id:requestId,profile_id:profile.id,profile_revision:profile.revision,source:'word_problem',text,consent:true})})
  if(signal.aborted||!obj(raw)||!keys(raw,['schema_version','request_id','profile_id','profile_revision','proposal','unverified_hint'])||raw.schema_version!==2||raw.request_id!==requestId||raw.profile_id!==profile.id||raw.profile_revision!==profile.revision)throw fail()
  return decodeSemanticReviewV2(text,{schema_version:2,proposal:raw.proposal,unverified_hint:raw.unverified_hint})
}

/** Only known redacted server refusal codes may choose actionable text. */
export function providerReadingExpired(error:unknown):boolean{
  return obj(error)&&obj(error.detail)&&error.detail.code==='ASSISTANCE_PROFILE_EXPIRED'
}
