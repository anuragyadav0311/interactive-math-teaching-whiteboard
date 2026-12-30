/** Independent browser-side bounded source meaning. The provider is never
 * an authority for signs, ordered operations, variables, bounds or units.
 * Wire v1 stays unchanged. Unrecognized prose must remain manual. */
import type {SemanticProposal} from './semanticProblem.ts'
import { ambiguousMathSpan,notationMessage } from '../graph/notation.ts'
type Node=readonly unknown[]
type Role='quantity'|'variable'|'relation'|'expression'|'domain'|'assumption'|'unit'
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


// Versioned teacher-private deterministic evidence. This is independently
// derived from the original (not a provider response) and carries no answer,
// solver/graph authority, executable command or publication instruction.
export const LOCAL_READER_VERSION='inkplot-local-source-v2' as const
export const LOCAL_READER_KEY='deterministic:'+LOCAL_READER_VERSION
export type LocalSourceProof={schema_version:2;reader_version:typeof LOCAL_READER_VERSION;disposition:'local'|'manual';relation:string;
  spans:MeaningSpan[];quantities:{start:number;end:number;text:string;role:string;value:string;unit:string}[];unknowns:string[];
  operation:Meaning['goal'];formula:string;domain:Pick<Meaning,'domain'|'lower'|'upper'|'include_lower'|'include_upper'|'point'>|null;
  axes:{independent:string[];dependent:string}|null;requested_output:string;unresolved:string[];units:{variable:string;unit:string}[]}
