/** Exact bounded finite sequences. Independently verify every receipt by
 * BigInt rational recurrence; never evaluate arbitrary teacher expressions. */
import type {Tier} from './practiceClient.ts'
export type SequenceKind='arithmetic'|'geometric'
export type SequenceInput={kind:SequenceKind;first:string;step:string;n:number}
export type SequenceProof={schema_version:1;kind:'finite_sequence_checked';engine_version:'inkplot-finite-sequences-v1';task:SequenceInput;nth:string;sum:string}
export type SequenceDraft={kind:SequenceKind;first:string;step:string;n:string}
type Q=readonly [bigint,bigint]
const abs=(n:bigint)=>n<0n?-n:n
const zero:Q=[0n,1n]
const fail=():never=>{throw Error('Invalid private finite sequence proof.')}
function reduce(a:bigint,b:bigint):Q{
  if(b<=0n)return fail()
  let x=abs(a),y=b;while(y){const r=x%y;x=y;y=r}
  const n=a/x,d=b/x
  if(abs(n).toString(2).length>256||d.toString(2).length>256)return fail()
  return [n,d]
}
const text=(v:Q)=>v[1]===1n?String(v[0]):v[0]+'/'+v[1]
const add=(a:Q,b:Q)=>reduce(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const mul=(a:Q,b:Q)=>reduce(a[0]*b[0],a[1]*b[1])
const eq=(a:Q,b:Q)=>a[0]===b[0]&&a[1]===b[1]
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
function q(value:unknown,proof=false):Q{
  const re=proof?/^(?:0|-?[1-9][0-9]{0,77})(?:\/[1-9][0-9]{0,77})?$/:/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/
  if(typeof value!=='string'||value.length>160||re.exec(value)?.[0]!==value)return fail()
  const [a,b='1']=value.split('/'),n=BigInt(a),d=BigInt(b),v=reduce(n,d)
  if(proof?text(v)!==value:abs(n)>4096n||d>256n)return fail()
  return v
}
function parse(raw:unknown,canonical:boolean){
  if(!obj(raw)||!exact(raw,['kind','first','step','n'])||raw.kind!=='arithmetic'&&raw.kind!=='geometric'||typeof raw.n!=='number'||!Number.isSafeInteger(raw.n)||raw.n<1||raw.n>24)return fail()
  const first=q(raw.first),step=q(raw.step)
  if(raw.kind==='geometric'&&(abs(step[0])>32n||step[1]>16n))return fail()
  const normalized={kind:raw.kind as SequenceKind,first:text(first),step:text(step),n:raw.n}
  if(canonical&&(raw.first!==normalized.first||raw.step!==normalized.step))return fail()
  return {first,step,normalized}
}
export const decodeSequenceInput=(v:unknown):SequenceInput=>parse(v,true).normalized
export const normalizeSequenceInput=(v:unknown):SequenceInput|null=>{try{return parse(v,false).normalized}catch{return null}}
export function sequenceTierSuitable(raw:SequenceInput,tier:Tier){
  const {normalized,first,step}=parse(raw,true)
  return tier==='Easy'?normalized.kind==='arithmetic'&&first[1]===1n&&step[1]===1n:tier==='Standard'?normalized.kind==='geometric'&&first[1]===1n&&step[1]===1n&&step[0]>=0n&&step[0]<=4n:true
}
export function draftFromSequence(raw:SequenceInput):SequenceDraft{const v=decodeSequenceInput(raw);return {...v,n:String(v.n)}}
export const defaultSequenceDraft=(tier:Tier):SequenceDraft=>draftFromSequence(tier==='Easy'?{kind:'arithmetic',first:'8',step:'-3',n:5}:tier==='Standard'?{kind:'geometric',first:'3',step:'2',n:4}:{kind:'geometric',first:'3/2',step:'-1/2',n:4})
export const normalizeSequenceDraft=(draft:SequenceDraft):SequenceInput|null=>/^(?:[1-9]|1[0-9]|2[0-4])$/.test(draft.n)?normalizeSequenceInput({kind:draft.kind,first:draft.first.trim(),step:draft.step.trim(),n:Number(draft.n)}):null
function recurrence(task:SequenceInput){
  const {first,step,normalized}=parse(task,true),terms:Q[]=[]
  let current=first,total=zero
  for(let i=0;i<normalized.n;i++){
    terms.push(current);total=add(total,current)
    if(i+1<normalized.n)current=normalized.kind==='arithmetic'?add(current,step):mul(current,step)
  }
  return {terms,total}
}
export function decodeSequenceProof(raw:unknown,expected:SequenceInput):SequenceProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','nth','sum'])||raw.schema_version!==1||raw.kind!=='finite_sequence_checked'||raw.engine_version!=='inkplot-finite-sequences-v1')return fail()
  const task=decodeSequenceInput(expected),actual=decodeSequenceInput(raw.task)
  if(JSON.stringify(task)!==JSON.stringify(actual))return fail()
  const {terms,total}=recurrence(task)
  if(!eq(q(raw.nth,true),terms[terms.length-1])||!eq(q(raw.sum,true),total)||new TextEncoder().encode(JSON.stringify(raw)).length>2048)return fail()
  return raw as unknown as SequenceProof
}
export function sequenceQuestionLines(raw:SequenceInput):string[]{
  const v=decodeSequenceInput(raw)
  return [`${v.kind==='arithmetic'?'Arithmetic':'Geometric'} sequence: first term a = ${v.first}; ${v.kind==='arithmetic'?'common difference d':'common multiplier q'} = ${v.step}.`,`Find term ${v.n} and the finite sum of its first ${v.n} term${v.n===1?'':'s'}.`]
}
export function sequenceProofLines(proof:SequenceProof,includeSteps:boolean,expected:SequenceInput=proof.task):string[]{
  const p=decodeSequenceProof(proof,expected),v=p.task,lines=[`Term ${v.n} = ${p.nth}`,`Partial sum of ${v.n} term${v.n===1?'':'s'} = ${p.sum}`]
  if(!includeSteps)return lines
  if(v.kind==='arithmetic')lines.push(`t_n = a + (n - 1)d = ${v.first} + (${v.n} - 1)(${v.step}) = ${p.nth}.`,`S_n = n(a + t_n)/2 = ${p.sum}.`)
  else{
    lines.push(v.n===1?'The first term is a; no power or 0^0 is needed.':`t_n = a * q^(n - 1) = ${p.nth}.`)
    lines.push(v.step==='1'?`q = 1: every term equals a; S_n = n*a = ${p.sum}.`:`q ≠ 1: S_n = a(1 - q^n)/(1 - q) = ${p.sum}.`)
  }
  lines.push('Independent exact recurrence and finite accumulation agree.')
  return lines
}
