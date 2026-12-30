/** Provider-independent visual interpretation review. It is never a proof or
 * a solver request. No production adapter is selected or connected in S9.
 * A test fixture may supply this data only in an isolated review harness. */
import { parseExpression,FUNCTIONS,CONSTANTS,type Node } from '../graph/expr.ts'
import {validPlainVisualNotation} from './visualNotation.ts'

export interface VisualUncertainty{start:number;end:number;alternatives:string[]}
export interface VisualReadingProposal{
  schemaVersion:1
  disposition:'review_required'|'selection_required'|'manual_required'
  notation:string
  uncertain:VisualUncertainty[]
  clarification:string[]
}
const plain=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&v.length<=max*2&&(empty||v.trim().length>0)&&Array.from(v).length<=max&&!Array.from(v).some(c=>{const n=c.codePointAt(0)!;return n<32&&n!==9&&n!==10&&n!==13||n>=0xd800&&n<=0xdfff})
const exactKeys=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const obj=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
export function decodeVisualReading(value:unknown):VisualReadingProposal{
  const fail=():never=>{throw new Error('Invalid unconfirmed visual reading. Enter the formula manually.')}
  if(!obj(value)||!exactKeys(value,['schemaVersion','disposition','notation','uncertain','clarification'])||value.schemaVersion!==1||
    typeof value.disposition!=='string'||!['review_required','selection_required','manual_required'].includes(value.disposition)||!plain(value.notation,2000,true)||
    !Array.isArray(value.uncertain)||value.uncertain.length>32||!Array.isArray(value.clarification)||value.clarification.length>8||
    !value.clarification.every(v=>plain(v,160)))return fail()
  if(value.disposition==='review_required'&&!value.notation.trim()||value.disposition!=='review_required'&&(!value.clarification.length||value.notation!==''||value.uncertain.length!==0))return fail()
  const len=Array.from(value.notation).length;let last=0
  for(const u of value.uncertain){
    if(!obj(u)||!exactKeys(u,['start','end','alternatives'])||typeof u.start!=='number'||typeof u.end!=='number'||
      !Number.isInteger(u.start)||!Number.isInteger(u.end)||u.start<last||u.end<=u.start||u.end>len||
      !Array.isArray(u.alternatives)||u.alternatives.length<2||u.alternatives.length>5||!u.alternatives.every(v=>plain(v,80))||new Set(u.alternatives).size!==u.alternatives.length)return fail()
    last=u.end
  }
  return structuredClone(value) as unknown as VisualReadingProposal
}
/** Apply explicit per-span choices to the original code-point offsets. An
 * unresolved span keeps its original literal; the review UI still prohibits
 * confirmation until every ambiguity is addressed or explicitly edited. */
export function applyUncertaintyChoices(proposal:VisualReadingProposal,choices:Readonly<Record<number,string>>):string {
 const checked=decodeVisualReading(proposal),units=Array.from(checked.notation)
 for(const key of Object.keys(choices)){const i=Number(key);if(!Number.isInteger(i)||i<0||i>=checked.uncertain.length||String(i)!==key)throw new Error('Invalid uncertainty selection.')}
 let result='',offset=0
 checked.uncertain.forEach((span,i)=>{
  const original=units.slice(span.start,span.end).join(''),selected=choices[i]
  if(selected!==undefined&&selected!==original&&!span.alternatives.includes(selected))throw new Error('Invalid uncertainty selection.')
  result+=units.slice(offset,span.start).join('')+(selected??original);offset=span.end
 })
 return result+units.slice(offset).join('')
}
/** Display-only typesetting of the draft's exact ASCII tokens. Numerals come
 * from the original lexemes, never the graph parser's binary64 values. For
 * unsupported/ambiguous structure retain plain exact text, do not guess. */
export function visualDraftLatex(text:string):string|null{
  if(!text.trim()||text.length>512||!/^[A-Za-z0-9_.()+*/^=<> \t-]+$/.test(text)||!validPlainVisualNotation(text))return null
  // Adjacent numeric tokens are ambiguous (e.g. a decimal point or lost
  // separator). The ordinary graph parser permits implicit multiplication;
  // visual review must not silently invent that operator.
  const tokens=text.match(/(?:\d+(?:\.\d*)?|\.\d+)|[a-z][a-z0-9_]*|[^\s]/g)??[]
  const numeral=(v:string)=>/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)
  if(tokens.some((v,i)=>i>0&&numeral(v)&&numeral(tokens[i-1])))return null
  try{
    const variables=[...new Set((text.match(/[a-z][a-z0-9_]*/g)??[]).filter(v=>!FUNCTIONS.includes(v)&&!Object.hasOwn(CONSTANTS,v)))]
    const safeVariable=/^[a-z](?:_[a-z0-9]{1,8})?$/
    if(variables.some(v=>!safeVariable.test(v))||variables.length>3)return null
    const side=(raw:string)=>{
      const parsed=parseExpression(raw,[],{variables}),nums=parsed.numeralLexemes.slice();let used=0
      const precedence=(n:Node):number=>n.t==='neg'?3:n.t==='bin'?n.op==='+'||n.op==='-'?1:n.op==='*'?2:n.op==='/'?5:4:5
      const grouped=(text:string)=>'\\left('+text+'\\right)'
      function tree(node:Node):string{
        switch(node.t){
          case 'num':{const s=nums[used++];if(!s||!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))throw new Error();return s}
          case 'const':return node.name==='pi'?'\\pi':'e'
          case 'var':case 'param':{if(!safeVariable.test(node.name))throw new Error();const [base,index]=node.name.split('_');return index?base+'_{'+index+'}':base}
          case 'neg':{const a=tree(node.a);return '-'+(precedence(node.a)<3?grouped(a):a)}
          case 'bin':{
            const a=tree(node.a),b=tree(node.b)
            if(node.op==='/')return '\\frac{'+a+'}{'+b+'}'
            if(node.op==='^')return '{'+(precedence(node.a)<=4?grouped(a):a)+'}^{'+b+'}'
            const level=precedence(node),left=precedence(node.a)<level?grouped(a):a
            const right=precedence(node.b)<level||precedence(node.b)===level&&node.b.t==='bin'&&node.op==='-'?grouped(b):b
            return left+(node.op==='*'?'\\cdot ':node.op)+right
          }
          case 'call':{const a=tree(node.a);if(node.name==='sqrt')return '\\sqrt{'+a+'}';if(node.name==='abs')return '\\left|'+a+'\\right|';return '\\operatorname{'+node.name+'}\\left('+a+'\\right)'}
        }
      }
      const result=tree(parsed.ast);if(used!==nums.length)throw new Error();return result
    }
    const relation=/<=|>=|=|<|>/.exec(text)
    if(!relation)return side(text)
    return side(text.slice(0,relation.index))+({'<=':'\\le ', '>=':'\\ge ', '=':'=', '<':'<', '>':'>'}[relation[0]]??'')+side(text.slice(relation.index+relation[0].length))
  }catch{return null}
}