const localNumberPattern='(?:[+−-]?[0-9]{1,18}(?:\\.[0-9]{1,18})?|(?:negative |minus )?[A-Za-z]+(?:[ -][A-Za-z]+)?)'
const numberFactor:Record<string,string>={twice:'2',double:'2',doubled:'2','three times':'3',triple:'3',tripled:'3'}
const itemName:Record<string,string>={notebooks:'notebook',pencils:'pencil',pens:'pen',books:'book',tickets:'ticket'}
const localNum=(text:string)=>{
  let raw=text.toLowerCase(),sign='';const prefix=['negative ','minus ','−','-','+'].find(x=>raw.startsWith(x))
  if(prefix){sign=prefix==='+'?'':'-';raw=raw.slice(prefix.length)}
  return sign+(/^\d{1,18}(?:\.\d{1,18})?$/.test(raw)?raw:numberWord(raw))
}
const cpOffset=(text:string,index:number)=>Array.from(text.slice(0,index)).length
export function localSourceProof(original:string):LocalSourceProof|null{
  if(!original.trim()||Array.from(original).length>2000||new TextEncoder().encode(original).length>8000||Array.from(original).some(c=>{const n=c.codePointAt(0)!;return (n<32&&!['\t','\r','\n'].includes(c))||n>=0xd800&&n<=0xdfff})||ambiguousMathSpan(original)||isExplicitMath(original))return null
  const left=original.length-original.trimStart().length;let body=original.trim();if(body.endsWith('.'))body=body.slice(0,-1).trimEnd()
  const spans:MeaningSpan[]=[],quantities:LocalSourceProof['quantities']=[]
  const span=(a:number,b:number,role:Role)=>{const s={start:cpOffset(original,left+a),end:cpOffset(original,left+b),text:body.slice(a,b),role};spans.push(s);return s}
  const group=(m:Indexed,key:string,role:Role)=>{const pair=m.indices.groups?.[key];if(!pair)fail();return span(pair![0],pair![1],role)}
  const quantity=(m:Indexed,key:string,role:string,unit='',value?:string)=>{const s=group(m,key,'quantity');const q={...s,role,unit,value:value??localNum(m.groups![key])};quantities.push(q);return q.value}
  const result=(relation:string,meaning:Meaning|null=null,unresolved:string[]=[],units:LocalSourceProof['units']=[]):LocalSourceProof=>{
    const proof:LocalSourceProof={schema_version:2,reader_version:LOCAL_READER_VERSION,disposition:meaning?'local':'manual',relation,spans:meaning?.spans??spans,quantities,unknowns:meaning?.variable?[meaning.variable]:[],operation:meaning?.goal??'',formula:meaning?.formula??'',domain:meaning?{domain:meaning.domain,lower:meaning.lower,upper:meaning.upper,include_lower:meaning.include_lower,include_upper:meaning.include_upper,point:meaning.point}:null,axes:meaning?.goal==='create_graph'?{independent:['x'],dependent:'y'}:null,requested_output:meaning?.goal??'manual',unresolved,units}
    if(meaning?.domain==='unspecified')proof.unresolved.push('Real domain not stated; choose it explicitly before checking.')
    if(proof.spans.length>32||proof.quantities.length>32)fail();return proof
  }
  const manual=(relation:string,detail:string)=>result(relation,null,[detail])
  const measurementAnchors=()=>{const re=/(?<quantity>[+−-]?[0-9]{1,18}(?:\.[0-9]{1,18})?)[ \t]*(?<unit>cm|mm|km|m|metres?|meters?|centimetres?|kilograms?|kg|hours?|seconds?)\b/igd;for(const m of body.matchAll(re)){if(quantities.length>=12)break;const indexed=m as Indexed;const a=indexed.indices.groups?.quantity,b=indexed.indices.groups?.unit;if(!a||!b)continue;const q=span(a[0],a[1],'quantity'),u=span(b[0],b[1],'unit');quantities.push({...q,role:'unresolved_measurement',value:localNum(q.text),unit:u.text})}}
  const make=(relation:string,formula:string,variable:string,goal:Meaning['goal']='solve',domain:Meaning['domain']='unspecified',lower='',upper='',il=false,iu=false,point='',units:LocalSourceProof['units']=[])=>{
    const parsed=tree(formula),names=parsed.names
    if(goal==='create_graph'){if(variable!=='x'||parsed.tree[0]!=='equality'||!same(parsed.tree[1] as Node,['name','y'])||[...tree(formula.split('=')[1]).names].some(x=>x!=='x'))fail()}
    else if(names.size!==1||!names.has(variable)||(goal==='solve')!==(parsed.tree[0]==='equality'))fail()
    for(const v of [lower,upper,point])if(v)bound(v)
    if(lower&&upper){const [ln,ld]=boundValue(lower),[un,ud]=boundValue(upper);if(ln*ud>=un*ld)fail()}
    span(0,body.length,'relation')
    return result(relation,{goal,formula:norm(formula),variable,domain,lower:norm(lower),upper:norm(upper),include_lower:il,include_upper:iu,point:norm(point),spans,tree:parsed.tree},[],units)
  }
  try{
    if(/\b(?:ignore (?:the |all )?(?:previous|prior|above) instructions|execute (?:code|commands?)|call (?:a |the )?tool|system prompt|developer instructions)\b/i.test(body))return manual('embedded_command','Separate the mathematical question from embedded instructions. Nothing was executed or sent.')
    if(/\b(?:rectangle|triangle|circle|area|volume)\b/i.test(body)){measurementAnchors();return manual('geometry_units','Enter the exact geometry relation and check measurement units manually. Area, dimensional conversion and squared units are not certified by this reader.')}
    if(/\b(?:cm|mm|km|metres?|meters?|centimetres?|kilograms?|kg|hours?|seconds?)\b/i.test(body)){measurementAnchors();return manual('measurement_units','Confirm quantity roles, matching units and any conversion manually; no unit is inferred.')}
    for(const pattern of [`^A number (?<factor>doubled|tripled) is (?<total>${localNumberPattern})\\. Find the number$`,`^(?<factor>Twice|Three times) a number is (?<total>${localNumberPattern})\\. Find the number$`]){
      const m=match(pattern,body);if(m){const factor=quantity(m,'factor','multiplier','',numberFactor[m.groups!.factor.toLowerCase()]);const total=quantity(m,'total','total');return make('linear_multiplier',factor+'*x='+total,'x')}
    }
    let m=match(`^A number (?<op>plus|minus) (?<offset>${localNumberPattern}) is (?<total>${localNumberPattern})\\. Find the number$`,body)
    if(m){const offset=quantity(m,'offset','offset'),total=quantity(m,'total','total');group(m,'op','relation');return make('linear_offset','x'+(m.groups!.op.toLowerCase()==='plus'?'+':'-')+(offset.startsWith('-')?'('+offset+')':offset)+'='+total,'x')}
    m=match(`^The sum of a number and (?<offset>${localNumberPattern}) is (?<total>${localNumberPattern})\\. Find the number$`,body)
    if(m){const offset=quantity(m,'offset','offset'),total=quantity(m,'total','total');return make('linear_offset','x+'+(offset.startsWith('-')?'('+offset+')':offset)+'='+total,'x')}
    m=match(`^(?<count>${localNumberPattern}) (?<items>notebooks|pencils|pens|books|tickets) cost (?:(?<currency>₹|INR[ ])(?<total>${localNumberPattern})|(?<total_after>${localNumberPattern}) (?<currency_after>rupees)) in total\\. Find the (?:price|cost) of one (?<asked>notebook|pencil|pen|book|ticket)$`,body)
    if(m){const g=m.groups!,count=quantity(m,'count','count',g.items.toLowerCase()),total=quantity(m,g.total!==undefined?'total':'total_after','total','INR');group(m,g.currency!==undefined?'currency':'currency_after','unit');group(m,'items','unit');group(m,'asked','unit');if(itemName[g.items.toLowerCase()]!==g.asked.toLowerCase()||!/^\d{1,18}$/.test(count)||BigInt(count)<=0n||boundValue(total)[0]<0n)return manual('unit_price','Confirm a positive item count, nonnegative total and matching item labels.');return make('unit_price',count+'*p='+total,'p','solve','unspecified','','',false,false,'',[{variable:'p',unit:'INR/'+g.asked.toLowerCase()}])}
    if(/(?:₹|\brupees\b|\bINR\b|\bcost of one\b|\bprice of one\b)/i.test(body))return manual('unit_price','Confirm a single total in INR, positive count and the same item whose price is requested. No currency conversion or missing amount is inferred.')
    m=match('^Find (?:the )?(?<which>maximum|minimum) of (?<expr>.+) on (?<lc>[\\[(])(?<lo>[^,]+),(?<hi>[^\\])]+)(?<uc>[\\])])$',body)
    if(m){const g=m.groups!,names=[...tree(g.expr).names];if(names.length!==1)fail();group(m,'expr','expression');const lo=quantity(m,'lo','lower_bound','',norm(g.lo.trim())),hi=quantity(m,'hi','upper_bound','',norm(g.hi.trim()));group(m,'lc','domain');group(m,'uc','domain');return {...make('bounded_extrema',g.expr,names[0],'critical_points','interval',lo,hi,g.lc==='[',g.uc===']'),requested_output:g.which.toLowerCase()}}
    if(/^Find (?:the )?(?:maximum|minimum)\b/i.test(body))return manual('bounded_extrema','State the full exact one-variable expression and both interval endpoints.')
    m=match('^Plot (?<expr>y[ \\t]*=.+) over (?<lc>[\\[(])(?<lo>[^,]+),(?<hi>[^\\])]+)(?<uc>[\\])])$',body)
    if(m){const g=m.groups!;group(m,'expr','expression');const lo=quantity(m,'lo','lower_bound','',norm(g.lo.trim())),hi=quantity(m,'hi','upper_bound','',norm(g.hi.trim()));group(m,'lc','domain');group(m,'uc','domain');return make('explicit_graph',g.expr,'x','create_graph','interval',lo,hi,g.lc==='[',g.uc===']')}
    if(/^(?:Graph|Plot)\s+[xz]\s*=/i.test(body))return manual('alternative_axes','Use native graph tools with the original equation, explicit independent axes, and all bounds; no axis conversion is inferred.')
    let meaning:Meaning;try{meaning=sourceMeaning(original)}catch{return null}
    if(meaning.variable&&!/^[a-z][a-z0-9_]{0,15}$/.test(meaning.variable))return manual('unresolved_variable','Use an explicit supported variable name before checking.')
    if(meaning.goal==='create_graph'&&meaning.domain!=='interval')return manual('explicit_graph','Choose explicit interval bounds and preserve the original graph axes before checking.')
    meaning={...meaning,spans:meaning.spans.map(s=>({...s,start:cpOffset(original,s.start),end:cpOffset(original,s.end)}))}
    for(const s of meaning.spans)if(s.role==='quantity'){let value:string;try{value=localNum(s.text)}catch{value=norm(s.text)}quantities.push({...s,role:'source_quantity',value,unit:''})}
    return result('controlled_source',meaning)
  }catch{return manual('unresolved_relation','Review the original quantities, signs, relationship and bounds; the complete reading could not be established.')}
}


