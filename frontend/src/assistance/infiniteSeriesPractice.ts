/** Bounded exact real geometric and p-series receipts. */
import type {Tier} from './practiceClient.ts'
export type SeriesInput={kind:'positive_geometric'|'signed_geometric';first:string;ratio:string}|{kind:'p_series';power:string}
type Reason='geometric_converges'|'constant_nonzero_terms'|'alternating_unit_ratio'|'growing_terms'|'alternating_growing_terms'|'p_above_one'|'harmonic'|'terms_do_not_decay'|'p_below_one'
export type SeriesProof={schema_version:1;kind:'infinite_series_checked';engine_version:'inkplot-infinite-series-v1';task:SeriesInput;converges:boolean;reason:Reason;sum:string|null}
export type SeriesDraft={kind:SeriesInput['kind'];first:string;parameter:string}
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid private infinite-series proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const abs=(x:bigint)=>x<0n?-x:x
function q(n:bigint,d=1n):Q{
  if(!d)return fail()
  if(d<0n){n=-n;d=-d}
  let a=abs(n),b=d
  while(b){const r=a%b;a=b;b=r}
  return [n/a,d/a]
}
const text=([n,d]:Q)=>d===1n?String(n):n+'/'+d
function input(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [rn,rd='1']=v.split('/'),n=BigInt(rn),d=BigInt(rd)
  if(abs(n)>4096n||d>256n)return fail()
  const x=q(n,d);return canonical&&text(x)!==v?fail():x
}
function parse(v:unknown,canonical:boolean):SeriesInput{
  if(!obj(v))return fail()
  if(v.kind==='p_series'&&exact(v,['kind','power'])){
    const p=input(v.power,canonical)
    if(abs(p[0])>12n*p[1])return fail()
    return {kind:v.kind,power:text(p)}
  }
  if((v.kind==='positive_geometric'||v.kind==='signed_geometric')&&exact(v,['kind','first','ratio'])){
    const f=input(v.first,canonical),r=input(v.ratio,canonical)
    if(!f[0]||abs(f[0])>64n*f[1]||abs(r[0])>8n*r[1]||
       v.kind==='positive_geometric'&&(f[0]<=0n||f[1]!==1n||r[0]<0n||r[0]>=r[1]))return fail()
    return {kind:v.kind,first:text(f),ratio:text(r)}
  }
  return fail()
}
export const decodeSeriesInput=(v:unknown)=>parse(v,true)
export const seriesTierSuitable=(t:SeriesInput,tier:Tier)=>decodeSeriesInput(t).kind===({Easy:'positive_geometric',Standard:'signed_geometric',Challenge:'p_series'})[tier]
export function decodeSeriesProof(raw:unknown,expected:SeriesInput):SeriesProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','converges','reason','sum'])||raw.schema_version!==1||raw.kind!=='infinite_series_checked'||raw.engine_version!=='inkplot-infinite-series-v1')return fail()
  const task=decodeSeriesInput(raw.task)
  if(JSON.stringify(task)!==JSON.stringify(decodeSeriesInput(expected)))return fail()
  const [n,d]=input(task.kind==='p_series'?task.power:task.ratio,true)
  let reason:Reason,value:string|null=null
  if(task.kind==='p_series'){
    reason=n>d?'p_above_one':n===d?'harmonic':n<=0n?'terms_do_not_decay':'p_below_one'
  }else if(abs(n)<d){
    reason='geometric_converges'
    const [f,g]=input(task.first,true)
    value=text(q(f*d,g*(d-n)))
  }else{
    reason=n===d?'constant_nonzero_terms':n===-d?'alternating_unit_ratio':n>d?'growing_terms':'alternating_growing_terms'
  }
  if(raw.reason!==reason||raw.converges!==(reason==='p_above_one'||reason==='geometric_converges')||raw.sum!==value)return fail()
  return raw as unknown as SeriesProof
}
export function draftFromSeries(raw:SeriesInput):SeriesDraft{
  const t=decodeSeriesInput(raw)
  return t.kind==='p_series'?{kind:t.kind,first:'',parameter:t.power}:{kind:t.kind,first:t.first,parameter:t.ratio}
}
export const defaultSeriesDraft=(tier:Tier):SeriesDraft=>draftFromSeries(
  tier==='Easy'?{kind:'positive_geometric',first:'3',ratio:'1/2'}:
    tier==='Standard'?{kind:'signed_geometric',first:'3',ratio:'-1'}:{kind:'p_series',power:'3/2'})
export function normalizeSeriesDraft(d:SeriesDraft):SeriesInput|null{
  try{
    const parameter=d.parameter.trim()
    return parse(d.kind==='p_series'?{kind:d.kind,power:parameter}:{kind:d.kind,ratio:parameter,first:d.first.trim()},false)
  }catch{return null}
}
export function seriesQuestionLines(raw:SeriesInput):string[]{
  const t=decodeSeriesInput(raw)
  return t.kind==='p_series'?['Consider the infinite series 1/n^('+t.power+') for n = 1, 2, 3, ... .','Decide whether it converges. Justify the classification; no sum is requested.']:
    ['An infinite geometric series starts with '+t.first+' and has common ratio '+t.ratio+'.','Decide whether it converges. If it does, give the exact sum.']
}
const explanation:Record<Reason,string>={
  geometric_converges:'The ratio has absolute value below 1. The geometric partial sums tend to first term divided by (1 - ratio).',
  constant_nonzero_terms:'The ratio is 1, so each term equals the same nonzero first term.',
  alternating_unit_ratio:'The ratio is -1. The terms do not tend to zero and the partial sums alternate between two values.',
  growing_terms:'The ratio is greater than 1, so the magnitude of the terms grows instead of tending to zero.',
  alternating_growing_terms:'The ratio is less than -1, so the terms alternate and grow in magnitude.',
  p_above_one:'The exponent is greater than 1, so the improper integral of x^(-p) converges.',
  harmonic:'The exponent is 1. The harmonic series diverges; its comparison integral grows logarithmically.',
  terms_do_not_decay:'The exponent is nonpositive, so the terms do not approach zero.',
  p_below_one:'The positive exponent is below 1. The improper integral grows without bound.',
}
export function seriesProofLines(raw:SeriesProof,steps:boolean,expected:SeriesInput=raw.task):string[]{
  const p=decodeSeriesProof(raw,expected),lines=[p.converges?'Convergent.':'Divergent.']
  if(p.sum!==null)lines.push('Exact sum: '+p.sum+'.')
  if(steps)lines.push(explanation[p.reason])
  return lines
}
