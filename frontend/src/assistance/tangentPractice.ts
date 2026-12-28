/** Exact independently verified tangent/normal exercise math. */
import type {Tier} from './practiceClient.ts'

export type TangentInput={kind:'slope'|'tangent'|'normal';at:string;coefficients:string[]}
type Normal={kind:'vertical';x:string}|{kind:'sloped';slope:string;intercept:string}
export type TangentProof={schema_version:1;kind:'tangent_lines_checked';engine_version:'inkplot-tangent-lines-v1';task:TangentInput;y:string;slope:string;tangent_intercept:string|null;normal:Normal|null}
export type TangentDraft={kind:TangentInput['kind'];at:string;coefficients:string}
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid private tangent or normal proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const abs=(v:bigint)=>v<0n?-v:v
function q(n:bigint,d=1n):Q{
  if(!d)return fail()
  if(d<0n){n=-n;d=-d}
  let a=abs(n),b=d
  while(b){const r=a%b;a=b;b=r}
  return [n/a,d/a]
}
const text=([n,d]:Q)=>d===1n?String(n):n+'/'+d
const add=(a:Q,b:Q)=>q(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const sub=(a:Q,b:Q)=>add(a,[-b[0],b[1]])
const mul=(a:Q,b:Q)=>q(a[0]*b[0],a[1]*b[1])
function input(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [rawN,rawD='1']=v.split('/'),n=BigInt(rawN),d=BigInt(rawD)
  if(abs(n)>4096n||d>256n)return fail()
  const vq=q(n,d)
  if(canonical&&text(vq)!==v)return fail()
  return vq
}
function parse(v:unknown,canonical:boolean):TangentInput{
  if(!obj(v)||!exact(v,['kind','at','coefficients'])||v.kind!=='slope'&&v.kind!=='tangent'&&v.kind!=='normal'||!Array.isArray(v.coefficients)||v.coefficients.length!==3&&v.coefficients.length!==4)return fail()
  const at=input(v.at,canonical),p=v.coefficients.map(c=>input(c,canonical))
  if(abs(at[0])>12n*at[1]||!p[p.length-1]||p[p.length-1][0]===0n)return fail()
  return {kind:v.kind,at:text(at),coefficients:p.map(text)}
}
export const decodeTangentInput=(v:unknown)=>parse(v,true)
export function tangentTierSuitable(raw:TangentInput,tier:Tier):boolean{
  const t=decodeTangentInput(raw),fraction=t.at.includes('/')
  return tier==='Easy'?t.kind==='slope'&&t.coefficients.length===3&&!fraction&&t.coefficients.every(c=>!c.includes('/')):tier==='Standard'?t.kind==='tangent'&&t.coefficients.length===4&&fraction:t.kind==='normal'&&fraction
}
export function decodeTangentProof(raw:unknown,expected:TangentInput):TangentProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','y','slope','tangent_intercept','normal'])||raw.schema_version!==1||raw.kind!=='tangent_lines_checked'||raw.engine_version!=='inkplot-tangent-lines-v1')return fail()
  const task=decodeTangentInput(raw.task),t=decodeTangentInput(expected)
  if(JSON.stringify(t)!==JSON.stringify(task))return fail()
  const a=input(t.at,true),p=t.coefficients.map(c=>input(c,true))
  const power=(i:number):Q=>[a[0]**BigInt(i),a[1]**BigInt(i)]
  let y=q(0n),m=q(0n)
  for(const [i,c] of p.entries()){
    y=add(y,mul(c,power(i)))
    if(i)m=add(m,mul(mul(c,q(BigInt(i))),power(i-1)))
  }
  if(raw.y!==text(y)||raw.slope!==text(m)||raw.tangent_intercept!==(t.kind==='slope'?null:text(sub(y,mul(m,a)))))return fail()
  const n=raw.normal
  if(t.kind!=='normal'){if(n!==null)return fail()}
  else if(m[0]===0n){
    if(!obj(n)||!exact(n,['kind','x'])||n.kind!=='vertical'||n.x!==t.at)return fail()
  }else{
    const nm=q(-m[1],m[0])
    if(!obj(n)||!exact(n,['kind','slope','intercept'])||n.kind!=='sloped'||n.slope!==text(nm)||n.intercept!==text(sub(y,mul(nm,a))))return fail()
  }
  return raw as unknown as TangentProof
}
export function draftFromTangent(raw:TangentInput):TangentDraft{
  const t=decodeTangentInput(raw)
  return {kind:t.kind,at:t.at,coefficients:t.coefficients.join(', ')}
}
export const defaultTangentDraft=(tier:Tier):TangentDraft=>draftFromTangent(
  tier==='Easy'?{kind:'slope',at:'2',coefficients:['1','2','3']}:
    tier==='Standard'?{kind:'tangent',at:'1/2',coefficients:['1','-2','0','3']}:
      {kind:'normal',at:'1/2',coefficients:['1','-2','2']})
export function normalizeTangentDraft(draft:TangentDraft):TangentInput|null{
  try{return parse({kind:draft.kind,at:draft.at.trim(),coefficients:draft.coefficients.split(',').map(x=>x.trim())},false)}catch{return null}
}
function formula(p:string[]):string{
  return p.map((s,i)=>{
    const a=input(s,true)[0]
    if(!a)return ''
    const v=a<0n?s.slice(1):s
    return (a<0n?'-':'+')+(i?(v==='1'?'':v+'*')+'x'+(i===1?'':'^'+i):v)
  }).reverse().join('').replace(/^\+/,'')||'0'
}
export function tangentQuestionLines(raw:TangentInput):string[]{
  const t=decodeTangentInput(raw)
  const action=t.kind==='slope'?'find the point on the curve and its tangent slope.':t.kind==='tangent'?'find the tangent line equation.':'find both the tangent and normal line equations.'
  return [`f(x) = ${formula(t.coefficients)}.`,`At x = ${t.at}, ${action}`]
}
function line(m:string,b:string):string{
  if(m==='0')return 'y = '+b
  const term=m==='1'?'x':m==='-1'?'-x':m+'*x'
  return 'y = '+term+(b==='0'?'':b.startsWith('-')?' - '+b.slice(1):' + '+b)
}
export function tangentProofLines(raw:TangentProof,steps:boolean,expected:TangentInput=raw.task):string[]{
  const p=decodeTangentProof(raw,expected),a=p.task.at
  const lines=[`Point: (${a}, ${p.y}).`,`Tangent slope: ${p.slope}.`]
  if(p.tangent_intercept!==null)lines.push('Tangent line: '+line(p.slope,p.tangent_intercept)+'.')
  if(p.normal)lines.push(p.normal.kind==='vertical'?'Normal line: x = '+p.normal.x+'.':'Normal line: '+line(p.normal.slope,p.normal.intercept)+'.')
  if(steps){
    lines.push('Apply the power rule, then evaluate f and its derivative at the given x.')
    if(p.tangent_intercept!==null)lines.push('Use the point and derivative in the point-slope equation.')
    if(p.normal)lines.push(p.normal.kind==='vertical'?'A horizontal tangent has a vertical normal through the same point.':'Use the negative reciprocal of the tangent slope through the same point.')
  }
  return lines
}
