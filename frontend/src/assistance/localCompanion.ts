/** Device-local recognition only. No URL input, browser persistence, room JWT,
 * provider secret or source metadata crosses this fixed loopback boundary. */
import { decodeVisualReading,type VisualReadingProposal } from './visualReading.ts'
import {decodeSemanticProposal,decodeSemanticReviewV2,validSemanticText,type SemanticProposal,type SemanticReview} from './semanticProblem.ts'
import {isExplicitMath,localSourceProof} from './semanticMeaning.ts'

const BASE='http://127.0.0.1:17643'
const MAX_RESPONSE=128*1024,MAX_PNG=1024*1024
const tokenPattern=/^[A-Za-z0-9_-]{43}$/
const namePattern=/^(?:[a-z0-9_-]+\/)?[a-z0-9_.-]+:[a-z0-9_.-]+$/i
const digestPattern=/^[a-f0-9]{64}$/
export interface LocalModel{name:string;digest:string;size_bytes:number;vision:boolean;eligible:boolean;engine:'ollama'|'macos_text';semantic?:boolean;semantic_hint_version?:2}
const object=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
const keys=(v:Record<string,unknown>,wanted:string[])=>Object.keys(v).length===wanted.length&&wanted.every(k=>Object.hasOwn(v,k))
const localName=(v:unknown):v is string=>typeof v==='string'&&v.length<=120&&namePattern.test(v)&&!/:cloud|-cloud|\.\./i.test(v)&&v.split(/[/:]/).every(p=>p!=='.')
const digest=(v:unknown):v is string=>typeof v==='string'&&digestPattern.test(v)
class LocalCompanionError extends Error{}
const error=(code?:unknown)=>new LocalCompanionError(code==='insufficient_memory'?'Not enough available memory for this local model. Choose a smaller reader or continue manually.':
  code==='model_changed'?'The selected local model changed or became ineligible. Refresh installed models and review the crop again.':
  code==='cancelled'?'Local reading timed out or was cancelled. Try again or continue manually.':
  code==='runtime_unavailable'?'The private local runtime could not start. Check the companion Terminal or choose another reader.':
  'Local companion unavailable or request refused. Check the local Terminal and browser permission, or continue manually.')

