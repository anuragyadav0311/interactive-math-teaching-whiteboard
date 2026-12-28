/** Exact bounded positive areas, recomputed before teacher review. */
import type {Tier} from './practiceClient.ts'

const kinds=['no_crossing','one_crossing','two_crossings'] as const
export type AreaInput={kind:typeof kinds[number];first:string[];second:string[];bounds:[string,string]}
type Part={from:string;to:string;upper:'f'|'g';area:string}
export type AreaProof={schema_version:1;kind:'polynomial_area_checked';engine_version:'inkplot-polynomial-area-v1';task:AreaInput;crossings:string[];parts:Part[];area:string}
export type AreaDraft={kind:AreaInput['kind'];first:string;second:string;lower:string;upper:string}
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid private geometric-area proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,k:string[])=>Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x))
const abs=(n:bigint)=>n<0n?-n:n
function q(n:bigint,d=1n):Q{
  if(!d)return fail()
  if(d<0n){n=-n;d=-d}
  let a=abs(n),b=d
  while(b){const r=a%b;a=b;b=r}
  return [n/a,d/a]
}
const text=([n,d]:Q)=>d===1n?String(n):n+'/'+d
const add=(a:Q,b:Q)=>q(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const neg=(a:Q):Q=>[-a[0],a[1]]
const sub=(a:Q,b:Q)=>add(a,neg(b))
const mul=(a:Q,b:Q)=>q(a[0]*b[0],a[1]*b[1])
const div=(a:Q,b:Q)=>q(a[0]*b[1],a[1]*b[0])
const int=(a:Q,b:bigint)=>mul(a,q(b))
const less=(a:Q,b:Q)=>sub(a,b)[0]<0n
const sqrtInt=(v:bigint)=>{
  if(v<0n)return fail()
  if(v<=1n)return v
  // Bounded rational inputs and minimum degree: no unbounded user numbers.
  let x=1n<<BigInt(Math.ceil(v.toString(2).length/2))
  for(let i=0;i<64;i++){
    const y=(x+v/x)/2n
    if(y>=x)return x
    x=y
  }
  return fail()
}
function rq(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [rawN,rawD='1']=v.split('/'),n=BigInt(rawN),d=BigInt(rawD)
  if(abs(n)>4096n||d>256n)return fail()
  const result=q(n,d)
  return canonical&&text(result)!==v?fail():result
}
function poly(v:unknown,canonical:boolean):Q[]{
  if(!Array.isArray(v)||v.length<1||v.length>3)return fail()
  const p=v.map(x=>rq(x,canonical))
  if(!p[p.length-1]||p.length>1&&!p[p.length-1][0])return fail()
  return p
}
const coeff=(p:Q[],i:number)=>p[i]||q(0n)
const diff=(f:Q[],g:Q[])=>[0,1,2].map(i=>sub(coeff(f,i),coeff(g,i)))
const evalPoly=(p:Q[],x:Q)=>p.reduceRight((v,c)=>add(mul(v,x),c),q(0n))
function split(kind:AreaInput['kind'],f:Q[],g:Q[],lo:Q,hi:Q):Q[]{
  const [c,b,a]=diff(f,g)
  if(kind==='two_crossings'){
    if(!a[0])return fail()
    const d=sub(mul(b,b),int(mul(a,c),4n))
    if(d[0]<=0n)return fail()
    const n=sqrtInt(d[0]),den=sqrtInt(d[1])
    if(n*n!==d[0]||den*den!==d[1])return fail()
    const delta=q(n,den),twoA=int(a,2n)
    let l=div(sub(neg(b),delta),twoA),r=div(add(neg(b),delta),twoA)
    if(less(r,l))[l,r]=[r,l]
    if(!less(lo,l)||!less(l,r)||!less(r,hi))return fail()
    return [l,r]
  }
  if(f.length>2||g.length>2||!c[0]&&!b[0])return fail()
  const opposite=evalPoly([c,b],lo)[0]*evalPoly([c,b],hi)[0]<0n
  if(opposite!==(kind==='one_crossing'))return fail()
  if(kind==='no_crossing'&&[...f,...g,lo,hi].some(x=>x[1]!==1n))return fail()
  return opposite?[div(neg(c),b)]:[]
}
function parse(v:unknown,canonical:boolean):{task:AreaInput;f:Q[];g:Q[];lo:Q;hi:Q;crossings:Q[]}{
  if(!obj(v)||!exact(v,['kind','first','second','bounds'])||v.kind!=='no_crossing'&&v.kind!=='one_crossing'&&v.kind!=='two_crossings'||!Array.isArray(v.bounds)||v.bounds.length!==2)return fail()
  const lo=rq(v.bounds[0],canonical),hi=rq(v.bounds[1],canonical),f=poly(v.first,canonical),g=poly(v.second,canonical)
  if(less(lo,q(-12n))||less(q(12n),hi)||!less(lo,hi))return fail()
  const crossings=split(v.kind,f,g,lo,hi)
  return {task:{kind:v.kind,first:f.map(text),second:g.map(text),bounds:[text(lo),text(hi)]},f,g,lo,hi,crossings}
}
export const decodeAreaInput=(v:unknown)=>parse(v,true).task
export const areaTierSuitable=(t:AreaInput,tier:Tier)=>decodeAreaInput(t).kind===kinds[['Easy','Standard','Challenge'].indexOf(tier)]
export function decodeAreaProof(raw:unknown,expected:AreaInput):AreaProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','crossings','parts','area'])||raw.schema_version!==1||raw.kind!=='polynomial_area_checked'||raw.engine_version!=='inkplot-polynomial-area-v1')return fail()
  const {task,f,g,lo,hi,crossings}=parse(raw.task,true)
  if(JSON.stringify(task)!==JSON.stringify(decodeAreaInput(expected))||!Array.isArray(raw.crossings)||raw.crossings.length!==crossings.length||!Array.isArray(raw.parts)||raw.parts.length!==crossings.length+1)return fail()
  for(const [i,c] of crossings.entries())if(raw.crossings[i]!==text(c))return fail()
  const stops=[lo,...crossings,hi]
  const [c,b,a]=diff(f,g),primitive=(x:Q)=>mul(add(mul(add(mul(div(a,q(3n)),x),div(b,q(2n))),x),c),x)
  let total=q(0n)
  for(let i=0;i<stops.length-1;i++){
    const l=stops[i],r=stops[i+1],mid=div(add(l,r),q(2n))
    const signed=sub(primitive(r),primitive(l)),area=q(abs(signed[0]),signed[1])
    const part:unknown=raw.parts[i]
    if(!obj(part)||!exact(part,['from','to','upper','area'])||part.from!==text(l)||part.to!==text(r)||part.area!==text(area)||part.upper!==(evalPoly([c,b,a],mid)[0]>0n?'f':'g'))return fail()
    total=add(total,area)
  }
  if(raw.area!==text(total))return fail()
  return raw as unknown as AreaProof
}
export function draftFromArea(raw:AreaInput):AreaDraft{
  const t=decodeAreaInput(raw)
  return {kind:t.kind,first:t.first.join(', '),second:t.second.join(', '),lower:t.bounds[0],upper:t.bounds[1]}
}
export const defaultAreaDraft=(tier:Tier):AreaDraft=>draftFromArea(
  tier==='Easy'?{kind:'no_crossing',first:['0','1'],second:['0'],bounds:['0','4']}:
    tier==='Standard'?{kind:'one_crossing',first:['0','1'],second:['1'],bounds:['0','2']}:
      {kind:'two_crossings',first:['-1','0','1'],second:['0'],bounds:['-2','2']})
