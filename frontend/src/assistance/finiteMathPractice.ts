/** Exact bounded finite counting/probability receipt and output. All task
 * parameters are integers. The frontend rechecks full outcome counts by
 * bounded BigInt formulas, not by trusting an answer string. */
import type {Tier} from './practiceClient.ts'
export type FiniteInput=
  {kind:'ordered_selection';population:number;size:number}|
  {kind:'unordered_selection';population:number;size:number}|
  {kind:'multiset_arrangements';groups:number[]}|
  {kind:'one_draw';population:number;marked:number}|
  {kind:'with_replacement';population:number;marked:number;draws:number;exactly:number}|
  {kind:'without_replacement';population:number;marked:number;draws:number;exactly:number}
export type FiniteProof={schema_version:1;kind:'finite_math_checked';engine_version:'inkplot-finite-math-v1';task:FiniteInput;outcome:'count'|'probability';count:string|null;favourable:string|null;total:string|null;probability:string|null}
export type FiniteFamily='counting'|'probability'
export type FiniteDraft={kind:FiniteInput['kind'];population:string;size:string;groups:string[];marked:string;draws:string;exactly:string}
const fail=():never=>{throw new Error('Invalid private finite mathematics proof.')}
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const integer=(v:unknown,low:number,high:number):number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=low&&v<=high?v:fail()
function parse(raw:unknown,canonical:boolean):FiniteInput{
  if(!obj(raw)||typeof raw.kind!=='string')return fail()
  const kind=raw.kind
  if(kind==='ordered_selection'||kind==='unordered_selection'){
    if(!exact(raw,['kind','population','size']))return fail()
    const population=integer(raw.population,0,32),size=integer(raw.size,0,population)
    return {kind,population,size}
  }
  if(kind==='multiset_arrangements'){
    if(!exact(raw,['kind','groups'])||!Array.isArray(raw.groups)||raw.groups.length<2||raw.groups.length>5)return fail()
    const groups=raw.groups.map(v=>integer(v,1,24)).sort((a,b)=>b-a)
    if(groups.reduce((a,b)=>a+b,0)>24||canonical&&raw.groups.some((v,i)=>v!==groups[i]))return fail()
    return {kind,groups}
  }
  if(kind==='one_draw'||kind==='with_replacement'||kind==='without_replacement'){
    if(!exact(raw,kind==='one_draw'?['kind','population','marked']:['kind','population','marked','draws','exactly']))return fail()
    const population=integer(raw.population,1,32),marked=integer(raw.marked,0,population)
    if(kind==='one_draw')return {kind,population,marked}
    const draws=integer(raw.draws,1,kind==='with_replacement'?10:Math.min(population,10)),exactly=integer(raw.exactly,0,draws)
    return {kind,population,marked,draws,exactly}
  }
  return fail()
}
export function decodeFiniteInput(raw:unknown):FiniteInput{return parse(raw,true)}
export function normalizeFiniteInput(raw:unknown):FiniteInput|null{try{return parse(raw,false)}catch{return null}}
export function finiteTierSuitable(raw:FiniteInput,family:FiniteFamily,tier:Tier):boolean{
  const v=parse(raw,true)
  if(family==='counting'){
    if(tier==='Easy')return v.kind==='ordered_selection'&&v.population>=2&&v.size>=2
    if(tier==='Standard')return v.kind==='unordered_selection'&&v.population>=4&&v.size>=2&&v.size<=v.population-2
    return v.kind==='multiset_arrangements'&&v.groups.length>=3&&Math.max(...v.groups)>1
  }
  if(tier==='Easy')return v.kind==='one_draw'
  if(tier==='Standard')return v.kind==='with_replacement'&&v.population>=2&&v.draws>=2
  return v.kind==='without_replacement'&&v.population>=3&&v.draws>=2
}
export function draftFromFinite(raw:FiniteInput):FiniteDraft{
  const value=parse(raw,true),draft:FiniteDraft={kind:value.kind,population:'8',size:'3',groups:['3','2','2'],marked:'3',draws:'3',exactly:'2'}
  if('population' in value)draft.population=String(value.population)
  if('size' in value)draft.size=String(value.size)
  if('groups' in value)draft.groups=value.groups.map(String)
  if('marked' in value)draft.marked=String(value.marked)
  if('draws' in value){draft.draws=String(value.draws);draft.exactly=String(value.exactly)}
  return draft
}
export function defaultFiniteDraft(family:FiniteFamily,tier:Tier):FiniteDraft{
  const value:FiniteInput=family==='counting'?(tier==='Easy'?{kind:'ordered_selection',population:8,size:3}:tier==='Standard'?{kind:'unordered_selection',population:8,size:3}:{kind:'multiset_arrangements',groups:[3,2,2]}):(tier==='Easy'?{kind:'one_draw',population:8,marked:3}:{kind:tier==='Standard'?'with_replacement':'without_replacement',population:8,marked:3,draws:3,exactly:2})
  return draftFromFinite(value)
}
export function normalizeFiniteDraft(draft:FiniteDraft):FiniteInput|null{
  const number=(v:string)=>/^(?:0|[1-9][0-9]{0,2})$/.exec(v)?.[0]===v?Number(v):NaN
  const k=draft.kind,n=number(draft.population),m=number(draft.marked)
  return normalizeFiniteInput(k==='multiset_arrangements'?{kind:k,groups:draft.groups.map(number)}:k==='ordered_selection'||k==='unordered_selection'?{kind:k,population:n,size:number(draft.size)}:k==='one_draw'?{kind:k,population:n,marked:m}:{kind:k,population:n,marked:m,draws:number(draft.draws),exactly:number(draft.exactly)})
}
const bounded=(v:bigint)=>v>=0n&&v.toString(2).length<=128?v:fail()
const factorial=(n:number)=>{let value=1n;for(let k=2;k<=n;k++)value=bounded(value*BigInt(k));return value}
function choose(n:number,k:number):bigint{
  if(k<0||k>n)return 0n
  k=Math.min(k,n-k);let value=1n
  for(let i=1;i<=k;i++){
    const v=bounded(value*BigInt(n-k+i)),d=BigInt(i)
    if(v%d!==0n)return fail();value=v/d
  }
  return value
}
const gcd=(a:bigint,b:bigint):bigint=>{while(b!==0n){const t=a%b;a=b;b=t}return a}
const fraction=(f:bigint,t:bigint):string=>{if(t<=0n||f<0n||f>t)return fail();const g=gcd(f,t),a=f/g,b=t/g;return b===1n?String(a):a+'/'+b}
const count=(v:unknown):bigint=>typeof v==='string'&&v.length<=39&&/^(?:0|[1-9][0-9]{0,38})$/.exec(v)?.[0]===v?bounded(BigInt(v)):fail()
export function decodeFiniteProof(raw:unknown,expected:FiniteInput):FiniteProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','outcome','count','favourable','total','probability'])||raw.schema_version!==1||raw.kind!=='finite_math_checked'||raw.engine_version!=='inkplot-finite-math-v1')return fail()
  const input=parse(expected,true),actual=parse(raw.task,true)
  // Compare canonical structured input, never raw property order or prose.
  if(JSON.stringify(input)!==JSON.stringify(actual))return fail()
  if(input.kind==='ordered_selection'||input.kind==='unordered_selection'||input.kind==='multiset_arrangements'){
    if(raw.outcome!=='count'||raw.favourable!==null||raw.total!==null||raw.probability!==null)return fail()
    let result:bigint
    if(input.kind==='ordered_selection')result=factorial(input.population)/factorial(input.population-input.size)
    else if(input.kind==='unordered_selection')result=choose(input.population,input.size)
    else {const numerator=factorial(input.groups.reduce((a,b)=>a+b,0)),denominator=input.groups.reduce((a,b)=>bounded(a*factorial(b)),1n);if(numerator%denominator!==0n)return fail();result=numerator/denominator}
    if(count(raw.count)!==result)return fail()
  }else{
    if(raw.outcome!=='probability'||raw.count!==null)return fail()
    const n=input.population,m=input.marked;let f:bigint,t:bigint
    if(input.kind==='one_draw'){f=BigInt(m);t=BigInt(n)}
    else if(input.kind==='with_replacement'){const d=input.draws,r=input.exactly;f=bounded(choose(d,r)*BigInt(m)**BigInt(r)*BigInt(n-m)**BigInt(d-r));t=bounded(BigInt(n)**BigInt(d))}
    else{const d=input.draws,r=input.exactly;f=bounded(choose(m,r)*choose(n-m,d-r));t=choose(n,d)}
    if(count(raw.favourable)!==f||count(raw.total)!==t||raw.probability!==fraction(f,t))return fail()
  }
  return raw as unknown as FiniteProof
}
export function finiteQuestionLines(raw:FiniteInput):string[]{
  const v=parse(raw,true)
  if(v.kind==='ordered_selection')return [`Arrange ${v.size} tiles selected from ${v.population} distinct labelled tiles in order, with no repetition.`,'How many different ordered selections are possible?']
  if(v.kind==='unordered_selection')return [`Choose ${v.size} distinct tiles from ${v.population} labelled tiles. Order does not matter.`,'How many different subsets are possible?']
  if(v.kind==='multiset_arrangements')return ['Arrange all tiles from groups with counts '+v.groups.join(', ')+'. Tiles within a group are identical; groups are distinct.','How many distinct ordered arrangements are possible?']
  const base=`A box contains ${v.population} distinct labelled tokens, of which ${v.marked} are marked.`
  if(v.kind==='one_draw')return [base,'Draw one token uniformly at random. Find the exact probability that it is marked.']
  if(v.kind==='with_replacement')return [base,`Make ${v.draws} independent uniform draws, returning the token after every draw. Find the exact probability of exactly ${v.exactly} marked draws.`]
  return [base,`Choose a uniformly random unordered subset of ${v.draws} distinct tokens, with no replacement. Find the exact probability that exactly ${v.exactly} selected tokens are marked.`]
}
export function finiteProofLines(proof:FiniteProof,includeSteps:boolean,expected:FiniteInput=proof.task):string[]{
  const p=decodeFiniteProof(proof,expected),t=parse(p.task,true)
  if(p.outcome==='count'){
    const lines=['Exact count = '+p.count]
    if(includeSteps){
      if(t.kind==='ordered_selection')lines.push(`P(${t.population},${t.size}) = ${t.population}! / (${t.population}-${t.size})! = ${p.count}`,'Order matters; no repetitions. Independent subset-count and arrangement checks agree.')
      else if(t.kind==='unordered_selection')lines.push(`C(${t.population},${t.size}) = ${t.population}! / (${t.size}! (${t.population}-${t.size})!) = ${p.count}`,'Order does not matter. Exact include/exclude counting agrees.')
      else if(t.kind==='multiset_arrangements')lines.push(`${t.groups.reduce((a,b)=>a+b,0)}! / (${t.groups.map(g=>g+'!').join(' × ')}) = ${p.count}`,'Independent group-insertion count agrees; identical items within groups are not double-counted.')
      else return fail()
    }
    return lines
  }
  const lines=['Exact probability = '+p.probability]
  if(includeSteps){
    if(t.kind==='one_draw')lines.push('Uniform individual outcomes: '+t.marked+' marked of '+t.population+' total.')
    else if(t.kind==='with_replacement')lines.push(`Favourable = C(${t.draws},${t.exactly}) × ${t.marked}^${t.exactly} × ${t.population-t.marked}^${t.draws-t.exactly}`,`Total = ${t.population}^${t.draws}`,'Each draw is independent and uniform; marked-count recurrence independently agrees.')
    else if(t.kind==='without_replacement')lines.push(`Favourable = C(${t.marked},${t.exactly}) × C(${t.population-t.marked},${t.draws-t.exactly})`,`Total = C(${t.population},${t.draws})`,'Uniform distinct subsets, no replacement. C(n,k) = 0 if k > n. Independent subset inclusion/exclusion agrees.')
    else return fail()
    lines.push('Favourable equally likely outcomes = '+p.favourable,'Total equally likely outcomes = '+p.total,'Favourable / total = '+p.probability+' (exact reduced fraction).')
    if(p.probability==='0')lines.push('The event is impossible in this valid sample space.')
    if(p.probability==='1')lines.push('The event is certain in this sample space.')
  }
  return lines
}
