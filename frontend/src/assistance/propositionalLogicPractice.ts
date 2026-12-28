/** Exact bounded p/q/r practice formulas. No JavaScript evaluation or model inference. */
import type {Tier} from './practiceClient.ts'
const kinds=['evaluate','classify','equivalence'] as const
const ops=['iff','implies','or','and'] as const
const vars=['p','q','r'] as const
type Variable=typeof vars[number]
type Node=Variable|['not',Node]|[typeof ops[number],Node,Node]
type Result='true'|'false'|'tautology'|'contradiction'|'contingent'|'equivalent'|'not_equivalent'
export type LogicInput={kind:typeof kinds[number];left:string;right:string|null;assigned:[boolean,boolean]|null}
export type LogicProof={schema_version:1;kind:'propositional_logic_checked';engine_version:'inkplot-propositional-logic-v1';task:LogicInput;left_rows:string;right_rows:string|null;result:Result;counterexample:boolean[]|null}
const fail=():never=>{throw Error('Invalid bounded propositional logic.')}
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
function source(v:unknown):Node{
  if(typeof v!=='string'||v.length<1||v.length>160||!/^[a-z() \t]+$/.test(v))return fail()
  const tokens=v.match(/[a-z]+|[()]/g)??[]
  if(!tokens.length||tokens.length>64)return fail()
  let position=0,nodes=0
  const boundedNode=(node:Node)=>++nodes>25?fail():node
  const unit=(level:number):Node=>{
    if(level>10)return fail()
    const c=tokens[position++]
    if(c==='p'||c==='q'||c==='r')return boundedNode(c)
    if(c==='not')return boundedNode(['not',unit(level+1)])
    if(c==='('){
      const child=expression(0,level+1)
      return tokens[position++]===')'?child:fail()
    }
    return fail()
  }
  const expression=(precedence:number,level:number):Node=>{
    if(precedence===ops.length)return unit(level)
    const op=ops[precedence]
    let left=expression(precedence+1,level)
    while(tokens[position]===op){
      position++
      left=boundedNode([op,left,expression(precedence+1,level)])
      if((op==='iff'||op==='implies')&&tokens[position]===op)return fail()
    }
    return left
  }
  const expr=expression(0,0)
  const height=(t:Node):number=>typeof t==='string'?0:t[0]==='not'?height(t[1])+1:Math.max(height(t[1]),height(t[2]))+1
  return position===tokens.length&&height(expr)<=10?expr:fail()
}
const render=(t:Node):string=>typeof t==='string'?t:t[0]==='not'?'not '+render(t[1]):'('+render(t[1])+' '+t[0]+' '+render(t[2])+')'
function variables(t:Node,seen:Set<Variable>){
  if(typeof t==='string'){seen.add(t);return}
  variables(t[1],seen)
  if(t[0]!=='not')variables(t[2],seen)
}
function parse(v:unknown,canonical:boolean):[LogicInput,Node,Node|null]{
  if(!obj(v)||!exact(v,['kind','left','right','assigned'])||v.kind!=='evaluate'&&v.kind!=='classify'&&v.kind!=='equivalence')return fail()
  const left=source(v.left),right=v.kind==='equivalence'?source(v.right):null
  if(right===null&&v.right!==null)return fail()
  const found=new Set<Variable>()
  variables(left,found);if(right)variables(right,found)
  let assigned:[boolean,boolean]|null=null
  if(v.kind==='evaluate'){
    if(!Array.isArray(v.assigned)||v.assigned.length!==2||typeof v.assigned[0]!=='boolean'||typeof v.assigned[1]!=='boolean'||found.size!==2||!found.has('p')||!found.has('q'))return fail()
    assigned=[v.assigned[0],v.assigned[1]]
  }else if(v.assigned!==null||found.size!==3)return fail()
  const l=render(left),r=right?render(right):null
  if(l.length>160||r!==null&&r.length>160||canonical&&(l!==v.left||r!==v.right))return fail()
  return [{kind:v.kind,left:l,right:r,assigned},left,right]
}
export const decodeLogicInput=(x:unknown)=>parse(x,true)[0]
export const logicTierSuitable=(x:LogicInput,tier:Tier)=>decodeLogicInput(x).kind===kinds[['Easy','Standard','Challenge'].indexOf(tier)]
export const defaultLogicDraft=(tier:Tier):LogicInput=>tier==='Easy'?{kind:'evaluate',left:'(p implies q)',right:null,assigned:[true,false]}:
  tier==='Standard'?{kind:'classify',left:'((p or not p) or (q and r))',right:null,assigned:null}:
    {kind:'equivalence',left:'(p implies (q or r))',right:'((q or r) implies p)',assigned:null}
