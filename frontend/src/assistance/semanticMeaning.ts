/** Independent browser-side bounded source meaning. The provider is never
 * an authority for signs, ordered operations, variables, bounds or units.
 * Wire v1 stays unchanged. Unrecognized prose must remain manual. */
import type {SemanticProposal} from './semanticProblem.ts'
import { ambiguousMathSpan,notationMessage } from '../graph/notation.ts'
type Node=readonly unknown[]
type Role='quantity'|'variable'|'relation'|'expression'|'domain'|'assumption'
export type MeaningSpan={start:number;end:number;text:string;role:Role}
type Meaning=Pick<SemanticProposal,'goal'|'formula'|'variable'|'domain'|'lower'|'upper'|'include_lower'|'include_upper'|'point'>&{spans:MeaningSpan[];tree:Node}
const NAME='[A-Za-z][A-Za-z0-9_]{0,15}'
const LITERAL='[+\\-−]?(?:[0-9]{1,18}(?:\\.[0-9]{1,18})?|\\.[0-9]{1,18})(?:[ \\t]*/[ \\t]*[+\\-−]?[0-9]{1,18})?'
const namesRE=new RegExp('^'+NAME+'$')
const numbersRE=/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/
const functions=new Set(['sin','cos','tan','asin','acos','atan','sqrt','abs','ln','log','exp','floor','ceil'])
const constants=new Set(['pi','e'])
const lookalike:Record<string,string>={'−':'-','×':'*','÷':'/','²':'^2','³':'^3'}
const norm=(s:string)=>{if(ambiguousMathSpan(s))throw new Error(notationMessage);return Array.from(s,c=>lookalike[c]??c).join('')}
const fail=():never=>{throw new Error('Source meaning could not be verified. Review or enter the exact question manually.')}
function lex(text:string):{token:string;start:number;end:number}[]{
  if(!text||text.length>512)fail()
  if(ambiguousMathSpan(text))throw new Error(notationMessage)
  let normalized='';const positions:number[]=[]
  for(let i=0;i<text.length;i++){const part=lookalike[text[i]]??text[i];normalized+=part;for(let j=0;j<part.length;j++)positions.push(i)}
  const lexer=/[0-9]{1,18}(?:\.[0-9]{1,18})?|\.[0-9]{1,18}|[A-Za-z][A-Za-z0-9_]{0,15}|[()+\-*/^=]/y
  const tokens:{token:string;start:number;end:number}[]=[]
  for(let i=0;i<normalized.length;){
    if(' \t\r\n'.includes(normalized[i])){i++;continue}
    lexer.lastIndex=i;const m=lexer.exec(normalized);if(!m)fail()
    const match=m!;tokens.push({token:match[0],start:positions[i],end:positions[lexer.lastIndex-1]+1});i=lexer.lastIndex
    if(tokens.length>128)fail()
  }
  if(!tokens.length)fail()
  return tokens
}
function tree(text:string):{tree:Node;names:Set<string>;tokens:ReturnType<typeof lex>}{
  const tokens=lex(text)
  const names=new Set<string>();let i=0
  const peek=()=>tokens[i]?.token??''
  const take=()=>{const v=peek();if(!v)fail();i++;return v}
  const enter=(d:number)=>{if(d>24)fail()}
  function primary(d:number):Node{
    enter(d);const v=take()
    if(v==='('){const node=add(d+1);if(take()!==')')fail();return node}
    if(numbersRE.test(v))return ['number',v]
    if(!namesRE.test(v))fail()
    if(peek()==='('){if(!functions.has(v))fail();take();const node=add(d+1);if(take()!==')')fail();return ['call',v,node]}
    if(functions.has(v))fail()
    if(!constants.has(v))names.add(v)
    return ['name',v]
  }
  function power(d:number):Node{const n=primary(d);if(peek()==='^'){take();return ['binary','^',n,unary(d+1)]}return n}
  function unary(d:number):Node{enter(d);if(peek()==='+'||peek()==='-')return ['unary',take(),unary(d+1)];return power(d)}
  function mul(d:number):Node{let n=unary(d);while(peek()==='*'||peek()==='/'){const op=take();n=['binary',op,n,unary(d)]}return n}
  function add(d:number):Node{let n=mul(d);while(peek()==='+'||peek()==='-'){const op=take();n=['binary',op,n,mul(d)]}return n}
  let result=add(0);if(peek()==='='){take();result=['equality',result,add(0)]}if(peek())fail()
  return {tree:result,names,tokens}
}
export function isExplicitMath(text:string):boolean{
  try{
    const raw=text.trim();let p:ReturnType<typeof tree>
    if(ambiguousMathSpan(raw))return true
    try{p=tree(raw)}catch{
      const parts:string[]=[];let previous=''
      for(const {token} of lex(raw)){
        if((/^[0-9.]/.test(previous)||previous===')')&&(namesRE.test(token)||token==='(')||/^[A-Za-z]$/.test(previous)&&token==='(')parts.push('*')
        parts.push(token);previous=token
      }
      // Only route raw input: never change the teacher's original text.
      p=tree(parts.join(' '))
    }
    return p.tree[0]!=='name'||typeof p.tree[1]==='string'&&(p.tree[1].length===1||constants.has(p.tree[1]))
  }catch{return false}
}
function boundValue(text:string):[bigint,bigint]{
  const parts=norm(text).replace(/[ \t]/g,'').split('/')
  function literal(v:string):[bigint,bigint]{
    const m=/^([+-]?)([0-9]*)(?:\.([0-9]+))?$/.exec(v);if(!m||!m[2]&&!m[3])fail()
    return [BigInt((m![2]||'0')+(m![3]??''))*(m![1]==='-'?-1n:1n),10n**BigInt(m![3]?.length??0)]
  }
  let [n,d]=literal(parts[0]);if(parts.length===2){const [bn,bd]=literal(parts[1]);if(!bn)fail();n*=bd;d*=bn;if(d<0n){n=-n;d=-d}}
  return [n,d]
}
const boundRE=new RegExp('^'+LITERAL+'$')
function bound(text:string):Node{if(!boundRE.test(text))fail();const p=tree(text);if(p.names.size)fail();boundValue(text);return p.tree}
const same=(a:Node,b:Node)=>JSON.stringify(a)===JSON.stringify(b)
const WORDS:Record<string,number>=Object.fromEntries([...('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((x,i)=>[x,i] as const)),...('twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((x,i)=>[x,20+10*i] as const))])
function numberWord(text:string):string{
  if(/^[0-9]{1,18}$/.test(text))return text
  const v=text.toLowerCase();if(Object.hasOwn(WORDS,v))return String(WORDS[v])
  const [a,b,...rest]=v.split(/[ -]/);if(!rest.length&&WORDS[a]>=20&&WORDS[a]%10===0&&WORDS[b]>=1&&WORDS[b]<=9)return String(WORDS[a]+WORDS[b])
  return fail()
}
type Indexed=RegExpExecArray & {indices:RegExpIndicesArray}
const match=(pattern:string,value:string):Indexed|null=>new RegExp(pattern,'id').exec(value) as Indexed|null
/** Full-source controlled grammar. Never accepts a partial sentence or
 * infers relations from an unordered list of magnitudes. */
