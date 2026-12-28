/** Reviewed bounded vector geometry, using exact rationals before rendering any key. */
import type {Tier} from './practiceClient.ts'
const kinds=['dot','cross','line_plane'] as const
type Kind=typeof kinds[number]
export type GeometryInput={kind:Kind;vectors:string[][];offset:string|null}
type Result={kind:'scalar';value:string}|{kind:'vector';components:string[]}|{kind:'point';parameter:string;coordinates:string[]}|{kind:'parallel'}|{kind:'contained'}
export type GeometryProof={schema_version:1;kind:'vector_geometry_checked';engine_version:'inkplot-vector-geometry-v1';task:GeometryInput;result:Result}
export type GeometryDraft={kind:Kind;vectors:string[];offset:string}
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid reviewed vector geometry.')}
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
const sub=(a:Q,b:Q)=>add(a,[-b[0],b[1]])
const mul=(a:Q,b:Q)=>q(a[0]*b[0],a[1]*b[1])
const div=(a:Q,b:Q)=>q(a[0]*b[1],a[1]*b[0])
function input(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [a,b='1']=v.split('/'),n=BigInt(a),d=BigInt(b)
  if(abs(n)>4096n||d>256n)return fail()
  const normalized=q(n,d)
  return canonical&&string(normalized)!==v?fail():normalized
}
function parse(v:unknown,canonical:boolean):GeometryInput{
  if(!obj(v)||!exact(v,['kind','vectors','offset'])||v.kind!=='dot'&&v.kind!=='cross'&&v.kind!=='line_plane'||
     !Array.isArray(v.vectors)||v.vectors.length!==(v.kind==='line_plane'?3:2))return fail()
  const dim=v.kind==='dot'?2:3
  const vectors=v.vectors.map(row=>{
    if(!Array.isArray(row)||row.length!==dim)return fail()
    return row.map(cell=>input(cell,canonical))
  })
  if(v.kind==='line_plane'){
    if(!vectors.slice(1).every(row=>row.some(c=>c[0]!==0n)))return fail()
    return {kind:v.kind,vectors:vectors.map(r=>r.map(string)),offset:string(input(v.offset,canonical))}
  }
  if(v.offset!==null||!vectors.every(row=>row.some(c=>c[0]!==0n))||vectors.flat().some(c=>c[1]!==1n)!==(v.kind==='cross'))return fail()
  return {kind:v.kind,vectors:vectors.map(r=>r.map(string)),offset:null}
}
export const decodeGeometryInput=(v:unknown)=>parse(v,true)
export const geometryTierSuitable=(v:GeometryInput,tier:Tier)=>decodeGeometryInput(v).kind===kinds[['Easy','Standard','Challenge'].indexOf(tier)]
function calculate(t:GeometryInput):Result{
  const [a,b,n]=t.vectors.map(r=>r.map(v=>input(v,true)))
  const dot=(u:Q[],v:Q[])=>u.map((x,i)=>mul(x,v[i])).reduce(add,q(0n))
  if(t.kind==='dot')return {kind:'scalar',value:string(dot(a,b))}
  if(t.kind==='cross')return {kind:'vector',components:[[1,2],[2,0],[0,1]].map(([i,j])=>string(sub(mul(a[i],b[j]),mul(a[j],b[i]))))}
  const fixed=sub(input(t.offset,true),dot(a,n)),velocity=dot(b,n)
  if(!velocity[0])return {kind:fixed[0]?'parallel':'contained'}
  const parameter=div(fixed,velocity)
  return {kind:'point',parameter:string(parameter),coordinates:a.map((x,i)=>string(add(x,mul(parameter,b[i]))))}
}
export function decodeGeometryProof(v:unknown,expected:GeometryInput):GeometryProof{
  if(!obj(v)||!exact(v,['schema_version','kind','engine_version','task','result'])||v.schema_version!==1||v.kind!=='vector_geometry_checked'||v.engine_version!=='inkplot-vector-geometry-v1'||!obj(v.result))return fail()
  const t=decodeGeometryInput(v.task)
  if(JSON.stringify(t)!==JSON.stringify(decodeGeometryInput(expected)))return fail()
  const calculated=calculate(t),entries=Object.entries(calculated),received=v.result
  if(!exact(received,entries.map(([k])=>k))||entries.some(([k,item])=>{
    const r=received[k]
    return Array.isArray(item)?!Array.isArray(r)||r.length!==item.length||item.some((x,i)=>x!==r[i]):item!==r
  }))return fail()
  return {schema_version:1,kind:'vector_geometry_checked',engine_version:'inkplot-vector-geometry-v1',task:t,result:calculated}
}
export function draftFromGeometry(v:GeometryInput):GeometryDraft{
  const t=decodeGeometryInput(v)
  return {kind:t.kind,vectors:t.vectors.map(r=>r.join(', ')),offset:t.offset??''}
}
export const defaultGeometryDraft=(tier:Tier):GeometryDraft=>draftFromGeometry(
  tier==='Easy'?{kind:'dot',vectors:[['2','-3'],['4','5']],offset:null}:
    tier==='Standard'?{kind:'cross',vectors:[['1/2','0','2'],['0','4','0']],offset:null}:
      {kind:'line_plane',vectors:[['1','0','0'],['1','2','0'],['1','1','1']],offset:'2'})
export function normalizeGeometryDraft(d:GeometryDraft):GeometryInput|null{
  try{return parse({kind:d.kind,vectors:d.vectors.map(r=>r.split(',').map(v=>v.trim())),offset:d.kind==='line_plane'?d.offset.trim():null},false)}catch{return null}
}
const tuple=(xs:string[])=>'('+xs.join(', ')+')'
export function geometryQuestionLines(raw:GeometryInput):string[]{
  const t=decodeGeometryInput(raw),v=t.vectors.map(tuple)
  if(t.kind==='line_plane')return ['Line r(t) = '+v[0]+' + t*'+v[1]+'. Plane n dot r = '+t.offset+', with n = '+v[2]+'.','Classify the intersection. If unique, give its parameter t and point.']
  return ['a = '+v[0]+', b = '+v[1]+'.',t.kind==='dot'?'Find the dot product a dot b.':'Find the oriented cross product a cross b.']
}
export function geometryProofLines(raw:GeometryProof,steps:boolean,expected:GeometryInput=raw.task):string[]{
  const {result}=decodeGeometryProof(raw,expected)
  if(result.kind==='scalar')return ['Dot product: '+result.value+'.',...steps?['Multiply matching coordinates and add.']:[]]
  if(result.kind==='vector')return ['Cross product: '+tuple(result.components)+'.',...steps?['Use the oriented coordinate minors, including the minus sign for the middle coordinate.']:[]]
  if(result.kind==='parallel')return ['No intersection: the line is parallel to and outside the plane.',...steps?['The direction contributes zero to the plane equation, and the starting point is not on the plane.']:[]]
  if(result.kind==='contained')return ['Infinitely many points: the entire line lies in the plane.',...steps?['The direction contributes zero, and the starting point satisfies the plane equation.']:[]]
  return ['Intersection at t = '+result.parameter+': '+tuple(result.coordinates)+'.',...steps?['Substitute the line into the plane equation. The nonzero coefficient gives one parameter; evaluate the line there and check the plane equation.']:[]]
}
