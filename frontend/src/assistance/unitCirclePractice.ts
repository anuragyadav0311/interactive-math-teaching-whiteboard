/** Exact unit-circle browser checks; no Math.sin/cos/tan or floating tolerance. */
import type {Tier} from './practiceClient.ts'
export const trigFunctions=['sin','cos','tan'] as const
export type TrigFunction=typeof trigFunctions[number]
export type UnitCircleInput={kind:'first_quadrant'|'signed_angle';function:TrigFunction;angle_degrees:number}|{kind:'one_turn';function:TrigFunction;target:string}
export type UnitCircleProof={schema_version:1;kind:'unit_circle_checked';engine_version:'inkplot-unit-circle-v1';task:UnitCircleInput;value:string|null;angles_degrees:number[]}
export type UnitCircleDraft={kind:UnitCircleInput['kind'];function:TrigFunction;angle:string;target:string}
export const trigTargets:Readonly<Record<TrigFunction,readonly string[]>>={
  sin:['0','1/2','-1/2','sqrt(2)/2','-sqrt(2)/2','sqrt(3)/2','-sqrt(3)/2','1','-1'],
  cos:['0','1/2','-1/2','sqrt(2)/2','-sqrt(2)/2','sqrt(3)/2','-sqrt(3)/2','1','-1'],
  tan:['0','sqrt(3)/3','-sqrt(3)/3','1','-1','sqrt(3)','-sqrt(3)'],
}
const acute=[0,30,45,60,90],special=[0,30,45,60,90,120,135,150,180,210,225,240,270,300,315,330]
const fail=():never=>{throw Error('Invalid private exact trigonometry proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,k:string[])=>Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x))
const reduced=(n:number)=>((n%360)+360)%360
export function decodeUnitCircleInput(v:unknown):UnitCircleInput{
  if(!obj(v)||!trigFunctions.includes(v.function as TrigFunction))return fail()
  const fn=v.function as TrigFunction
  if(v.kind==='one_turn'&&exact(v,['kind','function','target'])&&typeof v.target==='string'&&trigTargets[fn].includes(v.target))return {kind:v.kind,function:fn,target:v.target}
  if((v.kind==='first_quadrant'||v.kind==='signed_angle')&&exact(v,['kind','function','angle_degrees'])&&typeof v.angle_degrees==='number'&&
     Number.isInteger(v.angle_degrees)&&Math.abs(v.angle_degrees)<=1440&&special.includes(reduced(v.angle_degrees))&&
     ((v.kind==='first_quadrant')===acute.includes(v.angle_degrees)))return {kind:v.kind,function:fn,angle_degrees:v.angle_degrees}
  return fail()
}
export const unitCircleTierSuitable=(v:UnitCircleInput,t:Tier)=>decodeUnitCircleInput(v).kind===
  ({Easy:'first_quadrant',Standard:'signed_angle',Challenge:'one_turn'})[t]
type Surd=readonly [number,number,number]  // small exact integer coefficient, radicand and denominator
const sinFirst:readonly Surd[]=[[0,1,1],[1,1,2],[1,2,2],[1,3,2],[1,1,1]]
function gcd(a:number,b:number):number{a=Math.abs(a);while(b){const r=a%b;a=b;b=r}return a}
function render([n,rad,d]:Surd):string{
  if(!n)return '0'
  for(const square of [4,9])if(rad%square===0){n*=square===4?2:3;rad/=square}
  const g=gcd(n,d);n/=g;d/=g
  const numerator=rad===1?String(n):(n<0?'-':'')+(Math.abs(n)===1?'':Math.abs(n)+'*')+'sqrt('+rad+')'
  return numerator+(d===1?'':'/'+d)
}
function value(fn:TrigFunction,angle:number):string{
  const a=reduced(angle),h=a%180,ref=h>90?180-h:h
  const pos=acute.indexOf(ref),s=sinFirst[pos],c=sinFirst[4-pos]
  const sn=(a>180?-1:1)*s[0],cn=(a>90&&a<270?-1:1)*c[0]
  if(fn==='sin')return render([sn,s[1],s[2]])
  if(fn==='cos')return render([cn,c[1],c[2]])
  if(!cn)return 'undefined'
  return render([sn*c[2]*cn,s[1]*c[1],s[2]*c[1]])
}
export function decodeUnitCircleProof(raw:unknown,expected:UnitCircleInput):UnitCircleProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','value','angles_degrees'])||raw.schema_version!==1||raw.kind!=='unit_circle_checked'||raw.engine_version!=='inkplot-unit-circle-v1'||
     !Array.isArray(raw.angles_degrees)||raw.angles_degrees.length>2)return fail()
  const t=decodeUnitCircleInput(raw.task)
  if(JSON.stringify(t)!==JSON.stringify(decodeUnitCircleInput(expected)))return fail()
  if(t.kind==='one_turn'){
    const found=special.filter(a=>value(t.function,a)===t.target)
    if(raw.value!==null||!found.length||found.length!==raw.angles_degrees.length||found.some((x,i)=>x!==(raw.angles_degrees as unknown[])[i]))return fail()
  }else if(raw.angles_degrees.length||raw.value!==value(t.function,t.angle_degrees))return fail()
  return raw as unknown as UnitCircleProof
}
export function draftFromUnitCircle(raw:UnitCircleInput):UnitCircleDraft{
  const t=decodeUnitCircleInput(raw)
  return t.kind==='one_turn'?{kind:t.kind,function:t.function,target:t.target,angle:''}:{kind:t.kind,function:t.function,angle:String(t.angle_degrees),target:''}
}
export const defaultUnitCircleDraft=(tier:Tier):UnitCircleDraft=>draftFromUnitCircle(tier==='Challenge'?{kind:'one_turn',function:'sin',target:'1/2'}:
  {kind:tier==='Easy'?'first_quadrant':'signed_angle',function:'cos',angle_degrees:tier==='Easy'?30:-150})
