/** Structured descriptive-only rational datasets. Browser receipt verifier
 * independently checks exact raw moments, ranks and extrema; no floating point. */
import type {Tier} from './practiceClient.ts'
export type StatsKind='center_range'|'population_variance'|'sample_variance'
export type StatsInput={kind:StatsKind;values:string[]}
export type StatsProof={schema_version:1;kind:'descriptive_statistics_checked';engine_version:'inkplot-descriptive-statistics-v1';task:StatsInput;count:number;mean:string;median:string;middle:string[];minimum:string;maximum:string;range:string;variance:string|null;variance_divisor:number|null}
export type StatsDraft={kind:StatsKind;values:string}
type Q=readonly [bigint,bigint]
const zero:Q=[0n,1n],abs=(n:bigint)=>n<0n?-n:n
const fail=():never=>{throw Error('Invalid private descriptive statistics proof.')}
function reduce(a:bigint,b:bigint):Q{
  if(b<=0n)return fail()
  let x=abs(a),y=b;while(y){const r=x%y;x=y;y=r}
  const n=a/x,d=b/x
  if(abs(n).toString(2).length>256||d.toString(2).length>256)return fail()
  return [n,d]
}
const text=(v:Q)=>v[1]===1n?String(v[0]):v[0]+'/'+v[1]
const add=(a:Q,b:Q)=>reduce(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const sub=(a:Q,b:Q)=>add(a,[-b[0],b[1]])
const mul=(a:Q,b:Q)=>reduce(a[0]*b[0],a[1]*b[1])
const divide=(a:Q,n:number)=>reduce(a[0],a[1]*BigInt(n))
const eq=(a:Q,b:Q)=>a[0]===b[0]&&a[1]===b[1]
const compare=(a:Q,b:Q)=>{const d=a[0]*b[1]-b[0]*a[1];return d<0n?-1:d>0n?1:0}
const sum=(values:readonly Q[])=>values.reduce(add,zero)
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
function q(value:unknown,proof=false):Q{
  const re=proof?/^(?:0|-?[1-9][0-9]{0,77})(?:\/[1-9][0-9]{0,77})?$/:/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/
  if(typeof value!=='string'||value.length>160||re.exec(value)?.[0]!==value)return fail()
  const [a,b='1']=value.split('/').map(String),n=BigInt(a),d=BigInt(b),v=reduce(n,d)
  if(proof?text(v)!==value:abs(n)>4096n||d>256n)return fail()
  return v
}
function parse(raw:unknown,canonical:boolean){
  if(!obj(raw)||!exact(raw,['kind','values'])||typeof raw.kind!=='string'||!['center_range','population_variance','sample_variance'].includes(raw.kind)||
    !Array.isArray(raw.values)||raw.values.length<(raw.kind==='sample_variance'?2:1)||raw.values.length>12)return fail()
  const values=raw.values.map(v=>q(v)),normalized={kind:raw.kind as StatsKind,values:values.map(text)}
  if(canonical&&raw.values.some((v,i)=>v!==normalized.values[i]))return fail()
  return {values,normalized}
}
export const decodeStatsInput=(raw:unknown):StatsInput=>parse(raw,true).normalized
export const normalizeStatsInput=(raw:unknown):StatsInput|null=>{try{return parse(raw,false).normalized}catch{return null}}
export function statsTierSuitable(raw:StatsInput,tier:Tier){
  const {normalized,values}=parse(raw,true)
  return tier==='Easy'?normalized.kind==='center_range'&&values.every(v=>v[1]===1n):tier==='Standard'?normalized.kind==='population_variance':normalized.kind==='sample_variance'
}
export function draftFromStats(raw:StatsInput):StatsDraft{const v=decodeStatsInput(raw);return {kind:v.kind,values:v.values.join(', ')}}
export const defaultStatsDraft=(tier:Tier):StatsDraft=>draftFromStats({kind:tier==='Easy'?'center_range':tier==='Standard'?'population_variance':'sample_variance',values:tier==='Easy'?['8','-3','4','8','6']:['1/2','-3/2','0','2','3/4']})
export const normalizeStatsDraft=(draft:StatsDraft):StatsInput|null=>draft.values.length<=240?normalizeStatsInput({kind:draft.kind,values:draft.values.split(',').map(v=>v.trim())}):null
export function decodeStatsProof(raw:unknown,expected:StatsInput):StatsProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','count','mean','median','middle','minimum','maximum','range','variance','variance_divisor'])||raw.schema_version!==1||raw.kind!=='descriptive_statistics_checked'||raw.engine_version!=='inkplot-descriptive-statistics-v1')return fail()
  const {values,normalized}=parse(expected,true),actual=parse(raw.task,true)
  if(JSON.stringify(actual.normalized)!==JSON.stringify(normalized)||raw.count!==values.length)return fail()
  const n=values.length,ordered=[...values].sort(compare),mean=divide(sum(values),n),middle=n%2?[ordered[Math.floor(n/2)]]:[ordered[n/2-1],ordered[n/2]]
  if(!eq(q(raw.mean,true),mean)||!Array.isArray(raw.middle)||raw.middle.length!==middle.length||raw.middle.some((v,i)=>!eq(q(v,true),middle[i]))||
    !eq(q(raw.median,true),divide(sum(middle),middle.length))||!eq(q(raw.minimum,true),ordered[0])||!eq(q(raw.maximum,true),ordered[n-1])||
    !eq(q(raw.range,true),sub(ordered[n-1],ordered[0])))return fail()
  if(normalized.kind==='center_range'){if(raw.variance!==null||raw.variance_divisor!==null)return fail()}
  else{
    const divisor=normalized.kind==='population_variance'?n:n-1
    // Raw moments constitute another independent check, not the server's
    // centered sum or pairwise identity. Exact rational arithmetic only.
    const rawMoment=sub(sum(values.map(v=>mul(v,v))),mul(sum(values),mean))
    if(raw.variance_divisor!==divisor||!eq(q(raw.variance,true),divide(rawMoment,divisor))||compare(rawMoment,zero)<0)return fail()
  }
  if(new TextEncoder().encode(JSON.stringify(raw)).length>4096)return fail()
  return raw as unknown as StatsProof
}
export function statsQuestionLines(raw:StatsInput):string[]{
  const v=decodeStatsInput(raw),lines=['Data: '+v.values.join(', '),'Find the arithmetic mean, median and range.']
  if(v.kind==='population_variance')lines.push('Also find the exact population variance (divisor n).')
  if(v.kind==='sample_variance')lines.push('Also find the exact sample variance (divisor n - 1).')
  return lines
}
export function statsProofLines(proof:StatsProof,includeSteps:boolean,expected:StatsInput=proof.task):string[]{
  const p=decodeStatsProof(proof,expected),{values}=parse(p.task,true),ordered=[...values].sort(compare)
  const lines=['Mean = '+p.mean,'Median = '+p.median,'Range = '+p.range]
  if(p.variance!==null)lines.push((p.task.kind==='population_variance'?'Population variance':'Sample variance')+' = '+p.variance)
  if(includeSteps){
    lines.push(`n = ${p.count}; sum = ${text(sum(values))}; mean = sum / n.`,'Ordered data: '+ordered.map(text).join(', ')+'.',
      'Middle '+(p.middle.length===1?'value: ':'two values: ')+p.middle.join(', ')+'.',`Range = ${p.maximum} - (${p.minimum}) = ${p.range}.`)
    if(p.variance!==null&&p.variance_divisor!==null){
      const deviations=values.map(v=>sub(v,q(p.mean,true))),squares=sum(deviations.map(v=>mul(v,v)))
      lines.push('Sum of squared deviations = '+text(squares)+'.',`Divisor ${p.task.kind==='population_variance'?'n':'n - 1'} = ${p.variance_divisor}; variance = ${text(squares)} / ${p.variance_divisor} = ${p.variance}.`,
        'Independent pairwise squared differences and exact raw moments agree. No sampling or inferential claim.')
    }
  }
  return lines
}
