/** Bounded structured integer questions; exact independent client receipt check. */
import type {Tier} from './practiceClient.ts'
export type NumberInput={kind:'gcd_lcm';first:number;second:number}|{kind:'euclidean_remainder';dividend:number;modulus:number}|{kind:'modular_power';base:number;exponent:number;modulus:number}
export type NumberProof={schema_version:1;kind:'number_theory_checked';engine_version:'inkplot-number-theory-v1';task:NumberInput;gcd:number|null;lcm:number|null;quotient:number|null;remainder:number|null;cycle_start:number|null;cycle_length:number|null}
export type NumberDraft={kind:NumberInput['kind'];first:string;second:string;dividend:string;modulus:string;base:string;exponent:string}
const fail=():never=>{throw new Error('Invalid private elementary number theory proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const integer=(v:unknown,lo:number,hi:number):number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=lo&&v<=hi?v:fail()
function parse(raw:unknown,canonical:boolean):NumberInput{
  if(!obj(raw)||typeof raw.kind!=='string')return fail();const kind=raw.kind
  if(kind==='gcd_lcm'){
    if(!exact(raw,['kind','first','second']))return fail()
    const a=integer(raw.first,1,512),b=integer(raw.second,1,512)
    if(canonical&&a<b)return fail();return {kind,first:Math.max(a,b),second:Math.min(a,b)}
  }
  if(kind==='euclidean_remainder'){
    if(!exact(raw,['kind','dividend','modulus']))return fail();return {kind,dividend:integer(raw.dividend,-9999,9999),modulus:integer(raw.modulus,2,97)}
  }
  if(kind==='modular_power'){
    if(!exact(raw,['kind','base','exponent','modulus']))return fail();return {kind,base:integer(raw.base,-9999,9999),exponent:integer(raw.exponent,1,1_000_000_000),modulus:integer(raw.modulus,2,97)}
  }
  return fail()
}
export const decodeNumberInput=(raw:unknown):NumberInput=>parse(raw,true)
export const normalizeNumberInput=(raw:unknown):NumberInput|null=>{try{return parse(raw,false)}catch{return null}}
export function numberTierSuitable(raw:NumberInput,tier:Tier):boolean{
  const v=parse(raw,true);return tier==='Easy'?v.kind==='gcd_lcm':tier==='Standard'?v.kind==='euclidean_remainder':v.kind==='modular_power'&&v.exponent>=2
}
export function draftFromNumber(raw:NumberInput):NumberDraft{
  const v=parse(raw,true),draft:NumberDraft={kind:v.kind,first:'42',second:'32',dividend:'-239',modulus:'13',base:'7',exponent:'999999999'}
  if(v.kind==='gcd_lcm'){draft.first=String(v.first);draft.second=String(v.second)}
  else if(v.kind==='euclidean_remainder'){draft.dividend=String(v.dividend);draft.modulus=String(v.modulus)}
  else{draft.base=String(v.base);draft.exponent=String(v.exponent);draft.modulus=String(v.modulus)}
  return draft
}
export const defaultNumberDraft=(tier:Tier):NumberDraft=>draftFromNumber(tier==='Easy'?{kind:'gcd_lcm',first:42,second:32}:tier==='Standard'?{kind:'euclidean_remainder',dividend:-239,modulus:13}:{kind:'modular_power',base:7,exponent:999999999,modulus:5})
export function normalizeNumberDraft(draft:NumberDraft):NumberInput|null{
  const i=(v:string)=>/^(?:0|-?[1-9][0-9]{0,9})$/.exec(v)?.[0]===v?Number(v):NaN,k=draft.kind
  return normalizeNumberInput(k==='gcd_lcm'?{kind:k,first:i(draft.first),second:i(draft.second)}:k==='euclidean_remainder'?{kind:k,dividend:i(draft.dividend),modulus:i(draft.modulus)}:{kind:k,base:i(draft.base),exponent:i(draft.exponent),modulus:i(draft.modulus)})
}
const mod=(a:number,m:number)=>((a%m)+m)%m
function gcd(a:number,b:number):number{while(b){const r=a%b;a=b;b=r}return a}
function binaryPower(a:number,e:number,m:number):number{
  let r=1;a=mod(a,m)
  while(e){if(e%2===1)r=r*a%m;e=Math.floor(e/2);a=a*a%m}return r
}
function cycle(base:number,m:number){
  const states:number[]=[],seen=new Map<number,number>();let r=1
  while(!seen.has(r)){if(states.length>=m)return fail();seen.set(r,states.length);states.push(r);r=mod(r*base,m)}
  const start=seen.get(r)!,period=states.length-start
  return {states,start,period}
}
export function decodeNumberProof(raw:unknown,expected:NumberInput):NumberProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','gcd','lcm','quotient','remainder','cycle_start','cycle_length'])||raw.schema_version!==1||raw.kind!=='number_theory_checked'||raw.engine_version!=='inkplot-number-theory-v1')return fail()
  const input=parse(expected,true),task=parse(raw.task,true)
  if(JSON.stringify(input)!==JSON.stringify(task))return fail()
  if(input.kind==='gcd_lcm'){
    const g=gcd(input.first,input.second),l=input.first/g*input.second
    if(raw.gcd!==g||raw.lcm!==l||raw.quotient!==null||raw.remainder!==null||raw.cycle_start!==null||raw.cycle_length!==null)return fail()
  }else if(input.kind==='euclidean_remainder'){
    const q=integer(raw.quotient,-9999,9999),r=integer(raw.remainder,0,input.modulus-1)
    if(q*input.modulus+r!==input.dividend||q!==Math.floor(input.dividend/input.modulus)||raw.gcd!==null||raw.lcm!==null||raw.cycle_start!==null||raw.cycle_length!==null)return fail()
  }else{
    const r=integer(raw.remainder,0,input.modulus-1),s=integer(raw.cycle_start,0,input.modulus-1),p=integer(raw.cycle_length,1,input.modulus),trace=cycle(input.base,input.modulus)
    const index=input.exponent<s?input.exponent:s+(input.exponent-s)%p
    if(raw.gcd!==null||raw.lcm!==null||raw.quotient!==null||s!==trace.start||p!==trace.period||trace.states[index]!==r||binaryPower(input.base,input.exponent,input.modulus)!==r)return fail()
  }
  return raw as unknown as NumberProof
}
export function numberQuestionLines(raw:NumberInput):string[]{
  const v=parse(raw,true)
  if(v.kind==='gcd_lcm')return [`Find the greatest common divisor (GCD) and least common multiple (LCM) of ${v.first} and ${v.second}.`]
  if(v.kind==='euclidean_remainder')return ['Find the integer quotient q and nonnegative remainder r:',`${v.dividend} = ${v.modulus} × q + r; 0 ≤ r < ${v.modulus}.`]
  return [`Find the exact nonnegative residue of (${v.base})^${v.exponent} modulo ${v.modulus}.`,'Use modular remainders, not the unmodded power.']
}
export function numberProofLines(proof:NumberProof,includeSteps:boolean,expected:NumberInput=proof.task):string[]{
  const p=decodeNumberProof(proof,expected),t=parse(p.task,true)
  if(t.kind==='gcd_lcm'){
    const lines=['GCD = '+p.gcd,'LCM = '+p.lcm]
    if(includeSteps){let a=t.first,b=t.second;while(b){const r=a%b;lines.push(`${a} = ${b} × ${Math.floor(a/b)} + ${r}`);a=b;b=r}lines.push(`Last nonzero divisor = ${p.gcd}.`,`${t.first} × ${t.second} / ${p.gcd} = ${p.lcm}.`,'Independent greatest-divisor and least-multiple enumeration agrees.')}
    return lines
  }
  if(t.kind==='euclidean_remainder'){
    const lines=['Exact quotient = '+p.quotient,'Exact remainder = '+p.remainder]
    if(includeSteps)lines.push(`${t.dividend} = ${t.modulus} × (${p.quotient}) + ${p.remainder}`,`0 ≤ ${p.remainder} < ${t.modulus}.`,'The integer identity and range certify the unique Euclidean division, even for a negative dividend.')
    return lines
  }
  const lines=['Exact remainder = '+p.remainder]
  if(includeSteps){
    const {states,start,period}=cycle(t.base,t.modulus),index=t.exponent<start?t.exponent:start+(t.exponent-start)%period
    lines.push(`Begin r[0] = 1; r[k+1] = (${t.base} × r[k]) mod ${t.modulus}.`,`Cycle starts at exponent ${start}; cycle length = ${period}.`,`Repeat: r[${states.length}] = r[${start}] = ${states[start]}.`)
    if(t.exponent<start)lines.push(`Exponent ${t.exponent} is before the repeating cycle; use its exact prefix residue.`)
    else lines.push(`Reduced exponent = ${start} + ((${t.exponent} - ${start}) mod ${period}) = ${index}.`)
    lines.push(`r[${index}] = ${p.remainder}.`,'Independent modular exponentiation agrees. No assumption of a prime modulus or coprime base.')
  }
  return lines
}