export function normalizeUnitCircleDraft(d:UnitCircleDraft):UnitCircleInput|null{
  try{
    if(d.kind==='one_turn')return decodeUnitCircleInput({kind:d.kind,function:d.function,target:d.target})
    const text=d.angle.trim()
    if(!/^-?(?:0|[1-9][0-9]{0,3})$/.test(text))return null
    return decodeUnitCircleInput({kind:d.kind,function:d.function,angle_degrees:Number(text)})
  }catch{return null}
}
function radians(a:number):string{
  if(!a)return '0'
  const d=gcd(a,180),n=a/d,den=180/d
  return (n<0?'-':'')+(Math.abs(n)===1?'':Math.abs(n)+'*')+'pi'+(den===1?'':'/'+den)
}
export function unitCircleQuestionLines(raw:UnitCircleInput):string[]{
  const t=decodeUnitCircleInput(raw)
  if(t.kind==='one_turn')return ['Find every exact angle x in [0, 2*pi) satisfying '+t.function+'(x) = '+t.target+'.','Give the answers in radians.']
  const angle=t.kind==='first_quadrant'?t.angle_degrees+' degrees':radians(t.angle_degrees)
  return ['Find the exact value of '+t.function+'('+angle+'), or state that it is undefined.']
}
export function unitCircleProofLines(raw:UnitCircleProof,steps:boolean,expected:UnitCircleInput=raw.task):string[]{
  const p=decodeUnitCircleProof(raw,expected),t=p.task
  if(t.kind==='one_turn')return ['All solutions: '+p.angles_degrees.map(radians).join(', ')+'.',...steps?['Use the exact reference angle and quadrant signs. Keep all matching angles below 2*pi, and exclude 2*pi itself.']:[]]
  const lines=['Exact value: '+p.value+'.']
  if(steps){
    lines.push('Use the unit-circle coordinates after reducing by one or more full turns if needed.')
    if(p.value==='undefined')lines.push('The cosine coordinate is zero, so the tangent ratio is undefined.')
  }
  return lines
}
