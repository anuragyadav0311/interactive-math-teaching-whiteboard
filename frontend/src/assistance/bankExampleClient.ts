/** New explicit teacher-only reviewed premise scan. The original catalogue
 * and answer-free legacy formula-only routes stay wire-compatible. */
import {apiRequest} from '../services/api.ts'
import {getSessionGeneration,isSessionCurrent} from '../services/session.ts'
import {BankContractError,bankTiers,questionBankCurrentRevision,suggestBankTopics,type BankCatalogue} from './questionBankClient.ts'
import {inspectReviewedExamples,type ReviewedExample,type ExampleCandidate} from './bankExampleMatching.ts'
import {reviewedPublicBankSources} from './questionBankPublicSources.ts'
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const slug=(v:unknown):v is string=>typeof v==='string'&&v.length<=80&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)
const safeField=(x:unknown,max:number):x is string=>typeof x==='string'&&x.length>=1&&x.length<=max&&!Array.from(x,c=>c.codePointAt(0)!).some(n=>n<32||n>=127&&n<=159||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069)
const lines=(v:unknown,max:number):v is string[]=>Array.isArray(v)&&v.length>=1&&v.length<=max&&v.every(x=>safeField(x,512))
const validSource=(v:unknown)=>exact(v,['title','author','edition','locator'])&&Object.values(v).every(x=>safeField(x,180))&&reviewedPublicBankSources.some(({source})=>source.title===v.title&&source.author===v.author&&source.edition===v.edition)
const bad=()=>{throw new BankContractError('The reviewed example index changed or could not be checked completely. No exclusions were applied.')}
export type BankExampleReview={candidates:ExampleCandidate[];topics:string[];uncertainBlocks:number[]}
/** Explicit opt-in, paginated complete question-only premises. Never send
 * the teacher's text, file name, or a candidate prior to teacher selection.
 * A changed, aborted, malformed or partial scan cannot resolve candidates. */
export async function reviewBankExamples(room:string,catalogue:BankCatalogue,source:string,signal?:AbortSignal,onProgress?:(seen:number,total:number)=>void):Promise<BankExampleReview>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(room)||source.length>16000)return bad()
  const gen=getSessionGeneration(),version=catalogue.schema_version,limit=128,rows:ReviewedExample[]=[],buckets=new Map<string,number>()
  const topicIds=new Set(catalogue.topics.map(t=>t.id));let after='',complete=false
  for(let calls=0;calls<=Math.ceil(catalogue.count/limit);calls++){
    if(!isSessionCurrent(gen)||signal?.aborted)return bad()
    const query=new URLSearchParams({revision:catalogue.revision,limit:String(limit),...(after?{after}:{})})
    const value=await apiRequest<unknown>('/rooms/'+encodeURIComponent(room)+'/assistance/v1/question-bank'+(version===2?'/v2':'')+'/examples?'+query,{cache:'no-store',signal})
    if(!isSessionCurrent(gen)||signal?.aborted||!exact(value,['schema_version','revision','examples','next'])||value.schema_version!==version||value.revision!==catalogue.revision||!Array.isArray(value.examples)||value.examples.length>limit)return bad()
    for(const row of value.examples){
      if(!exact(row,['id','topic','tier','expressions','question','source'])||!slug(row.id)||row.id<=after||!slug(row.topic)||!topicIds.has(row.topic)||!bankTiers.some(t=>t===row.tier)||!lines(row.expressions,4)||!lines(row.question,12)||!validSource(row.source))return bad()
      after=row.id;const reviewed=row as unknown as ReviewedExample
      rows.push(reviewed);const k=reviewed.topic+'|'+reviewed.tier;buckets.set(k,(buckets.get(k)??0)+1)
    }
    if(rows.length>catalogue.count)return bad()
    onProgress?.(rows.length,catalogue.count)
    if(signal?.aborted||!isSessionCurrent(gen))return bad()
    if(value.next===null){complete=true;break}
    if(!slug(value.next)||value.examples.length!==limit||value.next!==after||rows.length>=catalogue.count)return bad()
  }
  if(!complete||rows.length!==catalogue.count||catalogue.topics.some(t=>bankTiers.some(tier=>(buckets.get(t.id+'|'+tier)??0)!==t.counts[tier])))return bad()
  const fresh=await questionBankCurrentRevision(room,version===2,signal)
  if(!isSessionCurrent(gen)||signal?.aborted||fresh!==catalogue.revision)return bad()
  const {candidates,uncertainBlocks}=inspectReviewedExamples(rows,source)
  return {candidates,uncertainBlocks,topics:suggestBankTopics(catalogue,source,new Set(candidates.map(row=>row.topic)))}
}
