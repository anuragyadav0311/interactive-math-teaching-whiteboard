/** Exact bounded quadratic surface arithmetic for private practice review. */
import type {Tier} from './practiceClient.ts'
const kinds=['partial_x','gradient','plane'] as const
export type SurfaceInput={kind:typeof kinds[number];coefficients:string[];at:[string,string]}
export type SurfaceProof={schema_version:1;kind:'quadratic_surface_checked';engine_version:'inkplot-quadratic-surfaces-v1';task:SurfaceInput;dx:string;dy:string|null;z:string|null;plane_constant:string|null}
export type SurfaceDraft={kind:SurfaceInput['kind'];coefficients:string;x:string;y:string}
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid private quadratic-surface proof.')}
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
const add=(a:Q,b:Q)=>q(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const sub=(a:Q,b:Q)=>add(a,[-b[0],b[1]])
const mul=(a:Q,b:Q)=>q(a[0]*b[0],a[1]*b[1])
function input(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [rawN,rawD='1']=v.split('/'),n=BigInt(rawN),d=BigInt(rawD)
  if(abs(n)>4096n||d>256n)return fail()
  const x=q(n,d);return canonical&&text(x)!==v?fail():x
}
function parse(v:unknown,canonical:boolean):SurfaceInput{
  if(!obj(v)||!exact(v,['kind','coefficients','at'])||v.kind!=='partial_x'&&v.kind!=='gradient'&&v.kind!=='plane'||
     !Array.isArray(v.coefficients)||v.coefficients.length!==6||!Array.isArray(v.at)||v.at.length!==2)return fail()
  const c=v.coefficients.map(a=>input(a,canonical)),x=input(v.at[0],canonical),y=input(v.at[1],canonical)
  if(!c.slice(3).some(a=>a[0]!==0n)||abs(x[0])>8n*x[1]||abs(y[0])>8n*y[1])return fail()
  if(v.kind==='partial_x'&&(!c[4][0]||[...c,x,y].some(a=>a[1]!==1n))||v.kind!=='partial_x'&&x[1]===1n&&y[1]===1n)return fail()
  return {kind:v.kind,coefficients:c.map(text),at:[text(x),text(y)]}
}
export const decodeSurfaceInput=(v:unknown)=>parse(v,true)
export const surfaceTierSuitable=(v:SurfaceInput,tier:Tier)=>decodeSurfaceInput(v).kind===kinds[['Easy','Standard','Challenge'].indexOf(tier)]
export function decodeSurfaceProof(raw:unknown,expected:SurfaceInput):SurfaceProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','dx','dy','z','plane_constant'])||raw.schema_version!==1||raw.kind!=='quadratic_surface_checked'||raw.engine_version!=='inkplot-quadratic-surfaces-v1')return fail()
  const t=decodeSurfaceInput(raw.task)
  if(JSON.stringify(t)!==JSON.stringify(decodeSurfaceInput(expected)))return fail()
  const [c,lx,ly,xx,xy,yy]=t.coefficients.map(x=>input(x,true)),x=input(t.at[0],true),y=input(t.at[1],true)
  const dx=add(add(lx,mul(q(2n),mul(xx,x))),mul(xy,y))
  const dy=add(add(ly,mul(q(2n),mul(yy,y))),mul(xy,x))
  const z=[c,mul(lx,x),mul(ly,y),mul(xx,mul(x,x)),mul(xy,mul(x,y)),mul(yy,mul(y,y))].reduce(add,q(0n))
  const b=sub(sub(z,mul(dx,x)),mul(dy,y))
  if(raw.dx!==text(dx)||raw.dy!==(t.kind==='partial_x'?null:text(dy))||raw.z!==(t.kind==='plane'?text(z):null)||raw.plane_constant!==(t.kind==='plane'?text(b):null))return fail()
  return raw as unknown as SurfaceProof
}
export function draftFromSurface(raw:SurfaceInput):SurfaceDraft{
  const t=decodeSurfaceInput(raw)
  return {kind:t.kind,coefficients:t.coefficients.join(', '),x:t.at[0],y:t.at[1]}
}
export const defaultSurfaceDraft=(tier:Tier):SurfaceDraft=>draftFromSurface(
  tier==='Easy'?{kind:'partial_x',coefficients:['1','2','3','4','5','6'],at:['1','2']}:
    tier==='Standard'?{kind:'gradient',coefficients:['1','2','3','4','5','6'],at:['1/2','2']}:
      {kind:'plane',coefficients:['2','-1','0','1','0','1'],at:['1/2','0']})
export function normalizeSurfaceDraft(d:SurfaceDraft):SurfaceInput|null{
  try{return parse({kind:d.kind,coefficients:d.coefficients.split(',').map(x=>x.trim()),at:[d.x.trim(),d.y.trim()]},false)}catch{return null}
}
function formula(coefficients:string[],symbols:string[]):string{
  // Values here already passed the exact certificate; use canonical strings
  // so valid answer fractions larger than the input cap remain displayable.
  return coefficients.map((v,i)=>{
    if(v==='0')return ''
    const negative=v.startsWith('-'),a=negative?v.slice(1):v,symbol=symbols[i]
    return (negative?'-':'+')+(symbol?(a==='1'?'':a+'*')+symbol:a)
  }).join('').replace(/^\+/,'')||'0'
}
export function surfaceQuestionLines(raw:SurfaceInput):string[]{
  const t=decodeSurfaceInput(raw),action={partial_x:'find the partial derivative with respect to x, holding y constant.',gradient:'find the gradient with components in (x, y) order.',plane:'find the tangent plane to z = f(x, y).'}[t.kind]
  return ['f(x, y) = '+formula(t.coefficients,['','x','y','x^2','x*y','y^2'])+'.','At (x, y) = ('+t.at.join(', ')+'), '+action]
}
export function surfaceProofLines(proof:SurfaceProof,steps:boolean,expected:SurfaceInput=proof.task):string[]{
  const p=decodeSurfaceProof(proof,expected),lines=p.dy===null?['x partial derivative: '+p.dx+'.']:['Gradient: ('+p.dx+', '+p.dy+').']
  if(p.plane_constant!==null&&p.dy!==null){
    lines.push('Surface point: ('+p.task.at.join(', ')+', '+p.z+').','Tangent plane: z = '+formula([p.dx,p.dy,p.plane_constant],['x','y',''])+'.')
  }
  if(steps){
    lines.push(p.dy===null?'Hold y constant. Differentiate the remaining powers of x, then substitute the stated point.':'For each partial, hold the other coordinate constant. Evaluate both at the stated point.')
    if(p.plane_constant!==null)lines.push(p.dx==='0'&&p.dy==='0'?'Both partials vanish, so the tangent plane is horizontal.':'Use the gradient for the plane slopes and the checked surface point for its constant.')
  }
  return lines
}