export function sourceMeaning(original:string):Meaning{
  if(!original.trim()||Array.from(original).length>2000||new TextEncoder().encode(original).length>8000)fail()
  if(ambiguousMathSpan(original))throw new Error(notationMessage)
  const left=original.length-original.trimStart().length
  let body=original.trim();if(body.endsWith('.'))body=body.slice(0,-1).trimEnd()
  const right=left+body.length,spans:MeaningSpan[]=[]
  const add=(start:number,end:number,role:Role)=>{if(start<end)spans.push({start,end,text:original.slice(start,end),role})}
  const group=(m:Indexed,n:string,role:Role,offset=left)=>{const pair=m.indices.groups?.[n];if(!pair)fail();add(offset+pair![0],offset+pair![1],role)}
  const values=(m:Indexed)=>m.groups!
  const n=match('^(?<count>(?:[0-9]{1,18}|[A-Za-z]+(?:[ -][A-Za-z]+)?)) notebooks at (?<var>'+NAME+') each cost (?<total>(?:[0-9]{1,18}|[A-Za-z]+(?:[ -][A-Za-z]+)?)) in total; find the real (?<asked>'+NAME+')$',body)
  if(n&&values(n).var===values(n).asked){
    const g=values(n);group(n,'count','quantity');group(n,'total','quantity');group(n,'var','variable');group(n,'asked','variable');add(left,right,'relation')
    const formula=numberWord(g.count)+'*'+g.var+'='+numberWord(g.total)
    return {goal:'solve',formula,variable:g.var,domain:'reals',lower:'',upper:'',include_lower:false,include_upper:false,point:'',spans,tree:tree(formula).tree}
  }
  const patterns:[string,Meaning['goal']][]=[
    ['Find (?:the )?(?<real>real )?(?:roots|solutions) of[ \\t]+','solve'],
    ['Find (?:the )?(?<real>real )?(?<var>'+NAME+') satisfying[ \\t]+','solve'],
    ['Solve for (?<real>real )?(?<var>'+NAME+')[ \\t]*:[ \\t]*','solve'],
    ['Solve and graph[ \\t]+','solve_and_graph'],['Solve[ \\t]+','solve'],['Differentiate[ \\t]+','differentiate'],
    ['Simplify[ \\t]+','simplify'],['Evaluate[ \\t]+','evaluate'],['Find (?:the )?(?:critical points|extrema) of[ \\t]+','critical_points'],['Graph[ \\t]+','create_graph'],
  ]
  let goal:Meaning['goal']='',declared='',domain:Meaning['domain']='unspecified',a=left,b=right,lower='',upper='',point='',il=false,iu=false
  for(const [p,op] of patterns){const m=match('^'+p,body);if(m){goal=op;declared=m.groups?.var??'';a=left+m[0].length;add(left,a,'relation');if(declared)group(m,'var','variable')
      if(m.groups?.real){domain='reals';group(m,'real','domain')}break}}
  if(!goal)fail()
  const suffix=(p:string)=>match(p,original.slice(a,b))
  const trim=(m:Indexed,role:Role)=>{add(a+m.index,b,role);b=a+m.index}
  let m=suffix('[ \\t]+over the real numbers$')
  if(m){domain='reals';trim(m,'domain')}
  m=suffix('[ \\t]+with[ \\t]+(?<var>'+NAME+')[ \\t]*(?<op><=|>=|≤|≥|<|>)[ \\t]*(?<bound>'+LITERAL+')$')
  if(m){const g=values(m);if(declared&&declared!==g.var)fail();declared=g.var;group(m,'var','variable',a);group(m,'bound','quantity',a)
    if(['<','<=','≤'].includes(g.op)){domain='below';upper=g.bound;iu=g.op!=='<'}else{domain='above';lower=g.bound;il=g.op!=='>'}trim(m,'domain')}
  else{
    m=suffix('[ \\t]+on[ \\t]+(?<lc>\\[|\\()[ \\t]*(?<lo>'+LITERAL+')[ \\t]*,[ \\t]*(?<hi>'+LITERAL+')[ \\t]*(?<uc>\\]|\\))$')
    if(m){const g=values(m);domain='interval';lower=g.lo;upper=g.hi;il=g.lc==='[';iu=g.uc===']';group(m,'lo','quantity',a);group(m,'hi','quantity',a);trim(m,'domain')}
  }
  if(goal==='evaluate'){m=suffix('[ \\t]+at[ \\t]+(?<var>'+NAME+')[ \\t]*=[ \\t]*(?<point>'+LITERAL+')$')
    if(m){const g=values(m);if(declared&&declared!==g.var)fail();declared=g.var;point=g.point;group(m,'var','variable',a);group(m,'point','quantity',a);trim(m,'assumption')}}
  m=suffix('[ \\t]+for[ \\t]+(?<var>'+NAME+')$')
  if(m){const g=values(m);if(declared&&declared!==g.var)fail();declared=g.var;group(m,'var','variable',a);trim(m,'variable')}
  while(a<b&&/\s/.test(original[a]))a++
  while(b>a&&/\s/.test(original[b-1]))b--
  const formula=original.slice(a,b),parsed=tree(formula),names=[...parsed.names]
  if(goal==='create_graph'){
    if(!names.includes('y')||names.some(x=>x!=='x'&&x!=='y')||declared&&declared!=='x'||parsed.tree[0]!=='equality'||!same(parsed.tree[1] as Node,['name','y'])||[...tree(formula.split('=')[1]).names].some(x=>x!=='x'))fail();declared='x'
  }else{
    if(names.length>1||declared&&(names.length!==1||names[0]!==declared))fail();declared=declared||names[0]||''
    if((goal==='solve'||goal==='solve_and_graph')!==(parsed.tree[0]==='equality'))fail()
    if(['solve','solve_and_graph','differentiate','critical_points'].includes(goal)&&!declared)fail()
  }
  if(['interval','above','below'].includes(domain)&&!declared||point&&(!declared||goal!=='evaluate'))fail()
  for(const v of [lower,upper,point])if(v)bound(v)
  if(lower&&upper){const [ln,ld]=boundValue(lower),[un,ud]=boundValue(upper);if(ln*ud>=un*ld)fail()}
  add(a,b,'expression')
  for(const t of parsed.tokens){if(t.token==='('||t.token===')')continue
    const role:Role=/^[0-9.]/.test(t.token)?'quantity':namesRE.test(t.token)&&!functions.has(t.token)&&!constants.has(t.token)?'variable':'relation';add(a+t.start,a+t.end,role)}
  if(!spans.length||spans.length>32)fail()
  return {goal,formula:norm(formula),variable:declared,domain,lower:norm(lower),upper:norm(upper),include_lower:il,include_upper:iu,point:norm(point),spans,tree:parsed.tree}
}
export function verifySourceMeaning(text:string,p:SemanticProposal):Meaning{
  const m=sourceMeaning(text)
  for(const k of ['goal','variable','domain','include_lower','include_upper'] as const)if(p[k]!==m[k])fail()
  if(!same(tree(p.formula).tree,m.tree))fail()
  for(const k of ['lower','upper','point'] as const)if(Boolean(p[k])!==Boolean(m[k])||p[k]&&!same(bound(p[k]),bound(m[k])))fail()
  const anchors:number[][]=[]
  for(const [a,b] of p.evidence.map(q=>[text.indexOf(q),text.indexOf(q)+q.length]).sort((x,y)=>x[0]-y[0])){const last=anchors.at(-1);if(last&&a<=last[1])last[1]=Math.max(last[1],b);else anchors.push([a,b])}
  if(m.spans.some(s=>!anchors.some(([a,b])=>a<=s.start&&s.end<=b)))fail()
  return m
}