export function normalizeAreaDraft(d:AreaDraft):AreaInput|null{
  try{return parse({kind:d.kind,first:d.first.split(',').map(x=>x.trim()),second:d.second.split(',').map(x=>x.trim()),bounds:[d.lower.trim(),d.upper.trim()]},false).task}catch{return null}
}
function formula(p:string[]):string{
  return p.map((s,i)=>{
    const n=rq(s,true)[0]
    if(n===0n)return ''
    const v=n<0n?s.slice(1):s
    return (n<0n?'-':'+')+(i?(v==='1'?'':v+'*')+'x'+(i===1?'':'^'+i):v)
  }).reverse().join('').replace(/^\+/,'')||'0'
}
export function areaQuestionLines(raw:AreaInput):string[]{
  const t=decodeAreaInput(raw)
  return ['f(x) = '+formula(t.first)+'; g(x) = '+formula(t.second)+'.',
    'Find the total geometric area between the curves on ['+t.bounds.join(', ')+'].']
}
export function areaProofLines(raw:AreaProof,steps:boolean,expected:AreaInput=raw.task):string[]{
  const p=decodeAreaProof(raw,expected),lines=['Total geometric area: '+p.area+' square units.']
  if(steps){
    lines.push(p.crossings.length?'Interior intersections: x = '+p.crossings.join(', ')+'.':'No crossing inside the interval.')
    for(const part of p.parts)lines.push('['+part.from+', '+part.to+']: '+part.upper+' is above; area = '+part.area+'.')
    lines.push('Integrate upper minus lower on each strip and add the positive areas.')
  }
  return lines
}
