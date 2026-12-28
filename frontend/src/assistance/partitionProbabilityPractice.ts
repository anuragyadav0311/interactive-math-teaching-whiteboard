/** Private partition probabilities, independently checked with exact rational weights. */
import type {Tier} from './practiceClient.ts'
const kinds=['joint','total','posterior'] as const
type Kind=typeof kinds[number]
export type PartitionInput={kind:Kind;priors:string[];rates:string[];target:number|null}
export type PartitionProof={schema_version:1;kind:'partition_probability_checked';engine_version:'inkplot-partition-probability-v1';task:PartitionInput;marked:string;selected:string|null;answer:string}
export const partitionBoxes=['A','B','C'] as const
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid reviewed conditional probability.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const abs=(v:bigint)=>v<0n?-v:v
function q(n:bigint,d=1n):Q{
  if(!d)return fail()
  if(d<0n){n=-n;d=-d}
  let a=abs(n),b=d
  while(b){const rem=a%b;a=b;b=rem}
  return [n/a,d/a]
}
const string=(v:Q)=>v[1]===1n?String(v[0]):v[0]+'/'+v[1]
const add=(a:Q,b:Q)=>q(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
function input(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [a,b='1']=v.split('/'),n=BigInt(a),d=BigInt(b)
  if(abs(n)>4096n||d>256n)return fail()
  const normalized=q(n,d)
  return canonical&&string(normalized)!==v?fail():normalized
}


function parse(v:unknown,canon:boolean):PartitionInput {
  if(!obj(v)||!exact(v,['kind','priors','rates','target'])||v.kind!=='joint'&&v.kind!=='total'&&v.kind!=='posterior')return fail()
  const n=v.kind==='posterior'?3:2
  if(!Array.isArray(v.priors)||v.priors.length!==n||!Array.isArray(v.rates)||v.rates.length!==n)return fail()
  const priors=v.priors.map(x=>input(x,canon)),rates=v.rates.map(x=>input(x,canon))
  const target=v.target
  const priorTotal=priors.reduce(add,q(0n))
  if(priors.some(x=>x[0]<=0n||x[0]>=x[1])||priorTotal[0]!==1n||priorTotal[1]!==1n||rates.some(x=>x[0]<0n||x[0]>x[1]))return fail()
  if(v.kind==='total'){
    if(target!==null)return fail()
    return {kind:v.kind,priors:priors.map(string),rates:rates.map(string),target:null}
  }
  if(typeof target!=='number'||!Number.isInteger(target)||target<0||target>=n||v.kind==='posterior'&&!rates.some(x=>x[0]!==0n))return fail()
  return {kind:v.kind,priors:priors.map(string),rates:rates.map(string),target}
}
export const decodePartitionInput=(x:unknown)=>parse(x,true)
export const partitionTierSuitable=(x:PartitionInput,tier:Tier)=>decodePartitionInput(x).kind===kinds[['Easy','Standard','Challenge'].indexOf(tier)]
export const defaultPartitionDraft=(tier:Tier):PartitionInput=>tier==='Easy'?{kind:'joint',priors:['1/3','2/3'],rates:['3/4','1/2'],target:0}:
  tier==='Standard'?{kind:'total',priors:['1/3','2/3'],rates:['3/4','1/2'],target:null}:
    {kind:'posterior',priors:['1/6','1/3','1/2'],rates:['1/2','1/4','3/4'],target:2}
export function normalizePartitionDraft(x:PartitionInput):PartitionInput|null{
  try{return parse({kind:x.kind,priors:x.priors.map(v=>v.trim()),rates:x.rates.map(v=>v.trim()),target:x.target},false)}catch{return null}
}
export function decodePartitionProof(v:unknown,expected:PartitionInput):PartitionProof{
  if(!obj(v)||!exact(v,['schema_version','kind','engine_version','task','marked','selected','answer'])||v.schema_version!==1||v.kind!=='partition_probability_checked'||v.engine_version!=='inkplot-partition-probability-v1')return fail()
  const x=decodePartitionInput(v.task)
  if(JSON.stringify(x)!==JSON.stringify(decodePartitionInput(expected)))return fail()
  const weights=x.priors.map((p,i)=>{
    const prior=input(p,true),rate=input(x.rates[i],true)
    return q(prior[0]*rate[0],prior[1]*rate[1])
  })
  const marked=weights.reduce(add,q(0n)),selected=x.target===null?null:weights[x.target]
  const answer=x.kind==='total'?marked:selected===null?fail():
      x.kind==='joint'?selected:q(selected[0]*marked[1],selected[1]*marked[0])
  if(v.marked!==string(marked)||v.selected!==(selected===null?null:string(selected))||v.answer!==string(answer))return fail()
  return {schema_version:1,kind:'partition_probability_checked',engine_version:'inkplot-partition-probability-v1',task:x,marked:string(marked),selected:selected===null?null:string(selected),answer:string(answer)}
}
export function partitionQuestionLines(raw:PartitionInput):string[]{
  const t=decodePartitionInput(raw),box=t.target===null?'':partitionBoxes[t.target]
  return ['Choose one box using the given probabilities, then draw one token from that box.',
    ...t.priors.map((p,i)=>'Box '+partitionBoxes[i]+': probability of choosing '+p+'; probability of a marked token from this box '+t.rates[i]+'.'),
    t.kind==='joint'?'Find P(box '+box+' and marked).':t.kind==='total'?'Find the total probability of a marked token.':'Given a marked token, find P(box '+box+' | marked).']
}
export function partitionProofLines(raw:PartitionProof,steps:boolean,expected:PartitionInput=raw.task):string[]{
  const {task:t,answer,marked,selected}=decodePartitionProof(raw,expected)
  const box=t.target===null?'':partitionBoxes[t.target]
  const result=t.kind==='joint'?'Joint probability: ':t.kind==='total'?'Total probability of marked: ':'Posterior probability of box '+box+': '
  return [result+answer+'.',...steps?(t.kind==='posterior'?['The selected joint probability is '+selected+' and the total probability of marked is '+marked+'.','Divide the selected joint probability by that nonzero total.']:
    t.kind==='joint'?['Multiply the chance of selecting this box by the marked-token chance inside it.']:['Multiply within each box and add the disjoint marked outcomes.']):[]]
}