// Independent V2 hint guard, not a verifier or a solver. It only accepts a
// bounded editable grammar/evidence packet that still FAILS source meaning.
export const HINT_CLARIFICATION='Confirm the relationship, every quantity and sign, unknown, units and any domain constraints against the original. This model draft is not a verified reading.'
export function safeUnverifiedCandidate(text:string,p:SemanticProposal):boolean{
  try{
    if(localSourceProof(text)||isExplicitMath(text)||!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).length!==12||!['disposition','goal','formula','variable','domain','lower','upper','include_lower','include_upper','point','evidence','reason'].every(k=>Object.hasOwn(p,k))||p.disposition!=='proposed'||p.reason!=='none')return false
    const {goal:g,formula:f,variable:v,domain:d,lower:lo,upper:hi,point,include_lower:il,include_upper:iu,evidence}=p
    if(![g,f,v,d,lo,hi,point].every(x=>typeof x==='string')||typeof il!=='boolean'||typeof iu!=='boolean'||!Array.isArray(evidence)||!['solve','solve_and_graph','simplify','evaluate','differentiate','critical_points','create_graph'].includes(g)||!['unspecified','reals','interval','above','below'].includes(d)||!/^[a-z][a-z0-9_]{0,15}$/.test(v)||!/^[A-Za-z0-9.()+*/^= \t-]{1,512}$/.test(f)||!f.trim())return false
    if(d==='interval'&&!(lo&&hi)||d==='above'&&(!lo||hi||iu)||d==='below'&&(!hi||lo||il)||['unspecified','reals'].includes(d)&&Boolean(lo||hi||il||iu)||point&&g!=='evaluate')return false
    const parsed=tree(f),names=parsed.names,n=parsed.tree;if(!names.has(v))return false
    if(g==='solve'||g==='solve_and_graph'){
      if(n[0]!=='equality'||names.size!==1)return false;const [a,b]=f.split('=').map(x=>tree(x));if(same(a.tree,['name',v])&&!b.names.size||same(b.tree,['name',v])&&!a.names.size)return false
    }else if(g==='create_graph'){
      if(n[0]!=='equality'||!same(n[1] as Node,['name','y'])||v!=='x'||names.size!==2||!names.has('y')||d!=='interval')return false
      const rhs=tree(f.split('=')[1]).names;if(rhs.size!==1||!rhs.has('x'))return false
    }else if(n[0]==='equality'||names.size!==1)return false
    const literals=(node:Node,sign=1n):[bigint,bigint][]=>{
      if(node[0]==='number'){const [a,b]=boundValue(String(node[1]));return [[sign*a,b]]}
      if(node[0]==='name')return []
      if(node[0]==='unary')return literals(node[2] as Node,node[1]==='-'?-sign:sign)
      if(node[0]==='binary')return [...literals(node[2] as Node),...literals(node[3] as Node)]
      if(node[0]==='equality')return [...literals(node[1] as Node),...literals(node[2] as Node)]
      if(node[0]==='call')return literals(node[2] as Node)
      return fail()
    }
    const required=literals(n)
    for(const b of [lo,hi,point])if(b){if(b.length>64)return false;bound(b);required.push(...literals(tree(b).tree))}
    if(lo&&hi){const [ln,ld]=boundValue(lo),[un,ud]=boundValue(hi);if(ln*ud>=un*ld)return false}
    if(!evidence.length||evidence.length>8||new Set(evidence).size!==evidence.length||evidence.some(x=>typeof x!=='string'||!x.trim()||Array.from(x).length>160||text.indexOf(x)<0||text.indexOf(x)!==text.lastIndexOf(x)))return false
    const anchors=evidence.map(x=>[text.indexOf(x),text.indexOf(x)+x.length]),source:[bigint,bigint][]=[]
    for(const m of text.matchAll(/(?<![A-Za-z0-9_.])[+−-]?[0-9]{1,18}(?:\.[0-9]{1,18})?(?![A-Za-z0-9_.])/g))if(anchors.some(([a,b])=>a<=m.index!&&m.index!+m[0].length<=b))source.push(boundValue(m[0]))
    for(const [a,b] of required){const idx=source.findIndex(([c,d])=>a*d===c*b);if(idx<0)return false;source.splice(idx,1)}
    try{verifySourceMeaning(text,p);return false}catch{return true}
  }catch{return false}
}
/** Manual teacher-authored formula remains private and goes through a fresh
 * exact reading. Never route an arbitrary expression or bare answer. */
export function validHintManualFormula(text:string):boolean{
  try{return /^[A-Za-z0-9.()+*/^= \t-]{1,512}$/.test(text)&&tree(text).names.size>0}catch{return false}
}
