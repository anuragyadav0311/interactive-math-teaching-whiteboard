/** Exact bounded finite limits. Checked receipts are verified again from their
 * structured inputs; no arbitrary expression, floating approximation or model. */
import type {Tier} from './practiceClient.ts'

export type LimitInput =
  | {kind:'polynomial';at:string;coefficients:string[]}
  | {kind:'removable';at:string;coefficients:string[];denominator_scale:string}
  | {kind:'piecewise';at:string;left:string[];right:string[];at_value:string|null}
export type LimitProof = {schema_version:1;kind:'finite_limit_checked';engine_version:'inkplot-finite-limits-v1';task:LimitInput;left:string;right:string;limit:string|null;value:string|null;continuous:boolean}
export type LimitDraft = {kind:LimitInput['kind'];at:string;first:string;second:string;scale:string;value:string}
type Q=readonly [bigint,bigint]

const zero:Q=[0n,1n]
const abs=(n:bigint)=>n<0n?-n:n
const fail=():never=>{throw Error('Invalid private finite-limit proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))

function reduce(n:bigint,d:bigint):Q{
  if(!d)return fail()
  if(d<0n){n=-n;d=-d}
  let a=abs(n),b=d
  while(b){const r=a%b;a=b;b=r}
  return [n/a,d/a]
}
const text=(x:Q)=>x[1]===1n?String(x[0]):x[0]+'/'+x[1]
const add=(a:Q,b:Q)=>reduce(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const mul=(a:Q,b:Q)=>reduce(a[0]*b[0],a[1]*b[1])
const div=(a:Q,b:Q)=>reduce(a[0]*b[1],a[1]*b[0])
function q(value:unknown,canonical:boolean):Q{
  if(typeof value!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(value)||value!==value.trim())return fail()
  const [n,d='1']=value.split('/'),a=BigInt(n),b=BigInt(d)
  if(abs(a)>4096n||b>256n)return fail()
  const v=reduce(a,b)
  if(canonical&&text(v)!==value)return fail()
  return v
}
function coefficients(v:unknown,min:number,max:number,canonical:boolean):Q[]{
  if(!Array.isArray(v)||v.length<min||v.length>max)return fail()
  const p=v.map(x=>q(x,canonical))
  if(!p[p.length-1]||p.length>1&&p[p.length-1][0]===0n)return fail()
  return p
}
const atPoint=(p:Q[],a:Q):Q=>p.reduceRight((v,c)=>add(mul(v,a),c),zero)
function parse(raw:unknown,canonical:boolean):LimitInput{
  if(!obj(raw))return fail()
  const at=q(raw.at,canonical)
  if(raw.kind==='polynomial'&&exact(raw,['kind','at','coefficients'])){
    return {kind:raw.kind,at:text(at),coefficients:coefficients(raw.coefficients,2,3,canonical).map(text)}
  }
  if(raw.kind==='removable'&&exact(raw,['kind','at','coefficients','denominator_scale'])){
    const p=coefficients(raw.coefficients,3,4,canonical),scale=q(raw.denominator_scale,canonical)
    if(scale[0]===0n||atPoint(p,at)[0]!==0n)return fail()
    return {kind:raw.kind,at:text(at),coefficients:p.map(text),denominator_scale:text(scale)}
  }
  if(raw.kind==='piecewise'&&exact(raw,['kind','at','left','right','at_value'])){
    return {kind:raw.kind,at:text(at),left:coefficients(raw.left,1,3,canonical).map(text),right:coefficients(raw.right,1,3,canonical).map(text),at_value:raw.at_value===null?null:text(q(raw.at_value,canonical))}
  }
  return fail()
}
export const decodeLimitInput=(value:unknown):LimitInput=>parse(value,true)
export function limitTierSuitable(raw:LimitInput,tier:Tier):boolean{
  const t=decodeLimitInput(raw)
  return tier==='Easy'?t.kind==='polynomial'&&[t.at,...t.coefficients].every(x=>!x.includes('/')):
    tier==='Standard'?t.kind==='removable'&&[t.at,t.denominator_scale,...t.coefficients].every(x=>!x.includes('/')):
    t.kind==='piecewise'
}
export function decodeLimitProof(raw:unknown,expected:LimitInput):LimitProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','left','right','limit','value','continuous'])||raw.schema_version!==1||raw.kind!=='finite_limit_checked'||raw.engine_version!=='inkplot-finite-limits-v1')return fail()
  const t=decodeLimitInput(expected),task=decodeLimitInput(raw.task)
  if(JSON.stringify(t)!==JSON.stringify(task))return fail()
  const at=q(t.at,true),evaluate=(p:string[])=>text(atPoint(p.map(x=>q(x,true)),at))
  let left:string,right:string,value:string|null
  if(t.kind==='removable'){
    const derivative=t.coefficients.slice(1).map((c,i)=>mul(q(c,true),[BigInt(i+1),1n]))
    left=right=text(div(atPoint(derivative,at),q(t.denominator_scale,true)))
    value=null
  }else if(t.kind==='piecewise'){
    left=evaluate(t.left);right=evaluate(t.right);value=t.at_value
  }else{
    left=right=value=evaluate(t.coefficients)
  }
  const limit=left===right?left:null
  if(raw.left!==left||raw.right!==right||raw.value!==value||raw.limit!==limit||raw.continuous!==(limit!==null&&limit===value))return fail()
  return raw as unknown as LimitProof
}

export function draftFromLimit(raw:LimitInput):LimitDraft{
  const t=decodeLimitInput(raw)
  return {kind:t.kind,at:t.at,first:(t.kind==='piecewise'?t.left:t.coefficients).join(', '),
    second:t.kind==='piecewise'?t.right.join(', '):'',scale:t.kind==='removable'?t.denominator_scale:'',
    value:t.kind==='piecewise'?t.at_value??'':''}
}
export const defaultLimitDraft=(tier:Tier):LimitDraft=>draftFromLimit(
  tier==='Easy'?{kind:'polynomial',at:'-2',coefficients:['1','-3','2']}:
    tier==='Standard'?{kind:'removable',at:'2',coefficients:['-6','1','1'],denominator_scale:'2'}:
      {kind:'piecewise',at:'1/2',left:['1','2'],right:['3','-2'],at_value:'5/2'})
export function normalizeLimitDraft(draft:LimitDraft):LimitInput|null{
  try{
    const {kind}=draft,at=draft.at.trim(),first=draft.first.split(',').map(s=>s.trim())
    const raw=kind==='piecewise'?{kind,at,left:first,right:draft.second.split(',').map(s=>s.trim()),at_value:draft.value.trim()||null}:
      kind==='removable'?{kind,at,coefficients:first,denominator_scale:draft.scale.trim()}:{kind,at,coefficients:first}
    return parse(raw,false)
  }catch{return null}
}
function formula(p:string[]):string{
  return p.map((s,i)=>{
    const a=q(s,true)[0]
    if(a===0n)return ''
    const magnitude=s.startsWith('-')?s.slice(1):s
    return (a<0n?'-':'+')+(i?(magnitude==='1'?'':magnitude+'*')+'x'+(i===1?'':'^'+i):magnitude)
  }).reverse().join('').replace(/^\+/,'')||'0'
}
export function limitQuestionLines(raw:LimitInput):string[]{
  const t=decodeLimitInput(raw)
  const lines=t.kind==='piecewise'?[
    `f(x) = ${formula(t.left)} to the left of x = ${t.at}.`,
    `f(x) = ${formula(t.right)} to the right of x = ${t.at}.`,
    `f(${t.at}) is ${t.at_value??'undefined'}.`
  ]:t.kind==='removable'?[
    `f(x) = (${formula(t.coefficients)}) / [(${t.denominator_scale}) * (x - (${t.at}))] for x not equal to ${t.at}.`,
    `f(${t.at}) is undefined.`
  ]:[`f(x) = ${formula(t.coefficients)}.`]
  return [...lines,`At x = ${t.at}, find the left and right limits, the two-sided limit if it exists, and decide continuity.`]
}
export function limitProofLines(proof:LimitProof,steps:boolean,expected:LimitInput=proof.task):string[]{
  const p=decodeLimitProof(proof,expected),t=p.task
  const lines=[`Left limit = ${p.left}; right limit = ${p.right}.`,
    `Two-sided limit: ${p.limit??'does not exist'}.`,
    `Function value: ${p.value??'undefined'}; ${p.continuous?'continuous':'not continuous'} at x = ${t.at}.`]
  if(steps){
    if(t.kind==='polynomial')lines.push('Polynomials are continuous; evaluate the exact polynomial at the stated point.')
    else if(t.kind==='removable')lines.push('The expanded numerator vanishes at the approach point. Cancel the common linear factor only away from that point; the quotient has the finite limit shown, but the original function is undefined there.')
    else lines.push('Evaluate each polynomial branch at the junction. Equal one-sided limits are necessary for a two-sided limit; continuity additionally requires that limit to equal the stated function value.')
  }
  return lines
}