export function normalizeLogicDraft(t:LogicInput):LogicInput|null{
  try{return parse({...t,left:t.left.trim().toLowerCase(),right:t.right===null?null:t.right.trim().toLowerCase()},false)[0]}catch{return null}
}
function evaluate(t:Node,row:Record<Variable,boolean>):boolean{
  if(typeof t==='string')return row[t]
  const a=evaluate(t[1],row)
  if(t[0]==='not')return !a
  const b=evaluate(t[2],row)
  switch(t[0]){
    case 'and':return a&&b
    case 'or':return a||b
    case 'implies':return !a||b
    case 'iff':return a===b
  }
}
export function decodeLogicProof(v:unknown,expected:LogicInput):LogicProof{
  if(!obj(v)||!exact(v,['schema_version','kind','engine_version','task','left_rows','right_rows','result','counterexample'])||v.schema_version!==1||v.kind!=='propositional_logic_checked'||v.engine_version!=='inkplot-propositional-logic-v1')return fail()
  const [task,left,right]=parse(v.task,true)
  if(JSON.stringify(task)!==JSON.stringify(decodeLogicInput(expected)))return fail()
  const rows=task.assigned?[{p:task.assigned[0],q:task.assigned[1],r:false}]:Array.from({length:8},(_,i)=>({p:Boolean(i&4),q:Boolean(i&2),r:Boolean(i&1)}))
  const evaluateRows=(t:Node)=>rows.map(row=>evaluate(t,row)?'1':'0').join('')
  const l=evaluateRows(left),r=right===null?null:evaluateRows(right)
  let result:Result,counterexample:boolean[]|null=null
  if(task.kind==='evaluate')result=l==='1'?'true':'false'
  else if(task.kind==='classify')result=l==='11111111'?'tautology':l==='00000000'?'contradiction':'contingent'
  else {
    const at=rows.findIndex((_,i)=>l[i]!==r?.[i])
    result=at<0?'equivalent':'not_equivalent'
    if(at>=0)counterexample=vars.map(key=>rows[at][key])
  }
  if(v.left_rows!==l||v.right_rows!==r||v.result!==result||JSON.stringify(v.counterexample)!==JSON.stringify(counterexample))return fail()
  return {schema_version:1,kind:'propositional_logic_checked',engine_version:'inkplot-propositional-logic-v1',task,left_rows:l,right_rows:r,result,counterexample}
}
export function logicQuestionLines(raw:LogicInput):string[]{
  const t=decodeLogicInput(raw)
  if(t.assigned)return ['Evaluate '+t.left+' when p = '+String(t.assigned[0])+' and q = '+String(t.assigned[1])+'.']
  if(t.right===null)return ['Classify '+t.left+' as a tautology, contradiction or contingent formula.']
  return ['First: '+t.left+'.','Second: '+t.right+'.','Are these formulas logically equivalent? If not, give a counterexample.']
}
export function logicProofLines(raw:LogicProof,steps:boolean,expected:LogicInput=raw.task):string[]{
  const v=decodeLogicProof(raw,expected)
  if(v.result==='true'||v.result==='false')return ['Truth value: '+v.result+'.',...steps?['Substitute the given truth values and evaluate each connective.']:[]]
  if(v.result==='equivalent'||v.result==='not_equivalent'){
    const lines=[v.result==='equivalent'?'The formulas are equivalent.':'The formulas are not equivalent.']
    if(v.counterexample)lines.push('Counterexample: '+v.counterexample.map((a,i)=>vars[i]+' = '+String(a)).join(', ')+'.')
    return [...lines,...steps?['Compare the results for the eight possible truth assignments.']:[]]
  }
  return ['Classification: '+v.result+'.',...steps?['True in '+String(v.left_rows.split('1').length-1)+' of the 8 truth assignments.']:[]]
}
