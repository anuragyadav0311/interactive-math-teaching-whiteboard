/** Exact rational affine comparisons, privately checked interval projections. */
import type {Tier} from './practiceClient.ts'
const kinds=['single','both_sides','intersection'] as const
export const inequalityOps=['<','<=','>','>='] as const
export type InequalityOp=typeof inequalityOps[number]
export type InequalityClause={op:InequalityOp;left:[string,string];right:[string,string]}
export type InequalityInput={kind:typeof kinds[number];clauses:InequalityClause[]}
type Solution={kind:'empty'}|{kind:'interval';lower:string|null;upper:string|null;lower_closed:boolean;upper_closed:boolean}
export type InequalityProof={schema_version:1;kind:'linear_inequality_checked';engine_version:'inkplot-linear-inequalities-v1';task:InequalityInput;solution:Solution}
export type InequalityDraft=InequalityInput
type Q=readonly [bigint,bigint]
const fail=():never=>{throw Error('Invalid private linear inequality proof.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,k:string[])=>Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x))
const abs=(x:bigint)=>x<0n?-x:x
function q(n:bigint,d=1n):Q{
  if(!d)return fail()
  if(d<0n){n=-n;d=-d}
  let a=abs(n),b=d
  while(b){const r=a%b;a=b;b=r}
  return [n/a,d/a]
}
const text=([n,d]:Q)=>d===1n?String(n):n+'/'+d
const sub=(a:Q,b:Q)=>q(a[0]*b[1]-b[0]*a[1],a[1]*b[1])
const over=(a:Q,b:Q)=>q(a[0]*b[1],a[1]*b[0])
const flipped:Record<InequalityOp,InequalityOp>={'<':'>','<=':'>=','>':'<','>=':'<='}
function input(v:unknown,canonical:boolean):Q{
  if(typeof v!=='string'||!/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/.test(v))return fail()
  const [rawN,rawD='1']=v.split('/'),n=BigInt(rawN),d=BigInt(rawD)
  if(abs(n)>4096n||d>256n)return fail()
  const x=q(n,d);return canonical&&text(x)!==v?fail():x
}
function parse(v:unknown,canonical:boolean):InequalityInput{
  if(!obj(v)||!exact(v,['kind','clauses'])||v.kind!=='single'&&v.kind!=='both_sides'&&v.kind!=='intersection'||
     !Array.isArray(v.clauses)||v.clauses.length!==(v.kind==='intersection'?2:1))return fail()
  const side=(v:unknown):[Q,Q]=>Array.isArray(v)&&v.length===2?[input(v[0],canonical),input(v[1],canonical)]:fail()
  const clauses=v.clauses.map((c:unknown):InequalityClause=>{
    if(!obj(c)||!exact(c,['op','left','right'])||!inequalityOps.includes(c.op as InequalityOp))return fail()
    const l=side(c.left),r=side(c.right),args=[...l,...r]
    if(v.kind==='single'&&(l[0][0]<=0n||r[0][0]!==0n||args.some(x=>x[1]!==1n)))return fail()
    if(v.kind==='both_sides'&&(!l[0][0]||!r[0][0]||sub(l[0],r[0])[0]>=0n||args.every(x=>x[1]===1n)))return fail()
    return {op:c.op as InequalityOp,left:[text(l[0]),text(l[1])],right:[text(r[0]),text(r[1])]}
  })
  return {kind:v.kind,clauses}
}
export const decodeInequalityInput=(v:unknown)=>parse(v,true)
export const inequalityTierSuitable=(v:InequalityInput,t:Tier)=>decodeInequalityInput(v).kind===kinds[['Easy','Standard','Challenge'].indexOf(t)]
function solve(t:InequalityInput):Solution{
  let lo:Q|null=null,hi:Q|null=null,lc=false,hc=false
  const checkConst=(op:InequalityOp,c:bigint)=>op==='<'?c>0n:op==='<='?c>=0n:op==='>'?c<0n:c<=0n
  for(const c of t.clauses){
    const [a,b]=c.left.map(v=>input(v,true)),[p,r]=c.right.map(v=>input(v,true))
    const delta=sub(a,p),rhs=sub(r,b)
    if(!delta[0]){
      if(!checkConst(c.op,rhs[0]))return {kind:'empty'}
      continue
    }
    const op=delta[0]>0n?c.op:flipped[c.op],cut=over(rhs,delta),closed=op.length===2
    if(op[0]==='>'){
      const direction=lo?sub(cut,lo)[0]:1n
      if(direction>0n){lo=cut;lc=closed}else if(!direction)lc=lc&&closed
    }else{
      const direction=hi?sub(cut,hi)[0]:-1n
      if(direction<0n){hi=cut;hc=closed}else if(!direction)hc=hc&&closed
    }
  }
  if(lo&&hi){const direction=sub(lo,hi)[0];if(direction>0n||direction===0n&&!(lc&&hc))return {kind:'empty'}}
  return {kind:'interval',lower:lo?text(lo):null,upper:hi?text(hi):null,lower_closed:lc,upper_closed:hc}
}
export function decodeInequalityProof(raw:unknown,expected:InequalityInput):InequalityProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','task','solution'])||raw.schema_version!==1||raw.kind!=='linear_inequality_checked'||raw.engine_version!=='inkplot-linear-inequalities-v1')return fail()
  const t=decodeInequalityInput(raw.task)
  if(JSON.stringify(t)!==JSON.stringify(decodeInequalityInput(expected)))return fail()
  const got=raw.solution,want=solve(t)
  if(!obj(got)||!exact(got,Object.keys(want))||Object.entries(want).some(([k,v])=>got[k]!==v))return fail()
  return raw as unknown as InequalityProof
}
export const draftFromInequality=(v:InequalityInput):InequalityDraft=>decodeInequalityInput(v)
export const defaultInequalityDraft=(tier:Tier):InequalityDraft=>draftFromInequality(
  tier==='Easy'?{kind:'single',clauses:[{op:'<',left:['2','1'],right:['0','6']}]}:
    tier==='Standard'?{kind:'both_sides',clauses:[{op:'<=',left:['1/2','1'],right:['3/2','-2']}]}:
      {kind:'intersection',clauses:[{op:'>=',left:['1','0'],right:['0','1/2']},{op:'<',left:['1','0'],right:['0','3/2']}]})
export function normalizeInequalityDraft(v:InequalityDraft):InequalityInput|null{
  try{return parse({kind:v.kind,clauses:v.clauses.map(c=>({op:c.op,left:c.left.map(x=>x.trim()),right:c.right.map(x=>x.trim())}))},false)}catch{return null}
}
function affine([n,b]:[string,string]){
  if(n==='0')return b
  return (n==='1'?'x':n==='-1'?'-x':n+'*x')+(b==='0'?'':b.startsWith('-')?' - '+b.slice(1):' + '+b)
}
export function inequalityQuestionLines(raw:InequalityInput):string[]{
  const t=decodeInequalityInput(raw)
  return ['Solve over the reals. State the exact solution set.',t.clauses.map(c=>affine(c.left)+' '+c.op+' '+affine(c.right)).join(' AND ')+'.']
}
export function inequalityProofLines(raw:InequalityProof,steps:boolean,expected:InequalityInput=raw.task):string[]{
  const p=decodeInequalityProof(raw,expected),s=p.solution
  const answer=s.kind==='empty'?'No real solutions.':s.lower===null&&s.upper===null?'All real numbers.':
    s.lower!==null&&s.lower===s.upper?'Solution: x = '+s.lower+'.':
      'Solution interval: '+(s.lower_closed?'[':'(')+(s.lower??'-infinity')+', '+(s.upper??'infinity')+(s.upper_closed?']':')')+'.'
  return [answer,...steps?['Collect the x terms. Dividing by a negative coefficient reverses the comparison.',
    ...(p.task.kind==='intersection'?['Keep only points that satisfy both comparisons. A strict bound excludes its endpoint.']:[])]:[]]
}
