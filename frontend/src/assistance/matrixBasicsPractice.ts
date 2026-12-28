/** Exact bounded 2x2 practice math; no approximate eigenvalues represented as verified. */
import type {Tier} from './practiceClient.ts'
const kinds=['determinant','inverse','eigen'] as const
type Kind=typeof kinds[number]
export type MatrixTaskInput={kind:Kind;matrix:[[string,string],[string,string]]}
type Root={value:string;multiplicity:1|2;dimension:1|2}
type Result={kind:'determinant';value:string}|{kind:'inverse';matrix:string[][]}|{kind:'singular'}|{kind:'no_real'}|{kind:'eigen';roots:Root[]}
export type MatrixTaskProof={schema_version:1;kind:'matrix_basics_checked';engine_version:'inkplot-matrix-basics-v1';task:MatrixTaskInput;result:Result}
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid reviewed two-by-two matrix.')}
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

function sqrt(n:bigint):bigint{
  if(n<2n)return n
  let x=n,next=(x+1n)/2n
  while(next<x){x=next;next=(x+n/x)/2n}
  return x
}
function rationalSquare(v:Q):Q{
  if(v[0]<0n)return fail()
  const n=sqrt(v[0]),d=sqrt(v[1])
  return n*n===v[0]&&d*d===v[1]?q(n,d):fail()
}
function parse(v:unknown,canonical:boolean):MatrixTaskInput{
  if(!obj(v)||!exact(v,['kind','matrix'])||v.kind!=='determinant'&&v.kind!=='inverse'&&v.kind!=='eigen'||
     !Array.isArray(v.matrix)||v.matrix.length!==2)return fail()
  const rows=v.matrix.map(row=>{
    if(!Array.isArray(row)||row.length!==2)return fail()
    return row.map(cell=>input(cell,canonical))
  })
  const [[a,b],[c,d]]=rows
  if(v.kind==='eigen'){
    const delta=add(mul(sub(a,d),sub(a,d)),mul(q(4n),mul(b,c)))
    if(delta[0]>=0n)rationalSquare(delta)
  }else if(rows.flat().some(x=>x[1]!==1n)!==(v.kind==='inverse'))return fail()
  return {kind:v.kind,matrix:[[string(a),string(b)],[string(c),string(d)]]}
}
export const decodeMatrixTaskInput=(v:unknown)=>parse(v,true)
export const matrixTaskTierSuitable=(v:MatrixTaskInput,tier:Tier)=>decodeMatrixTaskInput(v).kind===kinds[['Easy','Standard','Challenge'].indexOf(tier)]
function calculate(t:MatrixTaskInput):Result{
  const [[a,b],[c,d]]=t.matrix.map(row=>row.map(cell=>input(cell,true)))
  const det=sub(mul(a,d),mul(b,c))
  if(t.kind==='determinant')return {kind:'determinant',value:string(det)}
  if(t.kind==='inverse')return det[0]===0n?{kind:'singular'}:{kind:'inverse',matrix:[[div(d,det),div(sub(q(0n),b),det)],[div(sub(q(0n),c),det),div(a,det)]].map(row=>row.map(string))}
  const trace=add(a,d),delta=sub(mul(trace,trace),mul(q(4n),det))
  if(delta[0]<0n)return {kind:'no_real'}
  if(delta[0]===0n)return {kind:'eigen',roots:[{value:string(div(trace,q(2n))),multiplicity:2,dimension:sub(a,d)[0]===0n&&b[0]===0n&&c[0]===0n?2:1}]}
  const separation=rationalSquare(delta)
  return {kind:'eigen',roots:[sub(trace,separation),add(trace,separation)].map(x=>({value:string(div(x,q(2n))),multiplicity:1,dimension:1}))}
}
function matches(r:unknown,want:unknown):boolean{
  if(Array.isArray(want))return Array.isArray(r)&&want.length===r.length&&want.every((element,i)=>matches(r[i],element))
  if(obj(want))return obj(r)&&exact(r,Object.keys(want))&&Object.entries(want).every(([k,v])=>matches(r[k],v))
  return r===want
}
export function decodeMatrixTaskProof(v:unknown,expected:MatrixTaskInput):MatrixTaskProof{
  if(!obj(v)||!exact(v,['schema_version','kind','engine_version','task','result'])||v.schema_version!==1||v.kind!=='matrix_basics_checked'||v.engine_version!=='inkplot-matrix-basics-v1')return fail()
  const t=decodeMatrixTaskInput(v.task)
  if(JSON.stringify(t)!==JSON.stringify(decodeMatrixTaskInput(expected)))return fail()
  const result=calculate(t)
  if(!matches(v.result,result))return fail()
  return {schema_version:1,kind:'matrix_basics_checked',engine_version:'inkplot-matrix-basics-v1',task:t,result}
}
export const defaultMatrixTaskDraft=(tier:Tier):MatrixTaskInput=>tier==='Easy'?{kind:'determinant',matrix:[['2','-1'],['3','4']]}:
  tier==='Standard'?{kind:'inverse',matrix:[['1/2','1'],['0','3']]}:{kind:'eigen',matrix:[['4','1'],['2','3']]}
export function normalizeMatrixTaskDraft(d:MatrixTaskInput):MatrixTaskInput|null{
  try{return parse({kind:d.kind,matrix:d.matrix.map(row=>row.map(x=>x.trim()))},false)}catch{return null}
}
const display=(rows:string[][])=>'['+rows.map(r=>r.join(', ')).join('; ')+']'
export function matrixTaskQuestionLines(raw:MatrixTaskInput):string[]{
  const t=decodeMatrixTaskInput(raw)
  const ask={determinant:'Find the exact determinant.',inverse:'Find the exact inverse, or show that A is singular.',eigen:'Find all real eigenvalues and give their multiplicities and eigenspace dimensions, or show there are no real eigenvalues.'}
  return ['A = '+display(t.matrix)+'.',ask[t.kind]]
}
export function matrixTaskProofLines(raw:MatrixTaskProof,steps:boolean,expected:MatrixTaskInput=raw.task):string[]{
  const {result}=decodeMatrixTaskProof(raw,expected)
  if(result.kind==='determinant')return ['Determinant: '+result.value+'.',...steps?['Subtract the off-diagonal product from the diagonal product.']:[]]
  if(result.kind==='singular')return ['No inverse: the determinant vanishes.',...steps?['A two-by-two matrix has an inverse only if its determinant is nonzero.']:[]]
  if(result.kind==='inverse')return ['Inverse: '+display(result.matrix)+'.',...steps?['Divide the adjugate by the determinant, then check that both multiplication orders give the identity.']:[]]
  if(result.kind==='no_real')return ['No real eigenvalues.',...steps?['The characteristic quadratic has a negative discriminant.']:[]]
  return [...result.roots.map(r=>'Eigenvalue: '+r.value+'; multiplicity: '+r.multiplicity+'; eigenspace dimension: '+r.dimension+'.'),
    ...steps?['Check the characteristic quadratic using the trace and determinant. The eigenspace dimension is the nullity of A minus the eigenvalue times the identity.']:[]]
}