const abort=()=>new DOMException('Local reading cancelled','AbortError')
export function decodeLocalModels(raw:unknown):LocalModel[]{
  if(!object(raw)||!keys(raw,['schema_version','models'])||raw.schema_version!==1||!Array.isArray(raw.models)||raw.models.length>32)throw error()
  const seen=new Set<string>()
  return raw.models.map(m=>{
    if(!object(m)||!keys(m,['name','digest','size_bytes','vision','eligible','engine',...(Object.hasOwn(m,'semantic')?['semantic']:[]),...(Object.hasOwn(m,'semantic_hint_version')?['semantic_hint_version']:[])])||!localName(m.name)||!digest(m.digest)||
      typeof m.size_bytes!=='number'||!Number.isSafeInteger(m.size_bytes)||m.size_bytes<=0||m.size_bytes>1e12||
      typeof m.vision!=='boolean'||typeof m.eligible!=='boolean'||m.eligible&&!m.vision&&m.semantic!==true||Object.hasOwn(m,'semantic')&&(typeof m.semantic!=='boolean'||m.semantic===true&&(!m.eligible||m.engine!=='ollama'))||
      Object.hasOwn(m,'semantic_hint_version')&&(m.semantic_hint_version!==2||m.semantic!==true||m.engine!=='ollama'||!m.eligible)||(m.engine!=='ollama'&&m.engine!=='macos_text')|| (m.engine==='macos_text')!==(m.name==='apple-vision:literal-text')||seen.has(m.name))throw error()
    seen.add(m.name)
    return {name:m.name,digest:m.digest,size_bytes:m.size_bytes,vision:m.vision,eligible:m.eligible,engine:m.engine,...(Object.hasOwn(m,'semantic')?{semantic:m.semantic as boolean}:{}),...(m.semantic_hint_version===2?{semantic_hint_version:2 as const}:{})}
  })
}
async function request(path:'/v1/pair'|'/v1/models'|'/v1/recognize'|'/v1/interpret'|'/v1/cancel'|'/v1/revoke',authorization:string,body?:unknown,signal?:AbortSignal,timeout=15_000):Promise<unknown>{
  if(signal?.aborted)throw abort()
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout),stop=()=>controller.abort()
  signal?.addEventListener('abort',stop,{once:true})
  try{
    const response=await fetch(BASE+path,{method:body===undefined?'GET':'POST',headers:{Authorization:authorization,...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal})
    if(!response.body||!response.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))throw error()
    const reader=response.body.getReader(),chunks:Uint8Array[]=[]
    let total=0
    try{
      while(true){
        const part=await reader.read()
        if(part.done)break
        total+=part.value.byteLength
        if(total>MAX_RESPONSE)throw error()
        chunks.push(part.value)
      }
      const bytes=new Uint8Array(total);let offset=0
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
      try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;if(!response.ok)throw error(object(value)&&keys(value,['error'])?value.error:undefined);return value}
      finally{bytes.fill(0)}
    }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();for(const chunk of chunks)chunk.fill(0)}
  }catch(cause){if(signal?.aborted)throw abort();if(cause instanceof LocalCompanionError)throw cause;throw error()}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',stop)}
}
export class LocalCompanionSession{
  #token:string
  #expires:number
  #current:()=>boolean
  #active:AbortController|null=null
  private constructor(token:string,expires:number,current:()=>boolean){
    this.#token=token;this.#expires=expires;this.#current=current
  }
  static async pair(code:string,current:()=>boolean,signal?:AbortSignal){
    if(!tokenPattern.test(code)||!current())throw error()
    const raw=await request('/v1/pair','Pairing '+code,{},signal)
    if(!object(raw)||!keys(raw,['schema_version','token','expires_in'])||raw.schema_version!==1||
      typeof raw.token!=='string'||!tokenPattern.test(raw.token)||typeof raw.expires_in!=='number'||!Number.isInteger(raw.expires_in)||raw.expires_in<1||raw.expires_in>900)throw error()
    const session=new LocalCompanionSession(raw.token,Date.now()+raw.expires_in*1000,current)
    if(signal?.aborted||!current()){void session.disconnect();throw abort()}
    return session
  }
  get available(){return !!this.#token&&Date.now()<this.#expires&&this.#current()}
  get expiresAt(){return this.#expires}
  async models(signal?:AbortSignal){
    if(!this.available)throw error()
    const result=decodeLocalModels(await request('/v1/models','Bearer '+this.#token,undefined,signal,30_000))
    if(!this.available||signal?.aborted)throw abort()
    return result
  }
  async recognize(model:LocalModel,source:'image'|'ink',blob:Blob,signal:AbortSignal):Promise<VisualReadingProposal>{
    if(!this.available||signal.aborted||this.#active||!model.eligible||!model.vision||!localName(model.name)||!digest(model.digest)||(model.engine==='macos_text')!==(model.name==='apple-vision:literal-text')||blob.type!=='image/png'||blob.size>MAX_PNG||blob.size<45)throw error()
    const controller=new AbortController();this.#active=controller
    const stop=()=>controller.abort()
    signal.addEventListener('abort',stop,{once:true})
    const id=crypto.randomUUID().replaceAll('-',''),auth='Bearer '+this.#token
    let sent=false
    try{
      const bytes=new Uint8Array(await blob.arrayBuffer())
      let encoded:string
      try{let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));encoded=btoa(binary)}
      finally{bytes.fill(0)}
      if(!this.available||controller.signal.aborted)throw abort()
      sent=true
      const result=await request('/v1/recognize',auth,{schema_version:1,request_id:id,model:model.name,digest:model.digest,source,image_base64:encoded,consent:true},controller.signal,75_000)
      if(!this.available||controller.signal.aborted||!object(result)||!keys(result,['schema_version','request_id','model','digest','proposal'])||
        result.schema_version!==1||result.request_id!==id||result.model!==model.name||result.digest!==model.digest)throw error()
      return decodeVisualReading(result.proposal)
    }catch(e){
      if(sent)void request('/v1/cancel',auth,{request_id:id},undefined,3000).catch(()=>undefined)
      throw e
    }finally{if(this.#active===controller)this.#active=null;signal.removeEventListener('abort',stop)}
  }
  async interpret(model:LocalModel,text:string,signal:AbortSignal):Promise<SemanticProposal>{
    if(!this.available||signal.aborted||this.#active||!model.eligible||model.semantic!==true||model.engine!=='ollama'||!localName(model.name)||!digest(model.digest)||!validSemanticText(text)||isExplicitMath(text))throw error()
    const controller=new AbortController();this.#active=controller
    const stop=()=>controller.abort();signal.addEventListener('abort',stop,{once:true})
    const id=crypto.randomUUID().replaceAll('-',''),auth='Bearer '+this.#token
    try{
      const raw=await request('/v1/interpret',auth,{schema_version:1,request_id:id,model:model.name,digest:model.digest,source:'word_problem',text,consent:true},controller.signal,75_000)
      if(!this.available||controller.signal.aborted||!object(raw)||!keys(raw,['schema_version','request_id','model','digest','proposal'])||
        raw.schema_version!==1||raw.request_id!==id||raw.model!==model.name||raw.digest!==model.digest)throw error()
      return decodeSemanticProposal(text,raw.proposal)
    }catch(e){void request('/v1/cancel',auth,{request_id:id},undefined,3000).catch(()=>undefined);throw e}
    finally{if(this.#active===controller)this.#active=null;signal.removeEventListener('abort',stop)}
  }
  async interpretReview(model:LocalModel,text:string,signal:AbortSignal):Promise<SemanticReview>{
    if(localSourceProof(text)||isExplicitMath(text))throw error()
    if(model.semantic_hint_version!==2)return this.interpret(model,text,signal)
    if(!this.available||signal.aborted||this.#active||!model.eligible||model.semantic!==true||model.engine!=='ollama'||!localName(model.name)||!digest(model.digest)||!validSemanticText(text))throw error()
    const controller=new AbortController();this.#active=controller
    const stop=()=>controller.abort();signal.addEventListener('abort',stop,{once:true})
    const id=crypto.randomUUID().replaceAll('-',''),auth='Bearer '+this.#token
    try{
      const raw=await request('/v1/interpret',auth,{schema_version:2,request_id:id,model:model.name,digest:model.digest,source:'word_problem',text,consent:true},controller.signal,75_000)
      if(!this.available||controller.signal.aborted||!object(raw)||!keys(raw,['schema_version','request_id','model','digest','proposal','unverified_hint'])||raw.schema_version!==2||raw.request_id!==id||raw.model!==model.name||raw.digest!==model.digest)throw error()
      return decodeSemanticReviewV2(text,{schema_version:2,proposal:raw.proposal,unverified_hint:raw.unverified_hint})
    }catch(e){void request('/v1/cancel',auth,{request_id:id},undefined,3000).catch(()=>undefined);throw e}
    finally{if(this.#active===controller)this.#active=null;signal.removeEventListener('abort',stop)}
  }
  async disconnect(){
    const auth='Bearer '+this.#token,hadToken=!!this.#token
    this.#token='';this.#expires=0;this.#active?.abort();this.#active=null
    if(hadToken)await request('/v1/revoke',auth,{},undefined,3000).catch(()=>undefined)
  }
}
export interface LocalRecognitionRoute{session:LocalCompanionSession;model:LocalModel}
